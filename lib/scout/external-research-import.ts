import { z } from 'zod';
import { PACKAGE_TYPE_RESPONSE } from './external-research-package';
import {
  PYTHON_LENGTH_ENUM,
  PYTHON_SINCE_ENUM,
  PYTHON_SORT_ENUM,
  RESEARCH_PACKAGE_SCHEMA_VERSION,
  YOUTUBE_CAPTION_ENUM,
  YOUTUBE_DEFINITION_ENUM,
  YOUTUBE_DURATION_ENUM,
  YOUTUBE_EVENT_TYPE_ENUM,
  YOUTUBE_LANGUAGE_ENUM,
  YOUTUBE_ORDER_ENUM,
  YOUTUBE_REGION_ENUM,
} from './research-engine-catalog';
import {
  canonicalizeWebUrl,
  classifyScientificWebSource,
  extractVideoIdFromPythonRow,
  validateAndDisambiguateQuery,
} from './research-quality-helpers';
import type {
  ChannelAnalyzerTarget,
  CuratedChannelEntry,
  CuratedVideoEntry,
  CuratedWebFinding,
  DiscoveryChannelCandidate,
  DiscoveryWebSignal,
  DiscoveryYoutubeEvidenceEntry,
  EngineExecutionPlan,
  EngineId,
  ExternalPackageStage,
  ExternalScriptAuditIssue,
  ExternalScriptAuditResult,
  ExternalWebSource,
  FactClaimEntry,
  FourEngineResearchSnapshot,
  OpportunityRadarEngineRecord,
  RejectedResearchItem,
  ResearchCurationAudit,
  YouTubeSearchEngineRecord,
} from './research-types';

/**
 * Zero-trust validator and importer for external AI JSON responses.
 * - Rejects prototype-pollution keys (`__proto__`, `constructor`, `prototype`)
 * - Enforces exact `packageType`, `requestId`, `stage`, `projectFingerprint`, major `schemaVersion`, and `roundIndex`
 * - Enforces UTF-8 byte-size limit (`<= 4,000,000` bytes)
 * - Rejects unsafe URL schemes (allows ONLY `http:` and `https:`)
 * - Rejects fabricated internal video/channel IDs not present in the local snapshot
 * - Reconciles Stage B `engineCoverage` counts and verifies `factClaims[].evidenceRefs`
 * - Rejects empty/no-op follow-up payloads
 * - Forces `isPreprint: true` items to `peerReviewed: false`
 * - Marks all external AI web & discovery sources as `ai_reported_unverified`
 */

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function utf8ByteSize(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

function containsForbiddenKey(value: unknown): string | null {
  if (!value || typeof value !== 'object') return null;
  if (Array.isArray(value)) {
    for (const item of value) {
      const hit = containsForbiddenKey(item);
      if (hit) return hit;
    }
    return null;
  }
  for (const [key, entryVal] of Object.entries(value)) {
    if (FORBIDDEN_KEYS.has(key)) return key;
    const hit = containsForbiddenKey(entryVal);
    if (hit) return hit;
  }
  return null;
}

function isSafeHttpUrl(raw: string): boolean {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  if (/[\s<>"]/.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (parsed.username || parsed.password) return false;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return false;
    return true;
  } catch {
    return false;
  }
}

function formatMetricCell(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return String(value);
  }
  return undefined;
}

export function hasValidEnglishSearchQuery(rawQuery: string): boolean {
  const stripped = (rawQuery || '')
    .replace(/[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return false;
  return /\b[A-Za-z]{2,}\b/.test(stripped);
}

const plainRecordSchema = z.record(z.string(), z.unknown());

function asPlainObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const parsed = plainRecordSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

const INVISIBLE_CTRL_RE = /[\uFEFF\u200B-\u200F\u202A-\u202E\u2060-\u2069]/g;

/**
 * Safely unescapes Markdown-escaped structural punctuation (e.g. `\[`, `\]`, `\{`, `\}`, `\_`, `\*`, `\-`, `\(`, `\)`, `\.`, `` \` ``, `\~`)
 * produced by some chat AI UIs when rendering JSON in prose, without touching valid JSON escapes (`\"`, `\\`, `\/`, `\n`, etc.).
 */
function unescapeMarkdownJsonPunctuation(text: string): string {
  return text.replace(/(\\+)([[\]{}_*`~().:!+\-#&<>])/g, (_full, slashes: string, ch: string) => {
    // Odd number of backslashes means the punctuation char itself was markdown-escaped.
    if (slashes.length % 2 === 1) {
      return `${slashes.slice(0, -1)}${ch}`;
    }
    return `${slashes}${ch}`;
  });
}

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

function tryParseJsonCandidate(
  candidate: string,
):
  | { status: 'ok'; data: Record<string, unknown> }
  | { status: 'forbidden'; error: string }
  | { status: 'invalid' } {
  try {
    const reviverState: { forbiddenKey: string | null } = {
      forbiddenKey: null,
    };
    const parsed: unknown = JSON.parse(candidate, (key, value: unknown) => {
      if (key && FORBIDDEN_JSON_KEYS.has(key.toLowerCase())) {
        reviverState.forbiddenKey = key;
      }
      return value;
    });
    if (reviverState.forbiddenKey) {
      return {
        status: 'forbidden',
        error: `کلید ناامن (${reviverState.forbiddenKey}) در پاسخ JSON شناسایی و مسدود شد.`,
      };
    }
    const obj = asPlainObject(parsed);
    if (!obj) return { status: 'invalid' };
    const badKey = containsForbiddenKey(obj);
    if (badKey) {
      return {
        status: 'forbidden',
        error: `کلید ناامن (${badKey}) در پاسخ JSON مسدود شد.`,
      };
    }
    return { status: 'ok', data: obj };
  } catch {
    return { status: 'invalid' };
  }
}

export function extractJsonPayloadFromImportText(rawText: string):
  | {
      ok: true;
      data: Record<string, unknown>;
    }
  | {
      ok: false;
      error: string;
    } {
  const cleaned = rawText.replace(INVISIBLE_CTRL_RE, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'متن ورودی خالی است.' };
  }
  if (utf8ByteSize(cleaned) > 4_000_000) {
    return {
      ok: false,
      error: 'حجم پاسخ بیش از حد مجاز (۴ مگابایت UTF-8) است.',
    };
  }

  const baseCandidates: string[] = [cleaned];
  const pushFenced = (src: string) => {
    const fencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let match: RegExpExecArray | null = fencedRegex.exec(src);
    while (match !== null) {
      const inner = match[1]?.trim();
      if (inner) baseCandidates.push(inner);
      match = fencedRegex.exec(src);
    }
  };
  pushFenced(cleaned);

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    baseCandidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }

  // Pass 1: strict raw JSON parsing
  for (const candidate of baseCandidates) {
    const res = tryParseJsonCandidate(candidate);
    if (res.status === 'ok') return { ok: true, data: res.data };
    if (res.status === 'forbidden') return { ok: false, error: res.error };
  }

  // Pass 2: safe Markdown-unescape recovery (handles `\] }`, `\[`, `\_`, `\{`, `\}`, `` \`\`\` `` from chat AIs)
  const unescapedWhole = unescapeMarkdownJsonPunctuation(cleaned);
  const recoveryCandidates: string[] = [];
  for (const candidate of baseCandidates) {
    const unescaped = unescapeMarkdownJsonPunctuation(candidate);
    if (unescaped !== candidate) recoveryCandidates.push(unescaped);
  }
  if (unescapedWhole !== cleaned) {
    const recFencedRegex = /```(?:json)?\s*([\s\S]*?)```/gi;
    let recMatch: RegExpExecArray | null = recFencedRegex.exec(unescapedWhole);
    while (recMatch !== null) {
      const inner = recMatch[1]?.trim();
      if (inner) recoveryCandidates.push(inner);
      recMatch = recFencedRegex.exec(unescapedWhole);
    }
    const rFirst = unescapedWhole.indexOf('{');
    const rLast = unescapedWhole.lastIndexOf('}');
    if (rFirst >= 0 && rLast > rFirst) {
      recoveryCandidates.push(unescapedWhole.slice(rFirst, rLast + 1));
    }
  }

  for (const candidate of recoveryCandidates) {
    const res = tryParseJsonCandidate(candidate);
    if (res.status === 'ok') return { ok: true, data: res.data };
    if (res.status === 'forbidden') return { ok: false, error: res.error };
  }

  if (firstBrace >= 0 && lastBrace < firstBrace) {
    return {
      ok: false,
      error:
        'ساختار JSON ناقص یا بریده‌شده است (آکولاد پایانی «}» پیدا نشد). از فایل .json قابل دانلود یا کپی کامل پاسخ استفاده کنید.',
    };
  }
  if (/\\[[\]{}_*`~().:!+\-#&<>]/.test(cleaned)) {
    return {
      ok: false,
      error:
        'ساختار JSON حتی پس از اصلاح کاراکترهای Escape مارک‌داون نامعتبر بود؛ از AI بخواهید فایل خام .json قابل دانلود تحویل دهد.',
    };
  }

  return { ok: false, error: 'ساختار JSON معتبر در متن ورودی پیدا نشد.' };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function pickFirstString(
  obj: Record<string, unknown>,
  keys: readonly string[],
): string | undefined {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
  }
  return undefined;
}

function normalizeStringArrayItem(value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (!isPlainRecord(value)) return value;
  const head = pickFirstString(value, [
    'signal',
    'trend',
    'title',
    'topic',
    'label',
    'insight',
    'gap',
    'need',
    'requirement',
    'hook',
    'claim',
    'warning',
    'limitation',
    'name',
  ]);
  const body = pickFirstString(value, [
    'summary',
    'description',
    'evidence',
    'detail',
    'details',
    'message',
    'observation',
    'fact',
    'notes',
    'note',
    'reason',
    'rationale',
    'context',
    'text',
  ]);
  const url = pickFirstString(value, ['url', 'link']);
  if (head && body && body.toLowerCase() !== head.toLowerCase()) {
    return url ? `${head} — ${body} (${url})` : `${head} — ${body}`;
  }
  const single = head ?? body;
  if (!single) return value;
  return url && !single.includes(url) ? `${single} (${url})` : single;
}

function normalizeConfidence(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const key = value.trim().toLowerCase();
  if (key === 'high' || key === 'medium' || key === 'low') return key;
  return undefined;
}

function normalizeChannelTargetInput(value: unknown): unknown {
  if (typeof value === 'string') return value.trim();
  if (!isPlainRecord(value)) return value;
  const target = pickFirstString(value, [
    'target',
    'channelTarget',
    'channelId',
    'channel_id',
    'handle',
    'channelHandle',
    'url',
    'channelUrl',
    'channel_url',
    'link',
    'id',
  ]);
  const reason = pickFirstString(value, ['reason', 'rationale', 'why', 'notes', 'note', 'fit']);
  if (!target) return value;
  return {
    target,
    ...(reason ? { reason } : {}),
  };
}

function normalizeChannelCandidateInput(value: unknown): unknown {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length >= 2 ? { target: trimmed, rationale: '' } : value;
  }
  if (!isPlainRecord(value)) return value;
  const explicitTarget = pickFirstString(value, [
    'target',
    'channelTarget',
    'channelId',
    'channel_id',
    'handle',
    'channelHandle',
    'url',
    'channelUrl',
    'channel_url',
    'link',
    'id',
  ]);
  const rawChannelAlias =
    !explicitTarget && typeof value.channel === 'string' ? value.channel.trim() : '';
  const target =
    explicitTarget ??
    (/^(?:UC[a-zA-Z0-9_-]{22}|@[a-zA-Z0-9._-]{2,}|https?:\/\/)/i.test(rawChannelAlias)
      ? rawChannelAlias
      : undefined);
  const title = pickFirstString(value, ['title', 'name', 'channelTitle', 'channelName']);
  const rationale =
    pickFirstString(value, ['rationale', 'reason', 'why', 'notes', 'note', 'fit', 'description']) ??
    '';
  const confidence = normalizeConfidence(value.confidence);
  return {
    ...value,
    ...(target ? { target } : {}),
    ...(title ? { title } : {}),
    rationale,
    ...(confidence !== undefined ? { confidence } : { confidence: undefined }),
  };
}

function normalizeYoutubeEvidenceInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const title = pickFirstString(value, ['title', 'videoTitle', 'name']);
  const url = pickFirstString(value, ['url', 'videoUrl', 'link']);
  const channel = pickFirstString(value, ['channel', 'channelTitle', 'channelName', 'creator']);
  const notes =
    pickFirstString(value, ['notes', 'note', 'summary', 'reason', 'description', 'evidence']) ?? '';
  return {
    ...value,
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(channel ? { channel } : {}),
    notes,
  };
}

function normalizeWebSignalInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const title = pickFirstString(value, ['title', 'headline', 'name']);
  const url = pickFirstString(value, ['url', 'link', 'sourceUrl']);
  const publisher = pickFirstString(value, ['publisher', 'source', 'sourceName', 'domain']);
  const rawDate = value.publishedAt ?? value.date ?? value.year;
  const publishedAt =
    typeof rawDate === 'string' && rawDate.trim()
      ? rawDate.trim()
      : typeof rawDate === 'number' && Number.isFinite(rawDate)
        ? String(rawDate)
        : undefined;
  const summary =
    pickFirstString(value, ['summary', 'snippet', 'note', 'notes', 'description', 'keyFact']) ?? '';
  const caveats = pickFirstString(value, ['caveats', 'caveat', 'limitation', 'limitations']);
  return {
    ...value,
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(publisher ? { publisher } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    summary,
    ...(caveats ? { caveats } : {}),
  };
}

const resilientStringSchema = z.preprocess(normalizeStringArrayItem, z.string().min(1));

const channelTargetSchema = z.preprocess(
  normalizeChannelTargetInput,
  z.union([
    z.string().min(2),
    z.object({
      target: z.string().min(2),
      reason: z.string().optional(),
    }),
  ]),
);

const QUERY_FANOUT_ANGLE_VALUES = ['science', 'debate', 'viral', 'mechanism', 'custom'] as const;

function coerceQueryFanOutAngle(value: unknown): (typeof QUERY_FANOUT_ANGLE_VALUES)[number] {
  if (typeof value !== 'string') return 'custom';
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  const exact = QUERY_FANOUT_ANGLE_VALUES.find((v) => v === key);
  if (exact) return exact;
  if (/scien|paper|data|observ|mission|news/.test(key)) return 'science';
  if (/debat|controvers|skeptic|object|myth|tension/.test(key)) return 'debate';
  if (/viral|breakout|trend|hook|outlier|curios/.test(key)) return 'viral';
  if (/mechan|physic|how|explain|process/.test(key)) return 'mechanism';
  return 'custom';
}

const queryFanOutItemSchema = z.preprocess(
  (raw) => {
    if (typeof raw === 'string') {
      return { angle: 'custom', query: raw.trim() };
    }
    if (isPlainRecord(raw)) {
      return {
        angle: coerceQueryFanOutAngle(raw.angle ?? raw.type ?? raw.focus),
        query: pickFirstString(raw, ['query', 'q', 'topic', 'text']) ?? '',
      };
    }
    return raw;
  },
  z.object({
    angle: z.enum(QUERY_FANOUT_ANGLE_VALUES).default('custom'),
    query: z.string().min(1),
  }),
);

const queryFanOutSchema = z
  .object({
    youtubeSearch: z.array(queryFanOutItemSchema).max(3).optional(),
    opportunityRadar: z.array(queryFanOutItemSchema).max(3).optional(),
    pythonScout: z.array(queryFanOutItemSchema).max(3).optional(),
  })
  .optional();

const discoveryResponseSchema = z.object({
  packageType: z.literal(PACKAGE_TYPE_RESPONSE),
  schemaVersion: z.string().min(1),
  requestId: z.string().min(3),
  projectFingerprint: z.string().min(3),
  stage: z.literal('discovery'),
  roundIndex: z.number().int().positive(),
  topicInterpretation: z.string().optional(),
  disambiguationNotes: z.string().optional(),
  opportunityHypothesis: z.string().optional(),
  rationale: z.string().optional(),
  rationaleFa: z.string().optional(),
  liveYouTubeSearchAvailable: z.boolean().optional(),
  liveWebSearchAvailable: z.boolean().optional(),
  youtubeDiscoveryEvidence: z
    .array(
      z.preprocess(
        normalizeYoutubeEvidenceInput,
        z.object({
          title: z.string().min(1),
          url: z.string().optional(),
          channel: z.string().optional(),
          notes: z.string().default(''),
        }),
      ),
    )
    .optional(),
  channelCandidates: z
    .array(
      z.preprocess(
        normalizeChannelCandidateInput,
        z.object({
          target: z.string().min(2),
          title: z.string().optional(),
          rationale: z.string().default(''),
          confidence: z.enum(['high', 'medium', 'low']).optional(),
        }),
      ),
    )
    .optional(),
  trendSignals: z.array(resilientStringSchema).optional(),
  webDiscoverySignals: z
    .array(
      z.preprocess(
        normalizeWebSignalInput,
        z.object({
          title: z.string().min(1),
          url: z.string().optional(),
          publisher: z.string().optional(),
          publishedAt: z.string().optional(),
          summary: z.string().default(''),
          caveats: z.string().optional(),
        }),
      ),
    )
    .optional(),
  youtubeSearch: z.object({
    query: z.string().min(1),
    order: z.enum(YOUTUBE_ORDER_ENUM).default('relevance'),
    duration: z.enum(YOUTUBE_DURATION_ENUM).default('any'),
    days: z.number().int().min(0).max(3650).default(0),
    count: z.number().int().min(5).max(50).default(30),
    language: z.enum(YOUTUBE_LANGUAGE_ENUM).default('en'),
    region: z.enum(YOUTUBE_REGION_ENUM).default(''),
    definition: z.enum(YOUTUBE_DEFINITION_ENUM).optional(),
    caption: z.enum(YOUTUBE_CAPTION_ENUM).optional(),
    eventType: z.enum(YOUTUBE_EVENT_TYPE_ENUM).optional(),
  }),
  opportunityRadar: z.object({
    query: z.string().min(1),
    order: z.enum(YOUTUBE_ORDER_ENUM).default('viewCount'),
    duration: z.enum(YOUTUBE_DURATION_ENUM).default('any'),
    days: z.number().int().min(0).max(3650).default(365),
    count: z.number().int().min(5).max(50).default(30),
    language: z.enum(YOUTUBE_LANGUAGE_ENUM).default('en'),
    region: z.enum(YOUTUBE_REGION_ENUM).optional(),
  }),
  pythonScout: z
    .object({
      enabled: z.boolean().default(false),
      topic: z.string().default(''),
      since: z.enum(PYTHON_SINCE_ENUM).default('year'),
      length: z.enum(PYTHON_LENGTH_ENUM).default('any'),
      sort: z.enum(PYTHON_SORT_ENUM).default('breakout'),
      maxResults: z.number().int().min(5).max(50).default(30),
    })
    .optional(),
  queryFanOut: queryFanOutSchema,
  channelAnalyzerTargets: z.array(channelTargetSchema).default([]),
  channelAnalyzerMaxTargets: z.number().int().min(1).max(10).optional(),
  channelAnalyzerMaxVideosPerChannel: z.number().int().min(20).max(200).optional(),
  videoIntelEnabled: z.boolean().optional(),
  videoIntelMaxVideos: z.number().int().min(0).max(6).optional(),
  externalWebResearchQueries: z.array(resilientStringSchema).optional(),
  warnings: z.array(resilientStringSchema).optional(),
  limitations: z.array(resilientStringSchema).optional(),
});

const SOURCE_TYPE_VALUES = [
  'primary',
  'peer_reviewed',
  'preprint',
  'institutional',
  'news',
  'other',
] as const;

const SOURCE_EPISTEMIC_VALUES = ['measured', 'hypothesis', 'open_question', 'news'] as const;

const SELECTED_ROLE_VALUES = [
  'benchmark',
  'breakout',
  'channel_reference',
  'outlier',
  'mechanism_lead',
  'supporting',
] as const;

const FACT_CLAIM_EPISTEMIC_VALUES = [
  'measured',
  'hypothesis',
  'open_question',
  'news',
  'interpretation',
  'model_prediction',
  'speculation',
] as const;

function normalizeEnumKey(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const key = value
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, '_');
  return key || undefined;
}

function coerceSourceType(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const key = normalizeEnumKey(value);
  if (!key) return value;
  if ((SOURCE_TYPE_VALUES as readonly string[]).includes(key)) return key;
  if (
    [
      'official_release',
      'official',
      'agency',
      'space_agency',
      'government',
      'nasa',
      'esa',
      'stsci',
      'observatory',
      'university',
    ].includes(key)
  ) {
    return 'institutional';
  }
  if (['arxiv', 'arxiv_preprint', 'biorxiv', 'medrxiv'].includes(key)) return 'preprint';
  if (['journal', 'paper', 'study', 'academic', 'science', 'refereed'].includes(key)) {
    return 'peer_reviewed';
  }
  if (['press', 'article', 'media', 'report', 'blog'].includes(key)) return 'news';
  if (['dataset', 'data', 'observation', 'direct'].includes(key)) return 'primary';
  return 'other';
}

function coerceSourceEpistemicStatus(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const key = normalizeEnumKey(value);
  if (!key) return value;
  if ((SOURCE_EPISTEMIC_VALUES as readonly string[]).includes(key)) return key;
  if (
    [
      'official_release',
      'verified',
      'confirmed',
      'observed',
      'empirical',
      'fact',
      'measured_data',
    ].includes(key)
  ) {
    return 'measured';
  }
  if (['open', 'unconfirmed', 'uncertain', 'unknown', 'unresolved'].includes(key)) {
    return 'open_question';
  }
  if (['press', 'announcement'].includes(key)) return 'news';
  return 'hypothesis';
}

function coerceSelectedRecordRole(value: unknown): unknown {
  if (value === undefined || value === null) return undefined;
  const key = normalizeEnumKey(value);
  if (!key) return value;
  if ((SELECTED_ROLE_VALUES as readonly string[]).includes(key)) return key;
  if (['competitor', 'competitor_benchmark', 'direct_benchmark', 'peer'].includes(key)) {
    return 'benchmark';
  }
  if (['authority_channel', 'channel', 'reference_channel', 'creator_reference'].includes(key)) {
    return 'channel_reference';
  }
  if (['primary_evidence', 'evidence', 'core', 'key_video', 'mechanism', 'lead'].includes(key)) {
    return 'mechanism_lead';
  }
  if (['viral', 'audience_question'].includes(key)) return 'outlier';
  if (['rising', 'emerging'].includes(key)) return 'breakout';
  return 'supporting';
}

function coerceFactClaimEpistemicStatus(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  const key = normalizeEnumKey(value);
  if (!key) return value;
  if ((FACT_CLAIM_EPISTEMIC_VALUES as readonly string[]).includes(key)) return key;
  if (['official_release', 'verified', 'confirmed', 'observed', 'empirical'].includes(key)) {
    return 'measured';
  }
  if (['preliminary', 'theoretical', 'proposed', 'candidate'].includes(key)) return 'hypothesis';
  if (['open', 'unconfirmed', 'uncertain', 'unknown', 'unresolved'].includes(key)) {
    return 'open_question';
  }
  if (['model', 'simulation', 'prediction'].includes(key)) return 'model_prediction';
  if (['inferred', 'analysis'].includes(key)) return 'interpretation';
  if (['press', 'announcement'].includes(key)) return 'news';
  return 'speculation';
}

function normalizeExternalSourceInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const title = pickFirstString(value, ['title', 'headline', 'name']);
  const url = pickFirstString(value, ['url', 'link', 'sourceUrl']);
  const publisher = pickFirstString(value, ['publisher', 'source', 'sourceName', 'domain']);
  const rawDate = value.publishedAt ?? value.date ?? value.year;
  const publishedAt =
    typeof rawDate === 'string' && rawDate.trim()
      ? rawDate.trim()
      : typeof rawDate === 'number' && Number.isFinite(rawDate)
        ? String(rawDate)
        : undefined;
  const snippet = pickFirstString(value, [
    'snippet',
    'summary',
    'description',
    'keyFact',
    'excerpt',
  ]);
  const caveats = pickFirstString(value, ['caveats', 'caveat', 'limitation', 'limitations']);
  return {
    ...value,
    ...(title ? { title } : {}),
    ...(url ? { url } : {}),
    ...(publisher ? { publisher } : {}),
    ...(publishedAt ? { publishedAt } : {}),
    ...(snippet ? { snippet } : {}),
    ...(caveats ? { caveats } : {}),
  };
}

function normalizeSelectedRecordInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const recordId = pickFirstString(value, ['recordId', 'id', 'videoId', 'channelId']);
  const reason = pickFirstString(value, ['reason', 'note', 'notes', 'rationale', 'explanation']);
  const engineId = typeof value.engineId === 'string' ? value.engineId.trim() : value.engineId;
  return {
    ...value,
    ...(recordId ? { recordId } : {}),
    ...(reason ? { reason } : {}),
    engineId,
  };
}

function normalizeRejectedRecordInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const recordId = pickFirstString(value, ['recordId', 'id', 'videoId', 'channelId']);
  const reason = pickFirstString(value, ['reason', 'note', 'notes', 'rationale', 'explanation']);
  const label = pickFirstString(value, ['label', 'title', 'name']);
  const engineId = typeof value.engineId === 'string' ? value.engineId.trim() : value.engineId;
  return {
    ...value,
    ...(recordId ? { recordId } : {}),
    ...(label ? { label } : {}),
    ...(reason ? { reason } : {}),
    engineId,
  };
}

function normalizeFactClaimInput(value: unknown): unknown {
  if (!isPlainRecord(value)) return value;
  const claim = pickFirstString(value, ['claim', 'statement', 'fact', 'text']);
  const rawRefs = value.evidenceRefs ?? value.refs ?? value.sources;
  const evidenceRefs = Array.isArray(rawRefs)
    ? rawRefs.map((r) => (typeof r === 'string' ? r.trim() : '')).filter(Boolean)
    : typeof rawRefs === 'string' && rawRefs.trim()
      ? [rawRefs.trim()]
      : undefined;
  return {
    ...value,
    ...(claim ? { claim } : {}),
    ...(evidenceRefs !== undefined ? { evidenceRefs } : {}),
  };
}

const externalSourceSchema = z.preprocess(
  normalizeExternalSourceInput,
  z.object({
    title: z.string().min(1),
    url: z.string().min(8),
    publisher: z.string().optional(),
    sourceType: z.preprocess(coerceSourceType, z.enum(SOURCE_TYPE_VALUES).optional()),
    publishedAt: z.string().optional(),
    eventDate: z.string().optional(),
    retrievedAt: z.string().optional(),
    doi: z.string().optional(),
    arxivId: z.string().optional(),
    missionId: z.string().optional(),
    snippet: z.string().optional(),
    supportsClaim: z.string().optional(),
    caveats: z.string().optional(),
    epistemicStatus: z.preprocess(
      coerceSourceEpistemicStatus,
      z.enum(SOURCE_EPISTEMIC_VALUES).optional(),
    ),
    isPreprint: z.boolean().optional(),
    peerReviewed: z.boolean().optional(),
  }),
);

