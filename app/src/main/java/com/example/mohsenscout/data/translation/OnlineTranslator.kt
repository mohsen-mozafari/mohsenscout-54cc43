package com.example.mohsenscout.data.translation

import com.example.mohsenscout.data.HttpStatusException
import com.example.mohsenscout.data.NetworkClient
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

object OnlineTranslator {
    private val SCRIPT_RE = Regex("[\\u0600-\\u06FF\\uFB50-\\uFDFF\\uFE70-\\uFEFF]")
    private val ARABIC_ONLY_RE = Regex("[\\u0629\\u064A\\u0643\\u0649\\u0623\\u0625\\u0624]")
    private val PERSIAN_EXCL_RE = Regex("[\\u067E\\u0686\\u0698\\u06AF\\u06A9\\u06CC]")
    private val LATIN_RE = Regex("[A-Za-z]")

    fun isMostlyPersian(text: String): Boolean {
        val scriptCount = SCRIPT_RE.findAll(text).count()
        if (scriptCount < 3) return false
        val arabicOnlyCount = ARABIC_ONLY_RE.findAll(text).count()
        val persianCount = PERSIAN_EXCL_RE.findAll(text).count()
        if (arabicOnlyCount > 0 && persianCount == 0) return false
        if (arabicOnlyCount >= 2 && arabicOnlyCount > persianCount) return false
        val latinCount = LATIN_RE.findAll(text).count()
        return scriptCount.toDouble() / (scriptCount + latinCount) >= 0.65
    }

    fun splitUtf8ByBytesWithSeparators(text: String, maxBytes: Int = 440): Pair<List<String>, List<String>> {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return emptyList<String>() to emptyList()
        if (trimmed.toByteArray(StandardCharsets.UTF_8).size <= maxBytes) {
            return listOf(trimmed) to emptyList()
        }

        val chunks = ArrayList<String>()
        val separators = ArrayList<String>()
        var start = 0
        while (start < trimmed.length) {
            val wsStart = start
            while (start < trimmed.length && trimmed[start].isWhitespace()) start++
            if (start >= trimmed.length) break
            if (chunks.isNotEmpty()) separators.add(trimmed.substring(wsStart, start))

            var end = start
            var byteLen = 0
            var lastWs = -1
            while (end < trimmed.length) {
                val cp = trimmed.codePointAt(end)
                val charCount = Character.charCount(cp)
                val chBytes = String(Character.toChars(cp)).toByteArray(StandardCharsets.UTF_8).size
                if (byteLen + chBytes > maxBytes) break
                byteLen += chBytes
                if (Character.isWhitespace(cp)) lastWs = end
                end += charCount
            }
            if (end == start) {
                end = start + Character.charCount(trimmed.codePointAt(start))
            } else if (end < trimmed.length && lastWs > start) {
                end = lastWs
            }
            val piece = trimmed.substring(start, end).trim()
            if (piece.isNotEmpty()) chunks.add(piece)
            start = end
        }
        return chunks to separators
    }

    private suspend fun googleGtxTranslate(text: String): String = withContext(Dispatchers.IO) {
        val encoded = URLEncoder.encode(text, StandardCharsets.UTF_8)
        val url = "https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=fa&dt=t&q=$encoded"
        val raw = NetworkClient.fetchText(url, mapOf("Accept" to "application/json"), timeoutSeconds = 10L)
        val root = JSONArray(raw)
        val segments = root.optJSONArray(0) ?: throw IllegalStateException("Unexpected Google Translate response.")
        val sb = StringBuilder()
        for (i in 0 until segments.length()) {
            val seg = segments.optJSONArray(i) ?: continue
            val t = seg.optString(0, "")
            sb.append(t)
        }
        val out = sb.toString().trim()
        if (out.isEmpty()) throw IllegalStateException("Google Translate returned empty text.")
        out
    }

    private suspend fun myMemoryTranslateChunk(chunk: String): String = withContext(Dispatchers.IO) {
        val encoded = URLEncoder.encode(chunk, StandardCharsets.UTF_8)
        val url = "https://api.mymemory.translated.net/get?q=$encoded&langpair=autodetect|fa"
        val raw = NetworkClient.fetchText(url, mapOf("Accept" to "application/json"), timeoutSeconds = 10L)
        val obj = JSONObject(raw)
        val status = obj.optInt("responseStatus", 200)
        val translated = obj.optJSONObject("responseData")?.optString("translatedText", "")?.trim().orEmpty()
        if (translated.isEmpty() || status == 403 || status == 429) {
            throw IllegalStateException(
                if (status == 429) "MyMemory rate limit reached. Try offline mode."
                else "Fallback translation service is unavailable."
            )
        }
        translated
    }

    private suspend fun myMemoryTranslate(text: String): String {
        val (chunks, seps) = splitUtf8ByBytesWithSeparators(text, 440)
        if (chunks.isEmpty()) return ""
        if (chunks.size == 1) return myMemoryTranslateChunk(chunks[0])
        val sb = StringBuilder()
        chunks.forEachIndexed { i, chunk ->
            if (i > 0) sb.append(seps.getOrNull(i - 1) ?: " ")
            sb.append(myMemoryTranslateChunk(chunk))
        }
        return sb.toString()
    }

    suspend fun translateSingle(text: String): String {
        val trimmed = text.trim()
        if (trimmed.isEmpty()) return ""
        if (isMostlyPersian(trimmed)) return trimmed
        return try {
            withRetry { googleGtxTranslate(trimmed) }
        } catch (_: Exception) {
            withRetry { myMemoryTranslate(trimmed) }
        }
    }

    private suspend fun withRetry(block: suspend () -> String): String {
        var lastErr: Throwable? = null
        repeat(2) { attempt ->
            try {
                return block()
            } catch (e: Exception) {
                lastErr = e
                val retryable = e !is HttpStatusException || e.status >= 500
                if (!retryable || attempt == 1) throw e
                delay(400L * (attempt + 1))
            }
        }
        throw lastErr ?: IllegalStateException("Translation failed.")
    }

    suspend fun translateParts(parts: List<String>): List<String> = coroutineScope {
        if (parts.isEmpty()) return@coroutineScope emptyList()
        val semaphore = Semaphore(3)
        parts.map { part ->
            async {
                semaphore.withPermit {
                    translateSingle(part)
                }
            }
        }.awaitAll()
    }
}
