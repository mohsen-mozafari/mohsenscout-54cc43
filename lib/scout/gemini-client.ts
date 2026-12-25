import {
  buildGeminiFallbackChain,
  isSupportedGeminiTextModelId,
  normalizeGeminiModelId,
  sortGeminiModelsByStrength,
} from './gemini-models';
import {
  getGlobalGeminiQuotaLedger,
  orderModelsForTaskTier,
  type GeminiTaskTier,
} from './gemini-quota-manager';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';
const DEFAULT_TIMEOUT_MS = 45_000;
const MODEL_COOLDOWN_MS = 12_000;

export type GeminiErrorKind =
  | 'no_key'
  | 'invalid_key'
  | 'permission_denied'
  | 'billing_restriction'
  | 'quota_daily'
  | 'rate_limit'
  | 'tpm_exceeded'
  | 'resource_exhausted_unknown'
  | 'model_missing'
  | 'function_calling_unsupported'
  | 'function_calling_schema_error'
  | 'grounding_unavailable'
  | 'budget_exhausted'
  | 'timeout'
  | 'network'
  | 'server'
  | 'bad_request'
  | 'empty'
  | 'aborted';

export type ThinkingMode = 'none' | 'low' | 'balanced';

export interface GeminiFunctionDeclaration {
  name: string;
  description: string;
  parameters?: Record<string, unknown>;
}

export interface GeminiFunctionCall {
  name: string;
  args: Record<string, unknown>;
  id?: string;
}

export interface GeminiFunctionResponsePart {
  name: string;
  response: Record<string, unknown>;
  id?: string;
}

export interface GeminiContentPart {
  text?: string;
  thought?: boolean;
  thoughtSignature?: string;
  functionCall?: GeminiFunctionCall;
  functionResponse?: GeminiFunctionResponsePart;
  [key: string]: unknown;
}

export interface GeminiContent {
  role: string;
  parts: GeminiContentPart[];
}

export interface GeminiToolConfig {
  functionCallingConfig?: {
    mode: 'AUTO' | 'ANY' | 'NONE';
    allowedFunctionNames?: string[];
  };
}

export interface GeminiSessionState {
  preferredWorkingModel?: string;
  exhaustedDailyModels: Set<string>;
  functionCallingUnsupportedModels: Set<string>;
  cooldownModels: Map<string, number>;
  groundingBlocked: boolean;
  groundingBillingBlocked?: boolean;
  combinedToolsUnsupported?: boolean;
  lastRequestEndedAt: number;
  httpAttempts: number;
  maxHttpAttempts?: number;
}

export function createGeminiSession(options?: { maxHttpAttempts?: number }): GeminiSessionState {
  return {
    exhaustedDailyModels: new Set<string>(),
    functionCallingUnsupportedModels: new Set<string>(),
    cooldownModels: new Map<string, number>(),
    groundingBlocked: false,
    groundingBillingBlocked: false,
    combinedToolsUnsupported: false,
    lastRequestEndedAt: 0,
    httpAttempts: 0,
    maxHttpAttempts: options?.maxHttpAttempts,
  };
}

export function modelSupportsCombinedTools(model: string): boolean {
  const lower = model.trim().toLowerCase();
  if (!lower) return false;
  return (
    lower.startsWith('gemini-3') ||
    lower.startsWith('gemini-4') ||
    lower.includes('helium') ||
    lower.includes('hydrogen')
  );
}

export class GeminiApiError extends Error {
  readonly kind: GeminiErrorKind;
  readonly status?: number;
  readonly model?: string;
  readonly emptyReason?: 'max_tokens' | 'safety' | 'recitation' | 'other';
  readonly retryDelayMs?: number;

  constructor(
    message: string,
    kind: GeminiErrorKind,
    options?: {
      status?: number;
      model?: string;
      emptyReason?: 'max_tokens' | 'safety' | 'recitation' | 'other';
      retryDelayMs?: number;
    },
  ) {
    super(message);
    this.name = 'GeminiApiError';
    this.kind = kind;
    this.status = options?.status;
    this.model = options?.model;
    this.emptyReason = options?.emptyReason;
    this.retryDelayMs = options?.retryDelayMs;
  }
}

export interface GroundedSource {
  title: string;
  url: string;
  domain?: string;
  sourceType?: 'institutional' | 'peer_reviewed' | 'preprint' | 'news' | 'web' | 'video';
  retrievedAt?: string;
  publishedAt?: string;
  eventDate?: string;
  query?: string;
  snippet?: string;
  verificationStatus?: 'verified_retrieval_metadata' | 'unverified';
  provider?: 'gemini' | 'groq';
}

export interface GeminiCallOptions {
  apiKey: string;
  prompt: string;
  contents?: GeminiContent[];
  systemInstruction?: string;
  selectedModel?: string;
  discoveredModels?: readonly string[];
  enableGoogleSearch?: boolean;
  functionDeclarations?: readonly GeminiFunctionDeclaration[];
  toolConfig?: GeminiToolConfig;
  jsonMode?: boolean;
  thinkingMode?: ThinkingMode;
  taskTier?: GeminiTaskTier;
  useGlobalQuotaLedger?: boolean;
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  session?: GeminiSessionState;
  pacingMs?: number;
  rateLimitRetryMs?: number;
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
  groundingBillingError?: boolean;
  functionCallingStatus?: 'supported' | 'model_switched' | 'not_attempted';
  groundedSources: GroundedSource[];
  searchQueries: string[];
  fallbackHistory: GeminiFallbackEvent[];
  rawContent?: GeminiContent;
  functionCalls?: GeminiFunctionCall[];
  invalidFunctionCalls?: number;
  httpAttempts?: number;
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
  retryDelayMs?: number;
}

function parseRetryDelayMs(raw: unknown): number | undefined {
  if (typeof raw !== 'string') return undefined;
  const match = raw.trim().match(/^(\d+(?:\.\d+)?)s$/i);
  if (!match) return undefined;
  const seconds = Number(match[1]);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return Math.min(4000, Math.max(250, Math.round(seconds * 1000)));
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
    let retryDelayMs: number | undefined;
    for (const d of details) {
      if (!isPlainRecord(d)) continue;
      if (typeof d.reason === 'string') reasons.push(d.reason);
      if (retryDelayMs == null && d.retryDelay != null) {
        retryDelayMs = parseRetryDelayMs(d.retryDelay);
      }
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
      retryDelayMs,
    };
  } catch {
    return empty;
  }
}

/**
 * Recursively normalizes a Gemini Function Calling parameter JSON schema:
 * - Removes null, undefined, non-finite numbers, objects, and empty/whitespace-only strings from `enum`.
 * - Trims valid string enum values and deduplicates while preserving order.
 * - Never emits an empty `enum: []` array; omits `enum` when no valid values remain.
 * - Never fabricates replacement defaults; preserves types, descriptions, defaults, and required semantics.
 */
