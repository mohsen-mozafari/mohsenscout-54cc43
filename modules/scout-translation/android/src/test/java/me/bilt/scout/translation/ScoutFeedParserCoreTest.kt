package me.bilt.scout.translation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.kxml2.io.KXmlParser
import java.util.concurrent.atomic.AtomicBoolean

class ScoutFeedParserCoreTest {

  private val parser = ScoutFeedParserCore { KXmlParser() }

  private val spaceSource = SourceMeta(
    name = "NASA Test",
    site = "https://example.test/",
    official = true,
    relevance = false,
  )

  private val ytSource = SourceMeta(
    name = "YouTube News",
    site = "https://www.youtube.com/",
    official = false,
    relevance = false,
  )

  @Test
  fun parsesRssWithCdataBareAmpersandsHtmlAndMedia() {
    val xml = """
      <?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
        <channel>
          <title>NASA & ESA Updates</title>
          <item>
            <title>Artemis & Orion Mission Update</title>
            <link>https://example.test/artemis?ref=1&utm_source=rss</link>
            <pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate>
            <description><![CDATA[<p>Summary of mission & telemetry.</p>]]></description>
            <content:encoded><![CDATA[<p>First paragraph with <img src="https://example.test/inline.jpg" width="1200" height="800"/> image.</p><p>Second paragraph.</p>]]></content:encoded>
            <media:content url="https://example.test/hero.jpg" width="1600" height="900"/>
          </item>
          <item>
            <title>Unsafe Link Item</title>
            <link>javascript:alert(1)</link>
          </item>
        </channel>
      </rss>
    """.trimIndent()

    val result = parser.parseFeed(xml, spaceSource, 40, AtomicBoolean(false))
    assertEquals("xml", result.format)
    assertEquals(1, result.stories.size)

    val story = result.stories[0]
    assertEquals("Artemis & Orion Mission Update", story["title"])
    assertEquals("https://example.test/artemis?ref=1", story["url"])
    assertEquals("NASA Test", story["source"])
    assertEquals(true, story["official"])
    assertTrue((story["body"] as String).contains("First paragraph"))
    assertTrue((story["body"] as String).contains("Second paragraph"))
    assertEquals("https://example.test/hero.jpg", story["image"])
    @Suppress("UNCHECKED_CAST")
    val alternatives = story["imageAlternatives"] as List<String>
    assertTrue(alternatives.contains("https://example.test/inline.jpg"))
  }

  @Test
  fun parsesAtomWithAlternateLinkAndYouTubeVideoId() {
    val atom = """
      <?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015" xmlns:media="http://search.yahoo.com/mrss/">
        <title>Creator Channel</title>
        <entry>
          <title>Starship Flight Analysis</title>
          <yt:videoId>dQw4w9WgXcQ</yt:videoId>
          <link rel="alternate" href="https://www.youtube.com/watch?v=dQw4w9WgXcQ"/>
          <published>2026-12-01T14:30:00Z</published>
          <media:group>
            <media:thumbnail url="https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg"/>
            <media:description>Deep dive into orbital mechanics.</media:description>
          </media:group>
        </entry>
      </feed>
    """.trimIndent()

    val result = parser.parseFeed(atom, ytSource, 20, AtomicBoolean(false))
    assertEquals("xml", result.format)
    assertEquals(1, result.stories.size)
    val story = result.stories[0]
    assertEquals("Starship Flight Analysis", story["title"])
    assertEquals("https://www.youtube.com/watch?v=dQw4w9WgXcQ", story["url"])
    assertTrue((story["date"] as Double) > 0.0)
  }

  @Test
  fun parsesRdfFeed() {
    val rdf = """
      <?xml version="1.0" encoding="UTF-8"?>
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns="http://purl.org/rss/1.0/" xmlns:dc="http://purl.org/dc/elements/1.1/">
        <item rdf:about="https://example.test/rdf-1">
          <title>RDF Space Report</title>
          <link>https://example.test/rdf-1</link>
          <description>Legacy RDF feed description.</description>
          <dc:date>2026-12-02T08:00:00Z</dc:date>
        </item>
      </rdf:RDF>
    """.trimIndent()

    val result = parser.parseFeed(rdf, spaceSource, 20, AtomicBoolean(false))
    assertEquals("xml", result.format)
    assertEquals(1, result.stories.size)
    assertEquals("RDF Space Report", result.stories[0]["title"])
    assertEquals("https://example.test/rdf-1", result.stories[0]["url"])
  }

  @Test
  fun parsesJsonFeedEndToEnd() {
    val json = """
      {
        "version": "https://jsonfeed.org/version/1.1",
        "title": "Space JSON Feed",
        "items": [
          {
            "id": "j1",
            "title": "Europa Clipper Telemetry",
            "url": "https://example.test/europa",
            "summary": "Flyby data received.",
            "content_html": "<p>Full telemetry report from Jupiter orbit.</p>",
            "image": "https://example.test/europa-hero.jpg",
            "date_published": "2026-12-04T12:00:00Z"
          }
        ]
      }
    """.trimIndent()

    val result = parser.parseFeed(json, spaceSource, 20, AtomicBoolean(false))
    assertEquals("json", result.format)
    assertEquals(1, result.stories.size)
    val story = result.stories[0]
    assertEquals("Europa Clipper Telemetry", story["title"])
    assertEquals("https://example.test/europa", story["url"])
    assertEquals("https://example.test/europa-hero.jpg", story["image"])
    assertTrue((story["body"] as String).contains("Full telemetry report"))
  }

