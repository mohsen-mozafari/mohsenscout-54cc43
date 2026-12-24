import {
  detectChannelPillarDetailed,
  detectNarrativeMode,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  selectContextCosyVoiceCodes,
  type ChannelPillarId,
  type CosyVoiceInstructionCode,
  type NarrativeModeId,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
import {
  createChannelFetchJson,
  loadChannelAnalysis,
  type ChannelAnalysis,
} from './channel-analysis';
import {
  createGeminiSession,
  extractJsonFromGeminiText,
  generateWithGemini,
  type GeminiCallOptions,
  type GeminiCallResult,
  type GeminiFallbackEvent,
  type GroundedSource,
} from './gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiCosyVoiceContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from './gemini-context';
import type { ScriptAuditReport } from './humanizer-audit';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import {
  apiProblem,
  fetchChannelSubscribers,
  searchVideos,
  type Options,
  type Video,
} from './youtube';

export type GeminiResearchStage =
  | 'plan'
  | 'execute_tabs'
  | 'audit_ground'
  | 'refine_loop'
  | 'synthesize'
  | 'done';

export interface GeminiResearchProgress {
  stage: GeminiResearchStage;
  round: number;
  maxRounds: number;
  messageFa: string;
  progressPct: number;
  activeModel?: string;
}

export interface GeminiYouTubeSearchPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | '';
  region: '' | 'US' | 'GB';
}

export interface GeminiRadarPlan {
  query: string;
  order: 'relevance' | 'date' | 'viewCount';
  duration: 'any' | 'short' | 'medium' | 'long';
  days: number;
  count: number;
  language: 'en' | '';
}

export interface GeminiPythonScoutPlan {
  enabled: boolean;
  topic: string;
  since: 'any' | 'hour' | 'today' | 'week' | 'month' | 'year';
  length: 'any' | 'short' | 'medium' | 'long';
  sort: 'breakout' | 'momentum' | 'views' | 'engagement' | 'likes' | 'recent';
  maxResults: number;
}

export interface GeminiTabExecutionPlan {
  rationaleFa: string;
  youtubeSearch: GeminiYouTubeSearchPlan;
  opportunityRadar: GeminiRadarPlan;
  channelAnalyzerTargets: string[];
  pythonScout: GeminiPythonScoutPlan;
}

export interface GeminiAcceptedVideo {
  videoId: string;
  title: string;
  channel: string;
  tab: 'youtubeSearch' | 'opportunityRadar' | 'pythonScout';
  views?: string;
  subscribers?: string;
  viewsPerSub?: string;
  publishedAt?: string;
  reason: string;
  url: string;
}

export interface GeminiAcceptedChannel {
  input: string;
  channelId: string;
  title: string;
  subscribers: number;
  medianViews: number;
  uploadsPerMonth: number | null;
  topOutliers: string[];
  winningTitleWords: string[];
  reason: string;
}

export interface GeminiRejectedItem {
  tab: 'youtubeSearch' | 'opportunityRadar' | 'pythonScout' | 'channelAnalyzer';
  label: string;
  idOrHandle: string;
  reason: string;
}

export interface GeminiVerifiedWebFinding {
  title: string;
  url: string;
  sourceName: string;
  publishedOrYear: string;
  keyFact: string;
  epistemicStatus: 'measured' | 'hypothesis' | 'open_question' | 'news';
}

export interface GeminiEpisodeBrief {
  unfairAdvantageAngle: string;
  keyPhysicalMechanisms: string[];
  commonMisconceptions: string[];
  openQuestions: string[];
  recommendedTitles: string[];
  recommendedHooks: string[];
  seoPrimaryKeywords: string[];
  disambiguatedSearchQueries: string[];
  persianSummaryFa: string;
}

export interface GeminiAuditPacket {
  acceptedVideos: GeminiAcceptedVideo[];
  acceptedChannels: GeminiAcceptedChannel[];
  rejectedItems: GeminiRejectedItem[];
  webFindings: GeminiVerifiedWebFinding[];
  episodeBrief?: GeminiEpisodeBrief;
  qualityPassed: boolean;
  completenessNoteFa: string;
  refinementNeeded: boolean;
  refinementAdvice?: {
    reasonFa: string;
    youtubeQuery?: string;
    radarQuery?: string;
    pythonTopic?: string;
    channelTargets?: string[];
  };
}

export interface GeminiTabRawSnapshot {
  youtubeVideos: Video[];
  youtubeError?: string;
  radarAnalysis: OpportunityAnalysis | null;
  radarError?: string;
  channelAnalyses: ChannelAnalysis[];
  channelErrors: string[];
  pythonResponse: AndroidPythonScoutResponse | null;
  pythonSkippedReason?: string;
  pythonError?: string;
}

export interface GeminiTabSummaryCounts {
  youtubeRaw: number;
  youtubeAccepted: number;
  radarRaw: number;
  radarAccepted: number;
  pythonRaw: number;
  pythonAccepted: number;
  channelsRaw: number;
  channelsAccepted: number;
  rejectedTotal: number;
  webFindingsCount: number;
  groundedSourcesCount: number;
}

export interface GeminiResearchResult {
  topic: string;
  englishPrompt: string;
  persianAuditPrompt: string;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  selectedCosyCodes: CosyVoiceInstructionCode[];
  roundsCompleted: number;
  modelUsed: string;
  grounded: boolean;
  groundingWarning?: string;
  fallbackHistory: GeminiFallbackEvent[];
  lastPlan: GeminiTabExecutionPlan;
  audit: GeminiAuditPacket;
  groundedSources: GroundedSource[];
  searchQueries: string[];
  counts: GeminiTabSummaryCounts;
  warnings: string[];
  completedAt: number;
}

export interface GeminiResearchInput {
  topic: string;
  manualBrief?: string;
  geminiApiKey: string;
  youtubeApiKey?: string;
  selectedModel?: string;
  discoveredModels?: readonly string[];
  mode: string;
  workflow: string;
  tone: string;
  lengthLabel: string;
  audienceDepth: string;
  pillar: ChannelPillarId;
  narrativeMode: NarrativeModeId;
  productionLevel: ProductionLevelId;
  voiceCard?: string;
  includeChannelIdentity: boolean;
  includeCosyVoicePlan: boolean;
  includePersianTranslations?: boolean;
  persianOutputStyle?: string;
  maxRounds?: number;
  isAndroid?: boolean;
}

export interface GeminiOrchestratorDeps {
  callGemini?: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
  runYouTubeSearch?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<Video[]>;
  runRadarSearch?: (
    query: string,
    options: Options,
    key: string,
    signal?: AbortSignal,
  ) => Promise<OpportunityAnalysis>;
  runChannelAudit?: (input: string, key: string, signal?: AbortSignal) => Promise<ChannelAnalysis>;
  runPythonScout?: (
    plan: GeminiPythonScoutPlan,
    key: string,
    signal?: AbortSignal,
  ) => Promise<AndroidPythonScoutResponse>;
}

export interface GeminiScriptAuditIssue {
  severity: 'critical' | 'warning' | 'info';
  category: 'human' | 'rhythm' | 'epistemic' | 'cosyvoice' | 'structure';
  titleFa: string;
  detailFa: string;
  example?: string;
}

export interface GeminiScriptAuditResult {
  overallScore: number;
  humanScore: number;
  rhythmScore: number;
  epistemicScore: number;
  ttsScore: number;
  verdictLabelFa: string;
  summaryFa: string;
  issues: GeminiScriptAuditIssue[];
  fixPromptEn: string;
  modelUsed: string;
  fallbackHistory: GeminiFallbackEvent[];
}

const YT_ORDERS = ['relevance', 'date', 'viewCount'] as const;
const YT_DURATIONS = ['any', 'short', 'medium', 'long'] as const;
const PY_SINCES = ['any', 'hour', 'today', 'week', 'month', 'year'] as const;
const PY_SORTS = ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent'] as const;

const DEFAULT_FALLBACK_CHANNELS = ['@astrumspace', '@coolworldslab', '@drbecky'];

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    out[k] = v;
  }
  return out;
}

function dedupeBy<T>(items: T[], keyFn: (x: T) => string): T[] {
  const map = new Map<string, T>();
  for (const item of items) map.set(keyFn(item), item);
  return [...map.values()];
}

function dedupeStrings(items: string[], limit: number): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const clean = raw.trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
      if (out.length >= limit) break;
    }
  }
  return out;
}

function clampScore(n: unknown, fallback: number): number {
  const val = Number(n);
  return Number.isFinite(val) ? Math.max(0, Math.min(100, Math.round(val))) : fallback;
}

function safeStr(val: unknown, fallback = ''): string {
  if (typeof val === 'string') return val;
  if (typeof val === 'number' || typeof val === 'boolean' || typeof val === 'bigint') {
    return String(val);
  }
  return fallback;
}

function clampInt(raw: unknown, min: number, max: number, fallback: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

function pickOne<T extends string>(raw: unknown, allowed: readonly T[], fallback: T): T {
  if (typeof raw !== 'string') return fallback;
  for (const item of allowed) {
    if (item === raw) return item;
  }
  return fallback;
}

function toStringList(raw: unknown, limit: number): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => safeStr(item).trim())
    .filter(Boolean)
    .slice(0, limit);
}

function buildDisambiguatedTopicQuery(topic: string): string {
  const clean = topic.trim();
  if (!clean) return 'space astronomy astrophysics';
  const hasSpaceWord =
    /\b(space|nasa|esa|jwst|webb|hubble|galaxy|black hole|exoplanet|cosmos|universe|star|solar|planet|nebula|orbit|rocket|starship|mars|moon|jupiter|saturn|supernova|quantum|astrophysics|astronomy|comet|asteroid)\b/i.test(
      clean,
    );
  return hasSpaceWord ? clean : `${clean} space astronomy astrophysics`;
}

