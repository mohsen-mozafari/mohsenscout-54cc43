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

export interface GroqBrowserSearchOptions {
  apiKey: string;
  model?: string;
  systemInstruction?: string;
  prompt: string;
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxCompletionTokens?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface GroqBrowserSearchResult {
  text: string;
  model: string;
  groundedSources: GroundedSource[];
  searchQueries: string[];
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
  timeoutMs?: number;
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export interface GroqStructuredResult {
  text: string;
  parsedJson: Record<string, unknown>;
  model: string;
  usedJsonSchemaMode: boolean;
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
  const raw = headers.get('retry-after')?.trim();
  if (!raw) return undefined;
  const secs = Number.parseFloat(raw);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.round(secs * 1000);
  }
  const resetReq = headers.get('x-ratelimit-reset-requests')?.trim();
  if (resetReq) {
    const match = resetReq.match(/([\d.]+)\s*(ms|s|m)/i);
    if (match) {
      const val = Number.parseFloat(match[1]);
      const unit = match[2].toLowerCase();
      if (Number.isFinite(val)) {
        if (unit === 'ms') return Math.round(val);
        if (unit === 'm') return Math.round(val * 60_000);
        return Math.round(val * 1000);
      }
    }
  }
  return undefined;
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

function extractUrlsFromText(text: string, out: GroundedSource[], seen: Set<string>): void {
  const matches = text.match(/https?:\/\/[^\s"'<>)\]]+/g) ?? [];
  for (const rawUrl of matches) {
    const cleaned = rawUrl.replace(/[.,;:!?]+$/, '').trim();
    if (!cleaned || seen.has(cleaned)) continue;
    seen.add(cleaned);
    let title = cleaned;
    try {
      title = new URL(cleaned).hostname.replace(/^www\./, '');
    } catch {
      title = cleaned;
    }
    out.push({ title, url: cleaned });
  }
}

function extractGroqBrowserSources(
  message: Record<string, unknown>,
  contentText: string,
): { groundedSources: GroundedSource[]; searchQueries: string[] } {
  const sources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  const searchQueries: string[] = [];
  const seenQueries = new Set<string>();

  const pushSource = (urlRaw: unknown, titleRaw?: unknown) => {
    if (typeof urlRaw !== 'string') return;
    const url = urlRaw.trim();
    if (!/^https?:\/\//i.test(url) || seenUrls.has(url)) return;
    seenUrls.add(url);
    const title = typeof titleRaw === 'string' && titleRaw.trim() ? titleRaw.trim() : url;
    sources.push({ title, url });
  };

  const pushQuery = (qRaw: unknown) => {
    if (typeof qRaw !== 'string') return;
    const q = qRaw.trim();
    if (!q || seenQueries.has(q)) return;
    seenQueries.add(q);
    searchQueries.push(q);
  };

  if (Array.isArray(message.executed_tools)) {
    for (const toolEntry of message.executed_tools) {
      if (!isPlainRecord(toolEntry)) continue;
      const argsRaw = toolEntry.arguments;
      if (typeof argsRaw === 'string') {
        const parsedArgs = tryParseJsonRecord(argsRaw);
        if (parsedArgs && typeof parsedArgs.query === 'string') {
          pushQuery(parsedArgs.query);
        }
      } else if (isPlainRecord(argsRaw) && typeof argsRaw.query === 'string') {
        pushQuery(argsRaw.query);
      }

      if (isPlainRecord(toolEntry.search_results) && Array.isArray(toolEntry.search_results.results)) {
        for (const r of toolEntry.search_results.results) {
          if (isPlainRecord(r)) pushSource(r.url, r.title);
        }
      }
      if (typeof toolEntry.output === 'string') {
        extractUrlsFromText(toolEntry.output, sources, seenUrls);
      }
    }
  }

  if (Array.isArray(message.annotations)) {
    for (const ann of message.annotations) {
      if (!isPlainRecord(ann)) continue;
      if (isPlainRecord(ann.url_citation)) {
        pushSource(ann.url_citation.url, ann.url_citation.title);
      }
      pushSource(ann.url, ann.title);
    }
  }

  // Also capture explicit citation URLs written in the assistant summary
  extractUrlsFromText(contentText, sources, seenUrls);

  return {
    groundedSources: sources,
    searchQueries,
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
 * INVARIANT: NEVER combines `browser_search` with `response_format`!
 */
export async function runGroqBrowserSearch(
  options: GroqBrowserSearchOptions,
): Promise<GroqBrowserSearchResult> {
  const model = (options.model || GROQ_DEFAULT_MODEL).trim() || GROQ_DEFAULT_MODEL;
  const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
  if (options.systemInstruction?.trim()) {
    messages.push({ role: 'system', content: options.systemInstruction.trim() });
  }
  messages.push({ role: 'user', content: options.prompt });

  const estimatedPromptTokens = estimateTokenCount(
    `${options.systemInstruction ?? ''}\n${options.prompt}`,
  );

  // IMPORTANT: Explicitly omit `response_format` when sending `tools: [{ type: 'browser_search' }]`
  const body: Record<string, unknown> = {
    model,
    messages,
    tools: [{ type: 'browser_search' }],
    tool_choice: 'auto',
    temperature: 0.15,
    max_completion_tokens: options.maxCompletionTokens ?? 2600,
    reasoning_effort: options.reasoningEffort ?? 'medium',
  };

  const result = await postGroqChatCompletion({
    apiKey: options.apiKey,
    model,
    body,
    timeoutMs: options.timeoutMs ?? DEFAULT_GROQ_TIMEOUT_MS,
    signal: options.signal,
    fetchImpl: options.fetchImpl,
  });

  const { groundedSources, searchQueries } = extractGroqBrowserSources(
    result.message,
    result.content,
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
    usage: result.usage,
    rateLimit: result.rateLimit,
    estimatedPromptTokens,
  };
}

/**
 * Structured JSON call via Groq `response_format`.
 * INVARIANT: NEVER includes `tools` / `browser_search`!
 * Attempts `json_schema` first and cleanly falls back to `json_object` if schema constraints are rejected.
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

  const estimatedPromptTokens = estimateTokenCount(
    `${options.systemInstruction ?? ''}\n${options.prompt}`,
  );

  const attemptStructured = async (
    useJsonSchema: boolean,
  ): Promise<{
    result: Awaited<ReturnType<typeof postGroqChatCompletion>>;
    parsedJson: Record<string, unknown>;
    usedJsonSchemaMode: boolean;
  }> => {
    const responseFormat: Record<string, unknown> = useJsonSchema
      ? {
          type: 'json_schema',
          json_schema: {
            name: options.schemaName,
            strict: options.strictSchema ?? false,
            schema: options.jsonSchema,
          },
        }
      : { type: 'json_object' };

    const body: Record<string, unknown> = {
      model,
      messages,
      response_format: responseFormat,
      temperature: options.temperature ?? 0.2,
      max_completion_tokens: options.maxCompletionTokens ?? 4096,
      reasoning_effort: options.reasoningEffort ?? 'medium',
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
      usage: first.result.usage,
      rateLimit: first.result.rateLimit,
      estimatedPromptTokens,
    };
  } catch (err) {
    if (err instanceof GroqApiError && err.kind === 'schema_error') {
      const fallbackMessages = messages.map((m, idx) =>
        idx === messages.length - 1
          ? {
              ...m,
              content: `${m.content}\n\nIMPORTANT: Respond with ONE valid JSON object ONLY matching the requested keys.`,
            }
          : m,
      );
      const secondResult = await postGroqChatCompletion({
        apiKey: options.apiKey,
        model,
        body: {
          model,
          messages: fallbackMessages,
          response_format: { type: 'json_object' },
          temperature: options.temperature ?? 0.2,
          max_completion_tokens: options.maxCompletionTokens ?? 4096,
          reasoning_effort: options.reasoningEffort ?? 'medium',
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
        usage: secondResult.usage,
        rateLimit: secondResult.rateLimit,
        estimatedPromptTokens,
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
      max_completion_tokens: options.maxCompletionTokens ?? 3200,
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
