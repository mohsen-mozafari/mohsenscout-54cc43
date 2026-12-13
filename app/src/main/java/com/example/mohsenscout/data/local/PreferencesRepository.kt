package com.example.mohsenscout.data.local

import android.content.Context
import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.booleanPreferencesKey
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.intPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.core.stringSetPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.example.mohsenscout.model.QuotaTracker
import com.example.mohsenscout.model.ThemeMode
import com.example.mohsenscout.model.TranslationMode
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.serialization.json.Json
import java.time.ZoneId
import java.time.ZonedDateTime
import java.time.format.DateTimeFormatter

private val Context.scoutDataStore: DataStore<Preferences> by preferencesDataStore(name = "mohsen_scout_prefs")

class PreferencesRepository(private val context: Context) {
    private val json = Json { ignoreUnknownKeys = true }

    companion object {
        private val KEY_THEME = stringPreferencesKey("theme_mode")
        private val KEY_TRANSLATION_MODE = stringPreferencesKey("translation_mode")
        private val KEY_DISABLED_SOURCES = stringSetPreferencesKey("disabled_sources")
        private val KEY_ENCRYPTED_YT_KEY = stringPreferencesKey("encrypted_youtube_key")
        private val KEY_QUOTA_TRACKER = stringPreferencesKey("quota_tracker_json")
        private val KEY_REMINDER_ENABLED = booleanPreferencesKey("briefing_reminder_enabled")
        private val KEY_REMINDER_HOUR = intPreferencesKey("briefing_reminder_hour")
        private val KEY_REMINDER_MINUTE = intPreferencesKey("briefing_reminder_minute")

        const val DAILY_YOUTUBE_QUOTA_LIMIT = 10_000
        const val DAILY_YOUTUBE_SEARCH_LIMIT = 100
        private val PACIFIC_ZONE = ZoneId.of("America/Los_Angeles")
        private val DATE_FMT = DateTimeFormatter.ofPattern("yyyy-MM-dd")

        fun pacificTodayKey(): String = ZonedDateTime.now(PACIFIC_ZONE).format(DATE_FMT)
    }

    val themeMode: Flow<ThemeMode> = context.scoutDataStore.data.map { prefs ->
        val raw = prefs[KEY_THEME] ?: ThemeMode.COSMIC.id
        ThemeMode.entries.firstOrNull { it.id == raw } ?: ThemeMode.COSMIC
    }

    val translationMode: Flow<TranslationMode> = context.scoutDataStore.data.map { prefs ->
        val raw = prefs[KEY_TRANSLATION_MODE] ?: TranslationMode.AUTO.id
        TranslationMode.entries.firstOrNull { it.id == raw } ?: TranslationMode.AUTO
    }

    val disabledSources: Flow<Set<String>> = context.scoutDataStore.data.map { prefs ->
        prefs[KEY_DISABLED_SOURCES] ?: emptySet()
    }

    val encryptedApiKey: Flow<String> = context.scoutDataStore.data.map { prefs ->
        prefs[KEY_ENCRYPTED_YT_KEY] ?: ""
    }

    val youtubeApiKey: Flow<String> = encryptedApiKey.map { enc ->
        if (enc.isBlank()) "" else KeystoreCrypto.decrypt(enc)
    }

    val quotaTracker: Flow<QuotaTracker> = context.scoutDataStore.data.map { prefs ->
        val today = pacificTodayKey()
        val raw = prefs[KEY_QUOTA_TRACKER]
        val decoded = raw?.let { runCatching { json.decodeFromString<QuotaTracker>(it) }.getOrNull() }
        if (decoded == null || decoded.date != today) QuotaTracker(date = today) else decoded
    }

    val briefingEnabled: Flow<Boolean> = context.scoutDataStore.data.map { it[KEY_REMINDER_ENABLED] ?: false }
    val briefingTime: Flow<Pair<Int, Int>> = context.scoutDataStore.data.map {
        (it[KEY_REMINDER_HOUR] ?: 8) to (it[KEY_REMINDER_MINUTE] ?: 30)
    }