const curationResponseSchema = z.object({
  packageType: z.literal(PACKAGE_TYPE_RESPONSE),
  schemaVersion: z.string().min(1),
  requestId: z.string().min(3),
  projectFingerprint: z.string().min(3),
  stage: z.literal('curation'),
  roundIndex: z.number().int().positive(),
  engineCoverage: z
    .array(
      z.object({
        engineId: z.enum(['youtubeSearch', 'opportunityRadar', 'pythonScout', 'channelAnalyzer']),
        receivedCount: z.number().int().nonnegative(),
        relevantCount: z.number().int().nonnegative(),
        rejectedCount: z.number().int().nonnegative(),
        note: z.string().default(''),
      }),
    )
    .optional(),
  selectedRecords: z
    .array(
      z.preprocess(
        normalizeSelectedRecordInput,
        z.object({
          engineId: z.enum(['youtubeSearch', 'opportunityRadar', 'pythonScout', 'channelAnalyzer']),
          recordId: z.string().min(2),
          runId: z.string().optional(),
          role: z.preprocess(coerceSelectedRecordRole, z.enum(SELECTED_ROLE_VALUES).optional()),
          reason: z.string().default(''),
        }),
      ),
    )
    .default([]),
  rejectedRecords: z
    .array(
      z.preprocess(
        normalizeRejectedRecordInput,
        z.object({
          engineId: z.enum([
            'youtubeSearch',
            'opportunityRadar',
            'pythonScout',
            'channelAnalyzer',
            'externalWebDiscovery',
          ]),
          recordId: z.string().min(1),
          label: z.string().optional(),
          reason: z.string().default(''),
        }),
      ),
    )
    .optional(),
  crossEngineInsights: z.array(resilientStringSchema).optional(),
  channelInsights: z.array(resilientStringSchema).optional(),
  externalSources: z.array(externalSourceSchema).default([]),
  factClaims: z
    .array(
      z.preprocess(
        normalizeFactClaimInput,
        z.object({
          claim: z.string().min(1),
          epistemicStatus: z.preprocess(
            coerceFactClaimEpistemicStatus,
            z.enum(FACT_CLAIM_EPISTEMIC_VALUES),
          ),
          evidenceRefs: z.array(z.string()).default([]),
          caveats: z.string().optional(),
          confidenceRationale: z.string().optional(),
        }),
      ),
    )
    .optional(),
  candidateAngles: z
    .array(
      z.object({
        title: z.string().min(1),
        audienceHook: z.string().default(''),
        promise: z.string().default(''),
        unfairAdvantage: z.string().default(''),
        evidenceFit: z.string().optional(),
      }),
    )
    .optional(),
  titleAndHookSignals: z.array(resilientStringSchema).optional(),
  scienceGaps: z.array(resilientStringSchema).optional(),
  productionResearchNeeds: z.array(resilientStringSchema).optional(),
  missingRequirements: z.array(resilientStringSchema).optional(),
  episodeBrief: z
    .object({
      unfairAdvantageAngle: z.string().default(''),
      keyPhysicalMechanisms: z.array(resilientStringSchema).default([]),
      commonMisconceptions: z.array(resilientStringSchema).default([]),
      openQuestions: z.array(resilientStringSchema).default([]),
      recommendedTitles: z.array(resilientStringSchema).default([]),
      recommendedHooks: z.array(resilientStringSchema).default([]),
      seoPrimaryKeywords: z.array(resilientStringSchema).default([]),
      disambiguatedSearchQueries: z.array(resilientStringSchema).default([]),
      executiveSummary: z.string().optional(),
      persianSummaryFa: z.string().optional(),
    })
    .optional(),
  followupPlan: z
    .object({
      reason: z.string().optional(),
      reasonFa: z.string().optional(),
      youtubeQuery: z.string().optional(),
      radarQuery: z.string().optional(),
      pythonTopic: z.string().optional(),
      channelTargets: z.array(resilientStringSchema).optional(),
      webQueries: z.array(resilientStringSchema).optional(),
      count: z.number().int().min(5).max(50).optional(),
      maxResults: z.number().int().min(5).max(50).optional(),
      channelAnalyzerMaxTargets: z.number().int().min(1).max(10).optional(),
      channelAnalyzerMaxVideosPerChannel: z.number().int().min(20).max(200).optional(),
    })
    .nullish()
    .transform((v) => v ?? undefined),
  qualityPassed: z.boolean().default(false),
  refinementNeeded: z.boolean().default(false),
  completenessNote: z.string().optional(),
  completenessNoteFa: z.string().optional(),
});

const followupResponseSchema = z.object({
  packageType: z.literal(PACKAGE_TYPE_RESPONSE),
  schemaVersion: z.string().min(1),
  requestId: z.string().min(3),
  projectFingerprint: z.string().min(3),
  stage: z.literal('followup'),
  roundIndex: z.number().int().positive(),
  rationale: z.string().optional(),
  rationaleFa: z.string().optional(),
  gapProgress: z
    .array(
      z.object({
        gapId: z.string().min(1),
        status: z.enum(['resolved', 'partial', 'blocked']),
        summary: z.string().min(1),
        summaryFa: z.string().optional(),
      }),
    )
    .optional(),
  youtubeSearch: z
    .object({
      query: z.string(),
      order: z.enum(YOUTUBE_ORDER_ENUM).default('relevance'),
      duration: z.enum(YOUTUBE_DURATION_ENUM).default('any'),
      days: z.number().int().min(0).max(3650).default(0),
      count: z.number().int().min(5).max(50).default(30),
      language: z.enum(YOUTUBE_LANGUAGE_ENUM).default('en'),
      region: z.enum(YOUTUBE_REGION_ENUM).default(''),
      definition: z.enum(YOUTUBE_DEFINITION_ENUM).optional(),
      caption: z.enum(YOUTUBE_CAPTION_ENUM).optional(),
      eventType: z.enum(YOUTUBE_EVENT_TYPE_ENUM).optional(),
    })
    .optional(),
  opportunityRadar: z
    .object({
      query: z.string(),
      order: z.enum(YOUTUBE_ORDER_ENUM).default('viewCount'),
      duration: z.enum(YOUTUBE_DURATION_ENUM).default('any'),
      days: z.number().int().min(0).max(3650).default(365),
      count: z.number().int().min(5).max(50).default(30),
      language: z.enum(YOUTUBE_LANGUAGE_ENUM).default('en'),
      region: z.enum(YOUTUBE_REGION_ENUM).optional(),
    })
    .optional(),
  pythonScout: discoveryResponseSchema.shape.pythonScout.optional(),
  queryFanOut: queryFanOutSchema,
  channelAnalyzerTargets: z.array(channelTargetSchema).optional(),
  channelAnalyzerMaxTargets: z.number().int().min(1).max(10).optional(),
  channelAnalyzerMaxVideosPerChannel: z.number().int().min(20).max(200).optional(),
  externalSources: z.array(externalSourceSchema).optional(),
  factClaims: curationResponseSchema.shape.factClaims.optional(),
  rejectedRecords: curationResponseSchema.shape.rejectedRecords.optional(),
  channelInsights: curationResponseSchema.shape.channelInsights.optional(),
  candidateAngles: curationResponseSchema.shape.candidateAngles.optional(),
  titleAndHookSignals: curationResponseSchema.shape.titleAndHookSignals.optional(),
  productionResearchNeeds: curationResponseSchema.shape.productionResearchNeeds.optional(),
  episodeBrief: curationResponseSchema.shape.episodeBrief.unwrap().partial().optional(),
  warnings: z.array(resilientStringSchema).optional(),
  completenessNote: z.string().optional(),
  completenessNoteFa: z.string().optional(),
});

const scriptAuditCategorySchema = z.preprocess(
  (raw) => {
    if (typeof raw !== 'string') return 'human';
    const normalized = raw.trim().toLowerCase();
    if (
      normalized === 'human' ||
      normalized === 'rhythm' ||
      normalized === 'epistemic' ||
      normalized === 'cosyvoice' ||
      normalized === 'structure'
    ) {
      return normalized;
    }
    if (/policy|monet|youtube|inauthentic|disclosure|fact|science|claim/.test(normalized)) {
      return 'epistemic';
    }
    if (/tts|voice|audio|prosod|sibilan|phonem|chunk|parity|align/.test(normalized)) {
      return 'cosyvoice';
    }
    if (/pace|pacing|hook|retention|cadence|burst|flow|sentence/.test(normalized)) {
      return 'rhythm';
    }
    if (/layout|format|section|header|seo|tag|chapter|file/.test(normalized)) {
      return 'structure';
    }
    return 'human';
  },
  z.enum(['human', 'rhythm', 'epistemic', 'cosyvoice', 'structure']),
);

const scriptAuditSeveritySchema = z.preprocess(
  (raw) => {
    if (typeof raw !== 'string') return 'warning';
    const normalized = raw.trim().toLowerCase();
    if (normalized === 'critical' || normalized === 'high' || normalized === 'error') {
      return 'critical';
    }
    if (normalized === 'info' || normalized === 'low' || normalized === 'suggestion') {
      return 'info';
    }
    return 'warning';
  },
  z.enum(['critical', 'warning', 'info']),
);

const scriptAuditResponseSchema = z.object({
  packageType: z.literal(PACKAGE_TYPE_RESPONSE),
  schemaVersion: z.string().min(1),
  requestId: z.string().min(3),
  projectFingerprint: z.string().min(3),
  auditedContentHash: z.string().optional(),
  roundIndex: z.number().int().positive().optional(),
  stage: z.literal('script_audit'),
  overallScore: z.number().min(0).max(100),
  humanScore: z.number().min(0).max(100),
  rhythmScore: z.number().min(0).max(100),
  epistemicScore: z.number().min(0).max(100),
  ttsScore: z.number().min(0).max(100),
  policyRiskScore: z.number().min(0).max(100).optional(),
  policySafetyScore: z.number().min(0).max(100).optional(),
  detectionRiskScore: z.number().min(0).max(100).optional(),
  humanAuthenticityScore: z.number().min(0).max(100).optional(),
  parityScore: z.number().min(0).max(100).optional(),
  dimensionScores: z.record(z.string(), z.number().min(0).max(100)).optional(),
  postProductionNotes: z.array(resilientStringSchema).optional(),
  livePolicyChecks: z.array(resilientStringSchema).optional(),
  correctionSummary: z.string().optional(),
  verdictLabel: z.string().optional(),
  verdictLabelFa: z.string().optional(),
  summary: z.string().optional(),
  summaryFa: z.string().optional(),
  issues: z
    .array(
      z.object({
        id: z.string().optional(),
        severity: scriptAuditSeveritySchema,
        category: scriptAuditCategorySchema,
        title: z.string().optional(),
        titleFa: z.string().optional(),
        detail: z.string().optional(),
        detailFa: z.string().optional(),
        lineOrSegment: z.string().optional(),
        excerpt: z.string().optional(),
        suggestedFix: z.string().optional(),
      }),
    )
    .default([]),
  fixPromptEn: z.string().default(''),
  warnings: z.array(resilientStringSchema).optional(),
});

function validateEnvelopeMatch(params: {
  data: Record<string, unknown>;
  expectedRequestId: string;
  acceptedRequestIds?: readonly string[];
  expectedStage: ExternalPackageStage;
  expectedProjectFingerprint?: string;
  expectedRoundIndex?: number;
}): { errors: string[]; warnings: string[]; matchedRequestId?: string } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const gotPackageType =
    typeof params.data.packageType === 'string' ? params.data.packageType.trim() : '';
  const gotReq = typeof params.data.requestId === 'string' ? params.data.requestId.trim() : '';
  const gotStage = typeof params.data.stage === 'string' ? params.data.stage.trim() : '';
  const gotFp =
    typeof params.data.projectFingerprint === 'string' ? params.data.projectFingerprint.trim() : '';
  const gotSchema =
    typeof params.data.schemaVersion === 'string' ? params.data.schemaVersion.trim() : '';

  const allowedIds = Array.from(
    new Set(
      [params.expectedRequestId, ...(params.acceptedRequestIds ?? [])]
        .map((id) => (typeof id === 'string' ? id.trim() : ''))
        .filter(Boolean),
    ),
  );
  const reqMatched = Boolean(gotReq) && allowedIds.includes(gotReq);

  if (gotPackageType !== PACKAGE_TYPE_RESPONSE) {
    errors.push(
      `فیلد packageType باید "${PACKAGE_TYPE_RESPONSE}" باشد (دریافت‌شده: ${gotPackageType || 'خالی'}).`,
    );
  }
  if (!reqMatched) {
    errors.push(
      `شناسه requestId نامنطبق است (انتظار: ${params.expectedRequestId} | دریافت‌شده: ${gotReq || 'خالی'}).`,
    );
  }
  if (gotStage !== params.expectedStage) {
    errors.push(
      `مرحله stage نامنطبق است (انتظار: ${params.expectedStage} | دریافت‌شده: ${gotStage || 'خالی'}).`,
    );
  }
  if (params.expectedProjectFingerprint) {
    if (!gotFp) {
      errors.push('فیلد الزامی projectFingerprint در پاسخ وجود ندارد.');
    } else if (gotFp !== params.expectedProjectFingerprint) {
      errors.push('این پاسخ متعلق به پروژه دیگری است (projectFingerprint نامنطبق).');
    }
  }
  if (!gotSchema) {
    errors.push('فیلد الزامی schemaVersion در پاسخ وجود ندارد.');
  } else if (gotSchema.split('.')[0] !== RESEARCH_PACKAGE_SCHEMA_VERSION.split('.')[0]) {
    errors.push(`نسخه schemaVersion ناسازگار است (${gotSchema}).`);
  }
  if (params.expectedRoundIndex !== undefined) {
    const gotRound = params.data.roundIndex;
    if (typeof gotRound !== 'number' || !Number.isInteger(gotRound) || gotRound < 1) {
      errors.push(
        `فیلد الزامی roundIndex در پاسخ وجود ندارد یا نامعتبر است (انتظار: ${params.expectedRoundIndex}).`,
      );
    } else if (gotRound !== params.expectedRoundIndex) {
      errors.push(
        `شماره راند roundIndex نامنطبق است (انتظار: ${params.expectedRoundIndex} | دریافت‌شده: ${gotRound}).`,
      );
    }
  }
  return {
    errors,
    warnings,
    matchedRequestId: reqMatched ? gotReq : undefined,
  };
}

