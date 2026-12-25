import {
  buildOptimizedChannelIdentityMasterText,
  COSYVOICE_META,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  type ChannelPillarId,
  type NarrativeModeId,
  type ProductionLevelId,
} from './channel-blueprint';
import { formatFourEngineSnapshotForExternalAi } from './four-engine-research';
import type { ScriptAuditReport } from './humanizer-audit';
import {
  ENGINE_CATALOG_VERSION,
  formatEngineCatalogForPackage,
  RESEARCH_PACKAGE_SCHEMA_VERSION,
  RESEARCH_PACKAGE_VERSION,
} from './research-engine-catalog';
import type {
  EngineExecutionPlan,
  ExternalPackageStage,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
  ResearchPackageMetadata,
} from './research-types';

/**
 * Generates self-contained, provider-neutral UTF-8 research packages that the user
 * can hand to ANY external AI tool (no API keys, no hidden chat memory assumptions,
 * and zero artificial record truncation on manual exports).
 */

export const PACKAGE_TYPE_REQUEST = 'mohsen-scout-external-ai-request';
export const PACKAGE_TYPE_RESPONSE = 'mohsen-scout-external-ai-response';
export const APP_VERSION_LABEL = '1.0.8';

export interface GeneratedExternalPackage {
  fileName: string;
  mimeType: 'text/plain;charset=utf-8';
  content: string;
  metadata: ResearchPackageMetadata;
}

export function generateRequestId(stage: ExternalPackageStage, roundIndex = 1): string {
  const prefix =
    stage === 'discovery'
      ? 'disc'
      : stage === 'curation'
        ? 'cur'
        : stage === 'followup'
          ? 'fup'
          : 'aud';
  const ts = Date.now().toString(36);
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_r${roundIndex}_${ts}_${rand}`;
}

export function computeProjectFingerprint(params: {
  projectId: string;
  topic: string;
  mode?: string;
  workflow?: string;
}): string {
  const raw = `${params.projectId.trim()}|${params.topic.trim().toLowerCase()}|${params.mode ?? 'long'}|${params.workflow ?? 'single'}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

function buildSafeSettingsObject(prefs: ProjectStudioPrefs | undefined, fallbackTopic: string) {
  return {
    topic: fallbackTopic,
    mode: prefs?.mode ?? 'long',
    workflow: prefs?.workflow ?? 'single',
    tone: prefs?.tone ?? 'scientific',
    audienceDepth: prefs?.audienceDepth ?? 'broad',
    targetLength:
      prefs?.mode === 'short' ? (prefs?.shortLength ?? '45-60s') : (prefs?.longLength ?? '12-15m'),
    pillar: prefs?.pillar ?? 'auto',
    narrativeMode: prefs?.narrativeMode ?? 'auto',
    productionLevel: prefs?.productionLevel ?? 'standard',
    requireWebVerification: prefs?.requireWebVerification !== false,
    includeChannelIdentity: prefs?.includeChannelIdentity !== false,
    includeCosyVoicePlan: prefs?.includeCosyVoicePlan !== false,
    persianStyle: prefs?.persianStyle ?? 'natural',
    customFocus: prefs?.customFocus ?? '',
    selectedAngle: prefs?.selectedAngle ?? '',
  };
}

function buildFullIdentitySection(prefs?: ProjectStudioPrefs): string {
  const pillar: ChannelPillarId = prefs?.pillar ?? 'auto';
  const narrativeMode: NarrativeModeId = prefs?.narrativeMode ?? 'auto';
  const productionLevel: ProductionLevelId = prefs?.productionLevel ?? 'standard';
  const resolvedPillar = pillar === 'auto' ? 'cosmic_mysteries' : pillar;
  const resolvedNarrative = narrativeMode === 'auto' ? 'investigation' : narrativeMode;
  return [
    '## Channel Identity Reference (V2.1)',
    buildOptimizedChannelIdentityMasterText({
      pillar: resolvedPillar,
      narrativeMode: resolvedNarrative,
      productionLevel,
    }),
    '',
    `Active Pillar Context: ${getChannelPillarMeta(resolvedPillar).enLabel} | Narrative: ${getNarrativeModeMeta(resolvedNarrative).enLabel} | Production Level: ${getProductionLevelMeta(productionLevel).enLabel}`,
    `Downstream Audio Note: Final production uses CosyVoice 3 (${COSYVOICE_META.version}, A-Q directives). During research stages (discovery/curation/followup), do NOT write the final script or alter voice instructions.`,
  ].join('\n');
}

function sanitizeFileSlug(topic: string): string {
  return (
    topic
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 36) || 'research'
  );
}

function utf8ByteSize(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).length;
  }
  return Buffer.byteLength(text, 'utf8');
}

