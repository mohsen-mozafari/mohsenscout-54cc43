package me.bilt.scout.translation

import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader
import java.net.URI
import java.net.URLDecoder
import java.text.SimpleDateFormat
import java.util.Locale
import java.util.TimeZone
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.min
import kotlin.math.sqrt

class ParseCancelledException : RuntimeException("Parse cancelled")

class InvalidFeedException(message: String) : IllegalArgumentException(message)

data class SourceMeta(
  val name: String,
  val site: String,
  val official: Boolean,
  val relevance: Boolean,
)

data class ParsedFeedOutput(
  val format: String,
  val stories: List<Map<String, Any?>>,
)

/**
 * Pure Kotlin end-to-end feed parser (RSS 2.0, Atom 1.0, RDF, JSON Feed, and loose XML recovery).
 * Designed to run on background threads with cooperative cancellation checks and zero Android UI
 * dependencies so it can be unit-tested directly on JVM as well as executed in Android Release builds.
 */
class ScoutFeedParserCore(
  private val pullParserFactory: () -> XmlPullParser,
) {
  companion object {
    internal const val MAX_RAW_LENGTH = 5_000_000
    internal const val MAX_STORY_TITLE_CHARS = 500
    internal const val MAX_STORY_BODY_CHARS = 25_000
    internal const val MAX_STORY_SUMMARY_CHARS = 2_000
    private val INVALID_XML_CHAR_RE = Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]")
    private val CDATA_RE = Regex("<!\\[CDATA\\[([\\s\\S]*?)\\]\\]>")
    private val ENTITY_RE = Regex("<!ENTITY", RegexOption.IGNORE_CASE)
    private val INTERNAL_DOCTYPE_RE = Regex("<!DOCTYPE[^>]*\\[", RegexOption.IGNORE_CASE)
    private val HTML_DOC_RE = Regex("^(?:<!DOCTYPE\\s+html\\b|<html\\b)", RegexOption.IGNORE_CASE)
    private val FEED_ROOT_RE = Regex("<(?:rss|rss:rss|feed|atom:feed|rdf:rdf|channel)\\b", RegexOption.IGNORE_CASE)
    private val EXTERNAL_DOCTYPE_RE = Regex("<!DOCTYPE\\s+[^\\[>]*>", RegexOption.IGNORE_CASE)
    private val FIRST_FEED_TAG_RE = Regex("<\\?xml\\b|<(?:rss|rss:rss|feed|atom:feed|rdf:rdf|rdf|channel)\\b", RegexOption.IGNORE_CASE)
    private val BARE_AMP_RE = Regex("&(?!#(?:\\d+|x[0-9a-fA-F]+);|(?:amp|lt|gt|quot|apos);)")
    private val NON_XML_NAMED_ENTITY_RE = Regex("&([a-zA-Z][a-zA-Z0-9]*);")
    private val XML_BUILTIN_ENTITIES = setOf("amp", "lt", "gt", "quot", "apos")
    private val STOP_NODE_RE = Regex(
      "<((?:atom:)?(?:description|summary|content|subtitle)|content:encoded|media:description|itunes:summary|dc:description)(\\b[^>]*)>([\\s\\S]*?)</\\1\\s*>",
      RegexOption.IGNORE_CASE,
    )
    private val YOUTUBE_RELEVANCE_RE = Regex("\\byoutube\\b|\\byoutubers?\\b|creator economy", RegexOption.IGNORE_CASE)
    private val JUNK_IMAGE_RE = Regex(
      "(?:s\\.w\\.org/images/core/emoji|feeds\\.feedburner\\.com/~|doubleclick\\.net|gravatar\\.com/avatar|/(?:1x1|pixel|spacer|blank|transparent)\\.(?:gif|png)|\\.svg(?:[?#]|$))",
      RegexOption.IGNORE_CASE,
    )
    private val NON_IMAGE_EXT_RE = Regex("\\.(?:mp4|mov|mp3|m4a|webm|pdf)(?:[?#]|$)", RegexOption.IGNORE_CASE)
    private val TRACKING_PARAM_RE = Regex("^(?:utm_.*|fbclid|gclid|mc_cid|mc_eid|ref_src|ref_url|yclid|igshid)$", RegexOption.IGNORE_CASE)
    private val SCRIPT_STYLE_RE = Regex("<(script|style)\\b[^>]*>[\\s\\S]*?</\\1\\s*>", RegexOption.IGNORE_CASE)
    private val COMMENT_RE = Regex("<!--[\\s\\S]*?-->")
    private val BLOCK_BREAK_RE = Regex("</(p|li|div|blockquote|h[1-6]|section|article|tr)\\s*>|<br\\b[^>]*>", RegexOption.IGNORE_CASE)
    private val ANY_TAG_RE = Regex("<[^>]+>")
    private val HORIZONTAL_WS_RE = Regex("[^\\S\\n]+")
    private val LINE_TRIM_RE = Regex(" *\\n *")
    private val MULTI_NL_RE = Regex("\\n{3,}")
    private val IMG_TAG_RE = Regex("<(img|source)\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>", RegexOption.IGNORE_CASE)
    private val ATTR_RE = Regex("([^\\s=/'\"<>]+)\\s*=\\s*(?:\"([^\"]*)\"|'([^']*)'|([^\\s>]+))")
    private val SRCSET_RE = Regex("(?:^|[\\s,])([^\\s]+?)(?:\\s+([\\d.]+)([wx])(?=\\s|,|$)|(?=,\\s|\\s|$))")
    private val YT_VIDEO_ID_RE = Regex("^[\\w-]{6,20}$")
    private val EPOCH_RE = Regex("^\\d{10,13}$")
    private val DATE_ONLY_RE = Regex("^(\\d{4})[-/](\\d{2})[-/](\\d{2})$")
    private val ISO_SPACE_RE = Regex(
      "^(\\d{4})[-/](\\d{2})[-/](\\d{2})[ T](\\d{2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?)(?:\\s*(Z|[+-]\\d{2}:?\\d{2}|[A-Z]{2,4}))?$",
      RegexOption.IGNORE_CASE,
    )
    private val TZ_END_RE = Regex("\\b([A-Z]{2,4})$")
    private val NUMERIC_ENTITY_RE = Regex("&#(x[0-9a-fA-F]+|\\d+);")
    private val LOOSE_BLOCK_RE = Regex("<(item|entry|atom:entry|rss:item)\\b[^>]*>([\\s\\S]*?)</\\1\\s*>", RegexOption.IGNORE_CASE)
    private val LOOSE_MEDIA_URL_RE = Regex("<(?:media:content|media:thumbnail|enclosure)\\b[^>]*\\burl=[\"']([^\"']+)[\"'][^>]*>", RegexOption.IGNORE_CASE)
    private val LOOSE_HREF_ALT_1 = Regex("<(?:atom:)?link\\b[^>]*rel=[\"']alternate[\"'][^>]*href=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val LOOSE_HREF_ALT_2 = Regex("<(?:atom:)?link\\b[^>]*href=[\"']([^\"']+)[\"'][^>]*rel=[\"']alternate[\"']", RegexOption.IGNORE_CASE)
    private val LOOSE_LINK_TAG_RE = Regex("<(?:atom:)?link\\b((?:[^>\"']|\"[^\"]*\"|'[^']*')*)>", RegexOption.IGNORE_CASE)
    private val LOOSE_LINK_REL_RE = Regex("\\brel=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val LOOSE_LINK_HREF_RE = Regex("\\bhref=[\"']([^\"']+)[\"']", RegexOption.IGNORE_CASE)
    private val NON_ARTICLE_REL_RE = Regex("\\b(?:self|enclosure|replies|hub|edit|via|payment|license|related|icon|logo|stylesheet)\\b", RegexOption.IGNORE_CASE)
    private val LOOSE_YT_RE = Regex("<yt:videoId\\b[^>]*>([\\w-]{6,20})</yt:videoId>", RegexOption.IGNORE_CASE)
    private val LOOSE_GUID_RE = Regex("<guid\\b([^>]*)>([\\s\\S]*?)</guid\\s*>", RegexOption.IGNORE_CASE)
    private val GUID_PERMALINK_FALSE_RE = Regex("\\bisPermaLink\\s*=\\s*[\"']?false[\"']?", RegexOption.IGNORE_CASE)

    private val TZ_OFFSETS = mapOf(
      "UTC" to "+0000", "GMT" to "+0000", "UT" to "+0000",
      "EST" to "-0500", "EDT" to "-0400",
      "CST" to "-0600", "CDT" to "-0500",
      "MST" to "-0700", "MDT" to "-0600",
      "PST" to "-0800", "PDT" to "-0700",
      "CET" to "+0100", "CEST" to "+0200",
      "BST" to "+0100", "IST" to "+0530",
      "JST" to "+0900", "AEST" to "+1000", "AEDT" to "+1100",
    )

    private val NAMED_ENTITIES = mapOf(
      "amp" to "&", "lt" to "<", "gt" to ">", "quot" to "\"", "apos" to "'",
      "nbsp" to " ", "ndash" to "\u2013", "mdash" to "\u2014", "hellip" to "\u2026",
      "lsquo" to "\u2018", "rsquo" to "\u2019", "ldquo" to "\u201C", "rdquo" to "\u201D",
      "sbquo" to "\u201A", "bdquo" to "\u201E", "minus" to "\u2212",
      "copy" to "\u00A9", "reg" to "\u00AE", "trade" to "\u2122", "deg" to "\u00B0",
      "middot" to "\u00B7", "bull" to "\u2022", "laquo" to "\u00AB", "raquo" to "\u00BB",
      "times" to "\u00D7", "divide" to "\u00F7", "plusmn" to "\u00B1", "euro" to "\u20AC",
      "pound" to "\u00A3", "yen" to "\u00A5", "cent" to "\u00A2", "sect" to "\u00A7",
      "para" to "\u00B6", "frac12" to "\u00BD", "frac14" to "\u00BC", "frac34" to "\u00BE",
      "eacute" to "\u00E9", "egrave" to "\u00E8", "ecirc" to "\u00EA", "euml" to "\u00EB",
      "aacute" to "\u00E1", "agrave" to "\u00E0", "acirc" to "\u00E2", "atilde" to "\u00E3", "auml" to "\u00E4", "aring" to "\u00E5", "aelig" to "\u00E6",
      "iacute" to "\u00ED", "igrave" to "\u00EC", "icirc" to "\u00EE", "iuml" to "\u00EF",
      "oacute" to "\u00F3", "ograve" to "\u00F2", "ocirc" to "\u00F4", "otilde" to "\u00F5", "ouml" to "\u00F6", "oslash" to "\u00F8",
      "uacute" to "\u00FA", "ugrave" to "\u00F9", "ucirc" to "\u00FB", "uuml" to "\u00FC",
      "ntilde" to "\u00F1", "ccedil" to "\u00E7", "szlig" to "\u00DF", "yacute" to "\u00FD", "yuml" to "\u00FF",
      "ensp" to " ", "emsp" to " ", "thinsp" to " ",
      "alpha" to "\u03B1", "beta" to "\u03B2", "gamma" to "\u03B3", "delta" to "\u03B4",
      "epsilon" to "\u03B5", "zeta" to "\u03B6", "eta" to "\u03B7", "theta" to "\u03B8",
      "lambda" to "\u03BB", "mu" to "\u03BC", "nu" to "\u03BD", "xi" to "\u03BE",
      "pi" to "\u03C0", "rho" to "\u03C1", "sigma" to "\u03C3", "tau" to "\u03C4",
      "phi" to "\u03C6", "chi" to "\u03C7", "psi" to "\u03C8", "omega" to "\u03C9",
      "prime" to "\u2032", "approx" to "\u2248", "ne" to "\u2260", "le" to "\u2264",
      "ge" to "\u2265", "infin" to "\u221E", "larr" to "\u2190", "rarr" to "\u2192",
      "uarr" to "\u2191", "darr" to "\u2193", "harr" to "\u2194", "sup2" to "\u00B2",
      "sup3" to "\u00B3", "micro" to "\u00B5", "permil" to "\u2030", "dagger" to "\u2020",
    )
  }

  private fun checkCancelled(cancelled: AtomicBoolean) {
    if (cancelled.get() || Thread.currentThread().isInterrupted) {
      throw ParseCancelledException()
    }
  }

  fun parseFeed(
    raw: String,
    source: SourceMeta,
    maxEntries: Int,
    cancelled: AtomicBoolean,
  ): ParsedFeedOutput {
    checkCancelled(cancelled)
    val limit = maxEntries.coerceIn(1, 200)
    val trimmed = raw.trimStart('\uFEFF').trim()
    if (trimmed.isEmpty() || trimmed.length > MAX_RAW_LENGTH) {
      throw InvalidFeedException("Invalid feed")
    }

    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      val stories = parseJsonFeed(trimmed, source, limit, cancelled)
      return ParsedFeedOutput("json", stories)
    }

    // Security & HTML rejection outside CDATA
    val withoutCdata = CDATA_RE.replace(trimmed, "")
    if (ENTITY_RE.containsMatchIn(withoutCdata) || INTERNAL_DOCTYPE_RE.containsMatchIn(withoutCdata)) {
      throw InvalidFeedException("Invalid feed")
    }
    if (HTML_DOC_RE.containsMatchIn(trimmed) && !FEED_ROOT_RE.containsMatchIn(trimmed)) {
      throw InvalidFeedException("Invalid feed")
    }

    checkCancelled(cancelled)
    val sanitized = sanitizeXml(trimmed)

    // Primary: streaming XmlPullParser
    val strictAttempt = try {
      parseXmlStream(sanitized, source, limit, cancelled)
    } catch (e: ParseCancelledException) {
      throw e
    } catch (_: Exception) {
      null
    }

    if (strictAttempt != null && strictAttempt.foundRoot && (strictAttempt.stories.isNotEmpty() || source.relevance)) {
      return ParsedFeedOutput("xml", strictAttempt.stories)
    }

    checkCancelled(cancelled)
    // Secondary: wrap unescaped HTML inside stop-node tags in CDATA and retry XmlPullParser
    val protectedXml = protectStopNodeContent(sanitized)
    if (protectedXml != sanitized) {
      val retryAttempt = try {
        parseXmlStream(protectedXml, source, limit, cancelled)
      } catch (e: ParseCancelledException) {
        throw e
      } catch (_: Exception) {
        null
      }
      if (retryAttempt != null && retryAttempt.foundRoot && (retryAttempt.stories.isNotEmpty() || source.relevance)) {
        return ParsedFeedOutput("xml", retryAttempt.stories)
      }
    }

    checkCancelled(cancelled)
    // Tertiary: resilient loose XML recovery on the same background thread
    val looseStories = parseLooseXmlFeed(sanitized, source, limit, cancelled)
    if (looseStories.isNotEmpty()) {
      return ParsedFeedOutput("xml-loose", looseStories)
    }

    if (strictAttempt != null && strictAttempt.foundRoot) {
      return ParsedFeedOutput("xml", strictAttempt.stories)
    }

    throw InvalidFeedException("Not an RSS or Atom feed")
  }

  private fun sanitizeXml(trimmed: String): String {
    var xml = INVALID_XML_CHAR_RE.replace(trimmed, "").trim()
    xml = EXTERNAL_DOCTYPE_RE.replace(xml, "").trim()
    val firstTag = FIRST_FEED_TAG_RE.find(xml)
    if (firstTag != null && firstTag.range.first > 0) {
      xml = xml.substring(firstTag.range.first).trim()
    }
    return escapeBareAmpersands(xml)
  }

  private fun escapeNonCdataAmpersands(chunk: String): String {
    if (!chunk.contains('&')) return chunk
    val resolvedNamed = NON_XML_NAMED_ENTITY_RE.replace(chunk) { match ->
      val key = match.groupValues[1].lowercase(Locale.US)
      if (key in XML_BUILTIN_ENTITIES) return@replace match.value
      val decoded = NAMED_ENTITIES[key] ?: return@replace match.value
      val cp = decoded.codePointAt(0)
      "&#$cp;"
    }
    return BARE_AMP_RE.replace(resolvedNamed, "&amp;")
  }

  private fun escapeBareAmpersands(xml: String): String {
    if (!xml.contains('&')) return xml
    val sb = StringBuilder(xml.length + 64)
    var lastIndex = 0
    for (match in CDATA_RE.findAll(xml)) {
      val before = xml.substring(lastIndex, match.range.first)
      sb.append(escapeNonCdataAmpersands(before))
      sb.append(match.value)
      lastIndex = match.range.last + 1
    }
    if (lastIndex < xml.length) {
      sb.append(escapeNonCdataAmpersands(xml.substring(lastIndex)))
    }
    return sb.toString()
  }

  private fun protectStopNodeContent(xml: String): String {
    return STOP_NODE_RE.replace(xml) { match ->
      val tag = match.groupValues[1]
      val attrs = match.groupValues[2]
      val inner = match.groupValues[3]
      if (inner.isEmpty() || !inner.contains('<')) return@replace match.value
      val trimStart = inner.trimStart()
      val trimEnd = inner.trimEnd()
      if (trimStart.startsWith("<![CDATA[") && trimEnd.endsWith("]]>")) {
        return@replace match.value
      }
      val unwrapped = CDATA_RE.replace(inner, "$1")
      val safeInner = unwrapped.replace("]]>", "]]]]><![CDATA[>")
      "<$tag$attrs><![CDATA[$safeInner]]></$tag>"
    }
  }

  private data class XmlStreamResult(
    val foundRoot: Boolean,
    val stories: List<Map<String, Any?>>,
  )

  private data class MediaItem(
    val url: String,
    val type: String,
    val medium: String,
    val width: Int,
    val height: Int,
    val rel: String = "",
  )

  private data class LinkItem(
    val href: String,
    val text: String,
    val rel: String,
    val type: String,
    val width: Int,
    val height: Int,
  )

  private fun parseXmlStream(
    xml: String,
    source: SourceMeta,
    maxEntries: Int,
    cancelled: AtomicBoolean,
  ): XmlStreamResult {
    val parser = pullParserFactory()
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
    parser.setInput(StringReader(xml))

    val stories = ArrayList<Map<String, Any?>>(min(maxEntries, 32))
    var seenRoot = false
    var foundFeedRoot = false
    var parsedItems = 0
    var eventType = parser.eventType

    while (eventType != XmlPullParser.END_DOCUMENT && parsedItems < maxEntries) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.START_TAG) {
        val local = parser.name?.lowercase(Locale.US) ?: ""
        if (!seenRoot) {
          seenRoot = true
          if (local == "rss" || local == "feed" || local == "rdf" || local == "channel") {
            foundFeedRoot = true
          } else {
            return XmlStreamResult(false, emptyList())
          }
        } else if (foundFeedRoot && (local == "item" || local == "entry")) {
          parsedItems++
          val story = parseXmlEntryToStory(parser, local, source, cancelled)
          if (story != null) {
            stories.add(story)
          }
        }
      }
      eventType = parser.next()
    }

    return XmlStreamResult(foundFeedRoot, stories)
  }

  private fun parseXmlEntryToStory(
    parser: XmlPullParser,
    entryTag: String,
    source: SourceMeta,
    cancelled: AtomicBoolean,
  ): Map<String, Any?>? {
    val rdfAbout = parser.getAttributeValue(null, "about")
      ?: parser.getAttributeValue("http://www.w3.org/1999/02/22-rdf-syntax-ns#", "about")
      ?: ""

    var titleRaw = ""
    var mediaTitleRaw = ""
    var summaryRaw = ""
    var mediaDescRaw = ""
    var bodyRaw = ""
    val pubDateCandidates = LinkedHashMap<Int, String>()
    var guidRaw = ""
    var guidIsPermaLink = true
    var idRaw = ""
    var ytVideoId = ""
    var origLink = ""
    var directUrl = ""

    val links = ArrayList<LinkItem>()
    val categories = ArrayList<String>()
    val enclosures = ArrayList<MediaItem>()
    val mediaContents = ArrayList<MediaItem>()
    val mediaThumbnails = ArrayList<MediaItem>()
    val extraImages = ArrayList<MediaItem>()
    val itunesImages = ArrayList<String>()
    val credits = ArrayList<String>()

    val startDepth = parser.depth
    var eventType = parser.next()

    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG &&
        parser.depth == startDepth &&
        (parser.name?.lowercase(Locale.US) ?: "") == entryTag
      ) {
        break
      }

      if (eventType == XmlPullParser.START_TAG) {
        val prefix = parser.prefix?.lowercase(Locale.US) ?: ""
        val local = parser.name?.lowercase(Locale.US) ?: ""
        val qName = if (prefix.isNotEmpty()) "$prefix:$local" else local

        when {
          qName == "media:group" -> {
            parseMediaGroup(
              parser,
              mediaContents,
              mediaThumbnails,
              credits,
              onTitle = { if (mediaTitleRaw.isEmpty()) mediaTitleRaw = it },
              onDesc = { if (mediaDescRaw.isEmpty()) mediaDescRaw = it },
              cancelled = cancelled,
            )
          }
          local == "link" -> {
            val href = attr(parser, "href")
            val rel = attr(parser, "rel").lowercase(Locale.US)
            val type = attr(parser, "type").lowercase(Locale.US)
            val width = parseDim(attr(parser, "width"))
            val height = parseDim(attr(parser, "height"))
            val text = readElementTextSafe(parser, cancelled)
            links.add(LinkItem(href, text, rel, type, width, height))
          }
          local == "enclosure" -> {
            val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
            val type = attr(parser, "type").lowercase(Locale.US)
            val medium = attr(parser, "medium").lowercase(Locale.US)
            val width = parseDim(attr(parser, "width"))
            val height = parseDim(attr(parser, "height"))
            skipCurrentElement(parser, cancelled)
            if (url.isNotEmpty()) enclosures.add(MediaItem(url, type, medium, width, height))
          }
          qName == "media:content" -> {
            val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
            val type = attr(parser, "type").lowercase(Locale.US)
            val medium = attr(parser, "medium").lowercase(Locale.US)
            val width = parseDim(attr(parser, "width"))
            val height = parseDim(attr(parser, "height"))
            if (url.isNotEmpty()) mediaContents.add(MediaItem(url, type, medium, width, height))
            parseNestedThumbnails(parser, mediaThumbnails, cancelled)
          }
          qName == "media:thumbnail" || local == "thumbnail" -> {
            val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
            val type = attr(parser, "type").lowercase(Locale.US)
            val medium = attr(parser, "medium").lowercase(Locale.US)
            val width = parseDim(attr(parser, "width"))
            val height = parseDim(attr(parser, "height"))
            skipCurrentElement(parser, cancelled)
            if (url.isNotEmpty()) mediaThumbnails.add(MediaItem(url, type, medium, width, height))
          }
          qName == "media:credit" -> {
            val credit = readElementTextSafe(parser, cancelled)
            if (credit.isNotEmpty()) credits.add(credit)
          }
          local == "category" || qName == "atom:category" || local == "atom:category" || qName == "dc:subject" -> {
            val term = attr(parser, "term")
            val label = attr(parser, "label")
            val text = readElementTextSafe(parser, cancelled)
            val cat = text.ifEmpty { term.ifEmpty { label } }
            if (cat.isNotEmpty()) categories.add(cat)
          }
          qName == "itunes:image" -> {
            val href = attr(parser, "href").ifEmpty { attr(parser, "url") }
            val text = readElementTextSafe(parser, cancelled)
            val img = href.ifEmpty { text }
            if (img.isNotEmpty()) itunesImages.add(img)
          }
          local == "image" || local == "featuredimage" || qName == "og:image" -> {
            val imgUrl = readNestedImageUrl(parser, cancelled)
            if (imgUrl.isNotEmpty()) extraImages.add(MediaItem(imgUrl, "", "", 0, 0))
          }
          local == "title" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && titleRaw.isEmpty()) titleRaw = text
          }
          qName == "media:title" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && mediaTitleRaw.isEmpty()) mediaTitleRaw = text
          }
          local == "description" || local == "summary" || local == "subtitle" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && summaryRaw.isEmpty()) summaryRaw = text
          }
          qName == "media:description" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && mediaDescRaw.isEmpty()) mediaDescRaw = text
          }
          qName == "content:encoded" || local == "content" || local == "body" || local == "fulltext" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && (bodyRaw.isEmpty() || qName == "content:encoded")) {
              bodyRaw = text
            }
          }
          local == "guid" -> {
            val permaAttr = attr(parser, "isPermaLink").trim().lowercase(Locale.US)
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && guidRaw.isEmpty()) {
              guidRaw = text
              guidIsPermaLink = permaAttr != "false"
            }
          }
          local == "id" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && idRaw.isEmpty()) idRaw = text
          }
          local == "url" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && directUrl.isEmpty()) directUrl = text
          }
          qName == "yt:videoid" || local == "videoid" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && ytVideoId.isEmpty()) ytVideoId = text
          }
          qName == "feedburner:origlink" || local == "origlink" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty() && origLink.isEmpty()) origLink = text
          }
          local == "pubdate" || local == "published" || local == "updated" ||
            qName == "dc:date" || qName == "dcterms:created" || qName == "dcterms:modified" ||
            qName == "a10:updated" ||
            local == "date" || local == "modified" || local == "issued" || local == "created" -> {
            val text = readElementTextSafe(parser, cancelled)
            if (text.isNotEmpty()) {
              val priority = when {
                local == "pubdate" -> 1
                local == "published" -> 2
                qName == "dc:date" -> 3
                qName == "dcterms:created" -> 4
                local == "issued" -> 5
                local == "created" -> 6
                local == "date" -> 7
                local == "updated" || qName == "a10:updated" -> 8
                qName == "dcterms:modified" -> 9
                else -> 10
              }
              if (!pubDateCandidates.containsKey(priority)) {
                pubDateCandidates[priority] = text
              }
            }
          }
          else -> {
            skipCurrentElement(parser, cancelled)
          }
        }
      }

      eventType = parser.next()
    }

    val url = resolveEntryUrl(links, origLink, directUrl, ytVideoId, if (guidIsPermaLink) guidRaw else "", idRaw, rdfAbout, source.site)
      ?: return null
    val title = plain(decodeField(titleRaw.ifEmpty { mediaTitleRaw }))
    if (title.isEmpty()) return null

    val summaryHtml = decodeField(summaryRaw.ifEmpty { mediaDescRaw })
    val bodyHtml = decodeField(bodyRaw)
    val body = plain(bodyHtml)
    val summary = plain(summaryHtml)

    if (source.relevance) {
      val hay = "$title $summary $body ${categories.joinToString(" ")}"
      if (!YOUTUBE_RELEVANCE_RE.containsMatchIn(hay)) return null
    }

    val rankedImages = collectStoryImages(
      baseUrl = url,
      mediaContents = mediaContents,
      enclosures = enclosures,
      links = links,
      mediaThumbnails = mediaThumbnails,
      extraImages = extraImages,
      itunesImages = itunesImages,
      html = "$bodyHtml\n$summaryHtml",
    )
    val primaryImage = rankedImages.firstOrNull()
    val alternatives = if (rankedImages.size > 1) rankedImages.drop(1) else null
    val credit = credits.map { plain(decodeField(it)) }.firstOrNull { it.isNotEmpty() }
    val dateMs = pubDateCandidates.entries
      .sortedBy { it.key }
      .asSequence()
      .mapNotNull { parseFeedDate(it.value) }
      .firstOrNull()

    return buildStoryMap(
      url = url,
      title = title,
      summary = summary.ifEmpty { body.split(Regex("\\n+")).firstOrNull() ?: "" },
      body = body,
      dateMs = dateMs,
      image = primaryImage,
      imageAlternatives = alternatives,
      credit = credit,
      source = source,
    )
  }

  private fun parseMediaGroup(
    parser: XmlPullParser,
    mediaContents: MutableList<MediaItem>,
    mediaThumbnails: MutableList<MediaItem>,
    credits: MutableList<String>,
    onTitle: (String) -> Unit,
    onDesc: (String) -> Unit,
    cancelled: AtomicBoolean,
  ) {
    val startDepth = parser.depth
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) break
      if (eventType == XmlPullParser.START_TAG) {
        val prefix = parser.prefix?.lowercase(Locale.US) ?: ""
        val local = parser.name?.lowercase(Locale.US) ?: ""
        val qName = if (prefix.isNotEmpty()) "$prefix:$local" else local
        when (qName) {
          "media:content" -> {
            val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
            if (url.isNotEmpty()) {
              mediaContents.add(
                MediaItem(
                  url = url,
                  type = attr(parser, "type").lowercase(Locale.US),
                  medium = attr(parser, "medium").lowercase(Locale.US),
                  width = parseDim(attr(parser, "width")),
                  height = parseDim(attr(parser, "height")),
                ),
              )
            }
            parseNestedThumbnails(parser, mediaThumbnails, cancelled)
          }
          "media:thumbnail" -> {
            val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
            if (url.isNotEmpty()) {
              mediaThumbnails.add(
                MediaItem(
                  url = url,
                  type = attr(parser, "type").lowercase(Locale.US),
                  medium = attr(parser, "medium").lowercase(Locale.US),
                  width = parseDim(attr(parser, "width")),
                  height = parseDim(attr(parser, "height")),
                ),
              )
            }
            skipCurrentElement(parser, cancelled)
          }
          "media:credit" -> {
            val c = readElementTextSafe(parser, cancelled)
            if (c.isNotEmpty()) credits.add(c)
          }
          "media:description" -> {
            val d = readElementTextSafe(parser, cancelled)
            if (d.isNotEmpty()) onDesc(d)
          }
          "media:title" -> {
            val t = readElementTextSafe(parser, cancelled)
            if (t.isNotEmpty()) onTitle(t)
          }
          else -> skipCurrentElement(parser, cancelled)
        }
      }
      eventType = parser.next()
    }
  }

  private fun parseNestedThumbnails(
    parser: XmlPullParser,
    thumbs: MutableList<MediaItem>,
    cancelled: AtomicBoolean = AtomicBoolean(false),
  ) {
    val startDepth = parser.depth
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) break
      if (eventType == XmlPullParser.START_TAG) {
        val local = parser.name?.lowercase(Locale.US) ?: ""
        if (local == "thumbnail") {
          val url = attr(parser, "url").ifEmpty { attr(parser, "href") }
          if (url.isNotEmpty()) {
            thumbs.add(
              MediaItem(
                url = url,
                type = attr(parser, "type").lowercase(Locale.US),
                medium = attr(parser, "medium").lowercase(Locale.US),
                width = parseDim(attr(parser, "width")),
                height = parseDim(attr(parser, "height")),
              ),
            )
          }
          skipCurrentElement(parser, cancelled)
        } else {
          skipCurrentElement(parser, cancelled)
        }
      }
      eventType = parser.next()
    }
  }

  private fun parseJsonFeed(
    raw: String,
    source: SourceMeta,
    maxEntries: Int,
    cancelled: AtomicBoolean,
  ): List<Map<String, Any?>> {
    val items: JSONArray = try {
      if (raw.startsWith("[")) {
        JSONArray(raw)
      } else {
        val root = JSONObject(raw)
        root.optJSONArray("items")
          ?: root.optJSONArray("entries")
          ?: root.optJSONArray("articles")
          ?: root.optJSONArray("results")
          ?: root.optJSONArray("posts")
          ?: root.optJSONArray("stories")
          ?: root.optJSONObject("feed")?.optJSONArray("items")
          ?: root.optJSONObject("feed")?.optJSONArray("entries")
          ?: root.optJSONObject("channel")?.optJSONArray("item")
          ?: root.optJSONObject("data")?.optJSONArray("items")
          ?: root.optJSONObject("data")?.optJSONArray("articles")
          ?: throw InvalidFeedException("Not an RSS or Atom feed")
      }
    } catch (e: InvalidFeedException) {
      throw e
    } catch (_: Exception) {
      throw InvalidFeedException("Invalid feed")
    }

    val stories = ArrayList<Map<String, Any?>>(min(items.length(), maxEntries))
    val limit = min(items.length(), maxEntries)
    for (i in 0 until limit) {
      checkCancelled(cancelled)
      val entry = items.optJSONObject(i) ?: continue
      val explicitUrl = jsonText(entry, "url")
        .ifEmpty { jsonText(entry, "external_url") }
        .ifEmpty { jsonText(entry, "link") }
        .ifEmpty { jsonText(entry, "canonical_url") }
      val idCand = jsonText(entry, "id").trim()
      val url = httpUrl(decodeHtmlEntities(explicitUrl), source.site, clean = true)
        ?: (if (idCand.startsWith("http://", ignoreCase = true) || idCand.startsWith("https://", ignoreCase = true)) {
          httpUrl(decodeHtmlEntities(idCand), null, clean = true)
        } else null)
        ?: continue
      val title = plain(decodeField(jsonText(entry, "title").ifEmpty { jsonText(entry, "headline") }))
      if (title.isEmpty()) continue

      val summaryHtml = decodeField(
        jsonText(entry, "summary")
          .ifEmpty { jsonText(entry, "description") }
          .ifEmpty { jsonText(entry, "excerpt") }
          .ifEmpty { jsonText(entry, "subtitle") },
      )
      val bodyHtml = decodeField(
        jsonText(entry, "content_html")
          .ifEmpty { jsonText(entry, "content_text") }
          .ifEmpty { jsonText(entry, "content") }
          .ifEmpty { jsonText(entry, "body") },
      )
      val body = plain(bodyHtml)
      val summary = plain(summaryHtml)

      if (source.relevance) {
        val cats = buildString {
          appendJsonTagField(entry.opt("tags"), this)
          appendJsonTagField(entry.opt("categories"), this)
          appendJsonTagField(entry.opt("category"), this)
        }
        if (!YOUTUBE_RELEVANCE_RE.containsMatchIn("$title $summary $body $cats")) continue
      }

      val candidates = LinkedHashMap<String, Double>()
      fun addCandidate(rawImg: String, priority: Int, width: Int = 0, height: Int = 0) {
        if ((width in 1..2) || (height in 1..2)) return
        val uri = httpUrl(decodeHtmlEntities(rawImg), url, clean = false) ?: return
        if (!isUsableImageUrl(uri)) return
        val resolution = if (width > 0 && height > 0) sqrt(width.toDouble() * height.toDouble()) else (if (width > 0) width else height) * 0.8
        val score = (if (resolution > 0.0) resolution else priority.toDouble()) + priority / 1000.0
        val prev = candidates[uri]
        if (prev == null || score > prev) candidates[uri] = score
      }

      for (key in listOf("image", "banner_image", "image_url", "jetpack_featured_media_url", "thumbnail", "thumbnail_url")) {
        val v = entry.opt(key)
        if (v is String && v.isNotBlank()) addCandidate(v, 640)
        else if (v is JSONObject) {
          val u = v.optString("url", "")
          if (u.isNotBlank()) addCandidate(u, 640)
        }
      }

      val embedded = entry.optJSONObject("_embedded")
      val wpMedia = embedded?.optJSONArray("wp:featuredmedia")
      if (wpMedia != null) {
        for (j in 0 until wpMedia.length()) {
          val m = wpMedia.optJSONObject(j) ?: continue
          val details = m.optJSONObject("media_details")
          val sizes = details?.optJSONObject("sizes")
          val large = sizes?.optJSONObject("large")
            ?: sizes?.optJSONObject("medium_large")
            ?: sizes?.optJSONObject("full")
          if (large != null) {
            val su = large.optString("source_url", "")
            if (su.isNotBlank()) addCandidate(su, 680, large.optInt("width", 0), large.optInt("height", 0))
          }
          val mUrl = m.optString("source_url", "")
          if (mUrl.isNotBlank()) {
            addCandidate(mUrl, 660, details?.optInt("width", 0) ?: 0, details?.optInt("height", 0) ?: 0)
          }
        }
      }

      val yoastOg = entry.optJSONObject("yoast_head_json")?.optJSONArray("og_image")
      if (yoastOg != null) {
        for (j in 0 until yoastOg.length()) {
          val og = yoastOg.optJSONObject(j) ?: continue
          val u = og.optString("url", "")
          if (u.isNotBlank()) addCandidate(u, 650, og.optInt("width", 0), og.optInt("height", 0))
        }
      }

      val attachments = entry.optJSONArray("attachments")
      if (attachments != null) {
        for (j in 0 until attachments.length()) {
          val att = attachments.optJSONObject(j) ?: continue
          val mime = att.optString("mime_type", att.optString("type", "")).lowercase(Locale.US)
          if (mime.isEmpty() || mime.startsWith("image/")) {
            val u = att.optString("url", "")
            if (u.isNotBlank()) addCandidate(u, 620)
          }
        }
      }

      addHtmlImages("$bodyHtml\n$summaryHtml", ::addCandidate)
      val ranked = candidates.entries.sortedByDescending { it.value }.take(4).map { it.key }
      val primaryImage = ranked.firstOrNull()
      val alternatives = if (ranked.size > 1) ranked.drop(1) else null

      fun optDateField(key: String): Any? {
        if (!entry.has(key) || entry.isNull(key)) return null
        val v = entry.opt(key)
        if (v == null || v === JSONObject.NULL) return null
        if (v is String && v.isBlank()) return null
        return v
      }
      val rawGmt = (optDateField("date_gmt") as? String ?: optDateField("modified_gmt") as? String ?: "").trim()
      val gmtDate = if (rawGmt.isNotEmpty()) {
        if (Regex("[zZ]|[+-]\\d{2}:?\\d{2}$").containsMatchIn(rawGmt)) rawGmt else "${rawGmt}Z"
      } else ""
      val jsonDateCandidates: List<Any?> = listOf(
        optDateField("date_published"),
        optDateField("published_at"),
        optDateField("published"),
        optDateField("pubDate"),
        if (gmtDate.isNotEmpty()) gmtDate else null,
        optDateField("date"),
        optDateField("date_modified"),
        optDateField("updated_at"),
        optDateField("updated"),
        optDateField("modified"),
        optDateField("created_at"),
      )
      val dateMs = jsonDateCandidates.asSequence().mapNotNull { v ->
        when (v) {
          is Number -> parseFeedDateEpoch(v.toLong())
          is String -> parseFeedDate(v)
          else -> null
        }
      }.firstOrNull()

      val creditRaw = entry.optString("credit", "").ifEmpty {
        entry.optJSONObject("author")?.optString("name", "") ?: ""
      }.ifEmpty {
        entry.optJSONArray("authors")?.optJSONObject(0)?.optString("name", "") ?: ""
      }
      val credit = plain(decodeField(creditRaw)).ifEmpty { null }

      stories.add(
        buildStoryMap(
          url = url,
          title = title,
          summary = summary.ifEmpty { body.split(Regex("\\n+")).firstOrNull() ?: "" },
          body = body,
          dateMs = dateMs,
          image = primaryImage,
          imageAlternatives = alternatives,
          credit = credit,
          source = source,
        ),
      )
    }

    return stories
  }

  private fun parseLooseXmlFeed(
    xml: String,
    source: SourceMeta,
    maxEntries: Int,
    cancelled: AtomicBoolean,
  ): List<Map<String, Any?>> {
    if (!FEED_ROOT_RE.containsMatchIn(xml)) return emptyList()
    val stories = ArrayList<Map<String, Any?>>()
    var count = 0
    for (match in LOOSE_BLOCK_RE.findAll(xml)) {
      if (count >= maxEntries) break
      checkCancelled(cancelled)
      count++
      val block = match.groupValues[2]
      val title = plain(decodeField(extractLooseTag(block, listOf("title", "atom:title", "dc:title", "media:title"))))
      if (title.isEmpty()) continue

      var fallbackHref = ""
      for (lm in LOOSE_LINK_TAG_RE.findAll(block)) {
        val attrStr = lm.groupValues[1]
        val rel = LOOSE_LINK_REL_RE.find(attrStr)?.groupValues?.getOrNull(1)?.lowercase(Locale.US) ?: ""
        if (rel.isNotEmpty() && rel != "alternate" && NON_ARTICLE_REL_RE.containsMatchIn(rel)) {
          continue
        }
        val linkHref = LOOSE_LINK_HREF_RE.find(attrStr)?.groupValues?.getOrNull(1)
        if (!linkHref.isNullOrEmpty()) {
          fallbackHref = linkHref
          break
        }
      }
      val href = LOOSE_HREF_ALT_1.find(block)?.groupValues?.getOrNull(1)
        ?: LOOSE_HREF_ALT_2.find(block)?.groupValues?.getOrNull(1)
        ?: fallbackHref
      val linkTag = decodeField(extractLooseTag(block, listOf("link", "feedburner:origLink", "origLink")))
      val ytMatch = LOOSE_YT_RE.find(block)?.groupValues?.getOrNull(1) ?: ""
      val rawUrl = href.ifEmpty { linkTag }.ifEmpty { if (ytMatch.isNotEmpty()) "https://www.youtube.com/watch?v=$ytMatch" else "" }
      val guidMatch = LOOSE_GUID_RE.find(block)
      val looseGuid = if (guidMatch != null && !GUID_PERMALINK_FALSE_RE.containsMatchIn(guidMatch.groupValues[1])) {
        decodeField(guidMatch.groupValues[2]).trim()
      } else ""
      val fallbackId = looseGuid.ifEmpty { decodeField(extractLooseTag(block, listOf("id"))).trim() }
      val url = httpUrl(decodeHtmlEntities(rawUrl), source.site, clean = true)
        ?: (if (fallbackId.startsWith("http://", ignoreCase = true) || fallbackId.startsWith("https://", ignoreCase = true)) {
          httpUrl(decodeHtmlEntities(fallbackId), null, clean = true)
        } else null)
        ?: continue

      val summaryHtml = decodeField(
        extractLooseTag(block, listOf("description", "summary", "atom:summary", "media:description", "dc:description", "itunes:summary")),
      )
      val bodyHtml = decodeField(extractLooseTag(block, listOf("content:encoded", "content", "atom:content")))
      val body = plain(bodyHtml)
      val summary = plain(summaryHtml)
      val categoryTerms = extractLooseCategoryTerms(block)
      val categories = (extractLooseTags(block, listOf("category", "atom:category", "dc:subject")) + categoryTerms)
        .joinToString(" ") { plain(decodeField(it)) }

      if (source.relevance && !YOUTUBE_RELEVANCE_RE.containsMatchIn("$title $summary $body $categories")) continue

      val candidates = LinkedHashMap<String, Double>()
      fun addCandidate(rawImg: String, priority: Int, width: Int = 0, height: Int = 0) {
        if ((width in 1..2) || (height in 1..2)) return
        val uri = httpUrl(decodeHtmlEntities(rawImg), url, clean = false) ?: return
        if (!isUsableImageUrl(uri)) return
        val resolution = if (width > 0 && height > 0) sqrt(width.toDouble() * height.toDouble()) else (if (width > 0) width else height) * 0.8
        val score = (if (resolution > 0.0) resolution else priority.toDouble()) + priority / 1000.0
        val prev = candidates[uri]
        if (prev == null || score > prev) candidates[uri] = score
      }
      for (m in LOOSE_MEDIA_URL_RE.findAll(block)) {
        addCandidate(m.groupValues[1], 560)
      }
      addHtmlImages("$bodyHtml\n$summaryHtml", ::addCandidate)
      val ranked = candidates.entries.sortedByDescending { it.value }.take(4).map { it.key }
      val dateMs = listOf("pubDate", "published", "atom:published", "dc:date", "updated", "atom:updated", "dcterms:created", "date")
        .asSequence()
        .map { decodeField(extractLooseTag(block, listOf(it))) }
        .filter { it.isNotEmpty() }
        .mapNotNull { parseFeedDate(it) }
        .firstOrNull()

      stories.add(
        buildStoryMap(
          url = url,
          title = title,
          summary = summary.ifEmpty { body.split(Regex("\\n+")).firstOrNull() ?: "" },
          body = body,
          dateMs = dateMs,
          image = ranked.firstOrNull(),
          imageAlternatives = if (ranked.size > 1) ranked.drop(1) else null,
          credit = null,
          source = source,
        ),
      )
    }
    return stories
  }

  private fun extractLooseTag(block: String, tags: List<String>): String {
    for (tag in tags) {
      val escaped = Regex.escape(tag)
      val re = Regex("<$escaped\\b(?:[^>\"'/]|\"[^\"]*\"|'[^']*'|/(?!>))*>([\\s\\S]*?)</$escaped\\s*>", RegexOption.IGNORE_CASE)
      val m = re.find(block)
      val v = m?.groupValues?.getOrNull(1)?.trim()
      if (!v.isNullOrEmpty()) return v
    }
    return ""
  }

  private fun extractLooseTags(block: String, tags: List<String>): List<String> {
    val out = ArrayList<String>()
    for (tag in tags) {
      val escaped = Regex.escape(tag)
      val re = Regex("<$escaped\\b(?:[^>\"'/]|\"[^\"]*\"|'[^']*'|/(?!>))*>([\\s\\S]*?)</$escaped\\s*>", RegexOption.IGNORE_CASE)
      for (m in re.findAll(block)) {
        val v = m.groupValues.getOrNull(1)?.trim()
        if (!v.isNullOrEmpty()) out.add(v)
      }
    }
    return out
  }

  private fun extractLooseCategoryTerms(block: String): List<String> {
    val out = ArrayList<String>()
    val re = Regex("<(?:atom:)?category\\b[^>]*\\b(?:term|label)\\s*=\\s*[\"']([^\"']+)[\"'][^>]*/?>", RegexOption.IGNORE_CASE)
    for (m in re.findAll(block)) {
      val v = m.groupValues.getOrNull(1)?.trim()
      if (!v.isNullOrEmpty()) out.add(v)
    }
    return out
  }

  private fun capText(text: String, maxChars: Int): String =
    if (text.length <= maxChars) text else text.substring(0, maxChars)

  private fun capTitle(text: String, maxChars: Int): String =
    if (text.length <= maxChars) text else text.substring(0, maxChars) + "\u2026"

  private fun buildStoryMap(
    url: String,
    title: String,
    summary: String,
    body: String,
    dateMs: Long?,
    image: String?,
    imageAlternatives: List<String>?,
    credit: String?,
    source: SourceMeta,
  ): Map<String, Any?> {
    val map = LinkedHashMap<String, Any?>(12)
    map["id"] = url
    map["title"] = capTitle(title, MAX_STORY_TITLE_CHARS)
    map["summary"] = capText(summary, MAX_STORY_SUMMARY_CHARS)
    map["body"] = capText(body, MAX_STORY_BODY_CHARS)
    map["date"] = dateMs?.toDouble()
    if (!image.isNullOrEmpty()) map["image"] = image
    if (!imageAlternatives.isNullOrEmpty()) map["imageAlternatives"] = imageAlternatives
    if (!credit.isNullOrEmpty()) map["credit"] = credit
    map["source"] = source.name
    map["official"] = source.official
    map["url"] = url
    map["publisher"] = source.site
    return map
  }

  private fun resolveEntryUrl(
    links: List<LinkItem>,
    origLink: String,
    directUrl: String,
    ytVideoId: String,
    guidRaw: String,
    idRaw: String,
    rdfAbout: String,
    baseSite: String,
  ): String? {
    val preferred = links.firstOrNull { it.rel.isEmpty() || it.rel == "alternate" }
    val fallback = links.firstOrNull {
      it.rel.isEmpty() || !NON_ARTICLE_REL_RE.containsMatchIn(it.rel)
    }
    val ytWatch = if (ytVideoId.isNotEmpty() && YT_VIDEO_ID_RE.matches(ytVideoId.trim())) {
      "https://www.youtube.com/watch?v=${ytVideoId.trim()}"
    } else ""

    val candidates = listOfNotNull(
      preferred?.text?.ifEmpty { null },
      preferred?.href?.ifEmpty { null },
      fallback?.text?.ifEmpty { null },
      fallback?.href?.ifEmpty { null },
      origLink.ifEmpty { null },
      directUrl.ifEmpty { null },
      ytWatch.ifEmpty { null },
      rdfAbout.ifEmpty { null },
    )
    for (raw in candidates) {
      val cleaned = httpUrl(decodeHtmlEntities(raw), baseSite, clean = true)
      if (cleaned != null) return cleaned
    }
    // Only accept guid/id as a fallback article URL if it is already an absolute HTTP(S) URL.
    for (raw in listOfNotNull(guidRaw.ifEmpty { null }, idRaw.ifEmpty { null })) {
      val decoded = decodeHtmlEntities(raw).trim()
      if (!decoded.startsWith("http://", ignoreCase = true) && !decoded.startsWith("https://", ignoreCase = true)) {
        continue
      }
      val cleaned = httpUrl(decoded, null, clean = true)
      if (cleaned != null) return cleaned
    }
    return null
  }

  private fun collectStoryImages(
    baseUrl: String,
    mediaContents: List<MediaItem>,
    enclosures: List<MediaItem>,
    links: List<LinkItem>,
    mediaThumbnails: List<MediaItem>,
    extraImages: List<MediaItem>,
    itunesImages: List<String>,
    html: String,
  ): List<String> {
    val candidates = LinkedHashMap<String, Double>()
    fun add(raw: String, priority: Int, width: Int = 0, height: Int = 0) {
      if ((width in 1..2) || (height in 1..2)) return
      val uri = httpUrl(decodeHtmlEntities(raw), baseUrl, clean = false) ?: return
      if (!isUsableImageUrl(uri)) return
      val resolution = if (width > 0 && height > 0) sqrt(width.toDouble() * height.toDouble()) else (if (width > 0) width else height) * 0.8
      val score = (if (resolution > 0.0) resolution else priority.toDouble()) + priority / 1000.0
      val prev = candidates[uri]
      if (prev == null || score > prev) candidates[uri] = score
    }
    fun addMedia(item: MediaItem, priority: Int) {
      if ((item.type.isNotEmpty() && !item.type.startsWith("image/")) ||
        (item.medium.isNotEmpty() && item.medium != "image")
      ) return
      if (item.type.isEmpty() && NON_IMAGE_EXT_RE.containsMatchIn(item.url)) return
      add(item.url, priority, item.width, item.height)
    }

    for (m in mediaContents) addMedia(m, 680)
    for (e in enclosures) addMedia(e, 650)
    for (l in links) {
      if (l.rel == "enclosure" && l.href.isNotEmpty()) {
        addMedia(MediaItem(l.href, l.type, "", l.width, l.height), 650)
      }
    }
    for (t in mediaThumbnails) addMedia(t, 180)
    for (img in extraImages) add(img.url, 520, img.width, img.height)
    for (it in itunesImages) add(it, 420)
    addHtmlImages(html, ::add)

    return candidates.entries.sortedByDescending { it.value }.take(4).map { it.key }
  }

  private fun addHtmlImages(
    html: String,
    add: (raw: String, priority: Int, width: Int, height: Int) -> Unit,
  ) {
    if (html.isEmpty() || (!html.contains("<img", ignoreCase = true) && !html.contains("<source", ignoreCase = true))) {
      return
    }
    val markup = SCRIPT_STYLE_RE.replace(COMMENT_RE.replace(html, ""), "")
    for (tag in IMG_TAG_RE.findAll(markup)) {
      val tagName = tag.groupValues[1].lowercase(Locale.US)
      val attrText = tag.groupValues[2]
      val attrs = HashMap<String, String>()
      for (m in ATTR_RE.findAll(attrText)) {
        val k = m.groupValues[1].lowercase(Locale.US)
        val v = m.groupValues[2].ifEmpty { m.groupValues[3].ifEmpty { m.groupValues[4] } }
        attrs[k] = v
      }
      val width = parseDim(attrs["width"] ?: "")
      val height = parseDim(attrs["height"] ?: "")
      if ((width in 1..2) || (height in 1..2)) continue

      for (key in listOf("data-srcset", "srcset")) {
        val srcset = attrs[key] ?: continue
        for (c in SRCSET_RE.findAll(srcset)) {
          val raw = c.groupValues[1].trimEnd(',')
          val value = c.groupValues[2].toDoubleOrNull() ?: 0.0
          val unit = c.groupValues[3]
          val scaledW = when {
            unit == "w" -> parseDim(value.toInt().toString())
            unit == "x" && width > 0 -> parseDim((width * value).toInt().toString())
            else -> width
          }
          val scaledH = if (width > 0 && height > 0 && scaledW > 0) (height * scaledW) / width else 0
          val boost = if (unit == "x" && width == 0) (min(5.0, value) * 20).toInt() else 0
          add(raw, 520 + boost, scaledW, scaledH)
        }
      }
      if (tagName == "img") {
        attrs["data-src"]?.let { if (it.isNotEmpty()) add(it, 510, width, height) }
        attrs["data-lazy-src"]?.let { if (it.isNotEmpty()) add(it, 505, width, height) }
        attrs["src"]?.let { if (it.isNotEmpty()) add(it, 460, width, height) }
      }
    }
  }

  private fun isPrivateOrLocalHostname(hostname: String): Boolean {
    val host = hostname.removePrefix("[").removeSuffix("]").trimEnd('.').lowercase(Locale.US)
    if (host.isEmpty()) return true
    if (
      host == "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      return true
    }
    val ipv4 = Regex("^(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})\\.(\\d{1,3})$").matchEntire(host)
    if (ipv4 != null) {
      val a = ipv4.groupValues[1].toIntOrNull() ?: return true
      val b = ipv4.groupValues[2].toIntOrNull() ?: return true
      if (a == 0 || a == 10 || a == 127) return true
      if (a == 169 && b == 254) return true
      if (a == 172 && b in 16..31) return true
      if (a == 192 && b == 168) return true
      if (a == 100 && b in 64..127) return true
      return false
    }
    if (host.contains(':')) {
      if (
        host == "::" ||
        host == "::1" ||
        Regex("^fe[89a-f][0-9a-f]:").containsMatchIn(host) ||
        Regex("^ff[0-9a-f]{2}:").containsMatchIn(host) ||
        host.startsWith("fc") ||
        host.startsWith("fd")
      ) {
        return true
      }
      if (host.startsWith("::ffff:")) {
        val mapped = host.substring(7)
        if (Regex("^\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}$").matches(mapped)) {
          return isPrivateOrLocalHostname(mapped)
        }
        val hexPair = Regex("^([0-9a-f]{1,4}):([0-9a-f]{1,4})$").matchEntire(mapped)
        if (hexPair != null) {
          val hi = hexPair.groupValues[1].toIntOrNull(16) ?: return true
          val lo = hexPair.groupValues[2].toIntOrNull(16) ?: return true
          val dotted = "${(hi ushr 8) and 0xff}.${hi and 0xff}.${(lo ushr 8) and 0xff}.${lo and 0xff}"
          return isPrivateOrLocalHostname(dotted)
        }
        return true
      }
    }
    return false
  }

  private fun isPublicHttpUrl(uri: String): Boolean {
    return try {
      val parsed = URI(uri)
      val scheme = parsed.scheme?.lowercase(Locale.US) ?: return false
      if (scheme != "http" && scheme != "https") return false
      val host = parsed.host ?: return false
      !isPrivateOrLocalHostname(host)
    } catch (_: Exception) {
      false
    }
  }

  private fun isUsableImageUrl(uri: String): Boolean =
    isPublicHttpUrl(uri) && !JUNK_IMAGE_RE.containsMatchIn(uri)

  private fun httpUrl(value: String, base: String?, clean: Boolean): String? {
    val trimmed = value.trim()
    if (trimmed.isEmpty()) return null
    return try {
      val resolved = if (!base.isNullOrBlank()) {
        URI(base).resolve(trimmed)
      } else {
        URI(trimmed)
      }
      val scheme = resolved.scheme?.lowercase(Locale.US) ?: return null
      if (scheme != "http" && scheme != "https") return null
      val host = resolved.host
      if (host.isNullOrBlank()) return null
      if (!resolved.userInfo.isNullOrEmpty()) return null

      if (!clean) {
        return resolved.toASCIIString()
      }

      val newQuery = if (resolved.rawQuery.isNullOrEmpty()) {
        null
      } else {
        val kept = resolved.rawQuery.split('&').filter { pair ->
          val rawKey = pair.substringBefore('=')
          val key = try {
            URLDecoder.decode(rawKey, "UTF-8")
          } catch (_: Exception) {
            rawKey.replace('+', ' ')
          }
          !TRACKING_PARAM_RE.matches(key)
        }
        if (kept.isEmpty()) null else kept.joinToString("&")
      }
      // Reconstruct from raw components directly so existing percent-escapes (e.g. %2B, %20)
      // in signed URLs are never double-encoded by the multi-arg URI constructor.
      val rawAuth = resolved.rawAuthority ?: return null
      val rawPath = resolved.rawPath ?: ""
      val rebuiltStr = buildString {
        append(scheme)
        append("://")
        append(rawAuth)
        append(rawPath)
        if (!newQuery.isNullOrEmpty()) {
          append('?')
          append(newQuery)
        }
      }
      URI(rebuiltStr).toASCIIString()
    } catch (_: Exception) {
      null
    }
  }

  private fun parseFeedDateEpoch(raw: Long): Long? {
    if (raw <= 0L) return null
    return if (raw < 10_000_000_000L) raw * 1000L else raw
  }

  fun parseFeedDate(raw: String): Long? {
    val cleaned = raw.trim().replace(Regex("\\s+"), " ")
    if (cleaned.isEmpty()) return null

    if (EPOCH_RE.matches(cleaned)) {
      val num = cleaned.toLongOrNull() ?: return null
      return if (cleaned.length <= 10) num * 1000L else num
    }

    DATE_ONLY_RE.matchEntire(cleaned)?.let { m ->
      val iso = "${m.groupValues[1]}-${m.groupValues[2]}-${m.groupValues[3]}T00:00:00Z"
      parseWithPatterns(iso)?.let { return it }
    }

    ISO_SPACE_RE.matchEntire(cleaned)?.let { m ->
      val y = m.groupValues[1]
      val mo = m.groupValues[2]
      val d = m.groupValues[3]
      val timePart = m.groupValues[4]
      val rawTz = m.groupValues[5].uppercase(Locale.US).ifEmpty { "Z" }
      val normTz = TZ_OFFSETS[rawTz] ?: rawTz
      val normalized = "${y}-${mo}-${d}T${timePart}${normTz}"
      parseWithPatterns(normalized)?.let { return it }
    }

    val tzNormalized = TZ_END_RE.replace(cleaned) { m ->
      TZ_OFFSETS[m.groupValues[1]] ?: m.value
    }
    return parseWithPatterns(tzNormalized) ?: parseWithPatterns(cleaned)
  }

  private fun parseWithPatterns(input: String): Long? {
    val normalized = input
      .replace(Regex("(\\.\\d{3})\\d+"), "$1")
      .replace(Regex("([+-]\\d{2}):(\\d{2})$"), "$1$2")
      .replace(Regex("Z$"), "+0000")

    val patterns = arrayOf(
      "yyyy-MM-dd'T'HH:mm:ss.SSSZ",
      "yyyy-MM-dd'T'HH:mm:ssZ",
      "yyyy-MM-dd'T'HH:mmZ",
      "EEE, dd MMM yyyy HH:mm:ss Z",
      "EEE, d MMM yyyy HH:mm:ss Z",
      "dd MMM yyyy HH:mm:ss Z",
      "EEE, dd MMM yyyy HH:mm Z",
      "yyyy-MM-dd HH:mm:ss Z",
      "yyyy-MM-dd HH:mm:ss",
      "yyyy-MM-dd",
    )
    for (p in patterns) {
      try {
        val sdf = SimpleDateFormat(p, Locale.US)
        sdf.timeZone = TimeZone.getTimeZone("UTC")
        sdf.isLenient = false
        val pos = java.text.ParsePosition(0)
        val parsed = sdf.parse(normalized, pos)
        if (parsed != null && pos.index == normalized.length) return parsed.time
      } catch (_: Exception) {
        // try next pattern
      }
    }
    return null
  }

  private fun decodeField(raw: String): String {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return ""
    val unwrapped = if (trimmed.contains("<![CDATA[")) {
      CDATA_RE.replace(trimmed, "$1").trim()
    } else trimmed
    return if (unwrapped.startsWith("<")) unwrapped else decodeHtmlEntities(unwrapped)
  }

  private fun plain(html: String): String {
    if (html.isEmpty()) return ""
    var s = SCRIPT_STYLE_RE.replace(html, "")
    s = COMMENT_RE.replace(s, "")
    s = BLOCK_BREAK_RE.replace(s, "\n\n")
    s = ANY_TAG_RE.replace(s, "")
    s = decodeHtmlEntities(s)
    s = s.replace("\r", "")
    s = HORIZONTAL_WS_RE.replace(s, " ")
    s = LINE_TRIM_RE.replace(s, "\n")
    s = MULTI_NL_RE.replace(s, "\n\n")
    return s.trim()
  }

  private fun decodeHtmlEntities(input: String): String {
    if (!input.contains('&')) return input
    var s = NUMERIC_ENTITY_RE.replace(input) { m ->
      val code = m.groupValues[1]
      val cp = if (code.startsWith("x", ignoreCase = true)) {
        code.substring(1).toIntOrNull(16)
      } else {
        code.toIntOrNull(10)
      }
      if (cp != null && cp in 1..0x10FFFF && Character.isValidCodePoint(cp)) {
        String(Character.toChars(cp))
      } else m.value
    }
    if (s.contains('&')) {
      s = Regex("&([a-zA-Z]+);").replace(s) { m ->
        NAMED_ENTITIES[m.groupValues[1].lowercase(Locale.US)] ?: m.value
      }
    }
    return s
  }

  private fun jsonText(obj: JSONObject, key: String): String {
    val v = obj.opt(key) ?: return ""
    return when (v) {
      is String -> v
      is JSONObject -> v.optString("rendered", v.optString("#text", ""))
      else -> ""
    }
  }

  private fun appendJsonTagField(raw: Any?, sb: StringBuilder) {
    when (raw) {
      is JSONArray -> {
        for (i in 0 until raw.length()) {
          appendJsonTagField(raw.opt(i), sb)
        }
      }
      is String -> if (raw.isNotBlank()) sb.append(' ').append(raw)
      is JSONObject -> {
        val term = raw.optString("name", "")
          .ifEmpty { raw.optString("term", "") }
          .ifEmpty { raw.optString("label", "") }
        if (term.isNotBlank()) sb.append(' ').append(term)
      }
    }
  }

  private fun parseDim(raw: String): Int {
    val n = raw.trim().toDoubleOrNull() ?: return 0
    return if (n > 0.0) min(16000, n.toInt()) else 0
  }

  private fun attr(parser: XmlPullParser, name: String): String {
    val direct = parser.getAttributeValue(null, name)
    if (direct != null) return direct
    for (i in 0 until parser.attributeCount) {
      if (parser.getAttributeName(i)?.equals(name, ignoreCase = true) == true) {
        return parser.getAttributeValue(i) ?: ""
      }
    }
    return ""
  }

  private fun readNestedImageUrl(
    parser: XmlPullParser,
    cancelled: AtomicBoolean = AtomicBoolean(false),
  ): String {
    val href = attr(parser, "href").ifEmpty { attr(parser, "url") }
    val startDepth = parser.depth
    var foundUrl = href
    val textBuf = StringBuilder()
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) break
      if (eventType == XmlPullParser.START_TAG && (parser.name?.lowercase(Locale.US) == "url")) {
        val urlText = readElementTextSafe(parser, cancelled)
        if (urlText.isNotEmpty()) foundUrl = urlText
      } else if (eventType == XmlPullParser.TEXT || eventType == XmlPullParser.CDSECT) {
        textBuf.append(parser.text ?: "")
      }
      eventType = parser.next()
    }
    return if (foundUrl.isNotEmpty()) foundUrl.trim() else textBuf.toString().trim()
  }

  private fun readElementTextSafe(
    parser: XmlPullParser,
    cancelled: AtomicBoolean = AtomicBoolean(false),
  ): String {
    val startDepth = parser.depth
    val sb = StringBuilder()
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) break
      when (eventType) {
        XmlPullParser.TEXT, XmlPullParser.CDSECT -> sb.append(parser.text ?: "")
        XmlPullParser.START_TAG -> {
          val tag = parser.name ?: ""
          sb.append('<').append(tag)
          for (i in 0 until parser.attributeCount) {
            val attrName = parser.getAttributeName(i)
            val attrVal = parser.getAttributeValue(i)
            if (attrName != null && attrVal != null) {
              sb.append(' ').append(attrName).append("=\"").append(escapeAttr(attrVal)).append('"')
            }
          }
          sb.append('>')
        }
        XmlPullParser.END_TAG -> {
          val tag = parser.name ?: ""
          sb.append("</").append(tag).append('>')
        }
      }
      eventType = parser.next()
    }
    return sb.toString().trim()
  }

  private fun escapeAttr(value: String): String =
    value
      .replace("&", "&amp;")
      .replace("\"", "&quot;")
      .replace("<", "&lt;")
      .replace(">", "&gt;")

  private fun skipCurrentElement(
    parser: XmlPullParser,
    cancelled: AtomicBoolean = AtomicBoolean(false),
  ) {
    val startDepth = parser.depth
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      checkCancelled(cancelled)
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) break
      eventType = parser.next()
    }
  }
}
