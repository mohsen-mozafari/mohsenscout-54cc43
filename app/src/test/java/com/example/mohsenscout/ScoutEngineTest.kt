package com.example.mohsenscout

import com.example.mohsenscout.data.FeedParserCore
import com.example.mohsenscout.data.SourcesCatalog
import com.example.mohsenscout.data.scout.ScoutWorkbookEngine
import com.example.mohsenscout.data.translation.ScoutModelRepairPolicy
import com.example.mohsenscout.data.youtube.OpenOutlierScorer
import com.example.mohsenscout.data.youtube.TubeScopeAnalyzer
import com.example.mohsenscout.data.youtube.YouTubeApiClient
import com.example.mohsenscout.model.ChannelDataset
import com.example.mohsenscout.model.ChannelFormatFilter
import com.example.mohsenscout.model.ChannelMeta
import com.example.mohsenscout.model.ChannelSortMode
import com.example.mohsenscout.model.ChannelTimeframeFilter
import com.example.mohsenscout.model.RadarSortMode
import com.example.mohsenscout.model.ScoreBand
import com.example.mohsenscout.model.TitleFormat
import com.example.mohsenscout.model.Video
import com.example.mohsenscout.model.VideoRow
import com.example.mohsenscout.model.VideoStat
import com.example.mohsenscout.model.YouTubeOptions
import com.example.mohsenscout.viewmodel.ChannelAnalyzerUiState
import com.example.mohsenscout.viewmodel.RadarUiState
import com.example.mohsenscout.viewmodel.ScoutWorkbookUiState
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.Instant

class ScoutEngineTest {

    @Test
    fun `outlier scorer classifies durations bands and formats`() {
        assertEquals(65, OpenOutlierScorer.parseDurationToSeconds("1:05"))
        assertEquals(3661, OpenOutlierScorer.parseDurationToSeconds("PT1H1M1S"))
        assertEquals(0, OpenOutlierScorer.parseDurationToSeconds("LIVE"))
        assertTrue(OpenOutlierScorer.isShortDuration(120))
        assertTrue(OpenOutlierScorer.isShortDuration(180))
        assertFalse(OpenOutlierScorer.isShortDuration(181))
        assertFalse(OpenOutlierScorer.isShortDuration(300))

        assertEquals(TitleFormat.NUMBER_LED, OpenOutlierScorer.classifyTitleFormat("10 JWST Discoveries"))
        assertEquals(TitleFormat.QUESTION, OpenOutlierScorer.classifyTitleFormat("Why did Starship flip?"))
        assertEquals(TitleFormat.HOW_TO, OpenOutlierScorer.classifyTitleFormat("How to film the Milky Way"))
        assertEquals(TitleFormat.PERSONAL_STORY, OpenOutlierScorer.classifyTitleFormat("I tested a new telescope"))
        assertEquals(TitleFormat.STATEMENT, OpenOutlierScorer.classifyTitleFormat("Mars Perseverance update"))

        assertEquals(ScoreBand.FIRE, OpenOutlierScorer.getScoreBand(12.5))
        assertEquals(ScoreBand.HOT, OpenOutlierScorer.getScoreBand(6.2))
        assertEquals(ScoreBand.WARM, OpenOutlierScorer.getScoreBand(2.0))
    }

