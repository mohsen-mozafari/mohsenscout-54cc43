package me.bilt.scout.python

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.ClipData
import android.content.ContentValues
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.provider.OpenableColumns
import androidx.core.content.FileProvider
import com.chaquo.python.Python
import com.chaquo.python.android.AndroidPlatform
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.charset.StandardCharsets
import java.util.Collections
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

class ScoutPythonModule : Module() {
  private data class ScanTask(
    val promise: Promise,
    val cancelled: AtomicBoolean = AtomicBoolean(false),
    @Volatile var started: Boolean = false,
    @Volatile var future: Future<*>? = null,
  )

  private val executor: ExecutorService = ThreadPoolExecutor(
    1,
    1,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(MAX_QUEUED_ANALYSES),
  )
  private val ioExecutor: ExecutorService = Executors.newFixedThreadPool(2)
  private val pendingPromises: MutableSet<Promise> = Collections.synchronizedSet(mutableSetOf())
  private val activeScans: ConcurrentHashMap<String, ScanTask> = ConcurrentHashMap()
  private val pendingPickPromise: AtomicReference<Promise?> = AtomicReference(null)

  private companion object {
    const val MAX_RETAINED_WORKBOOKS = 15
    const val MAX_WORKBOOK_AGE_MS = 30L * 24L * 60L * 60L * 1000L
    const val MAX_QUEUED_ANALYSES = 4
    const val PICK_TEXT_FILE_REQUEST_CODE = 48127
    const val MAX_IMPORT_TEXT_BYTES = 4_000_000
  }

  private fun pruneOldWorkbooks(outputDirectory: File, nowMs: Long = System.currentTimeMillis()): Int {
    if (!outputDirectory.isDirectory) return 0
    var removed = 0
    try {
      val tmpFiles = outputDirectory.listFiles { file ->
        file.isFile && file.name.endsWith(".tmp", ignoreCase = true)
      }
      if (tmpFiles != null) {
        for (tmp in tmpFiles) {
          if (tmp.delete()) removed += 1
        }
      }
      val workbooks = outputDirectory
        .listFiles { file -> file.isFile && file.name.endsWith(".xlsx", ignoreCase = true) }
        ?.sortedByDescending { it.lastModified() }
        ?: return removed
      val cutoff = nowMs - MAX_WORKBOOK_AGE_MS
      workbooks.forEachIndexed { index, file ->
        if (index >= MAX_RETAINED_WORKBOOKS || file.lastModified() < cutoff) {
          if (file.delete()) removed += 1
        }
      }
    } catch (_: Exception) {
      // Best-effort retention cleanup
    }
    return removed
  }

  private fun applicationContext() =
    appContext.reactContext?.applicationContext
      ?: throw IllegalStateException("MOHSEN SCOUT is not ready to start Python.")

  private fun python(): Python {
    val context = applicationContext()
    if (!Python.isStarted()) {
      Python.start(AndroidPlatform(context))
    }
    return Python.getInstance()
  }

