import { z } from 'zod';
import { recordDiagnostic } from './crash-log';
import type { CosyVoiceInstructionCode } from './channel-blueprint';
import type {
  CuratedVideoEntry,
  CuratedWebFinding,
  EngineExecutionPlan,
  EpisodeResearchBrief,
  EpistemicStatus,
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
  PlanSource,
} from './research-types';

/**
 * ALLOWLISTED ONE-TIME LEGACY CLEANUP & MIGRATION MODULE.
 *
 * This is the ONLY runtime module permitted to reference legacy Gemini/Groq
 * storage identifiers so older app installs cleanly delete unused LLM secrets,
 * preferences, and quota ledgers while preserving:
 * - YouTube Data API key (`scout.youtube.apiKey` — NEVER touched!)
 * - All projects, notes, annotations, settings, and four-engine snapshots
 *
 * Safe and idempotent: running this multiple times never throws or destroys data.
 */

const LEGACY_MIGRATION_DONE_KEY = 'scout:migration:manual-external-ai:v1';
const LEGACY_SECURE_KEYS = ['scout.gemini.apiKey', 'scout.groq.apiKey'] as const;
const LEGACY_ASYNC_KEYS = ['scout:gemini:prefs:v1', 'scout:gemini:quota:v1'] as const;

export interface LegacyCleanupReport {
  ran: boolean;
  alreadyCompleted: boolean;
  deletedSecureKeys: string[];
  deletedAsyncKeys: string[];
  errors: string[];
}