    @Test
    fun `outlier analyzer ranks by sort mode computes likes-only engagement and uses channel baselines`() {
        val nowMs = Instant.parse("2026-04-01T12:00:00Z").toEpochMilli()
        val highViewsOlder = Video(
            id = "v1",
            title = "Mars Rover Deep Dive",
            channel = "MegaSpace",
            channelSubscribers = 2_000_000L,
            channelAvgViews = 800_000.0,
            date = "2026-03-02T12:00:00Z", // 30 days old -> 20k/day
            duration = "18:00",
            durationSeconds = 1080,
            stats = listOf(VideoStat("views", "600000"), VideoStat("likes", "18000")), // comments disabled
        )
        val breakoutSmallChannel = Video(
            id = "v2",
            title = "Why Did Starship Catch Work?",
            channel = "OrbitalLab",
            channelSubscribers = 15_000L,
            channelAvgViews = 5_000.0,
            date = "2026-03-31T12:00:00Z", // 1 day old -> 250k/day, huge lift vs channel avg
            duration = "12:30",
            durationSeconds = 750,
            stats = listOf(VideoStat("views", "250000"), VideoStat("likes", "15000"), VideoStat("comments", "1200")),
        )
        val newestMedium = Video(
            id = "v3",
            title = "10 Quick Moon Facts",
            channel = "OrbitalLab",
            channelSubscribers = 15_000L,
            channelAvgViews = 5_000.0,
            date = "2026-04-01T10:00:00Z", // 2 hours old -> 48k/day
            duration = "0:45",
            durationSeconds = 45,
            stats = listOf(VideoStat("views", "4000"), VideoStat("likes", "400"), VideoStat("comments", "20")),
        )

        val outlierSorted = OpenOutlierScorer.analyzeOpportunityVideos(
            listOf(highViewsOlder, breakoutSmallChannel, newestMedium),
            sortMode = RadarSortMode.OUTLIER,
            nowMs = nowMs,
        )
        assertEquals(3, outlierSorted.analyzedVideos)
        assertEquals(3, outlierSorted.scoredVideos)
        assertEquals("v2", outlierSorted.candidates.first().video.id)

        // Likes-only engagement still calculated when comments are disabled
        val v1Cand = outlierSorted.candidates.first { it.video.id == "v1" }
        assertNotNull(v1Cand.engagementRatePct)
        assertEquals(3.0, v1Cand.engagementRatePct!!, 0.01)

        val viewsSorted = OpenOutlierScorer.analyzeOpportunityVideos(
            listOf(highViewsOlder, breakoutSmallChannel, newestMedium),
            sortMode = RadarSortMode.VIEWS,
            nowMs = nowMs,
        )
        assertEquals("v1", viewsSorted.candidates.first().video.id)

        val recentSorted = OpenOutlierScorer.analyzeOpportunityVideos(
            listOf(highViewsOlder, breakoutSmallChannel, newestMedium),
            sortMode = RadarSortMode.RECENT,
            nowMs = nowMs,
        )
        assertEquals("v3", recentSorted.candidates.first().video.id)

        val velocitySorted = OpenOutlierScorer.analyzeOpportunityVideos(
            listOf(highViewsOlder, breakoutSmallChannel, newestMedium),
            sortMode = RadarSortMode.VELOCITY,
            nowMs = nowMs,
        )
        assertEquals("v2", velocitySorted.candidates.first().video.id)
    }

    @Test
    fun `local video filters strictly enforce shorts duration timeframe hd and captions`() {
        val nowMs = Instant.parse("2026-04-01T12:00:00Z").toEpochMilli()
        val trueShort = Video(
            id = "s1", title = "Short 120s", date = "2026-03-30T12:00:00Z",
            duration = "2:00", durationSeconds = 120, isHd = true, hasCaptions = true,
        )
        val edgeApiShort = Video(
            id = "s2", title = "Not actually a Short (210s)", date = "2026-03-30T12:00:00Z",
            duration = "3:30", durationSeconds = 210, isHd = true, hasCaptions = true,
        )
        val oldShort = Video(
            id = "s3", title = "Old 90s", date = "2026-01-01T12:00:00Z",
            duration = "1:30", durationSeconds = 90, isHd = true, hasCaptions = true,
        )
        val sdShort = Video(
            id = "s4", title = "SD 60s", date = "2026-03-30T12:00:00Z",
            duration = "1:00", durationSeconds = 60, isHd = false, hasCaptions = false,
        )

        val filtered = YouTubeApiClient.applyLocalVideoFilters(
            videos = listOf(trueShort, edgeApiShort, oldShort, sdShort),
            options = YouTubeOptions(duration = "short", days = 30, definition = "high", caption = "closedCaption"),
            nowMs = nowMs,
            strictDuration = true,
            excludeUnknownMetadata = true,
        )
        assertEquals(listOf("s1"), filtered.map { it.id })

        val mediumFiltered = YouTubeApiClient.applyLocalVideoFilters(
            videos = listOf(trueShort, edgeApiShort),
            options = YouTubeOptions(duration = "medium"),
            nowMs = nowMs,
        )
        assertEquals(listOf("s2"), mediumFiltered.map { it.id })
    }

