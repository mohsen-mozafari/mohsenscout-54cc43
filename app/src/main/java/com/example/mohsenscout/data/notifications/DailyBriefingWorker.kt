package com.example.mohsenscout.data.notifications

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import com.example.R
import com.example.mohsenscout.MainActivity
import com.example.mohsenscout.ScoutApplication
import com.example.mohsenscout.model.Desk
import kotlinx.coroutines.flow.firstOrNull
import java.time.Duration
import java.time.LocalDateTime
import java.util.concurrent.TimeUnit

class DailyBriefingWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as? ScoutApplication ?: return Result.success()
        val disabled = app.preferencesRepository.disabledSources.firstOrNull() ?: emptySet()
        val custom = app.researchRepository.customSources.firstOrNull() ?: emptyList()

        val space = runCatching { app.newsRepository.refreshDesk(Desk.SPACE, disabled, custom) }.getOrNull()
        val yt = runCatching { app.newsRepository.refreshDesk(Desk.YOUTUBE, disabled, custom) }.getOrNull()
        val topTitle = space?.stories?.firstOrNull()?.title ?: yt?.stories?.firstOrNull()?.title
            ?: "Fresh space & creator updates are ready."

        showBriefingNotification(
            applicationContext,
            title = "Mohsen Scout Daily Briefing",
            body = topTitle,
        )
        return Result.success()
    }

    companion object {
        private const val CHANNEL_ID = "mohsen_scout_briefing"
        private const val WORK_NAME = "daily_briefing_work"

        fun ensureChannel(context: Context) {
            val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Daily Briefing",
                NotificationManager.IMPORTANCE_DEFAULT,
            ).apply {
                description = "Daily space and YouTube research digest"
            }
            nm.createNotificationChannel(channel)
        }

        fun hasNotificationPermission(context: Context): Boolean {
            return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) ==
                    PackageManager.PERMISSION_GRANTED
            } else true
        }

        fun showBriefingNotification(context: Context, title: String, body: String) {
            if (!hasNotificationPermission(context)) return
            ensureChannel(context)
            val intent = Intent(context, MainActivity::class.java).apply {
                flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP
            }
            val pi = PendingIntent.getActivity(
                context,
                1001,
                intent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
            )
            val notif = NotificationCompat.Builder(context, CHANNEL_ID)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(NotificationCompat.BigTextStyle().bigText(body))
                .setContentIntent(pi)
                .setAutoCancel(true)
                .build()
            runCatching { NotificationManagerCompat.from(context).notify(2001, notif) }
        }

        fun schedule(context: Context, enabled: Boolean, hour: Int, minute: Int) {
            val wm = WorkManager.getInstance(context)
            if (!enabled) {
                wm.cancelUniqueWork(WORK_NAME)
                return
            }
            ensureChannel(context)
            val now = LocalDateTime.now()
            var next = now.withHour(hour.coerceIn(0, 23)).withMinute(minute.coerceIn(0, 59)).withSecond(0)
            if (!next.isAfter(now)) next = next.plusDays(1)
            val delayMin = Duration.between(now, next).toMinutes().coerceAtLeast(1L)

            val request = PeriodicWorkRequestBuilder<DailyBriefingWorker>(24, TimeUnit.HOURS)
                .setInitialDelay(delayMin, TimeUnit.MINUTES)
                .build()
            wm.enqueueUniquePeriodicWork(WORK_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
        }
    }
}