  override fun definition() = ModuleDefinition {
    Name("ScoutPython")

    AsyncFunction("analyzeTopic") {
      topic: String,
      apiKey: String,
      maxResults: Int,
      since: String,
      length: String,
      sort: String,
      requestId: String,
      promise: Promise ->

      val task = ScanTask(promise = promise)
      if (requestId.isNotBlank()) {
        val previous = activeScans.put(requestId, task)
        if (previous != null) {
          previous.cancelled.set(true)
          if (!previous.started) {
            previous.future?.cancel(false)
            if (pendingPromises.remove(previous.promise)) {
              previous.promise.reject("PYTHON_SCOUT_CANCELLED", "Python Scout scan cancelled.", null)
            }
          }
        }
      }
      pendingPromises.add(promise)
      try {
        task.future = executor.submit {
          var outputDirectory: File? = null
          try {
            if (task.cancelled.get()) {
              if (pendingPromises.remove(promise)) {
                promise.reject("PYTHON_SCOUT_CANCELLED", "Python Scout scan cancelled.", null)
              }
              return@submit
            }
            task.started = true
            val context = applicationContext()
            val reportDir = File(context.filesDir, "scout-reports")
            if (!reportDir.exists() && !reportDir.mkdirs()) {
              throw IllegalStateException("Could not create the private research report folder.")
            }
            outputDirectory = reportDir
            val result = python()
              .getModule("scout")
              .callAttr(
                "run_for_android",
                topic,
                apiKey,
                maxResults,
                since,
                length,
                sort,
                reportDir.absolutePath,
                task.cancelled,
              )
              .toJava(String::class.java)
            if (pendingPromises.remove(promise)) {
              promise.resolve(result)
            }
          } catch (error: Exception) {
            if (pendingPromises.remove(promise)) {
              if (task.cancelled.get()) {
                promise.reject("PYTHON_SCOUT_CANCELLED", "Python Scout scan cancelled.", null)
              } else {
                promise.reject(
                  "PYTHON_SCOUT_FAILED",
                  error.localizedMessage ?: "The embedded Python research engine failed.",
                  error,
                )
              }
            }
          } finally {
            outputDirectory?.let { pruneOldWorkbooks(it) }
            if (requestId.isNotBlank()) {
              activeScans.remove(requestId, task)
            }
          }
        }
      } catch (error: RejectedExecutionException) {
        if (requestId.isNotBlank()) {
          activeScans.remove(requestId, task)
        }
        if (pendingPromises.remove(promise)) {
          if (executor.isShutdown) {
            promise.reject("PYTHON_SCOUT_CLOSED", "The Python research engine is shutting down.", error)
          } else {
            promise.reject(
              "PYTHON_SCOUT_BUSY",
              "Python Scout is busy with another scan. Please wait a moment and try again.",
              error,
            )
          }
        }
      }
    }

    AsyncFunction("cancelScan") { requestId: String, promise: Promise ->
      val task = activeScans.remove(requestId)
      if (task == null) {
        promise.resolve(false)
        return@AsyncFunction
      }
      task.cancelled.set(true)
      // If the task has not started yet (queued), cancel the Future without interrupting
      // the active worker and reject immediately. When already executing in Python, let
      // run_for_android observe task.cancelled and return cancelled_response() so partial
      // API quota spent before cancellation is still reported back to JS.
      if (!task.started) {
        task.future?.cancel(false)
        if (pendingPromises.remove(task.promise)) {
          task.promise.reject("PYTHON_SCOUT_CANCELLED", "Python Scout scan cancelled.", null)
        }
      }
      promise.resolve(true)
    }

    AsyncFunction("openWorkbook") { fileName: String, promise: Promise ->
      try {
        val context = applicationContext()
        val reportDirectory = File(context.filesDir, "scout-reports").canonicalFile
        val reportFile = File(reportDirectory, fileName).canonicalFile
        if (reportFile.parentFile != reportDirectory || !reportFile.isFile) {
          throw IllegalArgumentException("The requested Excel workbook does not exist.")
        }
        val uri = FileProvider.getUriForFile(
          context,
          context.packageName + ".scout-python.files",
          reportFile,
        )
        val viewIntent = Intent(Intent.ACTION_VIEW).apply {
          setDataAndType(uri, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
          clipData = ClipData.newUri(context.contentResolver, reportFile.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(viewIntent)
        promise.resolve(true)
      } catch (error: ActivityNotFoundException) {
        promise.reject(
          "PYTHON_SCOUT_NO_VIEWER",
          "No spreadsheet app is installed to open .xlsx files. Install Excel or Google Sheets, or use Share.",
          error,
        )
      } catch (error: Exception) {
        promise.reject(
          "PYTHON_SCOUT_OPEN_FAILED",
          error.localizedMessage ?: "Could not open the Excel workbook.",
          error,
        )
      }
    }

    AsyncFunction("shareWorkbook") { fileName: String, promise: Promise ->
      try {
        val context = applicationContext()
        val reportDirectory = File(context.filesDir, "scout-reports").canonicalFile
        val reportFile = File(reportDirectory, fileName).canonicalFile
        if (reportFile.parentFile != reportDirectory || !reportFile.isFile) {
          throw IllegalArgumentException("The requested Excel workbook does not exist.")
        }
        val uri = FileProvider.getUriForFile(
          context,
          context.packageName + ".scout-python.files",
          reportFile,
        )
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
          type = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          putExtra(Intent.EXTRA_STREAM, uri)
          clipData = ClipData.newUri(context.contentResolver, reportFile.name, uri)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        val chooser = Intent.createChooser(sendIntent, "Share YouTube research workbook").apply {
          addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
          addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(chooser)
        promise.resolve(true)
      } catch (error: Exception) {
        promise.reject(
          "PYTHON_SCOUT_SHARE_FAILED",
          error.localizedMessage ?: "Could not share the Excel workbook.",
          error,
        )
      }
    }

    AsyncFunction("saveTextToDownloads") { fileName: String, content: String, mimeType: String, promise: Promise ->
      try {
        ioExecutor.execute {
          try {
            val safeName = fileName.replace(Regex("\\.{2,}"), "-").replace(Regex("[^a-zA-Z0-9._-]+"), "-").trim('-', '.').take(120).ifEmpty { "mohsen-scout-export.txt" }
            val cleanMime = mimeType.substringBefore(';').trim().ifEmpty { "text/plain" }
            val bytes = content.toByteArray(StandardCharsets.UTF_8)
            val context = applicationContext()

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
              val resolver = context.contentResolver
              val values = ContentValues().apply {
                put(MediaStore.Downloads.DISPLAY_NAME, safeName)
                put(MediaStore.Downloads.MIME_TYPE, cleanMime)
                put(MediaStore.Downloads.IS_PENDING, 1)
              }
              val itemUri = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values)
                ?: throw IllegalStateException("Could not create file in Android Downloads.")
              try {
                resolver.openOutputStream(itemUri)?.use { stream ->
                  stream.write(bytes)
                  stream.flush()
                } ?: throw IllegalStateException("Could not open Downloads output stream.")
                values.clear()
                values.put(MediaStore.Downloads.IS_PENDING, 0)
                resolver.update(itemUri, values, null, null)
                promise.resolve(mapOf("ok" to true, "uri" to itemUri.toString(), "bytesWritten" to bytes.size))
              } catch (writeErr: Exception) {
                try {
                  resolver.delete(itemUri, null, null)
                } catch (_: Exception) {
                  // Best-effort cleanup of pending entry
                }
                throw writeErr
              }
            } else {
              // Pre-Android 10 devices do not have scoped MediaStore.Downloads; signal caller to use FileProvider share.
              promise.resolve(mapOf("ok" to false, "unsupported" to true))
            }
          } catch (error: Exception) {
            promise.reject(
              "SCOUT_DOWNLOAD_FAILED",
              error.localizedMessage ?: "Could not save file to Downloads.",
              error,
            )
          }
        }
      } catch (rejected: RejectedExecutionException) {
        promise.reject("SCOUT_IO_CLOSED", "File exporter is shutting down.", rejected)
      }
    }

    AsyncFunction("shareTextFile") { fileName: String, content: String, mimeType: String, promise: Promise ->
      try {
        ioExecutor.execute {
          try {
            val safeName = fileName.replace(Regex("\\.{2,}"), "-").replace(Regex("[^a-zA-Z0-9._-]+"), "-").trim('-', '.').take(120).ifEmpty { "mohsen-scout-export.txt" }
            val cleanMime = mimeType.substringBefore(';').trim().ifEmpty { "text/plain" }
            val context = applicationContext()
            val exportDir = File(context.filesDir, "scout-exports").canonicalFile
            if (!exportDir.exists() && !exportDir.mkdirs()) {
              throw IllegalStateException("Could not create export cache directory.")
            }
            val exportFile = File(exportDir, safeName).canonicalFile
            if (exportFile.parentFile != exportDir) {
              throw IllegalArgumentException("Invalid export file name.")
            }
            exportFile.writeText(content, StandardCharsets.UTF_8)
            val uri = FileProvider.getUriForFile(
              context,
              context.packageName + ".scout-python.files",
              exportFile,
            )
            val sendIntent = Intent(Intent.ACTION_SEND).apply {
              type = cleanMime
              putExtra(Intent.EXTRA_STREAM, uri)
              putExtra(Intent.EXTRA_TITLE, safeName)
              clipData = ClipData.newUri(context.contentResolver, safeName, uri)
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            val bytesWritten = exportFile.length().toInt()
            val activeActivity = appContext.currentActivity
            if (activeActivity != null && !activeActivity.isFinishing && !activeActivity.isDestroyed) {
              activeActivity.runOnUiThread {
                try {
                  val chooser = Intent.createChooser(sendIntent, safeName).apply {
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                  }
                  activeActivity.startActivity(chooser)
                  promise.resolve(mapOf("ok" to true, "uri" to uri.toString(), "bytesWritten" to bytesWritten))
                } catch (uiErr: Exception) {
                  promise.reject(
                    "SCOUT_SHARE_FILE_FAILED",
                    uiErr.localizedMessage ?: "Could not open share sheet for exported file.",
                    uiErr,
                  )
                }
              }
            } else {
              val chooser = Intent.createChooser(sendIntent, safeName).apply {
                addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
              }
              context.startActivity(chooser)
              promise.resolve(mapOf("ok" to true, "uri" to uri.toString(), "bytesWritten" to bytesWritten))
            }
          } catch (error: Exception) {
            promise.reject(
              "SCOUT_SHARE_FILE_FAILED",
              error.localizedMessage ?: "Could not share UTF-8 file.",
              error,
            )
          }
        }
      } catch (rejected: RejectedExecutionException) {
        promise.reject("SCOUT_IO_CLOSED", "File exporter is shutting down.", rejected)
      }
    }

    AsyncFunction("pruneWorkbooks") { promise: Promise ->
      try {
        ioExecutor.execute {
          try {
            val context = applicationContext()
            val reportDirectory = File(context.filesDir, "scout-reports")
            promise.resolve(pruneOldWorkbooks(reportDirectory))
          } catch (_: Exception) {
            promise.resolve(0)
          }
        }
      } catch (_: RejectedExecutionException) {
        promise.resolve(0)
      }
    }

    AsyncFunction("getWorkbookStats") { promise: Promise ->
      try {
        ioExecutor.execute {
          try {
            val context = applicationContext()
            val reportDirectory = File(context.filesDir, "scout-reports")
            if (!reportDirectory.isDirectory) {
              promise.resolve(mapOf("count" to 0, "bytes" to 0L))
              return@execute
            }
            val workbooks = reportDirectory.listFiles { file ->
              file.isFile && file.name.endsWith(".xlsx", ignoreCase = true)
            } ?: emptyArray()
            var totalBytes = 0L
            for (file in workbooks) {
              totalBytes += file.length().coerceAtLeast(0L)
            }
            promise.resolve(mapOf("count" to workbooks.size, "bytes" to totalBytes))
          } catch (_: Exception) {
            promise.resolve(mapOf("count" to 0, "bytes" to 0L))
          }
        }
      } catch (_: RejectedExecutionException) {
        promise.resolve(mapOf("count" to 0, "bytes" to 0L))
      }
    }

    AsyncFunction("clearWorkbooks") { retainLatest: Int, promise: Promise ->
      try {
        ioExecutor.execute {
          try {
            val context = applicationContext()
            val reportDirectory = File(context.filesDir, "scout-reports")
            if (!reportDirectory.isDirectory) {
              promise.resolve(mapOf("removed" to 0, "freedBytes" to 0L))
              return@execute
            }
            var removed = 0
            var freedBytes = 0L
            val tmpFiles = reportDirectory.listFiles { file ->
              file.isFile && file.name.endsWith(".tmp", ignoreCase = true)
            } ?: emptyArray()
            for (tmp in tmpFiles) {
              val size = tmp.length().coerceAtLeast(0L)
              if (tmp.delete()) {
                removed += 1
                freedBytes += size
              }
            }
            val keepCount = retainLatest.coerceAtLeast(0)
            val workbooks = reportDirectory
              .listFiles { file -> file.isFile && file.name.endsWith(".xlsx", ignoreCase = true) }
              ?.sortedByDescending { it.lastModified() }
              ?: emptyList()
            workbooks.forEachIndexed { index, file ->
              if (index >= keepCount) {
                val size = file.length().coerceAtLeast(0L)
                if (file.delete()) {
                  removed += 1
                  freedBytes += size
                }
              }
            }
            promise.resolve(mapOf("removed" to removed, "freedBytes" to freedBytes))
          } catch (_: Exception) {
            promise.resolve(mapOf("removed" to 0, "freedBytes" to 0L))
          }
        }
      } catch (_: RejectedExecutionException) {
        promise.resolve(mapOf("removed" to 0, "freedBytes" to 0L))
      }
    }

    AsyncFunction("pickTextFile") { promise: Promise ->
      val activity = appContext.currentActivity
      if (activity == null || activity.isFinishing || activity.isDestroyed) {
        promise.resolve(
          mapOf(
            "ok" to false,
            "error" to "صفحه اندروید برای باز کردن فایل‌منیجر آماده نیست."
          )
        )
        return@AsyncFunction
      }
      val previous = pendingPickPromise.getAndSet(promise)
      previous?.resolve(mapOf("ok" to false, "cancelled" to true))

      activity.runOnUiThread {
        try {
          val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = "*/*"
            putExtra(
              Intent.EXTRA_MIME_TYPES,
              arrayOf(
                "application/json",
                "text/plain",
                "text/markdown",
                "text/*",
                "application/octet-stream"
              )
            )
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
          }
          activity.startActivityForResult(intent, PICK_TEXT_FILE_REQUEST_CODE)
        } catch (_: ActivityNotFoundException) {
          try {
            val fallback = Intent(Intent.ACTION_GET_CONTENT).apply {
              addCategory(Intent.CATEGORY_OPENABLE)
              type = "*/*"
              addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
            activity.startActivityForResult(
              Intent.createChooser(fallback, "انتخاب فایل JSON یا TXT"),
              PICK_TEXT_FILE_REQUEST_CODE
            )
          } catch (fallbackErr: Exception) {
            if (pendingPickPromise.compareAndSet(promise, null)) {
              promise.resolve(
                mapOf(
                  "ok" to false,
                  "error" to (fallbackErr.message ?: "باز کردن انتخاب‌گر فایل در این دستگاه ممکن نشد.")
                )
              )
            }
          }
        } catch (err: Exception) {
          if (pendingPickPromise.compareAndSet(promise, null)) {
            promise.resolve(
              mapOf(
                "ok" to false,
                "error" to (err.message ?: "باز کردن انتخاب‌گر فایل در این دستگاه ممکن نشد.")
              )
            )
          }
        }
      }
    }

    OnActivityResult { _, payload ->
      if (payload.requestCode != PICK_TEXT_FILE_REQUEST_CODE) return@OnActivityResult
      val promise = pendingPickPromise.getAndSet(null) ?: return@OnActivityResult
      val uri: Uri? = payload.data?.data
      if (payload.resultCode != Activity.RESULT_OK || uri == null) {
        promise.resolve(mapOf("ok" to false, "cancelled" to true))
        return@OnActivityResult
      }
      try {
        ioExecutor.execute {
        try {
          val resolver = applicationContext().contentResolver
          var displayName = "response.json"
          var reportedSize = -1L
          try {
            resolver.query(
              uri,
              arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE),
              null,
              null,
              null
            )?.use { cursor ->
              if (cursor.moveToFirst()) {
                val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIdx >= 0) {
                  val found = cursor.getString(nameIdx)
                  if (!found.isNullOrBlank()) displayName = found
                }
                val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                  reportedSize = cursor.getLong(sizeIdx)
                }
              }
            }
          } catch (_: Exception) {
            displayName = uri.lastPathSegment ?: "response.json"
          }
          if (reportedSize > MAX_IMPORT_TEXT_BYTES.toLong()) {
            promise.resolve(
              mapOf(
                "ok" to false,
                "error" to "حجم فایل انتخاب‌شده بیش از ۴ مگابایت است."
              )
            )
            return@execute
          }
          val bytes = resolver.openInputStream(uri)?.use { input ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(16 * 1024)
            var total = 0
            while (true) {
              val read = input.read(buf)
              if (read <= 0) break
              total += read
              if (total > MAX_IMPORT_TEXT_BYTES) {
                throw IllegalArgumentException("FILE_TOO_LARGE")
              }
              out.write(buf, 0, read)
            }
            out.toByteArray()
          }
          if (bytes == null) {
            promise.resolve(
              mapOf(
                "ok" to false,
                "error" to "امکان باز کردن محتوای فایل انتخاب‌شده وجود ندارد."
              )
            )
            return@execute
          }
          val rawText = String(bytes, StandardCharsets.UTF_8)
          val text = if (rawText.startsWith("\uFEFF")) rawText.substring(1) else rawText
          promise.resolve(
            mapOf(
              "ok" to true,
              "fileName" to displayName,
              "content" to text,
              "bytesRead" to bytes.size
            )
          )
        } catch (err: IllegalArgumentException) {
          if (err.message == "FILE_TOO_LARGE") {
            promise.resolve(
              mapOf(
                "ok" to false,
                "error" to "حجم فایل انتخاب‌شده بیش از ۴ مگابایت است."
              )
            )
          } else {
            promise.resolve(
              mapOf(
                "ok" to false,
                "error" to (err.message ?: "خواندن فایل انتخاب‌شده ناموفق بود.")
              )
            )
          }
        } catch (err: Exception) {
          promise.resolve(
            mapOf(
              "ok" to false,
              "error" to (err.message ?: "خواندن فایل انتخاب‌شده ناموفق بود.")
            )
          )
        }
        }
      } catch (rejected: RejectedExecutionException) {
        promise.resolve(
          mapOf(
            "ok" to false,
            "error" to "امکان خواندن فایل در این لحظه وجود ندارد."
          )
        )
      }
    }

    OnDestroy {
      pendingPickPromise.getAndSet(null)?.resolve(
        mapOf("ok" to false, "cancelled" to true)
      )
      for (task in activeScans.values) {
        task.cancelled.set(true)
        task.future?.cancel(true)
      }
      activeScans.clear()
      executor.shutdownNow()
      ioExecutor.shutdownNow()
      val unsettled = synchronized(pendingPromises) {
        val copy = pendingPromises.toList()
        pendingPromises.clear()
        copy
      }
      for (pending in unsettled) {
        pending.reject("PYTHON_SCOUT_CLOSED", "The Python research engine was closed.", null)
      }
    }
  }
}