export function normalizeGeminiSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'enum') {
      if (!Array.isArray(value)) continue;
      const cleaned: unknown[] = [];
      const seen = new Set<string>();
      for (const entry of value) {
        if (entry === null || entry === undefined) continue;
        if (typeof entry === 'string') {
          const trimmed = entry.trim();
          if (!trimmed) continue;
          const dedupeKey = `s:${trimmed}`;
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey);
            cleaned.push(trimmed);
          }
          continue;
        }
        if (typeof entry === 'number') {
          if (!Number.isFinite(entry)) continue;
          const dedupeKey = `n:${entry}`;
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey);
            cleaned.push(entry);
          }
          continue;
        }
        if (typeof entry === 'boolean') {
          const dedupeKey = `b:${String(entry)}`;
          if (!seen.has(dedupeKey)) {
            seen.add(dedupeKey);
            cleaned.push(entry);
          }
        }
      }
      if (cleaned.length > 0) {
        out.enum = cleaned;
      }
      continue;
    }

    if (key === 'properties' && isPlainRecord(value)) {
      const nextProps: Record<string, unknown> = {};
      for (const [propName, propSchema] of Object.entries(value)) {
        nextProps[propName] = isPlainRecord(propSchema)
          ? normalizeGeminiSchema(propSchema)
          : propSchema;
      }
      out.properties = nextProps;
      continue;
    }

    if (key === 'items' && isPlainRecord(value)) {
      out.items = normalizeGeminiSchema(value);
      continue;
    }

    if ((key === 'anyOf' || key === 'oneOf' || key === 'allOf') && Array.isArray(value)) {
      out[key] = value.map((item) => (isPlainRecord(item) ? normalizeGeminiSchema(item) : item));
      continue;
    }

    if (key === 'additionalProperties' && isPlainRecord(value)) {
      out.additionalProperties = normalizeGeminiSchema(value);
      continue;
    }

    out[key] = value;
  }
  return out;
}

/**
 * Applies `normalizeGeminiSchema()` to every Function Calling declaration without mutating inputs.
 */
export function normalizeGeminiFunctionDeclarations(
  declarations: readonly GeminiFunctionDeclaration[],
): GeminiFunctionDeclaration[] {
  return declarations.map((decl) => {
    if (!decl.parameters || !isPlainRecord(decl.parameters)) {
      return { ...decl };
    }
    return {
      ...decl,
      parameters: normalizeGeminiSchema(decl.parameters),
    };
  });
}

function collectInvalidSchemaEnums(
  schema: Record<string, unknown>,
  path: string,
  issues: string[],
): void {
  if ('enum' in schema) {
    const rawEnum = schema.enum;
    if (!Array.isArray(rawEnum) || rawEnum.length === 0) {
      issues.push(`${path}.enum: cannot be empty`);
    } else {
      for (let i = 0; i < rawEnum.length; i += 1) {
        const entry = rawEnum[i];
        if (entry === null || entry === undefined) {
          issues.push(`${path}.enum[${i}]: cannot be null/undefined`);
        } else if (typeof entry === 'string' && !entry.trim()) {
          issues.push(`${path}.enum[${i}]: cannot be empty`);
        } else if (typeof entry === 'number' && !Number.isFinite(entry)) {
          issues.push(`${path}.enum[${i}]: invalid number`);
        } else if (
          typeof entry !== 'string' &&
          typeof entry !== 'number' &&
          typeof entry !== 'boolean'
        ) {
          issues.push(`${path}.enum[${i}]: invalid enum value type`);
        }
      }
    }
  }

  if (isPlainRecord(schema.properties)) {
    for (const [propName, propSchema] of Object.entries(schema.properties)) {
      if (isPlainRecord(propSchema)) {
        collectInvalidSchemaEnums(propSchema, `${path}.properties[${propName}]`, issues);
      }
    }
  }
  if (isPlainRecord(schema.items)) {
    collectInvalidSchemaEnums(schema.items, `${path}.items`, issues);
  }
  for (const compositeKey of ['anyOf', 'oneOf', 'allOf'] as const) {
    const list = schema[compositeKey];
    if (Array.isArray(list)) {
      for (let i = 0; i < list.length; i += 1) {
        const item = list[i];
        if (isPlainRecord(item)) {
          collectInvalidSchemaEnums(item, `${path}.${compositeKey}[${i}]`, issues);
        }
      }
    }
  }
  if (isPlainRecord(schema.additionalProperties)) {
    collectInvalidSchemaEnums(
      schema.additionalProperties,
      `${path}.additionalProperties`,
      issues,
    );
  }
}

/**
 * Validates serialized Function Calling declarations for any empty or invalid `enum` constraints.
 * Returns exact diagnostic paths (empty array when all declarations are valid).
 */
export function findInvalidGeminiSchemaEnums(
  declarations: readonly GeminiFunctionDeclaration[],
): string[] {
  const issues: string[] = [];
  for (let i = 0; i < declarations.length; i += 1) {
    const decl = declarations[i];
    if (!decl?.parameters || !isPlainRecord(decl.parameters)) continue;
    collectInvalidSchemaEnums(
      decl.parameters,
      `${decl.name || `function_declarations[${i}]`}.parameters`,
      issues,
    );
  }
  return issues;
}

function extractSchemaErrorDetail(
  rawMsg: string,
  declarations?: readonly GeminiFunctionDeclaration[],
): string | undefined {
  if (!rawMsg) return undefined;
  const fnMatch = rawMsg.match(/function_?declarations\[(\d+)\]/i);
  const propBracketMatch = rawMsg.match(/properties\[([^\]]+)\]/i);
  const propDotMatch = rawMsg.match(/properties\.([A-Za-z0-9_]+)/i);
  const fnIdx = fnMatch ? Number(fnMatch[1]) : undefined;
  const fnName =
    fnIdx !== undefined && Number.isInteger(fnIdx) && declarations?.[fnIdx]?.name
      ? declarations[fnIdx].name
      : fnIdx !== undefined
        ? `function_declarations[${fnIdx}]`
        : undefined;
  const paramName = propBracketMatch?.[1] ?? propDotMatch?.[1];
  if (fnName && paramName) return `${fnName}.${paramName}`;
  if (fnName) return fnName;
  if (paramName) return paramName;
  return undefined;
}

function isFunctionSchemaValidationMessage(combined: string): boolean {
  return (
    /\b(?:invalid json schema|unknown field|cannot find field|missing type|expected object|invalid property|invalid parameter|enum value|malformed|cannot be empty)\b/i.test(
      combined,
    ) ||
    combined.includes('parameters.properties[') ||
    combined.includes('parameters.properties.') ||
    combined.includes('parameters.') ||
    combined.includes('function_declarations[') ||
    combined.includes('functiondeclarations[')
  );
}

