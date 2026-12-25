import type {
  AiProviderId,
  AiSchedulerProviderAttemptLog,
  AiSchedulerStats,
  AiSchedulerWaitEvent,
} from './gemini-types';

/**
 * Legacy default exported for backwards compatibility with callers/tests.
 * Provider-aware scheduling does NOT apply a universal 60s wait to Gemini.
 */
export const DEFAULT_AI_MIN_INTERVAL_MS = 0;

/** Conservative fallback TPM ceiling for Groq free/entry tiers when headers are absent. */
export const GROQ_CONSERVATIVE_TPM_LIMIT = 8_000;
export const GROQ_TPM_WINDOW_MS = 60_000;
export const GROQ_SAFETY_MARGIN_TOKENS = 350;

export interface AiRequestMeta {
  provider: AiProviderId;
  stage: string;
  model?: string;
  estimatedInputTokens?: number;
  completionBudgetTokens?: number;
}

export interface AiRateLimitSignal {
  limitRequests?: number;
  remainingRequests?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetRequests?: string;
  resetTokens?: string;
  retryAfterMs?: number;
  model?: string;
  errorKind?: string;
}

export interface AiUsageReport {
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  model?: string;
}

export interface AiSchedulerWaitTickInfo {
  callIndex: number;
  provider: AiProviderId;
  stage: string;
  model?: string;
  reason?: string;
  remainingMs: number;
  remainingSec: number;
  totalWaitMs: number;
}

export interface AiRequestSchedulerOptions {
  /**
   * Optional explicit interval override (primarily for tests or custom pacing).
   * When omitted, Gemini has 0ms artificial spacing (uses real 429/retryDelay backoff),
   * and Groq uses token-aware scheduling driven by headers / conservative 8K TPM fallback.
   */
  minIntervalMs?: number;
  /** Explicit per-provider minimum interval override in milliseconds. */
  providerMinIntervalsMs?: Partial<Record<AiProviderId, number>>;
  /** Groq TPM fallback limit when `x-ratelimit-limit-tokens` header has not been received yet. */
  groqTpmFallbackLimit?: number;
  /** Maximum single wait before throwing/returning if a reset window is absurdly long (default 120s). */
  maxSingleWaitMs?: number;
  now?: () => number;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
  onWaitStart?: (info: AiSchedulerWaitTickInfo) => void;
  onWaitTick?: (info: AiSchedulerWaitTickInfo) => void;
}

export interface AiRequestScheduler {
  schedule: <T>(
    meta: AiRequestMeta,
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ) => Promise<T>;
  recordRateLimit: (provider: AiProviderId, info: AiRateLimitSignal) => void;
  recordUsage: (provider: AiProviderId, usage: AiUsageReport, stage?: string) => void;
  getRemainingGroqTokenBudget: () => {
    limitTokens: number;
    remainingTokens: number;
    resetMs: number;
    fromHeaders: boolean;
  };
  getStats: () => AiSchedulerStats;
  getRemainingWaitMs: (provider?: AiProviderId) => number;
  reset: () => void;
}

export function parseDurationHeaderToMs(raw: string | undefined | null): number | undefined {
  if (!raw) return undefined;
  const clean = raw.trim();
  if (!clean) return undefined;
  // Pure numeric seconds (standard Retry-After header)
  if (/^\d+(?:\.\d+)?$/.test(clean)) {
    const secs = Number.parseFloat(clean);
    return Number.isFinite(secs) && secs >= 0 ? Math.round(secs * 1000) : undefined;
  }
  // Compound Go/Groq durations like "1m2.5s", "6.2s", "500ms", "1h2m3s"
  let totalMs = 0;
  let matched = false;
  const re = /([\d.]+)\s*(ms|h|m|s)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(clean)) !== null) {
    const val = Number.parseFloat(m[1]);
    if (!Number.isFinite(val) || val < 0) continue;
    matched = true;
    const unit = m[2].toLowerCase();
    if (unit === 'ms') totalMs += val;
    else if (unit === 's') totalMs += val * 1000;
    else if (unit === 'm') totalMs += val * 60_000;
    else if (unit === 'h') totalMs += val * 3_600_000;
  }
  return matched ? Math.round(totalMs) : undefined;
}