export async function runLegacyAiProviderCleanupOnce(options?: {
  deleteSecureKey?: (key: string) => Promise<void>;
  getAsyncItem?: (key: string) => Promise<string | null>;
  setAsyncItem?: (key: string, value: string) => Promise<void>;
  removeAsyncItem?: (key: string) => Promise<void>;
}): Promise<LegacyCleanupReport> {
  const needsDefaultAsync =
    !options?.getAsyncItem || !options?.setAsyncItem || !options?.removeAsyncItem;
  const asyncMod = needsDefaultAsync
    ? (await import('@react-native-async-storage/async-storage')).default
    : null;
  const getItem =
    options?.getAsyncItem ?? (async (k: string) => (asyncMod ? asyncMod.getItem(k) : null));
  const setItem =
    options?.setAsyncItem ??
    (async (k: string, v: string) => {
      if (asyncMod) await asyncMod.setItem(k, v);
    });
  const removeItem =
    options?.removeAsyncItem ??
    (async (k: string) => {
      if (asyncMod) await asyncMod.removeItem(k);
    });
  const deleteSecure =
    options?.deleteSecureKey ??
    (async (k: string) => {
      const { Platform } = await import('react-native');
      if (Platform.OS === 'web') return;
      const SecureStore = await import('expo-secure-store');
      await SecureStore.deleteItemAsync(k);
    });

  const report: LegacyCleanupReport = {
    ran: false,
    alreadyCompleted: false,
    deletedSecureKeys: [],
    deletedAsyncKeys: [],
    errors: [],
  };

  try {
    const done = await getItem(LEGACY_MIGRATION_DONE_KEY);
    if (done === '1') {
      report.alreadyCompleted = true;
      return report;
    }
  } catch (err: unknown) {
    report.errors.push(`marker-read: ${err instanceof Error ? err.message : String(err)}`);
  }

  report.ran = true;

  for (const key of LEGACY_SECURE_KEYS) {
    try {
      await deleteSecure(key);
      report.deletedSecureKeys.push(key);
    } catch (err: unknown) {
      report.errors.push(`secure-${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  for (const key of LEGACY_ASYNC_KEYS) {
    try {
      await removeItem(key);
      report.deletedAsyncKeys.push(key);
    } catch (err: unknown) {
      report.errors.push(`async-${key}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (report.errors.length === 0) {
    try {
      await setItem(LEGACY_MIGRATION_DONE_KEY, '1');
    } catch (err: unknown) {
      report.errors.push(`marker-write: ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    recordDiagnostic('runtime', `legacy-ai-cleanup: ${report.errors.join(' | ')}`);
  }
  return report;
}

const plainRecordSchema = z.record(z.string(), z.unknown());

const COSY_CODES: ReadonlySet<string> = new Set<CosyVoiceInstructionCode>([
  'A',
  'B',
  'C',
  'D',
  'E',
  'F',
  'G',
  'H',
  'I',
  'J',
  'K',
  'L',
  'M',
  'N',
  'O',
  'P',
  'Q',
]);

function isCosyVoiceCode(v: unknown): v is CosyVoiceInstructionCode {
  return typeof v === 'string' && COSY_CODES.has(v);
}

const legacyEpisodeBriefSchema = z.object({
  unfairAdvantageAngle: z.string().default(''),
  keyPhysicalMechanisms: z.array(z.string()).default([]),
  commonMisconceptions: z.array(z.string()).default([]),
  openQuestions: z.array(z.string()).default([]),
  recommendedTitles: z.array(z.string()).default([]),
  recommendedHooks: z.array(z.string()).default([]),
  seoPrimaryKeywords: z.array(z.string()).default([]),
  disambiguatedSearchQueries: z.array(z.string()).default([]),
  persianSummaryFa: z.string().default(''),
});

const legacySnapshotCheckSchema = z.object({
  collectedAt: z.string(),
  freshness: z.enum(['live', 'cached', 'mixed', 'unavailable']),
  youtubeSearch: z.object({
    status: z.enum(['ok', 'skipped', 'failed', 'empty']),
    query: z.string(),
    retrievedAt: z.string(),
    fromCache: z.boolean(),
    totalAvailable: z.number(),
    includedCount: z.number(),
    omittedCount: z.number(),
    records: z.array(z.unknown()),
  }),
  opportunityRadar: z.object({
    status: z.enum(['ok', 'skipped', 'failed', 'empty']),
    query: z.string(),
    methodology: z.string(),
    medianViews: z.number().nullable(),
    medianViewsPerDay: z.number().nullable(),
    retrievedAt: z.string(),
    fromCache: z.boolean(),
    totalAvailable: z.number(),
    includedCount: z.number(),
    omittedCount: z.number(),
    records: z.array(z.unknown()),
  }),
  pythonScout: z.object({
    status: z.enum(['ok', 'skipped', 'failed', 'empty']),
    topic: z.string(),
    ok: z.boolean(),
    retrievedAt: z.string(),
    fromCache: z.boolean(),
    totalAvailable: z.number(),
    includedCount: z.number(),
    omittedCount: z.number(),
    warnings: z.array(z.string()),
    records: z.array(z.unknown()),
  }),
  channelAnalyzer: z.object({
    status: z.enum(['ok', 'skipped', 'failed', 'empty']),
    targetIds: z.array(z.string()),
    retrievedAt: z.string(),
    fromCache: z.boolean(),
    totalAvailable: z.number(),
    includedCount: z.number(),
    omittedCount: z.number(),
    errors: z.array(z.string()),
    channels: z.array(z.unknown()),
  }),
});

function parseLegacyEpisodeBrief(v: unknown): EpisodeResearchBrief | undefined {
  const parsed = legacyEpisodeBriefSchema.safeParse(v);
  return parsed.success ? parsed.data : undefined;
}

function asObj(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const parsed = plainRecordSchema.safeParse(v);
  return parsed.success ? parsed.data : null;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function mapLegacyPlanSource(v: unknown): PlanSource {
  // Legacy sessions must never auto-promote to external_ai_validated execution authorization
  if (v === 'local_default' || v === 'user_override') return 'local_default';
  return 'local_default';
}

function parseValidatedSnapshotOrUndefined(v: unknown): FourEngineResearchSnapshot | undefined {
  const obj = asObj(v);
  if (!obj) return undefined;
  const check = legacySnapshotCheckSchema.safeParse(obj);
  if (!check.success) return undefined;
  const ytRecords = obj.youtubeSearch;
  const radRecords = obj.opportunityRadar;
  const pyRecords = obj.pythonScout;
  const chRecords = obj.channelAnalyzer;
  if (!asObj(ytRecords) || !asObj(radRecords) || !asObj(pyRecords) || !asObj(chRecords)) {
    return undefined;
  }
  const ytObj = asObj(ytRecords);
  const radObj = asObj(radRecords);
  const pyObj = asObj(pyRecords);
  const chObj = asObj(chRecords);
  if (!ytObj || !radObj || !pyObj || !chObj) return undefined;
  // Reconstruct safe readable snapshot without casting raw untrusted values
  const safeYtRecs = Array.isArray(ytObj.records)
    ? ytObj.records
        .map((r) => asObj(r))
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r.videoId === 'string'))
        .map((r, idx): FourEngineResearchSnapshot['youtubeSearch']['records'][number] => ({
          videoId: asStr(r.videoId),
          title: asStr(r.title),
          url: asStr(r.url),
          channel: asStr(r.channel),
          channelId: typeof r.channelId === 'string' ? r.channelId : null,
          views: typeof r.views === 'number' ? r.views : null,
          likes: typeof r.likes === 'number' ? r.likes : null,
          comments: typeof r.comments === 'number' ? r.comments : null,
          subscribers: typeof r.subscribers === 'number' ? r.subscribers : null,
          publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
          duration: typeof r.duration === 'string' ? r.duration : null,
          relevanceRank: typeof r.relevanceRank === 'number' ? r.relevanceRank : idx + 1,
          query: asStr(r.query),
          retrievedAt: asStr(r.retrievedAt, check.data.collectedAt),
        }))
    : [];
  const safeRadRecs = Array.isArray(radObj.records)
    ? radObj.records
        .map((r) => asObj(r))
        .filter((r): r is Record<string, unknown> => Boolean(r && typeof r.videoId === 'string'))
        .map((r): FourEngineResearchSnapshot['opportunityRadar']['records'][number] => ({
          videoId: asStr(r.videoId),
          title: asStr(r.title),
          url: asStr(r.url),
          channel: asStr(r.channel),
          channelId: typeof r.channelId === 'string' ? r.channelId : null,
          views: typeof r.views === 'number' ? r.views : null,
          subscribers: typeof r.subscribers === 'number' ? r.subscribers : null,
          viewsPerSub: typeof r.viewsPerSub === 'number' ? r.viewsPerSub : null,
          viewsPerDay: typeof r.viewsPerDay === 'number' ? r.viewsPerDay : null,
          momentumScore: typeof r.momentumScore === 'number' ? r.momentumScore : null,
          band: typeof r.band === 'string' ? r.band : null,
          relativeToMedian: typeof r.relativeToMedian === 'number' ? r.relativeToMedian : null,
          baselineKind: typeof r.baselineKind === 'string' ? r.baselineKind : null,
          publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt : null,
          sampleConfidence: typeof r.sampleConfidence === 'string' ? r.sampleConfidence : null,
          query: asStr(r.query),
          retrievedAt: asStr(r.retrievedAt, check.data.collectedAt),
        }))
    : [];
  const safePyRecs = Array.isArray(pyObj.records)
    ? pyObj.records.map((r) => asObj(r)).filter((r): r is Record<string, unknown> => Boolean(r))
    : [];
  const safeChannels = Array.isArray(chObj.channels)
    ? chObj.channels
        .map((c) => asObj(c))
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c.channelId === 'string'))
        .map((c): FourEngineResearchSnapshot['channelAnalyzer']['channels'][number] => ({
          channelId: asStr(c.channelId),
          title: asStr(c.title),
          subscriberCount: typeof c.subscriberCount === 'number' ? c.subscriberCount : null,
          medianViews: typeof c.medianViews === 'number' ? c.medianViews : null,
          meanViews: typeof c.meanViews === 'number' ? c.meanViews : null,
          uploadsPerMonth: typeof c.uploadsPerMonth === 'number' ? c.uploadsPerMonth : null,
          sampleSize: typeof c.sampleSize === 'number' ? c.sampleSize : 0,
          sampleConfidence: asStr(c.sampleConfidence, 'low'),
          winningTitleWords: Array.isArray(c.winningTitleWords)
            ? c.winningTitleWords.filter((w): w is string => typeof w === 'string')
            : [],
          titlePatterns: Array.isArray(c.titlePatterns)
            ? c.titlePatterns.filter((w): w is string => typeof w === 'string')
            : [],
          topOutliers: [],
          retrievedAt: asStr(c.retrievedAt, check.data.collectedAt),
        }))
    : [];

  return {
    collectedAt: check.data.collectedAt,
    freshness: check.data.freshness,
    ...(typeof obj.planRequestId === 'string' ? { planRequestId: obj.planRequestId } : {}),
    ...(typeof obj.planFingerprint === 'string' ? { planFingerprint: obj.planFingerprint } : {}),
    youtubeSearch: {
      ...check.data.youtubeSearch,
      records: safeYtRecs,
    },
    opportunityRadar: {
      ...check.data.opportunityRadar,
      records: safeRadRecs,
    },
    pythonScout: {
      ...check.data.pythonScout,
      records: safePyRecs,
    },
    channelAnalyzer: {
      ...check.data.channelAnalyzer,
      channels: safeChannels,
    },
  };
}

export function migrateLegacyResearchEntry(raw: unknown): ExternalResearchSession | null {
  const obj = asObj(raw);
  if (!obj) return null;
  const topic = asStr(obj.topic).trim();
  if (!topic) return null;

  const oldPlan = asObj(obj.lastPlan) ?? asObj(obj.plan);
  const oldYt = asObj(oldPlan?.youtubeSearch);
  const oldRad = asObj(oldPlan?.opportunityRadar);
  const oldPy = asObj(oldPlan?.pythonScout);
  const isModernShape =
    typeof obj.workflowState === 'string' &&
    Boolean(asObj(obj.plan)) &&
    Array.isArray(obj.externalSources);

  // Only keep external_ai_validated if the saved session genuinely carries matching discovery package + import provenance
  const rawPackages = Array.isArray(obj.packages)
    ? obj.packages.map((p) => asObj(p)).filter((p): p is Record<string, unknown> => Boolean(p))
    : [];
  const rawImports = Array.isArray(obj.imports)
    ? obj.imports.map((i) => asObj(i)).filter((i): i is Record<string, unknown> => Boolean(i))
    : [];
  const hasRealStage1Proof =
    isModernShape &&
    oldPlan?.source === 'external_ai_validated' &&
    typeof oldPlan?.approvedRequestId === 'string' &&
    rawPackages.some((p) => p.stage === 'discovery' && p.requestId === oldPlan.approvedRequestId) &&
    rawImports.some(
      (i) =>
        i.stage === 'discovery' && i.valid === true && i.requestId === oldPlan.approvedRequestId,
    );

  const plan: EngineExecutionPlan = {
    source: hasRealStage1Proof
      ? 'external_ai_validated'
      : mapLegacyPlanSource(oldPlan?.executionSource),
    executionSource: hasRealStage1Proof
      ? 'external_ai_validated'
      : mapLegacyPlanSource(oldPlan?.executionSource),
    ...(hasRealStage1Proof && typeof oldPlan?.approvedRequestId === 'string'
      ? { approvedRequestId: oldPlan.approvedRequestId }
      : {}),
    ...(hasRealStage1Proof && typeof oldPlan?.approvedRoundIndex === 'number'
      ? { approvedRoundIndex: oldPlan.approvedRoundIndex }
      : {}),
    ...(hasRealStage1Proof && typeof oldPlan?.approvedFingerprint === 'string'
      ? { approvedFingerprint: oldPlan.approvedFingerprint }
      : {}),
    rationaleFa: asStr(oldPlan?.rationaleFa),
    youtubeSearch: {
      query: asStr(oldYt?.query, topic),
      order:
        oldYt?.order === 'date' || oldYt?.order === 'viewCount' || oldYt?.order === 'rating'
          ? oldYt.order
          : 'relevance',
      duration:
        oldYt?.duration === 'short' || oldYt?.duration === 'medium' || oldYt?.duration === 'long'
          ? oldYt.duration
          : 'any',
      days: typeof oldYt?.days === 'number' && Number.isFinite(oldYt.days) ? oldYt.days : 0,
      count: typeof oldYt?.count === 'number' && Number.isFinite(oldYt.count) ? oldYt.count : 30,
      language: oldYt?.language === 'en' || oldYt?.language === 'fa' ? oldYt.language : 'en',
      region:
        oldYt?.region === 'US' ||
        oldYt?.region === 'GB' ||
        oldYt?.region === 'DE' ||
        oldYt?.region === 'IR' ||
        oldYt?.region === 'JP'
          ? oldYt.region
          : '',
    },
    opportunityRadar: {
      query: asStr(oldRad?.query, topic),
      order:
        oldRad?.order === 'date' || oldRad?.order === 'viewCount' || oldRad?.order === 'rating'
          ? oldRad.order
          : 'relevance',
      duration:
        oldRad?.duration === 'short' || oldRad?.duration === 'medium' || oldRad?.duration === 'long'
          ? oldRad.duration
          : 'any',
      days: typeof oldRad?.days === 'number' && Number.isFinite(oldRad.days) ? oldRad.days : 365,
      count: typeof oldRad?.count === 'number' && Number.isFinite(oldRad.count) ? oldRad.count : 30,
      language: oldRad?.language === 'en' || oldRad?.language === 'fa' ? oldRad.language : 'en',
    },
    pythonScout: {
      enabled: Boolean(oldPy?.enabled),
      topic: asStr(oldPy?.topic, topic),
      since:
        oldPy?.since === 'any' ||
        oldPy?.since === 'hour' ||
        oldPy?.since === 'today' ||
        oldPy?.since === 'week' ||
        oldPy?.since === 'month' ||
        oldPy?.since === 'year'
          ? oldPy.since
          : 'year',
      length:
        oldPy?.length === 'short' || oldPy?.length === 'medium' || oldPy?.length === 'long'
          ? oldPy.length
          : 'any',
      sort:
        oldPy?.sort === 'momentum' ||
        oldPy?.sort === 'views' ||
        oldPy?.sort === 'engagement' ||
        oldPy?.sort === 'likes' ||
        oldPy?.sort === 'recent'
          ? oldPy.sort
          : 'breakout',
      maxResults:
        typeof oldPy?.maxResults === 'number' && Number.isFinite(oldPy.maxResults)
          ? oldPy.maxResults
          : 30,
    },
    channelAnalyzerTargets: Array.isArray(oldPlan?.channelAnalyzerTargets)
      ? oldPlan.channelAnalyzerTargets.filter((x): x is string => typeof x === 'string')
      : [],
  };

  const oldAudit = asObj(obj.audit);
  const oldCounts = asObj(obj.counts);
  const oldGrounded = Array.isArray(obj.groundedSources) ? obj.groundedSources : [];
  const externalSources: ExternalWebSource[] = [];
  for (const s of oldGrounded) {
    const so = asObj(s);
    const url = asStr(so?.url).trim();
    if (!url || !/^https?:\/\//i.test(url)) continue;
    externalSources.push({
      title: asStr(so?.title, url),
      url,
      canonicalUrl: url,
      domain: typeof so?.domain === 'string' ? so.domain : undefined,
      publishedAt: typeof so?.publishedAt === 'string' ? so.publishedAt : undefined,
      eventDate: typeof so?.eventDate === 'string' ? so.eventDate : undefined,
      retrievedAt: typeof so?.retrievedAt === 'string' ? so.retrievedAt : undefined,
      snippet: typeof so?.snippet === 'string' ? so.snippet : undefined,
      verificationStatus: 'ai_reported_unverified',
    });
  }

  const rawWebFindings = Array.isArray(oldAudit?.webFindings) ? oldAudit.webFindings : [];
  const webFindings: CuratedWebFinding[] = rawWebFindings
    .map((w) => asObj(w))
    .filter((w): w is Record<string, unknown> => Boolean(w && typeof w.url === 'string'))
    .map((w): CuratedWebFinding => {
      const epistemicStatus: EpistemicStatus =
        w.epistemicStatus === 'measured' ||
        w.epistemicStatus === 'hypothesis' ||
        w.epistemicStatus === 'open_question'
          ? w.epistemicStatus
          : 'news';
      return {
        title: asStr(w.title, asStr(w.url)),
        url: asStr(w.url),
        sourceName: asStr(w.sourceName, 'External Web'),
        publishedOrYear: asStr(w.publishedOrYear, 'n/a'),
        keyFact: asStr(w.keyFact),
        epistemicStatus,
        isPreprint: Boolean(w.isPreprint),
        peerReviewed: Boolean(w.peerReviewed),
        verificationStatus: 'ai_reported_unverified',
      };
    });

  const rawVideos = Array.isArray(oldAudit?.acceptedVideos) ? oldAudit.acceptedVideos : [];
  const acceptedVideos: CuratedVideoEntry[] = rawVideos
    .map((v) => asObj(v))
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v.videoId === 'string'))
    .map((v): CuratedVideoEntry => {
      const tab: CuratedVideoEntry['tab'] =
        v.tab === 'opportunityRadar' || v.tab === 'pythonScout' || v.tab === 'externalWebDiscovery'
          ? v.tab
          : 'youtubeSearch';
      return {
        videoId: asStr(v.videoId),
        title: asStr(v.title),
        channel: asStr(v.channel),
        tab,
        views: typeof v.views === 'string' ? v.views : undefined,
        subscribers: typeof v.subscribers === 'string' ? v.subscribers : undefined,
        viewsPerSub: typeof v.viewsPerSub === 'string' ? v.viewsPerSub : undefined,
        publishedAt: typeof v.publishedAt === 'string' ? v.publishedAt : undefined,
        reason: asStr(v.reason),
        url: asStr(v.url),
      };
    });

  const rawChannels = Array.isArray(oldAudit?.acceptedChannels) ? oldAudit.acceptedChannels : [];
  const acceptedChannels = rawChannels
    .map((c) => asObj(c))
    .filter((c): c is Record<string, unknown> => Boolean(c && typeof c.channelId === 'string'))
    .map((c) => ({
      input: asStr(c.input, asStr(c.channelId)),
      channelId: asStr(c.channelId),
      title: asStr(c.title),
      subscribers: typeof c.subscribers === 'number' ? c.subscribers : null,
      medianViews: typeof c.medianViews === 'number' ? c.medianViews : null,
      uploadsPerMonth: typeof c.uploadsPerMonth === 'number' ? c.uploadsPerMonth : null,
      topOutliers: Array.isArray(c.topOutliers)
        ? c.topOutliers.filter((x): x is string => typeof x === 'string')
        : [],
      winningTitleWords: Array.isArray(c.winningTitleWords)
        ? c.winningTitleWords.filter((x): x is string => typeof x === 'string')
        : [],
      reason: asStr(c.reason),
    }));

  const snapshot = parseValidatedSnapshotOrUndefined(obj.researchSnapshot);
  const parsedCosyCodes: CosyVoiceInstructionCode[] = Array.isArray(obj.selectedCosyCodes)
    ? obj.selectedCosyCodes.filter(isCosyVoiceCode)
    : [];

  return {
    topic,
    workflowState: hasRealStage1Proof
      ? snapshot
        ? 'local_research_complete'
        : 'discovery_response_validated'
      : 'idle',
    resolvedPillar:
      obj.resolvedPillar === 'defies_expectations' || obj.resolvedPillar === 'worlds_beyond_earth'
        ? obj.resolvedPillar
        : 'cosmic_mysteries',
    resolvedNarrativeMode:
      obj.resolvedNarrativeMode === 'mechanism_scale' ? 'mechanism_scale' : 'investigation',
    selectedCosyCodes: parsedCosyCodes,
    roundsCompleted: typeof obj.roundsCompleted === 'number' ? obj.roundsCompleted : 1,
    // Legacy entries cannot claim ready/sufficient without passing the current strict gate + Stage-1 proof
    sufficiencyMet: false,
    sufficiencyStatus:
      obj.sufficiencyStatus === 'complete' ||
      obj.sufficiencyStatus === 'sufficient' ||
      obj.sufficiencyStatus === 'partially_sufficient' ||
      obj.sufficiencyStatus === 'incomplete' ||
      obj.sufficiencyStatus === 'skipped' ||
      obj.sufficiencyStatus === 'quota_limited' ||
      obj.sufficiencyStatus === 'unavailable' ||
      obj.sufficiencyStatus === 'failed'
        ? obj.sufficiencyStatus === 'complete' || obj.sufficiencyStatus === 'sufficient'
          ? 'partially_sufficient'
          : obj.sufficiencyStatus
        : 'partially_sufficient',
    sufficiencyReason: asStr(
      obj.sufficiencyReason,
      'منتقل‌شده از نسخه قبلی برنامه — برای اجرای جدید نیاز به پاسخ معتبر مرحله ۱ است.',
    ),
    projectFingerprint: `legacy_${topic
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 24)}`,
    plan,
    audit: {
      acceptedVideos,
      acceptedChannels,
      rejectedItems: [],
      webFindings,
      episodeBrief: parseLegacyEpisodeBrief(oldAudit?.episodeBrief),
      qualityPassed: Boolean(oldAudit?.qualityPassed),
      completenessNoteFa: asStr(oldAudit?.completenessNoteFa),
      refinementNeeded: Boolean(oldAudit?.refinementNeeded),
    },
    researchSnapshot: snapshot,
    externalSources,
    searchQueries: Array.isArray(obj.searchQueries)
      ? obj.searchQueries.filter((x): x is string => typeof x === 'string')
      : [],
    counts: {
      youtubeRaw: typeof oldCounts?.youtubeRaw === 'number' ? oldCounts.youtubeRaw : 0,
      youtubeAccepted:
        typeof oldCounts?.youtubeAccepted === 'number'
          ? oldCounts.youtubeAccepted
          : acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length,
      radarRaw: typeof oldCounts?.radarRaw === 'number' ? oldCounts.radarRaw : 0,
      radarAccepted:
        typeof oldCounts?.radarAccepted === 'number'
          ? oldCounts.radarAccepted
          : acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length,
      pythonRaw: typeof oldCounts?.pythonRaw === 'number' ? oldCounts.pythonRaw : 0,
      pythonAccepted:
        typeof oldCounts?.pythonAccepted === 'number'
          ? oldCounts.pythonAccepted
          : acceptedVideos.filter((v) => v.tab === 'pythonScout').length,
      channelsRaw: typeof oldCounts?.channelsRaw === 'number' ? oldCounts.channelsRaw : 0,
      channelsAccepted:
        typeof oldCounts?.channelsAccepted === 'number'
          ? oldCounts.channelsAccepted
          : acceptedChannels.length,
      webSources: externalSources.length,
      externalSourcesAccepted: externalSources.length,
      invalidRefsRejected: 0,
      localRuns: snapshot ? 1 : 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    warnings: Array.isArray(obj.warnings)
      ? obj.warnings.filter((x): x is string => typeof x === 'string')
      : [],
    completedAt:
      typeof obj.completedAt === 'number'
        ? new Date(obj.completedAt).toISOString()
        : asStr(obj.completedAt, new Date().toISOString()),
  };
}

export function extractLegacyResearchMapFromSection(
  rawSection: unknown,
): Record<string, ExternalResearchSession> {
  const obj = asObj(rawSection);
  if (!obj) return {};
  const legacyMap = asObj(obj.geminiResearchByProject);
  const newMap = asObj(obj.researchSessionsByProject);
  const out: Record<string, ExternalResearchSession> = {};
  if (legacyMap) {
    for (const [projectId, entry] of Object.entries(legacyMap)) {
      const migrated = migrateLegacyResearchEntry(entry);
      if (migrated) out[projectId] = migrated;
    }
  }
  if (newMap) {
    for (const [projectId, entry] of Object.entries(newMap)) {
      const migrated = migrateLegacyResearchEntry(entry);
      if (migrated) out[projectId] = migrated;
    }
  }
  return out;
}