export function classifyHttpError(
  status: number,
  body: ParsedErrorDetails,
  model: string,
  apiKey: string,
  withGoogleSearch: boolean,
  withFunctionDeclarations = false,
  functionDeclarations?: readonly GeminiFunctionDeclaration[],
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
  // Detect Function Calling schema/parameter validation bugs BEFORE billing, combined-tool,
  // grounding, or model-capability checks so they are never mislabeled or retried across models.
  if (status === 400 && withFunctionDeclarations && isFunctionSchemaValidationMessage(combined)) {
    const detail = extractSchemaErrorDetail(rawMsg, functionDeclarations);
    const label = detail ? ` (${detail})` : '';
    return new GeminiApiError(
      `خطای اسکیما در تعریف ابزار Function Calling${label}: ${rawMsg || 'ساختار پارامترها نامعتبر است.'}`,
      'function_calling_schema_error',
      { status, model },
    );
  }
  if (status === 402 || combined.includes('billing') || combined.includes('payment required')) {
    return new GeminiApiError(
      'محدودیت صورتحساب (Billing) روی این پروژه Gemini API فعال است.',
      'billing_restriction',
      { status, model },
    );
  }
  if (status === 403) {
    if (
      combined.includes('api_key_invalid') ||
      combined.includes('api key not valid') ||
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
    if (combined.includes('permission_denied') || combined.includes('forbidden')) {
      return new GeminiApiError(
        rawMsg || 'خطای دسترسی (PERMISSION_DENIED) برای این مدل یا کلید Gemini.',
        'permission_denied',
        { status, model },
      );
    }
    return new GeminiApiError(rawMsg || 'دسترسی به این مدل Gemini مسدود است.', 'model_missing', {
      status,
      model,
    });
  }
  const looksLikeCombinedToolRejection =
    status === 400 &&
    withGoogleSearch &&
    withFunctionDeclarations &&
    (combined.includes('function') ||
      combined.includes('tool') ||
      combined.includes('together') ||
      combined.includes('combination') ||
      combined.includes('unsupported'));
  if (
    !looksLikeCombinedToolRejection &&
    withGoogleSearch &&
    (combined.includes('google_search') || combined.includes('grounding'))
  ) {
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
  if (status === 400 && combined.includes('thinking')) {
    return new GeminiApiError(rawMsg || `تنظیم تفکر مدل ${model} پشتیبانی نشد.`, 'bad_request', {
      status,
      model,
    });
  }
  // Distinctly classify model-level Function Calling capability rejection vs malformed tool schema/arguments.
  if (withFunctionDeclarations && !withGoogleSearch && (status === 400 || status === 404)) {
    const looksLikeSchemaBug =
      /\b(?:invalid json schema|unknown field|cannot find field|missing type|expected object|invalid property|invalid parameter|enum value|malformed)\b/i.test(
        combined,
      ) ||
      (combined.includes('parameters.') ||
        combined.includes('function_declarations[') ||
        combined.includes('functiondeclarations['));
    const looksLikeCapabilityUnsupported =
      !looksLikeSchemaBug &&
      (/function[ _-]?calling.{0,40}(?:not enabled|not supported|unsupported|unavailable|disabled)/i.test(
        combined,
      ) ||
        /(?:does not|doesn't|do not|cannot|can't)\s+support\s+(?:function[ _-]?calling|function declarations?|tool[ _-]?use|tools)/i.test(
          combined,
        ) ||
        /tool[ _-]?(?:use|calling|declarations?).{0,40}(?:not enabled|not supported|unsupported|unavailable|disabled)/i.test(
          combined,
        ) ||
        /tools?\s+(?:are|is)\s+(?:not supported|unsupported|not enabled)/i.test(combined));
    if (looksLikeCapabilityUnsupported) {
      return new GeminiApiError(
        rawMsg || `مدل ${model} از Function Calling پشتیبانی نمی‌کند.`,
        'function_calling_unsupported',
        { status, model },
      );
    }
  }
  if (status === 404 || combined.includes('not found') || combined.includes('is not supported')) {
    return new GeminiApiError(`مدل ${model} در دسترس نیست.`, 'model_missing', { status, model });
  }
  if (status === 429 || body.status === 'RESOURCE_EXHAUSTED') {
    const isZeroLimit = combined.includes('limit: 0');
    const isTokensPerMinute =
      combined.includes('tokensperminute') ||
      combined.includes('tokens_per_minute') ||
      /\btpm\b/.test(combined);
    const isPerMinute =
      combined.includes('perminute') ||
      combined.includes('per_minute') ||
      combined.includes('requestsperminute') ||
      /\brpm\b/.test(combined);
    const isPerDay =
      !isPerMinute &&
      !isTokensPerMinute &&
      (combined.includes('perday') ||
        combined.includes('per_day') ||
        combined.includes('requestsperday') ||
        combined.includes('daily'));
    if (isZeroLimit) {
      return new GeminiApiError(
        `مدل ${model} در طرح رایگان این کلید فعال نیست (limit: 0)؛ مدل جایگزین بررسی می‌شود.`,
        'model_missing',
        { status, model },
      );
    }
    if (isTokensPerMinute) {
      return new GeminiApiError(
        `محدودیت توکن در دقیقه (TPM) برای مدل ${model} رخ داد${body.retryDelayMs ? ` (تلاش مجدد ~${Math.round(body.retryDelayMs / 1000)} ثانیه)` : ''}.`,
        'tpm_exceeded',
        { status, model, retryDelayMs: body.retryDelayMs },
      );
    }
    if (isPerDay) {
      return new GeminiApiError(`سهمیه روزانه (RPD) مدل ${model} تمام شده است.`, 'quota_daily', {
        status,
        model,
      });
    }
    if (isPerMinute) {
      return new GeminiApiError(
        `محدودیت نرخ موقت (RPM) برای مدل ${model} رخ داد${body.retryDelayMs ? ` (تلاش مجدد ~${Math.round(body.retryDelayMs / 1000)} ثانیه)` : ''}؛ چند لحظه بعد یا با مدل جایگزین ادامه داده می‌شود.`,
        'rate_limit',
        { status, model, retryDelayMs: body.retryDelayMs },
      );
    }
    return new GeminiApiError(
      rawMsg
        ? `پاسخ RESOURCE_EXHAUSTED نامشخص از Gemini (${model}): ${rawMsg}`
        : `پاسخ RESOURCE_EXHAUSTED نامشخص برای مدل ${model} رخ داد (نوع محدودیت روزانه/دقیقه‌ای از API مشخص نشد).`,
      'resource_exhausted_unknown',
      { status, model, retryDelayMs: body.retryDelayMs },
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

function buildThinkingConfig(
  model: string,
  thinkingMode: ThinkingMode,
  forceDisable: boolean,
): Record<string, unknown> | undefined {
  const lower = model.toLowerCase();
  // Gemini 2.5 models support explicit integer thinkingBudget (0 disables hidden thought burn).
  if (lower.startsWith('gemini-2.5')) {
    if (forceDisable || thinkingMode === 'none') {
      return { thinkingBudget: 0 };
    }
    if (thinkingMode === 'low') {
      return { thinkingBudget: 256 };
    }
    return { thinkingBudget: 1024 };
  }
  // Gemini 3 / Gemini 4 Hydrogen / Helium: omit thinkingConfig when disabled or 'none'.
  // When active ('low' | 'balanced'), use bounded thinkingLevel 'LOW' (never 'MINIMAL' on 4-hydrogen).
  if (forceDisable || thinkingMode === 'none') {
    return undefined;
  }
  if (
    lower.startsWith('gemini-3') ||
    lower.startsWith('gemini-4') ||
    lower.includes('helium') ||
    lower.includes('hydrogen')
  ) {
    return { thinkingLevel: 'LOW' };
  }
  return undefined;
}

interface ExtractedPayload {
  text: string;
  sources: GroundedSource[];
  queries: string[];
  finishReason: string;
  blockReason: string;
  thoughtsTokenCount: number;
  rawContent?: GeminiContent;
  functionCalls: GeminiFunctionCall[];
  invalidFunctionCalls: number;
}

function cloneRawContent(raw: Record<string, unknown>): GeminiContent | undefined {
  if (!Array.isArray(raw.parts)) return undefined;
  try {
    const cloned: unknown = JSON.parse(JSON.stringify(raw));
    if (!isPlainRecord(cloned) || !Array.isArray(cloned.parts)) return undefined;
    const parts: GeminiContentPart[] = [];
    for (const item of cloned.parts) {
      if (isPlainRecord(item)) {
        parts.push(item);
      }
    }
    return {
      role: typeof cloned.role === 'string' && cloned.role.trim() ? cloned.role : 'model',
      parts,
    };
  } catch {
    return undefined;
  }
}

function extractGroundingAndText(payload: unknown): ExtractedPayload {
  const sources: GroundedSource[] = [];
  const seenUrls = new Set<string>();
  const queries: string[] = [];
  const seenQueries = new Set<string>();
  const textParts: string[] = [];
  const functionCalls: GeminiFunctionCall[] = [];
  let invalidFunctionCalls = 0;
  let rawContent: GeminiContent | undefined;
  let finishReason = '';
  let blockReason = '';
  let thoughtsTokenCount = 0;

  if (!isPlainRecord(payload)) {
    return {
      text: '',
      sources,
      queries,
      finishReason,
      blockReason,
      thoughtsTokenCount,
      functionCalls,
      invalidFunctionCalls,
    };
  }

  if (
    isPlainRecord(payload.promptFeedback) &&
    typeof payload.promptFeedback.blockReason === 'string'
  ) {
    blockReason = payload.promptFeedback.blockReason;
  }
  if (
    isPlainRecord(payload.usageMetadata) &&
    typeof payload.usageMetadata.thoughtsTokenCount === 'number'
  ) {
    thoughtsTokenCount = payload.usageMetadata.thoughtsTokenCount;
  }

  if (!Array.isArray(payload.candidates)) {
    return {
      text: '',
      sources,
      queries,
      finishReason,
      blockReason,
      thoughtsTokenCount,
      functionCalls,
      invalidFunctionCalls,
    };
  }

  for (let ci = 0; ci < payload.candidates.length; ci += 1) {
    const cand = payload.candidates[ci];
    if (!isPlainRecord(cand)) continue;
    if (ci === 0 && typeof cand.finishReason === 'string') {
      finishReason = cand.finishReason;
    }
    if (ci === 0 && isPlainRecord(cand.content) && Array.isArray(cand.content.parts)) {
      rawContent = cloneRawContent(cand.content);
      for (const part of cand.content.parts) {
        if (!isPlainRecord(part)) continue;
        if (isPlainRecord(part.functionCall)) {
          const fc = part.functionCall;
          const name = typeof fc.name === 'string' ? fc.name.trim() : '';
          if (!name) {
            invalidFunctionCalls += 1;
            continue;
          }
          if (fc.args !== undefined && !isPlainRecord(fc.args)) {
            invalidFunctionCalls += 1;
            continue;
          }
          const parsedCall: GeminiFunctionCall = {
            name,
            args: isPlainRecord(fc.args) ? fc.args : {},
          };
          if (typeof fc.id === 'string' && fc.id.trim()) {
            parsedCall.id = fc.id.trim();
          }
          functionCalls.push(parsedCall);
          continue;
        }
        if (part.thought === true) continue;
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
  return {
    text: textParts.join('').trim(),
    sources,
    queries,
    finishReason,
    blockReason,
    thoughtsTokenCount,
    rawContent,
    functionCalls,
    invalidFunctionCalls,
  };
}

function buildEmptyDiagnosticError(model: string, extracted: ExtractedPayload): GeminiApiError {
  const blockOrFinish = extracted.blockReason || extracted.finishReason;
  if (
    extracted.blockReason ||
    extracted.finishReason === 'SAFETY' ||
    extracted.finishReason === 'PROHIBITED_CONTENT' ||
    extracted.finishReason === 'BLOCKLIST'
  ) {
    return new GeminiApiError(
      `مدل ${model} پاسخ را به دلیل فیلتر ایمنی (${blockOrFinish}) تولید نکرد.`,
      'empty',
      { model, emptyReason: 'safety' },
    );
  }
  if (extracted.finishReason === 'RECITATION') {
    return new GeminiApiError(
      `مدل ${model} به دلیل محدودیت بازتولید متن (RECITATION) خروجی نداد.`,
      'empty',
      { model, emptyReason: 'recitation' },
    );
  }
  if (extracted.finishReason === 'MAX_TOKENS') {
    return new GeminiApiError(
      `مدل ${model} سقف توکن خروجی را با ${extracted.thoughtsTokenCount || 'کل'} توکن تفکر پنهان پر کرد و متنی ننوشت.`,
      'empty',
      { model, emptyReason: 'max_tokens' },
    );
  }
  return new GeminiApiError(
    `پاسخ مدل ${model} خالی بود (${extracted.finishReason || 'بدون متن خروجی'}).`,
    'empty',
    { model, emptyReason: 'other' },
  );
}

function waitAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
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
      return 'اتمام سهمیه روزانه (RPD)';
    case 'model_missing':
      return 'مدل در دسترس نبود';
    case 'function_calling_unsupported':
      return 'عدم پشتیبانی از Function Calling';
    case 'function_calling_schema_error':
      return 'خطای اسکیما در تعریف ابزار Function Calling';
    case 'rate_limit':
      return 'محدودیت نرخ موقت (RPM)';
    case 'tpm_exceeded':
      return 'محدودیت توکن در دقیقه (TPM)';
    case 'resource_exhausted_unknown':
      return 'محدودیت نامشخص RESOURCE_EXHAUSTED';
    case 'permission_denied':
      return 'عدم مجوز دسترسی (403)';
    case 'billing_restriction':
      return 'محدودیت صورتحساب (Billing)';
    case 'grounding_unavailable':
      return 'عدم پشتیبانی/سهمیه Google Search';
    case 'budget_exhausted':
      return 'اتمام بودجه درخواست‌های این اجرا';
    case 'empty':
      return err.emptyReason === 'max_tokens' ? 'پرشدن سقف توکن تفکر' : 'پاسخ خالی مدل';
    case 'timeout':
      return 'وقفه زمانی';
    default:
      return 'خطای موقت';
  }
}

interface SingleModelAttemptConfig {
  withGoogleSearch: boolean;
  withFunctionDeclarations: boolean;
  stripThinking: boolean;
  forceDisableThinking: boolean;
  overrideMaxOutputTokens?: number;
}

async function callSingleModel(
  model: string,
  options: GeminiCallOptions,
  attempt: SingleModelAttemptConfig,
): Promise<{
  text: string;
  sources: GroundedSource[];
  queries: string[];
  sentThinking: boolean;
  rawContent?: GeminiContent;
  functionCalls: GeminiFunctionCall[];
  invalidFunctionCalls: number;
}> {
  const session = options.session;
  if (
    session &&
    typeof session.maxHttpAttempts === 'number' &&
    session.httpAttempts >= session.maxHttpAttempts
  ) {
    throw new GeminiApiError(
      `سقف ایمن درخواست‌های Gemini در این اجرا (${session.maxHttpAttempts} درخواست) پر شد؛ نتایج جزئی حفظ می‌شوند.`,
      'budget_exhausted',
      { model },
    );
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const endpoint = `${GEMINI_API_BASE}/models/${encodeURIComponent(model)}:generateContent`;
  const thinkingMode = options.thinkingMode ?? 'low';
  const maxOutputTokens = attempt.overrideMaxOutputTokens ?? options.maxOutputTokens ?? 4096;
  const useFunctionDeclarations =
    attempt.withFunctionDeclarations &&
    Boolean(options.functionDeclarations && options.functionDeclarations.length > 0);

  const generationConfig: Record<string, unknown> = {
    temperature: options.temperature ?? 0.35,
    maxOutputTokens,
  };
  // Gemini API rejects responseMimeType: 'application/json' when combined with google_search
  // or function calling tool declarations.
  if (options.jsonMode && !attempt.withGoogleSearch && !useFunctionDeclarations) {
    generationConfig.responseMimeType = 'application/json';
  }

  let sentThinking = false;
  if (!attempt.stripThinking) {
    const thinkingCfg = buildThinkingConfig(model, thinkingMode, attempt.forceDisableThinking);
    if (thinkingCfg) {
      generationConfig.thinkingConfig = thinkingCfg;
      sentThinking = true;
    }
  }

  const contentsPayload =
    options.contents && options.contents.length > 0
      ? options.contents
      : [{ role: 'user', parts: [{ text: options.prompt }] }];

  const body: Record<string, unknown> = {
    contents: contentsPayload,
    generationConfig,
  };
  if (options.systemInstruction?.trim()) {
    body.systemInstruction = {
      parts: [{ text: options.systemInstruction.trim() }],
    };
  }
  const tools: Array<Record<string, unknown>> = [];
  let normalizedDeclarations: GeminiFunctionDeclaration[] | undefined;
  if (useFunctionDeclarations && options.functionDeclarations) {
    normalizedDeclarations = normalizeGeminiFunctionDeclarations(options.functionDeclarations);
    const invalidEnums = findInvalidGeminiSchemaEnums(normalizedDeclarations);
    if (invalidEnums.length > 0) {
      throw new GeminiApiError(
        `خطای اسکیما در تعریف ابزار Function Calling (${invalidEnums[0]})`,
        'function_calling_schema_error',
        { status: 400, model },
      );
    }
    tools.push({ functionDeclarations: normalizedDeclarations });
  }
  if (attempt.withGoogleSearch) {
    tools.push({ google_search: {} });
  }
  if (tools.length > 0) {
    body.tools = tools;
    if (useFunctionDeclarations && options.toolConfig) {
      body.toolConfig = options.toolConfig;
    }
  }

  if (session) {
    session.httpAttempts += 1;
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
    const rawText = await res.text().catch(() => '');
    if (!res.ok) {
      throw classifyHttpError(
        res.status,
        parseErrorBody(rawText),
        model,
        options.apiKey,
        attempt.withGoogleSearch,
        useFunctionDeclarations,
        normalizedDeclarations,
      );
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new GeminiApiError(
        `پاسخ دریافتی از سرور Gemini برای مدل ${model} قالب JSON معتبر نداشت.`,
        'server',
        { model },
      );
    }
    const extracted = extractGroundingAndText(payload);
    if (!extracted.text && extracted.functionCalls.length === 0) {
      throw buildEmptyDiagnosticError(model, extracted);
    }
    return {
      text: extracted.text,
      sources: extracted.sources,
      queries: extracted.queries,
      sentThinking,
      rawContent: extracted.rawContent,
      functionCalls: extracted.functionCalls,
      invalidFunctionCalls: extracted.invalidFunctionCalls,
    };
  } catch (err) {
    if (err instanceof GeminiApiError) throw err;
    if (options.signal?.aborted) throw makeAbortError();
    if (merged.didTimeout()) {
      throw new GeminiApiError(`زمان پاسخ‌دهی مدل ${model} به پایان رسید.`, 'timeout', { model });
    }
    throw new GeminiApiError('خطای شبکه در اتصال به Gemini API.', 'network', { model });
  } finally {
    if (options.session) {
      options.session.lastRequestEndedAt = Date.now();
    }
    merged.dispose();
  }
}

function buildOrderedCandidatesForSession(
  selectedModel: string,
  discoveredModels: readonly string[] | undefined,
  session: GeminiSessionState | undefined,
  options?: {
    taskTier?: GeminiTaskTier;
    useGlobalLedger?: boolean;
  },
): string[] {
  const isAuto = !selectedModel || selectedModel === 'auto';
  const rawBase = buildGeminiFallbackChain(selectedModel, discoveredModels);
  const base =
    isAuto && options?.taskTier === 'light' ? orderModelsForTaskTier(rawBase, 'light') : rawBase;
  const ledger = options?.useGlobalLedger ? getGlobalGeminiQuotaLedger() : null;

  const now = Date.now();
  const nonExhausted = base.filter(
    (m) =>
      !session?.exhaustedDailyModels.has(m) &&
      !ledger?.isModelExhaustedToday(m, now) &&
      !ledger?.isModelUnavailableToday(m, now),
  );
  if (nonExhausted.length === 0) return [];

  const fresh: string[] = [];
  const cooling: string[] = [];
  for (const m of nonExhausted) {
    const sessionUntil = session?.cooldownModels.get(m) ?? 0;
    const ledgerCooldown = ledger?.getModelCooldownMs(m, now) ?? 0;
    if (sessionUntil > now || ledgerCooldown > 0) {
      cooling.push(m);
    } else {
      fresh.push(m);
    }
  }

  // For balanced/default calls in auto mode, promote the last working model inside the same run
  // (or from the same Pacific day ledger) so subsequent calls avoid re-hitting dead models.
  // For 'light' tasks, keep high-RPD Flash-Lite/Flash priority so frontier daily quota is preserved.
  const preferred =
    isAuto && options?.taskTier !== 'light'
      ? (session?.preferredWorkingModel ?? ledger?.getLastWorkingModel(now))
      : undefined;
  if (preferred && fresh.includes(preferred)) {
    return [preferred, ...fresh.filter((m) => m !== preferred), ...cooling];
  }
  return [...fresh, ...cooling];
}

export async function generateWithGemini(options: GeminiCallOptions): Promise<GeminiCallResult> {
  const cleanKey = options.apiKey.trim();
  if (!cleanKey) {
    throw new GeminiApiError('ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.', 'no_key');
  }

  const session = options.session;
  const useGlobalLedger = options.useGlobalQuotaLedger ?? !options.fetchImpl;
  const ledger = useGlobalLedger ? getGlobalGeminiQuotaLedger() : null;
  const pacingMs = options.pacingMs ?? (options.fetchImpl ? 0 : 1400);
  const rateLimitRetryMs = options.rateLimitRetryMs ?? (options.fetchImpl ? 0 : 2200);

  const hasFunctionsRequested = Boolean(
    options.functionDeclarations && options.functionDeclarations.length > 0,
  );
  const rawCandidates = buildOrderedCandidatesForSession(
    options.selectedModel ?? 'auto',
    options.discoveredModels,
    session,
    {
      taskTier: options.taskTier,
      useGlobalLedger,
    },
  );
  // Skip only models actually verified as Function Calling unsupported (never filter by model name).
  const candidates = hasFunctionsRequested
    ? rawCandidates.filter(
        (m) =>
          !session?.functionCallingUnsupportedModels?.has(m) &&
          ledger?.getFunctionCallingCapability(m) !== 'unsupported',
      )
    : rawCandidates;
  if (candidates.length === 0) {
    if (hasFunctionsRequested && rawCandidates.length > 0) {
      throw new GeminiApiError(
        'هیچ‌یک از مدل‌های در دسترس روی این کلید از Function Calling پشتیبانی نمی‌کنند.',
        'function_calling_unsupported',
      );
    }
    const baseChain = buildGeminiFallbackChain(
      options.selectedModel ?? 'auto',
      options.discoveredModels,
    );
    const now = Date.now();
    const allUnavailable =
      baseChain.length > 0 && baseChain.every((m) => ledger?.isModelUnavailableToday(m, now));
    if (allUnavailable) {
      throw new GeminiApiError(
        'هیچ‌یک از مدل‌های شناسایی‌شده روی این کلید فعال نیستند. در تنظیمات روی «Discover models» بزنید تا مدل‌های فعال دوباره خوانده شوند.',
        'model_missing',
      );
    }
    throw new GeminiApiError(
      'سهمیه روزانه همه مدل‌های رایگان فعال در این روز به پایان رسیده است.',
      'quota_daily',
    );
  }

  const wantSearch = Boolean(options.enableGoogleSearch);
  let searchDisabled = Boolean(session?.groundingBlocked);
  let groundingWarning: string | undefined = searchDisabled
    ? 'جستجوی زنده Google Search در مرحله قبل برای این کلید در دسترس نبود؛ بدون وب زنده ادامه داده شد.'
    : undefined;
  const fallbackHistory: GeminiFallbackEvent[] = [];
  const attemptSummaries: Array<{ model: string; kind: GeminiErrorKind; reason: string }> = [];
  let lastError: GeminiApiError | null = null;

  const pushFallback = (fromModel: string, toModel: string, reason: string) => {
    const exists = fallbackHistory.some(
      (e) => e.fromModel === fromModel && e.toModel === toModel && e.reason === reason,
    );
    if (!exists) {
      fallbackHistory.push({ fromModel, toModel, reason });
    }
  };

  let groundingBillingError = Boolean(session?.groundingBillingBlocked);
  let sawFcUnsupportedSwitch = false;

  for (let i = 0; i < candidates.length; i += 1) {
    if (options.signal?.aborted) throw makeAbortError();
    const model = candidates[i];
    options.onModelAttempt?.(model, i, candidates.length);

    const hasFunctions = hasFunctionsRequested;
    const useFunctionsThisAttempt = hasFunctions;
    let useSearchThisAttempt =
      wantSearch &&
      !searchDisabled &&
      (!hasFunctions || (!session?.combinedToolsUnsupported && modelSupportsCombinedTools(model)));
    let stripThinking = false;
    let forceDisableThinking = false;
    let overrideMaxOutputTokens: number | undefined;
    let retriedNoThinkingEmpty = false;
    let retriedRateLimit = false;
    let attemptsForModel = 0;

    while (attemptsForModel < 5) {
      attemptsForModel += 1;

      if (pacingMs > 0) {
        let waitMs = 0;
        if (session && session.lastRequestEndedAt > 0) {
          const elapsed = Date.now() - session.lastRequestEndedAt;
          if (elapsed < pacingMs) waitMs = Math.max(waitMs, pacingMs - elapsed);
        }
        if (ledger) {
          waitMs = Math.max(waitMs, ledger.getRecommendedWaitMs(model, { minSpacingMs: pacingMs }));
        }
        if (waitMs > 0) {
          await waitAbortable(waitMs, options.signal);
        }
      }

      ledger?.recordModelRequest(model);

      try {
        const result = await callSingleModel(model, options, {
          withGoogleSearch: useSearchThisAttempt,
          withFunctionDeclarations: useFunctionsThisAttempt,
          stripThinking,
          forceDisableThinking,
          overrideMaxOutputTokens,
        });
        if (session) {
          session.preferredWorkingModel = model;
          session.cooldownModels.delete(model);
        }
        if (ledger) {
          ledger.clearModelCooldown(model);
          if (useFunctionsThisAttempt) {
            ledger.setFunctionCallingCapability(model, 'supported');
          }
          if (options.taskTier !== 'light') {
            ledger.setLastWorkingModel(model);
          }
        }
        return {
          text: result.text,
          model,
          // Truthful grounding: only true when Google Search was requested AND returned usable sources.
          grounded: useSearchThisAttempt && result.sources.length > 0,
          groundingWarning,
          groundingBlocked: Boolean(session?.groundingBlocked) || (wantSearch && searchDisabled),
          groundingBillingError,
          functionCallingStatus: !useFunctionsThisAttempt
            ? 'not_attempted'
            : sawFcUnsupportedSwitch
              ? 'model_switched'
              : 'supported',
          groundedSources: result.sources,
          searchQueries: result.queries,
          fallbackHistory,
          rawContent: result.rawContent,
          functionCalls: result.functionCalls,
          invalidFunctionCalls: result.invalidFunctionCalls,
          httpAttempts: session?.httpAttempts ?? 1,
        };
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') throw err;
        const gErr =
          err instanceof GeminiApiError
            ? err
            : new GeminiApiError('خطای ناشناخته در ارتباط با Gemini.', 'network', { model });
        lastError = gErr;

        // Grounding-only Billing recovery: if Billing fails on a request CONTAINING google_search,
        // block Grounding for the current session and retry the SAME model once WITHOUT google_search
        // (preserving Function Calling if present). If the retry WITHOUT google_search also fails
        // with billing_restriction, fall through below and hard-stop immediately.
        if (gErr.kind === 'billing_restriction' && useSearchThisAttempt) {
          useSearchThisAttempt = false;
          searchDisabled = true;
          groundingBillingError = true;
          if (session) {
            session.groundingBlocked = true;
            session.groundingBillingBlocked = true;
          }
          groundingWarning =
            'محدودیت صورتحساب (Billing) فقط هنگام اجرای جستجوی زنده Google Search رخ داد؛ همان مدل یک بار بدون Google Search ادامه یافت.';
          continue;
        }

        if (
          gErr.kind === 'invalid_key' ||
          gErr.kind === 'billing_restriction' ||
          gErr.kind === 'budget_exhausted' ||
          gErr.kind === 'function_calling_schema_error'
        ) {
          throw gErr;
        }

        // If a model rejects thinkingConfig with HTTP 400, strip it cleanly and retry the SAME model.
        if (gErr.kind === 'bad_request' && !stripThinking && /thinking/i.test(gErr.message)) {
          stripThinking = true;
          continue;
        }

        // If combined functionDeclarations + google_search is rejected with HTTP 400,
        // separate tools immediately on the SAME model without cascading or blocking grounding.
        if (useFunctionsThisAttempt && useSearchThisAttempt && gErr.kind === 'bad_request') {
          if (session) {
            session.combinedToolsUnsupported = true;
          }
          useSearchThisAttempt = false;
          continue;
        }

        // Controlled model switching when a specific model does not support Function Calling.
        // Never cache from rate-limit/quota/billing/network errors — only explicit capability rejection.
        if (
          gErr.kind === 'function_calling_unsupported' &&
          useFunctionsThisAttempt &&
          !useSearchThisAttempt
        ) {
          if (session) {
            session.functionCallingUnsupportedModels.add(model);
          }
          ledger?.setFunctionCallingCapability(model, 'unsupported');
          sawFcUnsupportedSwitch = true;
          attemptSummaries.push({ model, kind: gErr.kind, reason: formatFallbackReason(gErr) });
          const nextFcModel = candidates[i + 1];
          if (nextFcModel) {
            pushFallback(model, nextFcModel, formatFallbackReason(gErr));
          }
          break;
        }

        // Genuine tool schema / parameter bug -> fail immediately without burning quota across models.
        if (
          gErr.kind === 'bad_request' &&
          !useSearchThisAttempt &&
          useFunctionsThisAttempt &&
          /function|declaration|tool|schema|unknown field|invalid property|invalid parameter|missing type/i.test(
            gErr.message,
          )
        ) {
          throw gErr;
        }

        // Google Search grounding frequently has separate quota/blocks on free keys.
        // Drop google_search and retry the SAME model once instead of cascading through all models.
        if (
          useSearchThisAttempt &&
          (gErr.kind === 'grounding_unavailable' ||
            gErr.kind === 'rate_limit' ||
            gErr.kind === 'tpm_exceeded' ||
            gErr.kind === 'resource_exhausted_unknown' ||
            gErr.kind === 'quota_daily' ||
            gErr.kind === 'bad_request' ||
            gErr.kind === 'empty')
        ) {
          useSearchThisAttempt = false;
          searchDisabled = true;
          const isPermanentGroundingBlock =
            gErr.kind === 'grounding_unavailable' ||
            gErr.kind === 'quota_daily' ||
            gErr.kind === 'bad_request';
          if (session && isPermanentGroundingBlock) {
            session.groundingBlocked = true;
          }
          groundingWarning =
            gErr.kind === 'empty'
              ? 'پاسخ جستجوی زنده Google Search روی این مدل خالی برگشت؛ این مرحله بدون جستجوی وب زنده اجرا شد.'
              : gErr.kind === 'rate_limit' || gErr.kind === 'tpm_exceeded'
                ? 'محدودیت نرخ موقت (RPM/TPM) روی ابزار Google Search رخ داد؛ این مرحله بدون جستجوی وب زنده اجرا شد تا سهمیه هدر نرود.'
                : 'جستجوی زنده Google Search روی این کلید رایگان در دسترس یا دارای سهمیه نبود؛ این مرحله بدون جستجوی وب زنده اجرا شد تا سهمیه هدر نرود.';
          continue;
        }

        // CRITICAL FIX for "پاسخ مدل ... خالی بود":
        // Recover from thinking-token starvation on the same model by disabling/stripping thinking & raising token ceiling.
        if (
          gErr.kind === 'empty' &&
          !retriedNoThinkingEmpty &&
          gErr.emptyReason !== 'safety' &&
          gErr.emptyReason !== 'recitation'
        ) {
          retriedNoThinkingEmpty = true;
          forceDisableThinking = true;
          const lowerModel = model.toLowerCase();
          if (
            lowerModel.startsWith('gemini-3') ||
            lowerModel.startsWith('gemini-4') ||
            lowerModel.includes('helium') ||
            lowerModel.includes('hydrogen')
          ) {
            stripThinking = true;
          }
          overrideMaxOutputTokens = Math.max(options.maxOutputTokens ?? 4096, 8192);
          continue;
        }

        if (gErr.kind === 'quota_daily') {
          if (session) session.exhaustedDailyModels.add(model);
          ledger?.markModelExhaustedToday(model);
        } else if (gErr.kind === 'model_missing') {
          ledger?.markModelUnavailableToday(model);
        }

        const nextModel = candidates[i + 1];
        if (
          gErr.kind === 'rate_limit' ||
          gErr.kind === 'tpm_exceeded' ||
          gErr.kind === 'resource_exhausted_unknown'
        ) {
          const cooldownMs = Math.max(MODEL_COOLDOWN_MS, gErr.retryDelayMs ?? 0);
          if (session) {
            session.cooldownModels.set(model, Date.now() + cooldownMs);
          }
          ledger?.markModelCooldown(model, cooldownMs);
          if (!nextModel && !retriedRateLimit) {
            retriedRateLimit = true;
            const waitMs = options.fetchImpl
              ? 0
              : Math.max(rateLimitRetryMs, gErr.retryDelayMs ?? 0);
            await waitAbortable(waitMs, options.signal);
            continue;
          }
          attemptSummaries.push({ model, kind: gErr.kind, reason: formatFallbackReason(gErr) });
          if (nextModel) {
            pushFallback(model, nextModel, formatFallbackReason(gErr));
            if (pacingMs > 0) {
              await waitAbortable(350, options.signal);
            }
          }
          break;
        }

        if ((gErr.kind === 'server' || gErr.kind === 'timeout') && attemptsForModel === 1) {
          await waitAbortable(options.fetchImpl ? 0 : 750, options.signal);
          continue;
        }

        attemptSummaries.push({ model, kind: gErr.kind, reason: formatFallbackReason(gErr) });
        if (nextModel) {
          pushFallback(model, nextModel, formatFallbackReason(gErr));
        }
        break;
      }
    }
  }

  if (attemptSummaries.length > 0) {
    const allDaily = attemptSummaries.every((a) => a.kind === 'quota_daily');
    const allMissing = attemptSummaries.every((a) => a.kind === 'model_missing');
    const allFcUnsupported = attemptSummaries.every(
      (a) => a.kind === 'function_calling_unsupported',
    );
    const anyRateLimit = attemptSummaries.some(
      (a) => a.kind === 'rate_limit' || a.kind === 'tpm_exceeded',
    );
    const anyUnknownExhausted = attemptSummaries.some(
      (a) => a.kind === 'resource_exhausted_unknown',
    );
    const anyDaily = attemptSummaries.some((a) => a.kind === 'quota_daily');
    const anyFcUnsupported = attemptSummaries.some(
      (a) => a.kind === 'function_calling_unsupported',
    );
    const summaryLine = attemptSummaries
      .slice(0, 4)
      .map((a) => `${a.model}: ${a.reason}`)
      .join(' · ');
    const extraCount =
      attemptSummaries.length > 4 ? ` (+${attemptSummaries.length - 4} مدل دیگر)` : '';

    if (allFcUnsupported) {
      throw new GeminiApiError(
        `هیچ‌یک از مدل‌های در دسترس روی این کلید از Function Calling پشتیبانی نکردند (${summaryLine}${extraCount}).`,
        'function_calling_unsupported',
      );
    }
    if (allDaily) {
      throw new GeminiApiError(
        `سهمیه روزانه (RPD) همه مدل‌های امتحان شده تمام شده است (${summaryLine}${extraCount}).`,
        'quota_daily',
      );
    }
    if (allMissing) {
      throw new GeminiApiError(
        `مدل‌های امتحان شده روی این کلید در دسترس نیستند (${summaryLine}${extraCount}). دکمه Discover models را بزنید.`,
        'model_missing',
      );
    }
    if (anyRateLimit) {
      throw new GeminiApiError(
        `محدودیت نرخ موقت (RPM/TPM) رخ داد؛ سهمیه روزانه شما لزوماً تمام نشده است (${summaryLine}${extraCount}).`,
        'rate_limit',
      );
    }
    if (anyUnknownExhausted) {
      throw new GeminiApiError(
        `پاسخ RESOURCE_EXHAUSTED نامشخص از Gemini دریافت شد؛ نوع محدودیت از API مشخص نشد (${summaryLine}${extraCount}).`,
        'resource_exhausted_unknown',
      );
    }
    const chosenKind: GeminiErrorKind =
      anyFcUnsupported && lastError?.kind === 'function_calling_unsupported'
        ? 'function_calling_unsupported'
        : anyDaily
          ? 'server'
          : (lastError?.kind ?? 'network');
    throw new GeminiApiError(
      `پاسخی از مدل‌های رایگان دریافت نشد (${summaryLine}${extraCount}).`,
      chosenKind,
    );
  }

  throw (
    lastError ?? new GeminiApiError('هیچ‌یک از مدل‌های رایگان Gemini در دسترس نبودند.', 'network')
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
    const rawText = await res.text().catch(() => '');
    if (!res.ok) {
      throw classifyHttpError(res.status, parseErrorBody(rawText), 'models', cleanKey, false);
    }
    let payload: unknown;
    try {
      payload = JSON.parse(rawText);
    } catch {
      throw new GeminiApiError('پاسخ لیست مدل‌های Gemini قابل خواندن نبود.', 'server');
    }
    const rawModels = isPlainRecord(payload) && Array.isArray(payload.models) ? payload.models : [];
    const found: string[] = [];
    for (const item of rawModels) {
      if (!isPlainRecord(item) || typeof item.name !== 'string') continue;
      const methods = Array.isArray(item.supportedGenerationMethods)
        ? item.supportedGenerationMethods
        : [];
      if (!methods.includes('generateContent')) continue;
      // Note: generateContent support does NOT guarantee Function Calling support;
      // real Function Calling capability is verified dynamically per exact model ID.
      const id = normalizeGeminiModelId(item.name);
      if (!isSupportedGeminiTextModelId(id)) continue;
      found.push(id);
    }
    return sortGeminiModelsByStrength(found).slice(0, 16);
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
  if (discovered.length > 0 && !options?.fetchImpl) {
    getGlobalGeminiQuotaLedger().clearUnavailableModels();
  }
  const requested = options?.selectedModel ?? 'auto';
  const effectiveModel =
    requested !== 'auto' &&
    discovered.length > 0 &&
    !discovered.includes(normalizeGeminiModelId(requested))
      ? 'auto'
      : requested;

  const probe = await generateWithGemini({
    apiKey,
    prompt: 'Reply with exactly: OK',
    selectedModel: effectiveModel,
    discoveredModels: discovered,
    thinkingMode: 'none',
    taskTier: 'balanced',
    pacingMs: 0,
    maxOutputTokens: 1024,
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