function normalizeChannelTargets(
  rawTargets: Array<z.infer<typeof channelTargetSchema>>,
  warnings: string[],
): { ids: string[]; details: ChannelAnalyzerTarget[] } {
  const ids: string[] = [];
  const details: ChannelAnalyzerTarget[] = [];
  const seen = new Set<string>();
  for (const item of rawTargets) {
    const rawTarget = (typeof item === 'string' ? item : item.target).trim();
    const isUcId = /^UC[a-zA-Z0-9_-]{22}$/.test(rawTarget);
    const isHandle = /^@[a-zA-Z0-9._-]{2,}$/.test(rawTarget);
    const isUrl =
      isSafeHttpUrl(rawTarget) &&
      /(?:^|\/\/)(?:www\.|m\.)?youtube\.com\/(?:@[\w.-]+|channel\/UC[\w-]{22}|c\/[\w.-]+|user\/[\w.-]+)(?:[/?#]|$)/i.test(
        rawTarget,
      );
    if (!isUcId && !isHandle && !isUrl) {
      warnings.push(`هدف کانال نامعتبر نادیده گرفته شد: ${rawTarget}`);
      continue;
    }
    const key = rawTarget.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    ids.push(rawTarget);
    details.push({
      target: rawTarget,
      reason: typeof item === 'object' ? item.reason : undefined,
    });
  }
  return { ids, details };
}

function normalizeWebSources(
  rawSources: Array<z.infer<typeof externalSourceSchema>>,
  warnings: string[],
): { sources: ExternalWebSource[]; rejectedUnsafeCount: number } {
  const seen = new Set<string>();
  const out: ExternalWebSource[] = [];
  let rejectedUnsafeCount = 0;
  for (const src of rawSources) {
    if (!isSafeHttpUrl(src.url)) {
      rejectedUnsafeCount += 1;
      warnings.push(`لینک ناامن یا نامعتبر رد شد: ${src.url}`);
      continue;
    }
    const canonical = canonicalizeWebUrl(src.url);
    if (seen.has(canonical)) continue;
    seen.add(canonical);

    const cls = classifyScientificWebSource({
      url: src.url,
      sourceType: src.sourceType,
      doi: src.doi,
      isPreprint: src.isPreprint,
      peerReviewed: src.peerReviewed,
      title: src.title,
    });
    if (cls.adjustedReasonFa) {
      warnings.push(cls.adjustedReasonFa);
    }

    out.push({
      title: src.title.trim(),
      url: src.url.trim(),
      canonicalUrl: canonical,
      domain: cls.host || undefined,
      publisher: src.publisher?.trim() || undefined,
      sourceType: cls.normalizedSourceType ?? src.sourceType,
      publishedAt: src.publishedAt?.trim() || undefined,
      eventDate: src.eventDate?.trim() || undefined,
      retrievedAt: src.retrievedAt?.trim() || undefined,
      doi: src.doi?.trim() || undefined,
      arxivId: src.arxivId?.trim() || undefined,
      missionId: src.missionId?.trim() || undefined,
      snippet: src.snippet?.trim() || undefined,
      supportsClaim: src.supportsClaim?.trim() || undefined,
      caveats: src.caveats?.trim() || undefined,
      epistemicStatus: (() => {
        const effectiveType = cls.normalizedSourceType ?? src.sourceType;
        if (cls.isPreprint && (!src.epistemicStatus || src.epistemicStatus === 'measured')) {
          return 'hypothesis';
        }
        if (
          cls.adjustedReasonEn &&
          effectiveType === 'other' &&
          (!src.epistemicStatus || src.epistemicStatus === 'measured')
        ) {
          return 'news';
        }
        return (
          src.epistemicStatus ??
          (cls.isPreprint
            ? 'hypothesis'
            : effectiveType === 'peer_reviewed' ||
                effectiveType === 'primary' ||
                effectiveType === 'institutional'
              ? 'measured'
              : 'news')
        );
      })(),
      isPreprint: cls.isPreprint,
      peerReviewed: cls.peerReviewed,
      verificationStatus: 'ai_reported_unverified',
    });
  }
  return { sources: out, rejectedUnsafeCount };
}

export interface DiscoveryImportValidationResult {
  ok: boolean;
  plan?: EngineExecutionPlan;
  matchedRequestId?: string;
  errors: string[];
  warnings: string[];
}

export function validateAndImportDiscoveryResponse(params: {
  rawText: string;
  topic: string;
  expectedRequestId: string;
  acceptedRequestIds?: readonly string[];
  expectedProjectFingerprint?: string;
  expectedRoundIndex?: number;
  /** When true (default), preserves external AI queries verbatim instead of rewriting them offline. */
  preserveExternalAiQueries?: boolean;
  hardConstraints?: {
    duration?: 'any' | 'short' | 'medium' | 'long';
    maxDays?: number;
    language?: 'en' | 'fa';
    regionCode?: '' | 'US' | 'GB' | 'DE' | 'IR' | 'JP';
  };
}): DiscoveryImportValidationResult {
  const extracted = extractJsonPayloadFromImportText(params.rawText);
  if (!extracted.ok) return { ok: false, errors: [extracted.error], warnings: [] };

  const envCheck = validateEnvelopeMatch({
    data: extracted.data,
    expectedRequestId: params.expectedRequestId,
    acceptedRequestIds: params.acceptedRequestIds,
    expectedStage: 'discovery',
    expectedProjectFingerprint: params.expectedProjectFingerprint,
    expectedRoundIndex: params.expectedRoundIndex,
  });
  if (envCheck.errors.length > 0) {
    return { ok: false, errors: envCheck.errors, warnings: envCheck.warnings };
  }

  const parsed = discoveryResponseSchema.safeParse(extracted.data);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings: envCheck.warnings,
    };
  }

  const warnings = [...envCheck.warnings, ...(parsed.data.warnings ?? [])];
  if (parsed.data.liveYouTubeSearchAvailable === false) {
    warnings.push(
      'هوش مصنوعی خارجی دسترسی زنده به جستجوی یوتیوب نداشته است؛ نتایج محلی مبنای اصلی خواهند بود.',
    );
  }
  if (parsed.data.liveWebSearchAvailable === false) {
    warnings.push(
      'هوش مصنوعی خارجی دسترسی زنده به وب نداشته است؛ در Stage B منابع علمی معتبر اضافه شود.',
    );
  }

  // Enforce non-empty English/ASCII search tokens before executing local engines (BUG-05)
  const queryLanguageErrors: string[] = [];
  if (!hasValidEnglishSearchQuery(parsed.data.youtubeSearch.query)) {
    queryLanguageErrors.push(
      `کوئری YouTube Search فاقد عبارت جستجوی معتبر انگلیسی است («${parsed.data.youtubeSearch.query}»).`,
    );
  }
  if (!hasValidEnglishSearchQuery(parsed.data.opportunityRadar.query)) {
    queryLanguageErrors.push(
      `کوئری Opportunity Radar فاقد عبارت جستجوی معتبر انگلیسی است («${parsed.data.opportunityRadar.query}»).`,
    );
  }
  if (
    parsed.data.pythonScout?.enabled &&
    !hasValidEnglishSearchQuery(parsed.data.pythonScout.topic)
  ) {
    queryLanguageErrors.push(
      `موضوع Python Scout هنگام فعال‌بودن باید انگلیسی معتبر باشد («${parsed.data.pythonScout.topic}»).`,
    );
  }
  for (const [fanEngine, fanItems] of Object.entries(parsed.data.queryFanOut ?? {})) {
    for (const item of fanItems ?? []) {
      if (!hasValidEnglishSearchQuery(item.query)) {
        queryLanguageErrors.push(
          `کوئری زیرمجموعه ${fanEngine} (${item.angle}) فاقد عبارت معتبر انگلیسی است («${item.query}»).`,
        );
      }
    }
  }
  if (queryLanguageErrors.length > 0) {
    return { ok: false, errors: queryLanguageErrors, warnings };
  }

  // BUG-04: Preserve external AI queries verbatim by default; offline disambiguation is diagnostic-only unless explicitly opted into rewriting.
  const preserveAiQueries = params.preserveExternalAiQueries ?? true;
  const ytQueryCheck = validateAndDisambiguateQuery({
    query: parsed.data.youtubeSearch.query,
    topic: params.topic,
    days: parsed.data.youtubeSearch.days,
  });
  const radarQueryCheck = validateAndDisambiguateQuery({
    query: parsed.data.opportunityRadar.query,
    topic: params.topic,
    days: parsed.data.opportunityRadar.days,
  });
  if (ytQueryCheck.adjusted) {
    warnings.push(
      preserveAiQueries
        ? `YouTube Search query diagnostic (${ytQueryCheck.reasons.join(', ')}); preserved verbatim.`
        : `YouTube Search query normalized: ${ytQueryCheck.reasons.join(', ')}`,
    );
  }
  if (radarQueryCheck.adjusted) {
    warnings.push(
      preserveAiQueries
        ? `Opportunity Radar query diagnostic (${radarQueryCheck.reasons.join(', ')}); preserved verbatim.`
        : `Opportunity Radar query normalized: ${radarQueryCheck.reasons.join(', ')}`,
    );
  }
  const finalYtQuery = preserveAiQueries
    ? parsed.data.youtubeSearch.query.trim()
    : ytQueryCheck.query;
  const finalRadarQuery = preserveAiQueries
    ? parsed.data.opportunityRadar.query.trim()
    : radarQueryCheck.query;

  const channels = normalizeChannelTargets(parsed.data.channelAnalyzerTargets, warnings);
  const ytDiscoveryEvidence: DiscoveryYoutubeEvidenceEntry[] = (
    parsed.data.youtubeDiscoveryEvidence ?? []
  ).map((ev) => {
    const cleanUrl = ev.url && isSafeHttpUrl(ev.url) ? ev.url.trim() : undefined;
    if (ev.url && !cleanUrl) {
      warnings.push(`لینک ناامن در شواهد Discovery نادیده گرفته شد: ${ev.url}`);
    }
    return {
      title: ev.title.trim(),
      url: cleanUrl,
      channel: ev.channel?.trim() || undefined,
      notes: ev.notes.trim(),
      verificationStatus: 'ai_reported_unverified',
    };
  });
  const channelCandidates: DiscoveryChannelCandidate[] = (parsed.data.channelCandidates ?? []).map(
    (c) => ({
      target: c.target.trim(),
      title: c.title?.trim() || undefined,
      rationale: c.rationale.trim(),
      confidence: c.confidence,
    }),
  );
  const webDiscoverySignals: DiscoveryWebSignal[] = (parsed.data.webDiscoverySignals ?? []).map(
    (s) => {
      const cleanUrl = s.url && isSafeHttpUrl(s.url) ? s.url.trim() : undefined;
      if (s.url && !cleanUrl) {
        warnings.push(`لینک ناامن در webDiscoverySignals نادیده گرفته شد: ${s.url}`);
      }
      return {
        title: s.title.trim(),
        url: cleanUrl,
        publisher: s.publisher?.trim() || undefined,
        publishedAt: s.publishedAt?.trim() || undefined,
        summary: s.summary.trim(),
        caveats: s.caveats?.trim() || undefined,
      };
    },
  );

  // Enforce honesty: claiming live search requires at least one concrete observed evidence item
  const honestyErrors: string[] = [];
  if (parsed.data.liveYouTubeSearchAvailable === true) {
    const hasObservedYt = ytDiscoveryEvidence.some(
      (ev) =>
        Boolean(ev.url && /(?:youtube\.com|youtu\.be)\//i.test(ev.url)) && ev.title.length >= 2,
    );
    if (!hasObservedYt) {
      honestyErrors.push(
        'مقدار liveYouTubeSearchAvailable=true اعلام شده اما هیچ شاهد واقعی YouTube با لینک معتبر در youtubeDiscoveryEvidence وجود ندارد.',
      );
    }
  }
  if (parsed.data.liveWebSearchAvailable === true) {
    const hasObservedWeb = webDiscoverySignals.some(
      (s) => Boolean(s.url && isSafeHttpUrl(s.url)) && Boolean(s.publisher),
    );
    if (!hasObservedWeb) {
      honestyErrors.push(
        'مقدار liveWebSearchAvailable=true اعلام شده اما هیچ شاهد واقعی وب با ناشر و لینک معتبر در webDiscoverySignals وجود ندارد.',
      );
    }
  }
  if (honestyErrors.length > 0) {
    return { ok: false, errors: honestyErrors, warnings };
  }

  const ytPlan = {
    ...parsed.data.youtubeSearch,
    query: finalYtQuery,
    duration: params.hardConstraints?.duration ?? parsed.data.youtubeSearch.duration,
    days:
      params.hardConstraints?.maxDays !== undefined
        ? Math.min(parsed.data.youtubeSearch.days, params.hardConstraints.maxDays)
        : parsed.data.youtubeSearch.days,
    language: params.hardConstraints?.language ?? (parsed.data.youtubeSearch.language || 'en'),
    region: params.hardConstraints?.regionCode ?? parsed.data.youtubeSearch.region,
  };
  const radarPlan = {
    ...parsed.data.opportunityRadar,
    query: finalRadarQuery,
    duration: params.hardConstraints?.duration ?? parsed.data.opportunityRadar.duration,
    days:
      params.hardConstraints?.maxDays !== undefined
        ? Math.min(parsed.data.opportunityRadar.days, params.hardConstraints.maxDays)
        : parsed.data.opportunityRadar.days,
    language: params.hardConstraints?.language ?? (parsed.data.opportunityRadar.language || 'en'),
    region: params.hardConstraints?.regionCode ?? parsed.data.opportunityRadar.region ?? '',
  };
  let fallbackPythonTopic = '';
  if (!parsed.data.pythonScout) {
    if (hasValidEnglishSearchQuery(params.topic)) {
      fallbackPythonTopic = params.topic.trim();
    } else {
      warnings.push(
        'موضوع پروژه انگلیسی معتبر نداشت؛ موضوع پیش‌فرض Python Scout (غیرفعال) خالی گذاشته شد تا داده غیرانگلیسی تزریق نشود.',
      );
    }
  }
  const pythonPlan = parsed.data.pythonScout ?? {
    enabled: false,
    topic: fallbackPythonTopic,
    since: 'year' as const,
    length: 'any' as const,
    sort: 'breakout' as const,
    maxResults: 30,
  };

  return {
    ok: true,
    matchedRequestId: envCheck.matchedRequestId,
    plan: {
      source: 'external_ai_validated',
      executionSource: 'external_ai_validated',
      rationaleFa: parsed.data.rationale ?? parsed.data.rationaleFa ?? '',
      topicInterpretation: parsed.data.topicInterpretation,
      disambiguationNotes: parsed.data.disambiguationNotes,
      opportunityHypothesis: parsed.data.opportunityHypothesis,
      liveYouTubeSearchAvailable: parsed.data.liveYouTubeSearchAvailable,
      liveWebSearchAvailable: parsed.data.liveWebSearchAvailable,
      youtubeDiscoveryEvidence: ytDiscoveryEvidence.length > 0 ? ytDiscoveryEvidence : undefined,
      channelCandidates: channelCandidates.length > 0 ? channelCandidates : undefined,
      trendSignals: parsed.data.trendSignals,
      webDiscoverySignals: webDiscoverySignals.length > 0 ? webDiscoverySignals : undefined,
      youtubeSearch: ytPlan,
      opportunityRadar: radarPlan,
      pythonScout: pythonPlan,
      ...(parsed.data.queryFanOut ? { queryFanOut: parsed.data.queryFanOut } : {}),
      channelAnalyzerTargets: channels.ids,
      channelAnalyzerTargetDetails: channels.details,
      ...(parsed.data.channelAnalyzerMaxTargets !== undefined
        ? { channelAnalyzerMaxTargets: parsed.data.channelAnalyzerMaxTargets }
        : {}),
      ...(parsed.data.channelAnalyzerMaxVideosPerChannel !== undefined
        ? { channelAnalyzerMaxVideosPerChannel: parsed.data.channelAnalyzerMaxVideosPerChannel }
        : {}),
      videoIntelEnabled: parsed.data.videoIntelEnabled ?? true,
      videoIntelMaxVideos: parsed.data.videoIntelMaxVideos ?? 3,
      externalWebResearchQueries: parsed.data.externalWebResearchQueries ?? [],
      warnings,
      limitations: parsed.data.limitations ?? [],
    },
    errors: [],
    warnings,
  };
}

export interface CurationImportValidationResult {
  ok: boolean;
  audit?: ResearchCurationAudit;
  matchedRequestId?: string;
  externalSources: ExternalWebSource[];
  invalidRefsRejected: number;
  rejectedExternalUrlsCount?: number;
  errors: string[];
  warnings: string[];
}