function countSnapshotRecords(snapshot?: FourEngineResearchSnapshot): number {
  if (!snapshot) return 0;
  return (
    snapshot.youtubeSearch.records.length +
    snapshot.opportunityRadar.records.length +
    snapshot.pythonScout.records.length +
    snapshot.channelAnalyzer.channels.length
  );
}

function buildHeaderEnvelope(params: {
  requestId: string;
  projectFingerprint: string;
  stage: ExternalPackageStage;
  roundIndex: number;
  createdAt: string;
  topic: string;
  settings: Record<string, unknown>;
  parentRequestId?: string;
}) {
  return {
    packageType: PACKAGE_TYPE_REQUEST,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    packageVersion: RESEARCH_PACKAGE_VERSION,
    requestId: params.requestId,
    projectFingerprint: params.projectFingerprint,
    stage: params.stage,
    roundIndex: params.roundIndex,
    ...(params.parentRequestId ? { parentRequestId: params.parentRequestId } : {}),
    createdAt: params.createdAt,
    appVersion: APP_VERSION_LABEL,
    channelIdentityVersion: 'V2.1',
    engineCatalogVersion: ENGINE_CATALOG_VERSION,
    topic: params.topic,
    settings: params.settings,
  };
}

/**
 * Stage A — Discovery & Query Planning Package.
 */
