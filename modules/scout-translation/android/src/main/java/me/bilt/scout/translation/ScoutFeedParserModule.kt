package me.bilt.scout.translation

import android.os.Process
import android.util.Xml
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Future
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.ThreadFactory
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger

/**
 * Native Android off-thread end-to-end feed parser (RSS 2.0, Atom 1.0, RDF, JSON Feed,
 * and loose XML recovery) backed by a bounded background thread pool with real request-level
 * cancellation and structured JSI return values (no giant JSON string parsing on JS).
 */
class ScoutFeedParserModule : Module() {
  private data class ActiveParseTask(
    val cancelled: AtomicBoolean,
    val settled: AtomicBoolean,
    val promise: Promise,
    @Volatile var future: Future<*>? = null,
  )

  private fun rejectCancelledOnce(task: ActiveParseTask) {
    if (task.settled.compareAndSet(false, true)) {
      task.promise.reject("PARSE_CANCELLED", "Feed parse cancelled", null)
    }
  }

  private val threadIndex = AtomicInteger(1)
  private val core = ScoutFeedParserCore { Xml.newPullParser() }
  private val activeTasks = ConcurrentHashMap<String, ActiveParseTask>()

  private val executor: ExecutorService = ThreadPoolExecutor(
    3,
    3,
    0L,
    TimeUnit.MILLISECONDS,
    ArrayBlockingQueue(24),
    ThreadFactory { runnable ->
      Thread(
        {
          Process.setThreadPriority(Process.THREAD_PRIORITY_BACKGROUND)
          runnable.run()
        },
        "ScoutFeedParser-${threadIndex.getAndIncrement()}",
      ).apply {
        isDaemon = true
      }
    },
  )

  override fun definition() = ModuleDefinition {
    Name("ScoutFeedParser")

    AsyncFunction("parseFeed") {
      requestId: String,
      raw: String,
      sourceMetaMap: Map<String, Any?>,
      maxEntries: Int,
      promise: Promise ->

      if (raw.length > ScoutFeedParserCore.MAX_RAW_LENGTH) {
        promise.reject("INVALID_FEED", "Feed exceeds maximum supported size", null)
        return@AsyncFunction
      }

      val cancelled = AtomicBoolean(false)
      val settled = AtomicBoolean(false)
      val task = ActiveParseTask(cancelled, settled, promise)
      activeTasks[requestId]?.let { prev ->
        prev.cancelled.set(true)
        prev.future?.cancel(true)
        rejectCancelledOnce(prev)
      }
      activeTasks[requestId] = task

      val sourceMeta = SourceMeta(
        name = (sourceMetaMap["name"] as? String) ?: "",
        site = (sourceMetaMap["site"] as? String) ?: "",
        official = (sourceMetaMap["official"] as? Boolean) ?: false,
        relevance = (sourceMetaMap["relevance"] as? Boolean) ?: false,
      )

      val startedAt = System.nanoTime()
      val future = try {
        executor.submit {
          try {
            val output = core.parseFeed(raw, sourceMeta, maxEntries, cancelled)
            val elapsedMs = (System.nanoTime() - startedAt) / 1_000_000.0
            if (cancelled.get()) {
              rejectCancelledOnce(task)
            } else if (settled.compareAndSet(false, true)) {
              promise.resolve(
                mapOf(
                  "engine" to "android-native",
                  "format" to output.format,
                  "nativeParseMs" to elapsedMs,
                  "stories" to output.stories,
                ),
              )
            }
          } catch (_: ParseCancelledException) {
            rejectCancelledOnce(task)
          } catch (err: InvalidFeedException) {
            if (settled.compareAndSet(false, true)) {
              promise.reject("INVALID_FEED", err.message ?: "Invalid feed", err)
            }
          } catch (err: Exception) {
            if (settled.compareAndSet(false, true)) {
              promise.reject("FEED_PARSE_ERROR", err.message ?: "Failed to parse feed", err)
            }
          } finally {
            activeTasks.remove(requestId, task)
          }
        }
      } catch (err: RejectedExecutionException) {
        activeTasks.remove(requestId, task)
        if (settled.compareAndSet(false, true)) {
          promise.reject("PARSE_QUEUE_FULL", "Feed parse queue is full", err)
        }
        return@AsyncFunction
      }
      task.future = future
    }

    Function("cancelParse") { requestId: String ->
      val task = activeTasks.remove(requestId)
      if (task != null) {
        task.cancelled.set(true)
        task.future?.cancel(true)
        rejectCancelledOnce(task)
        true
      } else {
        false
      }
    }

    Function("activeParseCount") {
      activeTasks.size
    }

    OnDestroy {
      for ((_, task) in activeTasks) {
        task.cancelled.set(true)
        task.future?.cancel(true)
        rejectCancelledOnce(task)
      }
      activeTasks.clear()
      executor.shutdownNow()
    }
  }
}
