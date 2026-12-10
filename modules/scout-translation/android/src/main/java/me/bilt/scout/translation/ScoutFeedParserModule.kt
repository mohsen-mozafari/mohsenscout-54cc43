package me.bilt.scout.translation

import android.os.Process
import android.util.Xml
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import org.json.JSONArray
import org.json.JSONObject
import org.xmlpull.v1.XmlPullParser
import java.io.StringReader
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.ThreadFactory
import java.util.concurrent.atomic.AtomicInteger

/**
 * Native Android off-thread RSS / Atom / RDF XML parser backed by Android's
 * streaming XmlPullParser on a bounded background thread pool.
 *
 * Eliminates JS-thread blocking during multi-feed refreshes while preserving
 * full support for RSS 2.0, Atom 1.0, RDF, Media RSS, YouTube Atom feeds,
 * enclosures, and content:encoded.
 */
class ScoutFeedParserModule : Module() {
  private val threadIndex = AtomicInteger(1)
  private val executor: ExecutorService = Executors.newFixedThreadPool(
    3,
    ThreadFactory { runnable ->
      Thread(
        {
          Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
          runnable.run()
        },
        "ScoutXmlParser-${threadIndex.getAndIncrement()}"
      ).apply {
        isDaemon = true
      }
    }
  )

  override fun definition() = ModuleDefinition {
    Name("ScoutFeedParser")

    AsyncFunction("parseFeedXml") { rawXml: String, maxEntries: Int, promise: Promise ->
      val limit = maxEntries.coerceIn(1, 200)
      executor.execute {
        try {
          val json = parseXmlToEntriesJson(rawXml, limit)
          promise.resolve(json)
        } catch (err: Exception) {
          promise.reject("XML_PARSE_ERROR", err.message ?: "Failed to parse XML feed", err)
        }
      }
    }

    OnDestroy {
      executor.shutdownNow()
    }
  }

  private fun parseXmlToEntriesJson(rawXml: String, maxEntries: Int): String {
    val cleaned = sanitizeForPullParser(rawXml)
    val parser = Xml.newPullParser()
    parser.setFeature(XmlPullParser.FEATURE_PROCESS_NAMESPACES, true)
    parser.setInput(StringReader(cleaned))

    val entries = JSONArray()
    var foundFeedRoot = false
    var eventType = parser.eventType

    while (eventType != XmlPullParser.END_DOCUMENT && entries.length() < maxEntries) {
      if (eventType == XmlPullParser.START_TAG) {
        val local = parser.name?.lowercase() ?: ""
        if (local == "rss" || local == "feed" || local == "rdf" || local == "channel") {
          foundFeedRoot = true
        } else if (local == "item" || local == "entry") {
          foundFeedRoot = true
          val entryObj = parseEntry(parser, local)
          entries.put(entryObj)
        }
      }
      eventType = parser.next()
    }

    if (!foundFeedRoot) {
      throw IllegalArgumentException("Not an RSS or Atom feed")
    }

    val result = JSONObject()
    result.put("foundRoot", true)
    result.put("entries", entries)
    return result.toString()
  }