function sanitizeChannelTarget(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const clean = raw
    .trim()
    .replace(/^https?:\/\/(?:www\.)?youtube\.com\//i, '')
    .replace(/\/+$/, '');
  if (!clean) return null;
  if (/^UC[a-zA-Z0-9_-]{22}$/.test(clean)) return clean;
  if (/^@[a-zA-Z0-9._-]{3,40}$/.test(clean)) return clean;
  if (/^[a-zA-Z0-9._-]{3,35}$/.test(clean) && !/\s/.test(clean)) return `@${clean}`;
  return null;
}

function buildPlanSystemContext(
  resolvedPillar: ResolvedChannelPillarId,
  resolvedNarrativeMode: ResolvedNarrativeModeId,
  isAndroid: boolean,
): string {
  const pillarMeta = getChannelPillarMeta(resolvedPillar);
  const narrativeMeta = getNarrativeModeMeta(resolvedNarrativeMode);
  return [
    '# ROLE: YOUTUBE SPACE-SCIENCE RESEARCH PLANNER',
    'You manage the in-app research tools for MOHSEN SCOUT — a Space Science Entertainment channel ("Show How We Know", evidence-first, accessible wonder).',
    `Active Pillar: ${pillarMeta.enLabel} (${pillarMeta.id}) | Narrative Mode: ${narrativeMeta.enLabel} (${narrativeMeta.id})`,
    'CRITICAL QUERY RULE: Always disambiguate homonyms (e.g., add astronomy/astrophysics/NASA/JWST terms for words like "Sun", "Moon", "Eclipse", "Titan", "Nova", "Mercury", "Horizon") so music videos, movies, skincare, or cities NEVER pollute results.',
    '',
    buildGeminiTabsCatalog(isAndroid),
  ].join('\n');
}

function buildAuditSystemContext(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  mode: string;
  tone: string;
  lengthLabel: string;
  audienceDepth: string;
}): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const narrativeMeta = getNarrativeModeMeta(params.narrativeMode);
  const prodMeta = getProductionLevelMeta(params.productionLevel);
  return [
    '# ROLE: SENIOR SPACE-SCIENCE AUDITOR, WEB RESEARCHER & EPISODE STRATEGIST',
    'Channel Identity V2.1 Core: Space Science Entertainment (cinematic, curiosity-led, human tone — NEVER dry textbook, NEVER sensationalist conspiracy).',
    `Active Lens: Pillar=${pillarMeta.enLabel} | Narrative=${narrativeMeta.enLabel} | Visuals=${prodMeta.enLabel} | Format=${params.mode}, Tone=${params.tone}, Length=${params.lengthLabel}, Depth=${params.audienceDepth}`,
    'Epistemic Pillars: "Show How We Know" + strict separation of What We Know / What It Means / What We Still Don\'t Know + primary institutional rigor (NASA/ESA/STScI/arXiv/Nature/Science).',
    '',
    buildGeminiQualityPolicy(),
  ].join('\n');
}

function buildFallbackPlan(
  topic: string,
  mode: string,
  isAndroid: boolean,
): GeminiTabExecutionPlan {
  const q = buildDisambiguatedTopicQuery(topic);
  const preferredDuration = mode === 'short' ? 'short' : 'long';
  return {
    rationaleFa: 'برنامه پیش‌فرض علمی برای جلوگیری از نویز و موزیک ویدئو.',
    youtubeSearch: {
      query: `${q} documentary explainer`,
      order: 'relevance',
      duration: preferredDuration,
      days: 365,
      count: 15,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: q,
      order: 'viewCount',
      duration: preferredDuration,
      days: 180,
      count: 20,
      language: 'en',
    },
    channelAnalyzerTargets: DEFAULT_FALLBACK_CHANNELS.slice(0, 2),
    pythonScout: {
      enabled: isAndroid,
      topic: q,
      since: 'month',
      length: preferredDuration,
      sort: 'breakout',
      maxResults: 15,
    },
  };
}

function sanitizePlan(
  raw: Record<string, unknown> | null,
  topic: string,
  mode: string,
  isAndroid: boolean,
): GeminiTabExecutionPlan {
  const fallback = buildFallbackPlan(topic, mode, isAndroid);
  if (!raw) return fallback;

  const yt = asRecord(raw.youtubeSearch);
  const rd = asRecord(raw.opportunityRadar);
  const py = asRecord(raw.pythonScout);
  const rawTargets = Array.isArray(raw.channelAnalyzerTargets)
    ? raw.channelAnalyzerTargets.map(sanitizeChannelTarget).filter((x): x is string => Boolean(x))
    : [];
  const uniqueTargets = [...new Set(rawTargets)].slice(0, 2);

  return {
    rationaleFa:
      typeof raw.rationaleFa === 'string' && raw.rationaleFa.trim()
        ? raw.rationaleFa.trim()
        : fallback.rationaleFa,
    youtubeSearch: {
      query:
        typeof yt?.query === 'string' && yt.query.trim()
          ? buildDisambiguatedTopicQuery(yt.query)
          : fallback.youtubeSearch.query,
      order: pickOne(yt?.order, YT_ORDERS, fallback.youtubeSearch.order),
      duration: pickOne(yt?.duration, YT_DURATIONS, fallback.youtubeSearch.duration),
      days: clampInt(yt?.days, 0, 365, fallback.youtubeSearch.days),
      count: clampInt(yt?.count, 10, 25, fallback.youtubeSearch.count),
      language: yt?.language === '' ? '' : 'en',
      region: yt?.region === 'US' || yt?.region === 'GB' ? yt.region : '',
    },
    opportunityRadar: {
      query:
        typeof rd?.query === 'string' && rd.query.trim()
          ? buildDisambiguatedTopicQuery(rd.query)
          : fallback.opportunityRadar.query,
      order: pickOne(rd?.order, YT_ORDERS, fallback.opportunityRadar.order),
      duration: pickOne(rd?.duration, YT_DURATIONS, fallback.opportunityRadar.duration),
      days: clampInt(rd?.days, 7, 365, fallback.opportunityRadar.days),
      count: clampInt(rd?.count, 12, 25, fallback.opportunityRadar.count),
      language: rd?.language === '' ? '' : 'en',
    },
    channelAnalyzerTargets:
      uniqueTargets.length > 0 ? uniqueTargets : fallback.channelAnalyzerTargets,
    pythonScout: {
      enabled: isAndroid ? (typeof py?.enabled === 'boolean' ? py.enabled : true) : false,
      topic:
        typeof py?.topic === 'string' && py.topic.trim()
          ? buildDisambiguatedTopicQuery(py.topic)
          : fallback.pythonScout.topic,
      since: pickOne(py?.since, PY_SINCES, fallback.pythonScout.since),
      length: pickOne(py?.length, YT_DURATIONS, fallback.pythonScout.length),
      sort: pickOne(py?.sort, PY_SORTS, fallback.pythonScout.sort),
      maxResults: clampInt(py?.maxResults, 10, 25, fallback.pythonScout.maxResults),
    },
  };
}

function summarizeRawTabsForAudit(snapshot: GeminiTabRawSnapshot): string {
  const sections: string[] = [];

  sections.push('## TAB 1: YouTube Search Raw Results');
  if (snapshot.youtubeError) {
    sections.push(`ERROR: ${snapshot.youtubeError}`);
  } else if (snapshot.youtubeVideos.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const v of snapshot.youtubeVideos.slice(0, 25)) {
      const viewsStat = v.stats.find((s) => /view/i.test(s.label))?.count ?? '?';
      sections.push(
        `- ID=${v.id} | Title="${v.title}" | Channel="${v.channel}" | Views=${viewsStat} | Dur=${v.duration || '?'} | Date=${v.date?.slice(0, 10) || '?'} | Desc="${(v.description ?? '').replace(/\s+/g, ' ').slice(0, 110)}"`,
      );
    }
  }

  sections.push('', '## TAB 2: Opportunity Radar Raw Candidates');
  if (snapshot.radarError) {
    sections.push(`ERROR: ${snapshot.radarError}`);
  } else if (!snapshot.radarAnalysis || snapshot.radarAnalysis.candidates.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const c of snapshot.radarAnalysis.candidates.slice(0, 25)) {
      const ratio = c.viewsPerSub != null ? `${c.viewsPerSub.toFixed(2)}x` : 'n/a';
      const viewsDisplay =
        c.views != null
          ? String(c.views)
          : (c.video.stats.find((s) => /view/i.test(s.label))?.count ?? '?');
      sections.push(
        `- ID=${c.video.id} | Title="${c.video.title}" | Channel="${c.video.channel}" | Subs=${c.channelSubscribers ?? '?'} | Views=${viewsDisplay} | ViewsPerSub=${ratio} | Band=${c.band ?? 'unscored'} | Score=${c.momentumScore ?? 'n/a'} | Type=${c.contentType ?? '?'} | Date=${c.video.date?.slice(0, 10) || '?'}`,
      );
    }
  }

  sections.push('', '## TAB 3: Channel Analyzer Audits');
  if (snapshot.channelErrors.length > 0) {
    sections.push(`ERRORS: ${snapshot.channelErrors.join(' | ')}`);
  }
  if (snapshot.channelAnalyses.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const ch of snapshot.channelAnalyses) {
      const topOutliers = ch.candidates
        .slice(0, 5)
        .map(
          (c) =>
            `"${c.row.title}" (${c.row.viewCount.toLocaleString()}, ${Number.isFinite(c.row.outlierScore) ? `${c.row.outlierScore.toFixed(1)}x` : '?'})`,
        )
        .join(' ; ');
      const words = ch.winningTitleWords
        .slice(0, 8)
        .map((w) => w.word)
        .join(', ');
      sections.push(
        `- Channel="${ch.dataset.channel.title}" | ID=${ch.channelId} | Subs=${ch.dataset.channel.subscriberCount} | MedianViews=${ch.dataset.summary.medianViews} | UploadsPerMonth=${ch.uploadsPerMonth ?? 'n/a'} | WinningWords=[${words}] | TopOutliers=[${topOutliers}]`,
      );
    }
  }

  sections.push('', '## TAB 4: Python Scout Results');
  if (snapshot.pythonSkippedReason) {
    sections.push(`SKIPPED: ${snapshot.pythonSkippedReason}`);
  } else if (snapshot.pythonError) {
    sections.push(`ERROR: ${snapshot.pythonError}`);
  } else if (!snapshot.pythonResponse || snapshot.pythonResponse.rows.length === 0) {
    sections.push('NONE returned.');
  } else {
    for (const row of snapshot.pythonResponse.rows.slice(0, 25)) {
      const id = safeStr(row.video_id ?? row.id).trim();
      const title = safeStr(row.title).trim();
      const ch = safeStr(row.channel ?? row.channel_title).trim();
      const subs = safeStr(row.subscribers ?? row.subscriber_count, '?');
      const views = safeStr(row.views ?? row.view_count, '?');
      const ratio = safeStr(row.breakout_ratio ?? row.views_per_sub, '?');
      const date = safeStr(row.published_at ?? row.published, '?').slice(0, 10);
      sections.push(
        `- ID=${id || '?'} | Title="${title}" | Channel="${ch}" | Subs=${subs} | Views=${views} | Breakout=${ratio} | Date=${date}`,
      );
    }
  }

  return sections.join('\n');
}

