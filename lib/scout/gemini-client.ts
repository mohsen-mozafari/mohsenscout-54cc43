import {
  buildGeminiFallbackChain,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
  sortGeminiModelsByStrength,
} from './gemini-models';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TIMEOUT_MS = 45_000;

export type GeminiErrorKind =
  | 'no_key'
  | 'invalid_key'
  | 'quota_daily'
  | 'rate_limit'
  | 'model_missing'
  | 'grounding_unavailable'
  | 'timeout'
  | 'network'
  | 'server'
  | 'bad_request'
  | 'empty'
  | 'aborted';

export class GeminiApiError extends Error {
  readonly kind: GeminiErrorKind;
  readonly status?: number;
  readonly model?: string;

  constructor(
    message: string,
    kind: GeminiErrorKind,
    options?: { status?: number; model?: string },
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.kind = kind;
    this.status = options?.status;
    this.model = options?.model;
  }
}

export interface GroundedSource {
  title: string;
  url: string;
}

export interface GeminiCallOptions {
  apiKey: string;
  prompt: string;
  systemInstruction?: string;
  selectedModel?: string;
  discoveredModels?: readonly string[];
  enableGoogleSearch?: boolean;
  jsonMode?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  onModelAttempt?: (model: string, attemptIndex: number, totalModels: number) => void;
  fetchImpl?: typeof fetch;
}

export interface GeminiFallbackEvent {
  fromModel: string;
  toModel: string;
  reason: string;
}

