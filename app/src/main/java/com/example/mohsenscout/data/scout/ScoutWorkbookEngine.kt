package com.example.mohsenscout.data.scout

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import com.example.mohsenscout.data.local.PreferencesRepository
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.data.youtube.YouTubeApiException
import com.example.mohsenscout.data.youtube.YouTubeQuotaLimitException
import com.example.mohsenscout.model.ScoutChannelRow
import com.example.mohsenscout.model.ScoutReportFile
import com.example.mohsenscout.model.ScoutRunConfig
import com.example.mohsenscout.model.ScoutVideoRow
import com.example.mohsenscout.model.ScoutWorkbookResult
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.BufferedOutputStream
import java.io.File
import java.io.FileOutputStream
import java.text.SimpleDateFormat
import java.time.Instant
import java.time.ZoneOffset
import java.time.format.DateTimeFormatter
import java.util.Date
import java.util.Locale
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.round

/**
 * Pure-Kotlin implementation of the YouTube Outlier & Channel Intelligence workbook exporter.
 * Replaces the Python/openpyxl bridge cleanly without external native runtimes.
 */
class ScoutWorkbookEngine(
    private val context: Context,
    private val apiClient: YouTubeApiClient,
    private val prefs: PreferencesRepository,
) {
    companion object {
        fun matchesLengthFilter(durationSec: Int, length: String): Boolean = when (length) {
            "short" -> durationSec in 1..180
            "medium" -> durationSec in 181..1200
            "long" -> durationSec > 1200
            else -> true
        }
    }

    private val reportsDir: File by lazy {
        File(context.filesDir, "scout-reports").apply { mkdirs() }
    }

    private suspend fun callSearchTracked(params: Map<String, String>, apiKey: String) =
        try {
            val res = apiClient.callApiJson("search", params, apiKey)
            prefs.recordQuotaUsage(searchRequests = 1)
            res
        } catch (e: YouTubeApiException) {
            prefs.recordQuotaUsage(searchRequests = 1)
            throw e
        } catch (e: Exception) {
            prefs.recordQuotaUsage(uncertainSearchCalls = 1)
            throw e
        }

    private suspend fun callDetailTracked(endpoint: String, params: Map<String, String>, apiKey: String) =
        try {
            val res = apiClient.callApiJson(endpoint, params, apiKey)
            prefs.recordQuotaUsage(units = 1, detailRequests = 1)
            res
        } catch (e: YouTubeApiException) {
            prefs.recordQuotaUsage(units = 1, detailRequests = 1)
            throw e
        } catch (e: Exception) {
            prefs.recordQuotaUsage(uncertainGeneralRequests = 1)
            throw e
        }

    suspend fun runScout(
        config: ScoutRunConfig,
        apiKey: String,
        onProgress: (String) -> Unit = {},
    ): ScoutWorkbookResult = withContext(Dispatchers.IO) {
        val cleanTopic = config.topic.trim()
        require(cleanTopic.isNotEmpty()) { "Enter a topic or keyword to scout." }
        val cleanKey = apiKey.trim()
        require(cleanKey.isNotEmpty()) { "Configure a YouTube Data API v3 key in Library first." }

        if (!apiClient.hasSearchQuota(1)) {
            throw YouTubeQuotaLimitException("Daily YouTube search-call limit (100/day) reached.")
        }
        if (!apiClient.hasGeneralQuota(3)) {
            throw YouTubeQuotaLimitException("Daily YouTube general API quota reached.")
        }

        val maxResults = config.maxResults.coerceIn(5, 50)
        val fetchCount = if (config.length in setOf("short", "medium", "long")) {
            minOf(50, max(maxResults * 2, 35))
        } else {
            maxResults
        }
        var unitsUsed = 0
        var searchCallsUsed = 0

        val nowMs = System.currentTimeMillis()
        val cutoffMs = when (config.since) {
            "hour" -> nowMs - 3_600_000L
            "today" -> nowMs - 86_400_000L
            "week" -> nowMs - 7L * 86_400_000L
            "month" -> nowMs - 30L * 86_400_000L
            "year" -> nowMs - 365L * 86_400_000L
            else -> null
        }
        val publishedAfterIso = cutoffMs?.let {
            DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(it).atOffset(ZoneOffset.UTC))
        }

        val searchParams = linkedMapOf(
            "part" to "snippet",
            "type" to "video",
            "q" to cleanTopic,
            "maxResults" to fetchCount.toString(),
            "order" to when (config.sort) {
                "views" -> "viewCount"
                "recent" -> "date"
                else -> "relevance"
            },
            "safeSearch" to "none",
        )
        if (config.length in setOf("short", "medium", "long")) searchParams["videoDuration"] = config.length
        if (publishedAfterIso != null) searchParams["publishedAfter"] = publishedAfterIso

        onProgress("Searching YouTube for \"$cleanTopic\"...")
        val searchJson = callSearchTracked(searchParams, cleanKey)
        searchCallsUsed += 1

        val searchItems = searchJson.optJSONArray("items")
        val videoIds = ArrayList<String>()
        if (searchItems != null) {
            for (i in 0 until searchItems.length()) {
                val vid = searchItems.optJSONObject(i)?.optJSONObject("id")?.optString("videoId").orEmpty()
                if (vid.isNotBlank() && vid !in videoIds) videoIds.add(vid)
            }
        }
        if (videoIds.isEmpty()) {
            throw IllegalStateException("No YouTube videos found matching \"$cleanTopic\".")
        }

        onProgress("Fetching video statistics (${videoIds.size} videos)...")
        val videosJson = callDetailTracked(
            "videos",
            mapOf("part" to "snippet,statistics,contentDetails", "id" to videoIds.joinToString(",")),
            cleanKey,
        )
        unitsUsed += 1

        val videoArr = videosJson.optJSONArray("items") ?: throw IllegalStateException("YouTube returned no video details.")

        val categoryNames = runCatching {
            val catJson = callDetailTracked(
                "videoCategories",
                mapOf("part" to "snippet", "regionCode" to "US"),
                cleanKey,
            )
            unitsUsed += 1
            val map = HashMap<String, String>()
            val cats = catJson.optJSONArray("items")
            if (cats != null) {
                for (i in 0 until cats.length()) {
                    val c = cats.optJSONObject(i) ?: continue
                    map[c.optString("id")] = c.optJSONObject("snippet")?.optString("title").orEmpty()
                }
            }
            map
        }.getOrDefault(emptyMap())

        data class ParsedItem(
            val item: org.json.JSONObject,
            val durSec: Int,
            val pubMs: Long,
        )

        val filteredItems = ArrayList<ParsedItem>()
        for (i in 0 until videoArr.length()) {
            val item = videoArr.optJSONObject(i) ?: continue
            val sn = item.optJSONObject("snippet") ?: continue
            val cd = item.optJSONObject("contentDetails")
            val durSec = OpenOutlierScorer.parseDurationToSeconds(cd?.optString("duration"))
            if (!matchesLengthFilter(durSec, config.length)) continue
            val pubIso = sn.optString("publishedAt")
            val pubMs = runCatching { Instant.parse(pubIso).toEpochMilli() }.getOrNull() ?: nowMs
            if (cutoffMs != null && pubMs < cutoffMs) continue
            filteredItems.add(ParsedItem(item, durSec, pubMs))
            if (filteredItems.size >= maxResults) break
        }
        if (filteredItems.isEmpty()) {
            throw IllegalStateException("No videos matched \"$cleanTopic\" for the selected length/timeframe filters.")
        }

        val channelIds = LinkedHashSet<String>()
        for (entry in filteredItems) {
            val chId = entry.item.optJSONObject("snippet")?.optString("channelId").orEmpty()
            if (chId.isNotBlank()) channelIds.add(chId)
        }

        onProgress("Loading channel baselines (${channelIds.size} channels)...")
        val channelInfoMap = HashMap<String, ScoutChannelMeta>()
        val channelIdList = channelIds.toList()
        for (start in channelIdList.indices step 50) {
            if (!apiClient.hasGeneralQuota(1)) break
            val batch = channelIdList.subList(start, minOf(start + 50, channelIdList.size))
            val chJson = callDetailTracked(
                "channels",
                mapOf("part" to "snippet,statistics", "id" to batch.joinToString(",")),
                cleanKey,
            )
            unitsUsed += 1
            val items = chJson.optJSONArray("items") ?: continue
            for (i in 0 until items.length()) {
                val ch = items.optJSONObject(i) ?: continue
                val id = ch.optString("id")
                val sn = ch.optJSONObject("snippet")
                val st = ch.optJSONObject("statistics")
                val subs = st?.optString("subscriberCount")?.toLongOrNull() ?: 0L
                val totalV = st?.optString("viewCount")?.toLongOrNull() ?: 0L
                val totalVids = st?.optString("videoCount")?.toIntOrNull() ?: 0
                val baseline = if (totalVids > 0 && totalV > 0L) totalV.toDouble() / totalVids else 0.0
                channelInfoMap[id] = ScoutChannelMeta(
                    id = id,
                    title = sn?.optString("title").orEmpty(),
                    subscribers = subs,
                    totalViews = totalV,
                    totalVideos = totalVids,
                    baselineAvgViews = baseline,
                )
            }
        }

        val rawRows = ArrayList<Pair<ScoutVideoRow, Long>>()
        for (parsed in filteredItems) {
            val item = parsed.item
            val vid = item.optString("id")
            val sn = item.optJSONObject("snippet") ?: continue
            val st = item.optJSONObject("statistics")
            val cd = item.optJSONObject("contentDetails")

            val chId = sn.optString("channelId")
            val chMeta = channelInfoMap[chId]
            val subs = chMeta?.subscribers ?: 0L
            val views = st?.optString("viewCount")?.toLongOrNull() ?: 0L
            val likesObj = st?.optString("likeCount")?.toLongOrNull()
            val commentsObj = st?.optString("commentCount")?.toLongOrNull()
            val likes = likesObj ?: 0L
            val comments = commentsObj ?: 0L
            val durSec = parsed.durSec
            val pubIso = sn.optString("publishedAt")
            val pubMs = parsed.pubMs
            val ageDays = max(1.0 / 24.0, (nowMs - pubMs) / 86_400_000.0)
            val viewsPerDay = views / ageDays
            val viewsPerSub = if (subs > 0L) views.toDouble() / subs.toDouble() else 0.0
            val likeRate = if (views > 0L && likesObj != null) (likes.toDouble() / views.toDouble()) * 100.0 else 0.0
            val engRate = if (views > 0L && (likesObj != null || commentsObj != null)) {
                ((likes + comments).toDouble() / views.toDouble()) * 100.0
            } else 0.0

            val baseline = chMeta?.baselineAvgViews ?: 0.0
            val outlierRatio = when {
                baseline > 0.0 -> views.toDouble() / baseline
                subs > 0L -> viewsPerSub
                else -> 1.0
            }
            val breakout = round((outlierRatio * (1.0 + ln(max(viewsPerDay, 1.0)) / 10.0)) * 100.0) / 100.0
            val momentum = OpenOutlierScorer.computeMomentumScore(outlierRatio, viewsPerDay, subs, baseline)
            val band = when {
                breakout >= 10.0 -> "Breakout"
                breakout >= 5.0 -> "Momentum"
                else -> "Baseline"
            }

            val tagsArr = sn.optJSONArray("tags")
            val tagsStr = buildList {
                if (tagsArr != null) for (t in 0 until minOf(12, tagsArr.length())) add(tagsArr.optString(t))
            }.joinToString(", ")

            val thumbs = sn.optJSONObject("thumbnails")
            val thumbUrl = thumbs?.optJSONObject("maxres")?.optString("url")?.ifBlank { null }
                ?: thumbs?.optJSONObject("high")?.optString("url")?.ifBlank { null }
                ?: thumbs?.optJSONObject("medium")?.optString("url")?.ifBlank { null }
                ?: "https://i.ytimg.com/vi/$vid/hqdefault.jpg"

            val catId = sn.optString("categoryId", "")
            val catName = categoryNames[catId] ?: catId

            rawRows.add(
                ScoutVideoRow(
                    rank = 0,
                    videoId = vid,
                    title = sn.optString("title"),
                    videoUrl = "https://www.youtube.com/watch?v=$vid",
                    channelTitle = sn.optString("channelTitle", chMeta?.title.orEmpty()),
                    channelUrl = "https://www.youtube.com/channel/$chId",
                    channelId = chId,
                    subscribers = subs,
                    subscribersFormatted = OpenOutlierScorer.compactCount(subs.toDouble()),
                    views = views,
                    viewsFormatted = OpenOutlierScorer.compactCount(views.toDouble()),
                    likes = likes,
                    comments = comments,
                    durationSec = durSec,
                    durationFormatted = YouTubeApiClient.formatDuration(cd?.optString("duration")) ?: "${durSec}s",
                    contentFormat = if (durSec in 1..180) "Short" else "Long",
                    publishedAt = pubIso,
                    publishedDate = pubIso.take(10),
                    ageDays = round(ageDays * 10.0) / 10.0,
                    viewsPerDay = round(viewsPerDay * 10.0) / 10.0,
                    viewsPerDayFormatted = OpenOutlierScorer.compactCount(viewsPerDay),
                    viewsPerSub = round(viewsPerSub * 100.0) / 100.0,
                    likeRatePct = round(likeRate * 100.0) / 100.0,
                    engagementRatePct = round(engRate * 100.0) / 100.0,
                    channelBaselineViews = round(baseline),
                    channelOutlierRatio = round(outlierRatio * 100.0) / 100.0,
                    breakoutScore = breakout,
                    momentumScore = momentum,
                    band = band,
                    definition = cd?.optString("definition", "sd")?.uppercase(Locale.US) ?: "SD",
                    caption = cd?.optString("caption") == "true",
                    categoryName = catName,
                    tags = tagsStr,
                    thumbnailUrl = thumbUrl,
                    descriptionSnippet = sn.optString("description", "").replace(Regex("\\s+"), " ").take(240),
                ) to pubMs
            )
        }

        val sorted = when (config.sort) {
            "momentum" -> rawRows.sortedByDescending { it.first.momentumScore }
            "views" -> rawRows.sortedByDescending { it.first.views }
            "engagement" -> rawRows.sortedByDescending { it.first.engagementRatePct }
            "likes" -> rawRows.sortedByDescending { it.first.likes }
            "recent" -> rawRows.sortedByDescending { it.second }
            else -> rawRows.sortedByDescending { it.first.breakoutScore }
        }.mapIndexed { idx, pair -> pair.first.copy(rank = idx + 1) }

        val channelRows = sorted.groupBy { it.channelId }.map { (chId, group) ->
            val meta = channelInfoMap[chId]
            val subs = meta?.subscribers ?: group.first().subscribers
            ScoutChannelRow(
                channelId = chId,
                channelTitle = group.first().channelTitle,
                channelUrl = group.first().channelUrl,
                subscribers = subs,
                subscribersFormatted = OpenOutlierScorer.compactCount(subs.toDouble()),
                totalChannelViews = meta?.totalViews ?: 0L,
                totalChannelVideos = meta?.totalVideos ?: 0,
                avgTopicViews = group.map { it.views }.average(),
                bestBreakout = group.maxOf { it.breakoutScore },
                videosInSample = group.size,
            )
        }.sortedByDescending { it.bestBreakout }

        val collectedAt = DateTimeFormatter.ISO_INSTANT.format(Instant.ofEpochMilli(nowMs).atOffset(ZoneOffset.UTC))
        val breakoutCount = sorted.count { it.breakoutScore >= 10.0 }
        val momentumCount = sorted.count { it.breakoutScore >= 5.0 }
        val topBreakout = sorted.maxOfOrNull { it.breakoutScore } ?: 0.0
        val medianViews = OpenOutlierScorer.median(sorted.map { it.views.toDouble() }) ?: 0.0
        val totalSampleViews = sorted.sumOf { it.views }

        onProgress("Generating Excel workbook (.xlsx)...")
        val slug = cleanTopic.lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_").trim('_').ifEmpty { "scout" }.take(28)
        val stamp = SimpleDateFormat("yyyyMMdd_HHmmss", Locale.US).format(Date(nowMs))
        val filename = "scout_${slug}_${stamp}.xlsx"
        val outFile = File(reportsDir, filename)

        writeXlsxWorkbook(
            outFile = outFile,
            config = config,
            collectedAt = collectedAt,
            videos = sorted,
            channels = channelRows,
            breakoutCount = breakoutCount,
            momentumCount = momentumCount,
            topBreakout = topBreakout,
            medianViews = medianViews,
            totalSampleViews = totalSampleViews,
        )
        pruneOldReports()

        ScoutWorkbookResult(
            topic = cleanTopic,
            since = config.since,
            length = config.length,
            sort = config.sort,
            maxResults = maxResults,
            collectedAt = collectedAt,
            videoCount = sorted.size,
            channelCount = channelRows.size,
            breakoutCount = breakoutCount,
            momentumCount = momentumCount,
            topBreakout = topBreakout,
            medianViews = medianViews,
            totalViews = totalSampleViews,
            excelPath = outFile.absolutePath,
            excelFilename = filename,
            videos = sorted,
            channels = channelRows,
            quotaUnitsUsed = unitsUsed,
            searchCallsUsed = searchCallsUsed,
        )
    }

    fun listReports(): List<ScoutReportFile> {
        return reportsDir.listFiles { f -> f.isFile && f.name.endsWith(".xlsx") }
            ?.sortedByDescending { it.lastModified() }
            ?.map { ScoutReportFile(it.name, it.absolutePath, it.length(), it.lastModified()) }
            .orEmpty()
    }

    fun deleteReport(path: String) {
        runCatching {
            val f = File(path)
            if (f.parentFile?.canonicalPath == reportsDir.canonicalPath && f.exists()) f.delete()
        }
    }

    fun buildOpenIntent(path: String): Intent {
        val file = File(path)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.scout.files", file)
        return Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(uri, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    fun buildShareIntent(path: String, title: String): Intent {
        val file = File(path)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.scout.files", file)
        return Intent(Intent.ACTION_SEND).apply {
            type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_SUBJECT, title)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
    }

    private fun pruneOldReports(maxFiles: Int = 15) {
        val files = reportsDir.listFiles { f -> f.isFile && f.name.endsWith(".xlsx") }
            ?.sortedByDescending { it.lastModified() } ?: return
        if (files.size > maxFiles) {
            files.drop(maxFiles).forEach { it.delete() }
        }
    }

    private data class ScoutChannelMeta(
        val id: String,
        val title: String,
        val subscribers: Long,
        val totalViews: Long,
        val totalVideos: Int,
        val baselineAvgViews: Double,
    )

    private sealed class CellVal {
        data class Str(val v: String) : CellVal()
        data class Num(val v: Double) : CellVal()
    }

    private fun sanitizeFormula(s: String): String {
        val trimmed = s.trimStart()
        return if (trimmed.isNotEmpty() && trimmed[0] in charArrayOf('=', '+', '-', '@', '\t', '\r')) "'$s" else s
    }

    private fun xmlEscape(s: String): String = buildString(s.length + 16) {
        for (ch in s) {
            when (ch) {
                '&' -> append("&amp;")
                '<' -> append("&lt;")
                '>' -> append("&gt;")
                '"' -> append("&quot;")
                '\'' -> append("&apos;")
                else -> if (ch.code >= 0x20 || ch == '\n' || ch == '\t') append(ch)
            }
        }
    }

    private fun colRef(colIndex0: Int, rowIndex1: Int): String {
        var idx = colIndex0
        val sb = StringBuilder()
        while (idx >= 0) {
            sb.insert(0, ('A'.code + (idx % 26)).toChar())
            idx = idx / 26 - 1
        }
        return "$sb$rowIndex1"
    }

    private fun buildSheetXml(rows: List<List<CellVal>>, colWidths: List<Int>, autoFilter: Boolean = true): String {
        val sb = StringBuilder(32_768)
        sb.append("""<?xml version="1.0" encoding="UTF-8" standalone="yes"?>""")
        sb.append("""<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">""")
        sb.append("""<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>""")
        sb.append("<cols>")
        colWidths.forEachIndexed { idx, w ->
            sb.append("""<col min="${idx + 1}" max="${idx + 1}" width="$w" customWidth="1"/>""")
        }
        sb.append("</cols>")
        sb.append("<sheetData>")
        rows.forEachIndexed { rIdx, row ->
            val rNum = rIdx + 1
            val ht = if (rIdx == 0) """ ht="22" customHeight="1"""" else ""
            sb.append("""<row r="$rNum"$ht>""")
            row.forEachIndexed { cIdx, cell ->
                val ref = colRef(cIdx, rNum)
                val style = if (rIdx == 0) """ s="1"""" else ""
                when (cell) {
                    is CellVal.Str -> {
                        val safe = xmlEscape(sanitizeFormula(cell.v))
                        sb.append("""<c r="$ref" t="inlineStr"$style><is><t xml:space="preserve">$safe</t></is></c>""")
                    }
                    is CellVal.Num -> {
                        val v = if (cell.v.isFinite()) cell.v else 0.0
                        val numStr = if (v == round(v) && v in -1e15..1e15) v.toLong().toString() else String.format(Locale.US, "%.4f", v)
                        sb.append("""<c r="$ref"$style><v>$numStr</v></c>""")
                    }
                }
            }
            sb.append("</row>")
        }
        sb.append("</sheetData>")
        if (autoFilter && rows.isNotEmpty() && rows[0].isNotEmpty()) {
            val endRef = colRef(rows[0].size - 1, rows.size)
            sb.append("""<autoFilter ref="A1:$endRef"/>""")
        }
        sb.append("</worksheet>")
        return sb.toString()
    }

    private fun writeXlsxWorkbook(
        outFile: File,
        config: ScoutRunConfig,
        collectedAt: String,
        videos: List<ScoutVideoRow>,
        channels: List<ScoutChannelRow>,
        breakoutCount: Int,
        momentumCount: Int,
        topBreakout: Double,
        medianViews: Double,
        totalSampleViews: Long,
    ) {
        val videoHeaders = listOf(
            "Rank", "Video ID", "Title", "Link", "Channel", "Channel Link", "Subscribers",
            "Views", "Likes", "Comments", "Duration (sec)", "Duration", "Format",
            "Published Date", "Age (Days)", "Views / Day", "Views / Sub", "Like Rate (%)",
            "Engagement (%)", "Channel Baseline", "Outlier Ratio", "Breakout Score",
            "Momentum Score", "Band", "Definition", "Captions", "Category", "Tags",
            "Thumbnail", "Description",
        ).map { CellVal.Str(it) }

        val videoRows = listOf(videoHeaders) + videos.map { v ->
            listOf(
                CellVal.Num(v.rank.toDouble()),
                CellVal.Str(v.videoId),
                CellVal.Str(v.title),
                CellVal.Str(v.videoUrl),
                CellVal.Str(v.channelTitle),
                CellVal.Str(v.channelUrl),
                CellVal.Num(v.subscribers.toDouble()),
                CellVal.Num(v.views.toDouble()),
                CellVal.Num(v.likes.toDouble()),
                CellVal.Num(v.comments.toDouble()),
                CellVal.Num(v.durationSec.toDouble()),
                CellVal.Str(v.durationFormatted),
                CellVal.Str(v.contentFormat),
                CellVal.Str(v.publishedDate),
                CellVal.Num(v.ageDays),
                CellVal.Num(v.viewsPerDay),
                CellVal.Num(v.viewsPerSub),
                CellVal.Num(v.likeRatePct),
                CellVal.Num(v.engagementRatePct),
                CellVal.Num(v.channelBaselineViews),
                CellVal.Num(v.channelOutlierRatio),
                CellVal.Num(v.breakoutScore),
                CellVal.Num(v.momentumScore),
                CellVal.Str(v.band),
                CellVal.Str(v.definition),
                CellVal.Str(if (v.caption) "Yes" else "No"),
                CellVal.Str(v.categoryName),
                CellVal.Str(v.tags),
                CellVal.Str(v.thumbnailUrl),
                CellVal.Str(v.descriptionSnippet),
            )
        }
        val videoWidths = listOf(7, 14, 46, 36, 24, 34, 14, 14, 12, 12, 14, 11, 10, 14, 11, 13, 12, 13, 14, 16, 13, 14, 15, 12, 11, 10, 18, 30, 36, 48)

        val channelHeaders = listOf(
            "Channel ID", "Channel", "Channel Link", "Subscribers", "Total Channel Views",
            "Total Videos", "Avg Topic Views", "Best Breakout", "Videos In Sample",
        ).map { CellVal.Str(it) }
        val channelRows = listOf(channelHeaders) + channels.map { c ->
            listOf(
                CellVal.Str(c.channelId),
                CellVal.Str(c.channelTitle),
                CellVal.Str(c.channelUrl),
                CellVal.Num(c.subscribers.toDouble()),
                CellVal.Num(c.totalChannelViews.toDouble()),
                CellVal.Num(c.totalChannelVideos.toDouble()),
                CellVal.Num(round(c.avgTopicViews)),
                CellVal.Num(c.bestBreakout),
                CellVal.Num(c.videosInSample.toDouble()),
            )
        }
        val channelWidths = listOf(26, 28, 36, 14, 18, 13, 16, 14, 16)

        val summaryRows = listOf(
            listOf(CellVal.Str("Metric"), CellVal.Str("Value")),
            listOf(CellVal.Str("Topic"), CellVal.Str(config.topic)),
            listOf(CellVal.Str("Timeframe"), CellVal.Str(config.since)),
            listOf(CellVal.Str("Length Filter"), CellVal.Str(config.length)),
            listOf(CellVal.Str("Sort Mode"), CellVal.Str(config.sort)),
            listOf(CellVal.Str("Collected At (UTC)"), CellVal.Str(collectedAt)),
            listOf(CellVal.Str("Videos Analyzed"), CellVal.Num(videos.size.toDouble())),
            listOf(CellVal.Str("Channels Analyzed"), CellVal.Num(channels.size.toDouble())),
            listOf(CellVal.Str("Breakouts (>=10x)"), CellVal.Num(breakoutCount.toDouble())),
            listOf(CellVal.Str("Momentum (>=5x)"), CellVal.Num(momentumCount.toDouble())),
            listOf(CellVal.Str("Top Breakout Score"), CellVal.Num(topBreakout)),
            listOf(CellVal.Str("Median Sample Views"), CellVal.Num(medianViews)),
            listOf(CellVal.Str("Total Sample Views"), CellVal.Num(totalSampleViews.toDouble())),
        )
        val summaryWidths = listOf(28, 44)

        val stylesXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="2">
    <font><sz val="11"/><color theme="1"/><name val="Calibri"/></font>
    <font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
  </fonts>
  <fills count="3">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF233328"/><bgColor indexed="64"/></patternFill></fill>
  </fills>
  <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="2">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/>
  </cellXfs>
</styleSheet>"""

        val contentTypesXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>"""

        val rootRelsXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>"""

        val workbookXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="Videos" sheetId="1" r:id="rId1"/>
    <sheet name="Channels" sheetId="2" r:id="rId2"/>
    <sheet name="Summary" sheetId="3" r:id="rId3"/>
  </sheets>
</workbook>"""

        val wbRelsXml = """<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>
  <Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>"""

        ZipOutputStream(BufferedOutputStream(FileOutputStream(outFile))).use { zos ->
            fun put(entryName: String, content: String) {
                zos.putNextEntry(ZipEntry(entryName))
                zos.write(content.toByteArray(Charsets.UTF_8))
                zos.closeEntry()
            }
            put("[Content_Types].xml", contentTypesXml)
            put("_rels/.rels", rootRelsXml)
            put("xl/workbook.xml", workbookXml)
            put("xl/_rels/workbook.xml.rels", wbRelsXml)
            put("xl/styles.xml", stylesXml)
            put("xl/worksheets/sheet1.xml", buildSheetXml(videoRows, videoWidths, autoFilter = true))
            put("xl/worksheets/sheet2.xml", buildSheetXml(channelRows, channelWidths, autoFilter = true))
            put("xl/worksheets/sheet3.xml", buildSheetXml(summaryRows, summaryWidths, autoFilter = false))
        }
    }
}
