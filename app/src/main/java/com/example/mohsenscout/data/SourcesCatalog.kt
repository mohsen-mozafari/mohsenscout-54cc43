package com.example.mohsenscout.data

import com.example.mohsenscout.model.Desk
import com.example.mohsenscout.model.GlossaryEntry
import com.example.mohsenscout.model.Source
import com.example.mohsenscout.model.Story
import java.net.URI
import java.net.URLEncoder
import java.nio.charset.StandardCharsets

object SourcesCatalog {
    private fun channelFeed(id: String) = "https://www.youtube.com/feeds/videos.xml?channel_id=$id"
    private fun uploadsFeed(id: String) =
        if (id.startsWith("UC")) "https://www.youtube.com/feeds/videos.xml?playlist_id=UU${id.drop(2)}"
        else channelFeed(id)

    val spaceSources: List<Source> = listOf(
        Source(
            name = "NASA",
            site = "https://www.nasa.gov/",
            feed = "https://www.nasa.gov/news-release/feed/",
            fallbackFeeds = listOf(
                "https://www.nasa.gov/rss/dyn/breaking_news.rss",
                "https://www.nasa.gov/wp-json/wp/v2/news-release?per_page=15&_embed=wp:featuredmedia",
                "https://www.nasa.gov/feed/",
                "https://news.google.com/rss/search?q=site:nasa.gov/news-release&hl=en-US&gl=US&ceid=US:en",
            ),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "NASA — All News",
            site = "https://www.nasa.gov/news/all-news/",
            feed = "https://www.nasa.gov/feed/",
            fallbackFeeds = listOf(
                "https://www.nasa.gov/wp-json/wp/v2/posts?per_page=15&_embed=wp:featuredmedia",
                "https://www.nasa.gov/news-release/feed/",
                "https://news.google.com/rss/search?q=site:nasa.gov&hl=en-US&gl=US&ceid=US:en",
            ),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "NASA Image of the Day",
            site = "https://www.nasa.gov/image-of-the-day/",
            feed = "https://www.nasa.gov/feeds/iotd-feed/",
            fallbackFeeds = listOf(
                "https://www.nasa.gov/rss/dyn/lg_image_of_the_day.rss",
                "https://www.nasa.gov/wp-json/wp/v2/image-of-the-day?per_page=12&_embed=wp:featuredmedia",
                "https://news.google.com/rss/search?q=site:nasa.gov/image-of-the-day&hl=en-US&gl=US&ceid=US:en",
            ),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "NASA JPL",
            site = "https://www.jpl.nasa.gov/news/",
            feed = "https://www.jpl.nasa.gov/feeds/news/",
            fallbackFeeds = listOf(
                "https://www.jpl.nasa.gov/feeds/news",
                "https://www.nasa.gov/centers-and-facilities/jpl/feed/",
                "https://news.google.com/rss/search?q=site:jpl.nasa.gov&hl=en-US&gl=US&ceid=US:en",
            ),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "ESA",
            site = "https://www.esa.int/",
            feed = "https://www.esa.int/rssfeed/Our_Activities",
            fallbackFeeds = listOf("https://www.esa.int/rssfeed/TopNews"),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "ESA Science",
            site = "https://www.esa.int/Science_Exploration/Space_Science",
            feed = "https://www.esa.int/rssfeed/Our_Activities/Space_Science",
            fallbackFeeds = listOf(
                "https://www.esa.int/rssfeed/Space_Science",
                "https://www.esa.int/rssfeed/TopNews",
            ),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(
            name = "ESA Top News",
            site = "https://www.esa.int/Newsroom",
            feed = "https://www.esa.int/rssfeed/TopNews",
            fallbackFeeds = listOf("https://www.esa.int/rssfeed/Our_Activities"),
            official = true,
            desk = Desk.SPACE,
        ),
        Source(name = "NASA CNEOS", site = "https://cneos.jpl.nasa.gov/news/", official = true, desk = Desk.SPACE),
        Source(
            name = "Space.com",
            site = "https://www.space.com/",
            feed = "https://www.space.com/feeds/all",
            fallbackFeeds = listOf("https://www.space.com/feeds.xml"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Phys.org — Space",
            site = "https://phys.org/space-news/",
            feed = "https://phys.org/rss-feed/space-news/",
            fallbackFeeds = listOf("https://phys.org/rss-feed/breaking/space-news/"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Universe Today",
            site = "https://www.universetoday.com/",
            feed = "https://www.universetoday.com/feed/",
            fallbackFeeds = listOf("https://www.universetoday.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Sky & Telescope",
            site = "https://www.skyandtelescope.com/astronomy-news/",
            feed = "https://www.skyandtelescope.com/astronomy-news/feed/",
            fallbackFeeds = listOf("https://www.skyandtelescope.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "ScienceDaily — Space & Time",
            site = "https://www.sciencedaily.com/news/space_time/",
            feed = "https://www.sciencedaily.com/rss/space_time.xml",
            fallbackFeeds = listOf("https://www.sciencedaily.com/rss/space_time/astronomy.xml"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Nature — Astronomy",
            site = "https://www.nature.com/natastron/",
            feed = "https://www.nature.com/natastron.rss",
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Spaceflight Now",
            site = "https://spaceflightnow.com/",
            feed = "https://spaceflightnow.com/feed/",
            fallbackFeeds = listOf("https://spaceflightnow.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "SpaceNews",
            site = "https://spacenews.com/",
            feed = "https://spacenews.com/feed/",
            fallbackFeeds = listOf("https://spacenews.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "NASASpaceFlight",
            site = "https://www.nasaspaceflight.com/",
            feed = "https://www.nasaspaceflight.com/feed/",
            fallbackFeeds = listOf("https://www.nasaspaceflight.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Ars Technica — Space",
            site = "https://arstechnica.com/space/",
            feed = "https://arstechnica.com/space/feed/",
            fallbackFeeds = listOf("https://feeds.arstechnica.com/arstechnica/science"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "Astronomy Magazine",
            site = "https://www.astronomy.com/",
            feed = "https://www.astronomy.com/feed/",
            fallbackFeeds = listOf("https://www.astronomy.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "EarthSky",
            site = "https://earthsky.org/",
            feed = "https://earthsky.org/feed/",
            fallbackFeeds = listOf("https://earthsky.org/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "SpacePolicyOnline",
            site = "https://spacepolicyonline.com/",
            feed = "https://spacepolicyonline.com/feed/",
            fallbackFeeds = listOf("https://spacepolicyonline.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(
            name = "European Spaceflight",
            site = "https://europeanspaceflight.com/",
            feed = "https://europeanspaceflight.com/feed/",
            fallbackFeeds = listOf("https://europeanspaceflight.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
        Source(name = "SpaceRef", site = "https://spaceref.com/", official = false, desk = Desk.SPACE),
        Source(
            name = "Everyday Astronaut",
            site = "https://everydayastronaut.com/",
            feed = "https://everydayastronaut.com/feed/",
            fallbackFeeds = listOf("https://everydayastronaut.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            desk = Desk.SPACE,
        ),
    )

    val youtubeSources: List<Source> = listOf(
        Source(
            name = "YouTube Official Blog",
            site = "https://blog.youtube/",
            feed = "https://blog.youtube/rss/",
            fallbackFeeds = listOf(
                "https://blog.youtube/news-and-events/rss/",
                "https://blog.google/products-and-platforms/products/youtube/rss/",
            ),
            official = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Google — YouTube",
            site = "https://blog.google/products-and-platforms/products/youtube/",
            feed = "https://blog.google/products-and-platforms/products/youtube/rss/",
            fallbackFeeds = listOf(
                "https://blog.google/products/youtube/rss/",
                "https://blog.youtube/rss/",
            ),
            official = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Creator Insider",
            site = "https://www.youtube.com/@CreatorInsider",
            feed = uploadsFeed("UC_0CVCfC_3iuHqmyClu59Uw"),
            fallbackFeeds = listOf(channelFeed("UC_0CVCfC_3iuHqmyClu59Uw")),
            official = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "YouTube Creators",
            site = "https://www.youtube.com/@YouTubeCreators",
            feed = uploadsFeed("UCkRfArvrzheW2E7b6SVT7vQ"),
            fallbackFeeds = listOf(channelFeed("UCkRfArvrzheW2E7b6SVT7vQ")),
            official = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "YouTube Official Channel",
            site = "https://www.youtube.com/@YouTube",
            feed = uploadsFeed("UCBR8-60-B28hp2BmDPdntcQ"),
            fallbackFeeds = listOf(channelFeed("UCBR8-60-B28hp2BmDPdntcQ")),
            official = true,
            desk = Desk.YOUTUBE,
        ),
        Source(name = "YouTube Policy Updates", site = "https://support.google.com/youtube/answer/10008196", official = true, desk = Desk.YOUTUBE),
        Source(name = "YouTube Help and Support", site = "https://support.google.com/youtube/", official = true, desk = Desk.YOUTUBE),
        Source(name = "YouTube Creator Resources", site = "https://www.youtube.com/creators/", official = true, desk = Desk.YOUTUBE),
        Source(
            name = "Tubefilter",
            site = "https://www.tubefilter.com/",
            feed = "https://www.tubefilter.com/feed/",
            fallbackFeeds = listOf("https://www.tubefilter.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Social Media Today",
            site = "https://www.socialmediatoday.com/",
            feed = "https://www.socialmediatoday.com/feeds/news/",
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Search Engine Journal",
            site = "https://www.searchenginejournal.com/category/social/",
            feed = "https://www.searchenginejournal.com/category/social/feed/",
            fallbackFeeds = listOf(
                "https://www.searchenginejournal.com/feed/",
                "https://www.searchenginejournal.com/wp-json/wp/v2/posts?per_page=15&_embed=1",
            ),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "TechCrunch",
            site = "https://techcrunch.com/tag/youtube/",
            feed = "https://techcrunch.com/tag/youtube/feed/",
            fallbackFeeds = listOf("https://techcrunch.com/wp-json/wp/v2/posts?search=youtube&per_page=15&_embed=1"),
            official = false,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "9to5Google — YouTube",
            site = "https://9to5google.com/guides/youtube/",
            feed = "https://9to5google.com/guides/youtube/feed/",
            fallbackFeeds = listOf(
                "https://9to5google.com/feed/",
                "https://9to5google.com/wp-json/wp/v2/posts?search=youtube&per_page=15&_embed=1",
            ),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "The Verge — YouTube",
            site = "https://www.theverge.com/youtube",
            feed = "https://www.theverge.com/rss/index.xml",
            fallbackFeeds = listOf("https://www.theverge.com/rss/youtube/index.xml"),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Android Police — YouTube",
            site = "https://www.androidpolice.com/tag/youtube/",
            feed = "https://www.androidpolice.com/feed/tag/youtube/",
            fallbackFeeds = listOf("https://www.androidpolice.com/feed/"),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Dexerto — YouTube",
            site = "https://www.dexerto.com/youtube/",
            feed = "https://www.dexerto.com/youtube/feed/",
            fallbackFeeds = listOf("https://www.dexerto.com/feed/"),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "Social Media Examiner",
            site = "https://www.socialmediaexaminer.com/",
            feed = "https://www.socialmediaexaminer.com/feed/",
            fallbackFeeds = listOf("https://www.socialmediaexaminer.com/wp-json/wp/v2/posts?per_page=15&_embed=1"),
            official = false,
            relevance = true,
            desk = Desk.YOUTUBE,
        ),
        Source(name = "Engadget", site = "https://www.engadget.com/", feed = "https://www.engadget.com/rss.xml", official = false, relevance = true, desk = Desk.YOUTUBE),
        Source(name = "Mashable", site = "https://mashable.com/", feed = "https://mashable.com/feeds/rss/all", official = false, relevance = true, desk = Desk.YOUTUBE),
        Source(
            name = "TubeBuddy Blog",
            site = "https://www.tubebuddy.com/blog/",
            feed = "https://www.tubebuddy.com/blog/feed/",
            fallbackFeeds = listOf(
                "https://www.tubebuddy.com/feed/",
                "https://www.tubebuddy.com/wp-json/wp/v2/posts?per_page=15&_embed=1",
            ),
            official = false,
            desk = Desk.YOUTUBE,
        ),
        Source(
            name = "vidIQ Blog",
            site = "https://vidiq.com/blog/",
            feed = "https://vidiq.com/blog/rss.xml",
            fallbackFeeds = listOf("https://vidiq.com/blog/feed/", "https://vidiq.com/rss.xml"),
            official = false,
            desk = Desk.YOUTUBE,
        ),
    )

    fun sourcesFor(desk: Desk): List<Source> = when (desk) {
        Desk.SPACE -> spaceSources
        Desk.YOUTUBE -> youtubeSources
    }

    val spaceTopics: LinkedHashMap<String, Regex> = linkedMapOf(
        "Telescopes & JWST" to Regex("""\b(?:jwst|james webb|hubble|chandra|euclid|telescope|observatory|roman space)\b""", RegexOption.IGNORE_CASE),
        "Launches & Rockets" to Regex("""\b(?:launch|starship|falcon 9|falcon heavy|sls|artemis|vulcan|ariane|new glenn|rocket|booster|liftoff)\b""", RegexOption.IGNORE_CASE),
        "Mars & Moon" to Regex("""\b(?:mars|lunar|moon|perseverance|curiosity|ingenuity|artemis|chandrayaan|chang'e|martian)\b""", RegexOption.IGNORE_CASE),
        "Exoplanets" to Regex("""\b(?:exoplanet|habitable|super-earth|hot jupiter|biosignature|kepler|tess|proxima)\b""", RegexOption.IGNORE_CASE),
        "Black Holes & Cosmology" to Regex("""\b(?:black hole|dark matter|dark energy|cosmology|big bang|quasar|pulsar|neutron star|gravitational wave|supernova|galaxy|galaxies)\b""", RegexOption.IGNORE_CASE),
        "Solar & Asteroids" to Regex("""\b(?:solar flare|sunspot|coronal mass|geomagnetic|aurora|asteroid|comet|meteor|neowise|apophis|bennu|psyche)\b""", RegexOption.IGNORE_CASE),
        "ISS & Astronauts" to Regex("""\b(?:iss|space station|astronaut|cosmonaut|spacewalk|eva|crew dragon|starliner|tiangong)\b""", RegexOption.IGNORE_CASE),
        "Deep Space Missions" to Regex("""\b(?:voyager|juno|europa clipper|cassini|new horizons|osiris|bepicolombo|juice|parker solar|probe|spacecraft|orbiter)\b""", RegexOption.IGNORE_CASE),
    )

    val youtubeTopics: LinkedHashMap<String, Regex> = linkedMapOf(
        "Policy changes" to Regex("""policy|policies""", RegexOption.IGNORE_CASE),
        "Monetization" to Regex("""monetiz""", RegexOption.IGNORE_CASE),
        "Partner Program" to Regex("""partner program""", RegexOption.IGNORE_CASE),
        "Shorts" to Regex("""\bshorts\b""", RegexOption.IGNORE_CASE),
        "Copyright and Content ID" to Regex("""copyright|content id""", RegexOption.IGNORE_CASE),
        "Community Guidelines" to Regex("""community guidelines""", RegexOption.IGNORE_CASE),
        "Creator Studio" to Regex("""(?:youtube|creator) studio""", RegexOption.IGNORE_CASE),
        "New features" to Regex("""feature|rolls out""", RegexOption.IGNORE_CASE),
        "Algorithm and discovery" to Regex("""algorithm|recommendation|discovery""", RegexOption.IGNORE_CASE),
        "AI tools" to Regex("""\bai\b|artificial intelligence""", RegexOption.IGNORE_CASE),
        "Live streaming" to Regex("""live stream|livestream""", RegexOption.IGNORE_CASE),
        "Creator economy" to Regex("""creator economy""", RegexOption.IGNORE_CASE),
        "Advertisements" to Regex("""advertis|\bads\b""", RegexOption.IGNORE_CASE),
        "Platform announcements" to Regex("""announc""", RegexOption.IGNORE_CASE),
        "Channel management" to Regex("""channel management|channel settings""", RegexOption.IGNORE_CASE),
    )

    fun topicsFor(desk: Desk): LinkedHashMap<String, Regex> = when (desk) {
        Desk.SPACE -> spaceTopics
        Desk.YOUTUBE -> youtubeTopics
    }

    val webbArchive: Story by lazy {
        val url = "https://science.nasa.gov/missions/webb/nasas-webb-takes-star-filled-portrait-of-pillars-of-creation/"
        Story(
            id = url,
            url = url,
            publisher = "https://www.nasa.gov/",
            source = "NASA",
            official = true,
            archive = true,
            date = 1666180800000L, // Oct 19 2022 12:00 UTC
            title = "NASA’s Webb Takes Star-Filled Portrait of Pillars of Creation",
            summary = "Webb’s near-infrared view reveals newborn stars in the dense gas and dust of the Eagle Nebula.",
            body = "NASA’s James Webb Space Telescope has captured a lush, highly detailed landscape – the iconic Pillars of Creation – where new stars are forming within dense clouds of gas and dust.\n\nWebb’s new view of the Pillars of Creation, which were first made famous when imaged by NASA’s Hubble Space Telescope in 1995, will help researchers revamp their models of star formation by identifying far more precise counts of newly formed stars, along with the quantities of gas and dust in the region.",
            image = "https://assets.science.nasa.gov/dynamicimage/assets/science/missions/webb/science/2022/10/STScI-01GGF8H15VZ09MET9HFBRQX4S3.png?w=739&h=900&fit=clip",
            images = listOf("https://assets.science.nasa.gov/dynamicimage/assets/science/missions/webb/science/2022/10/STScI-01GGF8H15VZ09MET9HFBRQX4S3.png?w=739&h=900&fit=clip"),
            credit = "NASA, ESA, CSA, STScI",
        )
    }

    val defaultGlossary: List<GlossaryEntry> = listOf(
        GlossaryEntry("exoplanet", "Exoplanet", "سیاره فراخورشیدی"),
        GlossaryEntry("redshift", "Redshift", "انتقال به سرخ"),
        GlossaryEntry("jwst", "JWST", "تلسکوپ جیمز وب"),
        GlossaryEntry("starship", "Starship", "استارشیپ"),
        GlossaryEntry("dark-matter", "Dark Matter", "ماده تاریک"),
        GlossaryEntry("shorts", "Shorts", "شورتس"),
        GlossaryEntry("rpm", "RPM", "RPM"),
        GlossaryEntry("monetization", "Monetization", "درآمدزایی"),
    )

    data class NormalizedCustomFeed(val feed: String, val site: String, val isYouTube: Boolean)

    fun normalizeCustomFeedInput(raw: String): NormalizedCustomFeed {
        val trimmed = raw.trim()
        require(trimmed.isNotEmpty()) { "Enter an RSS/Atom URL or YouTube channel ID/URL." }
        if (Regex("""^UC[\w-]{18,30}$""").matches(trimmed)) {
            return NormalizedCustomFeed(
                feed = "https://www.youtube.com/feeds/videos.xml?channel_id=$trimmed",
                site = "https://www.youtube.com/channel/$trimmed",
                isYouTube = true,
            )
        }
        val withScheme = if (Regex("""^https?://""", RegexOption.IGNORE_CASE).containsMatchIn(trimmed)) trimmed else "https://$trimmed"
        val valid = FeedParserCore.httpUrl(withScheme)
        require(valid != null && FeedParserCore.isPublicHttpUrl(valid)) {
            "Enter a valid public http(s) feed URL or YouTube channel URL."
        }
        val parsed = URI(valid)
        val host = (parsed.host ?: "").lowercase().removePrefix("www.")
        val path = parsed.rawPath ?: ""
        val query = parsed.rawQuery ?: ""
        val params = parseQuery(query)

        if (host == "youtube.com" || host == "m.youtube.com") {
            if (path == "/feeds/videos.xml" && (!params["channel_id"].isNullOrBlank() || !params["playlist_id"].isNullOrBlank())) {
                val ch = params["channel_id"]
                if (!ch.isNullOrBlank()) {
                    val enc = URLEncoder.encode(ch, StandardCharsets.UTF_8)
                    return NormalizedCustomFeed(
                        feed = "https://www.youtube.com/feeds/videos.xml?channel_id=$enc",
                        site = "https://www.youtube.com/channel/$enc",
                        isYouTube = true,
                    )
                }
                val pl = params["playlist_id"].orEmpty()
                val enc = URLEncoder.encode(pl, StandardCharsets.UTF_8)
                return NormalizedCustomFeed(
                    feed = "https://www.youtube.com/feeds/videos.xml?playlist_id=$enc",
                    site = "https://www.youtube.com/playlist?list=$enc",
                    isYouTube = true,
                )
            }
            val chMatch = Regex("""^/channel/(UC[\w-]{18,30})(?:/|$)""").find(path)
            if (chMatch != null) {
                val ch = chMatch.groupValues[1]
                return NormalizedCustomFeed(
                    feed = "https://www.youtube.com/feeds/videos.xml?channel_id=$ch",
                    site = "https://www.youtube.com/channel/$ch",
                    isYouTube = true,
                )
            }
            val listId = params["list"]
            if (!listId.isNullOrBlank() && Regex("""^[\w-]{10,}$""").matches(listId)) {
                val enc = URLEncoder.encode(listId, StandardCharsets.UTF_8)
                return NormalizedCustomFeed(
                    feed = "https://www.youtube.com/feeds/videos.xml?playlist_id=$enc",
                    site = "https://www.youtube.com/playlist?list=$enc",
                    isYouTube = true,
                )
            }
            if (Regex("""^/(?:@[\w.-]+|c/[\w.-]+|user/[\w.-]+)""", RegexOption.IGNORE_CASE).containsMatchIn(path)) {
                return NormalizedCustomFeed(feed = valid, site = valid, isYouTube = true)
            }
            throw IllegalArgumentException(
                "For YouTube channels, paste a channel URL (/channel/UC... or /@handle), playlist URL, or the UC... channel ID."
            )
        }

        val scheme = parsed.scheme?.lowercase() ?: "https"
        val rawHost = parsed.host ?: ""
        return NormalizedCustomFeed(
            feed = valid,
            site = "$scheme://$rawHost/",
            isYouTube = false,
        )
    }

    private fun parseQuery(query: String): Map<String, String> {
        if (query.isBlank()) return emptyMap()
        val out = LinkedHashMap<String, String>()
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            if (idx <= 0) continue
            val k = java.net.URLDecoder.decode(pair.substring(0, idx), StandardCharsets.UTF_8)
            val v = java.net.URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8)
            out[k] = v
        }
        return out
    }
}