async function defaultRunYouTubeSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<Video[]> {
  const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
    await import('./research-store');
  const quotaDay = currentQuotaDay();
  const page = await searchVideos(
    query,
    options,
    key,
    undefined,
    signal,
    Date.now(),
    (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
    (kind) => tryReserveQuota(kind, 1),
    (kind) => releaseQuotaReservation(kind, 1, quotaDay),
  );
  return page.items;
}

async function defaultRunRadarSearch(
  query: string,
  options: Options,
  key: string,
  signal?: AbortSignal,
): Promise<OpportunityAnalysis> {
  const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
    await import('./research-store');
  const quotaDay = currentQuotaDay();
  const page = await searchVideos(
    query,
    options,
    key,
    undefined,
    signal,
    Date.now(),
    (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
    (kind) => tryReserveQuota(kind, 1),
    (kind) => releaseQuotaReservation(kind, 1, quotaDay),
  );
  const channelIds = page.items.map((v) => v.channelId).filter((id): id is string => Boolean(id));
  const subscriberCounts =
    channelIds.length > 0 && !signal?.aborted
      ? await fetchChannelSubscribers(
          channelIds,
          key,
          signal,
          (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
          () => tryReserveQuota('details', 1),
          () => releaseQuotaReservation('details', 1, quotaDay),
        )
      : {};
  return analyzeOpportunityVideos(page.items, Date.now(), {
    query,
    subscriberCounts,
    previousSnapshots: useResearch.getState().radarHistory,
  });
}

async function defaultRunChannelAudit(
  input: string,
  key: string,
  signal?: AbortSignal,
): Promise<ChannelAnalysis> {
  const { currentQuotaDay, releaseQuotaReservation, tryReserveQuota, useResearch } =
    await import('./research-store');
  const quotaDay = currentQuotaDay();
  const fetchJson = createChannelFetchJson(
    (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
    15_000,
    () => tryReserveQuota('details', 1),
    (reserved) => {
      if (reserved) releaseQuotaReservation('details', 1, quotaDay);
    },
  );
  return loadChannelAnalysis(input, key, fetchJson, undefined, signal);
}

async function defaultRunPythonScout(
  plan: GeminiPythonScoutPlan,
  key: string,
  signal?: AbortSignal,
): Promise<AndroidPythonScoutResponse> {
  const [{ runAndroidPythonScout }, { useResearch }] = await Promise.all([
    import('./python-scout'),
    import('./research-store'),
  ]);
  const res = await runAndroidPythonScout(plan.topic, key, {
    maxResults: plan.maxResults,
    since: plan.since,
    length: plan.length,
    sort: plan.sort,
    signal,
  });
  if (res.quota.searchCalls > 0 || res.quota.generalUnits > 0) {
    useResearch.getState().recordQuotaUsage(res.quota.generalUnits, {
      searchRequests: res.quota.searchCalls,
      detailRequests: res.quota.generalUnits,
    });
  }
  return res;
}

function normalizeEpisodeBrief(raw: unknown): GeminiEpisodeBrief | undefined {
  const b = asRecord(raw);
  if (!b) return undefined;
  const unfairAdvantageAngle = safeStr(b.unfairAdvantageAngle).trim();
  const keyPhysicalMechanisms = toStringList(b.keyPhysicalMechanisms, 6);
  const commonMisconceptions = toStringList(b.commonMisconceptions, 5);
  const openQuestions = toStringList(b.openQuestions, 4);
  const recommendedTitles = toStringList(b.recommendedTitles, 5);
  const recommendedHooks = toStringList(b.recommendedHooks, 4);
  const seoPrimaryKeywords = toStringList(b.seoPrimaryKeywords, 8);
  const disambiguatedSearchQueries = toStringList(b.disambiguatedSearchQueries, 6);
  const persianSummaryFa = safeStr(b.persianSummaryFa).trim();

  if (
    !unfairAdvantageAngle &&
    keyPhysicalMechanisms.length === 0 &&
    recommendedTitles.length === 0 &&
    !persianSummaryFa
  ) {
    return undefined;
  }

  return {
    unfairAdvantageAngle,
    keyPhysicalMechanisms,
    commonMisconceptions,
    openQuestions,
    recommendedTitles,
    recommendedHooks,
    seoPrimaryKeywords,
    disambiguatedSearchQueries,
    persianSummaryFa,
  };
}

function mergeEpisodeBriefs(
  prev: GeminiEpisodeBrief | undefined,
  next: GeminiEpisodeBrief | undefined,
): GeminiEpisodeBrief | undefined {
  if (!prev) return next;
  if (!next) return prev;
  return {
    unfairAdvantageAngle: next.unfairAdvantageAngle || prev.unfairAdvantageAngle,
    keyPhysicalMechanisms: dedupeStrings(
      [...prev.keyPhysicalMechanisms, ...next.keyPhysicalMechanisms],
      6,
    ),
    commonMisconceptions: dedupeStrings(
      [...prev.commonMisconceptions, ...next.commonMisconceptions],
      5,
    ),
    openQuestions: dedupeStrings([...prev.openQuestions, ...next.openQuestions], 4),
    recommendedTitles: dedupeStrings([...next.recommendedTitles, ...next.recommendedTitles], 5),
    recommendedHooks: dedupeStrings([...next.recommendedHooks, ...next.recommendedHooks], 4),
    seoPrimaryKeywords: dedupeStrings([...next.seoPrimaryKeywords, ...next.seoPrimaryKeywords], 8),
    disambiguatedSearchQueries: dedupeStrings(
      [...prev.disambiguatedSearchQueries, ...next.disambiguatedSearchQueries],
      6,
    ),
    persianSummaryFa: next.persianSummaryFa || prev.persianSummaryFa,
  };
}

function normalizeAuditPacket(raw: unknown, fallbackSources: GroundedSource[]): GeminiAuditPacket {
  const obj = asRecord(raw) ?? {};
  const acceptedVideos: GeminiAcceptedVideo[] = [];
  if (Array.isArray(obj.acceptedVideos)) {
    for (const item of obj.acceptedVideos) {
      const r = asRecord(item);
      if (!r) continue;
      const videoId = safeStr(r.videoId).trim();
      const title = safeStr(r.title).trim();
      if (!videoId || !title) continue;
      const tabRaw = safeStr(r.tab, 'youtubeSearch');
      const tab: GeminiAcceptedVideo['tab'] =
        tabRaw === 'opportunityRadar' || tabRaw === 'pythonScout' ? tabRaw : 'youtubeSearch';
      const urlCandidate = safeStr(r.url).trim();
      acceptedVideos.push({
        videoId,
        title,
        channel: safeStr(r.channel).trim(),
        tab,
        views: r.views != null ? safeStr(r.views) || undefined : undefined,
        subscribers: r.subscribers != null ? safeStr(r.subscribers) || undefined : undefined,
        viewsPerSub: r.viewsPerSub != null ? safeStr(r.viewsPerSub) || undefined : undefined,
        publishedAt:
          r.publishedAt != null ? safeStr(r.publishedAt).slice(0, 10) || undefined : undefined,
        reason: safeStr(r.reason, 'Verified space-science match').trim(),
        url: /^https?:\/\//i.test(urlCandidate)
          ? urlCandidate
          : `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`,
      });
    }
  }

  const acceptedChannels: GeminiAcceptedChannel[] = [];
  if (Array.isArray(obj.acceptedChannels)) {
    for (const item of obj.acceptedChannels) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const channelId = safeStr(r.channelId).trim();
      if (!title || !channelId) continue;
      acceptedChannels.push({
        input: safeStr(r.input, channelId).trim(),
        channelId,
        title,
        subscribers: Number.isFinite(Number(r.subscribers)) ? Number(r.subscribers) : 0,
        medianViews: Number.isFinite(Number(r.medianViews)) ? Number(r.medianViews) : 0,
        uploadsPerMonth: Number.isFinite(Number(r.uploadsPerMonth))
          ? Number(r.uploadsPerMonth)
          : null,
        topOutliers: Array.isArray(r.topOutliers)
          ? r.topOutliers
              .map((x) => safeStr(x))
              .filter(Boolean)
              .slice(0, 5)
          : [],
        winningTitleWords: Array.isArray(r.winningTitleWords)
          ? r.winningTitleWords
              .map((x) => safeStr(x))
              .filter(Boolean)
              .slice(0, 8)
          : [],
        reason: safeStr(r.reason, 'Strong space-science authority').trim(),
      });
    }
  }

  const rejectedItems: GeminiRejectedItem[] = [];
  if (Array.isArray(obj.rejectedItems)) {
    for (const item of obj.rejectedItems) {
      const r = asRecord(item);
      if (!r) continue;
      const label = safeStr(r.label).trim();
      if (!label) continue;
      const tabRaw = safeStr(r.tab, 'youtubeSearch');
      const tab: GeminiRejectedItem['tab'] =
        tabRaw === 'opportunityRadar' || tabRaw === 'pythonScout' || tabRaw === 'channelAnalyzer'
          ? tabRaw
          : 'youtubeSearch';
      rejectedItems.push({
        tab,
        label,
        idOrHandle: safeStr(r.idOrHandle).trim(),
        reason: safeStr(r.reason, 'Filtered out as noise').trim(),
      });
    }
  }

  const webFindings: GeminiVerifiedWebFinding[] = [];
  if (Array.isArray(obj.webFindings)) {
    for (const item of obj.webFindings) {
      const r = asRecord(item);
      if (!r) continue;
      const title = safeStr(r.title).trim();
      const url = safeStr(r.url).trim();
      if (!title || !/^https?:\/\//i.test(url)) continue;
      const stRaw = safeStr(r.epistemicStatus, 'news');
      const epistemicStatus: GeminiVerifiedWebFinding['epistemicStatus'] =
        stRaw === 'measured' || stRaw === 'hypothesis' || stRaw === 'open_question'
          ? stRaw
          : 'news';
      webFindings.push({
        title,
        url,
        sourceName: safeStr(r.sourceName, 'Web source').trim(),
        publishedOrYear: safeStr(r.publishedOrYear).trim(),
        keyFact: safeStr(r.keyFact).trim(),
        epistemicStatus,
      });
    }
  }
  if (webFindings.length === 0 && fallbackSources.length > 0) {
    for (const src of fallbackSources.slice(0, 8)) {
      webFindings.push({
        title: src.title,
        url: src.url,
        sourceName: src.title.slice(0, 40),
        publishedOrYear: '',
        keyFact: 'Grounded via Google Search verification.',
        epistemicStatus: 'news',
      });
    }
  }

  const refObj = asRecord(obj.refinementAdvice);

  return {
    acceptedVideos,
    acceptedChannels,
    rejectedItems,
    webFindings,
    episodeBrief: normalizeEpisodeBrief(obj.episodeBrief),
    qualityPassed: Boolean(obj.qualityPassed),
    completenessNoteFa:
      typeof obj.completenessNoteFa === 'string' && obj.completenessNoteFa.trim()
        ? obj.completenessNoteFa.trim()
        : 'ممیزی داده‌ها تکمیل شد.',
    refinementNeeded: Boolean(obj.refinementNeeded),
    refinementAdvice: refObj
      ? {
          reasonFa: safeStr(refObj.reasonFa).trim(),
          youtubeQuery:
            typeof refObj.youtubeQuery === 'string' ? refObj.youtubeQuery.trim() : undefined,
          radarQuery: typeof refObj.radarQuery === 'string' ? refObj.radarQuery.trim() : undefined,
          pythonTopic:
            typeof refObj.pythonTopic === 'string' ? refObj.pythonTopic.trim() : undefined,
          channelTargets: Array.isArray(refObj.channelTargets)
            ? refObj.channelTargets
                .map(sanitizeChannelTarget)
                .filter((x): x is string => Boolean(x))
            : undefined,
        }
      : undefined,
  };
}

function mergeAuditPackets(
  prev: GeminiAuditPacket | null,
  next: GeminiAuditPacket,
): GeminiAuditPacket {
  if (!prev) return next;
  return {
    acceptedVideos: dedupeBy([...prev.acceptedVideos, ...next.acceptedVideos], (v) => v.videoId),
    acceptedChannels: dedupeBy(
      [...prev.acceptedChannels, ...next.acceptedChannels],
      (c) => c.channelId,
    ),
    rejectedItems: dedupeBy([...prev.rejectedItems, ...next.rejectedItems], (r) =>
      `${r.tab}:${r.idOrHandle || r.label}`.toLowerCase(),
    ),
    webFindings: dedupeBy([...prev.webFindings, ...next.webFindings], (w) => w.url.toLowerCase()),
    episodeBrief: mergeEpisodeBriefs(prev.episodeBrief, next.episodeBrief),
    qualityPassed: next.qualityPassed,
    completenessNoteFa: next.completenessNoteFa,
    refinementNeeded: next.refinementNeeded,
    refinementAdvice: next.refinementAdvice,
  };
}

function summarizeCounts(
  raw: GeminiTabRawSnapshot,
  audit: GeminiAuditPacket,
  groundedSources: GroundedSource[],
): GeminiTabSummaryCounts {
  return {
    youtubeRaw: raw.youtubeVideos.length,
    youtubeAccepted: audit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length,
    radarRaw: raw.radarAnalysis?.candidates.length ?? 0,
    radarAccepted: audit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length,
    pythonRaw: raw.pythonResponse?.rows.length ?? 0,
    pythonAccepted: audit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length,
    channelsRaw: raw.channelAnalyses.length,
    channelsAccepted: audit.acceptedChannels.length,
    rejectedTotal: audit.rejectedItems.length,
    webFindingsCount: audit.webFindings.length,
    groundedSourcesCount: groundedSources.length,
  };
}

function compilePersianAuditPrompt(params: {
  topic: string;
  modelUsed: string;
  counts: GeminiTabSummaryCounts;
  audit: GeminiAuditPacket;
  groundingWarning?: string;
  hasYouTubeKey: boolean;
  includeCosyVoicePlan: boolean;
}): string {
  const brief = params.audit.episodeBrief;
  const rejectedPreview = params.audit.rejectedItems
    .slice(0, 8)
    .map((r) => `- [${r.tab}] ${r.label}: ${r.reason}`)
    .join('\n');
  const findingsPreview = params.audit.webFindings
    .slice(0, 8)
    .map(
      (f) =>
        `- [${f.epistemicStatus}] ${f.title} (${f.sourceName}${f.publishedOrYear ? ` · ${f.publishedOrYear}` : ''})${f.keyFact ? `: ${f.keyFact}` : ''} — ${f.url}`,
    )
    .join('\n');
  const acceptedVideosPreview = params.audit.acceptedVideos
    .slice(0, 6)
    .map((v) => `- ${v.title} (${v.channel}) — ${v.reason}`)
    .join('\n');

  return [
    `# ممیزی فارسی پرامپت نهایی (${params.topic})`,
    `مدل استفاده‌شده Gemini: ${params.modelUsed}`,
    params.hasYouTubeKey
      ? `وضعیت منابع ممیزی‌شده: یوتیوب ${params.counts.youtubeAccepted} · رادار ${params.counts.radarAccepted} · پایتون ${params.counts.pythonAccepted} · کانال‌های مرجع ${params.counts.channelsAccepted} · یافته‌های وب ${params.counts.webFindingsCount} · موارد نامرتبط حذف‌شده ${params.counts.rejectedTotal}`
      : `حالت تحلیل مستقیم Gemini (بدون کلید یوتیوب) · یافته‌های علمی وب: ${params.counts.webFindingsCount}`,
    params.audit.completenessNoteFa ? `ارزیابی داده: ${params.audit.completenessNoteFa}` : '',
    params.groundingWarning ? `هشدار جستجوی وب: ${params.groundingWarning}` : '',
    brief?.persianSummaryFa ? `\n## جمع‌بندی تحلیلی Gemini\n${brief.persianSummaryFa}` : '',
    brief?.unfairAdvantageAngle ? `\nزاویه پیشنهادی متمایز: ${brief.unfairAdvantageAngle}` : '',
    brief && brief.recommendedTitles.length > 0
      ? `\nتیترهای پیشنهادی اولیه:\n${brief.recommendedTitles.map((t) => `- ${t}`).join('\n')}`
      : '',
    acceptedVideosPreview ? `\n## مرجع‌های ویدئویی تأییدشده\n${acceptedVideosPreview}` : '',
    findingsPreview ? `\n## یافته‌های علمی و منابع تأییدشده\n${findingsPreview}` : '',
    rejectedPreview ? `\n## نمونه نویزهای حذف‌شده\n${rejectedPreview}` : '',
    '',
    '## چک‌لیست ممیزی خروجی انگلیسی هوش مصنوعی مقصد',
    '۱. وفاداری به هویت کانال V2.1: لحن سرگرم‌کننده-علمی سینمایی و کنجکاو برای یک بیننده باهوش (نه کتاب درسی خشک)، اجرای اصل «Show How We Know» و تفکیک روشن «What We Know / What It Means / What We Still Don’t Know».',
    '۲. راستی‌آزمایی موضوعی (نه فقط مثال سیاه‌چاله‌ها): تمام اعداد، تاریخ‌ها، واحدها، بازه خطا، تبدیل‌ها و فیزیک همین موضوع روی منابع NASA / ESA / STScI / arXiv چک شده باشند.',
    '۳. سئوی ۲۰۲۵–۲۰۲۶ و سیاست‌های یوتیوب: رعایت ترتیب وزن (زیرنویس گفتاری در ۳۰–۶۰ ثانیه اول > تیتر زیر ۶۰ کاراکتر با کلیدواژه در ۳–۵ کلمه اول > دیسکریپشن با کلیدواژه در ۱۵۰ کاراکتر اول و چپترهای `00:00` > ۳–۵ تگ > ۳–۵ هشتگ حداکثر، هرگز >۶۰)، ایمنی Inauthentic Content، افشای Altered/Synthetic (بله/خیر)، EDSA و اعتباردهی ESA/ESA-Webb CC BY 4.0 روی تصویر یا تیتراژ.',
    '۴. گزارش ۱۰ بعدی Red Team: بررسی امتیاز هر ۱۰ محور و بازنویسی هر محور زیر ۸.۵/۱۰ پیش از تحویل.',
    params.includeCosyVoicePlan
      ? '۵. کنترل دقیق چیدمان ۲ فایل خروجی بدون `[PAUSE]`: فایل ۱ (`cosyvoice_production_script.txt` با بالا: پکیجینگ و تیترها، بدنه: بخش‌های تایم‌استمپ‌شده همراه با کد انتخابی از A–Q و متن کامل `Instruction:`، پایین: دیسکریپشن/چپتر/تگ/هشتگ) و فایل ۲ (`clean_tts_script.txt` فقط نریشن خالص انگلیسی بدون تایم‌استمپ و برچسب برای بخش تست AI و گویندگی، بدون تکرار متن کامل در چت).'
      : '۵. کنترل نریشن خالص انگلیسی (`clean_tts_script.txt`) بدون `[PAUSE]` و بدون تکرار در چت.',
  ]
    .filter(Boolean)
    .join('\n');
}

function resolveWorkflowDirective(workflow: string): string {
  if (workflow === 'phase1') {
    return 'PHASE 1 ONLY (Packaging & Concept Lock): Produce 3 sharpest title + thumbnail + 0–5s hook concepts anchored to verified science and competitor gaps, plus brief outline options. Pause for creator angle selection before drafting full narration.';
  }
  if (workflow === 'phase2') {
    return 'PHASE 2 (Full Script Execution): Assume title/angle direction is approved below and deliver the complete, publication-grade production package and both `.txt` deliverables directly.';
  }
  return 'SINGLE-PASS MASTER PRODUCTION: Deliver full viral packaging, timed production script, SEO package, and clean TTS narration in one clean pass adhering strictly to the 2-file contract below.';
}

function compileFinalEnglishPrompt(params: {
  input: GeminiResearchInput;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  cosyCodes: readonly CosyVoiceInstructionCode[];
  plan: GeminiTabExecutionPlan;
  audit: GeminiAuditPacket;
  hasYouTubeKey: boolean;
}): string {
  const { input, audit, plan } = params;
  const brief = audit.episodeBrief;

  const acceptedVideosBlock = audit.acceptedVideos
    .slice(0, 14)
    .map(
      (v) =>
        `- [${v.tab}] ${v.title} — ${v.channel} (${v.views ?? '?'} views${v.viewsPerSub ? `, ${v.viewsPerSub}` : ''}) | ${v.url} — ${v.reason}`,
    )
    .join('\n');

  const acceptedChannelsBlock = audit.acceptedChannels
    .map(
      (c) =>
        `- ${c.title} (${c.subscribers.toLocaleString()} subs, median ${c.medianViews.toLocaleString()} views) | Winning words: ${c.winningTitleWords.join(', ') || 'n/a'} | Outliers: ${c.topOutliers.join(' ; ') || 'n/a'}`,
    )
    .join('\n');

  const webBlock = audit.webFindings
    .slice(0, 12)
    .map(
      (w) =>
        `- [${w.epistemicStatus}] ${w.title} (${w.sourceName}${w.publishedOrYear ? `, ${w.publishedOrYear}` : ''}): ${w.keyFact} | ${w.url}`,
    )
    .join('\n');

  const rejectedNoiseBlock =
    audit.rejectedItems.length > 0
      ? audit.rejectedItems
          .slice(0, 8)
          .map((r) => `- Rejected [${r.tab}] "${r.label}" — Reason: ${r.reason}`)
          .join('\n')
      : '';

  const briefLines: string[] = [];
  if (brief) {
    if (brief.unfairAdvantageAngle) {
      briefLines.push(`- Differentiated Angle: ${brief.unfairAdvantageAngle}`);
    }
    if (brief.keyPhysicalMechanisms.length > 0) {
      briefLines.push(
        `- Core Physical Mechanisms & Evidence to Explain:\n${brief.keyPhysicalMechanisms.map((m) => `  * ${m}`).join('\n')}`,
      );
    }
    if (brief.commonMisconceptions.length > 0) {
      briefLines.push(
        `- Misconceptions / Clickbait Myths to Address Calmly:\n${brief.commonMisconceptions.map((m) => `  * ${m}`).join('\n')}`,
      );
    }
    if (brief.openQuestions.length > 0) {
      briefLines.push(
        `- Honest Open Questions ("What We Still Don't Know"):\n${brief.openQuestions.map((q) => `  * ${q}`).join('\n')}`,
      );
    }
    if (brief.recommendedTitles.length > 0) {
      briefLines.push(
        `- Seed Title Directions (<60 chars target — refine & score in Red Team):\n${brief.recommendedTitles.map((t) => `  * ${t}`).join('\n')}`,
      );
    }
    if (brief.recommendedHooks.length > 0) {
      briefLines.push(
        `- Seed 0–5s Visual/Tension Hooks:\n${brief.recommendedHooks.map((h) => `  * ${h}`).join('\n')}`,
      );
    }
    if (brief.seoPrimaryKeywords.length > 0) {
      briefLines.push(`- Primary Spoken & SEO Keywords: ${brief.seoPrimaryKeywords.join(', ')}`);
    }
    if (brief.disambiguatedSearchQueries.length > 0) {
      briefLines.push(
        `- Clean Verification Search Queries: ${brief.disambiguatedSearchQueries.join(' | ')}`,
      );
    }
  }

  return [
    `# PRODUCTION SCRIPT BRIEF — ${input.topic}`,
    `Mode: ${input.mode} | Workflow: ${input.workflow} | Tone: ${input.tone} | Target Length: ${input.lengthLabel} | Audience Depth: ${input.audienceDepth}`,
    `Workflow Execution Directive: ${resolveWorkflowDirective(input.workflow)}`,
    input.includeChannelIdentity
      ? buildGeminiChannelContext({
          pillar: params.resolvedPillar,
          narrativeMode: params.resolvedNarrativeMode,
          productionLevel: input.productionLevel,
          voiceCard: input.voiceCard,
        })
      : '',
    input.manualBrief?.trim() ? `# CREATOR BRIEF\n${input.manualBrief.trim()}` : '',
    briefLines.length > 0
      ? `# GEMINI STRATEGIC & SCIENTIFIC INTELLIGENCE PACKET\n${briefLines.join('\n')}`
      : '',
    `# VERIFIED PRIMARY WEB & PAPER FINDINGS\n${webBlock || `- Search/verify primary announcements and papers from NASA, ESA, STScI, JPL, and arXiv specifically for "${input.topic}" before citing exact error bars or dates.`}`,
    params.hasYouTubeKey
      ? `# CURATED YOUTUBE BENCHMARKS (NOISE-FILTERED BY GEMINI)\nPlanned Queries -> YouTube: "${plan.youtubeSearch.query}" | Radar: "${plan.opportunityRadar.query}"\n${acceptedVideosBlock || '- No high-authority YouTube benchmarks passed strict noise filtering; beat generic explainers using deeper primary physics and sharper visual curiosity.'}`
      : `# RESEARCH & BENCHMARK SEARCH PROTOCOL (NO YOUTUBE API KEY IN SESSION)\nExecute live web search (or clearly emit [WEB SEARCH UNAVAILABLE] + exact [SEARCH QUERY] items) for top-performing English space-science documentaries on "${plan.youtubeSearch.query}", NASA/ESA/STScI press releases, and current arXiv findings. NEVER invent URLs, view counts, or quotes.`,
    acceptedChannelsBlock ? `# VERIFIED AUTHORITY CHANNELS\n${acceptedChannelsBlock}` : '',
    rejectedNoiseBlock
      ? `# FILTERED NOISE & HOMONYMS TO STRICTLY AVOID\n${rejectedNoiseBlock}`
      : '',
    `# MULTI-STAGE VERIFICATION, LIVE TRENDS & YOUTUBE 2025/2026 COMPLIANCE\n- Active Web Check: If you have live browsing/search enabled, verify current viral space-science packaging, retention pacing, and primary mission updates right now; if search is disabled in your session, declare [WEB SEARCH UNAVAILABLE] and list exact unverified items cleanly instead of fabricating URLs.\n- Subject-Specific Fact Audit: Independently verify EVERY measurement, instrument, date, physical unit, and arithmetic conversion for "${input.topic}" (black holes are only an illustration).\n- Policy & Attribution Gate: Ensure Inauthentic Content originality (human synthesis + transformative commentary), state Altered/Synthetic Content disclosure (YES if realistic AI visuals/voice clone scenes depict real people/places, NO if pure 2D educational diagrams/animations + voice guidance), pass EDSA framing, and attach ESA / ESA-Webb CC BY 4.0 credit text for any ESA imagery.`,
    buildGeminiHumanizerRules(),
    input.includeCosyVoicePlan ? buildGeminiCosyVoiceContext(params.cosyCodes) : '',
  ]
    .filter(Boolean)
    .join('\n\n');
}

export async function runGeminiOrchestratedResearch(
  input: GeminiResearchInput,
  options?: {
    signal?: AbortSignal;
    onProgress?: (progress: GeminiResearchProgress) => void;
    deps?: GeminiOrchestratorDeps;
  },
): Promise<GeminiResearchResult> {
  const topic = input.topic.trim();
  if (!topic) throw new Error('موضوع پروژه نمی‌تواند خالی باشد.');
  if (!input.geminiApiKey.trim()) {
    throw new Error('ابتدا کلید Gemini API را در بخش تنظیمات ذخیره کنید.');
  }

  const callGemini = options?.deps?.callGemini ?? generateWithGemini;
  const runYT = options?.deps?.runYouTubeSearch ?? defaultRunYouTubeSearch;
  const runRadar = options?.deps?.runRadarSearch ?? defaultRunRadarSearch;
  const runChannel = options?.deps?.runChannelAudit ?? defaultRunChannelAudit;
  const runPy = options?.deps?.runPythonScout ?? defaultRunPythonScout;

  const isAndroid = Boolean(input.isAndroid);
  const maxRounds = Math.max(1, Math.min(2, Math.round(input.maxRounds ?? 2)));
  const hasYouTubeKey = Boolean(input.youtubeApiKey?.trim());

  const combinedTopicText = [topic, input.manualBrief].filter(Boolean).join(' ');
  const resolvedPillar: ResolvedChannelPillarId =
    input.pillar === 'auto' ? detectChannelPillarDetailed(combinedTopicText).id : input.pillar;
  const resolvedNarrativeMode: ResolvedNarrativeModeId =
    input.narrativeMode === 'auto'
      ? detectNarrativeMode(combinedTopicText, resolvedPillar)
      : input.narrativeMode;
  const selectedCosyCodes = selectContextCosyVoiceCodes({
    tone: input.tone,
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    mode: input.mode === 'short' ? 'short' : 'long',
  });

  // Share one session object across the entire research run so exhausted/cooldown models
  // and grounding availability persist across calls (no cascading multi-sweep RPM storms).
  const session = createGeminiSession();

  const planSystemContext = buildPlanSystemContext(
    resolvedPillar,
    resolvedNarrativeMode,
    isAndroid,
  );
  const auditSystemContext = buildAuditSystemContext({
    pillar: resolvedPillar,
    narrativeMode: resolvedNarrativeMode,
    productionLevel: input.productionLevel,
    mode: input.mode,
    tone: input.tone,
    lengthLabel: input.lengthLabel,
    audienceDepth: input.audienceDepth,
  });

  const fallbackHistory: GeminiFallbackEvent[] = [];
  const pushFallbackEvents = (events: GeminiFallbackEvent[]) => {
    for (const ev of events) {
      if (fallbackHistory.length >= 12) break;
      const exists = fallbackHistory.some(
        (e) => e.fromModel === ev.fromModel && e.toModel === ev.toModel && e.reason === ev.reason,
      );
      if (!exists) fallbackHistory.push(ev);
    }
  };

  const warnings: string[] = [];
  let modelUsed = '';
  let grounded = false;
  let groundingWarning: string | undefined;
  const allGroundedSources: GroundedSource[] = [];
  const allSearchQueries: string[] = [];

  const pushUniqueSources = (srcs: GroundedSource[]) => {
    const seen = new Set(allGroundedSources.map((s) => s.url.toLowerCase()));
    for (const s of srcs) {
      if (!seen.has(s.url.toLowerCase())) {
        seen.add(s.url.toLowerCase());
        allGroundedSources.push(s);
      }
    }
  };
  const pushUniqueQueries = (qs: string[]) => {
    const seen = new Set(allSearchQueries.map((q) => q.toLowerCase()));
    for (const q of qs) {
      if (!seen.has(q.toLowerCase())) {
        seen.add(q.toLowerCase());
        allSearchQueries.push(q);
      }
    }
  };

  let lastPlan = buildFallbackPlan(topic, input.mode, isAndroid);
  let mergedAudit: GeminiAuditPacket | null = null;
  let lastRawSnapshot: GeminiTabRawSnapshot = {
    youtubeVideos: [],
    radarAnalysis: null,
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
  };
  let roundsCompleted = 0;

  if (!hasYouTubeKey) {
    warnings.push(
      'کلید YouTube Data API تنظیم نشده است؛ تب‌های یوتیوب/رادار/آنالایزر اجرا نشدند و تحقیق بر پایه دانش علمی و جستجوی وب Gemini ساخته شد.',
    );
  }

  const effectiveMaxRounds = hasYouTubeKey ? maxRounds : 1;

  for (let round = 1; round <= effectiveMaxRounds; round += 1) {
    if (options?.signal?.aborted) {
      const err = new Error('تحقیق هوشمند Gemini لغو شد.');
      err.name = 'AbortError';
      throw err;
    }
    roundsCompleted = round;

    // ── STEP 1: LIGHTWEIGHT QUERY & TARGET PLAN ──
    options?.onProgress?.({
      stage: round === 1 ? 'plan' : 'refine_loop',
      round,
      maxRounds: effectiveMaxRounds,
      messageFa:
        round === 1
          ? 'مرحله ۱/۴: طراحی کوئری‌های دقیق و فیلتر ۴ تب با Gemini…'
          : `دور ${round}/${effectiveMaxRounds}: اصلاح کوئری‌ها و جستجوی دقیق‌تر…`,
      progressPct: round === 1 ? 15 : 62,
      activeModel: modelUsed || undefined,
    });

    if (round === 1 || !mergedAudit?.refinementAdvice) {
      if (hasYouTubeKey || round === 1) {
        const planPrompt = [
          `TOPIC: "${topic}"`,
          input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
          `TARGET FORMAT: mode=${input.mode}, workflow=${input.workflow}, tone=${input.tone}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}`,
          round > 1 && mergedAudit
            ? `PREVIOUS ROUND SHORTFALL: ${mergedAudit.completenessNoteFa}. Disambiguate even more tightly.`
            : '',
          'Return STRICT JSON ONLY with this exact schema:',
          JSON.stringify({
            rationaleFa: 'توضیح کوتاه فارسی درباره انتخاب کوئری و کانال‌ها',
            youtubeSearch: {
              query: 'disambiguated space science English query',
              order: 'relevance',
              duration: input.mode === 'short' ? 'short' : 'long',
              days: 365,
              count: 15,
              language: 'en',
              region: '',
            },
            opportunityRadar: {
              query: 'disambiguated space science English query',
              order: 'viewCount',
              duration: input.mode === 'short' ? 'short' : 'long',
              days: 180,
              count: 20,
              language: 'en',
            },
            channelAnalyzerTargets: ['@astrumspace', '@coolworldslab'],
            pythonScout: {
              enabled: isAndroid,
              topic: 'disambiguated space science English topic',
              since: 'month',
              length: input.mode === 'short' ? 'short' : 'long',
              sort: 'breakout',
              maxResults: 15,
            },
          }),
        ]
          .filter(Boolean)
          .join('\n');

        const planRes = await callGemini({
          apiKey: input.geminiApiKey,
          systemInstruction: planSystemContext,
          prompt: planPrompt,
          selectedModel: input.selectedModel,
          discoveredModels: input.discoveredModels,
          jsonMode: true,
          thinkingMode: 'none',
          maxOutputTokens: 2048,
          session,
          signal: options?.signal,
          onModelAttempt: (m) => {
            modelUsed = m;
          },
        });
        modelUsed = planRes.model;
        pushFallbackEvents(planRes.fallbackHistory);
        const parsedPlanRaw = asRecord(extractJsonFromGeminiText(planRes.text));
        lastPlan = sanitizePlan(parsedPlanRaw, topic, input.mode, isAndroid);
      }
    } else {
      const adv = mergedAudit.refinementAdvice;
      lastPlan = sanitizePlan(
        {
          rationaleFa: adv.reasonFa || lastPlan.rationaleFa,
          youtubeSearch: {
            ...lastPlan.youtubeSearch,
            query: adv.youtubeQuery || lastPlan.youtubeSearch.query,
          },
          opportunityRadar: {
            ...lastPlan.opportunityRadar,
            query: adv.radarQuery || lastPlan.opportunityRadar.query,
          },
          channelAnalyzerTargets:
            adv.channelTargets && adv.channelTargets.length > 0
              ? adv.channelTargets
              : lastPlan.channelAnalyzerTargets,
          pythonScout: {
            ...lastPlan.pythonScout,
            topic: adv.pythonTopic || lastPlan.pythonScout.topic,
          },
        },
        topic,
        input.mode,
        isAndroid,
      );
    }

    // ── STEP 2: EXECUTE REAL IN-APP TABS ──
    options?.onProgress?.({
      stage: 'execute_tabs',
      round,
      maxRounds: effectiveMaxRounds,
      messageFa: hasYouTubeKey
        ? `مرحله ۲/۴ (دور ${round}): اجرای واقعی یوتیوب، رادار، چنل آنالایزر${isAndroid ? ' و پایتون اسکات' : ''}…`
        : 'مرحله ۲/۴: آماده‌سازی زمینه علمی و استخراج منابع با Gemini…',
      progressPct: round === 1 ? 38 : 72,
      activeModel: modelUsed,
    });

    const snapshot: GeminiTabRawSnapshot = {
      youtubeVideos: [],
      radarAnalysis: null,
      channelAnalyses: [],
      channelErrors: [],
      pythonResponse: null,
    };

    if (hasYouTubeKey && input.youtubeApiKey) {
      const ytKey = input.youtubeApiKey.trim();
      const ytOptions: Options = {
        order: lastPlan.youtubeSearch.order,
        duration: lastPlan.youtubeSearch.duration,
        days: lastPlan.youtubeSearch.days,
        count: lastPlan.youtubeSearch.count,
        language: lastPlan.youtubeSearch.language,
        regionCode: lastPlan.youtubeSearch.region,
      };

      const radarOptions: Options = {
        order: lastPlan.opportunityRadar.order,
        duration: lastPlan.opportunityRadar.duration,
        days: lastPlan.opportunityRadar.days,
        count: lastPlan.opportunityRadar.count,
        language: lastPlan.opportunityRadar.language,
      };

      const tasks: Array<Promise<void>> = [
        runYT(lastPlan.youtubeSearch.query, ytOptions, ytKey, options?.signal)
          .then((items) => {
            snapshot.youtubeVideos = items;
          })
          .catch((err: unknown) => {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            snapshot.youtubeError = apiProblem(err);
          }),
        runRadar(lastPlan.opportunityRadar.query, radarOptions, ytKey, options?.signal)
          .then((analysis) => {
            snapshot.radarAnalysis = analysis;
          })
          .catch((err: unknown) => {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            snapshot.radarError = apiProblem(err);
          }),
      ];

      if (isAndroid && lastPlan.pythonScout.enabled) {
        tasks.push(
          runPy(lastPlan.pythonScout, ytKey, options?.signal)
            .then((pyRes) => {
              snapshot.pythonResponse = pyRes;
              if (!pyRes.ok && pyRes.error) {
                snapshot.pythonError = pyRes.error;
              }
            })
            .catch((err: unknown) => {
              if (err instanceof Error && err.name === 'AbortError') throw err;
              snapshot.pythonError = err instanceof Error ? err.message : 'Python Scout failed';
            }),
        );
      } else {
        snapshot.pythonSkippedReason = isAndroid
          ? 'Disabled by Gemini plan'
          : 'Android-only (Chaquopy Python unavailable on Web/iOS)';
      }

      await Promise.all(tasks);

      for (const target of lastPlan.channelAnalyzerTargets.slice(0, 2)) {
        if (options?.signal?.aborted) break;
        try {
          const ch = await runChannel(target, ytKey, options?.signal);
          snapshot.channelAnalyses.push(ch);
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') throw err;
          snapshot.channelErrors.push(`${target}: ${apiProblem(err)}`);
        }
      }
      if (snapshot.channelAnalyses.length === 0) {
        for (const backup of DEFAULT_FALLBACK_CHANNELS) {
          if (lastPlan.channelAnalyzerTargets.includes(backup)) continue;
          try {
            const ch = await runChannel(backup, ytKey, options?.signal);
            snapshot.channelAnalyses.push(ch);
            break;
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') throw err;
            snapshot.channelErrors.push(`${backup}: ${apiProblem(err)}`);
          }
        }
      }
    } else {
      snapshot.pythonSkippedReason = 'No YouTube Data API key configured';
    }

    lastRawSnapshot = snapshot;

    // ── STEP 3: AUDIT NOISE + GOOGLE SEARCH GROUNDING + EPISODE STRATEGY PACKET ──
    options?.onProgress?.({
      stage: 'audit_ground',
      round,
      maxRounds: effectiveMaxRounds,
      messageFa: `مرحله ۳/۴ (دور ${round}): ممیزی نویز، فکت‌چک Google Search و استخراج زاویه علمی…`,
      progressPct: round === 1 ? 66 : 86,
      activeModel: modelUsed,
    });

    const rawDump = hasYouTubeKey
      ? summarizeRawTabsForAudit(snapshot)
      : 'YouTube Data API tabs were NOT executed in this run (no YouTube key). Focus heavily on scientific web findings and `episodeBrief` mechanics, misconceptions, open questions, hooks, titles, and clean search queries.';

    const auditPrompt = [
      `TOPIC: "${topic}"`,
      input.manualBrief?.trim() ? `CREATOR BRIEF: ${input.manualBrief.trim()}` : '',
      'TASK:',
      hasYouTubeKey
        ? '1. Audit EVERY item across all 4 tabs below. Reject music videos, lyrics, homonyms, ads, clickbait, and tiny weak channels (<5,000 subscribers) and log each rejection in `rejectedItems`.'
        : '1. Leave acceptedVideos/acceptedChannels/rejectedItems empty because YouTube API was not run.',
      '2. Use Google Search to verify official space-science releases (NASA, ESA, STScI, JPL) and papers (arXiv, Nature, Science) for THIS exact topic. Cite real URLs in `webFindings` with accurate `epistemicStatus`.',
      '3. Build a sharp `episodeBrief` (curiosity angle, key physical mechanisms, popular myths to debunk calmly, honest open questions, 3 concrete non-clickbait <60-char titles, 2 0-5s visual hooks, SEO keywords, clean search queries, and a crisp `persianSummaryFa`).',
      hasYouTubeKey
        ? '4. Set `qualityPassed`: true if relevant science references + web findings are solid; set `refinementNeeded`: true ONLY if accepted references are empty/extremely sparse and better queries would materially fix it.'
        : '4. Set `qualityPassed`: true and `refinementNeeded`: false.',
      '',
      rawDump,
      '',
      'Return STRICT JSON ONLY matching this schema:',
      JSON.stringify({
        acceptedVideos: [
          {
            videoId: 'abc123',
            title: 'Exact video title',
            channel: 'Exact channel',
            tab: 'youtubeSearch',
            views: '1.2M',
            subscribers: '500K',
            viewsPerSub: '2.4x',
            publishedAt: '2026-01-01',
            reason: 'Direct astrophysics explanation matching topic',
            url: 'https://www.youtube.com/watch?v=abc123',
          },
        ],
        acceptedChannels: [
          {
            input: '@astrumspace',
            channelId: 'UC...',
            title: 'Astrum',
            subscribers: 2000000,
            medianViews: 500000,
            uploadsPerMonth: 6,
            topOutliers: ['Title (1.5M, 3x)'],
            winningTitleWords: ['sun', 'nasa'],
            reason: 'High-authority space documentary channel',
          },
        ],
        rejectedItems: [
          {
            tab: 'youtubeSearch',
            label: 'Walkin On The Sun Music Video',
            idOrHandle: 'vidMusic1',
            reason: 'Music homonym unrelated to astrophysics',
          },
        ],
        webFindings: [
          {
            title: 'NASA / arXiv paper or release title',
            url: 'https://science.nasa.gov/...',
            sourceName: 'NASA',
            publishedOrYear: '2026',
            keyFact: 'Single verified physical measurement or finding',
            epistemicStatus: 'measured',
          },
        ],
        episodeBrief: {
          unfairAdvantageAngle: 'Single compelling Show-How-We-Know angle',
          keyPhysicalMechanisms: ['3 to 5 concrete mechanisms or telescope measurements'],
          commonMisconceptions: ['2 to 3 popular myths to clarify'],
          openQuestions: ['2 honest unknowns'],
          recommendedTitles: ['3 sharp <60-char non-clickbait titles'],
          recommendedHooks: ['2 concrete 0-5s visual tension openers'],
          seoPrimaryKeywords: ['4 to 6 primary keywords'],
          disambiguatedSearchQueries: ['3 clean NASA/arXiv/YouTube search strings'],
          persianSummaryFa: 'جمع‌بندی کوتاه و کاربردی فارسی از زاویه علمی و کیفیت منابع',
        },
        qualityPassed: true,
        completenessNoteFa: 'ارزیابی کوتاه فارسی از کفایت و کیفیت داده‌ها',
        refinementNeeded: false,
        refinementAdvice: {
          reasonFa: '',
          youtubeQuery: '',
          radarQuery: '',
          pythonTopic: '',
          channelTargets: [],
        },
      }),
    ]
      .filter(Boolean)
      .join('\n');

    const auditRes = await callGemini({
      apiKey: input.geminiApiKey,
      systemInstruction: auditSystemContext,
      prompt: auditPrompt,
      selectedModel: input.selectedModel,
      discoveredModels: input.discoveredModels,
      enableGoogleSearch: !session.groundingBlocked,
      jsonMode: session.groundingBlocked,
      thinkingMode: 'low',
      maxOutputTokens: 8192,
      session,
      signal: options?.signal,
    });
    modelUsed = auditRes.model;
    grounded = grounded || auditRes.grounded;
    if (auditRes.groundingWarning && !groundingWarning) {
      groundingWarning = auditRes.groundingWarning;
    }
    pushFallbackEvents(auditRes.fallbackHistory);
    pushUniqueSources(auditRes.groundedSources);
    pushUniqueQueries(auditRes.searchQueries);

    const parsedAuditRaw = asRecord(extractJsonFromGeminiText(auditRes.text));
    const roundAudit = normalizeAuditPacket(parsedAuditRaw, auditRes.groundedSources);
    mergedAudit = mergeAuditPackets(mergedAudit, roundAudit);

    // Sparse-only loop guard: avoid unnecessary Round 2 API burn when Round 1 already yielded usable references.
    const shouldRefine =
      hasYouTubeKey &&
      round < effectiveMaxRounds &&
      ((mergedAudit.acceptedVideos.length === 0 &&
        (mergedAudit.refinementNeeded || !mergedAudit.qualityPassed)) ||
        (mergedAudit.acceptedVideos.length < 2 && mergedAudit.refinementNeeded));

    if (!shouldRefine) {
      break;
    }
  }

  const finalAudit = mergedAudit ?? normalizeAuditPacket({}, allGroundedSources);
  const counts = summarizeCounts(lastRawSnapshot, finalAudit, allGroundedSources);

  // ── STEP 4: INSTANT DETERMINISTIC FULL PROMPT COMPILER ──
  // Preserves complete untruncated Channel Identity V2.1 + CosyVoice A–Q + Red Team + 2-File Contract
  // without burning an extra slow/fragile JSON synthesis call on Gemini free-tier RPM.
  options?.onProgress?.({
    stage: 'synthesize',
    round: roundsCompleted,
    maxRounds: effectiveMaxRounds,
    messageFa: 'مرحله ۴/۴: ترکیب نهایی پرامپت کامل انگلیسی + ممیزی فارسی…',
    progressPct: 94,
    activeModel: modelUsed,
  });

  const englishPrompt = compileFinalEnglishPrompt({
    input,
    resolvedPillar,
    resolvedNarrativeMode,
    cosyCodes: selectedCosyCodes,
    plan: lastPlan,
    audit: finalAudit,
    hasYouTubeKey,
  });

  const persianAuditPrompt = compilePersianAuditPrompt({
    topic,
    modelUsed,
    counts,
    audit: finalAudit,
    groundingWarning,
    hasYouTubeKey,
    includeCosyVoicePlan: input.includeCosyVoicePlan,
  });

  options?.onProgress?.({
    stage: 'done',
    round: roundsCompleted,
    maxRounds: effectiveMaxRounds,
    messageFa: 'تحقیق هوشمند Gemini و ترکیب پرامپت نهایی تکمیل شد.',
    progressPct: 100,
    activeModel: modelUsed,
  });

  return {
    topic,
    englishPrompt,
    persianAuditPrompt,
    resolvedPillar,
    resolvedNarrativeMode,
    selectedCosyCodes,
    roundsCompleted,
    modelUsed,
    grounded,
    groundingWarning,
    fallbackHistory,
    lastPlan,
    audit: finalAudit,
    groundedSources: allGroundedSources,
    searchQueries: allSearchQueries,
    counts,
    warnings,
    completedAt: Date.now(),
  };
}

export async function runGeminiScriptAudit(
  input: {
    scriptText: string;
    topic?: string;
    geminiApiKey: string;
    selectedModel?: string;
    discoveredModels?: readonly string[];
    pillar: ResolvedChannelPillarId;
    narrativeMode: ResolvedNarrativeModeId;
    productionLevel: ProductionLevelId;
    mode: string;
    tone: string;
    workflow: string;
    lengthLabel: string;
    audienceDepth: string;
    includeCosyVoicePlan: boolean;
    cosyVoiceCodes: readonly CosyVoiceInstructionCode[];
    localReport?: ScriptAuditReport | null;
  },
  options?: {
    signal?: AbortSignal;
    callGemini?: (opts: GeminiCallOptions) => Promise<GeminiCallResult>;
  },
): Promise<GeminiScriptAuditResult> {
  const cleanScript = input.scriptText.trim();
  if (!cleanScript) {
    throw new Error('ابتدا متن اسکریپت یا خروجی هوش مصنوعی را بچسبانید.');
  }
  if (!input.geminiApiKey.trim()) {
    throw new Error('ابتدا کلید Gemini API را در تنظیمات ذخیره کنید.');
  }

  const callGemini = options?.callGemini ?? generateWithGemini;
  const session = createGeminiSession();
  const systemInstruction = [
    buildGeminiChannelContext({
      pillar: input.pillar,
      narrativeMode: input.narrativeMode,
      productionLevel: input.productionLevel,
    }),
    buildGeminiHumanizerRules(),
    input.includeCosyVoicePlan ? buildGeminiCosyVoiceContext(input.cosyVoiceCodes) : '',
  ]
    .filter(Boolean)
    .join('\n\n');

  const localSummary = input.localReport
    ? `Local deterministic pre-audit: overall=${input.localReport.overallScore}, human=${input.localReport.humanScore}, rhythm=${input.localReport.rhythmScore}, epistemic=${input.localReport.epistemicScore}, tts=${input.localReport.ttsScore}, words=${input.localReport.wordCount}, contractions=${input.localReport.contractionCount}.`
    : 'No local pre-audit provided.';

  const prompt = [
    `Deeply audit this YouTube space-science script${input.topic ? ` for topic "${input.topic}"` : ''}.`,
    `Expected format: mode=${input.mode}, tone=${input.tone}, workflow=${input.workflow}, length=${input.lengthLabel}, audienceDepth=${input.audienceDepth}, includeCosyVoicePlan=${String(input.includeCosyVoicePlan)}.`,
    'Check Channel Identity V2.1 fidelity (cinematic Space Science Entertainment, NOT dry textbook), epistemic honesty (Show How We Know + What We Know/Means/Still Don’t Know), multi-topic numbers/units/error-bars accuracy, 10-dimension Red Team weaknesses, 2025/2026 YouTube SEO/monetization safety (Inauthentic Content, Altered disclosure, EDSA, ESA-Webb attribution), humanizer/burstiness thresholds, and strict TTS speakability without [PAUSE].',
    localSummary,
    '',
    'SCRIPT TO AUDIT:',
    cleanScript.slice(0, 24_000),
    '',
    'Return STRICT JSON ONLY with this exact schema:',
    JSON.stringify({
      overallScore: 78,
      humanScore: 75,
      rhythmScore: 80,
      epistemicScore: 74,
      ttsScore: 82,
      verdictLabelFa: 'برچسب کوتاه فارسی درباره وضعیت اسکریپت',
      summaryFa: 'جمع‌بندی کوتاه و صریح فارسی درباره نقاط قوت و ضعف اصلی متن',
      issues: [
        {
          severity: 'warning',
          category: 'human',
          titleFa: 'عنوان کوتاه مشکل',
          detailFa: 'توضیح دقیق و کاربردی به فارسی',
          example: 'exact quote from script',
        },
      ],
      fixPromptEn:
        'Complete, surgical, ready-to-paste English prompt telling the external AI exactly what lines/issues to fix while passing all 10 Red Team dimensions (>=8.5/10), 2025/2026 YouTube SEO hierarchy, and returning cosyvoice_production_script.txt (Top Packaging -> Body timed A-Q verbatim Instruction -> Bottom SEO) and clean_tts_script.txt (PURE spoken narration ONLY) with ZERO [PAUSE] + concise Audit Summary Report.',
    }),
  ].join('\n');

  const res = await callGemini({
    apiKey: input.geminiApiKey,
    systemInstruction,
    prompt,
    selectedModel: input.selectedModel,
    discoveredModels: input.discoveredModels,
    jsonMode: true,
    thinkingMode: 'low',
    maxOutputTokens: 6144,
    session,
    signal: options?.signal,
  });

  const parsed = asRecord(extractJsonFromGeminiText(res.text));

  const issues: GeminiScriptAuditIssue[] = Array.isArray(parsed?.issues)
    ? parsed.issues
        .map((item): GeminiScriptAuditIssue | null => {
          const r = asRecord(item);
          if (!r) return null;
          const titleFa = safeStr(r.titleFa).trim();
          if (!titleFa) return null;
          const severityRaw = safeStr(r.severity, 'warning');
          const severity: GeminiScriptAuditIssue['severity'] =
            severityRaw === 'critical' || severityRaw === 'info' ? severityRaw : 'warning';
          const categoryRaw = safeStr(r.category, 'human');
          const category: GeminiScriptAuditIssue['category'] =
            categoryRaw === 'rhythm' ||
            categoryRaw === 'epistemic' ||
            categoryRaw === 'cosyvoice' ||
            categoryRaw === 'structure'
              ? categoryRaw
              : 'human';
          const example = safeStr(r.example).trim();
          return {
            severity,
            category,
            titleFa,
            detailFa: safeStr(r.detailFa).trim(),
            example: example || undefined,
          };
        })
        .filter((x): x is GeminiScriptAuditIssue => x !== null)
        .slice(0, 12)
    : [];

  return {
    overallScore: clampScore(parsed?.overallScore, input.localReport?.overallScore ?? 70),
    humanScore: clampScore(parsed?.humanScore, input.localReport?.humanScore ?? 70),
    rhythmScore: clampScore(parsed?.rhythmScore, input.localReport?.rhythmScore ?? 70),
    epistemicScore: clampScore(parsed?.epistemicScore, input.localReport?.epistemicScore ?? 70),
    ttsScore: clampScore(parsed?.ttsScore, input.localReport?.ttsScore ?? 70),
    verdictLabelFa:
      typeof parsed?.verdictLabelFa === 'string' && parsed.verdictLabelFa.trim()
        ? parsed.verdictLabelFa.trim()
        : 'تحلیل عمیق با Gemini تکمیل شد.',
    summaryFa:
      typeof parsed?.summaryFa === 'string' && parsed.summaryFa.trim()
        ? parsed.summaryFa.trim()
        : 'بررسی هوش مصنوعی روی ساختار، لحن انسانی، صداقت علمی و سازگاری CosyVoice انجام شد.',
    issues,
    fixPromptEn: typeof parsed?.fixPromptEn === 'string' ? parsed.fixPromptEn.trim() : '',
    modelUsed: res.model,
    fallbackHistory: res.fallbackHistory,
  };
}