    suspend fun getTranslationModeSnapshot(): TranslationMode = translationMode.first()
    suspend fun getApiKeySnapshot(): String = youtubeApiKey.first()
    suspend fun getQuotaSnapshot(): QuotaTracker = quotaTracker.first()

    suspend fun setThemeMode(mode: ThemeMode) {
        context.scoutDataStore.edit { it[KEY_THEME] = mode.id }
    }

    suspend fun setTranslationMode(mode: TranslationMode) {
        context.scoutDataStore.edit { it[KEY_TRANSLATION_MODE] = mode.id }
    }

    suspend fun setYouTubeApiKey(rawKey: String) {
        val cleaned = rawKey.trim()
        context.scoutDataStore.edit { prefs ->
            if (cleaned.isEmpty()) prefs.remove(KEY_ENCRYPTED_YT_KEY)
            else prefs[KEY_ENCRYPTED_YT_KEY] = KeystoreCrypto.encrypt(cleaned)
        }
    }

    suspend fun toggleSourceEnabled(sourceName: String) {
        context.scoutDataStore.edit { prefs ->
            val current = prefs[KEY_DISABLED_SOURCES]?.toMutableSet() ?: mutableSetOf()
            if (sourceName in current) current.remove(sourceName) else current.add(sourceName)
            prefs[KEY_DISABLED_SOURCES] = current
        }
    }

    suspend fun setDisabledSources(names: Set<String>) {
        context.scoutDataStore.edit { it[KEY_DISABLED_SOURCES] = names }
    }

    suspend fun setBriefingSchedule(enabled: Boolean, hour: Int, minute: Int) {
        context.scoutDataStore.edit { prefs ->
            prefs[KEY_REMINDER_ENABLED] = enabled
            prefs[KEY_REMINDER_HOUR] = hour.coerceIn(0, 23)
            prefs[KEY_REMINDER_MINUTE] = minute.coerceIn(0, 59)
        }
    }

    suspend fun recordQuotaUsage(
        units: Int = 0,
        searchRequests: Int = 0,
        detailRequests: Int = 0,
        directLookups: Int = 0,
        keyTests: Int = 0,
        paginationRequests: Int = 0,
        uncertainSearchCalls: Int = 0,
        uncertainGeneralRequests: Int = 0,
    ) {
        val today = pacificTodayKey()
        context.scoutDataStore.edit { prefs ->
            val raw = prefs[KEY_QUOTA_TRACKER]
            val existing = raw?.let { runCatching { json.decodeFromString<QuotaTracker>(it) }.getOrNull() }
            val current = if (existing == null || existing.date != today) QuotaTracker(date = today) else existing
            val b = current.buckets
            val updated = current.copy(
                used = current.used + maxOf(0, units),
                searchCalls = current.searchCalls + maxOf(0, searchRequests),
                buckets = b.copy(
                    searchRequests = b.searchRequests + maxOf(0, searchRequests),
                    detailRequests = b.detailRequests + maxOf(0, detailRequests),
                    directLookups = b.directLookups + maxOf(0, directLookups),
                    keyTests = b.keyTests + maxOf(0, keyTests),
                    paginationRequests = b.paginationRequests + maxOf(0, paginationRequests),
                    uncertainRequests = b.uncertainRequests + maxOf(0, uncertainSearchCalls) + maxOf(0, uncertainGeneralRequests),
                    uncertainSearchCalls = b.uncertainSearchCalls + maxOf(0, uncertainSearchCalls),
                    uncertainGeneralRequests = b.uncertainGeneralRequests + maxOf(0, uncertainGeneralRequests),
                ),
            )
            prefs[KEY_QUOTA_TRACKER] = json.encodeToString(QuotaTracker.serializer(), updated)
        }
    }

    suspend fun resetQuotaCounter() {
        val today = pacificTodayKey()
        context.scoutDataStore.edit { prefs ->
            prefs[KEY_QUOTA_TRACKER] = json.encodeToString(QuotaTracker.serializer(), QuotaTracker(date = today))
        }
    }
}
