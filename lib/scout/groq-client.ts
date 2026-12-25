import {
  GROQ_CONSERVATIVE_TPM_LIMIT,
  GROQ_SAFETY_MARGIN_TOKENS,
  parseDurationHeaderToMs,
} from './ai-request-scheduler';
import type { GroundedSource } from './gemini-client';
import { estimateTokenCount } from './research-director-prompts';

export const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const GROQ_CHAT_COMPLETIONS_URL = `${GROQ_BASE_URL}/chat/completions`;
export const GROQ_DEFAULT_MODEL = 'openai/gpt-oss-120b';
const DEFAULT_GROQ_TIMEOUT_MS = 60_000;
const TEST_GROQ_TIMEOUT_MS = 20_000;

export type GroqErrorKind =
  | 'no_key'
  | 'invalid_key'
  | 'permission_denied'
  | 'billing_restriction'
  | 'quota_daily'
  | 'rate_limit'
  | 'tpm_exceeded'
  | 'model_missing'
  | 'bad_request'
  | 'schema_error'
  | 'server'
  | 'timeout'
  | 'network'
  | 'empty'
  | 'aborted';

export interface GroqRateLimitInfo {
  limitRequests?: number;
  remainingRequests?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetRequests?: string;
  resetTokens?: string;
  retryAfterMs?: number;
}

export interface GroqUsageInfo {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export class GroqApiError extends Error {
  readonly kind: GroqErrorKind;
  readonly status?: number;
  readonly model?: string;
  readonly retryDelayMs?: number;
  readonly rateLimit?: GroqRateLimitInfo;