    @Test
    fun `active filter counts reflect only non-default filters across all tools`() {
        assertEquals(0, YouTubeOptions().activeFilterCount())
        assertEquals(
            4,
            YouTubeOptions(order = "viewCount", duration = "short", days = 7, definition = "high").activeFilterCount(),
        )
        // eventType supersedes duration so both do not double-count
        assertEquals(
            1,
            YouTubeOptions(eventType = "live", duration = "short").activeFilterCount(),
        )

        assertEquals(0, RadarUiState().activeFilterCount())
        assertEquals(
            3,
            RadarUiState(days = 7, duration = "short", sortMode = RadarSortMode.VELOCITY).activeFilterCount(),
        )

        assertEquals(0, ChannelAnalyzerUiState().activeFilterCount())
        assertEquals(
            3,
            ChannelAnalyzerUiState(
                formatFilter = ChannelFormatFilter.SHORTS,
                timeframeFilter = ChannelTimeframeFilter.DAYS_90,
                sortMode = ChannelSortMode.VIEWS,
            ).activeFilterCount(),
        )

        assertEquals(0, ScoutWorkbookUiState().activeFilterCount())
        assertEquals(
            4,
            ScoutWorkbookUiState(since = "week", length = "short", sort = "views", maxResults = 30).activeFilterCount(),
        )
    }

    @Test
    fun `tubescopes format-separated medians and channel url resolvers work accurately`() {
        assertEquals("UC_x5XG1OV2P6uZZ5FSM9Ttw", TubeScopeAnalyzer.extractChannelId("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw"))
        assertEquals("nasajpl", TubeScopeAnalyzer.extractChannelHandle("https://www.youtube.com/@nasajpl/videos"))
        assertEquals("NASAtelevision", TubeScopeAnalyzer.extractChannelUsername("https://www.youtube.com/user/NASAtelevision"))
        assertEquals("SpaceX", TubeScopeAnalyzer.extractCustomSlug("https://www.youtube.com/c/SpaceX/featured"))
        assertNull(TubeScopeAnalyzer.extractCustomSlug("https://www.youtube.com/watch?v=dQw4w9WgXcQ"))

        val nowMs = Instant.parse("2026-04-01T12:00:00Z").toEpochMilli()
        val rows = listOf(
            // 3 Shorts with median 10,000 views + 1 breakout Short (30,000 views = 3x Shorts baseline)
            VideoRow("sh1", "Short Baseline 1", publishedAt = "2026-03-25T12:00:00Z", viewCount = 8_000L, durationSeconds = 45, ageDays = 7.0, viewsPerDay = 1142.0),
            VideoRow("sh2", "Short Baseline 2", publishedAt = "2026-03-26T12:00:00Z", viewCount = 10_000L, durationSeconds = 50, ageDays = 6.0, viewsPerDay = 1666.0),
            VideoRow("sh3", "Short Baseline 3", publishedAt = "2026-03-27T12:00:00Z", viewCount = 30_000L, durationSeconds = 55, ageDays = 5.0, viewsPerDay = 6000.0),
            // 3 Long videos with median 200,000 views
            VideoRow("lg1", "Long Old", publishedAt = "2025-10-01T12:00:00Z", viewCount = 150_000L, durationSeconds = 900, ageDays = 182.0, viewsPerDay = 824.0),
            VideoRow("lg2", "Long Recent 1", publishedAt = "2026-03-15T12:00:00Z", viewCount = 200_000L, durationSeconds = 1100, ageDays = 17.0, viewsPerDay = 11_764.0),
            VideoRow("lg3", "Long Recent 2", publishedAt = "2026-03-20T12:00:00Z", viewCount = 400_000L, durationSeconds = 1400, ageDays = 12.0, viewsPerDay = 33_333.0),
        )
        val meta = ChannelMeta(id = "UC123", title = "Test Channel", subscriberCount = 100_000L, subscriberCountAvailable = true)
        val dataset = ChannelDataset(meta, TubeScopeAnalyzer.computeSummary(rows), rows, "2026-04-01T12:00:00Z")

        val allAnalysis = TubeScopeAnalyzer.buildChannelAnalysis(
            dataset = dataset,
            formatFilter = ChannelFormatFilter.ALL,
            timeframeFilter = ChannelTimeframeFilter.ALL,
            sortMode = ChannelSortMode.VIEWS,
            nowMs = nowMs,
        )
        assertEquals(6, allAnalysis.filteredVideoCount)
        assertEquals(10_000.0, allAnalysis.durationSplit.shortsMedianViews, 0.1)
        assertEquals(200_000.0, allAnalysis.durationSplit.longMedianViews, 0.1)
        // sh3 (30k) scored against Shorts median (10k) -> outlier 3.0x rather than Long/mixed median
        val sh3 = allAnalysis.candidates.first { it.row.videoId == "sh3" }
        assertEquals("short", sh3.contentType)
        assertEquals(3.0, sh3.row.outlierScore, 0.01)

        val shortsRecentAnalysis = TubeScopeAnalyzer.buildChannelAnalysis(
            dataset = dataset,
            formatFilter = ChannelFormatFilter.SHORTS,
            timeframeFilter = ChannelTimeframeFilter.DAYS_30,
            sortMode = ChannelSortMode.VIEWS,
            nowMs = nowMs,
        )
        assertEquals(3, shortsRecentAnalysis.filteredVideoCount)
        assertEquals("sh3", shortsRecentAnalysis.candidates.first().row.videoId)
        assertEquals(10_000.0, shortsRecentAnalysis.activeBaselineMedian, 0.1)

        val long30dAnalysis = TubeScopeAnalyzer.buildChannelAnalysis(
            dataset = dataset,
            formatFilter = ChannelFormatFilter.LONG,
            timeframeFilter = ChannelTimeframeFilter.DAYS_30,
            sortMode = ChannelSortMode.RECENT,
            nowMs = nowMs,
        )
        assertEquals(2, long30dAnalysis.filteredVideoCount)
        assertEquals("lg3", long30dAnalysis.candidates.first().row.videoId)
    }

