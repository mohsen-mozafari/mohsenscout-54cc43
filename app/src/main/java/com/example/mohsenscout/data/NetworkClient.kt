package com.example.mohsenscout.data

import com.example.mohsenscout.model.FeedHealthStatus
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.SourceDiagnostic
import com.example.mohsenscout.model.Story
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import okhttp3.ConnectionPool
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import java.io.IOException
import java.net.URI
import java.util.concurrent.TimeUnit

class HttpStatusException(val status: Int, val reason: String = "") :
    IOException("HTTP $status${if (reason.isNotBlank()) " ($reason)" else ""}")

object NetworkClient {
    private const val READER_UA = "MohsenScout/1.0 (+https://nasa.gov; RSS Reader)"
    private const val BROWSER_UA =
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36"
    private const val FEED_ACCEPT =
        "application/rss+xml, application/atom+xml, application/xml, text/xml, application/feed+json, application/json;q=0.9, */*;q=0.5"
    private const val MAX_BODY_BYTES = 5_000_000

    val okHttp: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .writeTimeout(12, TimeUnit.SECONDS)
        .followRedirects(true)
        .followSslRedirects(true)
        .connectionPool(ConnectionPool(8, 2, TimeUnit.MINUTES))
        .build()

    private val parser = FeedParserCore()

    suspend fun fetchText(
        url: String,
        headers: Map<String, String> = emptyMap(),
        timeoutSeconds: Long = 15L,
    ): String = withContext(Dispatchers.IO) {
        val client = if (timeoutSeconds != 15L) {
            okHttp.newBuilder().readTimeout(timeoutSeconds, TimeUnit.SECONDS).build()
        } else okHttp

        val reqBuilder = Request.Builder().url(url).get()
        headers.forEach { (k, v) -> reqBuilder.header(k, v) }
        client.newCall(reqBuilder.build()).execute().use { response ->
            consumeResponseText(response)
        }
    }

    private fun consumeResponseText(response: Response): String {
        if (!response.isSuccessful) {
            throw HttpStatusException(response.code, response.message)
        }
        val body = response.body ?: return ""
        val source = body.source()
        source.request(MAX_BODY_BYTES.toLong() + 1)
        val buffer = source.buffer
        val count = minOf(buffer.size, MAX_BODY_BYTES.toLong())
        return buffer.clone().readString(count, Charsets.UTF_8)
    }

    private fun headersForFeed(url: String, useBrowserUa: Boolean): Map<String, String> {
        val host = runCatching { URI(url).host?.lowercase() }.getOrNull() ?: ""
        val map = linkedMapOf(
            "User-Agent" to if (useBrowserUa) BROWSER_UA else READER_UA,
            "Accept" to FEED_ACCEPT,
            "Accept-Language" to "en-US,en;q=0.9",
        )
        if (host.endsWith("google.com") || host.endsWith("youtube.com")) {
            map["Cookie"] = "SOCS=CAI"
        }
        return map
    }

    private fun looksLikeHtml(text: String): Boolean {
        val start = text.trimStart().take(320).lowercase()
        return start.startsWith("<!doctype html") || start.startsWith("<html")
    }

