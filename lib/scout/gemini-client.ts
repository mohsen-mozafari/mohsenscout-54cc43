import {
  buildGeminiFallbackChain,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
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
  groundedSources: GroundedSource[];
  searchQueries: string[];
  fallbackHistory: GeminiFallbackEvent[];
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

interface GeminiErrorBody {
  error?: {
    code?: number;
    message?: string;
    status?: string;
    details?: Array<{
      '@type'?: string;
      reason?: string;
      violations?: Array<{ quotaId?: string; quotaMetric?: string }>;
    }>;
  };
}

function parseErrorBody(rawText: string): GeminiErrorBody {
  try {
    return JSON.parse(rawText) as GeminiErrorBody;
  } catch {
    return {};
  }
}

function classifyHttpError(
  status: number,
  body: GeminiErrorBody,
  model: string,
  apiKey: string,
): GeminiApiError {
  const rawMsg = redactSecret(body.error?.message ?? '', apiKey);
  const errorStatus = body.error?.status ?? '';
  const reasons = (body.error?.details ?? []).map((d) => d.reason ?? '').join(' ');
  const quotaIds = (body.error?.details ?? [])
    .flatMap((d) => d.violations ?? [])
    .map((v) => `${v.quotaId ?? ''} ${v.quotaMetric ?? ''}`)
    .join(' ');
  const combined = `${errorStatus} ${reasons} ${quotaIds} ${rawMsg}`.toLowerCase();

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
    return new GeminiApiError(rawMsg || 'دسترسی به این مدل Gemini مسدود است.', 'model_missing', {
      status,
      model,
    });
  }
  if (status === 404 || combined.includes('not found') || combined.includes('is not supported')) {
    return new GeminiApiError(`مدل ${model} در دسترس نیست.`, 'model_missing', { status, model });
  }
  if (status === 429 || errorStatus === 'RESOURCE_EXHAUSTED') {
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
  if (status === 400 && combined.includes('google_search')) {
    return new GeminiApiError(
      'جستجوی زنده Google Search برای این مدل در دسترس نیست.',
      'grounding_unavailable',
      { status, model },
    );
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

interface GeminiGeneratePayload {
  candidates?: Array<{
    content?: {
      parts?: Array<{ text?: string; thought?: boolean }>;
    };
    groundingMetadata?: {
      webSearchQueries?: string[];
      groundingChunks?: Array<{
        web?: { uri?: string; title?: string };
      }>;
    };
  }>;
}

function extractGroundingMetadata(payload: GeminiGeneratePayload): {
  sources: GroundedSource[];
  queries: string[];
} {
  const sources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  const queries: string[] = [];
  const seenQueries = new Set<string>();

  for (const cand of payload.candidates ?? []) {
    const meta = cand.groundingMetadata;
    if (!meta) continue;
    for (const q of meta.webSearchQueries ?? []) {
      const clean = q.trim();
      if (clean && !seenQueries.has(clean.toLowerCase())) {
        seenQueries.add(clean.toLowerCase());
        queries.push(clean);
      }
    }
    for (const chunk of meta.groundingChunks ?? []) {
      const rawUrl = chunk.web?.uri?.trim() ?? '';
      if (!/^https?:\/\//i.test(rawUrl)) continue;
      if (seenUrls.has(rawUrl)) continue;
      seenUrls.add(rawUrl);
      sources.push({
        title: chunk.web?.title?.trim() || rawUrl,
        url: rawUrl,
      });
    }
  }
  return { sources, queries };
}

function extractCandidateText(payload: GeminiGeneratePayload): string {
  const parts = payload.candidates?.[0]?.content?.parts ?? [];
  return parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text ?? '')
    .join('')
    .trim();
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
      throw classifyHttpError(res.status, parseErrorBody(rawText), model, options.apiKey);
    }
    const payload = (await res.json()) as GeminiGeneratePayload;
    const text = extractCandidateText(payload);
    if (!text) {
      throw new GeminiApiError(`پاسخ مدل ${model} خالی بود.`, 'empty', { model });
    }
    const grounding = extractGroundingMetadata(payload);
    return { text, sources: grounding.sources, queries: grounding.queries };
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

  for (let i = 0; i < chain.length; i += 1) {
    if (options.signal?.aborted) throw makeAbortError();
    const model = chain[i];
    options.onModelAttempt?.(model, i, chain.length);

    let attemptsForModel = 0;
    while (attemptsForModel < 2) {
      attemptsForModel += 1;
      try {
        const result = await callSingleModel(model, options, wantSearch);
        return {
          text: result.text,
          model,
          grounded: wantSearch,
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
        const canRetrySameModel =
          attemptsForModel === 1 &&
          (gErr.kind === 'rate_limit' || gErr.kind === 'server' || gErr.kind === 'timeout');
        if (canRetrySameModel) {
          await waitAbortable(900, options.signal);
          continue;
        }
        const nextModel = chain[i + 1];
        if (nextModel) {
          fallbackHistory.push({
            fromModel: model,
            toModel: nextModel,
            reason:
              gErr.kind === 'quota_daily'
                ? 'اتمام سهمیه روزانه'
                : gErr.kind === 'model_missing'
                  ? 'مدل در دسترس نبود'
                  : gErr.kind === 'rate_limit'
                    ? 'محدودیت نرخ (429)'
                    : gErr.kind === 'grounding_unavailable'
                      ? 'عدم پشتیبانی Google Search'
                      : gErr.kind === 'timeout'
                        ? 'وقفه زمانی'
                        : 'خطای موقت',
          });
        }
        break;
      }
    }
  }

  // Only after every model fails with grounding enabled, retry transparently without grounding
  if (
    wantSearch &&
    lastError &&
    (lastError.kind === 'grounding_unavailable' ||
      lastError.kind === 'quota_daily' ||
      lastError.kind === 'bad_request' ||
      lastError.kind === 'model_missing')
  ) {
    for (let i = 0; i < chain.length; i += 1) {
      if (options.signal?.aborted) throw makeAbortError();
      const model = chain[i];
      try {
        const result = await callSingleModel(model, options, false);
        return {
          text: result.text,
          model,
          grounded: false,
          groundingWarning:
            'جستجوی زنده Google Search در دسترس نبود؛ این مرحله بدون تأیید وب زنده اجرا شد و منابع وب باید دستی تأیید شوند.',
          groundedSources: [],
          searchQueries: [],
          fallbackHistory,
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        if (err instanceof GeminiApiError && err.kind === 'invalid_key') throw err;
        if (err instanceof GeminiApiError) lastError = err;
      }
    }
  }

  throw lastError ?? new GeminiApiError('هیچ‌یک از مدل‌های Gemini در دسترس نبودند.', 'quota_daily');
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
      throw classifyHttpError(res.status, parseErrorBody(rawText), 'models', cleanKey);
    }
    const payload = (await res.json()) as {
      models?: Array<{
        name?: string;
        supportedGenerationMethods?: string[];
      }>;
    };
    const found: string[] = [];
    for (const item of payload.models ?? []) {
      if (!item.name) continue;
      const methods = item.supportedGenerationMethods ?? [];
      if (!methods.includes('generateContent')) continue;
      const id = normalizeGeminiModelId(item.name);
      if (!isSupportedGeminiTextModelId(id)) continue;
      if (!found.includes(id)) found.push(id);
    }
    return found.slice(0, 20);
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

export function extractJsonFromGeminiText<T>(rawText: string): T | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate) as T;
  } catch {
    const startObj = candidate.indexOf('{');
    const endObj = candidate.lastIndexOf('}');
    if (startObj !== -1 && endObj > startObj) {
      try {
        return JSON.parse(candidate.slice(startObj, endObj + 1)) as T;
      } catch {
        return null;
      }
    }
    return null;
  }
}