    @Test
    fun `workbook matchesLengthFilter strictly partitions shorts medium and long`() {
        assertFalse(ScoutWorkbookEngine.matchesLengthFilter(0, "short"))
        assertTrue(ScoutWorkbookEngine.matchesLengthFilter(180, "short"))
        assertFalse(ScoutWorkbookEngine.matchesLengthFilter(181, "short"))
        assertTrue(ScoutWorkbookEngine.matchesLengthFilter(181, "medium"))
        assertTrue(ScoutWorkbookEngine.matchesLengthFilter(1200, "medium"))
        assertFalse(ScoutWorkbookEngine.matchesLengthFilter(1201, "medium"))
        assertTrue(ScoutWorkbookEngine.matchesLengthFilter(1201, "long"))
        assertTrue(ScoutWorkbookEngine.matchesLengthFilter(0, "any"))
    }

    @Test
    fun `feed parser normalizes public urls strips tracking params and formats relative time`() {
        val cleaned = FeedParserCore.httpUrl("https://www.nasa.gov/news/article?utm_source=x&id=42#top")
        assertEquals("https://www.nasa.gov/news/article?id=42", cleaned)
        assertFalse(FeedParserCore.isPublicHttpUrl("http://127.0.0.1:8080/feed"))
        assertTrue(FeedParserCore.isPublicHttpUrl("https://www.nasa.gov/feed/"))
        assertEquals("Hello & World — Test", FeedParserCore.decodeHtmlEntities("Hello &amp; World &mdash; Test"))
        assertEquals("Undated", FeedParserCore.relativeTime(0L))
    }

    @Test
    fun `sources catalog normalizes youtube channel and rss inputs`() {
        val fromId = SourcesCatalog.normalizeCustomFeedInput("UC_x5XG1OV2P6uZZ5FSM9Ttw")
        assertTrue(fromId.isYouTube)
        assertEquals(
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw",
            fromId.feed,
        )

        val fromUrl = SourcesCatalog.normalizeCustomFeedInput("https://www.youtube.com/channel/UC_x5XG1OV2P6uZZ5FSM9Ttw/videos")
        assertTrue(fromUrl.isYouTube)
        assertEquals(
            "https://www.youtube.com/feeds/videos.xml?channel_id=UC_x5XG1OV2P6uZZ5FSM9Ttw",
            fromUrl.feed,
        )

        val rss = SourcesCatalog.normalizeCustomFeedInput("example.com/rss.xml")
        assertFalse(rss.isYouTube)
        assertEquals("https://example.com/rss.xml", rss.feed)
        assertEquals("https://example.com/", rss.site)
    }

    @Test
    fun `model repair policy preserves model on transient failures and repairs only corrupt installed packs`() {
        val offlineMissing = ScoutModelRepairPolicy.decideRepair(
            playServicesAvailable = true,
            modelInstalled = false,
            explicitRepair = false,
            hasInternet = false,
        )
        assertTrue(offlineMissing is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)

        val transientFailure = ScoutModelRepairPolicy.decideRepair(
            playServicesAvailable = true,
            modelInstalled = true,
            explicitRepair = true,
            hasInternet = true,
            verification = ScoutModelRepairPolicy.VerificationOutcome.TRANSIENT_OR_ENV_FAILURE,
            verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_NETWORK_ERROR,
        )
        assertTrue(transientFailure is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)

        val corruptOnline = ScoutModelRepairPolicy.decideRepair(
            playServicesAvailable = true,
            modelInstalled = true,
            explicitRepair = true,
            hasInternet = true,
            verification = ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL,
        )
        assertEquals(ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload, corruptOnline)
    }
}