  constructor(
    message: string,
    kind: GroqErrorKind,
    options?: {
      status?: number;
      model?: string;
      retryDelayMs?: number;
      rateLimit?: GroqRateLimitInfo;
    },
  ) {
    super(message);
    this.name = 'GroqApiError';
    this.kind = kind;
    this.status = options?.status;
    this.model = options?.model;
    this.retryDelayMs = options?.retryDelayMs;
    this.rateLimit = options?.rateLimit;
  }
}

export interface GroqPreflightBudgetResult {
  ok: boolean;
  estimatedInputTokens: number;
  requestedCompletionTokens: number;
  safetyMarginTokens: number;
  estimatedTotalTokens: number;
  limitTokens: number;
  reason?: string;
}

/**
 * Validates that a Groq request fits inside the effective per-minute token ceiling
 * before issuing an HTTP call.
 */
export function validateGroqPreflightBudget(params: {
  estimatedInputTokens: number;
  requestedCompletionTokens: number;
  limitTokens?: number;
  safetyMarginTokens?: number;
}): GroqPreflightBudgetResult {
  const limitTokens = Math.max(1_000, params.limitTokens ?? GROQ_CONSERVATIVE_TPM_LIMIT);
  const safetyMarginTokens = Math.max(100, params.safetyMarginTokens ?? GROQ_SAFETY_MARGIN_TOKENS);
  const estimatedInputTokens = Math.max(0, Math.ceil(params.estimatedInputTokens));
  const requestedCompletionTokens = Math.max(0, Math.ceil(params.requestedCompletionTokens));
  const estimatedTotalTokens =
    estimatedInputTokens + requestedCompletionTokens + safetyMarginTokens;

  if (estimatedTotalTokens > limitTokens) {
    return {
      ok: false,
      estimatedInputTokens,
      requestedCompletionTokens,
      safetyMarginTokens,
      estimatedTotalTokens,
      limitTokens,
      reason: `Estimated request (${estimatedInputTokens} in + ${requestedCompletionTokens} out + ${safetyMarginTokens} margin = ${estimatedTotalTokens}) exceeds Groq TPM limit (${limitTokens}).`,
    };
  }
  return {
    ok: true,
    estimatedInputTokens,
    requestedCompletionTokens,
    safetyMarginTokens,
    estimatedTotalTokens,
    limitTokens,
  };
}

/**
 * Checks whether a JSON schema obeys OpenAI/Groq strict structured-output rules:
 * every object schema must declare `additionalProperties: false` and list all
 * keys in `properties` inside `required`.
 */
export function isStrictJsonSchemaCompatible(schema: unknown): boolean {
  if (!isPlainRecord(schema)) return false;
  if (schema.type === 'object' || isPlainRecord(schema.properties)) {
    if (schema.additionalProperties !== false) return false;
    const props = isPlainRecord(schema.properties) ? Object.keys(schema.properties) : [];
    const req = Array.isArray(schema.required)
      ? schema.required.filter((x): x is string => typeof x === 'string')
      : [];
    const reqSet = new Set(req);
    for (const key of props) {
      if (!reqSet.has(key)) return false;
    }
    if (isPlainRecord(schema.properties)) {
      for (const child of Object.values(schema.properties)) {
        if (!isStrictJsonSchemaCompatible(child)) return false;
      }
    }
    return true;
  }
  if (schema.type === 'array' && schema.items !== undefined) {
    return isStrictJsonSchemaCompatible(schema.items);
  }
  return true;
}

/**
 * Calibrates conservative chars-per-token ratio against actual API usage.
 */
export function calibrateTokenEstimate(
  promptChars: number,
  actualPromptTokens: number | undefined,
  previousRatio = 3.5,
): number {
  if (!actualPromptTokens || actualPromptTokens <= 0 || promptChars <= 0) {
    return previousRatio;
  }
  const observedRatio = promptChars / actualPromptTokens;
  if (!Number.isFinite(observedRatio) || observedRatio < 1.5 || observedRatio > 8) {
    return previousRatio;
  }
  // Bias slightly conservative (lower chars/token = higher estimate) to prevent TPM surprises.
  return Math.max(2.4, Math.min(4.5, previousRatio * 0.65 + observedRatio * 0.35 - 0.1));
}

export interface GroqBrowserSearchOptions {
  apiKey: string;
  model?: string;
  systemInstruction?: string;
  prompt: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxCompletionTokens?: number;
  /** When true (default), requests `tool_choice: 'required'` so search must execute. */
  requireSearchTool?: boolean;
  /** Optional known TPM ceiling from previous rate-limit headers (defaults to 8K conservative). */
  tpmLimitTokens?: number;
  /** Optional hook invoked before a fallback attempt if `tool_choice: 'required'` is rejected. */
  onBeforeAttempt?: (info: { attempt: number; reason: string }) => Promise<void> | void;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface GroqBrowserSearchResult {
  text: string;
  model: string;
  groundedSources: GroundedSource[];
  searchQueries: string[];
  hasRetrievalMetadata: boolean;
  verificationMetadataStatus: 'verified_retrieval_metadata' | 'ungrounded';
  httpAttempts: number;
  usage?: GroqUsageInfo;
  rateLimit?: GroqRateLimitInfo;
  estimatedPromptTokens: number;
}

export interface GroqStructuredOptions {
  apiKey: string;
  model?: string;
  systemInstruction?: string;
  prompt: string;
  schemaName: string;
  jsonSchema: Record<string, unknown>;
  strictSchema?: boolean;
  reasoningEffort?: 'low' | 'medium' | 'high';
  temperature?: number;
  maxCompletionTokens?: number;
  /** Optional known TPM ceiling from previous rate-limit headers (defaults to 8K conservative). */
  tpmLimitTokens?: number;
  /** When true, never issues a second HTTP call inside the client wrapper. */
  disableInternalRetry?: boolean;
  /** Optional scheduler/counter hook called before any fallback HTTP call. */
  onBeforeRetry?: (info: { reason: string; estimatedPromptTokens: number }) => Promise<void> | void;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface GroqStructuredResult {
  text: string;
  parsedJson: Record<string, unknown>;
  model: string;
  usedJsonSchemaMode: boolean;
  strictSchemaUsed: boolean;
  httpAttempts: number;
  usage?: GroqUsageInfo;
  rateLimit?: GroqRateLimitInfo;
  estimatedPromptTokens: number;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseOptionalIntHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const num = Number.parseInt(value.trim(), 10);
  return Number.isFinite(num) ? num : undefined;
}

function parseRetryAfterHeaderMs(headers: Headers): number | undefined {
  const fromRetryAfter = parseDurationHeaderToMs(headers.get('retry-after'));
  if (fromRetryAfter !== undefined) return fromRetryAfter;
  const fromResetTokens = parseDurationHeaderToMs(headers.get('x-ratelimit-reset-tokens'));
  if (fromResetTokens !== undefined) return fromResetTokens;
  return parseDurationHeaderToMs(headers.get('x-ratelimit-reset-requests'));
}

export function extractGroqRateLimitHeaders(headers: Headers): GroqRateLimitInfo | undefined {
  const limitRequests = parseOptionalIntHeader(headers.get('x-ratelimit-limit-requests'));
  const remainingRequests = parseOptionalIntHeader(headers.get('x-ratelimit-remaining-requests'));
  const limitTokens = parseOptionalIntHeader(headers.get('x-ratelimit-limit-tokens'));
  const remainingTokens = parseOptionalIntHeader(headers.get('x-ratelimit-remaining-tokens'));
  const resetRequests = headers.get('x-ratelimit-reset-requests')?.trim() || undefined;
  const resetTokens = headers.get('x-ratelimit-reset-tokens')?.trim() || undefined;
  const retryAfterMs = parseRetryAfterHeaderMs(headers);

  if (
    limitRequests === undefined &&
    remainingRequests === undefined &&
    limitTokens === undefined &&
    remainingTokens === undefined &&
    !resetRequests &&
    !resetTokens &&
    retryAfterMs === undefined
  ) {
    return undefined;
  }

  return {
    limitRequests,
    remainingRequests,
    limitTokens,
    remainingTokens,
    resetRequests,
    resetTokens,
    retryAfterMs,
  };
}

function classifyGroqHttpError(
  status: number,
  rawBodyText: string,
  model: string,
  rateLimit?: GroqRateLimitInfo,
): GroqApiError {
  let apiMessage = '';
  let apiCode = '';
  let apiType = '';
  try {
    const parsed: unknown = JSON.parse(rawBodyText);
    if (isPlainRecord(parsed) && isPlainRecord(parsed.error)) {
      apiMessage = typeof parsed.error.message === 'string' ? parsed.error.message : '';
      apiCode = typeof parsed.error.code === 'string' ? parsed.error.code : '';
      apiType = typeof parsed.error.type === 'string' ? parsed.error.type : '';
    }
  } catch {
    apiMessage = rawBodyText.slice(0, 320);
  }
  const msg = apiMessage || rawBodyText.slice(0, 320) || `HTTP ${status}`;
  const lower = `${msg} ${apiCode} ${apiType}`.toLowerCase();

  if (status === 401 || lower.includes('invalid_api_key') || lower.includes('unauthorized')) {
    return new GroqApiError(`کلید Groq API نامعتبر است (${msg}).`, 'invalid_key', {
      status,
      model,
      rateLimit,
    });
  }
  if (status === 403 || lower.includes('permission') || lower.includes('forbidden')) {
    return new GroqApiError(`دسترسی Groq API مسدود است (${msg}).`, 'permission_denied', {
      status,
      model,
      rateLimit,
    });
  }
  if (
    status === 402 ||
    lower.includes('billing') ||
    lower.includes('credit') ||
    lower.includes('payment')
  ) {
    return new GroqApiError(`محدودیت اعتبار یا صورتحساب Groq (${msg}).`, 'billing_restriction', {
      status,
      model,
      rateLimit,
    });
  }
  if (status === 404 || lower.includes('model_not_found')) {
    return new GroqApiError(`مدل Groq (${model}) در دسترس نیست: ${msg}`, 'model_missing', {
      status,
      model,
      rateLimit,
    });
  }
  if (
    status === 429 ||
    status === 413 ||
    lower.includes('rate_limit') ||
    lower.includes('tokens per minute') ||
    lower.includes('request too large')
  ) {
    const isTpm =
      status === 413 ||
      lower.includes('tokens per minute') ||
      lower.includes('tpm') ||
      lower.includes('too large');
    const isDaily = lower.includes('per day') || lower.includes('rpd') || lower.includes('daily');
    return new GroqApiError(
      isDaily
        ? `سهمیه روزانه Groq پر شده است (${msg}).`
        : isTpm
          ? `سقف توکن در دقیقه (TPM) Groq پر شده است (${msg}).`
          : `محدودیت نرخ Groq فعال شد (${msg}).`,
      isDaily ? 'quota_daily' : isTpm ? 'tpm_exceeded' : 'rate_limit',
      {
        status,
        model,
        retryDelayMs: rateLimit?.retryAfterMs ?? 60_000,
        rateLimit,
      },
    );
  }
  if (status === 400) {
    const isSchema =
      lower.includes('json_schema') ||
      lower.includes('response_format') ||
      lower.includes('schema');
    return new GroqApiError(
      `درخواست Groq نامعتبر بود: ${msg}`,
      isSchema ? 'schema_error' : 'bad_request',
      { status, model, rateLimit },
    );
  }
  if (status >= 500) {
    return new GroqApiError(`خطای موقت سرور Groq (${status}): ${msg}`, 'server', {
      status,
      model,
      rateLimit,
    });
  }
  return new GroqApiError(`خطای Groq (${status}): ${msg}`, 'bad_request', {
    status,
    model,
    rateLimit,
  });
}

function tryParseJsonRecord(text: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (isPlainRecord(parsed)) return parsed;
  } catch {
    return null;
  }
  return null;
}

function extractMessageContentText(message: Record<string, unknown>): string {
  const raw = message.content;
  if (typeof raw === 'string') return raw.trim();
  if (Array.isArray(raw)) {
    const parts: string[] = [];
    for (const part of raw) {
      if (isPlainRecord(part) && typeof part.text === 'string') {
        parts.push(part.text);
      }
    }
    return parts.join('\n').trim();
  }
  return '';
}

function classifySourceTypeFromDomain(domain: string): GroundedSource['sourceType'] {
  const d = domain.toLowerCase();
  if (/(^|\.)(nasa\.gov|esa\.int|jpl\.nasa\.gov|stsci\.edu|eso\.org|cern\.ch|eventhorizontelescope\.org|noirlab\.edu|jaxa\.jp)$/.test(d)) {
    return 'institutional';
  }
  if (/(^|\.)(arxiv\.org|biorxiv\.org)$/.test(d)) return 'preprint';
  if (/(^|\.)(nature\.com|science\.org|iopscience\.iop\.org|academic\.oup\.com|aanda\.org|aps\.org|ui\.adsabs\.harvard\.edu|doi\.org)$/.test(d)) {
    return 'peer_reviewed';
  }
  if (/(^|\.)(youtube\.com|youtu\.be)$/.test(d)) return 'video';
  if (/(space\.com|sciencedaily\.com|phys\.org|skyandtelescope\.org|universetoday\.com|newscientist\.com|reuters\.com|bbc\.)/.test(d)) {
    return 'news';
  }
  return 'web';
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

/**
 * Extracts verified grounded web sources STRICTLY from real retrieval metadata:
 * `message.executed_tools[].search_results.results` and `message.annotations[].url_citation`.
 *
 * INVARIANT: Ordinary URLs typed in assistant prose (`message.content`) or unparsed tool text
 * are NEVER treated as verified grounded sources.
 */
function extractGroqBrowserSources(
  message: Record<string, unknown>,
  retrievedAtIso: string,
): {
  groundedSources: GroundedSource[];
  searchQueries: string[];
  hasRetrievalMetadata: boolean;
} {
  const sources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  const searchQueries: string[] = [];
  const seenQueries = new Set<string>();
  let hasRetrievalMetadata = false;

  const pushSource = (
    urlRaw: unknown,
    meta?: { title?: unknown; snippet?: unknown; publishedAt?: unknown; query?: string },
  ) => {
    if (typeof urlRaw !== 'string') return;
    const url = urlRaw.trim();
    if (!/^https?:\/\//i.test(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    const domain = extractDomain(url);
    const title =
      typeof meta?.title === 'string' && meta.title.trim() ? meta.title.trim() : domain || url;
    const snippet =
      typeof meta?.snippet === 'string' && meta.snippet.trim()
        ? meta.snippet.trim().slice(0, 320)
        : undefined;
    const publishedAt =
      typeof meta?.publishedAt === 'string' && meta.publishedAt.trim()
        ? meta.publishedAt.trim()
        : undefined;
    sources.push({
      title,
      url,
      ...(domain ? { domain, sourceType: classifySourceTypeFromDomain(domain) } : {}),
      retrievedAt: retrievedAtIso,
      ...(publishedAt ? { publishedAt } : {}),
      ...(meta?.query ? { query: meta.query } : {}),
      ...(snippet ? { snippet } : {}),
      verificationStatus: 'verified_retrieval_metadata',
      provider: 'groq',
    });
  };

  const pushQuery = (qRaw: unknown): string | undefined => {
    if (typeof qRaw !== 'string') return undefined;
    const q = qRaw.trim();
    if (!q) return undefined;
    if (!seenQueries.has(q)) {
      seenQueries.add(q);
      searchQueries.push(q);
    }
    return q;
  };

  if (Array.isArray(message.executed_tools)) {
    for (const toolEntry of message.executed_tools) {
      if (!isPlainRecord(toolEntry)) continue;
      let toolQuery: string | undefined;
      const argsRaw = toolEntry.arguments;
      if (typeof argsRaw === 'string') {
        const parsedArgs = tryParseJsonRecord(argsRaw);
        if (parsedArgs && typeof parsedArgs.query === 'string') {
          toolQuery = pushQuery(parsedArgs.query);
        }
      } else if (isPlainRecord(argsRaw) && typeof argsRaw.query === 'string') {
        toolQuery = pushQuery(argsRaw.query);
      }

      if (
        isPlainRecord(toolEntry.search_results) &&
        Array.isArray(toolEntry.search_results.results)
      ) {
        if (toolEntry.search_results.results.length > 0) {
          hasRetrievalMetadata = true;
        }
        for (const r of toolEntry.search_results.results) {
          if (!isPlainRecord(r)) continue;
          pushSource(r.url, {
            title: r.title,
            snippet: r.content ?? r.snippet ?? r.description,
            publishedAt: r.published_date ?? r.publishedAt ?? r.date,
            query: toolQuery,
          });
        }
      }
    }
  }

  if (Array.isArray(message.annotations)) {
    for (const ann of message.annotations) {
      if (!isPlainRecord(ann)) continue;
      if (isPlainRecord(ann.url_citation)) {
        const c = ann.url_citation;
        if (typeof c.url === 'string' && /^https?:\/\//i.test(c.url.trim())) {
          hasRetrievalMetadata = true;
          pushSource(c.url, {
            title: c.title,
            snippet: c.content ?? c.snippet,
          });
        }
      } else if (typeof ann.url === 'string' && /^https?:\/\//i.test(ann.url.trim())) {
        hasRetrievalMetadata = true;
        pushSource(ann.url, { title: ann.title });
      }
    }
  }

  return {
    groundedSources: sources,
    searchQueries,
    hasRetrievalMetadata,
  };
}

function extractBalancedJson(rawText: string): Record<string, unknown> | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const direct = tryParseJsonRecord(trimmed);
  if (direct) return direct;

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (fenced?.[1]) {
    const parsedFence = tryParseJsonRecord(fenced[1].trim());
    if (parsedFence) return parsedFence;
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj >= 0 && lastObj > firstObj) {
    const slice = trimmed.slice(firstObj, lastObj + 1);
    const parsedSlice = tryParseJsonRecord(slice);
    if (parsedSlice) return parsedSlice;
  }

  return null;
}

async function postGroqChatCompletion(params: {
  apiKey: string;
  model: string;
  body: Record<string, unknown>;
  timeoutMs: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  raw: Record<string, unknown>;
  message: Record<string, unknown>;
  content: string;
  model: string;
  usage?: GroqUsageInfo;
  rateLimit?: GroqRateLimitInfo;
}> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new GroqApiError('کلید Groq API تنظیم نشده است.', 'no_key', {
      model: params.model,
    });
  }

  const fetchImpl = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), params.timeoutMs);
  const onParentAbort = () => controller.abort();
  if (params.signal) {
    if (params.signal.aborted) {
      clearTimeout(timeoutHandle);
      const err = new Error('درخواست Groq متوقف شد.');
      err.name = 'AbortError';
      throw err;
    }
    params.signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
    const res = await fetchImpl(GROQ_CHAT_COMPLETIONS_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cleanKey}`,
      },
      body: JSON.stringify(params.body),
      signal: controller.signal,
    });

    const rateLimit = extractGroqRateLimitHeaders(res.headers);
    const textBody = await res.text();

    if (!res.ok) {
      throw classifyGroqHttpError(res.status, textBody, params.model, rateLimit);
    }

    const parsed: unknown = JSON.parse(textBody);
    if (!isPlainRecord(parsed)) {
      throw new GroqApiError('پاسخ نامعتبر از سرور Groq دریافت شد.', 'empty', {
        model: params.model,
        rateLimit,
      });
    }

    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const firstChoice = isPlainRecord(choices[0]) ? choices[0] : null;
    const message =
      firstChoice && isPlainRecord(firstChoice.message) ? firstChoice.message : null;
    if (!message) {
      throw new GroqApiError('پاسخ Groq فاقد پیام خروجی بود.', 'empty', {
        model: params.model,
        rateLimit,
      });
    }

    const content = extractMessageContentText(message);
    const respModel =
      typeof parsed.model === 'string' && parsed.model.trim()
        ? parsed.model.trim()
        : params.model;
    const usageRaw = isPlainRecord(parsed.usage) ? parsed.usage : null;
    const usage: GroqUsageInfo | undefined = usageRaw
      ? {
          promptTokens:
            typeof usageRaw.prompt_tokens === 'number' ? usageRaw.prompt_tokens : 0,
          completionTokens:
            typeof usageRaw.completion_tokens === 'number' ? usageRaw.completion_tokens : 0,
          totalTokens:
            typeof usageRaw.total_tokens === 'number' ? usageRaw.total_tokens : 0,
        }
      : undefined;

    return {
      raw: parsed,
      message,
      content,
      model: respModel,
      usage,
      rateLimit,
    };
  } catch (err) {
    if (err instanceof GroqApiError) throw err;
    if (err instanceof Error && err.name === 'AbortError') {
      if (params.signal?.aborted) {
        const abortErr = new Error('درخواست Groq توسط کاربر لغو شد.');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      throw new GroqApiError(
        `درخواست Groq پس از ${Math.round(params.timeoutMs / 1000)} ثانیه منقضی شد.`,
        'timeout',
        { model: params.model },
      );
    }
    const msg = err instanceof Error ? err.message : 'Network failure';
    throw new GroqApiError(`خطای شبکه در اتصال به Groq: ${msg}`, 'network', {
      model: params.model,
    });
  } finally {
    clearTimeout(timeoutHandle);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

/**
 * Live Web Search via Groq `browser_search` (`tools: [{ type: 'browser_search' }]`).
 * INVARIANT 1: NEVER combines `browser_search` with `response_format`!
 * INVARIANT 2: ONLY actual retrieval metadata counts as verified grounded sources
 *              (ordinary prose URLs written by the model are NEVER counted as grounded).
 */
export async function runGroqBrowserSearch(
  options: GroqBrowserSearchOptions,
): Promise<GroqBrowserSearchResult> {
  const model = (options.model || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;
  const requireSearchTool = options.requireSearchTool !== false;
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  const maxCompletionTokens = options.maxCompletionTokens ?? 1400;
  const estimatedPromptTokens = estimateTokenCount(
    `${options.systemInstruction ?? ''}\n${options.prompt}`,
  );
  const preflight = validateGroqPreflightBudget({
    estimatedInputTokens: estimatedPromptTokens,
    requestedCompletionTokens: maxCompletionTokens,
    limitTokens: options.tpmLimitTokens,
  });
  if (!preflight.ok) {
    throw new GroqApiError(
      `اندازه درخواست جستجوی وب Groq از سقف TPM فراتر رفت: ${preflight.reason}`,
      'tpm_exceeded',
      { model },
    );
  }

  let httpAttempts = 0;
  const doRequest = async (toolChoice: 'required' | 'auto') => {
    httpAttempts += 1;
    // IMPORTANT: Explicitly omit `response_format` when sending `tools: [{ type: 'browser_search' }]`
    const body: Record<string, unknown> = {
      model,
      messages,
      tools: [{ type: 'browser_search' }],
      tool_choice: toolChoice,
      temperature: 0.15,
      max_completion_tokens: maxCompletionTokens,
      reasoning_effort: options.reasoningEffort ?? 'low',
    };
    return postGroqChatCompletion({
      apiKey: options.apiKey,
      model,
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    });
  };

  let result: Awaited<ReturnType<typeof postGroqChatCompletion>>;
  try {
    result = await doRequest(requireSearchTool ? 'required' : 'auto');
  } catch (err) {
    if (
      requireSearchTool &&
      err instanceof GroqApiError &&
      err.kind === 'bad_request' &&
      /tool_choice|required/i.test(err.message)
    ) {
      await options.onBeforeAttempt?.({ attempt: 2, reason: 'tool_choice_auto_fallback' });
      result = await doRequest('auto');
    } else {
      throw err;
    }
  }

  const retrievedAtIso = new Date().toISOString();
  const { groundedSources, searchQueries, hasRetrievalMetadata } = extractGroqBrowserSources(
    result.message,
    retrievedAtIso,
  );

  if (!result.content && groundedSources.length === 0) {
    throw new GroqApiError('جستجوی وب Groq خروجی معتبری برنگرداند.', 'empty', {
      model: result.model,
      rateLimit: result.rateLimit,
    });
  }

  return {
    text: result.content,
    model: result.model,
    groundedSources,
    searchQueries,
    hasRetrievalMetadata,
    verificationMetadataStatus:
      hasRetrievalMetadata && groundedSources.length > 0
        ? 'verified_retrieval_metadata'
        : 'ungrounded',
    httpAttempts,
    usage: result.usage,
    rateLimit: result.rateLimit,
    estimatedPromptTokens,
  };
}

/**
 * Structured JSON call via Groq `response_format`.
 * INVARIANT: NEVER includes `tools` / `browser_search`!
 * Uses `strict: true` automatically when the schema satisfies strict JSON schema constraints.
 * Avoids blind unscheduled full-prompt retries on invalid JSON output.
 */
export async function generateWithGroqStructured(
  options: GroqStructuredOptions,
): Promise<GroqStructuredResult> {
  const model = (options.model || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  const maxCompletionTokens = options.maxCompletionTokens ?? 1800;
  const estimatedPromptTokens = estimateTokenCount(
    `${options.systemInstruction ?? ''}\n${options.prompt}`,
  );
  const preflight = validateGroqPreflightBudget({
    estimatedInputTokens: estimatedPromptTokens,
    requestedCompletionTokens: maxCompletionTokens,
    limitTokens: options.tpmLimitTokens,
  });
  if (!preflight.ok) {
    throw new GroqApiError(
      `اندازه درخواست ساختاری Groq از سقف TPM فراتر رفت: ${preflight.reason}`,
      'tpm_exceeded',
      { model },
    );
  }

  const strictSchemaUsed =
    options.strictSchema !== undefined
      ? options.strictSchema && isStrictJsonSchemaCompatible(options.jsonSchema)
      : isStrictJsonSchemaCompatible(options.jsonSchema);

  let httpAttempts = 0;

  const attemptStructured = async (
    useJsonSchema: boolean,
  ): Promise<{
    result: Awaited<ReturnType<typeof postGroqChatCompletion>>;
    parsedJson: Record<string, unknown>;
    usedJsonSchemaMode: boolean;
  }> => {
    httpAttempts += 1;
    const responseFormat: Record<string, unknown> = useJsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: options.schemaName,
            strict: strictSchemaUsed,
            schema: options.jsonSchema,
          },
        }
      : { type: 'json_object' };

    const body: Record<string, unknown> = {
      model,
      messages,
      response_format: responseFormat,
      temperature: options.temperature ?? 0.2,
      max_completion_tokens: maxCompletionTokens,
      reasoning_effort: options.reasoningEffort ?? 'low',
    };

    const result = await postGroqChatCompletion({
      apiKey: options.apiKey,
      model,
      body,
      timeoutMs: options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
      signal: options.signal,
      fetchImpl: options.fetchImpl,
    });

    const parsedJson = extractBalancedJson(result.content);
    if (!parsedJson) {
      throw new GroqApiError('خروجی JSON ساختاری Groq معتبر نبود.', 'schema_error', {
        model: result.model,
        rateLimit: result.rateLimit,
      });
    }
    return { result, parsedJson, usedJsonSchemaMode: useJsonSchema };
  };

  try {
    const first = await attemptStructured(true);
    return {
      text: first.result.content,
      parsedJson: first.parsedJson,
      model: first.result.model,
      usedJsonSchemaMode: first.usedJsonSchemaMode,
      strictSchemaUsed,
      httpAttempts,
      usage: first.result.usage,
      rateLimit: first.result.rateLimit,
      estimatedPromptTokens,
    };
  } catch (err) {
    // Only fall back from json_schema -> json_object on an explicit HTTP 400 schema rejection
    // (NOT by blindly re-sending a huge prompt after an unparseable response!).
    const isServerSchemaRejection =
      err instanceof GroqApiError && err.kind === 'schema_error' && err.status === 400;
    if (isServerSchemaRejection && !options.disableInternalRetry) {
      const fallbackPromptSuffix =
        '\n\nIMPORTANT: Respond with ONE valid JSON object ONLY matching the requested keys.';
      const retryEstimatedInput =
        estimatedPromptTokens + estimateTokenCount(fallbackPromptSuffix);
      const retryPreflight = validateGroqPreflightBudget({
        estimatedInputTokens: retryEstimatedInput,
        requestedCompletionTokens: maxCompletionTokens,
        limitTokens: err.rateLimit?.limitTokens ?? options.tpmLimitTokens,
      });
      if (!retryPreflight.ok) {
        throw err;
      }
      await options.onBeforeRetry?.({
        reason: 'json_schema_400_fallback',
        estimatedPromptTokens: retryEstimatedInput,
      });
      const fallbackMessages = messages.map((m, idx) =>
        idx === messages.length - 1
          ? { ...m, content: `${m.content}${fallbackPromptSuffix}` }
          : m,
      );
      httpAttempts += 1;
      const secondResult = await postGroqChatCompletion({
        apiKey: options.apiKey,
        model,
        body: {
          model,
          messages: fallbackMessages,
          response_format: { type: 'json_object' },
          temperature: options.temperature ?? 0.2,
          max_completion_tokens: maxCompletionTokens,
          reasoning_effort: options.reasoningEffort ?? 'low',
        },
        timeoutMs: options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
        signal: options.signal,
        fetchImpl: options.fetchImpl,
      });
      const parsedFallback = extractBalancedJson(secondResult.content);
      if (!parsedFallback) {
        throw err;
      }
      return {
        text: secondResult.content,
        parsedJson: parsedFallback,
        model: secondResult.model,
        usedJsonSchemaMode: false,
        strictSchemaUsed: false,
        httpAttempts,
        usage: secondResult.usage,
        rateLimit: secondResult.rateLimit,
        estimatedPromptTokens: retryEstimatedInput,
      };
    }
    throw err;
  }
}

export async function generateTextWithGroq(options: {
  apiKey: string;
  model?: string;
  systemInstruction?: string;
  prompt: string;
  temperature?: number;
  maxCompletionTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}): Promise<{
  text: string;
  model: string;
  usage?: GroqUsageInfo;
  rateLimit?: GroqRateLimitInfo;
}> {
  const model = (options.model || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  const result = await postGroqChatCompletion({
    apiKey: options.apiKey,
    model,
    body: {
      model,
      messages,
      temperature: options.temperature ?? 0.25,
      max_completion_tokens: options.maxCompletionTokens ?? 1800,
    },
    timeoutMs: options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  });

  if (!result.content) {
    throw new GroqApiError('پاسخ متنی Groq خالی بود.', 'empty', {
      model: result.model,
      rateLimit: result.rateLimit,
    });
  }

  return {
    text: result.content,
    model: result.model,
    usage: result.usage,
    rateLimit: result.rateLimit,
  };
}

export async function testGroqKey(
  apiKey: string,
  options?: { model?: string; signal?: AbortSignal; fetchImpl?: typeof fetch },
): Promise<{ ok: true; model: string; statusText: string; rateLimit?: GroqRateLimitInfo }> {
  const model = (options?.model || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;
  const result = await postGroqChatCompletion({
    apiKey,
    model,
    body: {
      model,
      messages: [{ role: 'user', content: 'Reply with OK.' }],
      temperature: 0,
      max_completion_tokens: 16,
      reasoning_effort: 'low',
    },
    timeoutMs: TEST_GROQ_TIMEOUT_MS,
    signal: options?.signal,
    fetchImpl: options?.fetchImpl,
  });

  return {
    ok: true,
    model: result.model,
    statusText: `متصل به Groq (${result.model})`,
    rateLimit: result.rateLimit,
  };
}