export function validateAndImportCurationResponse(params: {
  rawText: string;
  expectedRequestId: string;
  acceptedRequestIds?: readonly string[];
  expectedProjectFingerprint?: string;
  expectedRoundIndex?: number;
  snapshot: FourEngineResearchSnapshot;
}): CurationImportValidationResult {
  const extracted = extractJsonPayloadFromImportText(params.rawText);
  if (!extracted.ok) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected: 0,
      errors: [extracted.error],
      warnings: [],
    };
  }

  const envCheck = validateEnvelopeMatch({
    data: extracted.data,
    expectedRequestId: params.expectedRequestId,
    acceptedRequestIds: params.acceptedRequestIds,
    expectedStage: 'curation',
    expectedProjectFingerprint: params.expectedProjectFingerprint,
    expectedRoundIndex: params.expectedRoundIndex,
  });
  if (envCheck.errors.length > 0) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected: 0,
      errors: envCheck.errors,
      warnings: envCheck.warnings,
    };
  }

  const parsed = curationResponseSchema.safeParse(extracted.data);
  if (!parsed.success) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected: 0,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings: envCheck.warnings,
    };
  }

  const warnings = [...envCheck.warnings];
  if (
    !Array.isArray(params.snapshot?.youtubeSearch?.records) ||
    !Array.isArray(params.snapshot?.opportunityRadar?.records) ||
    !Array.isArray(params.snapshot?.pythonScout?.records) ||
    !Array.isArray(params.snapshot?.channelAnalyzer?.channels)
  ) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected: 0,
      errors: [
        'اسنپ‌شات محلی قدیمی یا ناقص است (آرایه رکوردهای یکی از موتورها موجود نیست) — لطفاً تحقیق محلی را دوباره اجرا کنید.',
      ],
      warnings,
    };
  }
  const snapshotCounts: Record<EngineId, number> = {
    youtubeSearch: params.snapshot.youtubeSearch.records.length,
    opportunityRadar: params.snapshot.opportunityRadar.records.length,
    pythonScout: params.snapshot.pythonScout.records.length,
    channelAnalyzer: params.snapshot.channelAnalyzer.channels.length,
  };
  const totalSnapshotRecords =
    snapshotCounts.youtubeSearch +
    snapshotCounts.opportunityRadar +
    snapshotCounts.pythonScout +
    snapshotCounts.channelAnalyzer;

  const expectedEngineIds: EngineId[] = [
    'youtubeSearch',
    'opportunityRadar',
    'pythonScout',
    'channelAnalyzer',
  ];
  if (parsed.data.engineCoverage && parsed.data.engineCoverage.length > 0) {
    const covErrors: string[] = [];
    const seenEngineIds = new Set<EngineId>();
    for (const cov of parsed.data.engineCoverage) {
      if (seenEngineIds.has(cov.engineId)) {
        covErrors.push(`ورودی تکراری در engineCoverage برای ${cov.engineId}.`);
        continue;
      }
      seenEngineIds.add(cov.engineId);
      if (cov.relevantCount + cov.rejectedCount > cov.receivedCount) {
        covErrors.push(
          `تعارض در engineCoverage برای ${cov.engineId}: مجموع relevantCount + rejectedCount (${cov.relevantCount + cov.rejectedCount}) از receivedCount (${cov.receivedCount}) بیشتر است.`,
        );
      }
      if (parsed.data.qualityPassed && cov.relevantCount + cov.rejectedCount < cov.receivedCount) {
        covErrors.push(
          `در ممیزی تأییدشده (qualityPassed=true)، همه رکوردهای ${cov.engineId} باید طبقه‌بندی شوند (${cov.relevantCount}+${cov.rejectedCount} < ${cov.receivedCount}).`,
        );
      }
      const actualCount = snapshotCounts[cov.engineId];
      if (cov.receivedCount !== actualCount) {
        covErrors.push(
          `تعداد رکورد اعلام‌شده برای ${cov.engineId} (${cov.receivedCount}) با اسنپ‌شات محلی (${actualCount}) مطابقت ندارد.`,
        );
      }
    }
    for (const eid of expectedEngineIds) {
      if (!seenEngineIds.has(eid)) {
        covErrors.push(`پوشش موتور ${eid} در engineCoverage وجود ندارد.`);
      }
    }
    if (covErrors.length > 0) {
      return {
        ok: false,
        externalSources: [],
        invalidRefsRejected: 0,
        errors: covErrors,
        warnings,
      };
    }
  } else if (totalSnapshotRecords > 0 || parsed.data.qualityPassed) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected: 0,
      errors: ['بخش الزامی engineCoverage برای هر ۴ موتور در پاسخ Stage B وجود ندارد.'],
      warnings,
    };
  }

  const ytMap = new Map(params.snapshot.youtubeSearch.records.map((r) => [r.videoId, r]));
  const ytRunMaps = new Map<string, Map<string, YouTubeSearchEngineRecord>>();
  for (const run of params.snapshot.youtubeSearch.runs ?? []) {
    const key = run.runId ?? `run_${run.runIndex}`;
    ytRunMaps.set(key, new Map(run.records.map((r) => [r.videoId, r])));
  }

  const radarMap = new Map(params.snapshot.opportunityRadar.records.map((r) => [r.videoId, r]));
  const radarRunMaps = new Map<string, Map<string, OpportunityRadarEngineRecord>>();
  for (const run of params.snapshot.opportunityRadar.runs ?? []) {
    const key = run.runId ?? `run_${run.runIndex}`;
    radarRunMaps.set(key, new Map(run.records.map((r) => [r.videoId, r])));
  }

  const channelMap = new Map(params.snapshot.channelAnalyzer.channels.map((c) => [c.channelId, c]));
  const pyMap = new Map<string, Record<string, unknown>>();
  const knownEvidenceIds = new Set<string>();

  for (const r of params.snapshot.youtubeSearch?.records ?? []) {
    knownEvidenceIds.add(r.videoId);
    if (r.url && isSafeHttpUrl(r.url)) knownEvidenceIds.add(canonicalizeWebUrl(r.url));
  }
  for (const r of params.snapshot.opportunityRadar?.records ?? []) {
    knownEvidenceIds.add(r.videoId);
    if (r.url && isSafeHttpUrl(r.url)) knownEvidenceIds.add(canonicalizeWebUrl(r.url));
  }
  for (const c of params.snapshot.channelAnalyzer?.channels ?? []) {
    knownEvidenceIds.add(c.channelId);
    for (const o of c.topOutliers ?? []) {
      knownEvidenceIds.add(o.videoId);
      if (o.url && isSafeHttpUrl(o.url)) knownEvidenceIds.add(canonicalizeWebUrl(o.url));
    }
    for (const av of c.analyzedVideos ?? []) {
      knownEvidenceIds.add(av.videoId);
      knownEvidenceIds.add(canonicalizeWebUrl(`https://www.youtube.com/watch?v=${av.videoId}`));
    }
  }
  const pyCanonicalKeyById = new Map<string, string>();
  params.snapshot.pythonScout.records.forEach((row, idx) => {
    const vid = extractVideoIdFromPythonRow(row);
    const pyRowId = `py_row_${idx + 1}`;
    const canonicalPyKey = vid ?? pyRowId;
    pyMap.set(pyRowId, row);
    pyCanonicalKeyById.set(pyRowId, canonicalPyKey);
    knownEvidenceIds.add(pyRowId);
    if (vid) {
      pyMap.set(vid, row);
      pyCanonicalKeyById.set(vid, canonicalPyKey);
      knownEvidenceIds.add(vid);
    }
    const rawLink =
      formatMetricCell(row['Video Link']) ?? formatMetricCell(row.URL) ?? formatMetricCell(row.url);
    if (rawLink && isSafeHttpUrl(rawLink)) {
      knownEvidenceIds.add(canonicalizeWebUrl(rawLink));
    }
  });
  const resolveEngineKey = (engineId: string, recordId: string): string => {
    if (engineId === 'pythonScout') {
      return `${engineId}:${pyCanonicalKeyById.get(recordId) ?? recordId}`;
    }
    return `${engineId}:${recordId}`;
  };

  const acceptedVideos: CuratedVideoEntry[] = [];
  const acceptedChannels: CuratedChannelEntry[] = [];
  const rejectedItems: RejectedResearchItem[] = [];
  const selectedKeySet = new Set<string>();
  const rejectedKeySet = new Set<string>();
  let invalidRefsRejected = 0;

  for (const r of parsed.data.rejectedRecords ?? []) {
    if (r.engineId === 'externalWebDiscovery') {
      const rawId = r.recordId.trim();
      const looksLikeUrl = /^[a-z][a-z0-9+.-]*:/i.test(rawId);
      if (looksLikeUrl && !isSafeHttpUrl(rawId)) {
        invalidRefsRejected += 1;
        warnings.push(`لینک ناامن در rejectedRecords (externalWebDiscovery) رد شد: ${r.recordId}`);
        continue;
      }
      const canonId = isSafeHttpUrl(rawId) ? canonicalizeWebUrl(rawId) : rawId;
      const rKey = `${r.engineId}:${canonId}`;
      if (rejectedKeySet.has(rKey)) continue;
      rejectedKeySet.add(rKey);
      rejectedItems.push({
        tab: r.engineId,
        label: r.label ?? r.recordId,
        idOrHandle: canonId,
        reason: r.reason,
      });
      continue;
    }
    const validInEngine =
      r.engineId === 'youtubeSearch'
        ? ytMap.has(r.recordId)
        : r.engineId === 'opportunityRadar'
          ? radarMap.has(r.recordId)
          : r.engineId === 'pythonScout'
            ? pyMap.has(r.recordId)
            : channelMap.has(r.recordId);
    if (!validInEngine) {
      invalidRefsRejected += 1;
      warnings.push(`شناسه ناموجود در rejectedRecords (${r.engineId}) رد شد: ${r.recordId}`);
      continue;
    }
    const rKey = resolveEngineKey(r.engineId, r.recordId);
    if (rejectedKeySet.has(rKey)) continue;
    rejectedKeySet.add(rKey);
    rejectedItems.push({
      tab: r.engineId,
      label: r.label ?? r.recordId,
      idOrHandle: r.recordId,
      reason: r.reason,
    });
  }

  for (const sel of parsed.data.selectedRecords) {
    const selKey = resolveEngineKey(sel.engineId, sel.recordId);
    if (selectedKeySet.has(selKey)) {
      warnings.push(`رکورد تکراری در selectedRecords نادیده گرفته شد: ${selKey}`);
      continue;
    }
    if (rejectedKeySet.has(selKey)) {
      invalidRefsRejected += 1;
      warnings.push(`تعارض انتخاب/رد هم‌زمان برای ${selKey} شناسایی و از selectedRecords رد شد.`);
      continue;
    }
    selectedKeySet.add(selKey);
    if (sel.engineId === 'youtubeSearch') {
      const runMap = sel.runId ? ytRunMaps.get(sel.runId) : undefined;
      const hit = runMap ? runMap.get(sel.recordId) : ytMap.get(sel.recordId);
      if (!hit) {
        invalidRefsRejected += 1;
        warnings.push(
          `شناسه جعلی/ناموجود در YouTube Search${sel.runId ? ` (${sel.runId})` : ''} رد شد: ${sel.recordId}`,
        );
        continue;
      }
      acceptedVideos.push({
        videoId: hit.videoId,
        title: hit.title,
        channel: hit.channel,
        tab: 'youtubeSearch',
        runId: sel.runId,
        role: sel.role,
        views: hit.views !== null ? String(hit.views) : undefined,
        subscribers: hit.subscribers !== null ? String(hit.subscribers) : undefined,
        publishedAt: hit.publishedAt ?? undefined,
        reason: sel.reason,
        url: hit.url,
      });
    } else if (sel.engineId === 'opportunityRadar') {
      const runMap = sel.runId ? radarRunMaps.get(sel.runId) : undefined;
      const hit = runMap ? runMap.get(sel.recordId) : radarMap.get(sel.recordId);
      if (!hit) {
        invalidRefsRejected += 1;
        warnings.push(
          `شناسه جعلی/ناموجود در Opportunity Radar${sel.runId ? ` (${sel.runId})` : ''} رد شد: ${sel.recordId}`,
        );
        continue;
      }
      acceptedVideos.push({
        videoId: hit.videoId,
        title: hit.title,
        channel: hit.channel,
        tab: 'opportunityRadar',
        runId: sel.runId,
        role: sel.role,
        views: hit.views !== null ? String(hit.views) : undefined,
        subscribers: hit.subscribers !== null ? String(hit.subscribers) : undefined,
        viewsPerSub: hit.viewsPerSub !== null ? String(hit.viewsPerSub) : undefined,
        publishedAt: hit.publishedAt ?? undefined,
        reason: sel.reason,
        url: hit.url,
      });
    } else if (sel.engineId === 'pythonScout') {
      const row = pyMap.get(sel.recordId);
      if (!row) {
        invalidRefsRejected += 1;
        warnings.push(`شناسه جعلی/ناموجود در Python Scout رد شد: ${sel.recordId}`);
        continue;
      }
      const vid = extractVideoIdFromPythonRow(row) ?? sel.recordId;
      const videoUrl =
        formatMetricCell(row['Video Link']) ??
        formatMetricCell(row.URL) ??
        formatMetricCell(row.url) ??
        `https://www.youtube.com/watch?v=${vid}`;
      acceptedVideos.push({
        videoId: vid,
        title: formatMetricCell(row.Title) ?? formatMetricCell(row.title) ?? vid,
        channel:
          formatMetricCell(row.Creator) ??
          formatMetricCell(row.Channel) ??
          formatMetricCell(row.creator) ??
          formatMetricCell(row.channel) ??
          '',
        tab: 'pythonScout',
        runId: sel.runId,
        role: sel.role,
        views: formatMetricCell(row.Views) ?? formatMetricCell(row.views),
        subscribers: formatMetricCell(row.Subscribers) ?? formatMetricCell(row.subscribers),
        viewsPerSub: formatMetricCell(row['Views/Sub']) ?? formatMetricCell(row.viewsPerSub),
        publishedAt:
          formatMetricCell(row.Posted) ??
          formatMetricCell(row.Published) ??
          formatMetricCell(row.publishedAt),
        reason: sel.reason,
        url: videoUrl,
      });
    } else {
      const ch = channelMap.get(sel.recordId);
      if (!ch) {
        invalidRefsRejected += 1;
        warnings.push(`شناسه کانال جعلی/ناموجود رد شد: ${sel.recordId}`);
        continue;
      }
      acceptedChannels.push({
        input: ch.channelId,
        channelId: ch.channelId,
        title: ch.title,
        subscribers: ch.subscriberCount,
        medianViews: ch.medianViews,
        uploadsPerMonth: ch.uploadsPerMonth,
        topOutliers: (ch.topOutliers ?? []).slice(0, 5).map((o) => o.title),
        winningTitleWords: (ch.winningTitleWords ?? []).slice(0, 8),
        reason: sel.reason,
      });
    }
  }

  // Cross-engine videoId contradiction check: warn when the same videoId is both selected in one engine and rejected in another
  const rejectedVideoIds = new Map<string, string>();
  for (const rej of rejectedItems) {
    if (
      rej.tab === 'youtubeSearch' ||
      rej.tab === 'opportunityRadar' ||
      rej.tab === 'pythonScout'
    ) {
      if (rej.idOrHandle?.trim()) {
        rejectedVideoIds.set(rej.idOrHandle.trim(), rej.tab);
      }
    }
  }
  const warnedCrossEngineIds = new Set<string>();
  for (const acc of acceptedVideos) {
    const vid = acc.videoId?.trim();
    if (!vid || warnedCrossEngineIds.has(vid)) continue;
    const rejEngine = rejectedVideoIds.get(vid);
    if (rejEngine && rejEngine !== acc.tab) {
      warnedCrossEngineIds.add(vid);
      warnings.push(
        `تعارض بین‌موتوری: ویدیوی ${vid} در ${acc.tab} انتخاب و هم‌زمان در ${rejEngine} رد شده است — پیش از تولید، دلیل انتخاب/رد را دستی بازبینی کن.`,
      );
    }
  }

  // BUG-11: Reconcile engineCoverage.relevantCount against actual valid selectedRecords after filtering fake/conflicting/duplicate IDs
  let unaccountedRejectedCount = 0;
  if (parsed.data.engineCoverage && parsed.data.engineCoverage.length > 0) {
    const actualSelectedByEngine: Record<EngineId, number> = {
      youtubeSearch: acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length,
      opportunityRadar: acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length,
      pythonScout: acceptedVideos.filter((v) => v.tab === 'pythonScout').length,
      channelAnalyzer: acceptedChannels.length,
    };
    const actualRejectedByEngine: Record<EngineId, number> = {
      youtubeSearch: rejectedItems.filter((r) => r.tab === 'youtubeSearch').length,
      opportunityRadar: rejectedItems.filter((r) => r.tab === 'opportunityRadar').length,
      pythonScout: rejectedItems.filter((r) => r.tab === 'pythonScout').length,
      channelAnalyzer: rejectedItems.filter((r) => r.tab === 'channelAnalyzer').length,
    };
    const reconciliationErrors: string[] = [];
    for (const cov of parsed.data.engineCoverage) {
      const actualSelected = actualSelectedByEngine[cov.engineId];
      const actualRejected = actualRejectedByEngine[cov.engineId];
      if (parsed.data.qualityPassed && cov.relevantCount !== actualSelected) {
        reconciliationErrors.push(
          `تعارض engineCoverage برای ${cov.engineId}: relevantCount (${cov.relevantCount}) با تعداد واقعی رکوردهای انتخاب‌شده در selectedRecords (${actualSelected}) برابر نیست.`,
        );
      } else if (!parsed.data.qualityPassed && cov.relevantCount > actualSelected) {
        warnings.push(
          `هشدار Stage B برای ${cov.engineId}: relevantCount (${cov.relevantCount}) از تعداد selectedRecords معتبر (${actualSelected}) بیشتر است.`,
        );
      }
      if (cov.rejectedCount > actualRejected) {
        const missingRej = cov.rejectedCount - actualRejected;
        unaccountedRejectedCount += missingRej;
        warnings.push(
          `هشدار پوشش ردشده‌ها برای ${cov.engineId}: rejectedCount (${cov.rejectedCount}) از تعداد rejectedRecords (${actualRejected}) بیشتر است (${missingRej} مورد بی‌سند؛ qualityPassed به false کاهش یافت).`,
        );
      }
    }
    if (reconciliationErrors.length > 0) {
      return {
        ok: false,
        externalSources: [],
        invalidRefsRejected,
        errors: reconciliationErrors,
        warnings,
      };
    }
  }

  const normalizedExt = normalizeWebSources(parsed.data.externalSources, warnings);
  const externalSources = normalizedExt.sources;
  const rejectedExternalUrlsCount = normalizedExt.rejectedUnsafeCount;
  for (const src of externalSources) {
    knownEvidenceIds.add(src.url);
    if (src.canonicalUrl) knownEvidenceIds.add(src.canonicalUrl);
    if (src.doi) knownEvidenceIds.add(src.doi);
    if (src.arxivId) knownEvidenceIds.add(src.arxivId);
  }

  let unresolvedClaimRefsCount = 0;
  const verifiedClaims: FactClaimEntry[] | undefined = parsed.data.factClaims?.map((claim) => {
    const unresolvedEvidenceRefs: string[] = [];
    for (const ref of claim.evidenceRefs) {
      const trimmedRef = ref.trim();
      if (!trimmedRef) continue;
      const isKnownDirect = knownEvidenceIds.has(trimmedRef);
      const isKnownCanonicalUrl =
        isSafeHttpUrl(trimmedRef) && knownEvidenceIds.has(canonicalizeWebUrl(trimmedRef));
      if (!isKnownDirect && !isKnownCanonicalUrl) {
        unresolvedEvidenceRefs.push(trimmedRef);
      }
    }
    unresolvedClaimRefsCount += unresolvedEvidenceRefs.length;
    return {
      claim: claim.claim,
      epistemicStatus: claim.epistemicStatus,
      evidenceRefs: claim.evidenceRefs,
      ...(unresolvedEvidenceRefs.length > 0 ? { unresolvedEvidenceRefs } : {}),
      caveats: claim.caveats,
      confidenceRationale: claim.confidenceRationale,
    };
  });
  if (unresolvedClaimRefsCount > 0) {
    warnings.push(
      `${unresolvedClaimRefsCount} ارجاع ادعا (evidenceRef) با منابع وب معتبر یا شناسه‌های اسنپ‌شات تطبیق نداشت و علامت‌گذاری شد.`,
    );
  }

  const webFindings: CuratedWebFinding[] = externalSources.map((src) => ({
    title: src.title,
    url: src.url,
    sourceName: src.publisher ?? src.domain ?? 'External Web',
    publishedOrYear: src.publishedAt ?? 'n/a',
    publishedAt: src.publishedAt,
    eventDate: src.eventDate,
    doi: src.doi,
    arxivId: src.arxivId,
    caveats: src.caveats,
    keyFact: src.snippet ?? src.supportsClaim ?? src.title,
    epistemicStatus:
      src.epistemicStatus ??
      (src.isPreprint
        ? 'hypothesis'
        : src.sourceType === 'peer_reviewed' ||
            src.sourceType === 'primary' ||
            src.sourceType === 'institutional'
          ? 'measured'
          : 'news'),
    isPreprint: src.isPreprint,
    peerReviewed: src.peerReviewed,
    verificationStatus: 'ai_reported_unverified',
  }));

  const audit: ResearchCurationAudit = {
    acceptedVideos,
    featuredVideoIds: acceptedVideos.slice(0, 12).map((v) => v.videoId),
    acceptedChannels,
    rejectedItems,
    webFindings,
    factClaims: verifiedClaims,
    unresolvedClaimRefsCount,
    ...(typeof unaccountedRejectedCount === 'number' && unaccountedRejectedCount > 0
      ? { unaccountedRejectedCount }
      : {}),
    engineCoverage: parsed.data.engineCoverage,
    crossEngineInsights: parsed.data.crossEngineInsights,
    channelInsights: parsed.data.channelInsights,
    candidateAngles: parsed.data.candidateAngles,
    titleAndHookSignals: parsed.data.titleAndHookSignals,
    scienceGaps: parsed.data.scienceGaps,
    productionResearchNeeds: parsed.data.productionResearchNeeds,
    missingRequirements: parsed.data.missingRequirements,
    episodeBrief: parsed.data.episodeBrief
      ? {
          unfairAdvantageAngle: parsed.data.episodeBrief.unfairAdvantageAngle,
          keyPhysicalMechanisms: parsed.data.episodeBrief.keyPhysicalMechanisms,
          commonMisconceptions: parsed.data.episodeBrief.commonMisconceptions,
          openQuestions: parsed.data.episodeBrief.openQuestions,
          recommendedTitles: parsed.data.episodeBrief.recommendedTitles,
          recommendedHooks: parsed.data.episodeBrief.recommendedHooks,
          seoPrimaryKeywords: parsed.data.episodeBrief.seoPrimaryKeywords,
          disambiguatedSearchQueries: parsed.data.episodeBrief.disambiguatedSearchQueries,
          persianSummaryFa:
            parsed.data.episodeBrief.executiveSummary ??
            parsed.data.episodeBrief.persianSummaryFa ??
            '',
        }
      : undefined,
    qualityPassed: unaccountedRejectedCount > 0 ? false : parsed.data.qualityPassed,
    completenessNoteFa: parsed.data.completenessNote ?? parsed.data.completenessNoteFa ?? '',
    refinementNeeded: (() => {
      if (unaccountedRejectedCount > 0) {
        return true;
      }
      if (
        parsed.data.qualityPassed &&
        parsed.data.refinementNeeded &&
        !parsed.data.followupPlan &&
        (parsed.data.missingRequirements?.length ?? 0) === 0 &&
        unresolvedClaimRefsCount === 0
      ) {
        warnings.push(
          'فیلد refinementNeeded به‌طور خودکار با qualityPassed=true هم‌تراز (false) شد.',
        );
        return false;
      }
      return parsed.data.refinementNeeded;
    })(),
    followupPlan: parsed.data.followupPlan
      ? {
          reasonFa: parsed.data.followupPlan.reason ?? parsed.data.followupPlan.reasonFa ?? '',
          youtubeQuery: parsed.data.followupPlan.youtubeQuery,
          radarQuery: parsed.data.followupPlan.radarQuery,
          pythonTopic: parsed.data.followupPlan.pythonTopic,
          channelTargets: parsed.data.followupPlan.channelTargets,
          webQueries: parsed.data.followupPlan.webQueries,
          count: parsed.data.followupPlan.count,
          maxResults: parsed.data.followupPlan.maxResults,
          channelAnalyzerMaxTargets: parsed.data.followupPlan.channelAnalyzerMaxTargets,
          channelAnalyzerMaxVideosPerChannel:
            parsed.data.followupPlan.channelAnalyzerMaxVideosPerChannel,
        }
      : undefined,
  };

  return {
    ok: true,
    audit,
    matchedRequestId: envCheck.matchedRequestId,
    externalSources,
    invalidRefsRejected,
    rejectedExternalUrlsCount,
    errors: [],
    warnings,
  };
}

