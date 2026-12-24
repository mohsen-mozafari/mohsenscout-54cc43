import { todayKey } from './research-utils';

/**
 * Pure, runtime-agnostic Gemini free-tier quota ledger, sliding-window RPM pacer,
 * task-tier model router, and bounded TTL tool-result cache.
 *
 * Patterns adapted from MIT open-source AI gateway / free-tier rate-limiter designs
 * (per-day exhaustion ledger, sliding-window RPM cooldown, task-tier routing, TTL memoization).
 * Zero React Native / Expo imports so unit tests run directly in Node.
 */

export type GeminiTaskTier = 'light' | 'balanced';

export type GeminiFunctionCallingCapability = 'supported' | 'unsupported';

export interface GeminiCapabilityEntry {
  status: GeminiFunctionCallingCapability;
  checkedAtMs: number;
  expiresAtMs: number;
}

export interface SerializedQuotaLedger {
  day: string;
  exhaustedDailyModels: string[];
  unavailableModelsToday?: string[];
  cooldownUntilMs: Record<string, number>;
  functionCallingCapabilities?: Record<string, GeminiCapabilityEntry>;
  lastWorkingModel?: string;
}

const FUNCTION_CALLING_CAPABILITY_TTL_MS = 24 * 60 * 60_000;

const SLIDING_WINDOW_MS = 60_000;

export class GeminiQuotaLedger {
  private day: string;
  private exhaustedDaily = new Set<string>();
  private unavailableToday = new Set<string>();
  private cooldownUntil = new Map<string, number>();
  private requestHistory = new Map<string, number[]>();
  private functionCallingCapabilities = new Map<string, GeminiCapabilityEntry>();
  private lastWorkingModel?: string;

  constructor(now = Date.now()) {
    this.day = todayKey(now);
  }

  private ensureCurrentDay(now = Date.now()): void {
    const current = todayKey(now);
    if (current !== this.day) {
      this.day = current;
      this.exhaustedDaily.clear();
      this.unavailableToday.clear();
      this.cooldownUntil.clear();
      this.requestHistory.clear();
    }
  }

  isModelExhaustedToday(model: string, now = Date.now()): boolean {
    this.ensureCurrentDay(now);
    return this.exhaustedDaily.has(model);
  }

  markModelExhaustedToday(model: string, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (model) this.exhaustedDaily.add(model);
  }

  getExhaustedModels(now = Date.now()): string[] {
    this.ensureCurrentDay(now);
    return [...this.exhaustedDaily];
  }

  isModelUnavailableToday(model: string, now = Date.now()): boolean {
    this.ensureCurrentDay(now);
    return this.unavailableToday.has(model);
  }

  markModelUnavailableToday(model: string, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (model) this.unavailableToday.add(model);
  }

  getUnavailableModels(now = Date.now()): string[] {
    this.ensureCurrentDay(now);
    return [...this.unavailableToday];
  }

  clearUnavailableModels(now = Date.now()): void {
    this.ensureCurrentDay(now);
    this.unavailableToday.clear();
  }

  getFunctionCallingCapability(
    model: string,
    now = Date.now(),
  ): GeminiFunctionCallingCapability | undefined {
    if (!model) return undefined;
    const entry = this.functionCallingCapabilities.get(model);
    if (!entry) return undefined;
    if (entry.expiresAtMs <= now) {
      this.functionCallingCapabilities.delete(model);
      return undefined;
    }
    return entry.status;
  }

  setFunctionCallingCapability(
    model: string,
    status: GeminiFunctionCallingCapability,
    now = Date.now(),
    ttlMs: number = FUNCTION_CALLING_CAPABILITY_TTL_MS,
  ): void {
    if (!model) return;
    const safeTtl = Math.max(60_000, Math.min(7 * 24 * 60 * 60_000, Math.round(ttlMs)));
    this.functionCallingCapabilities.set(model, {
      status,
      checkedAtMs: now,
      expiresAtMs: now + safeTtl,
    });
  }

  clearFunctionCallingCapabilities(): void {
    this.functionCallingCapabilities.clear();
  }

  getModelCooldownMs(model: string, now = Date.now()): number {
    this.ensureCurrentDay(now);
    const until = this.cooldownUntil.get(model) ?? 0;
    if (until <= now) {
      if (until > 0) this.cooldownUntil.delete(model);
      return 0;
    }
    return until - now;
  }

  markModelCooldown(model: string, durationMs: number, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (!model) return;
    const safeMs = Math.max(0, Math.min(10 * 60_000, Math.round(durationMs)));
    if (safeMs <= 0) return;
    const until = now + safeMs;
    const prev = this.cooldownUntil.get(model) ?? 0;
    if (until > prev) this.cooldownUntil.set(model, until);
  }