  @Test
  fun recoversFromMalformedXmlUsingLooseParser() {
    val broken = """
      <rss version="2.0"><channel>
        <item>
          <title>Broken Tag Story</title>
          <link>https://example.test/broken-1</link>
          <description>Unclosed <b>bold tag & raw amp</description>
        </item>
        <unclosed-junk>
      </channel></rss>
    """.trimIndent()

    val result = parser.parseFeed(broken, spaceSource, 20, AtomicBoolean(false))
    assertFalse(result.stories.isEmpty())
    assertEquals("Broken Tag Story", result.stories[0]["title"])
  }

  @Test(expected = ParseCancelledException::class)
  fun abortsImmediatelyWhenCancelled() {
    val xml = """
      <rss version="2.0"><channel>
        <item><title>Should Cancel</title><link>https://example.test/c1</link></item>
      </channel></rss>
    """.trimIndent()
    parser.parseFeed(xml, spaceSource, 20, AtomicBoolean(true))
  }

  @Test(expected = InvalidFeedException::class)
  fun rejectsEntityExpansionAndHtmlDocuments() {
    val malicious = """<!DOCTYPE html><html><body><h1>Not a feed</h1></body></html>"""
    parser.parseFeed(malicious, spaceSource, 20, AtomicBoolean(false))
  }

  @Test
  fun selectsAtomPublishedOverEarlierUpdatedTag() {
    val atom = """
      <?xml version="1.0" encoding="UTF-8"?>
      <feed xmlns="http://www.w3.org/2005/Atom">
        <title>Semantic Date Priority</title>
        <entry>
          <title>Published Priority Story</title>
          <link rel="alternate" href="https://example.test/date-priority#comments"/>
          <updated>2026-12-05T18:00:00Z</updated>
          <published>2026-12-01T08:00:00Z</published>
          <summary>Testing semantic priority.</summary>
        </entry>
      </feed>
    """.trimIndent()

    val result = parser.parseFeed(atom, spaceSource, 20, AtomicBoolean(false))
    assertEquals(1, result.stories.size)
    val story = result.stories[0]
    assertEquals("https://example.test/date-priority", story["url"])
    val expectedEpochMs = 1796112000000.0
    assertEquals(expectedEpochMs, story["date"] as Double, 1000.0)
  }

  @Test
  fun fallsBackToDateModifiedWhenJsonDatePublishedIsNull() {
    val json = """
      {
        "version": "https://jsonfeed.org/version/1.1",
        "title": "Null Date JSON Feed",
        "items": [
          {
            "id": "j-null",
            "title": "Null Published Date Story",
            "url": "https://example.test/null-date",
            "summary": "Fallback to date_modified.",
            "date_published": null,
            "date_modified": "2026-12-04T12:00:00Z"
          }
        ]
      }
    """.trimIndent()

    val result = parser.parseFeed(json, spaceSource, 20, AtomicBoolean(false))
    assertEquals("json", result.format)
    assertEquals(1, result.stories.size)
    val expectedEpochMs = 1796385600000.0
    assertEquals(expectedEpochMs, result.stories[0]["date"] as Double, 1000.0)
  }

  @Test
  fun preservesPercentEncodedSignedQueryParametersWhenStrippingTrackingParams() {
    val xml = """
      <?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0">
        <channel>
          <item>
            <title>Signed URL Story</title>
            <link>https://example.test/story?sig=Ab%2BC%201&amp;utm_source=rss&amp;fbclid=xyz#top</link>
            <pubDate>Thu, 03 Dec 2026 10:00:00 GMT</pubDate>
          </item>
        </channel>
      </rss>
    """.trimIndent()

    val result = parser.parseFeed(xml, spaceSource, 20, AtomicBoolean(false))
    assertEquals(1, result.stories.size)
    assertEquals("https://example.test/story?sig=Ab%2BC%201", result.stories[0]["url"])
  }
}


  @Test
  fun rejectsAlternativePrivateIpFormsFromNativeImageCandidates() {
    val xml = """
      <?xml version="1.0" encoding="UTF-8"?>
      <rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/">
        <channel>
          <item>
            <title>Safe publisher story with malicious image candidates</title>
            <link>https://example.test/story</link>
            <description><![CDATA[<img src="http://2130706433/private.jpg"/>]]></description>
            <media:content url="http://0x7f000001/private-hex.jpg" width="1600" height="900"/>
            <media:thumbnail url="http://[::7f00:1]/private-ipv6.jpg"/>
            <media:content url="http://[0:0:0:0:0:ffff:7f00:1]/private-expanded-mapped.jpg" width="1600" height="900"/>
            <media:content url="http://[0:0:0:0:0:0:7f00:1]/private-expanded-compatible.jpg" width="1600" height="900"/>
            <media:content url="http://[fe80:0:0:0:0:0:0:1]/private-expanded-link-local.jpg" width="1600" height="900"/>
          </item>
        </channel>
      </rss>
    """.trimIndent()

    val result = parser.parseFeed(xml, spaceSource, 20, AtomicBoolean(false))
    assertEquals(1, result.stories.size)
    val story = result.stories[0]
    assertEquals(null, story["image"])
    @Suppress("UNCHECKED_CAST")
    val alternatives = (story["imageAlternatives"] as? List<String>).orEmpty()
    assertFalse(alternatives.any { it.contains("2130706433") || it.contains("0x7f000001") || it.contains("::7f00:1") ||
      it.contains("ffff:7f00:1") || it.contains("7f00:1") || it.contains("fe80:") })
  }