export function validateAndImportFollowupResponse(params: {
  rawText: string;
  expectedRequestId: string;
  acceptedRequestIds?: readonly string[];
  expectedProjectFingerprint?: string;
  expectedRoundIndex?: number;
  snapshot?: FourEngineResearchSnapshot;
  existingExternalSources?: readonly ExternalWebSource[];
}): {
  ok: boolean;
  data?: z.infer<typeof followupResponseSchema>;
  matchedRequestId?: string;
  externalSources: ExternalWebSource[];
  validatedFactClaims?: FactClaimEntry[];
  validatedRejectedRecords?: RejectedResearchItem[];
  unresolvedClaimRefsCount?: number;
  invalidRefsRejected?: number;
  rejectedExternalUrlsCount?: number;
  errors: string[];
  warnings: string[];
} {
  const extracted = extractJsonPayloadFromImportText(params.rawText);
  if (!extracted.ok) {
    return {
      ok: false,
      externalSources: [],
      errors: [extracted.error],
      warnings: [],
    };
  }
  const envCheck = validateEnvelopeMatch({
    data: extracted.data,
    expectedRequestId: params.expectedRequestId,
    acceptedRequestIds: params.acceptedRequestIds,
    expectedStage: 'followup',
    expectedProjectFingerprint: params.expectedProjectFingerprint,
    expectedRoundIndex: params.expectedRoundIndex,
  });
  if (envCheck.errors.length > 0) {
    return {
      ok: false,
      externalSources: [],
      errors: envCheck.errors,
      warnings: envCheck.warnings,
    };
  }
  let droppedBlankGapTemplates = 0;
  const sanitizedFollowupData: Record<string, unknown> = { ...extracted.data };
  if (Array.isArray(sanitizedFollowupData.gapProgress)) {
    const filteredGapProgress = sanitizedFollowupData.gapProgress.filter((item: unknown) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return true;
      const rawStatus: unknown = 'status' in item ? item.status : undefined;
      const rawSummary: unknown = 'summary' in item ? item.summary : undefined;
      const status = typeof rawStatus === 'string' ? rawStatus.trim() : '';
      const summary = typeof rawSummary === 'string' ? rawSummary.trim() : '';
      if (!status && !summary) {
        droppedBlankGapTemplates += 1;
        return false;
      }
      return true;
    });
    sanitizedFollowupData.gapProgress = filteredGapProgress;
  }
  const parsed = followupResponseSchema.safeParse(sanitizedFollowupData);
  if (!parsed.success) {
    return {
      ok: false,
      externalSources: [],
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings: envCheck.warnings,
    };
  }
  const warnings = [...envCheck.warnings, ...(parsed.data.warnings ?? [])];
  if (droppedBlankGapTemplates > 0) {
    warnings.push(`${droppedBlankGapTemplates} ردیف خالیِ قالبِ gapProgress نادیده گرفته شد.`);
  }

  // BUG-05: Enforce valid English query tokens on non-empty follow-up queries too
  const followupQueryErrors: string[] = [];
  if (
    parsed.data.youtubeSearch &&
    parsed.data.youtubeSearch.query.trim() &&
    !hasValidEnglishSearchQuery(parsed.data.youtubeSearch.query)
  ) {
    followupQueryErrors.push(
      `کوئری YouTube Search در Follow-up فاقد عبارت انگلیسی معتبر است («${parsed.data.youtubeSearch.query}»).`,
    );
  }
  if (
    parsed.data.opportunityRadar &&
    parsed.data.opportunityRadar.query.trim() &&
    !hasValidEnglishSearchQuery(parsed.data.opportunityRadar.query)
  ) {
    followupQueryErrors.push(
      `کوئری Opportunity Radar در Follow-up فاقد عبارت انگلیسی معتبر است («${parsed.data.opportunityRadar.query}»).`,
    );
  }
  if (
    parsed.data.pythonScout?.enabled &&
    !hasValidEnglishSearchQuery(parsed.data.pythonScout.topic)
  ) {
    followupQueryErrors.push(
      `موضوع Python Scout در Follow-up فاقد عبارت انگلیسی معتبر است («${parsed.data.pythonScout.topic}»).`,
    );
  }
  for (const [fanEngine, fanItems] of Object.entries(parsed.data.queryFanOut ?? {})) {
    for (const item of fanItems ?? []) {
      if (item.query.trim() && !hasValidEnglishSearchQuery(item.query)) {
        followupQueryErrors.push(
          `کوئری زیرمجموعه ${fanEngine} (${item.angle}) در Follow-up فاقد عبارت انگلیسی معتبر است («${item.query}»).`,
        );
      }
    }
  }
  if (followupQueryErrors.length > 0) {
    return {
      ok: false,
      externalSources: [],
      errors: followupQueryErrors,
      warnings,
    };
  }

  let invalidRefsRejected = 0;
  const normalizedFollowupExt = normalizeWebSources(parsed.data.externalSources ?? [], warnings);
  const externalSources = normalizedFollowupExt.sources;
  const rejectedExternalUrlsCount = normalizedFollowupExt.rejectedUnsafeCount;
  const channels = normalizeChannelTargets(parsed.data.channelAnalyzerTargets ?? [], warnings);
  const hasYtQuery = Boolean(parsed.data.youtubeSearch?.query.trim());
  const hasRadarQuery = Boolean(parsed.data.opportunityRadar?.query.trim());
  const hasPythonTopic = Boolean(
    parsed.data.pythonScout?.enabled && parsed.data.pythonScout.topic.trim(),
  );
  const hasFanOutQueries =
    (parsed.data.queryFanOut?.youtubeSearch?.length ?? 0) > 0 ||
    (parsed.data.queryFanOut?.opportunityRadar?.length ?? 0) > 0 ||
    (parsed.data.queryFanOut?.pythonScout?.length ?? 0) > 0;
  const hasGapProgress = (parsed.data.gapProgress?.length ?? 0) > 0;
  const hasNonEmptyEpisodeBrief = Boolean(
    parsed.data.episodeBrief &&
    (parsed.data.episodeBrief.unfairAdvantageAngle?.trim() ||
      parsed.data.episodeBrief.executiveSummary?.trim() ||
      parsed.data.episodeBrief.persianSummaryFa?.trim() ||
      (parsed.data.episodeBrief.keyPhysicalMechanisms?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.commonMisconceptions?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.openQuestions?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.recommendedTitles?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.recommendedHooks?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.seoPrimaryKeywords?.length ?? 0) > 0 ||
      (parsed.data.episodeBrief.disambiguatedSearchQueries?.length ?? 0) > 0),
  );
  const hasStructuredPatch =
    (parsed.data.factClaims?.length ?? 0) > 0 ||
    (parsed.data.rejectedRecords?.length ?? 0) > 0 ||
    hasNonEmptyEpisodeBrief;

  const hasChannelCountUpdate =
    parsed.data.channelAnalyzerMaxTargets !== undefined ||
    parsed.data.channelAnalyzerMaxVideosPerChannel !== undefined;

  if (
    !hasYtQuery &&
    !hasRadarQuery &&
    !hasPythonTopic &&
    !hasFanOutQueries &&
    channels.ids.length === 0 &&
    !hasChannelCountUpdate &&
    externalSources.length === 0 &&
    !hasGapProgress &&
    !hasStructuredPatch
  ) {
    return {
      ok: false,
      externalSources: [],
      invalidRefsRejected,
      rejectedExternalUrlsCount,
      errors: [
        'پاسخ تکمیلی هیچ کوئری جدید، هدف کانال جدید، منبع وب جدید یا گزارش رفع شکاف (gapProgress) ندارد.',
      ],
      warnings,
    };
  }

  // Red-Team #21: Validate follow-up evidenceRefs and rejectedRecords against snapshot + web sources when provided
  let unresolvedClaimRefsCount = 0;
  const knownEvidenceIds = new Set<string>();
  const ytIds = new Set<string>();
  const radarIds = new Set<string>();
  const pyIds = new Set<string>();
  const chIds = new Set<string>();

  if (params.snapshot) {
    for (const r of params.snapshot.youtubeSearch?.records ?? []) {
      ytIds.add(r.videoId);
      knownEvidenceIds.add(r.videoId);
      if (r.url && isSafeHttpUrl(r.url)) knownEvidenceIds.add(canonicalizeWebUrl(r.url));
    }
    for (const r of params.snapshot.opportunityRadar?.records ?? []) {
      radarIds.add(r.videoId);
      knownEvidenceIds.add(r.videoId);
      if (r.url && isSafeHttpUrl(r.url)) knownEvidenceIds.add(canonicalizeWebUrl(r.url));
    }
    for (const c of params.snapshot.channelAnalyzer?.channels ?? []) {
      chIds.add(c.channelId);
      knownEvidenceIds.add(c.channelId);
      for (const o of c.topOutliers ?? []) {
        knownEvidenceIds.add(o.videoId);
        if (o.url && isSafeHttpUrl(o.url)) knownEvidenceIds.add(canonicalizeWebUrl(o.url));
      }
      for (const av of c.analyzedVideos ?? []) {
        knownEvidenceIds.add(av.videoId);
        knownEvidenceIds.add(canonicalizeWebUrl(`https://www.youtube.com/watch?v=${av.videoId}`));
      }
    }
    params.snapshot.pythonScout.records.forEach((row, idx) => {
      const vid = extractVideoIdFromPythonRow(row);
      const pyRowId = `py_row_${idx + 1}`;
      pyIds.add(pyRowId);
      knownEvidenceIds.add(pyRowId);
      if (vid) {
        pyIds.add(vid);
        knownEvidenceIds.add(vid);
      }
      const rawLink =
        formatMetricCell(row['Video Link']) ??
        formatMetricCell(row.URL) ??
        formatMetricCell(row.url);
      if (rawLink && isSafeHttpUrl(rawLink)) {
        knownEvidenceIds.add(canonicalizeWebUrl(rawLink));
      }
    });
  }
  for (const src of [...(params.existingExternalSources ?? []), ...externalSources]) {
    knownEvidenceIds.add(src.url);
    if (src.canonicalUrl) knownEvidenceIds.add(src.canonicalUrl);
    else if (isSafeHttpUrl(src.url)) knownEvidenceIds.add(canonicalizeWebUrl(src.url));
    if (src.doi) knownEvidenceIds.add(src.doi);
    if (src.arxivId) knownEvidenceIds.add(src.arxivId);
  }

  const shouldValidateRefs = Boolean(
    params.snapshot ||
    (params.existingExternalSources?.length ?? 0) > 0 ||
    externalSources.length > 0,
  );
  const validatedFactClaims: FactClaimEntry[] | undefined = parsed.data.factClaims?.map((claim) => {
    const unresolvedEvidenceRefs: string[] = [];
    if (shouldValidateRefs) {
      for (const ref of claim.evidenceRefs) {
        const trimmedRef = ref.trim();
        if (!trimmedRef) continue;
        const isKnownDirect = knownEvidenceIds.has(trimmedRef);
        const isKnownCanonicalUrl =
          isSafeHttpUrl(trimmedRef) && knownEvidenceIds.has(canonicalizeWebUrl(trimmedRef));
        if (!isKnownDirect && !isKnownCanonicalUrl) {
          unresolvedEvidenceRefs.push(trimmedRef);
        }
      }
      unresolvedClaimRefsCount += unresolvedEvidenceRefs.length;
    }
    return {
      claim: claim.claim,
      epistemicStatus: claim.epistemicStatus,
      evidenceRefs: claim.evidenceRefs,
      ...(unresolvedEvidenceRefs.length > 0 ? { unresolvedEvidenceRefs } : {}),
      caveats: claim.caveats,
      confidenceRationale: claim.confidenceRationale,
    };
  });
  if (unresolvedClaimRefsCount > 0) {
    warnings.push(
      `${unresolvedClaimRefsCount} ارجاع ادعا (evidenceRef) در Follow-up با منابع معتبر یا شناسه‌های اسنپ‌شات تطبیق نداشت و علامت‌گذاری شد.`,
    );
  }

  const validatedRejectedRecords: RejectedResearchItem[] = [];
  for (const r of parsed.data.rejectedRecords ?? []) {
    if (params.snapshot && r.engineId !== 'externalWebDiscovery') {
      const valid =
        r.engineId === 'youtubeSearch'
          ? ytIds.has(r.recordId)
          : r.engineId === 'opportunityRadar'
            ? radarIds.has(r.recordId)
            : r.engineId === 'pythonScout'
              ? pyIds.has(r.recordId)
              : chIds.has(r.recordId);
      if (!valid) {
        invalidRefsRejected += 1;
        warnings.push(
          `شناسه ناموجود در rejectedRecords تکمیلی (${r.engineId}) رد شد: ${r.recordId}`,
        );
        continue;
      }
    }
    validatedRejectedRecords.push({
      tab: r.engineId,
      label: r.label ?? r.recordId,
      idOrHandle: r.recordId,
      reason: r.reason,
    });
  }

  return {
    ok: true,
    data: parsed.data,
    matchedRequestId: envCheck.matchedRequestId,
    externalSources,
    validatedFactClaims,
    validatedRejectedRecords,
    unresolvedClaimRefsCount,
    invalidRefsRejected,
    rejectedExternalUrlsCount,
    errors: [],
    warnings,
  };
}