  clearModelCooldown(model: string, now = Date.now()): void {
    this.ensureCurrentDay(now);
    this.cooldownUntil.delete(model);
  }

  recordModelRequest(model: string, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (!model) return;
    const cutoff = now - SLIDING_WINDOW_MS;
    const prev = this.requestHistory.get(model) ?? [];
    const pruned = prev.filter((ts) => ts > cutoff);
    pruned.push(now);
    this.requestHistory.set(model, pruned);
  }

  getRequestsInLastMinute(model: string, now = Date.now()): number {
    this.ensureCurrentDay(now);
    const cutoff = now - SLIDING_WINDOW_MS;
    const prev = this.requestHistory.get(model);
    if (!prev || prev.length === 0) return 0;
    const pruned = prev.filter((ts) => ts > cutoff);
    this.requestHistory.set(model, pruned);
    return pruned.length;
  }

  /**
   * Computes a conservative delay before calling `model` again based on a sliding 60s window
   * and minimum spacing between calls (clamped to keep UX responsive).
   */
  getRecommendedWaitMs(
    model: string,
    options?: { minSpacingMs?: number; maxRequestsPerMinute?: number; maxWaitMs?: number },
    now = Date.now(),
  ): number {
    this.ensureCurrentDay(now);
    const minSpacingMs = options?.minSpacingMs ?? 1200;
    const maxRpm = options?.maxRequestsPerMinute ?? 8;
    const maxWaitMs = options?.maxWaitMs ?? 4000;

    const cutoff = now - SLIDING_WINDOW_MS;
    const history = (this.requestHistory.get(model) ?? []).filter((ts) => ts > cutoff);
    this.requestHistory.set(model, history);
    if (history.length === 0) return 0;

    let waitMs = 0;
    const lastTs = history[history.length - 1];
    if (lastTs !== undefined && now - lastTs < minSpacingMs) {
      waitMs = Math.max(waitMs, minSpacingMs - (now - lastTs));
    }
    if (history.length >= maxRpm) {
      const oldestInWindow = history[0];
      if (oldestInWindow !== undefined) {
        waitMs = Math.max(waitMs, oldestInWindow + SLIDING_WINDOW_MS - now);
      }
    }
    return Math.min(maxWaitMs, Math.max(0, Math.round(waitMs)));
  }

  getLastWorkingModel(now = Date.now()): string | undefined {
    this.ensureCurrentDay(now);
    if (
      this.lastWorkingModel &&
      (this.exhaustedDaily.has(this.lastWorkingModel) ||
        this.unavailableToday.has(this.lastWorkingModel))
    ) {
      return undefined;
    }
    return this.lastWorkingModel;
  }

  setLastWorkingModel(model: string, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (model) this.lastWorkingModel = model;
  }

  reset(now = Date.now()): void {
    this.day = todayKey(now);
    this.exhaustedDaily.clear();
    this.unavailableToday.clear();
    this.cooldownUntil.clear();
    this.requestHistory.clear();
    this.functionCallingCapabilities.clear();
    this.lastWorkingModel = undefined;
  }

  serialize(now = Date.now()): SerializedQuotaLedger {
    this.ensureCurrentDay(now);
    const cooldownUntilMs: Record<string, number> = {};
    for (const [m, until] of this.cooldownUntil.entries()) {
      if (until > now) cooldownUntilMs[m] = until;
    }
    const functionCallingCapabilities: Record<string, GeminiCapabilityEntry> = {};
    for (const [m, entry] of this.functionCallingCapabilities.entries()) {
      if (entry.expiresAtMs > now) functionCallingCapabilities[m] = entry;
    }
    return {
      day: this.day,
      exhaustedDailyModels: [...this.exhaustedDaily],
      unavailableModelsToday: [...this.unavailableToday],
      cooldownUntilMs,
      functionCallingCapabilities,
      lastWorkingModel: this.lastWorkingModel,
    };
  }

