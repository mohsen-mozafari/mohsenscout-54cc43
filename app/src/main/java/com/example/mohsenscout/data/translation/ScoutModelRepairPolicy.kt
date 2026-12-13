package com.example.mohsenscout.data.translation

/**
 * Pure, deterministic policy for classifying ML Kit model verification outcomes
 * and deciding whether an installed Persian translation model may be deleted
 * during an explicit user-initiated repair.
 */
object ScoutModelRepairPolicy {
    const val MLKIT_CANCELLED = 1
    const val MLKIT_UNKNOWN = 2
    const val MLKIT_DEADLINE_EXCEEDED = 4
    const val MLKIT_NOT_FOUND = 5
    const val MLKIT_RESOURCE_EXHAUSTED = 8
    const val MLKIT_ABORTED = 10
    const val MLKIT_INTERNAL = 13
    const val MLKIT_UNAVAILABLE = 14
    const val MLKIT_DATA_LOSS = 15
    const val MLKIT_NETWORK_ERROR = 17
    const val MLKIT_MODEL_INCOMPATIBLE_WITH_TFLITE = 100
    const val MLKIT_NOT_ENOUGH_SPACE = 101
    const val MLKIT_MODEL_HASH_MISMATCH = 102

    enum class VerificationOutcome {
        HEALTHY,
        CORRUPT_MODEL,
        TRANSIENT_OR_ENV_FAILURE,
    }

    data class VerificationInput(
        val succeeded: Boolean,
        val translatedSample: String? = null,
        val mlKitErrorCode: Int? = null,
        val errorMessage: String? = null,
    )

    sealed class RepairAction {
        object KeepInstalled : RepairAction()
        object DownloadFresh : RepairAction()
        object DeleteAndRedownload : RepairAction()
        data class PreserveAndFail(val code: String, val message: String) : RepairAction()
    }

    fun classifyVerification(input: VerificationInput): VerificationOutcome {
        if (input.succeeded) {
            return if (!input.translatedSample.isNullOrBlank()) {
                VerificationOutcome.HEALTHY
            } else {
                VerificationOutcome.CORRUPT_MODEL
            }
        }

        val code = input.mlKitErrorCode
        if (code != null) {
            return when (code) {
                MLKIT_MODEL_HASH_MISMATCH,
                MLKIT_MODEL_INCOMPATIBLE_WITH_TFLITE,
                MLKIT_DATA_LOSS,
                MLKIT_NOT_FOUND -> VerificationOutcome.CORRUPT_MODEL

                MLKIT_UNAVAILABLE,
                MLKIT_DEADLINE_EXCEEDED,
                MLKIT_RESOURCE_EXHAUSTED,
                MLKIT_NOT_ENOUGH_SPACE,
                MLKIT_NETWORK_ERROR,
                MLKIT_CANCELLED,
                MLKIT_ABORTED,
                MLKIT_INTERNAL,
                MLKIT_UNKNOWN -> VerificationOutcome.TRANSIENT_OR_ENV_FAILURE

                else -> VerificationOutcome.TRANSIENT_OR_ENV_FAILURE
            }
        }

        val msg = input.errorMessage?.lowercase() ?: ""
        val indicatesFileCorruption =
            msg.contains("hash mismatch") ||
                msg.contains("corrupt") ||
                msg.contains("checksum") ||
                msg.contains("model file not found") ||
                msg.contains("invalid model")

        return if (indicatesFileCorruption) {
            VerificationOutcome.CORRUPT_MODEL
        } else {
            VerificationOutcome.TRANSIENT_OR_ENV_FAILURE
        }
    }

    fun decideRepair(
        playServicesAvailable: Boolean,
        playServicesStatusCode: Int = 0,
        modelInstalled: Boolean,
        explicitRepair: Boolean,
        hasInternet: Boolean,
        verification: VerificationOutcome? = null,
        verificationMlKitCode: Int? = null,
    ): RepairAction {
        if (!playServicesAvailable) {
            return RepairAction.PreserveAndFail(
                code = "PLAY_SERVICES_UNAVAILABLE",
                message =
                    "Google Play Services is unavailable or outdated on this device (code $playServicesStatusCode). " +
                        "Your installed offline pack was preserved; update Play Services or use Auto / Online translation.",
            )
        }

        if (modelInstalled && !explicitRepair) {
            return RepairAction.KeepInstalled
        }

        if (!modelInstalled) {
            if (!hasInternet) {
                return RepairAction.PreserveAndFail(
                    code = "OFFLINE",
                    message = "Connect to the internet to download the offline Persian pack.",
                )
            }
            return RepairAction.DownloadFresh
        }

        return when (verification) {
            VerificationOutcome.HEALTHY -> RepairAction.KeepInstalled
            VerificationOutcome.CORRUPT_MODEL -> {
                if (!hasInternet) {
                    RepairAction.PreserveAndFail(
                        code = "OFFLINE",
                        message =
                            "The offline Persian pack appears damaged, but you are offline. " +
                                "Connect to the internet before repairing so it can be re-downloaded safely.",
                    )
                } else {
                    RepairAction.DeleteAndRedownload
                }
            }
            VerificationOutcome.TRANSIENT_OR_ENV_FAILURE, null -> {
                val (code, detail) = describePreservedVerificationError(verificationMlKitCode)
                RepairAction.PreserveAndFail(code, detail)
            }
        }
    }

    fun describePreservedVerificationError(mlKitErrorCode: Int?): Pair<String, String> =
        when (mlKitErrorCode) {
            MLKIT_UNAVAILABLE ->
                "MLKIT_UNAVAILABLE" to
                    "Google ML Kit is temporarily unavailable. Your installed offline Persian pack was kept intact; try again later or use Auto / Online mode."
            MLKIT_DEADLINE_EXCEEDED ->
                "MLKIT_TIMEOUT" to
                    "Verification of the offline Persian pack timed out. Your installed pack was kept intact; try again."
            MLKIT_NOT_ENOUGH_SPACE ->
                "NO_SPACE" to
                    "Not enough free storage to verify or repair the offline Persian pack. Your installed pack was kept intact."
            MLKIT_NETWORK_ERROR ->
                "MLKIT_NETWORK" to
                    "A network error interrupted repair verification. Your installed offline Persian pack was kept intact."
            MLKIT_RESOURCE_EXHAUSTED ->
                "MLKIT_BUSY" to
                    "Device resources are temporarily busy. Your installed offline Persian pack was kept intact; try again shortly."
            else ->
                "MODEL_VERIFY_INCONCLUSIVE" to
                    "Could not verify whether the offline Persian pack is damaged because of a temporary error. Your installed pack was kept intact."
        }
}
