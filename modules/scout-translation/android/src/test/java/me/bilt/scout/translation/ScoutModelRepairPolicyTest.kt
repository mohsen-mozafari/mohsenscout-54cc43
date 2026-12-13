package me.bilt.scout.translation

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ScoutModelRepairPolicyTest {
  @Test
  fun workingModelIsKeptWithoutDeletionEvenWhenOffline() {
    val verification = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = true,
        translatedSample = "سلام",
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.HEALTHY, verification)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = false,
      verification = verification,
    )
    assertEquals(ScoutModelRepairPolicy.RepairAction.KeepInstalled, decision)
  }

  @Test
  fun genuinelyCorruptModelTriggersDeleteAndRedownloadWhenOnline() {
    val hashMismatch = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = ScoutModelRepairPolicy.MLKIT_MODEL_HASH_MISMATCH,
        errorMessage = "Model hash mismatch",
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL, hashMismatch)

    val dataLoss = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = ScoutModelRepairPolicy.MLKIT_DATA_LOSS,
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL, dataLoss)

    val blankOutput = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = true,
        translatedSample = "   ",
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL, blankOutput)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = hashMismatch,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_MODEL_HASH_MISMATCH,
    )
    assertEquals(ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload, decision)
  }

  @Test
  fun mlKitUnavailablePreservesInstalledModel() {
    val verification = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = ScoutModelRepairPolicy.MLKIT_UNAVAILABLE,
        errorMessage = "Service unavailable",
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.TRANSIENT_OR_ENV_FAILURE, verification)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = verification,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_UNAVAILABLE,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals("MLKIT_UNAVAILABLE", (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code)
  }

  @Test
  fun timeoutPreservesInstalledModel() {
    val verification = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = ScoutModelRepairPolicy.MLKIT_DEADLINE_EXCEEDED,
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.TRANSIENT_OR_ENV_FAILURE, verification)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = verification,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_DEADLINE_EXCEEDED,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals("MLKIT_TIMEOUT", (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code)
  }

  @Test
  fun networkFailurePreservesInstalledModel() {
    val verification = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = ScoutModelRepairPolicy.MLKIT_NETWORK_ERROR,
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.TRANSIENT_OR_ENV_FAILURE, verification)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = verification,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_NETWORK_ERROR,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals("MLKIT_NETWORK", (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code)
  }

  @Test
  fun playServicesUnavailablePreservesInstalledModel() {
    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = false,
      playServicesStatusCode = 2,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals(
      "PLAY_SERVICES_UNAVAILABLE",
      (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code,
    )
  }

  @Test
  fun noInternetDuringCorruptModelRepairPreservesModelInsteadOfDeleting() {
    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = false,
      verification = ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_MODEL_HASH_MISMATCH,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals("OFFLINE", (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code)
  }

  @Test
  fun downloadFailureAfterConfirmedCorruptModelDoesNotReportReady() {
    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = ScoutModelRepairPolicy.VerificationOutcome.CORRUPT_MODEL,
      verificationMlKitCode = ScoutModelRepairPolicy.MLKIT_MODEL_HASH_MISMATCH,
    )
    assertEquals(ScoutModelRepairPolicy.RepairAction.DeleteAndRedownload, decision)

    // After deleting the corrupt model, if the subsequent re-download fails (modelInstalled = false),
    // a follow-up check must NOT report KeepInstalled.
    val postFailureDecision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = false,
      explicitRepair = false,
      hasInternet = true,
      verification = null,
      verificationMlKitCode = null,
    )
    assertEquals(ScoutModelRepairPolicy.RepairAction.DownloadFresh, postFailureDecision)
    assertNotEquals(ScoutModelRepairPolicy.RepairAction.KeepInstalled, postFailureDecision)
  }

  @Test
  fun unclassifiedErrorPreservesInstalledModel() {
    val verification = ScoutModelRepairPolicy.classifyVerification(
      ScoutModelRepairPolicy.VerificationInput(
        succeeded = false,
        mlKitErrorCode = null,
        errorMessage = "Binder transaction failed",
      )
    )
    assertEquals(ScoutModelRepairPolicy.VerificationOutcome.TRANSIENT_OR_ENV_FAILURE, verification)

    val decision = ScoutModelRepairPolicy.decideRepair(
      playServicesAvailable = true,
      modelInstalled = true,
      explicitRepair = true,
      hasInternet = true,
      verification = verification,
    )
    assertTrue(decision is ScoutModelRepairPolicy.RepairAction.PreserveAndFail)
    assertEquals(
      "MODEL_VERIFY_INCONCLUSIVE",
      (decision as ScoutModelRepairPolicy.RepairAction.PreserveAndFail).code,
    )
  }
}