  hydrate(raw: Partial<SerializedQuotaLedger> | null | undefined, now = Date.now()): void {
    this.ensureCurrentDay(now);
    if (raw?.functionCallingCapabilities && typeof raw.functionCallingCapabilities === 'object') {
      for (const [m, entry] of Object.entries(raw.functionCallingCapabilities)) {
        if (
          m &&
          entry &&
          (entry.status === 'supported' || entry.status === 'unsupported') &&
          typeof entry.expiresAtMs === 'number' &&
          Number.isFinite(entry.expiresAtMs) &&
          entry.expiresAtMs > now
        ) {
          this.functionCallingCapabilities.set(m, entry);
        }
      }
    }
    if (!raw || raw.day !== this.day) return;
    if (Array.isArray(raw.exhaustedDailyModels)) {
      for (const m of raw.exhaustedDailyModels) {
        if (typeof m === 'string' && m.trim()) this.exhaustedDaily.add(m.trim());
      }
    }
    if (Array.isArray(raw.unavailableModelsToday)) {
      for (const m of raw.unavailableModelsToday) {
        if (typeof m === 'string' && m.trim()) this.unavailableToday.add(m.trim());
      }
    }
    if (raw.cooldownUntilMs && typeof raw.cooldownUntilMs === 'object') {
      for (const [m, until] of Object.entries(raw.cooldownUntilMs)) {
        if (typeof until === 'number' && Number.isFinite(until) && until > now) {
          this.cooldownUntil.set(m, until);
        }
      }
    }
    if (typeof raw.lastWorkingModel === 'string' && raw.lastWorkingModel.trim()) {
      this.lastWorkingModel = raw.lastWorkingModel.trim();
    }
  }
}

const defaultLedger = new GeminiQuotaLedger();

export function getGlobalGeminiQuotaLedger(): GeminiQuotaLedger {
  return defaultLedger;
}

export function resetGlobalGeminiQuotaLedger(now = Date.now()): void {
  defaultLedger.reset(now);
}

/**
 * Computes light-task priority (higher = preferred for low-cost planning & JSON repair).
 * Free-tier Flash-Lite / Flash models typically have significantly higher RPD limits
 * than frontier reasoning models like Helium / Hydrogen.
 */
function getLightTaskPriorityScore(rawId: string): number {
  const id = rawId.toLowerCase();
  const versionMatch = id.match(/^gemini-(\d+)(?:\.(\d+))?/);
  const major = versionMatch ? Number(versionMatch[1]) : 0;
  const minor = versionMatch && versionMatch[2] ? Number(versionMatch[2]) : 0;
  const versionScore = major * 10 + Math.min(9, minor);
  const isPreview = id.includes('preview');
  const isLite = id.includes('flash-lite') || id.includes('-lite');
  const isFlash = id.includes('flash');

  if (isLite) return 900 + versionScore * 5 - (isPreview ? 2 : 0);
  if (isFlash) return 650 + versionScore * 5 - (isPreview ? 2 : 0);
  if (id.includes('hydrogen')) return 420;
  if (id.includes('helium')) return 380;
  return 200 + versionScore;
}

/**
 * Reorders an already-filtered free-tier candidate list according to task tier:
 * - `'light'`: high-RPD Flash-Lite / Flash first (planning, JSON repair)
 * - `'balanced'`: keeps original strongest-first ordering (deep scientific audit & strategy)
 */
export function orderModelsForTaskTier(
  models: readonly string[],
  taskTier: GeminiTaskTier | undefined,
): string[] {
  if (taskTier !== 'light') return [...models];
  return [...models].sort((a, b) => {
    const diff = getLightTaskPriorityScore(b) - getLightTaskPriorityScore(a);
    return diff !== 0 ? diff : a.localeCompare(b);
  });
}

export interface TtlCache<T> {
  get: (key: string, now?: number) => T | undefined;
  set: (key: string, value: T, now?: number) => void;
  delete: (key: string) => void;
  clear: () => void;
  size: () => number;
}

/**
 * Bounded LRU-ish TTL cache for tool queries (YouTube Search, Radar, Channel Analyzer,
 * Python Scout, Live Science APIs) so multi-round loops and rapid re-runs avoid burning quota.
 */
export function createTtlCache<T>(options?: { ttlMs?: number; maxEntries?: number }): TtlCache<T> {
  const ttlMs = Math.max(1_000, options?.ttlMs ?? 15 * 60_000);
  const maxEntries = Math.max(1, options?.maxEntries ?? 48);
  const store = new Map<string, { value: T; expiresAt: number }>();

  return {
    get(key: string, now = Date.now()): T | undefined {
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= now) {
        store.delete(key);
        return undefined;
      }
      // Refresh recency
      store.delete(key);
      store.set(key, entry);
      return entry.value;
    },
    set(key: string, value: T, now = Date.now()): void {
      if (store.has(key)) store.delete(key);
      store.set(key, { value, expiresAt: now + ttlMs });
      while (store.size > maxEntries) {
        const oldestKey = store.keys().next().value;
        if (oldestKey === undefined) break;
        store.delete(oldestKey);
      }
    },
    delete(key: string): void {
      store.delete(key);
    },
    clear(): void {
      store.clear();
    },
    size(): number {
      return store.size;
    },
  };
}
