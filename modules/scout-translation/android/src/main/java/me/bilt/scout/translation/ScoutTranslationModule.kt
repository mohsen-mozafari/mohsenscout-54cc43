package me.bilt.scout.translation

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.Log
import android.view.WindowManager
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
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
    DOWNLOAD("MODEL_DOWNLOAD", "Could not download the offline Persian pack from Google ML Kit. Online translation is still available automatically."),
    TRANSLATE("TRANSLATE_FAILED", "Could not translate this story offline. Try Auto or Online mode, or reinstall the Persian pack in Library.")
  }

  private class OperationError(val code: String, message: String) : Exception(message)
  private class Job(val operation: Operation, val promise: Promise, var cancelled: Boolean = false)

  // ML Kit starts, task completions and teardown all share one executor.
  private val main = Handler(Looper.getMainLooper())
  private var job: Job? = null
  private var destroyed = false
  private var client: Translator? = null
  private var savedCutoutMode: Int? = null
  private var immersiveActive = false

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

  private fun hasInternet(context: Context): Boolean {
    val network = context.getSystemService(ConnectivityManager::class.java) ?: return false
    val caps = network.getNetworkCapabilities(network.activeNetwork) ?: return false
    // Use NET_CAPABILITY_INTERNET rather than NET_CAPABILITY_VALIDATED so VPNs and
    // networks that block Google's captive-portal probe are not falsely marked offline.
    return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
  }

  private fun describeMlKitError(error: MlKitException, fallback: String): Pair<String, String> =
    when (error.errorCode) {
      MlKitException.NOT_ENOUGH_SPACE ->
        "NO_SPACE" to "Not enough free storage on this device for the offline Persian pack (~35 MB needed)."
      MlKitException.UNAVAILABLE ->
        "MLKIT_UNAVAILABLE" to "Google ML Kit model server could not be reached. Check your connection or VPN, or use Auto / Online translation."
      MlKitException.DEADLINE_EXCEEDED ->
        "MLKIT_TIMEOUT" to "The offline Persian pack download timed out. Try again on a faster connection, or use Auto / Online translation."
      17 ->
        "MLKIT_NETWORK" to "Network error while downloading the offline Persian pack from Google. Try with VPN or use Auto / Online translation."
      else ->
        "MLKIT_${error.errorCode}" to "$fallback (ML Kit code ${error.errorCode})."
    }

  private fun fail(current: Job, error: Exception) {
    if (job !== current) return
    job = null
    if (current.cancelled) return
    if (error is OperationError) {
      current.promise.reject(error.code, error.message ?: current.operation.message, null)
    } else {
      Log.e("ScoutTranslation", "${current.operation.code} in ML Kit", error)
      if (error is MlKitException) {
        val (code, detail) = describeMlKitError(error, current.operation.message)
        current.promise.reject(code, detail, null)
      } else {
        val detail = error.localizedMessage?.takeIf { it.isNotBlank() }
        val msg = if (detail != null) "${current.operation.message} ($detail)" else current.operation.message
        current.promise.reject(current.operation.code, msg, null)
      }
    }
  }

  private fun resolve(current: Job, result: Any) {
    if (job !== current) return
    job = null
    if (current.cancelled) return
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
        if (current.cancelled) {
          job = null
          return@addOnCompleteListener
        }
        try {
          if (completed.isCanceled) throw OperationError("CANCELLED", "Offline translation was interrupted. Try again.")
          if (!completed.isSuccessful) throw (completed.exception ?: IllegalStateException("ML Kit task failed"))
          success(completed)
        } catch (error: Exception) { fail(current, error) }
      }
    }
  }

  private fun verifyEnglishPersianModel(
    current: Job,
    onResult: (ScoutModelRepairPolicy.VerificationOutcome, Int?) -> Unit,
  ) {
    translator().translate("Hello").addOnCompleteListener { sanity ->
      if (job !== current || current.cancelled) return@addOnCompleteListener
      val exception = sanity.exception
      val mlKitCode = (exception as? MlKitException)?.errorCode
      val outcome = ScoutModelRepairPolicy.classifyVerification(
        ScoutModelRepairPolicy.VerificationInput(
          succeeded = sanity.isSuccessful,
          translatedSample = if (sanity.isSuccessful) sanity.result else null,
          mlKitErrorCode = mlKitCode,
          errorMessage = exception?.message,
        )
      )
      onResult(outcome, mlKitCode)
    }
  }

  private fun changeModel(current: Job, context: Context, repair: Boolean) {
    val playServicesStatus = GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context)
    val playServicesAvailable = playServicesStatus == ConnectionResult.SUCCESS
    if (!playServicesAvailable) {
      val action = ScoutModelRepairPolicy.decideRepair(
        playServicesAvailable = false,
        playServicesStatusCode = playServicesStatus,
        modelInstalled = false,
        explicitRepair = repair,
        hasInternet = hasInternet(context),
      ) as ScoutModelRepairPolicy.RepairAction.PreserveAndFail
      throw OperationError(action.code, action.message)
    }

    val manager = RemoteModelManager.getInstance()
    await(current, installed(manager)) { result ->
      val ready = hasPersian(result.result)
      val online = hasInternet(context)
      val conditions = DownloadConditions.Builder().build()
      val persianModel = TranslateRemoteModel.Builder(TranslateLanguage.PERSIAN).build()

      fun verifyInstalled() {
        await(current, installed(manager)) { status ->
          if (!hasPersian(status.result)) {
            throw OperationError("MODEL_MISSING", "The Persian language pack did not finish installing. Try again or use Auto / Online mode.")
          }
          resolve(current, true)
        }
      }

      fun download() {
        // Download via translator first; if that fails, retry directly via RemoteModelManager.
        translator().downloadModelIfNeeded(conditions).addOnCompleteListener { firstAttempt ->
          if (job !== current || current.cancelled) return@addOnCompleteListener
          if (firstAttempt.isSuccessful) {
            verifyInstalled()
          } else {
            Log.w("ScoutTranslation", "downloadModelIfNeeded failed, retrying RemoteModelManager.download", firstAttempt.exception)
            await(current, manager.download(persianModel, conditions)) {
              verifyInstalled()
            }
          }
        }
      }

      if (ready && repair) {
        // Non-destructive repair: verify the installed model first and classify the failure
        // before deciding whether deletion is safe. Transient/environmental failures preserve the model.
        verifyEnglishPersianModel(current) { outcome, mlKitCode ->
          when (
            val decision = ScoutModelRepairPolicy.decideRepair(
              playServicesAvailable = true,
              modelInstalled = true,
              explicitRepair = true,
              hasInternet = hasInternet(context),
              verification = outcome,
              verificationMlKitCode = mlKitCode,
            )
          ) {
            is ScoutModelRepairPolicy.RepairAction.KeepInstalled -> resolve(current, true)
            is ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload -> {
              Log.w("ScoutTranslation", "Confirmed corrupt Persian model (code=$mlKitCode); deleting and re-downloading")
              closeTranslator()
              await(current, manager.deleteDownloadedModel(persianModel)) { download() }
            }
            is ScoutModelRepairPolicy.RepairAction.PreserveAndFail -> {
              Log.w("ScoutTranslation", "Preserving installed Persian model after non-corrupt repair failure: ${decision.code}")
              fail(current, OperationError(decision.code, decision.message))
            }
            is ScoutModelRepairPolicy.RepairAction.DownloadFresh -> download()
          }
        }
      } else {
        when (
          val decision = ScoutModelRepairPolicy.decideRepair(
            playServicesAvailable = true,
            modelInstalled = ready,
            explicitRepair = repair,
            hasInternet = online,
          )
        ) {
          is ScoutModelRepairPolicy.RepairAction.KeepInstalled -> resolve(current, true)
          is ScoutModelRepairPolicy.RepairAction.DownloadFresh -> download()
          is ScoutModelRepairPolicy.RepairAction.PreserveAndFail ->
            throw OperationError(decision.code, decision.message)
          is ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload -> download()
        }
      }
    }
  }

  private fun translateParts(current: Job, parts: List<String>) {
    await(current, installed(RemoteModelManager.getInstance())) { status ->
      if (!hasPersian(status.result)) {
        throw OperationError("MODEL_MISSING", "Offline Persian pack is not installed yet.")
      }
      if (parts.isEmpty()) {
        resolve(current, emptyList<String>())
        return@await
      }
      val translator = translator()
      val output = ArrayList<String>(parts.size)
      fun next() {
        if (job !== current || current.cancelled) return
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
    AsyncFunction("cancelTranslation") { promise: Promise ->
      main.post {
        val active = job
        if (active != null && active.operation == Operation.TRANSLATE && !active.cancelled) {
          active.cancelled = true
          job = null
          active.promise.reject("CANCELLED", "Offline translation was cancelled.", null)
          promise.resolve(true)
        } else {
          promise.resolve(false)
        }
      }
    }
    AsyncFunction("setImmersiveMode") { enabled: Boolean, promise: Promise ->
      main.post {
        try {
          val activity = appContext.currentActivity
          val window = activity?.window
          if (window != null) {
            val controller = WindowCompat.getInsetsController(window, window.decorView)
            if (enabled) {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                if (savedCutoutMode == null) {
                  savedCutoutMode = window.attributes.layoutInDisplayCutoutMode
                }
                window.attributes = window.attributes.apply {
                  layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
                }
              }
              controller.systemBarsBehavior =
                WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
              controller.hide(WindowInsetsCompat.Type.systemBars())
              immersiveActive = true
            } else {
              if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                savedCutoutMode?.let { previousMode ->
                  window.attributes = window.attributes.apply {
                    layoutInDisplayCutoutMode = previousMode
                  }
                }
                savedCutoutMode = null
              }
              controller.show(WindowInsetsCompat.Type.systemBars())
              immersiveActive = false
            }
          }
          promise.resolve(true)
        } catch (error: Exception) {
          Log.w("ScoutTranslation", "Could not update Android immersive mode", error)
          promise.resolve(false)
        }
      }
    }
    OnDestroy {
      main.post {
        destroyed = true
        job?.let { fail(it, OperationError("MODULE_CLOSED", "Offline translation has closed. Try again.")) }
        try {
          val window = appContext.currentActivity?.window
          if (window != null && (immersiveActive || savedCutoutMode != null)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
              savedCutoutMode?.let { previousMode ->
                window.attributes = window.attributes.apply {
                  layoutInDisplayCutoutMode = previousMode
                }
              }
            }
            savedCutoutMode = null
            immersiveActive = false
            WindowCompat.getInsetsController(window, window.decorView)
              .show(WindowInsetsCompat.Type.systemBars())
          }
        } catch (error: Exception) {
          Log.w("ScoutTranslation", "Could not restore Android immersive mode on destroy", error)
        }
        try { closeTranslator() } catch (error: Exception) {
          Log.e("ScoutTranslation", "Could not close the ML Kit translator", error)
        }
      }
    }
  }
}
