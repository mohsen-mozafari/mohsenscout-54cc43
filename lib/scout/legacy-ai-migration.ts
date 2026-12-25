import { recordDiagnostic } from './crash-log';
import type {
  CuratedVideoEntry,
  CuratedWebFinding,
  EngineExecutionPlan,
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

function asObj(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function mapLegacyPlanSource(v: unknown): PlanSource {
  if (v === 'external_ai_validated' || v === 'user_override' || v === 'local_default') return v;
  return 'auto';
}

export function migrateLegacyResearchEntry(raw: unknown): ExternalResearchSession | null {
  const obj = asObj(raw);
  if (!obj) return null;
  const topic = asStr(obj.topic).trim();
  if (!topic) return null;

  // Already migrated format
  if (typeof obj.workflowState === 'string' && asObj(obj.plan) && Array.isArray(obj.externalSources)) {
    return obj as unknown as ExternalResearchSession;
  }

  const oldPlan = asObj(obj.lastPlan) ?? asObj(obj.plan);
  const oldYt = asObj(oldPlan?.youtubeSearch);
  const oldRad = asObj(oldPlan?.opportunityRadar);
  const oldPy = asObj(oldPlan?.pythonScout);

  const plan: EngineExecutionPlan = {
    source: mapLegacyPlanSource(oldPlan?.executionSource),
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

  const snapshot = asObj(obj.researchSnapshot) as FourEngineResearchSnapshot | null;

  return {
    topic,
    workflowState: snapshot ? 'curation_response_validated' : 'idle',
    resolvedPillar:
      obj.resolvedPillar === 'defies_expectations' || obj.resolvedPillar === 'worlds_beyond_earth'
        ? obj.resolvedPillar
        : 'cosmic_mysteries',
    resolvedNarrativeMode:
      obj.resolvedNarrativeMode === 'mechanism_scale' ? 'mechanism_scale' : 'investigation',
    selectedCosyCodes: Array.isArray(obj.selectedCosyCodes)
      ? (obj.selectedCosyCodes as ExternalResearchSession['selectedCosyCodes'])
      : [],
    roundsCompleted: typeof obj.roundsCompleted === 'number' ? obj.roundsCompleted : 1,
    sufficiencyMet: Boolean(obj.sufficiencyMet),
    sufficiencyStatus:
      obj.sufficiencyStatus === 'complete' ||
      obj.sufficiencyStatus === 'sufficient' ||
      obj.sufficiencyStatus === 'partially_sufficient' ||
      obj.sufficiencyStatus === 'incomplete' ||
      obj.sufficiencyStatus === 'skipped' ||
      obj.sufficiencyStatus === 'quota_limited' ||
      obj.sufficiencyStatus === 'unavailable' ||
      obj.sufficiencyStatus === 'failed'
        ? obj.sufficiencyStatus
        : 'partially_sufficient',
    sufficiencyReason: asStr(obj.sufficiencyReason, 'منتقل‌شده از نسخه قبلی برنامه.'),
    projectFingerprint: `legacy_${topic.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 24)}`,
    plan,
    audit: {
      acceptedVideos,
      acceptedChannels,
      rejectedItems: [],
      webFindings,
      episodeBrief: asObj(oldAudit?.episodeBrief) as unknown as ExternalResearchSession['audit']['episodeBrief'],
      qualityPassed: Boolean(oldAudit?.qualityPassed),
      completenessNoteFa: asStr(oldAudit?.completenessNoteFa),
      refinementNeeded: Boolean(oldAudit?.refinementNeeded),
    },
    researchSnapshot: snapshot ?? undefined,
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