export function buildDiscoveryRequestPackage(params: {
  projectId: string;
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  hardConstraints?: Record<string, unknown>;
  roundIndex?: number;
  isAndroid?: boolean;
  hasYouTubeApiKey?: boolean;
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = params.roundIndex ?? 1;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = generateRequestId('discovery', roundIndex);
  const projectFingerprint = computeProjectFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    mode: params.prefs?.mode,
    workflow: params.prefs?.workflow,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    stage: 'discovery',
    roundIndex,
    createdAt,
    topic: params.topic,
    settings,
  });

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'discovery',
    roundIndex,
    topicInterpretation: 'Explain how the topic maps to Space Science Entertainment.',
    disambiguationNotes: 'Identify homonyms/non-science traps to avoid.',
    opportunityHypothesis: 'Why this topic can earn high retention and strong views/sub.',
    rationaleFa: 'توضیح کوتاه فارسی درباره منطق انتخاب کوئری‌ها',
    youtubeSearch: {
      query: 'evergreen benchmark science query',
      order: 'relevance',
      duration:
        params.prefs?.mode === 'short'
          ? 'short'
          : params.prefs?.longLength === '18-25m'
            ? 'any'
            : 'medium',
      days: 0,
      count: 30,
      language: 'en',
      region: '',
      definition: 'any',
      caption: 'any',
      eventType: 'any',
    },
    opportunityRadar: {
      query: 'niche breakout discovery query',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: Boolean(params.isAndroid),
      topic: params.topic,
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: [],
    videoIntelEnabled: false,
    videoIntelMaxVideos: 0,
    externalWebResearchQueries: [],
    warnings: [],
    limitations: [],
  };

  const content = [
    '# MOHSEN SCOUT — Stage A: External Discovery & Query Plan Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED REQUEST.**',
    '> Do NOT assume prior chat memory. Space News and YouTube News tabs are permanently excluded.',
    '> Return ONLY a valid JSON object matching the schema at the bottom (no invented video/channel IDs).',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Topic & User Brief',
    `- **Topic**: ${params.topic}`,
    params.brief ? `- **Brief**: ${params.brief}` : '- **Brief**: (none provided)',
    `- **Device**: ${params.isAndroid ? 'Android (Python Scout supported)' : 'Web (Python Scout unavailable)'}`,
    `- **YouTube Data API Key Configured**: ${params.hasYouTubeApiKey === false ? 'No' : 'Yes'}`,
    params.hardConstraints
      ? `- **Hard Constraints**: \`${JSON.stringify(params.hardConstraints)}\``
      : '',
    '',
    buildFullIdentitySection(params.prefs),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Required Instructions',
    '1. Design crisp, disambiguated English search queries tailored to this exact topic.',
    '2. Keep `youtubeSearch` aimed at benchmark coverage and `opportunityRadar` aimed at outlier/breakout potential.',
    '3. Only set `channelAnalyzerTargets` to real UC... channel IDs, `@handles`, or YouTube channel URLs you are confident exist (leave empty if unsure — the app discovers top channels from real local results automatically).',
    '4. Copy `requestId`, `projectFingerprint`, `stage`, and `schemaVersion` verbatim into your JSON reply.',
    '',
    '## Required Response JSON Contract',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return {
    fileName: `mohsen-scout-discovery-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content,
    metadata: {
      requestId,
      projectFingerprint,
      stage: 'discovery',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(content),
    },
  };
}

/**
 * Stage B — Curation, Cross-Engine Audit & Web Verification Package.
 * Contains ALL collected engine records verbatim (zero artificial record truncation).
 */
export function buildCurationRequestPackage(params: {
  projectId: string;
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  plan?: EngineExecutionPlan;
  snapshot: FourEngineResearchSnapshot;
  roundIndex?: number;
  parentRequestId?: string;
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = params.roundIndex ?? 1;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = generateRequestId('curation', roundIndex);
  const projectFingerprint = computeProjectFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    mode: params.prefs?.mode,
    workflow: params.prefs?.workflow,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    stage: 'curation',
    roundIndex,
    parentRequestId: params.parentRequestId,
    createdAt,
    topic: params.topic,
    settings,
  });

  const recordCount = countSnapshotRecords(params.snapshot);

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'curation',
    roundIndex,
    engineCoverage: [
      { engineId: 'youtubeSearch', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
      { engineId: 'opportunityRadar', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
      { engineId: 'pythonScout', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
      { engineId: 'channelAnalyzer', receivedCount: 0, relevantCount: 0, rejectedCount: 0, note: '' },
    ],
    selectedRecords: [
      {
        engineId: 'youtubeSearch',
        recordId: 'COPY_EXACT_VIDEO_ID_FROM_SNAPSHOT',
        role: 'benchmark',
        reason: 'Why this record matters',
      },
    ],
    rejectedRecords: [],
    crossEngineInsights: [],
    channelInsights: [],
    externalSources: [
      {
        title: 'Primary source title',
        url: 'https://science.nasa.gov/...',
        publisher: 'NASA',
        sourceType: 'institutional',
        publishedAt: '2026-01-01',
        snippet: 'Exact verified fact',
        epistemicStatus: 'measured',
        isPreprint: false,
        peerReviewed: false,
      },
    ],
    factClaims: [
      {
        claim: 'Specific factual claim',
        epistemicStatus: 'measured',
        evidenceRefs: ['https://science.nasa.gov/...'],
        caveats: '',
      },
    ],
    candidateAngles: [],
    titleAndHookSignals: [],
    scienceGaps: [],
    productionResearchNeeds: [],
    missingRequirements: [],
    episodeBrief: {
      unfairAdvantageAngle: '',
      keyPhysicalMechanisms: [],
      commonMisconceptions: [],
      openQuestions: [],
      recommendedTitles: [],
      recommendedHooks: [],
      seoPrimaryKeywords: [],
      disambiguatedSearchQueries: [],
      persianSummaryFa: '',
    },
    qualityPassed: false,
    refinementNeeded: false,
    completenessNoteFa: 'جمع‌بندی کوتاه فارسی درباره کفایت داده‌ها',
  };

  const content = [
    '# MOHSEN SCOUT — Stage B: Curation, Audit & External Web Research Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED REQUEST.**',
    '> All local engine records are included verbatim below. Do NOT fabricate or modify any internal videoId/channelId.',
    '> Any external web sources you return will be labeled `ai_reported_unverified` in the app until independently checked.',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Topic & Brief',
    `- **Topic**: ${params.topic}`,
    params.brief ? `- **Brief**: ${params.brief}` : '- **Brief**: (none provided)',
    `- **Total Engine Records Included**: ${recordCount} (full snapshot, zero artificial truncation)`,
    params.plan?.rationaleFa ? `- **Prior Plan Note**: ${params.plan.rationaleFa}` : '',
    '',
    buildFullIdentitySection(params.prefs),
    '',
    '## Complete Local Four-Engine Research Snapshot',
    formatFourEngineSnapshotForExternalAi(params.snapshot),
    '',
    '## Curation & Verification Rules',
    '1. Reference ONLY real `videoId` / `channelId` / Python IDs present in the snapshot above. Unknown IDs are rejected by the app.',
    '2. Mark preprints (arXiv, bioRxiv, etc.) accurately with `isPreprint: true` and `peerReviewed: false`.',
    '3. Supply only real `http://` or `https://` URLs. Never output script/data URLs.',
    '4. Copy `requestId`, `projectFingerprint`, `stage`, and `schemaVersion` verbatim.',
    '',
    '## Required Response JSON Contract',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return {
    fileName: `mohsen-scout-curation-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content,
    metadata: {
      requestId,
      projectFingerprint,
      stage: 'curation',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(content),
      recordCount,
      parentRequestId: params.parentRequestId,
    },
  };
}

/**
 * Targeted Follow-up Package for closing specific verified gaps.
 */
export function buildFollowupRequestPackage(params: {
  projectId: string;
  topic: string;
  prefs?: ProjectStudioPrefs;
  session: ExternalResearchSession;
  gaps: readonly string[];
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = (params.session.roundsCompleted || 1) + 1;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = generateRequestId('followup', roundIndex);
  const projectFingerprint = computeProjectFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    mode: params.prefs?.mode,
    workflow: params.prefs?.workflow,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    stage: 'followup',
    roundIndex,
    parentRequestId: params.session.activeRequestId,
    createdAt,
    topic: params.topic,
    settings,
  });

  const existingIds = {
    youtubeVideoIds:
      params.session.researchSnapshot?.youtubeSearch.records.map((r) => r.videoId) ?? [],
    radarVideoIds:
      params.session.researchSnapshot?.opportunityRadar.records.map((r) => r.videoId) ?? [],
    channelIds:
      params.session.researchSnapshot?.channelAnalyzer.channels.map((c) => c.channelId) ?? [],
    externalUrls: params.session.externalSources.map((s) => s.url),
  };

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'followup',
    roundIndex,
    rationaleFa: 'پیشنهاد تکمیلی برای پر کردن شکاف‌های مشخص‌شده',
    youtubeSearch: {
      query: '',
      order: 'relevance',
      duration: 'any',
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: '',
      order: 'relevance',
      duration: 'any',
      days: 730,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: '',
      since: 'any',
      length: 'any',
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: [],
    externalSources: [],
    warnings: [],
    completenessNoteFa: '',
  };

  const content = [
    '# MOHSEN SCOUT — Targeted Follow-up Research Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED REQUEST.** Prior evidence is preserved in the app; focus specifically on closing the gaps listed below without repeating already-collected records.',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Specific Gaps to Close',
    ...params.gaps.map((g) => `- ${g}`),
    '',
    buildFullIdentitySection(params.prefs),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Already Collected IDs & URLs (Avoid Duplicating)',
    '```json',
    JSON.stringify(existingIds, null, 2),
    '```',
    '',
    '## Required Response JSON Contract',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ].join('\n');

  return {
    fileName: `mohsen-scout-followup-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content,
    metadata: {
      requestId,
      projectFingerprint,
      stage: 'followup',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(content),
      recordCount: countSnapshotRecords(params.session.researchSnapshot),
      parentRequestId: params.session.activeRequestId,
    },
  };
}

/**
 * External AI Script Audit Package (zero API calls — user exports and imports review JSON).
 */
export function buildScriptAuditRequestPackage(params: {
  projectId: string;
  topic: string;
  scriptText: string;
  localAudit: ScriptAuditReport;
  prefs?: ProjectStudioPrefs;
  keyFacts?: readonly string[];
  verifiedUrls?: readonly string[];
  createdAt?: string;
}): GeneratedExternalPackage {
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = generateRequestId('script_audit', 1);
  const projectFingerprint = computeProjectFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    mode: params.prefs?.mode,
    workflow: params.prefs?.workflow,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    stage: 'script_audit',
    roundIndex: 1,
    createdAt,
    topic: params.topic,
    settings,
  });

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'script_audit',
    overallScore: 0,
    humanScore: 0,
    rhythmScore: 0,
    epistemicScore: 0,
    ttsScore: 0,
    verdictLabelFa: 'ارزیابی کوتاه فارسی',
    summaryFa: 'جمع‌بندی ایرادهای واقعی متن',
    issues: [
      {
        severity: 'warning',
        category: 'rhythm',
        titleFa: 'عنوان کوتاه ایراد',
        detailFa: 'توضیح دقیق فارسی',
        lineOrSegment: '',
        excerpt: '',
        suggestedFix: '',
      },
    ],
    fixPromptEn: 'Exact English rewrite prompt for fixing the detected issues.',
    warnings: [],
  };

  const content = [
    '# MOHSEN SCOUT — External AI Script Audit Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED AUDIT REQUEST.**',
    '> Evaluate human feel, pacing/rhythm, epistemic honesty, and CosyVoice 3 TTS readiness. Return ONLY valid JSON matching the contract below.',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Local Offline Audit Baseline',
    `- **Overall Score**: ${params.localAudit.overallScore}/100`,
    `- **Word Count**: ${params.localAudit.wordCount}`,
    `- **Findings Count**: ${params.localAudit.findings.length}`,
    '',
    params.keyFacts && params.keyFacts.length > 0
      ? `## Reference Facts\n${params.keyFacts.map((f) => `- ${f}`).join('\n')}`
      : '',
    params.verifiedUrls && params.verifiedUrls.length > 0
      ? `## Reference URLs\n${params.verifiedUrls.map((u) => `- ${u}`).join('\n')}`
      : '',
    '## Script to Audit',
    '```text',
    params.scriptText,
    '```',
    '',
    '## Required Response JSON Contract',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line) => line !== '')
    .join('\n');

  return {
    fileName: `mohsen-scout-script-audit-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content,
    metadata: {
      requestId,
      projectFingerprint,
      stage: 'script_audit',
      roundIndex: 1,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(content),
    },
  };
}