export interface GeminiCallResult {
  text: string;
  model: string;
  grounded: boolean;
  groundingWarning?: string;
  groundingBlocked?: boolean;
  groundedSources: GroundedSource[];
  searchQueries: string[];
  fallbackHistory: GeminiFallbackEvent[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function makeAbortError(): Error {
  const err = new Error('درخواست Gemini لغو شد.');
  err.name = 'AbortError';
  return err;
}

function redactSecret(text: string, secret: string): string {
  if (!secret || !text) return text;
  return text.split(secret).join('[REDACTED]');
}

interface MergedSignal {
  signal: AbortSignal;
  didTimeout: () => boolean;
  dispose: () => void;
}

function mergeSignals(callerSignal: AbortSignal | undefined, timeoutMs: number): MergedSignal {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const onCallerAbort = () => {
    controller.abort();
  };
  if (callerSignal) {
    if (callerSignal.aborted) {
      clearTimeout(timer);
      controller.abort();
    } else {
      callerSignal.addEventListener('abort', onCallerAbort, { once: true });
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    dispose: () => {
      clearTimeout(timer);
      callerSignal?.removeEventListener('abort', onCallerAbort);
    },
  };
}

interface ParsedErrorDetails {
  message: string;
  status: string;
  reasons: string;
  quotaInfo: string;
}

function parseErrorBody(rawText: string): ParsedErrorDetails {
  const empty: ParsedErrorDetails = { message: '', status: '', reasons: '', quotaInfo: '' };
  try {
    const parsed: unknown = JSON.parse(rawText);
    if (!isPlainRecord(parsed) || !isPlainRecord(parsed.error)) return empty;
    const errObj = parsed.error;
    const details = Array.isArray(errObj.details) ? errObj.details : [];
    const reasons: string[] = [];
    const quotaParts: string[] = [];
    for (const d of details) {
      if (!isPlainRecord(d)) continue;
      if (typeof d.reason === 'string') reasons.push(d.reason);
      if (Array.isArray(d.violations)) {
        for (const v of d.violations) {
          if (!isPlainRecord(v)) continue;
          if (typeof v.quotaId === 'string') quotaParts.push(v.quotaId);
          if (typeof v.quotaMetric === 'string') quotaParts.push(v.quotaMetric);
        }
      }
    }
    return {
      message: typeof errObj.message === 'string' ? errObj.message : '',
      status: typeof errObj.status === 'string' ? errObj.status : '',
      reasons: reasons.join(' '),
      quotaInfo: quotaParts.join(' '),
    };
  } catch {
    return empty;
  }
}

function classifyHttpError(
  status: number,
  body: ParsedErrorDetails,
  model: string,
  apiKey: string,
  withGoogleSearch: boolean,
): GeminiApiError {
  const rawMsg = redactSecret(body.message, apiKey);
  const combined = `${body.status} ${body.reasons} ${body.quotaInfo} ${rawMsg}`.toLowerCase();

  if (
    status === 401 ||
    (status === 400 &&
      (combined.includes('api_key_invalid') || combined.includes('api key not valid')))
  ) {
    return new GeminiApiError('کلید Gemini API نامعتبر است.', 'invalid_key', { status, model });
  }
  if (status === 403) {
    if (
      combined.includes('api_key_invalid') ||
      combined.includes('permission_denied') ||
      combined.includes('not been used')
    ) {
      return new GeminiApiError('کلید Gemini API دسترسی لازم ندارد یا نامعتبر است.', 'invalid_key', {
        status,
        model,
      });
    }
    if (withGoogleSearch && (combined.includes('search') || combined.includes('grounding'))) {
      return new GeminiApiError(
        'جستجوی زنده Google Search برای این کلید در دسترس نیست.',
        'grounding_unavailable',
        { status, model },
      );
    }
    return new GeminiApiError(rawMsg || 'دسترسی به این مدل Gemini مسدود است.', 'model_missing', {
      status,
      model,
    });
  }
  if (withGoogleSearch && (combined.includes('google_search') || combined.includes('grounding'))) {
    if (
      status === 400 ||
      status === 404 ||
      status === 429 ||
      body.status === 'RESOURCE_EXHAUSTED'
    ) {
      return new GeminiApiError(
        'سهمیه یا پشتیبانی جستجوی زنده Google Search در دسترس نیست.',
        'grounding_unavailable',
        { status, model },
      );
    }
  }
  if (status === 404 || combined.includes('not found') || combined.includes('is not supported')) {
    return new GeminiApiError(`مدل ${model} در دسترس نیست.`, 'model_missing', { status, model });
  }
  if (status === 429 || body.status === 'RESOURCE_EXHAUSTED') {
    if (
      combined.includes('perday') ||
      combined.includes('per_day') ||
      combined.includes('daily') ||
      combined.includes('limit: 0') ||
      combined.includes('free_tier')
    ) {
      return new GeminiApiError(`سهمیه روزانه مدل ${model} تمام شده است.`, 'quota_daily', {
        status,
        model,
      });
    }
    return new GeminiApiError(`محدودیت نرخ درخواست موقت برای ${model} رخ داد.`, 'rate_limit', {
      status,
      model,
    });
  }
  if (status >= 500) {
    return new GeminiApiError(`سرور Gemini موقتاً در دسترس نیست (HTTP ${status}).`, 'server', {
      status,
      model,
    });
  }
  return new GeminiApiError(rawMsg || `خطای درخواست Gemini (HTTP ${status}).`, 'bad_request', {
    status,
    model,
  });
}

function extractGroundingAndText(payload: unknown): {
  text: string;
  sources: GroundedSource[];
  queries: string[];
} {
  const sources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  const queries: string[] = [];
  const seenQueries = new Set<string>();
  const textParts: string[] = [];

  if (!isPlainRecord(payload) || !Array.isArray(payload.candidates)) {
    return { text: '', sources, queries };
  }

  for (let ci = 0; ci < payload.candidates.length; ci += 1) {
    const cand = payload.candidates[ci];
    if (!isPlainRecord(cand)) continue;
    if (ci === 0 && isPlainRecord(cand.content) && Array.isArray(cand.content.parts)) {
      for (const part of cand.content.parts) {
        if (!isPlainRecord(part) || part.thought === true) continue;
        if (typeof part.text === 'string') textParts.push(part.text);
      }
    }
    if (isPlainRecord(cand.groundingMetadata)) {
      const meta = cand.groundingMetadata;
      if (Array.isArray(meta.webSearchQueries)) {
        for (const q of meta.webSearchQueries) {
          if (typeof q !== 'string') continue;
          const clean = q.trim();
          if (clean && !seenQueries.has(clean.toLowerCase())) {
            seenQueries.add(clean.toLowerCase());
            queries.push(clean);
          }
        }
      }
      if (Array.isArray(meta.groundingChunks)) {
        for (const chunk of meta.groundingChunks) {
          if (!isPlainRecord(chunk) || !isPlainRecord(chunk.web)) continue;
          const rawUrl = typeof chunk.web.uri === 'string' ? chunk.web.uri.trim() : '';
          if (!/^https?:\/\//i.test(rawUrl) || seenUrls.has(rawUrl)) continue;
          seenUrls.add(rawUrl);
          const title = typeof chunk.web.title === 'string' ? chunk.web.title.trim() : '';
          sources.push({ title: title || rawUrl, url: rawUrl });
        }
      }
    }
  }
  return { text: textParts.join('').trim(), sources, queries };
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(makeAbortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(makeAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function formatFallbackReason(err: GeminiApiError): string {
  switch (err.kind) {
    case 'quota_daily':
      return 'اتمام سهمیه روزانه';
    case 'model_missing':
      return 'مدل در دسترس نبود';
    case 'rate_limit':
      return 'محدودیت نرخ (429)';
    case 'grounding_unavailable':
      return 'عدم پشتیبانی/سهمیه Google Search';
    case 'timeout':
      return 'وقفه زمانی';
    default:
      return 'خطای موقت';
  }
}

async function callSingleModel(
  model: string,
  options: GeminiCallOptions,
  withGoogleSearch: boolean,
): Promise<{ text: string; sources: GroundedSource[]; queries: string[] }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.35,
    maxOutputTokens: options.maxOutputTokens ?? 4096,
  };
  // Gemini API rejects responseMimeType: 'application/json' when combined with google_search tool.
  if (options.jsonMode && !withGoogleSearch) {
    generationConfig.responseMimeType = 'application/json';
  }

  const body: Record<string, unknown> = {
    contents: [{ role: 'user', parts: [{ text: options.prompt }] }],
    generationConfig,
  };
  if (options.systemInstruction?.trim()) {
    body.systemInstruction = {
      parts: [{ text: options.systemInstruction.trim() }],
    };
  }
  if (withGoogleSearch) {
    body.tools = [{ google_search: {} }];
  }

  const merged = mergeSignals(options.signal, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  try {
    const res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': options.apiKey.trim(),
      },
      body: JSON.stringify(body),
      signal: merged.signal,
    });
    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      throw classifyHttpError(
        res.status,
        parseErrorBody(rawText),
        model,
        options.apiKey,
        withGoogleSearch,
      );
    }
    const payload: unknown = await res.json();
    const extracted = extractGroundingAndText(payload);
    if (!extracted.text) {
      throw new GeminiApiError(`پاسخ مدل ${model} خالی بود.`, 'empty', { model });
    }
    return extracted;
  } catch (err) {
    if (err instanceof GeminiApiError) throw err;
    if (options.signal?.aborted) throw makeAbortError();
    if (merged.didTimeout()) {
      throw new GeminiApiError(`زمان پاسخ‌دهی مدل ${model} به پایان رسید.`, 'timeout', { model });
    }
    throw new GeminiApiError('خطای شبکه در اتصال به Gemini API.', 'network', { model });
  } finally {
    merged.dispose();
  }
}

export async function generateWithGemini(options: GeminiCallOptions): Promise<GeminiCallResult> {
  const cleanKey = options.apiKey.trim();
  if (!cleanKey) {
    throw new GeminiApiError('ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.', 'no_key');
  }
  const chain = buildGeminiFallbackChain(options.selectedModel ?? 'auto', options.discoveredModels);
  const wantSearch = Boolean(options.enableGoogleSearch);
  const fallbackHistory: GeminiFallbackEvent[] = [];
  let lastError: GeminiApiError | null = null;
  let searchDisabled = false;
  let groundingWarning: string | undefined;

  const pushFallback = (fromModel: string, toModel: string, reason: string) => {
    const exists = fallbackHistory.some(
      (e) => e.fromModel === fromModel && e.toModel === toModel && e.reason === reason,
    );
    if (!exists) {
      fallbackHistory.push({ fromModel, toModel, reason });
    }
  };

  for (let i = 0; i < chain.length; i += 1) {
    if (options.signal?.aborted) throw makeAbortError();
    const model = chain[i];
    options.onModelAttempt?.(model, i, chain.length);

    let useSearchThisAttempt = wantSearch && !searchDisabled;
    let attemptsForModel = 0;
    while (attemptsForModel < 2) {
      attemptsForModel += 1;
      try {
        const result = await callSingleModel(model, options, useSearchThisAttempt);
        return {
          text: result.text,
          model,
          grounded: useSearchThisAttempt,
          groundingWarning,
          groundingBlocked: wantSearch && !useSearchThisAttempt,
          groundedSources: result.sources,
          searchQueries: result.queries,
          fallbackHistory,
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        const gErr =
          err instanceof GeminiApiError
            ? err
            : new GeminiApiError('خطای ناشناخته در ارتباط با Gemini.', 'network', { model });
        lastError = gErr;

        if (gErr.kind === 'invalid_key') {
          throw gErr;
        }

        // CRITICAL: On free-tier keys, Google Search grounding often returns 429/400/403
        // across ALL models. Immediately retry the SAME model WITHOUT google_search
        // instead of burning RPM quota cascading through every model twice!
        if (
          useSearchThisAttempt &&
          (gErr.kind === 'grounding_unavailable' ||
            gErr.kind === 'rate_limit' ||
            gErr.kind === 'quota_daily' ||
            gErr.kind === 'bad_request')
        ) {
          useSearchThisAttempt = false;
          searchDisabled = true;
          groundingWarning =
            'جستجوی زنده Google Search روی این کلید رایگان در دسترس یا دارای سهمیه نبود؛ این مرحله بدون جستجوی وب زنده اجرا شد تا سهمیه هدر نرود.';
          continue;
        }

        // On transient server error or timeout, retry the same model once.
        // On 429 rate_limit, jump straight to the next free model if one exists to save RPM.
        const hasNextModel = i + 1 < chain.length;
        const canRetrySameModel =
          attemptsForModel === 1 &&
          (gErr.kind === 'server' ||
            gErr.kind === 'timeout' ||
            (gErr.kind === 'rate_limit' && !hasNextModel));
        if (canRetrySameModel) {
          await waitAbortable(750, options.signal);
          continue;
        }

        const nextModel = chain[i + 1];
        if (nextModel) {
          pushFallback(model, nextModel, formatFallbackReason(gErr));
        }
        break;
      }
    }
  }

  throw (
    lastError ?? new GeminiApiError('هیچ‌یک از مدل‌های رایگان Gemini در دسترس نبودند.', 'quota_daily')
  );
}

export async function discoverGeminiModels(
  apiKey: string,
  options?: { signal?: AbortSignal; fetchImpl?: typeof fetch; timeoutMs?: number },
): Promise<string[]> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    throw new GeminiApiError('ابتدا کلید Gemini API را وارد کنید.', 'no_key');
  }
  const fetchImpl = options?.fetchImpl ?? fetch;
  const merged = mergeSignals(options?.signal, options?.timeoutMs ?? 15_000);
  try {
    const res = await fetchImpl(`${GEMINI_API_BASE}/models?pageSize=100`, {
      method: 'GET',
      headers: { 'x-goog-api-key': cleanKey },
      signal: merged.signal,
    });
    if (!res.ok) {
      const rawText = await res.text().catch(() => '');
      throw classifyHttpError(res.status, parseErrorBody(rawText), 'models', cleanKey, false);
    }
    const payload: unknown = await res.json();
    const rawModels = isPlainRecord(payload) && Array.isArray(payload.models) ? payload.models : [];
    const found: string[] = [];
    for (const item of rawModels) {
      if (!isPlainRecord(item) || typeof item.name !== 'string') continue;
      const methods = Array.isArray(item.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (!methods.includes('generateContent')) continue;
      const id = normalizeGeminiModelId(item.name);
      if (!isSupportedGeminiTextModelId(id)) continue;
      found.push(id);
    }
    return sortGeminiModelsByStrength(found).slice(0, 12);
  } catch (err) {
    if (err instanceof GeminiApiError) throw err;
    if (options?.signal?.aborted) throw makeAbortError();
    if (merged.didTimeout()) {
      throw new GeminiApiError('دریافت لیست مدل‌های Gemini زمان‌بر شد.', 'timeout');
    }
    throw new GeminiApiError('ارتباط با Gemini برای بررسی کلید برقرار نشد.', 'network');
  } finally {
    merged.dispose();
  }
}

export async function testGeminiKey(
  apiKey: string,
  options?: {
    selectedModel?: string;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  },
): Promise<{
  ok: true;
  model: string;
  discoveredModels: string[];
  fallbackHistory: GeminiFallbackEvent[];
}> {
  let discovered: string[] = [];
  try {
    discovered = await discoverGeminiModels(apiKey, {
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    });
  } catch (err) {
    if (err instanceof GeminiApiError && (err.kind === 'invalid_key' || err.kind === 'aborted')) {
      throw err;
    }
  }
  const probe = await generateWithGemini({
    apiKey,
    prompt: 'Reply with exactly: OK',
    selectedModel: options?.selectedModel ?? 'auto',
    discoveredModels: discovered,
    maxOutputTokens: 256,
    timeoutMs: 25_000,
    signal: options?.signal,
    fetchImpl: options?.fetchImpl,
  });
  return {
    ok: true,
    model: probe.model,
    discoveredModels: discovered,
    fallbackHistory: probe.fallbackHistory,
  };
}

export function extractJsonFromGeminiText(rawText: string): unknown {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed;
  } catch {
    const startObj = candidate.indexOf('{');
    const endObj = candidate.lastIndexOf('}');
    if (startObj !== -1 && endObj > startObj) {
      try {
        const parsed: unknown = JSON.parse(candidate.slice(startObj, endObj + 1));
        return parsed;
      } catch {
        return null;
      }
    }
    return null;
  }
}