  private fun parseEntry(parser: XmlPullParser, entryTag: String): JSONObject {
    val obj = JSONObject()
    val links = JSONArray()
    val categories = JSONArray()
    val enclosures = JSONArray()
    val mediaContents = JSONArray()
    val mediaThumbnails = JSONArray()
    val mediaCredits = JSONArray()

    val startDepth = parser.depth
    var eventType = parser.next()

    while (eventType != XmlPullParser.END_DOCUMENT) {
      if (eventType == XmlPullParser.END_TAG &&
        parser.depth == startDepth &&
        (parser.name?.lowercase() ?: "") == entryTag
      ) {
        break
      }

      if (eventType == XmlPullParser.START_TAG) {
        val prefix = parser.prefix?.lowercase() ?: ""
        val local = parser.name?.lowercase() ?: ""
        val qName = if (prefix.isNotEmpty()) "$prefix:$local" else local

        when {
          qName == "media:group" -> {
            parseMediaGroup(parser, obj, mediaContents, mediaThumbnails, mediaCredits)
          }
          local == "link" -> {
            val linkObj = readAttrs(parser)
            val text = readElementTextSafe(parser)
            if (text.isNotEmpty()) linkObj.put("#text", text)
            links.put(linkObj)
          }
          local == "enclosure" -> {
            val enc = readAttrs(parser)
            skipCurrentElement(parser)
            enclosures.put(enc)
          }
          qName == "media:content" -> {
            val mc = readAttrs(parser)
            skipCurrentElement(parser)
            mediaContents.put(mc)
          }
          qName == "media:thumbnail" -> {
            val mt = readAttrs(parser)
            skipCurrentElement(parser)
            mediaThumbnails.put(mt)
          }
          qName == "media:credit" -> {
            val credit = readElementTextSafe(parser)
            if (credit.isNotEmpty()) mediaCredits.put(credit)
          }
          local == "category" || qName == "dc:subject" -> {
            val catObj = readAttrs(parser)
            val text = readElementTextSafe(parser)
            if (text.isNotEmpty()) catObj.put("#text", text)
            categories.put(catObj)
          }
          qName == "itunes:image" -> {
            val img = readAttrs(parser)
            skipCurrentElement(parser)
            if (!obj.has("itunes:image")) obj.put("itunes:image", img)
          }
          local == "image" -> {
            val imgUrl = readNestedImageUrl(parser)
            if (imgUrl.isNotEmpty() && !obj.has("image")) {
              obj.put("image", imgUrl)
            }
          }
          local == "title" ||
            local == "description" ||
            local == "summary" ||
            local == "subtitle" ||
            local == "content" ||
            qName == "content:encoded" ||
            qName == "media:description" ||
            qName == "media:title" ||
            local == "guid" ||
            local == "id" ||
            local == "pubdate" ||
            local == "published" ||
            local == "updated" ||
            qName == "dc:date" ||
            qName == "dcterms:created" ||
            qName == "dcterms:modified" ||
            local == "date" ||
            qName == "yt:videoid" ||
            qName == "feedburner:origlink" -> {
            val key = canonicalKey(qName, local)
            val text = readElementTextSafe(parser)
            if (text.isNotEmpty() && !obj.has(key)) {
              obj.put(key, text)
            }
          }
          else -> {
            skipCurrentElement(parser)
          }
        }
      }

      eventType = parser.next()
    }

    if (links.length() > 0) obj.put("link", links)
    if (categories.length() > 0) obj.put("category", categories)
    if (enclosures.length() > 0) obj.put("enclosure", enclosures)
    if (mediaContents.length() > 0) obj.put("media:content", mediaContents)
    if (mediaThumbnails.length() > 0) obj.put("media:thumbnail", mediaThumbnails)
    if (mediaCredits.length() > 0) obj.put("media:credit", mediaCredits)

    return obj
  }