export function validateAndImportScriptAuditResponse(params: {
  rawText: string;
  expectedRequestId: string;
  acceptedRequestIds?: readonly string[];
  expectedProjectFingerprint?: string;
  expectedRoundIndex?: number;
  expectedScriptContentHash?: string;
}): {
  ok: boolean;
  result?: ExternalScriptAuditResult;
  matchedRequestId?: string;
  errors: string[];
  warnings: string[];
} {
  const extracted = extractJsonPayloadFromImportText(params.rawText);
  if (!extracted.ok) return { ok: false, errors: [extracted.error], warnings: [] };
  const envCheck = validateEnvelopeMatch({
    data: extracted.data,
    expectedRequestId: params.expectedRequestId,
    acceptedRequestIds: params.acceptedRequestIds,
    expectedStage: 'script_audit',
    expectedProjectFingerprint: params.expectedProjectFingerprint,
    expectedRoundIndex: params.expectedRoundIndex,
  });
  if (envCheck.errors.length > 0) {
    return { ok: false, errors: envCheck.errors, warnings: envCheck.warnings };
  }
  const parsed = scriptAuditResponseSchema.safeParse(extracted.data);
  if (!parsed.success) {
    return {
      ok: false,
      errors: parsed.error.issues.map((i) => `${i.path.join('.') || 'root'}: ${i.message}`),
      warnings: envCheck.warnings,
    };
  }

  const warnings = [...envCheck.warnings, ...(parsed.data.warnings ?? [])];
  const importedHash = parsed.data.auditedContentHash?.trim() ?? '';
  const expectedHash = params.expectedScriptContentHash?.trim() ?? '';
  if (expectedHash) {
    if (importedHash && importedHash !== expectedHash) {
      return {
        ok: false,
        errors: [
          `هش نسخه اسکریپت اعلام‌شده توسط AI (${importedHash}) با نسخه ممیزی‌شده (${expectedHash}) مطابقت ندارد — احتمالاً پاسخ مربوط به نسخه دیگری از سناریو است.`,
        ],
        warnings,
      };
    }
    if (!importedHash) {
      warnings.push(
        'هش نسخه اسکریپت (auditedContentHash) توسط AI اعلام نشده است؛ قبل از اعمال اصلاحات، مطمئن شو پاسخ مربوط به آخرین نسخه است.',
      );
    }
  }
  const consistencyErrors: string[] = [];
  const criticalIssuesCount = parsed.data.issues.filter((i) => i.severity === 'critical').length;
  const warningIssuesCount = parsed.data.issues.filter((i) => i.severity === 'warning').length;
  const effectivePolicyScore = parsed.data.policySafetyScore ?? parsed.data.policyRiskScore;
  const effectiveDetectionScore =
    parsed.data.humanAuthenticityScore ?? parsed.data.detectionRiskScore;
  if (
    typeof parsed.data.policySafetyScore === 'number' &&
    typeof parsed.data.policyRiskScore === 'number' &&
    Math.abs(parsed.data.policySafetyScore - parsed.data.policyRiskScore) >= 50
  ) {
    warnings.push(
      `تناقض بین policySafetyScore (${parsed.data.policySafetyScore}) و policyRiskScore (${parsed.data.policyRiskScore}) — مقدار policySafetyScore ترجیح داده شد.`,
    );
  }
  if (
    typeof parsed.data.humanAuthenticityScore === 'number' &&
    typeof parsed.data.detectionRiskScore === 'number' &&
    Math.abs(parsed.data.humanAuthenticityScore - parsed.data.detectionRiskScore) >= 50
  ) {
    warnings.push(
      `تناقض بین humanAuthenticityScore (${parsed.data.humanAuthenticityScore}) و detectionRiskScore (${parsed.data.detectionRiskScore}) — مقدار humanAuthenticityScore ترجیح داده شد.`,
    );
  }
  const subscoreAvg =
    (parsed.data.humanScore +
      parsed.data.rhythmScore +
      parsed.data.epistemicScore +
      parsed.data.ttsScore) /
    4;
  if (
    typeof effectivePolicyScore === 'number' &&
    parsed.data.overallScore >= 80 &&
    effectivePolicyScore < 50
  ) {
    const hasExplicitPolicySafetyScore = typeof parsed.data.policySafetyScore === 'number';
    if (criticalIssuesCount > 0) {
      consistencyErrors.push(
        `تناقض ممیزی: امتیاز کل ${parsed.data.overallScore} با امتیاز ایمنی پالیسی پایین (${effectivePolicyScore}) و وجود خطای بحرانی هم‌خوانی ندارد.`,
      );
    } else if (hasExplicitPolicySafetyScore) {
      consistencyErrors.push(
        `تناقض ممیزی: امتیاز کل ${parsed.data.overallScore} با policySafetyScore پایین (${parsed.data.policySafetyScore}) هم‌خوانی ندارد.`,
      );
    } else if (effectivePolicyScore < 40) {
      consistencyErrors.push(
        `تناقض یا ابهام مقیاس پالیسی: امتیاز کل ${parsed.data.overallScore} است ولی policyRiskScore=${effectivePolicyScore} گزارش شده. لطفاً از فیلد صریح policySafetyScore (۱۰۰ = کاملاً ایمن، ۰ = پرخطر) استفاده کنید.`,
      );
    } else {
      warnings.push(
        `هشدار مقیاس امتیاز پالیسی: امتیاز کل ${parsed.data.overallScore} است ولی policyRiskScore=${effectivePolicyScore} گزارش شده (طبق قرارداد ۱۰۰ یعنی کاملاً ایمن).`,
      );
    }
  }
  if (
    typeof effectiveDetectionScore === 'number' &&
    parsed.data.overallScore >= 80 &&
    effectiveDetectionScore < 50
  ) {
    const hasExplicitHumanAuthenticityScore =
      typeof parsed.data.humanAuthenticityScore === 'number';
    if (criticalIssuesCount > 0) {
      consistencyErrors.push(
        `تناقض ممیزی: امتیاز کل ${parsed.data.overallScore} با امتیاز اصالت انسانی پایین (${effectiveDetectionScore}) و وجود خطای بحرانی هم‌خوانی ندارد.`,
      );
    } else if (hasExplicitHumanAuthenticityScore) {
      consistencyErrors.push(
        `تناقض ممیزی: امتیاز کل ${parsed.data.overallScore} با humanAuthenticityScore پایین (${parsed.data.humanAuthenticityScore}) هم‌خوانی ندارد.`,
      );
    } else if (effectiveDetectionScore < 40) {
      consistencyErrors.push(
        `تناقض یا ابهام مقیاس اصالت انسانی: امتیاز کل ${parsed.data.overallScore} است ولی detectionRiskScore=${effectiveDetectionScore} گزارش شده. لطفاً از فیلد صریح humanAuthenticityScore (۱۰۰ = کاملاً انسانی، ۰ = ماشینی) استفاده کنید.`,
      );
    } else {
      warnings.push(
        `هشدار مقیاس امتیاز ضدتشخیص: امتیاز کل ${parsed.data.overallScore} است ولی detectionRiskScore=${effectiveDetectionScore} گزارش شده (طبق قرارداد ۱۰۰ یعنی کاملاً انسانی).`,
      );
    }
  }
  if (criticalIssuesCount >= 1 && parsed.data.overallScore >= 90) {
    consistencyErrors.push(
      `تناقض ممیزی: با وجود ${criticalIssuesCount} خطای بحرانی، امتیاز کل ${parsed.data.overallScore} نمی‌تواند ۹۰ یا بالاتر باشد.`,
    );
  }
  if (criticalIssuesCount > 0 && !(parsed.data.fixPromptEn ?? '').trim()) {
    consistencyErrors.push(
      `تناقض ممیزی: ${criticalIssuesCount} خطای بحرانی گزارش شده اما fixPromptEn خالی است.`,
    );
  }
  const normalizedVerdict = (parsed.data.verdictLabel ?? parsed.data.verdictLabelFa ?? '')
    .trim()
    .toLowerCase();
  if (normalizedVerdict === 'rewrite' && parsed.data.overallScore >= 85) {
    consistencyErrors.push(
      `تناقض ممیزی: حکم "rewrite" با امتیاز کل بالا (${parsed.data.overallScore}) هم‌خوانی ندارد.`,
    );
  }
  if (normalizedVerdict === 'pass' && criticalIssuesCount > 0) {
    consistencyErrors.push(
      `تناقض ممیزی: حکم "pass" با وجود ${criticalIssuesCount} خطای بحرانی قابل قبول نیست.`,
    );
  }
  if (normalizedVerdict === 'pass' && parsed.data.overallScore < 70) {
    consistencyErrors.push(
      `تناقض ممیزی: حکم "pass" با امتیاز کل پایین (${parsed.data.overallScore}) هم‌خوانی ندارد.`,
    );
  }
  if (consistencyErrors.length > 0) {
    return { ok: false, errors: consistencyErrors, warnings };
  }
  if (
    criticalIssuesCount === 0 &&
    warningIssuesCount > 0 &&
    parsed.data.overallScore < 95 &&
    !(parsed.data.fixPromptEn ?? '').trim()
  ) {
    warnings.push(
      `${warningIssuesCount} هشدار اصلاح‌شدنی گزارش شده (امتیاز ${parsed.data.overallScore}) اما fixPromptEn خالی است؛ برای حلقه ۱۰۰/۱۰۰ از AI پرامپت اصلاح بخواهید.`,
    );
  }
  if (Math.abs(parsed.data.overallScore - subscoreAvg) > 20) {
    warnings.push(
      `اختلاف زیاد بین امتیاز کل (${parsed.data.overallScore}) و میانگین زیرمعیارها (${Math.round(subscoreAvg)}).`,
    );
  }
  if (criticalIssuesCount > 0 && parsed.data.overallScore >= 80) {
    warnings.push(
      `هشدار: با وجود ${criticalIssuesCount} خطای بحرانی، امتیاز کل (${parsed.data.overallScore}) بسیار بالا گزارش شده است.`,
    );
  }
  const hasLowCriticalSubscore =
    (typeof effectiveDetectionScore === 'number' && effectiveDetectionScore < 50) ||
    (typeof parsed.data.parityScore === 'number' && parsed.data.parityScore < 75) ||
    parsed.data.humanScore < 50 ||
    parsed.data.rhythmScore < 50 ||
    parsed.data.epistemicScore < 50 ||
    parsed.data.ttsScore < 50;
  if (parsed.data.overallScore >= 75 && hasLowCriticalSubscore) {
    warnings.push(
      `عدم توازن زیرمعیارها: امتیاز کل ${parsed.data.overallScore} بالاست اما یکی از شاخص‌های اصلی (انسانی/ریتم/علمی/CosyVoice/ضدتشخیص/هم‌ترازی) پایین گزارش شده است.`,
    );
  }

  const criticalCosyParityIssue = parsed.data.issues.find(
    (i) =>
      i.severity === 'critical' &&
      i.category === 'cosyvoice' &&
      /parity|mismatch|missing|extra|\[PAUSE\]|\[breath\]|\[quick_breath\]|\[sigh\]|\[laughter\]|<\/?strong>|tag\s+leak|metadata\s+leak|leaked?\s+into|هم[‌\s]?ترازی|عدم تطابق|جا ?افتاده|اضافه|نشت\s*(?:تگ|متادیتا)/i.test(
        `${i.title ?? ''} ${i.titleFa ?? ''} ${i.detail ?? ''} ${i.detailFa ?? ''}`,
      ),
  );
  if (typeof parsed.data.parityScore === 'number' && criticalCosyParityIssue) {
    if (parsed.data.parityScore >= 95) {
      consistencyErrors.push(
        `تناقض ممیزی: parityScore برابر ${parsed.data.parityScore} گزارش شده اما خطای بحرانی هم‌ترازی CosyVoice («${criticalCosyParityIssue.title || criticalCosyParityIssue.titleFa || criticalCosyParityIssue.id || 'parity'}») وجود دارد.`,
      );
    } else if (parsed.data.parityScore >= 85) {
      warnings.push(
        `هشدار هم‌ترازی: parityScore برابر ${parsed.data.parityScore} است ولی خطای بحرانی CosyVoice وجود دارد.`,
      );
    }
  }
  const EXPECTED_12D_KEYS = [
    'perplexityNaturalness',
    'burstinessMacroCadence',
    'structuralAntiFingerprint',
    'humanCreatorVoice',
    'antiTemplateMonetization',
    'disclosureAndLicensing',
    'epistemicAndShowHowWeKnow',
    'acousticProsodyCosyVoice',
    'twoFileParityCleanliness',
    'hookAndRetentionEnergy',
    'seoSpokenHierarchy',
    'factAndUnitRigor',
  ] as const;
  if (!parsed.data.dimensionScores || Object.keys(parsed.data.dimensionScores).length === 0) {
    warnings.push('مدل ۱۲ بُعد کامل (dimensionScores) را برنگرداند؛ فقط ۵ معیار پایه ثبت شد.');
  } else {
    const missingDims = EXPECTED_12D_KEYS.filter(
      (k) => typeof parsed.data.dimensionScores?.[k] !== 'number',
    );
    if (missingDims.length > 0) {
      warnings.push(
        `${missingDims.length} بُعد از روبریک ۱۲گانه در خروجی AI ناقص بود: ${missingDims.slice(0, 4).join(', ')}`,
      );
    }
    const numericDimEntries = Object.entries(parsed.data.dimensionScores).filter(
      (entry): entry is [string, number] =>
        typeof entry[1] === 'number' && Number.isFinite(entry[1]),
    );
    if (numericDimEntries.length >= 3) {
      const dimAvg =
        numericDimEntries.reduce((sum, [, val]) => sum + val, 0) / numericDimEntries.length;
      const dimGap = Math.abs(parsed.data.overallScore - dimAvg);
      if (dimGap >= 35) {
        consistencyErrors.push(
          `تناقض ممیزی ۱۲بُعدی: امتیاز کل (${parsed.data.overallScore}) با میانگین واقعی dimensionScores (${Math.round(dimAvg)}) فاصله غیرمنطقی ${Math.round(dimGap)} امتیازی دارد.`,
        );
      } else if (dimGap >= 25) {
        warnings.push(
          `اختلاف زیاد ۱۲بُعدی: امتیاز کل (${parsed.data.overallScore}) با میانگین dimensionScores (${Math.round(dimAvg)}) فاصله ${Math.round(dimGap)} امتیازی دارد.`,
        );
      }
    }
    if (parsed.data.overallScore >= 85) {
      const lowDims = numericDimEntries.filter(([, val]) => val < 40);
      if (numericDimEntries.length >= 3 && lowDims.length >= 3) {
        consistencyErrors.push(
          `تناقض ممیزی ۱۲بُعدی: امتیاز کل ${parsed.data.overallScore} بالاست اما ${lowDims.length} بُعد زیر ۴۰ هستند (${lowDims.map(([k, v]) => `${k}=${Math.round(v)}`).join(', ')}).`,
        );
      } else if (lowDims.length > 0) {
        warnings.push(
          `عدم توازن ۱۲بُعدی: امتیاز کل ${parsed.data.overallScore} بالاست اما ابعاد زیر زیر ۴۰ هستند: ${lowDims.map(([k, v]) => `${k}=${Math.round(v)}`).join(', ')}`,
        );
      }
    }
    const dimParity = parsed.data.dimensionScores.twoFileParityCleanliness;
    if (
      typeof parsed.data.parityScore === 'number' &&
      typeof dimParity === 'number' &&
      Math.abs(parsed.data.parityScore - dimParity) >= 25
    ) {
      consistencyErrors.push(
        `تناقض هم‌ترازی Stage D: parityScore (${parsed.data.parityScore}) با dimensionScores.twoFileParityCleanliness (${dimParity}) فاصله غیرمنطقی دارد.`,
      );
    }
  }
  if (!parsed.data.livePolicyChecks || parsed.data.livePolicyChecks.length === 0) {
    if (parsed.data.overallScore >= 90 || normalizedVerdict === 'pass') {
      consistencyErrors.push(
        `تناقض ممیزی سیاست زنده: امتیاز ${parsed.data.overallScore} (${normalizedVerdict || 'audit'}) بدون هیچ گزارش livePolicyChecks قابل پذیرش نیست — بررسی زنده YPP/SEO/Altered Content/ESA الزامی است.`,
      );
    } else {
      warnings.push(
        'گزارش livePolicyChecks در خروجی ممیزی خالی است — انطباق زنده سئو، YPP، افشای محتوای مصنوعی و مجوزهای تصویر را دستی بررسی کن.',
      );
    }
  }
  if (consistencyErrors.length > 0) {
    return { ok: false, errors: consistencyErrors, warnings };
  }

  const seenIssueIds = new Set<string>();
  const issues: ExternalScriptAuditIssue[] = parsed.data.issues.map((issue, idx) => {
    const cleanTitle = issue.title?.trim() || '';
    const cleanTitleFa = issue.titleFa?.trim() || '';
    const cleanDetail = issue.detail?.trim() || '';
    const cleanDetailFa = issue.detailFa?.trim() || '';
    const rawTitleEn = cleanTitle && !/[\u0600-\u06FF]/.test(cleanTitle) ? cleanTitle : undefined;
    const rawDetailEn =
      cleanDetail && !/[\u0600-\u06FF]/.test(cleanDetail) ? cleanDetail : undefined;
    const baseId = issue.id?.trim() || `issue_${idx + 1}`;
    let uniqueId = baseId;
    if (seenIssueIds.has(uniqueId)) {
      let suffix = 2;
      while (seenIssueIds.has(`${baseId}_${suffix}`)) {
        suffix += 1;
      }
      uniqueId = `${baseId}_${suffix}`;
    }
    seenIssueIds.add(uniqueId);
    return {
      id: uniqueId,
      severity: issue.severity,
      category: issue.category,
      titleFa: cleanTitle || cleanTitleFa || `Issue ${idx + 1}`,
      detailFa: cleanDetail || cleanDetailFa || '',
      ...(rawTitleEn ? { titleEn: rawTitleEn } : {}),
      ...(rawDetailEn ? { detailEn: rawDetailEn } : {}),
      lineOrSegment: issue.lineOrSegment,
      excerpt: issue.excerpt,
      suggestedFix: issue.suggestedFix,
      decision: 'pending',
    };
  });

  return {
    ok: true,
    matchedRequestId: envCheck.matchedRequestId,
    result: {
      requestId: parsed.data.requestId,
      projectFingerprint: parsed.data.projectFingerprint,
      ...(parsed.data.auditedContentHash?.trim()
        ? { auditedContentHash: parsed.data.auditedContentHash.trim() }
        : {}),
      ...(typeof parsed.data.roundIndex === 'number' ? { roundIndex: parsed.data.roundIndex } : {}),
      overallScore: parsed.data.overallScore,
      humanScore: parsed.data.humanScore,
      rhythmScore: parsed.data.rhythmScore,
      epistemicScore: parsed.data.epistemicScore,
      ttsScore: parsed.data.ttsScore,
      ...(typeof effectivePolicyScore === 'number'
        ? { policyRiskScore: effectivePolicyScore }
        : {}),
      ...(typeof effectiveDetectionScore === 'number'
        ? { detectionRiskScore: effectiveDetectionScore }
        : {}),
      ...(typeof parsed.data.parityScore === 'number'
        ? { parityScore: parsed.data.parityScore }
        : {}),
      ...(parsed.data.dimensionScores && Object.keys(parsed.data.dimensionScores).length > 0
        ? { dimensionScores: parsed.data.dimensionScores }
        : {}),
      ...(parsed.data.postProductionNotes && parsed.data.postProductionNotes.length > 0
        ? { postProductionNotes: parsed.data.postProductionNotes }
        : {}),
      ...(parsed.data.livePolicyChecks && parsed.data.livePolicyChecks.length > 0
        ? { livePolicyChecks: parsed.data.livePolicyChecks }
        : {}),
      ...(parsed.data.correctionSummary?.trim()
        ? { correctionSummary: parsed.data.correctionSummary.trim() }
        : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
      verdictLabelFa: parsed.data.verdictLabel ?? parsed.data.verdictLabelFa ?? '',
      summaryFa: parsed.data.summary ?? parsed.data.summaryFa ?? '',
      issues,
      fixPromptEn: parsed.data.fixPromptEn,
      importedAt: new Date().toISOString(),
    },
    errors: [],
    warnings,
  };
}
