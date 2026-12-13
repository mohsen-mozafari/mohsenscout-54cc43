package com.example.mohsenscout.data.translation

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import com.example.mohsenscout.data.local.CachedTranslationEntity
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.data.local.ScoutDao
import com.example.mohsenscout.model.GlossaryEntry
import com.example.mohsenscout.model.ModelStatus
import com.example.mohsenscout.model.Story
import com.example.mohsenscout.model.TranslatedArticle
import com.example.mohsenscout.model.TranslatedStory
import com.example.mohsenscout.model.TranslatedVideo
import com.example.mohsenscout.model.TranslationMode
import com.example.mohsenscout.model.Video
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
import com.google.android.gms.tasks.Task
import com.google.mlkit.common.MlKitException
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

class ScoutTranslator(
    private val context: Context,
    private val dao: ScoutDao,
    private val prefs: PreferencesRepository,
) {
    private val json = Json { ignoreUnknownKeys = true }
    private val mlKitMutex = Mutex()
    private val memoryCache = LinkedHashMap<String, Pair<String, Any>>()

    private val _modelStatus = MutableStateFlow(ModelStatus.CHECKING)
    val modelStatus: StateFlow<ModelStatus> = _modelStatus.asStateFlow()

    private val _modelProblem = MutableStateFlow("")
    val modelProblem: StateFlow<String> = _modelProblem.asStateFlow()

    private var translatorInstance: Translator? = null

    private fun getOrCreateTranslator(): Translator {
        return translatorInstance ?: Translation.getClient(
            TranslatorOptions.Builder()
                .setSourceLanguage(TranslateLanguage.ENGLISH)
                .setTargetLanguage(TranslateLanguage.PERSIAN)
                .build()
        ).also { translatorInstance = it }
    }

    private fun persianRemoteModel() = TranslateRemoteModel.Builder(TranslateLanguage.PERSIAN).build()

    private suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { cont ->
        addOnSuccessListener { result -> cont.resume(result) }
        addOnFailureListener { e -> cont.resumeWithException(e) }
        addOnCanceledListener { cont.cancel() }
    }

    private fun isInternetAvailable(): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager ?: return true
        val net = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(net) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }

    suspend fun checkOfflinePackStatus() {
        _modelStatus.value = ModelStatus.CHECKING
        _modelProblem.value = ""
        try {
            val ready = mlKitMutex.withLock {
                RemoteModelManager.getInstance().isModelDownloaded(persianRemoteModel()).awaitResult()
            }
            _modelStatus.value = if (ready) ModelStatus.READY else ModelStatus.NOT_DOWNLOADED
        } catch (e: Exception) {
            _modelStatus.value = ModelStatus.ERROR
            _modelProblem.value = e.message ?: "Could not check offline Persian pack."
        }
    }

    suspend fun downloadOrRepairOfflinePack(repair: Boolean = false) {
        _modelStatus.value = ModelStatus.DOWNLOADING
        _modelProblem.value = ""
        try {
            mlKitMutex.withLock {
                val manager = RemoteModelManager.getInstance()
                val model = persianRemoteModel()
                val installed = manager.isModelDownloaded(model).awaitResult()
                val gmsStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
                val gmsAvailable = gmsStatus == ConnectionResult.SUCCESS

                var outcome: ScoutModelRepairPolicy.VerificationOutcome? = null
                var mlCode: Int? = null
                if (installed && repair) {
                    val verificationInput = try {
                        val tr = getOrCreateTranslator()
                        val sample = tr.translate("Hello").awaitResult()
                        ScoutModelRepairPolicy.VerificationInput(succeeded = true, translatedSample = sample)
                    } catch (e: Exception) {
                        val code = (e as? MlKitException)?.errorCode
                        mlCode = code
                        ScoutModelRepairPolicy.VerificationInput(succeeded = false, mlKitErrorCode = code, errorMessage = e.message)
                    }
                    outcome = ScoutModelRepairPolicy.classifyVerification(verificationInput)
                }

                when (val action = ScoutModelRepairPolicy.decideRepair(
                    playServicesAvailable = gmsAvailable,
                    playServicesStatusCode = gmsStatus,
                    modelInstalled = installed,
                    explicitRepair = repair,
                    hasInternet = isInternetAvailable(),
                    verification = outcome,
                    verificationMlKitCode = mlCode,
                )) {
                    ScoutModelRepairPolicy.RepairAction.KeepInstalled -> Unit
                    ScoutModelRepairPolicy.RepairAction.DownloadFresh -> {
                        val cond = DownloadConditions.Builder().build()
                        getOrCreateTranslator().downloadModelIfNeeded(cond).awaitResult()
                    }
                    ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload -> {
                        manager.deleteDownloadedModel(model).awaitResult()
                        translatorInstance?.close()
                        translatorInstance = null
                        val cond = DownloadConditions.Builder().build()
                        getOrCreateTranslator().downloadModelIfNeeded(cond).awaitResult()
                    }
                    is ScoutModelRepairPolicy.RepairAction.PreserveAndFail -> {
                        throw IllegalStateException(action.message)
                    }
                }
            }
            _modelStatus.value = ModelStatus.READY
            _modelProblem.value = ""
        } catch (e: Exception) {
            _modelStatus.value = ModelStatus.ERROR
            _modelProblem.value = e.message ?: "Could not install the Persian offline pack."
        }
    }

    suspend fun getCachedStoryTranslation(story: Story): TranslatedStory? {
        val glossary = dao.getGlossary().map { GlossaryEntry(it.id, it.source, it.target) }
        val fp = storyFingerprint(story, glossary)
        synchronized(memoryCache) {
            memoryCache["story:${story.id}"]?.let { (cachedFp, value) ->
                if (cachedFp == fp) return value as? TranslatedStory
            }
        }
        val row = dao.getCachedTranslation("story", story.id) ?: return null
        if (row.fingerprint != fp) return null
        return runCatching { json.decodeFromString<TranslatedStory>(row.payloadJson) }.getOrNull()?.also {
            synchronized(memoryCache) { memoryCache["story:${story.id}"] = fp to it }
        }
    }

    suspend fun translateStory(story: Story): TranslatedStory {
        val glossary = dao.getGlossary().map { GlossaryEntry(it.id, it.source, it.target) }
        val fp = storyFingerprint(story, glossary)
        getCachedStoryTranslation(story)?.let { return it }

        val (fields, engine) = runTranslationWithGlossary(story.title, story.summary, story.body, glossary)
        val result = TranslatedStory(fields.first, fields.second, fields.third, engine)
        synchronized(memoryCache) { memoryCache["story:${story.id}"] = fp to result }
        dao.upsertCachedTranslation(
            CachedTranslationEntity(
                kind = "story",
                itemId = story.id,
                fingerprint = fp,
                payloadJson = json.encodeToString(TranslatedStory.serializer(), result),
                updatedAt = System.currentTimeMillis(),
            )
        )
        return result
    }

    suspend fun getCachedVideoTranslation(video: Video): TranslatedVideo? {
        val glossary = dao.getGlossary().map { GlossaryEntry(it.id, it.source, it.target) }
        val fp = videoFingerprint(video, glossary)
        synchronized(memoryCache) {
            memoryCache["video:${video.id}"]?.let { (cachedFp, value) ->
                if (cachedFp == fp) return value as? TranslatedVideo
            }
        }
        val row = dao.getCachedTranslation("video", video.id) ?: return null
        if (row.fingerprint != fp) return null
        return runCatching { json.decodeFromString<TranslatedVideo>(row.payloadJson) }.getOrNull()?.also {
            synchronized(memoryCache) { memoryCache["video:${video.id}"] = fp to it }
        }
    }

    suspend fun translateVideo(video: Video): TranslatedVideo {
        val glossary = dao.getGlossary().map { GlossaryEntry(it.id, it.source, it.target) }
        val fp = videoFingerprint(video, glossary)
        getCachedVideoTranslation(video)?.let { return it }

        val (fields, engine) = runTranslationWithGlossary(video.title, video.description.take(1200), "", glossary)
        val result = TranslatedVideo(fields.first, fields.second, engine)
        synchronized(memoryCache) { memoryCache["video:${video.id}"] = fp to result }
        dao.upsertCachedTranslation(
            CachedTranslationEntity(
                kind = "video",
                itemId = video.id,
                fingerprint = fp,
                payloadJson = json.encodeToString(TranslatedVideo.serializer(), result),
                updatedAt = System.currentTimeMillis(),
            )
        )
        return result
    }

    suspend fun translateArticle(storyId: String, title: String, paragraphs: List<String>): TranslatedArticle {
        val glossary = dao.getGlossary().map { GlossaryEntry(it.id, it.source, it.target) }
        val body = paragraphs.joinToString("\n\n")
        val fp = "$title|${body.hashCode()}|${glossarySig(glossary)}"
        synchronized(memoryCache) {
            memoryCache["article:$storyId"]?.let { (cachedFp, value) ->
                if (cachedFp == fp) return value as TranslatedArticle
            }
        }
        dao.getCachedTranslation("article", storyId)?.let { row ->
            if (row.fingerprint == fp) {
                runCatching { json.decodeFromString<TranslatedArticle>(row.payloadJson) }.getOrNull()?.let {
                    synchronized(memoryCache) { memoryCache["article:$storyId"] = fp to it }
                    return it
                }
            }
        }
        val (fields, engine) = runTranslationWithGlossary(title, "", body, glossary)
        val outParagraphs = fields.third.split(Regex("\\n{2,}")).map { it.trim() }.filter { it.isNotEmpty() }
            .ifEmpty { listOf(fields.third) }
        val result = TranslatedArticle(fields.first, outParagraphs, engine)
        synchronized(memoryCache) { memoryCache["article:$storyId"] = fp to result }
        dao.upsertCachedTranslation(
            CachedTranslationEntity(
                kind = "article",
                itemId = storyId,
                fingerprint = fp,
                payloadJson = json.encodeToString(TranslatedArticle.serializer(), result),
                updatedAt = System.currentTimeMillis(),
            )
        )
        return result
    }

    fun clearMemoryCache() = synchronized(memoryCache) { memoryCache.clear() }

    private suspend fun runTranslationWithGlossary(
        title: String,
        summary: String,
        body: String,
        glossary: List<GlossaryEntry>,
    ): Pair<Triple<String, String, String>, String> {
        val mode = prefs.getTranslationModeSnapshot()

        suspend fun translateUsing(fn: suspend (List<String>) -> List<String>): Triple<String, String, String> {
            return translateFields(title, summary, body) { rawParts ->
                val (protectedParts, tokens) = protectGlossaryTerms(rawParts, glossary)
                val out = fn(protectedParts)
                restoreGlossaryTerms(out, tokens)
            }
        }

        if (mode == TranslationMode.OFFLINE) {
            val res = translateUsing { parts -> translatePartsOffline(parts) }
            return res to "offline"
        }
        if (mode == TranslationMode.ONLINE) {
            val res = translateUsing { parts -> OnlineTranslator.translateParts(parts) }
            return res to "online"
        }

        // AUTO mode: prefer offline pack if already downloaded, else seamless online neural translation
        val offlineReady = runCatching {
            mlKitMutex.withLock {
                RemoteModelManager.getInstance().isModelDownloaded(persianRemoteModel()).awaitResult()
            }
        }.getOrDefault(false)

        if (offlineReady) {
            runCatching { translateUsing { parts -> translatePartsOffline(parts) } }
                .onSuccess {
                    _modelStatus.value = ModelStatus.READY
                    return it to "offline"
                }
        }
        val res = translateUsing { parts -> OnlineTranslator.translateParts(parts) }
        return res to "online"
    }

    private suspend fun translatePartsOffline(parts: List<String>): List<String> = mlKitMutex.withLock {
        val ready = RemoteModelManager.getInstance().isModelDownloaded(persianRemoteModel()).awaitResult()
        if (!ready) throw IllegalStateException("Offline Persian pack is not downloaded. Download it in Library or switch to Auto.")
        val tr = getOrCreateTranslator()
        val out = ArrayList<String>(parts.size)
        for (part in parts) {
            if (part.isBlank() || OnlineTranslator.isMostlyPersian(part)) {
                out.add(part)
            } else {
                out.add(tr.translate(part).awaitResult())
            }
        }
        out
    }

    private suspend fun translateFields(
        title: String,
        summary: String,
        body: String,
        translateFn: suspend (List<String>) -> List<String>,
    ): Triple<String, String, String> = withContext(Dispatchers.Default) {
        val inputs = ArrayList<String>()
        val reconstructors = listOf(title, summary, if (body == summary) "" else body).map { field ->
            splitForTranslation(field).map { part ->
                if (part.isBlank()) {
                    { _: List<String> -> part }
                } else {
                    val leading = Regex("^\\s*").find(part)?.value.orEmpty()
                    val trailing = Regex("\\s*$").find(part)?.value.orEmpty()
                    val idx = inputs.size
                    inputs.add(part.trim())
                    ({ out: List<String> -> leading + out[idx].trim() + trailing })
                }
            }
        }
        val output = if (inputs.isEmpty()) emptyList() else translateFn(inputs)
        if (output.size != inputs.size || output.any { it.isBlank() }) {
            throw IllegalStateException("Could not translate the complete story. Try again.")
        }
        val newTitle = reconstructors[0].joinToString("") { it(output) }
        val newSummary = reconstructors[1].joinToString("") { it(output) }
        val newBody = if (body == summary) newSummary else reconstructors[2].joinToString("") { it(output) }
        Triple(newTitle, newSummary, newBody)
    }

    companion object {
        fun asPersianLine(text: String): String =
            if (text.isBlank()) "" else if (text.startsWith("\u200F")) text else "\u200F$text"

        fun splitForTranslation(text: String): List<String> {
            if (text.isEmpty()) return listOf("")
            val chunks = ArrayList<String>()
            val paraSplit = Regex("(\\n+)")
            var pos = 0
            for (m in paraSplit.findAll(text)) {
                if (m.range.first > pos) splitParagraph(text.substring(pos, m.range.first), chunks)
                chunks.add(m.value)
                pos = m.range.last + 1
            }
            if (pos < text.length) splitParagraph(text.substring(pos), chunks)
            return chunks
        }

        private fun splitParagraph(paragraph: String, out: MutableList<String>) {
            if (paragraph.length <= 750 || paragraph.isBlank()) {
                out.add(paragraph)
                return
            }
            var remaining = paragraph
            while (remaining.length > 750) {
                val window = remaining.substring(0, 750)
                val matches = Regex("[.!?][”\"']?\\s+|\\s+").findAll(window).toList()
                val sentence = matches.lastOrNull { it.value.firstOrNull() in setOf('.', '!', '?') && it.range.first >= 250 }
                val bp = sentence ?: matches.lastOrNull()
                val n = if (bp != null && bp.range.first >= 1) {
                    bp.range.first + bp.value.trimEnd().length
                } else 750
                out.add(remaining.substring(0, n))
                remaining = remaining.substring(n)
                val ws = Regex("^\\s+").find(remaining)?.value
                if (!ws.isNullOrEmpty()) {
                    out.add(ws)
                    remaining = remaining.substring(ws.length)
                }
            }
            if (remaining.isNotEmpty()) out.add(remaining)
        }

        fun protectGlossaryTerms(
            parts: List<String>,
            glossary: List<GlossaryEntry>,
        ): Pair<List<String>, List<Pair<String, String>>> {
            val active = glossary.filter { it.source.isNotBlank() && it.target.isNotBlank() }
                .sortedByDescending { it.source.trim().length }
            if (active.isEmpty()) return parts to emptyList()
            var prefix = "XGLOSS"
            var salt = 0
            while (parts.any { it.uppercase().contains(prefix) }) {
                salt++
                prefix = "XGLOSS${salt}Q"
            }
            val tokens = ArrayList<Pair<String, String>>()
            val wordStart = Regex("^[\\p{L}\\p{N}_]")
            val wordEnd = Regex("[\\p{L}\\p{N}_]$")
            val nextParts = parts.map { raw ->
                var cur = raw
                for (entry in active) {
                    val src = entry.source.trim()
                    val lb = if (wordStart.containsMatchIn(src)) "(?<![\\p{L}\\p{N}_])" else ""
                    val rb = if (wordEnd.containsMatchIn(src)) "(?![\\p{L}\\p{N}_])" else ""
                    val re = Regex("$lb${Regex.escape(src)}$rb", RegexOption.IGNORE_CASE)
                    if (re.containsMatchIn(cur)) {
                        val token = "${prefix}${tokens.size}X"
                        tokens.add(token to entry.target.trim())
                        cur = re.replace(cur, token)
                    }
                }
                cur
            }
            return nextParts to tokens
        }

        fun restoreGlossaryTerms(parts: List<String>, tokens: List<Pair<String, String>>): List<String> {
            if (tokens.isEmpty()) return parts
            return parts.map { raw ->
                var cur = raw
                for ((tok, target) in tokens) {
                    cur = Regex(Regex.escape(tok), RegexOption.IGNORE_CASE).replace(cur) { Regex.escapeReplacement(target) }
                }
                cur
            }
        }

        private fun glossarySig(g: List<GlossaryEntry>): String =
            g.joinToString(";") { "${it.source}->${it.target}" }

        private fun storyFingerprint(s: Story, g: List<GlossaryEntry>): String =
            "${s.title.hashCode()}:${s.summary.hashCode()}:${s.body.hashCode()}:${glossarySig(g).hashCode()}"

        private fun videoFingerprint(v: Video, g: List<GlossaryEntry>): String =
            "${v.title.hashCode()}:${v.description.hashCode()}:${glossarySig(g).hashCode()}"
    }
}