  private fun parseMediaGroup(
    parser: XmlPullParser,
    obj: JSONObject,
    mediaContents: JSONArray,
    mediaThumbnails: JSONArray,
    mediaCredits: JSONArray
  ) {
    val startDepth = parser.depth
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) {
        break
      }
      if (eventType == XmlPullParser.START_TAG) {
        val prefix = parser.prefix?.lowercase() ?: ""
        val local = parser.name?.lowercase() ?: ""
        val qName = if (prefix.isNotEmpty()) "$prefix:$local" else local
        when (qName) {
          "media:content" -> {
            mediaContents.put(readAttrs(parser))
            skipCurrentElement(parser)
          }
          "media:thumbnail" -> {
            mediaThumbnails.put(readAttrs(parser))
            skipCurrentElement(parser)
          }
          "media:credit" -> {
            val credit = readElementTextSafe(parser)
            if (credit.isNotEmpty()) mediaCredits.put(credit)
          }
          "media:description" -> {
            val desc = readElementTextSafe(parser)
            if (desc.isNotEmpty() && !obj.has("media:description")) {
              obj.put("media:description", desc)
            }
          }
          "media:title" -> {
            val title = readElementTextSafe(parser)
            if (title.isNotEmpty() && !obj.has("media:title")) {
              obj.put("media:title", title)
            }
          }
          else -> skipCurrentElement(parser)
        }
      }
      eventType = parser.next()
    }
  }

  private fun canonicalKey(qName: String, local: String): String = when {
    qName == "content:encoded" -> "content:encoded"
    qName == "media:description" -> "media:description"
    qName == "media:title" -> "media:title"
    qName == "dc:date" -> "dc:date"
    qName == "dcterms:created" -> "dcterms:created"
    qName == "dcterms:modified" -> "dcterms:modified"
    qName == "yt:videoid" -> "yt:videoId"
    qName == "feedburner:origlink" -> "feedburner:origLink"
    local == "pubdate" -> "pubDate"
    else -> local
  }

  private fun readAttrs(parser: XmlPullParser): JSONObject {
    val obj = JSONObject()
    val count = parser.attributeCount
    for (i in 0 until count) {
      val name = parser.getAttributeName(i) ?: continue
      val value = parser.getAttributeValue(i) ?: continue
      obj.put("@_$name", value)
    }
    return obj
  }

  private fun readNestedImageUrl(parser: XmlPullParser): String {
    val href = parser.getAttributeValue(null, "href")
      ?: parser.getAttributeValue(null, "url")
    val startDepth = parser.depth
    var foundUrl = href ?: ""
    val textBuf = StringBuilder()
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) {
        break
      }
      if (eventType == XmlPullParser.START_TAG && (parser.name?.lowercase() == "url")) {
        val urlText = readElementTextSafe(parser)
        if (urlText.isNotEmpty()) foundUrl = urlText
      } else if (eventType == XmlPullParser.TEXT || eventType == XmlPullParser.CDSECT) {
        textBuf.append(parser.text ?: "")
      }
      eventType = parser.next()
    }
    return if (foundUrl.isNotEmpty()) foundUrl.trim() else textBuf.toString().trim()
  }

  private fun readElementTextSafe(parser: XmlPullParser): String {
    val startDepth = parser.depth
    val sb = StringBuilder()
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) {
        break
      }
      when (eventType) {
        XmlPullParser.TEXT, XmlPullParser.CDSECT -> {
          sb.append(parser.text ?: "")
        }
        XmlPullParser.START_TAG -> {
          // Preserve inline XHTML tags inside <content type="xhtml"> so HTML image extraction works
          val tag = parser.name ?: ""
          sb.append('<').append(tag)
          for (i in 0 until parser.attributeCount) {
            val attrName = parser.getAttributeName(i)
            val attrVal = parser.getAttributeValue(i)
            if (attrName != null && attrVal != null) {
              sb.append(' ').append(attrName).append("=\"").append(attrVal).append('"')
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

  private fun skipCurrentElement(parser: XmlPullParser) {
    val startDepth = parser.depth
    var eventType = parser.next()
    while (eventType != XmlPullParser.END_DOCUMENT) {
      if (eventType == XmlPullParser.END_TAG && parser.depth == startDepth) {
        break
      }
      eventType = parser.next()
    }
  }

  private fun sanitizeForPullParser(raw: String): String {
    // Strip UTF-8 BOM and illegal XML 1.0 control characters; remove bare DOCTYPE without subset.
    var s = raw.trimStart('\uFEFF').trim()
    s = s.replace(Regex("[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\uFFFE\\uFFFF]"), "")
    s = s.replace(Regex("<!DOCTYPE\\s+[^\\[>]*>", RegexOption.IGNORE_CASE), "")
    return s
  }
}
