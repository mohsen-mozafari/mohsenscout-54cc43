package me.bilt.scout.translation

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Handler
import android.os.Looper
import android.util.Log
import com.google.android.gms.tasks.Task
import com.google.mlkit.common.MlKitException
import com.google.mlkit.common.model.DownloadConditions
import com.google.mlkit.common.model.RemoteModelManager
import com.google.mlkit.nl.translate.TranslateLanguage
import com.google.mlkit.nl.translate.TranslateRemoteModel
import com.google.mlkit.nl.translate.Translation
import com.google.mlkit.nl.translate.Translator
import com.google.mlkit.nl.translate.TranslatorOptions
import expo.modules.kotlin.Promise
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ScoutTranslationModule : Module() {
  private enum class Operation(val code: String, val message: String) {
    CHECK("MODEL_STATUS", "Could not check the Persian language pack. Try checking again."),
    DOWNLOAD("MODEL_DOWNLOAD", "Could not prepare the Persian language pack. Check your internet connection and try again."),
    TRANSLATE("TRANSLATE_FAILED", "Could not translate this story. Check or reinstall the Persian language pack in Library.")
  }

  private class OperationError(val code: String, message: String) : Exception(message)
  private class Job(val operation: Operation, val promise: Promise)

  // ML Kit starts, task completions and teardown all share one executor.
  private val main = Handler(Looper.getMainLooper())
  private var job: Job? = null
  private var destroyed = false
  private var client: Translator? = null

  private fun translator(): Translator = client ?: Translation.getClient(
    TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH)
      .setTargetLanguage(TranslateLanguage.PERSIAN).build()
  ).also { client = it }

  private fun closeTranslator() {
    val current = client
    client = null
    current?.close()
  }

  private fun installed(manager: RemoteModelManager): Task<Set<TranslateRemoteModel>> =
    manager.getDownloadedModels(TranslateRemoteModel::class.java)

  private fun hasPersian(models: Set<TranslateRemoteModel>): Boolean =
    models.any { it.language == TranslateLanguage.PERSIAN }

  private fun fail(current: Job, error: Exception) {
    if (job !== current) return
    job = null
    if (error is OperationError) {
      current.promise.reject(error.code, error.message ?: current.operation.message, null)
    } else {
      Log.e("ScoutTranslation", "${current.operation.code} in ML Kit", error)
      if (error is MlKitException && error.errorCode == MlKitException.NOT_ENOUGH_SPACE) {
        current.promise.reject("NO_SPACE", "Not enough free storage for the Persian language pack.", null)
      } else {
        current.promise.reject(current.operation.code, current.operation.message, null)
      }
    }
  }

  private fun resolve(current: Job, result: Any) {
    if (job !== current) return
    job = null
    current.promise.resolve(result)
  }

  private fun start(operation: Operation, promise: Promise, run: (Job, Context) -> Unit) {
    main.post {
      if (destroyed) {
        promise.reject("MODULE_CLOSED", "Offline translation has closed. Reopen the app and try again.", null)
      } else if (job != null) {
        promise.reject("MODEL_BUSY", "Wait for the current language pack operation or translation to finish.", null)
      } else {
        val current = Job(operation, promise)
        job = current
        try {
          val context = appContext.reactContext?.applicationContext
            ?: throw OperationError("MODULE_NOT_READY", "Offline translation is starting. Try again in a moment.")
          run(current, context)
        } catch (error: Exception) { fail(current, error) }
      }
    }
  }

  private fun <T> await(current: Job, task: Task<T>, success: (Task<T>) -> Unit) {
    task.addOnCompleteListener { completed ->
      if (job === current) {
        try {
          if (completed.isCanceled) throw OperationError("CANCELLED", "Offline translation was interrupted. Try again.")
          if (!completed.isSuccessful) throw (completed.exception ?: IllegalStateException("ML Kit task failed"))
          success(completed)
        } catch (error: Exception) { fail(current, error) }
      }
    }
  }

  private fun changeModel(current: Job, context: Context, repair: Boolean) {
    val manager = RemoteModelManager.getInstance()
    await(current, installed(manager)) { result ->
      val ready = hasPersian(result.result)
      if (ready && !repair) {
        resolve(current, true)
      } else {
        val network = context.getSystemService(ConnectivityManager::class.java)
        val connected = network?.getNetworkCapabilities(network.activeNetwork)
          ?.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) == true
        if (!connected) throw OperationError("OFFLINE", "Connect to the internet to download or repair the Persian language pack.")

        fun download() {
          await(current, translator().downloadModelIfNeeded(DownloadConditions.Builder().build())) {
            await(current, installed(manager)) { status ->
              if (!hasPersian(status.result)) throw OperationError("MODEL_MISSING", "The Persian language pack was not installed. Try downloading it again.")
              resolve(current, true)
            }
          }
        }
        if (ready) {
          closeTranslator()
          val model = TranslateRemoteModel.Builder(TranslateLanguage.PERSIAN).build()
          await(current, manager.deleteDownloadedModel(model)) { download() }
        } else {
          download()
        }
      }
    }
  }

  private fun translateParts(current: Job, parts: List<String>) {
    await(current, installed(RemoteModelManager.getInstance())) { status ->
      if (!hasPersian(status.result)) throw OperationError("MODEL_MISSING", "Download the Persian language pack in Library while online.")
      val translator = translator()
      val output = ArrayList<String>(parts.size)
      fun next() {
        val index = output.size
        if (index == parts.size) {
          resolve(current, output)
        } else {
          await(current, translator.translate(parts[index])) { result ->
            val translated = result.result
            if (translated.isNullOrBlank()) throw IllegalStateException("ML Kit returned empty text")
            output.add(translated)
            next()
          }
        }
      }
      next()
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ScoutTranslation")
    AsyncFunction("isReady") { promise: Promise ->
      start(Operation.CHECK, promise) { current, _ ->
        await(current, installed(RemoteModelManager.getInstance())) { status ->
          resolve(current, hasPersian(status.result))
        }
      }
    }
    AsyncFunction("download") { repair: Boolean, promise: Promise ->
      start(Operation.DOWNLOAD, promise) { current, context -> changeModel(current, context, repair) }
    }
    AsyncFunction("translateParts") { parts: List<String>, promise: Promise ->
      start(Operation.TRANSLATE, promise) { current, _ -> translateParts(current, parts) }
    }
    OnDestroy {
      main.post {
        destroyed = true
        job?.let { fail(it, OperationError("MODULE_CLOSED", "Offline translation has closed. Try again.")) }
        try { closeTranslator() } catch (error: Exception) {
          Log.e("ScoutTranslation", "Could not close the ML Kit translator", error)
        }
      }
    }
  }
}
