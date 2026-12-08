package me.bilt.scout.translation

import com.google.android.gms.common.ConnectionResult
import com.google.android.gms.common.GoogleApiAvailability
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
  private val manager get() = RemoteModelManager.getInstance()
  private val model = TranslateRemoteModel.Builder(TranslateLanguage.PERSIAN).build()
  private val lock = Any()
  private var client: Translator? = null
  private var destroyed = false
  private var active = 0
  private var changing = false

  private fun translator(): Translator = synchronized(lock) {
    check(!destroyed)
    client ?: Translation.getClient(
      TranslatorOptions.Builder().setSourceLanguage(TranslateLanguage.ENGLISH)
        .setTargetLanguage(TranslateLanguage.PERSIAN).build()
    ).also { client = it }
  }

  private fun reject(promise: Promise, code: String, message: String, error: Exception) {
    if (error is MlKitException && error.errorCode == MlKitException.NOT_ENOUGH_SPACE) {
      promise.reject("NO_SPACE", "Not enough free storage for the Persian language pack.", null)
    } else {
      promise.reject(code, message, null)
    }
  }

  private fun changeModel(repair: Boolean, promise: Promise) {
    val context = appContext.reactContext
    if (context == null || GoogleApiAvailability.getInstance().isGooglePlayServicesAvailable(context) != ConnectionResult.SUCCESS) {
      promise.reject("PLAY_SERVICES", "Install or update Google Play services before downloading the Persian language pack.", null)
      return
    }
    val allowed = synchronized(lock) {
      if (destroyed || changing || active > 0) false else { changing = true; true }
    }
    if (!allowed) {
      promise.reject("MODEL_BUSY", "Wait for the current translation or download to finish.", null)
      return
    }
    fun finish() { synchronized(lock) { changing = false } }
    fun fail(error: Exception) {
      finish()
      reject(promise, "MODEL_DOWNLOAD", "Could not prepare the Persian language pack. Check your internet connection and try again.", error)
    }
    fun download() {
      try {
        translator().downloadModelIfNeeded(DownloadConditions.Builder().build())
          .continueWithTask { task ->
            if (!task.isSuccessful) throw (task.exception ?: IllegalStateException())
            manager.isModelDownloaded(model)
          }
          .addOnSuccessListener { installed ->
            finish()
            if (installed) promise.resolve(true)
            else promise.reject("MODEL_MISSING", "The Persian language pack is not installed. Try the download again.", null)
          }
          .addOnFailureListener(::fail)
      } catch (error: Exception) { fail(error) }
    }
    if (!repair) { download(); return }
    synchronized(lock) { client?.close(); client = null }
    manager.isModelDownloaded(model).addOnSuccessListener { installed ->
      if (!installed) download() else manager.deleteDownloadedModel(model)
        .addOnSuccessListener { download() }.addOnFailureListener(::fail)
    }.addOnFailureListener(::fail)
  }

  override fun definition() = ModuleDefinition {
    Name("ScoutTranslation")
    AsyncFunction("isReady") { promise: Promise ->
      manager.isModelDownloaded(model).addOnSuccessListener { promise.resolve(it) }
        .addOnFailureListener { reject(promise, "MODEL_STATUS", "Could not verify the installed language pack.", it) }
    }
    AsyncFunction("download") { repair: Boolean, promise: Promise -> changeModel(repair, promise) }
    AsyncFunction("translate") { text: String, promise: Promise ->
      val allowed = synchronized(lock) {
        if (destroyed || changing) false else { active++; true }
      }
      if (!allowed) {
        promise.reject("MODEL_BUSY", "Wait for the language pack to finish updating.", null)
        return@AsyncFunction
      }
      fun finish() { synchronized(lock) { active-- } }
      fun fail(error: Exception) {
        finish()
        reject(promise, "TRANSLATE_FAILED", "Could not translate this text. Check or reinstall the pack in Library.", error)
      }
      manager.isModelDownloaded(model).addOnSuccessListener { ready ->
        if (!ready) {
          finish()
          promise.reject("MODEL_MISSING", "Download the Persian language pack in Library while online.", null)
        } else {
          try {
            translator().translate(text).addOnSuccessListener { finish(); promise.resolve(it) }
              .addOnFailureListener(::fail)
          } catch (error: Exception) { fail(error) }
        }
      }.addOnFailureListener(::fail)
    }
    OnDestroy { synchronized(lock) { destroyed = true; client?.close(); client = null } }
  }
}
