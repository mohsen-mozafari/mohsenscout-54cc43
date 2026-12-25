import {
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  COSYVOICE_META,
  detectChannelPillarDetailed,
  detectNarrativeMode,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  type ChannelPillarId,
  type NarrativeModeId,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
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
  StructuredResearchGap,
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

function resolveIdentityContext(params: {
  prefs?: ProjectStudioPrefs;
  topic?: string;
  brief?: string;
  resolvedPillar?: ResolvedChannelPillarId;
  resolvedNarrativeMode?: ResolvedNarrativeModeId;
}) {
  const pillarSetting: ChannelPillarId = params.prefs?.pillar ?? 'auto';
  const narrativeSetting: NarrativeModeId = params.prefs?.narrativeMode ?? 'auto';
  const productionLevel: ProductionLevelId = params.prefs?.productionLevel ?? 'standard';
  const corpus = [
    params.topic ?? '',
    params.brief ?? '',
    params.prefs?.customFocus ?? '',
    params.prefs?.selectedAngle ?? '',
  ]
    .filter(Boolean)
    .join(' ');
  const detection = detectChannelPillarDetailed(corpus);
  const resolvedPillar: ResolvedChannelPillarId =
    params.resolvedPillar ?? (pillarSetting === 'auto' ? detection.id : pillarSetting);
  const resolvedNarrative: ResolvedNarrativeModeId =
    params.resolvedNarrativeMode ??
    (narrativeSetting === 'auto' ? detectNarrativeMode(corpus, resolvedPillar) : narrativeSetting);

  return {
    resolvedPillar,
    resolvedNarrative,
    productionLevel,
    pillarSetting,
    narrativeSetting,
    detection,
  };
}

function buildFullIdentitySection(params: {
  prefs?: ProjectStudioPrefs;
  topic?: string;
  brief?: string;
  resolvedPillar?: ResolvedChannelPillarId;
  resolvedNarrativeMode?: ResolvedNarrativeModeId;
}): string {
  const resolved = resolveIdentityContext(params);
  const autoNote =
    resolved.pillarSetting === 'auto'
      ? `Auto-detected (${resolved.detection.confidence}${resolved.detection.matchedTerms.length > 0 ? `: ${resolved.detection.matchedTerms.join(', ')}` : ''}${resolved.detection.tied ? ' | tie-resolved' : ''})`
      : 'Manual selection';
  return [
    '## Channel Identity Reference (V2.1)',
    buildOptimizedChannelIdentityMasterText({
      pillar: resolved.resolvedPillar,
      narrativeMode: resolved.resolvedNarrative,
      productionLevel: resolved.productionLevel,
    }),
    '',
    `Active Pillar Context: ${getChannelPillarMeta(resolved.resolvedPillar).enLabel} (${autoNote}) | Narrative: ${getNarrativeModeMeta(resolved.resolvedNarrative).enLabel} | Production Level: ${getProductionLevelMeta(resolved.productionLevel).enLabel}`,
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

function buildSafeCodeFence(text: string, lang = 'text'): string {
  let maxRun = 2;
  const matches = text.match(/`+/g);
  if (matches) {
    for (const m of matches) {
      if (m.length > maxRun) maxRun = m.length;
    }
  }
  const fence = '`'.repeat(maxRun + 1);
  return `${fence}${lang}\n${text}\n${fence}`;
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
    liveYouTubeSearchAvailable: true,
    liveWebSearchAvailable: true,
    topicInterpretation: 'Explain how the topic maps to Space Science Entertainment.',
    disambiguationNotes: 'Identify homonyms/non-science traps to avoid.',
    opportunityHypothesis: 'Why this topic can earn high retention and strong views/sub.',
    rationaleFa: 'توضیح کوتاه فارسی درباره منطق انتخاب کوئری‌ها و پژوهش اولیه',
    youtubeDiscoveryEvidence: [
      {
        title: 'Observed real competitor/benchmark video title',
        url: 'https://www.youtube.com/watch?v=REAL_ID_OR_OMIT_IF_UNSEEN',
        channel: 'Channel Name',
        notes: 'Angle observed during your live search (never invent views or subscribers).',
      },
    ],
    channelCandidates: [
      {
        target: '@ChannelHandleOrUCId',
        title: 'Channel Title',
        rationale: 'Why Channel Analyzer should benchmark this channel',
        confidence: 'high',
      },
    ],
    trendSignals: ['Observed audience question or emerging sub-angle'],
    webDiscoverySignals: [
      {
        title: 'Primary NASA/ESA/Peer-reviewed page',
        url: 'https://science.nasa.gov/...',
        publisher: 'NASA',
        publishedAt: '2026-01-01',
        summary: 'Core physical mechanism or observation found during web discovery',
        caveats: 'Any instrument limit or uncertainty',
      },
    ],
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
    videoIntelEnabled: true,
    videoIntelMaxVideos: 3,
    externalWebResearchQueries: [],
    warnings: [],
    limitations: [],
  };

  const content = [
    '# MOHSEN SCOUT — Stage A: External Discovery & Query Plan Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED REQUEST.**',
    '> Do NOT assume prior chat memory. Space News and YouTube News tabs are permanently excluded.',
    '> Return ONLY a valid JSON object matching the schema at the bottom (no invented video/channel IDs or fake metrics).',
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
    buildFullIdentitySection({
      prefs: params.prefs,
      topic: params.topic,
      brief: params.brief,
    }),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Required Discovery Protocol (Live Research FIRST)',
    '1. If your environment has live web/YouTube search tools, perform LIVE YouTube and primary web research FIRST before finalizing any query or channel target. Set `liveYouTubeSearchAvailable` and `liveWebSearchAvailable` honestly to `true` or `false` (record exact gaps in `limitations`).',
    '2. **ZERO metric fabrication**: NEVER invent, guess, or recall view counts, subscriber counts, publish dates, `UC...` IDs, or `watch?v=` URLs from memory. If not observed live, leave target lists empty or omit unverified URLs.',
    '3. Differentiate the four local engines cleanly:',
    '   - `youtubeSearch`: evergreen / comprehensive competition & benchmark query.',
    '   - `opportunityRadar`: niche breakout / high-viewsPerSub anomaly query (avoid narrow viral-only traps that wipe evergreen context).',
    '   - `pythonScout`: Android Python breakout sweep (`enabled: true` on Android, clean broad noun-phrase `topic`).',
    '   - `channelAnalyzerTargets`: real `UC...`, `@handle`, or channel URLs verified during your live search (or `[]` so local engines surface top channels automatically).',
    '4. Leave `videoIntelEnabled: true` (`videoIntelMaxVideos: 3`) when extracting hooks/chapters/top comments helps differentiation.',
    '5. Copy `packageType`, `schemaVersion`, `requestId`, `projectFingerprint`, `stage`, and `roundIndex` verbatim into your JSON reply.',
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
  const ytCount = params.snapshot.youtubeSearch.records.length;
  const radarCount = params.snapshot.opportunityRadar.records.length;
  const pyCount = params.snapshot.pythonScout.records.length;
  const chCount = params.snapshot.channelAnalyzer.channels.length;

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'curation',
    roundIndex,
    engineCoverage: [
      {
        engineId: 'youtubeSearch',
        receivedCount: ytCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: 'Inspect all YouTube Search records above',
      },
      {
        engineId: 'opportunityRadar',
        receivedCount: radarCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: 'Inspect all Opportunity Radar records above',
      },
      {
        engineId: 'pythonScout',
        receivedCount: pyCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: 'Inspect all Python Scout records above',
      },
      {
        engineId: 'channelAnalyzer',
        receivedCount: chCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: 'Inspect all Channel Analyzer channels/uploads above',
      },
    ],
    selectedRecords: [
      {
        engineId: 'youtubeSearch',
        recordId: 'COPY_EXACT_VIDEO_ID_FROM_SNAPSHOT',
        runId: 'run_1',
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
        eventDate: '2026-01-01',
        doi: '',
        arxivId: '',
        missionId: '',
        snippet: 'Exact verified fact',
        supportsClaim: 'Which mechanism/claim this source anchors',
        caveats: 'Sample size, model dependence, or measurement uncertainty',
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
        confidenceRationale: '',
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
    `- **Total Engine Records Included**: ${recordCount} (YT=${ytCount}, Radar=${radarCount}, Python=${pyCount}, Channels=${chCount} — full snapshot, zero artificial truncation)`,
    params.plan?.rationaleFa ? `- **Prior Plan Note**: ${params.plan.rationaleFa}` : '',
    '',
    buildFullIdentitySection({
      prefs: params.prefs,
      topic: params.topic,
      brief: params.brief,
    }),
    '',
    '## Complete Local Four-Engine Research Snapshot',
    formatFourEngineSnapshotForExternalAi(params.snapshot),
    '',
    '## Curation, Engine Coverage & Web Verification Rules',
    '1. Reference ONLY exact `videoId` / `channelId` / `py_row_#` IDs present in the snapshot above. Unknown IDs are rejected automatically. When multiple runs exist in YouTube Search or Opportunity Radar, include optional `runId` (`run_1`, `run_2`, etc.) if selecting a specific run.',
    `2. **Mandatory \`engineCoverage\`**: Populate all four engines with exact \`receivedCount\` matching the snapshot above (\`youtubeSearch=${ytCount}\`, \`opportunityRadar=${radarCount}\`, \`pythonScout=${pyCount}\`, \`channelAnalyzer=${chCount}\`) and \`relevantCount + rejectedCount <= receivedCount\`.`,
    '3. Conduct real external scientific web verification: prefer primary/institutional/peer-reviewed sources (NASA, ESA, STScI, Nature, Science, ApJ, A&A, MNRAS, arXiv) with real `publishedAt`, `publisher`, and `caveats`. Every `factClaims[].evidenceRefs` entry MUST match a real snapshot ID/URL or a URL included in `externalSources`.',
    '4. Mark preprints (arXiv, bioRxiv, medRxiv) accurately with `isPreprint: true` and `peerReviewed: false`. Supply ONLY real `http://` or `https://` URLs.',
    '5. **Originality / Non-Copying**: Use competitor videos ONLY as structural/title/gap signals. Build an original unfair-advantage narrative arc; NEVER copy or paraphrase competitor scripts.',
    '6. Copy `packageType`, `schemaVersion`, `requestId`, `projectFingerprint`, `stage`, and `roundIndex` verbatim.',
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
  gaps: readonly (string | StructuredResearchGap)[];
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

  const normalizedGaps: Array<{
    gapId: string;
    severity: string;
    category: string;
    targetEngine?: string;
    text: string;
  }> = params.gaps.map((g, idx) =>
    typeof g === 'string'
      ? {
          gapId: `gap_${idx + 1}`,
          severity: 'warning',
          category: 'evidence',
          text: g,
        }
      : {
          gapId: g.gapId,
          severity: g.severity,
          category: g.category,
          targetEngine: g.targetEngine,
          text: `${g.detail}${g.detailFa ? ` (${g.detailFa})` : ''}`,
        },
  );

  const snap = params.session.researchSnapshot;
  const priorEngineState = snap
    ? [
        `- **YouTube Search**: status=${snap.youtubeSearch.status}, records=${snap.youtubeSearch.records.length}, lastQuery="${snap.youtubeSearch.query}"${snap.youtubeSearch.error ? `, error="${snap.youtubeSearch.error}"` : ''}`,
        `- **Opportunity Radar**: status=${snap.opportunityRadar.status}, records=${snap.opportunityRadar.records.length}, lastQuery="${snap.opportunityRadar.query}"${snap.opportunityRadar.error ? `, error="${snap.opportunityRadar.error}"` : ''}`,
        `- **Python Scout**: status=${snap.pythonScout.status}, records=${snap.pythonScout.records.length}, topic="${snap.pythonScout.topic}"${snap.pythonScout.error ? `, error="${snap.pythonScout.error}"` : ''}${snap.pythonScout.skippedReason ? `, skippedReason="${snap.pythonScout.skippedReason}"` : ''}`,
        `- **Channel Analyzer**: status=${snap.channelAnalyzer.status}, channels=${snap.channelAnalyzer.channels.length}, targets=${snap.channelAnalyzer.targetIds.join(', ') || 'none'}${snap.channelAnalyzer.errors.length > 0 ? `, errors="${snap.channelAnalyzer.errors.join(' | ')}"` : ''}`,
      ]
    : ['- **Local Snapshot**: not executed yet.'];

  const queriesTried = params.session.searchQueries.slice(-16);
  const acceptedSummary = [
    ...params.session.audit.acceptedVideos.slice(0, 12).map((v) => `${v.tab}:${v.videoId} "${v.title}"`),
    ...params.session.audit.acceptedChannels.slice(0, 6).map((c) => `ch:${c.channelId} "${c.title}"`),
  ];
  const rejectedSummary = params.session.audit.rejectedItems
    .slice(0, 12)
    .map((r) => `${r.tab}:${r.idOrHandle} — ${r.reason}`);
  const priorExternalSummary = params.session.externalSources.map((s) => ({
    title: s.title,
    url: s.url,
    publisher: s.publisher ?? 'unknown',
    publishedAt: s.publishedAt ?? 'unknown',
    sourceType: s.sourceType ?? 'other',
    isPreprint: Boolean(s.isPreprint),
    caveats: s.caveats ?? '',
  }));

  const existingIds = {
    youtubeVideoIds: snap?.youtubeSearch.records.map((r) => r.videoId) ?? [],
    radarVideoIds: snap?.opportunityRadar.records.map((r) => r.videoId) ?? [],
    channelIds: snap?.channelAnalyzer.channels.map((c) => c.channelId) ?? [],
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
    gapProgress: normalizedGaps.map((g) => ({
      gapId: g.gapId,
      status: 'resolved',
      summary: 'Concrete change / source / query applied for this gap',
      summaryFa: 'توضیح کوتاه فارسی درباره رفع شکاف',
    })),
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
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED REQUEST.** Prior evidence is preserved in the app; focus specifically on closing the gaps listed below without repeating already-collected records or queries. Empty no-op responses are rejected.',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Specific Gaps to Close',
    ...normalizedGaps.map(
      (g) =>
        `- **[\`${g.gapId}\` | ${g.severity.toUpperCase()} | ${g.category}${g.targetEngine ? ` -> ${g.targetEngine}` : ''}]** ${g.text}`,
    ),
    '',
    '## Prior Engine Statuses, Errors & Queries Already Tried',
    ...priorEngineState,
    `- **Prior Search Queries Tried**: ${queriesTried.length > 0 ? queriesTried.join(' | ') : '(none)'}`,
    acceptedSummary.length > 0 ? `- **Already Accepted**: ${acceptedSummary.join(' ; ')}` : '',
    rejectedSummary.length > 0 ? `- **Already Rejected**: ${rejectedSummary.join(' ; ')}` : '',
    params.session.audit.candidateAngles && params.session.audit.candidateAngles.length > 0
      ? `- **Existing Candidate Angles**: ${params.session.audit.candidateAngles.map((a) => a.title).join(' ; ')}`
      : '',
    '',
    priorExternalSummary.length > 0
      ? `## Prior External Web Sources (Keep & Build Upon — Do NOT Duplicate)\n\`\`\`json\n${JSON.stringify(priorExternalSummary, null, 2)}\n\`\`\`\n`
      : '',
    buildFullIdentitySection({
      prefs: params.prefs,
      topic: params.topic,
      resolvedPillar: params.session.resolvedPillar,
      resolvedNarrativeMode: params.session.resolvedNarrativeMode,
    }),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Already Collected IDs & URLs (Avoid Duplicating)',
    '```json',
    JSON.stringify(existingIds, null, 2),
    '```',
    '',
    '## Required Response JSON Contract',
    '> Supply at least one concrete resolution: `gapProgress`, new non-empty engine queries/targets (leave an engine `query: ""` / `enabled: false` if it does not need re-running), or new real dated `externalSources`.',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line) => line !== '')
    .join('\n');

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
  referenceUrls?: readonly string[];
  /** Deprecated alias kept for caller backwards compatibility; treated identically as unverified references. */
  verifiedUrls?: readonly string[];
  scriptVariant?: 'clean_tts' | 'cosyvoice_timed' | 'both';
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

  const resolvedVariant =
    params.scriptVariant ??
    (/^\s*Section:\s*|^\s*Instruction:\s*|^\s*Text to synthesize:/im.test(params.scriptText)
      ? 'cosyvoice_timed'
      : 'clean_tts');
  const combinedRefUrls = Array.from(
    new Set([...(params.referenceUrls ?? []), ...(params.verifiedUrls ?? [])].map((u) => u.trim()).filter(Boolean)),
  );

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

  const variantGuide =
    resolvedVariant === 'clean_tts'
      ? '- **Submitted Script Variant**: `clean_tts` (clean spoken narration ONLY — DO NOT penalize it for lacking `Section:`/`Instruction:` blocks; DO flag markdown, URLs, parentheticals, `[PAUSE]`, or un-speakable symbols/units).'
      : resolvedVariant === 'cosyvoice_timed'
        ? '- **Submitted Script Variant**: `cosyvoice_timed` (production script with `Section:` + `Instruction:` + `Text to synthesize:` blocks — verify each `Instruction:` line matches one CosyVoice A–Q instruction verbatim and flag any unsupported `[PAUSE]` tag inside `Text to synthesize:`).'
        : '- **Submitted Script Variant**: `both` (combined timed CosyVoice production script + clean TTS narration — verify parity between both variants and flag any formatting leakage).';

  const content = [
    '# MOHSEN SCOUT — External AI Script Audit Package',
    '',
    '> **READ THIS FILE AS A COMPLETE, SELF-CONTAINED AUDIT REQUEST.**',
    '> Evaluate human voice, Channel Identity V2.1 alignment, pacing/rhythm, epistemic honesty, and CosyVoice 3 TTS readiness. Return ONLY valid JSON matching the contract below.',
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    buildFullIdentitySection({
      prefs: params.prefs,
      topic: params.topic,
    }),
    '',
    buildOptimizedCosyVoiceMasterText(),
    '',
    '## Script Variant & Local Offline Audit Baseline',
    variantGuide,
    `- **Overall Local Score**: ${params.localAudit.overallScore}/100`,
    `- **Word Count**: ${params.localAudit.wordCount}`,
    `- **Local Findings Count**: ${params.localAudit.findings.length}`,
    '',
    params.keyFacts && params.keyFacts.length > 0
      ? `## Reference Facts (From Project Research Session)\n${params.keyFacts.map((f) => `- ${f}`).join('\n')}`
      : '',
    combinedRefUrls.length > 0
      ? `## Reference URLs (Unverified AI/Local References — Do NOT Treat as Independently Confirmed)\n${combinedRefUrls.map((u) => `- ${u}`).join('\n')}`
      : '',
    '## Script to Audit',
    buildSafeCodeFence(params.scriptText, 'text'),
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