    private fun discoverAlternateFeeds(html: String, baseUrl: String): List<String> {
        val found = LinkedHashSet<String>()
        val linkRe = Regex("""<link\b([^>]+)>""", RegexOption.IGNORE_CASE)
        val typeRe = Regex("""\btype\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        val relRe = Regex("""\brel\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        val hrefRe = Regex("""\bhref\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        for (m in linkRe.findAll(html)) {
            val attrs = m.groupValues[1]
            val rel = relRe.find(attrs)?.groupValues?.getOrNull(1)?.lowercase() ?: ""
            val type = typeRe.find(attrs)?.groupValues?.getOrNull(1)?.lowercase() ?: ""
            if (rel.contains("alternate") && (type.contains("rss") || type.contains("atom") || type.contains("xml") || type.contains("feed+json"))) {
                val href = hrefRe.find(attrs)?.groupValues?.getOrNull(1) ?: continue
                FeedParserCore.httpUrl(href, baseUrl, clean = false)?.let {
                    if (FeedParserCore.isPublicHttpUrl(it)) found.add(it)
                }
            }
        }
        return found.toList()
    }

    private fun pairedYouTubeAtomFallback(feedUrl: String): String? {
        return try {
            val uri = URI(feedUrl)
            if (uri.host?.contains("youtube.com") != true || uri.rawPath != "/feeds/videos.xml") return null
            val q = uri.rawQuery ?: return null
            if (q.contains("playlist_id=UU")) {
                val cid = "UC" + q.substringAfter("playlist_id=UU").substringBefore('&')
                "https://www.youtube.com/feeds/videos.xml?channel_id=$cid"
            } else if (q.contains("channel_id=UC")) {
                val pid = "UU" + q.substringAfter("channel_id=UC").substringBefore('&')
                "https://www.youtube.com/feeds/videos.xml?playlist_id=$pid"
            } else null
        } catch (_: Exception) {
            null
        }
    }

    suspend fun fetchSource(source: Source): Pair<List<Story>, SourceDiagnostic> {
        val startMs = System.currentTimeMillis()
        val primary = source.feed
        if (primary.isNullOrBlank()) {
            return emptyList<Story>() to SourceDiagnostic(
                name = source.name,
                site = source.site,
                feedUrl = null,
                status = FeedHealthStatus.REFERENCE,
                storyCount = 0,
                latencyMs = 0L,
            )
        }

        val candidates = LinkedHashSet<String>().apply {
            add(primary)
            addAll(source.fallbackFeeds)
            pairedYouTubeAtomFallback(primary)?.let { add(it) }
        }.toMutableList()

        var lastError: String? = null
        var idx = 0
        while (idx < candidates.size && idx < 6) {
            val candidateUrl = candidates[idx]
            idx++
            if (!FeedParserCore.isPublicHttpUrl(candidateUrl)) continue
            try {
                var raw = try {
                    fetchText(candidateUrl, headersForFeed(candidateUrl, useBrowserUa = false))
                } catch (e: HttpStatusException) {
                    if (e.status == 403 || e.status == 406 || e.status == 429) {
                        fetchText(candidateUrl, headersForFeed(candidateUrl, useBrowserUa = true))
                    } else throw e
                }
                if (looksLikeHtml(raw)) {
                    val altDiscovered = discoverAlternateFeeds(raw, candidateUrl)
                    for (alt in altDiscovered) {
                        if (alt !in candidates) candidates.add(alt)
                    }
                    // Retry with browser UA once if initial wasn't already browser UA
                    val retry = runCatching {
                        fetchText(candidateUrl, headersForFeed(candidateUrl, useBrowserUa = true))
                    }.getOrNull()
                    if (retry != null && !looksLikeHtml(retry)) {
                        raw = retry
                    }
                }
                val parsed = withContext(Dispatchers.Default) {
                    parser.parseFeedToStories(raw, source, maxEntries = 35)
                }
                val latency = System.currentTimeMillis() - startMs
                return parsed to SourceDiagnostic(
                    name = source.name,
                    site = source.site,
                    feedUrl = candidateUrl,
                    status = if (parsed.isNotEmpty()) FeedHealthStatus.OK else FeedHealthStatus.DEGRADED,
                    storyCount = parsed.size,
                    latencyMs = latency,
                )
            } catch (e: Exception) {
                lastError = e.message ?: "Request failed"
            }
        }

        return emptyList<Story>() to SourceDiagnostic(
            name = source.name,
            site = source.site,
            feedUrl = primary,
            status = FeedHealthStatus.UNAVAILABLE,
            storyCount = 0,
            latencyMs = System.currentTimeMillis() - startMs,
            error = lastError,
        )
    }

    suspend fun fetchAllSources(sources: List<Source>): Pair<List<Story>, List<SourceDiagnostic>> = coroutineScope {
        val semaphore = Semaphore(8)
        val results = sources.map { src ->
            async {
                semaphore.withPermit {
                    fetchSource(src)
                }
            }
        }.awaitAll()

        val deduped = LinkedHashMap<String, Story>()
        val diagnostics = ArrayList<SourceDiagnostic>(results.size)
        for ((stories, diag) in results) {
            diagnostics.add(diag)
            for (story in stories) {
                val existing = deduped[story.id]
                if (existing == null || (existing.image == null && story.image != null)) {
                    deduped[story.id] = story
                }
            }
        }
        val sorted = deduped.values.sortedWith { a, b -> FeedParserCore.compareStories(a, b) }
        sorted to diagnostics
    }

    data class ExtractedArticle(val title: String?, val paragraphs: List<String>, val ogImage: String?)

    suspend fun fetchFullArticle(articleUrl: String): ExtractedArticle {
        if (!FeedParserCore.isPublicHttpUrl(articleUrl)) {
            throw IllegalArgumentException("Only public HTTP/HTTPS article URLs are supported.")
        }
        val html = fetchText(
            articleUrl,
            headers = mapOf(
                "User-Agent" to BROWSER_UA,
                "Accept" to "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
                "Accept-Language" to "en-US,en;q=0.9",
            ),
        )
        return withContext(Dispatchers.Default) {
            extractArticleFromHtml(html, articleUrl)
        }
    }

    suspend fun recoverOpenGraphImage(articleUrl: String): String? {
        return runCatching {
            if (!FeedParserCore.isPublicHttpUrl(articleUrl)) return null
            val html = fetchText(
                articleUrl,
                headers = mapOf(
                    "User-Agent" to BROWSER_UA,
                    "Accept" to "text/html,application/xhtml+xml,*/*;q=0.8",
                ),
                timeoutSeconds = 10L,
            )
            extractOpenGraphImage(html, articleUrl)
        }.getOrNull()
    }

    fun extractOpenGraphImage(html: String, baseUrl: String): String? {
        val metaRe = Regex("""<meta\b([^>]+)>""", RegexOption.IGNORE_CASE)
        val propRe = Regex("""\b(?:property|name)\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        val contentRe = Regex("""\bcontent\s*=\s*["']([^"']+)["']""", RegexOption.IGNORE_CASE)
        val candidates = ArrayList<String>()
        for (m in metaRe.findAll(html.take(65_000))) {
            val attrs = m.groupValues[1]
            val key = propRe.find(attrs)?.groupValues?.getOrNull(1)?.lowercase() ?: continue
            if (key in setOf("og:image", "og:image:secure_url", "twitter:image", "twitter:image:src")) {
                val raw = contentRe.find(attrs)?.groupValues?.getOrNull(1) ?: continue
                FeedParserCore.httpUrl(FeedParserCore.decodeHtmlEntities(raw), baseUrl, clean = false)?.let {
                    if (FeedParserCore.isPublicHttpUrl(it)) candidates.add(it)
                }
            }
        }
        return candidates.firstOrNull()
    }

    fun extractArticleFromHtml(html: String, baseUrl: String): ExtractedArticle {
        val ogImage = extractOpenGraphImage(html, baseUrl)
        val titleMatch = Regex("""<title[^>]*>([\s\S]*?)</title>""", RegexOption.IGNORE_CASE).find(html)
        val title = titleMatch?.groupValues?.getOrNull(1)
            ?.replace(Regex("""\s+"""), " ")?.trim()
            ?.let { FeedParserCore.decodeHtmlEntities(it) }

        val scope = Regex("""<article\b[^>]*>([\s\S]*?)</article>""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            ?: Regex("""<main\b[^>]*>([\s\S]*?)</main>""", RegexOption.IGNORE_CASE).find(html)?.groupValues?.getOrNull(1)
            ?: html

        val cleaned = scope
            .replace(Regex("""<(script|style|noscript|svg|nav|header|footer|aside|form|iframe)\b[^>]*>[\s\S]*?</\1>""", RegexOption.IGNORE_CASE), " ")
            .replace(Regex("""<!--[\s\S]*?-->"""), " ")

        val pRe = Regex("""<(p|h2|h3|blockquote)\b[^>]*>([\s\S]*?)</\1>""", RegexOption.IGNORE_CASE)
        val seen = LinkedHashSet<String>()
        for (m in pRe.findAll(cleaned)) {
            val rawText = m.groupValues[2]
                .replace(Regex("""<[^>]+>"""), " ")
                .replace(Regex("""\s+"""), " ")
                .trim()
            val text = FeedParserCore.decodeHtmlEntities(rawText)
            if (text.length < 35) continue
            val lower = text.lowercase()
            if (lower.contains("cookie policy") ||
                lower.contains("all rights reserved") ||
                lower.contains("subscribe to our newsletter") ||
                lower.contains("accept cookies")
            ) continue
            seen.add(text)
            if (seen.size >= 60) break
        }
        return ExtractedArticle(title = title, paragraphs = seen.toList(), ogImage = ogImage)
    }
}
