package me.bilt.scout.python

import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.Intent
import androidx.core.content.FileProvider
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.util.Collections
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ExecutorService
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

class ScoutPythonModule : Module() {
  private val executor: ExecutorService = ThreadPoolExecutor(
    1,
    1,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(MAX_QUEUED_ANALYSES),
  )
  private val pendingPromises: MutableSet<Promise> = Collections.synchronizedSet(mutableSetOf())

  private companion object {
    const val MAX_RETAINED_WORKBOOKS = 15
    const val MAX_QUEUED_ANALYSES = 4
  }

  private fun pruneOldWorkbooks(outputDirectory: File) {
    try {
      val workbooks = outputDirectory
        .listFiles { file -> file.isFile && file.name.endsWith(".xlsx", ignoreCase = true) }
        ?.sortedByDescending { it.lastModified() }
        ?: return
      if (workbooks.size <= MAX_RETAINED_WORKBOOKS) return
      for (stale in workbooks.drop(MAX_RETAINED_WORKBOOKS)) {
        stale.delete()
      }
    } catch (_: Exception) {
      // Best-effort retention cleanup
    }
  }

  private fun applicationContext() =
    appContext.reactContext?.applicationContext
      ?: throw IllegalStateException("MOHSEN SCOUT is not ready to start Python.")

  private fun python(): Python {
    val context = applicationContext()
    if (!Python.isStarted()) {
      Python.start(AndroidPlatform(context))
    }
    return Python.getInstance()
  }

  override fun definition() = ModuleDefinition {
    Name("ScoutPython")

    AsyncFunction("analyzeTopic") {
      topic: String,
      apiKey: String,
      maxResults: Int,
      since: String,
      length: String,
      sort: String,
      promise: Promise ->

      pendingPromises.add(promise)
      try {
        executor.execute {
          try {
            val context = applicationContext()
            val outputDirectory = File(context.filesDir, "scout-reports")
            if (!outputDirectory.exists() && !outputDirectory.mkdirs()) {
              throw IllegalStateException("Could not create the private research report folder.")
            }
            val result = python()
              .getModule("scout")
              .callAttr(
                "run_for_android",
                topic,
                apiKey,
                maxResults,
                since,
                length,
                sort,
                outputDirectory.absolutePath,
              )
              .toJava(String::class.java)
            pruneOldWorkbooks(outputDirectory)
            if (pendingPromises.remove(promise)) {
              promise.resolve(result)
            }
          } catch (error: Exception) {
            if (pendingPromises.remove(promise)) {
              promise.reject(
                "PYTHON_SCOUT_FAILED",
                error.localizedMessage ?: "The embedded Python research engine failed.",
                error,
              )
            }
          }
        }
      } catch (error: RejectedExecutionException) {
        if (pendingPromises.remove(promise)) {
          if (executor.isShutdown) {
            promise.reject("PYTHON_SCOUT_CLOSED", "The Python research engine is shutting down.", error)
          } else {
            promise.reject(
              "PYTHON_SCOUT_BUSY",
              "Python Scout is busy with another scan. Please wait a moment and try again.",
              error,
            )
          }
        }
      }
    }

    AsyncFunction("openWorkbook") { fileName: String, promise: Promise ->
      try {
        val context = applicationContext()
        val reportDirectory = File(context.filesDir, "scout-reports").canonicalFile
        val reportFile = File(reportDirectory, fileName).canonicalFile
        if (reportFile.parentFile != reportDirectory || !reportFile.isFile) {
          throw IllegalArgumentException("The requested Excel workbook does not exist.")
        }
        val uri = FileProvider.getUriForFile(
          context,
          context.packageName + ".scout-python.files",
          reportFile,
        )
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
          clipData = ClipData.newUri(context.contentResolver, reportFile.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(viewIntent)
        promise.resolve(true)
      } catch (error: ActivityNotFoundException) {
        promise.reject(
          "PYTHON_SCOUT_NO_VIEWER",
          "No spreadsheet app is installed to open .xlsx files. Install Excel or Google Sheets, or use Share.",
          error,
        )
      } catch (error: Exception) {
        promise.reject(
          "PYTHON_SCOUT_OPEN_FAILED",
          error.localizedMessage ?: "Could not open the Excel workbook.",
          error,
        )
      }
    }

    AsyncFunction("shareWorkbook") { fileName: String, promise: Promise ->
      try {
        val context = applicationContext()
        val reportDirectory = File(context.filesDir, "scout-reports").canonicalFile
        val reportFile = File(reportDirectory, fileName).canonicalFile
        if (reportFile.parentFile != reportDirectory || !reportFile.isFile) {
          throw IllegalArgumentException("The requested Excel workbook does not exist.")
        }
        val uri = FileProvider.getUriForFile(
          context,
          context.packageName + ".scout-python.files",
          reportFile,
        )
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
          type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          putExtra(Intent.EXTRA_STREAM, uri)
          clipData = ClipData.newUri(context.contentResolver, reportFile.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, "Share YouTube research workbook").apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(chooser)
        promise.resolve(true)
      } catch (error: Exception) {
        promise.reject(
          "PYTHON_SCOUT_SHARE_FAILED",
          error.localizedMessage ?: "Could not share the Excel workbook.",
          error,
        )
      }
    }

    OnDestroy {
      executor.shutdownNow()
      val unsettled = synchronized(pendingPromises) {
        val copy = pendingPromises.toList()
        pendingPromises.clear()
        copy
      }
      for (pending in unsettled) {
        pending.reject("PYTHON_SCOUT_CLOSED", "The Python research engine was closed.", null)
      }
    }
  }
}