function makeAbortError(): Error {
  const err = new Error('عملیات زمان‌بند درخواست هوش مصنوعی متوقف شد.');
  err.name = 'AbortError';
  return err;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal?.aborted) {
    return Promise.reject(makeAbortError());
  }
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(makeAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

interface ProviderState {
  lastRequestStartMs: number | null;
  cooldownUntilMs: number;
  cooldownReason?: string;
  cooldownByModel: Map<string, { untilMs: number; reason?: string }>;
  mutexTail: Promise<void>;
  calls: number;
  waitMs: number;
  rateLimit: {
    limitRequests?: number;
    remainingRequests?: number;
    limitTokens?: number;
    remainingTokens?: number;
    resetRequests?: string;
    resetTokens?: string;
    retryAfterMs?: number;
    updatedAtMs: number;
  } | null;
  tokenLedger: Array<{ atMs: number; tokens: number; callIndex: number }>;
}

function createProviderState(): ProviderState {
  return {
    lastRequestStartMs: null,
    cooldownUntilMs: 0,
    cooldownByModel: new Map(),
    mutexTail: Promise.resolve(),
    calls: 0,
    waitMs: 0,
    rateLimit: null,
    tokenLedger: [],
  };
}

export function createAiRequestScheduler(
  options: AiRequestSchedulerOptions = {},
): AiRequestScheduler {
  const explicitGlobalMin =
    typeof options.minIntervalMs === 'number' && Number.isFinite(options.minIntervalMs)
      ? Math.max(0, options.minIntervalMs)
      : null;
  const geminiMinIntervalMs = Math.max(
    0,
    options.providerMinIntervalsMs?.gemini ?? explicitGlobalMin ?? 0,
  );
  const groqMinIntervalMs = Math.max(
    0,
    options.providerMinIntervalsMs?.groq ?? explicitGlobalMin ?? 0,
  );
  const groqTpmFallbackLimit = Math.max(
    1_000,
    options.groqTpmFallbackLimit ?? GROQ_CONSERVATIVE_TPM_LIMIT,
  );
  const maxSingleWaitMs = Math.max(5_000, options.maxSingleWaitMs ?? 120_000);
  const nowFn = options.now ?? (() => Date.now());
  const sleepFn = options.sleep ?? abortableSleep;

  const states: Record<AiProviderId, ProviderState> = {
    gemini: createProviderState(),
    groq: createProviderState(),
  };

  let totalScheduledCalls = 0;
  let totalWaitMs = 0;
  let totalTokensEstimated = 0;
  const waitEvents: AiSchedulerWaitEvent[] = [];
  const attemptLogs: AiSchedulerProviderAttemptLog[] = [];

  const getMinInterval = (provider: AiProviderId) =>
    provider === 'groq' ? groqMinIntervalMs : geminiMinIntervalMs;

  const pruneGroqLedger = (nowMs: number) => {
    const cutoff = nowMs - GROQ_TPM_WINDOW_MS;
    const ledger = states.groq.tokenLedger;
    while (ledger.length > 0 && ledger[0].atMs <= cutoff) {
      ledger.shift();
    }
  };

  const getRemainingGroqTokenBudget = () => {
    const nowMs = nowFn();
    const st = states.groq;
    pruneGroqLedger(nowMs);
    const ledgerUsed = st.tokenLedger.reduce((sum, entry) => sum + entry.tokens, 0);
    const headerLimit = st.rateLimit?.limitTokens;
    const limitTokens =
      typeof headerLimit === 'number' && headerLimit > 0 ? headerLimit : groqTpmFallbackLimit;

    if (
      st.rateLimit &&
      typeof st.rateLimit.remainingTokens === 'number'
    ) {
      const resetMs = parseDurationHeaderToMs(st.rateLimit.resetTokens) ?? 0;
      const elapsedSinceHeader = Math.max(0, nowMs - st.rateLimit.updatedAtMs);
      if (elapsedSinceHeader < Math.max(resetMs, 5_000)) {
        const remainingResetMs = Math.max(0, resetMs - elapsedSinceHeader);
        return {
          limitTokens,
          remainingTokens: Math.max(0, st.rateLimit.remainingTokens),
          resetMs: remainingResetMs,
          fromHeaders: true,
        };
      }
    }

    const oldest = st.tokenLedger[0];
    const resetMs = oldest ? Math.max(0, oldest.atMs + GROQ_TPM_WINDOW_MS - nowMs) : 0;
    return {
      limitTokens,
      remainingTokens: Math.max(0, limitTokens - ledgerUsed),
      resetMs,
      fromHeaders: typeof headerLimit === 'number' && headerLimit > 0,
    };
  };

  const computeRequiredWait = (
    provider: AiProviderId,
    meta?: AiRequestMeta,
    nowMs = nowFn(),
  ): { waitMs: number; reason?: string } => {
    const st = states[provider];
    let waitMs = 0;
    let reason: string | undefined;

    // 1. Optional explicit per-provider min interval (default 0ms for Gemini)
    const minInterval = getMinInterval(provider);
    if (st.lastRequestStartMs !== null && minInterval > 0) {
      const intervalWait = Math.max(0, minInterval - Math.max(0, nowMs - st.lastRequestStartMs));
      if (intervalWait > waitMs) {
        waitMs = intervalWait;
        reason = 'provider_min_interval';
      }
    }

    // 2. Real server-returned cooldown (429 / Retry-After / reset headers)
    if (st.cooldownUntilMs > nowMs) {
      const cd = st.cooldownUntilMs - nowMs;
      if (cd > waitMs) {
        waitMs = cd;
        reason = st.cooldownReason ?? 'rate_limit_cooldown';
      }
    }
    if (meta?.model) {
      const modelCd = st.cooldownByModel.get(meta.model);
      if (modelCd && modelCd.untilMs > nowMs) {
        const cd = modelCd.untilMs - nowMs;
        if (cd > waitMs) {
          waitMs = cd;
          reason = modelCd.reason ?? 'model_cooldown';
        }
      }
    }

    // 3. Groq header-driven request limit pacing
    if (
      provider === 'groq' &&
      st.rateLimit &&
      typeof st.rateLimit.remainingRequests === 'number' &&
      st.rateLimit.remainingRequests <= 0
    ) {
      const reqResetMs =
        parseDurationHeaderToMs(st.rateLimit.resetRequests) ??
        st.rateLimit.retryAfterMs ??
        10_000;
      const elapsed = Math.max(0, nowMs - st.rateLimit.updatedAtMs);
      const rem = Math.max(0, reqResetMs - elapsed);
      if (rem > waitMs) {
        waitMs = rem;
        reason = 'groq_rpm_reset';
      }
    }

    // 4. Groq token-aware TPM pacing (uses real headers or conservative 8K TPM fallback)
    if (provider === 'groq' && meta) {
      const neededTokens =
        Math.max(0, meta.estimatedInputTokens ?? 0) +
        Math.max(0, meta.completionBudgetTokens ?? 0);
      if (neededTokens > 0) {
        const budget = getRemainingGroqTokenBudget();
        // Only pace when the request itself could fit inside the bucket once reset
        // (oversized requests are rejected/compacted by the preflight token budget guard).
        if (neededTokens <= budget.limitTokens && neededTokens > budget.remainingTokens) {
          let tokenWaitMs = budget.resetMs;
          if (tokenWaitMs <= 0 && !budget.fromHeaders) {
            pruneGroqLedger(nowMs);
            let freed = 0;
            for (const entry of st.tokenLedger) {
              freed += entry.tokens;
              if (budget.remainingTokens + freed >= neededTokens) {
                tokenWaitMs = Math.max(0, entry.atMs + GROQ_TPM_WINDOW_MS - nowMs);
                break;
              }
            }
          }
          if (tokenWaitMs <= 0) {
            tokenWaitMs = Math.min(15_000, Math.round((neededTokens / budget.limitTokens) * 60_000));
          }
          if (tokenWaitMs > waitMs) {
            waitMs = tokenWaitMs;
            reason = budget.fromHeaders ? 'groq_tpm_header_wait' : 'groq_tpm_estimate_wait';
          }
        }
      }
    }

    return { waitMs: Math.min(maxSingleWaitMs, Math.max(0, Math.round(waitMs))), reason };
  };

  const getRemainingWaitMs = (provider?: AiProviderId): number => {
    if (provider) return computeRequiredWait(provider).waitMs;
    return Math.max(computeRequiredWait('gemini').waitMs, computeRequiredWait('groq').waitMs);
  };

  const recordRateLimit = (provider: AiProviderId, info: AiRateLimitSignal) => {
    const nowMs = nowFn();
    const st = states[provider];
    const prev = st.rateLimit;
    st.rateLimit = {
      limitRequests: info.limitRequests ?? prev?.limitRequests,
      remainingRequests: info.remainingRequests ?? prev?.remainingRequests,
      limitTokens: info.limitTokens ?? prev?.limitTokens,
      remainingTokens: info.remainingTokens ?? prev?.remainingTokens,
      resetRequests: info.resetRequests ?? prev?.resetRequests,
      resetTokens: info.resetTokens ?? prev?.resetTokens,
      retryAfterMs: info.retryAfterMs ?? prev?.retryAfterMs,
      updatedAtMs: nowMs,
    };

    const explicitDelay =
      typeof info.retryAfterMs === 'number' && info.retryAfterMs > 0
        ? Math.min(maxSingleWaitMs, info.retryAfterMs)
        : 0;
    const isThrottled =
      info.errorKind === 'rate_limit' ||
      info.errorKind === 'tpm_exceeded' ||
      explicitDelay > 0 ||
      info.remainingRequests === 0;

    if (isThrottled && explicitDelay > 0) {
      const until = nowMs + explicitDelay;
      if (info.model && provider === 'gemini') {
        st.cooldownByModel.set(info.model, {
          untilMs: Math.max(st.cooldownByModel.get(info.model)?.untilMs ?? 0, until),
          reason: info.errorKind ?? 'rate_limit',
        });
      } else {
        st.cooldownUntilMs = Math.max(st.cooldownUntilMs, until);
        st.cooldownReason = info.errorKind ?? 'retry_after';
      }
    }
  };

  const recordUsage = (provider: AiProviderId, usage: AiUsageReport, stage?: string) => {
    const total =
      typeof usage.totalTokens === 'number' && usage.totalTokens > 0
        ? usage.totalTokens
        : (usage.promptTokens ?? 0) + (usage.completionTokens ?? 0);
    if (provider === 'groq' && total > 0) {
      const st = states.groq;
      const last = st.tokenLedger[st.tokenLedger.length - 1];
      if (last && (!stage || attemptLogs[attemptLogs.length - 1]?.stage === stage)) {
        last.tokens = Math.max(0, total);
      } else {
        st.tokenLedger.push({ atMs: nowFn(), tokens: total, callIndex: totalScheduledCalls });
      }
    }
    let lastLog: AiSchedulerProviderAttemptLog | undefined;
    for (let i = attemptLogs.length - 1; i >= 0; i -= 1) {
      const entry = attemptLogs[i];
      if (entry && entry.provider === provider && (!stage || entry.stage === stage)) {
        lastLog = entry;
        break;
      }
    }
    if (lastLog) {
      if (typeof usage.promptTokens === 'number') lastLog.actualPromptTokens = usage.promptTokens;
      if (typeof usage.completionTokens === 'number') {
        lastLog.actualCompletionTokens = usage.completionTokens;
      }
      if (usage.model && !lastLog.model) lastLog.model = usage.model;
    }
  };

  const runSleepLoop = async (
    initialWaitMs: number,
    callIndex: number,
    meta: AiRequestMeta,
    reason: string | undefined,
    signal?: AbortSignal,
  ): Promise<void> => {
    let remaining = initialWaitMs;
    const initialInfo: AiSchedulerWaitTickInfo = {
      callIndex,
      provider: meta.provider,
      stage: meta.stage,
      model: meta.model,
      reason,
      remainingMs: remaining,
      remainingSec: Math.max(1, Math.ceil(remaining / 1000)),
      totalWaitMs: initialWaitMs,
    };
    options.onWaitStart?.(initialInfo);
    options.onWaitTick?.(initialInfo);

    while (remaining > 0) {
      if (signal?.aborted) {
        throw makeAbortError();
      }
      const chunk = Math.min(1000, remaining);
      await sleepFn(chunk, signal);
      remaining = Math.max(0, remaining - chunk);
      if (remaining > 0) {
        options.onWaitTick?.({
          callIndex,
          provider: meta.provider,
          stage: meta.stage,
          model: meta.model,
          reason,
          remainingMs: remaining,
          remainingSec: Math.ceil(remaining / 1000),
          totalWaitMs: initialWaitMs,
        });
      }
    }
  };

  const schedule = <T>(
    meta: AiRequestMeta,
    fn: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> => {
    const provider: AiProviderId = meta.provider === 'groq' ? 'groq' : 'gemini';
    const st = states[provider];

    // Independent per-provider queue so Gemini and Groq NEVER serialize or block each other.
    const queued = st.mutexTail.then(async () => {
      if (signal?.aborted) {
        throw makeAbortError();
      }
      const callIndex = totalScheduledCalls + 1;
      const beforeStartNow = nowFn();
      const { waitMs: waitNeededMs, reason: waitReason } = computeRequiredWait(
        provider,
        meta,
        beforeStartNow,
      );
      const elapsedBeforeWait =
        st.lastRequestStartMs === null ? 0 : Math.max(0, beforeStartNow - st.lastRequestStartMs);

      const estInput = Math.max(0, meta.estimatedInputTokens ?? 0);
      const compBudget = Math.max(0, meta.completionBudgetTokens ?? 0);
      totalTokensEstimated += estInput + compBudget;

      if (waitNeededMs > 0) {
        totalWaitMs += waitNeededMs;
        st.waitMs += waitNeededMs;
        waitEvents.push({
          callIndex,
          provider,
          model: meta.model,
          stage: meta.stage,
          waitedMs: waitNeededMs,
          waitMs: waitNeededMs,
          reason: waitReason,
          waitedAt: new Date(beforeStartNow).toISOString(),
          elapsedSincePrevStartMs: elapsedBeforeWait,
          estimatedInputTokens: estInput || undefined,
          completionBudgetTokens: compBudget || undefined,
          remainingTokens: st.rateLimit?.remainingTokens,
          resetTokens: st.rateLimit?.resetTokens,
        });
        await runSleepLoop(waitNeededMs, callIndex, meta, waitReason, signal);
      }

      if (signal?.aborted) {
        throw makeAbortError();
      }

      const startNow = nowFn();
      totalScheduledCalls = Math.max(totalScheduledCalls + 1, callIndex);
      st.calls += 1;
      st.lastRequestStartMs = startNow;

      if (provider === 'groq' && estInput + compBudget > 0) {
        pruneGroqLedger(startNow);
        st.tokenLedger.push({
          atMs: startNow,
          tokens: estInput + compBudget,
          callIndex,
        });
      }

      const attemptLog: AiSchedulerProviderAttemptLog = {
        callIndex,
        provider,
        model: meta.model,
        stage: meta.stage,
        estimatedInputTokens: estInput,
        completionBudgetTokens: compBudget,
        remainingTokens: st.rateLimit?.remainingTokens,
        remainingRequests: st.rateLimit?.remainingRequests,
        resetTokens: st.rateLimit?.resetTokens,
        resetRequests: st.rateLimit?.resetRequests,
        waitedMs: waitNeededMs,
        waitReason,
        timestamp: new Date(startNow).toISOString(),
      };
      attemptLogs.push(attemptLog);
      if (attemptLogs.length > 40) attemptLogs.shift();

      try {
        const res = await fn();
        attemptLog.remainingTokens = st.rateLimit?.remainingTokens;
        attemptLog.remainingRequests = st.rateLimit?.remainingRequests;
        attemptLog.resetTokens = st.rateLimit?.resetTokens;
        attemptLog.resetRequests = st.rateLimit?.resetRequests;
        return res;
      } catch (err) {
        const kind =
          err && typeof err === 'object' && 'kind' in err && typeof err.kind === 'string'
            ? err.kind
            : err instanceof Error
              ? err.name
              : 'unknown';
        attemptLog.errorKind = kind;
        throw err;
      }
    });

    st.mutexTail = queued.then(
      () => undefined,
      () => undefined,
    );

    return queued;
  };

  return {
    schedule,
    recordRateLimit,
    recordUsage,
    getRemainingGroqTokenBudget,
    getRemainingWaitMs,
    getStats: () => {
      const rateLimitsByProvider: AiSchedulerStats['rateLimitsByProvider'] = {};
      if (states.gemini.rateLimit) {
        const { updatedAtMs: _u, ...rest } = states.gemini.rateLimit;
        rateLimitsByProvider.gemini = rest;
      }
      if (states.groq.rateLimit) {
        const { updatedAtMs: _u, ...rest } = states.groq.rateLimit;
        rateLimitsByProvider.groq = rest;
      }
      return {
        minIntervalMs: explicitGlobalMin ?? 0,
        totalScheduledCalls,
        totalRequests: totalScheduledCalls,
        totalWaitMs,
        waitsCount: waitEvents.length,
        totalTokensEstimated,
        callsByProvider: {
          gemini: states.gemini.calls,
          groq: states.groq.calls,
        },
        waitMsByProvider: {
          gemini: states.gemini.waitMs,
          groq: states.groq.waitMs,
        },
        waitEvents: waitEvents.map((e) => ({ ...e })),
        attemptLogs: attemptLogs.map((l) => ({ ...l })),
        ...(Object.keys(rateLimitsByProvider).length > 0 ? { rateLimitsByProvider } : {}),
      };
    },
    reset: () => {
      states.gemini = createProviderState();
      states.groq = createProviderState();
      totalScheduledCalls = 0;
      totalWaitMs = 0;
      totalTokensEstimated = 0;
      waitEvents.length = 0;
      attemptLogs.length = 0;
    },
  };
}
