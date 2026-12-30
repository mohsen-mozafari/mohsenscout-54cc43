import {
  buildCompactChannelIdentityMasterText,
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  COSYVOICE_META,
  ESA_WEBB_LICENSE_GUARD_RE,
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  SENSITIVE_TRAGEDY_GUARD_RE,
  TARGET_WORD_BUDGETS,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
import { buildTopicSemanticProfile } from './research-brain';
import {
  formatFourEngineSnapshotForExternalAi,
  MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL,
} from './four-engine-research';
import {
  ENGINE_CATALOG_VERSION,
  formatEngineCatalogForPackage,
  RESEARCH_PACKAGE_SCHEMA_VERSION,
  RESEARCH_PACKAGE_VERSION,
} from './research-engine-catalog';
import {
  formatClaimEvidenceMatrixForPackage,
  formatCrossEpisodeMemoryForPackage,
  formatHookCommentClustersForPackage,
  formatNegativeConstraintsForPackage,
  type ClaimEvidenceMatrixReport,
  type CrossEpisodeMemoryReport,
  type HookAndCommentClusterReport,
} from './research-intelligence';
import type {
  EngineExecutionPlan,
  ExternalPackageStage,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  NegativeConstraintEntry,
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
export const APP_VERSION_LABEL = '1.0.10';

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

export function computeScriptContentHash(cleanText: string, cosyText = ''): string {
  const normClean = cleanText.replace(/\r\n?/g, '\n').trim();
  const normCosy = cosyText.replace(/\r\n?/g, '\n').trim();
  const raw = `sh1|${normClean.length}:${normClean}|${normCosy.length}:${normCosy}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `sh1_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export const PROJECT_FINGERPRINT_VERSION = 'v2';

export function computeProjectFingerprint(params: {
  projectId: string;
  topic: string;
  brief?: string;
  mode?: string;
  workflow?: string;
  targetLength?: string;
  audienceDepth?: string;
  tone?: string;
  pillar?: string;
  narrativeMode?: string;
  productionLevel?: string;
  customFocus?: string;
  selectedAngle?: string;
  language?: string;
  region?: string;
}): string {
  const canonicalEntries: Array<[string, string]> = [
    ['audienceDepth', (params.audienceDepth ?? 'broad').trim().toLowerCase()],
    ['brief', (params.brief ?? '').trim().toLowerCase().replace(/\s+/g, ' ')],
    ['customFocus', (params.customFocus ?? '').trim().toLowerCase().replace(/\s+/g, ' ')],
    ['language', (params.language ?? 'en').trim().toLowerCase()],
    ['mode', (params.mode ?? 'long').trim().toLowerCase()],
    ['narrativeMode', (params.narrativeMode ?? 'investigation').trim().toLowerCase()],
    ['pillar', (params.pillar ?? 'defies_expectations').trim().toLowerCase()],
    ['productionLevel', (params.productionLevel ?? 'standard').trim().toLowerCase()],
    ['projectId', params.projectId.trim()],
    ['region', (params.region ?? '').trim().toUpperCase()],
    ['selectedAngle', (params.selectedAngle ?? '').trim().toLowerCase().replace(/\s+/g, ' ')],
    ['targetLength', (params.targetLength ?? '').trim().toLowerCase()],
    ['tone', (params.tone ?? 'casual').trim().toLowerCase()],
    ['topic', params.topic.trim().toLowerCase().replace(/\s+/g, ' ')],
    ['workflow', (params.workflow ?? 'single').trim().toLowerCase()],
  ];
  const raw = `${PROJECT_FINGERPRINT_VERSION}|${JSON.stringify(canonicalEntries)}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp_${PROJECT_FINGERPRINT_VERSION}_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeProjectFingerprintFromPrefs(params: {
  projectId: string;
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  language?: string;
  region?: string;
}): string {
  const mode = params.prefs?.mode ?? 'long';
  const targetLength =
    mode === 'short'
      ? (params.prefs?.shortLength ?? '45-60s')
      : (params.prefs?.longLength ?? '12-15m');
  return computeProjectFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    mode,
    workflow: params.prefs?.workflow ?? 'single',
    targetLength,
    audienceDepth: params.prefs?.audienceDepth ?? 'broad',
    tone: params.prefs?.tone ?? 'casual',
    pillar: params.prefs?.pillar ?? 'defies_expectations',
    narrativeMode: params.prefs?.narrativeMode ?? 'investigation',
    productionLevel: params.prefs?.productionLevel ?? 'standard',
    customFocus: params.prefs?.customFocus ?? '',
    selectedAngle: params.prefs?.selectedAngle ?? '',
    language: params.language ?? 'en',
    region: params.region ?? '',
  });
}

export const RESEARCH_FINGERPRINT_VERSION = 'r1';

/**
 * Computes a stable fingerprint for **research identity only** (independent of
 * script-writing preferences such as workflow single/phase1/phase2, tone,
 * selectedAngle, customFocus, persianStyle, pillar, or narrativeMode).
 */
export function computeResearchIdentityFingerprint(params: {
  projectId: string;
  topic: string;
  brief?: string;
  language?: string;
  region?: string;
  mode?: string;
}): string {
  const canonicalEntries: Array<[string, string]> = [
    ['brief', (params.brief ?? '').trim().toLowerCase().replace(/\s+/g, ' ')],
    ['language', (params.language ?? 'en').trim().toLowerCase()],
    ['mode', (params.mode ?? 'long').trim().toLowerCase()],
    ['projectId', params.projectId.trim()],
    ['region', (params.region ?? '').trim().toUpperCase()],
    ['topic', params.topic.trim().toLowerCase().replace(/\s+/g, ' ')],
  ];
  const raw = `${RESEARCH_FINGERPRINT_VERSION}|${JSON.stringify(canonicalEntries)}`;
  let hash = 2166136261;
  for (let i = 0; i < raw.length; i += 1) {
    hash ^= raw.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `fp_${RESEARCH_FINGERPRINT_VERSION}_${(hash >>> 0).toString(16).padStart(8, '0')}`;
}

export function computeResearchIdentityFingerprintFromPrefs(params: {
  projectId: string;
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  language?: string;
  region?: string;
}): string {
  return computeResearchIdentityFingerprint({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    mode: params.prefs?.mode ?? 'long',
    language: params.language ?? 'en',
    region: params.region ?? '',
  });
}

/**
 * Monotonic follow-up round index: 0/1 -> 2, 2 -> 3, etc.
 */
export function computeNextFollowupRoundIndex(roundsCompleted?: number | null): number {
  const completed =
    typeof roundsCompleted === 'number' && Number.isFinite(roundsCompleted)
      ? Math.max(0, Math.floor(roundsCompleted))
      : 0;
  return Math.max(2, completed + 1);
}

function sanitizeFieldForEnglishPackage(raw: string | undefined, fallbackLabel: string): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return '';
  if (!PERSIAN_SCRIPT_RE.test(trimmed)) return trimmed;
  const enSummary = summarizeTextForEnglishPackage(trimmed, 240);
  if (enSummary) return `${enSummary} [${fallbackLabel}]`;
  const semantic = buildTopicSemanticProfile(trimmed);
  if (semantic.mappedConcepts.length > 0) {
    return `${semantic.mappedConcepts.slice(0, 4).join(', ')} [Mapped domain concepts — ${fallbackLabel}]`;
  }
  return `[${fallbackLabel}]`;
}

function sanitizeBriefForEnglishPackage(raw: string | undefined): string {
  const trimmed = raw?.trim() ?? '';
  if (!trimmed) return '(none provided)';
  if (!PERSIAN_SCRIPT_RE.test(trimmed)) return trimmed;
  const enSummary = summarizeTextForEnglishPackage(trimmed, 360);
  if (enSummary) {
    return `${enSummary} [Non-English creator brief filtered for English-only package]`;
  }
  const semantic = buildTopicSemanticProfile(trimmed);
  if (semantic.mappedConcepts.length > 0) {
    return `${semantic.mappedConcepts.slice(0, 5).join(', ')} [Non-English creator brief translated to English concepts only]`;
  }
  return '[Non-English creator brief provided — omitted for English-only package]';
}

function buildSafeSettingsObject(
  prefs: ProjectStudioPrefs | undefined,
  fallbackTopic: string,
  resolvedIdentity?: {
    resolvedPillar: ResolvedChannelPillarId;
    resolvedNarrative: ResolvedNarrativeModeId;
    productionLevel: ProductionLevelId;
  },
) {
  const mode = prefs?.mode ?? 'long';
  const includeTargetLength = mode !== 'titles' && mode !== 'audit';
  return {
    topic: sanitizeFieldForEnglishPackage(
      fallbackTopic,
      'Non-English topic omitted — English topic required',
    ),
    mode,
    workflow: prefs?.workflow ?? 'single',
    tone: prefs?.tone ?? 'casual',
    audienceDepth: prefs?.audienceDepth ?? 'broad',
    ...(includeTargetLength
      ? {
          targetLength:
            mode === 'short' ? (prefs?.shortLength ?? '45-60s') : (prefs?.longLength ?? '12-15m'),
        }
      : {}),
    pillar:
      resolvedIdentity?.resolvedPillar ??
      ((prefs?.pillar as string | undefined) !== 'auto' ? prefs?.pillar : undefined) ??
      'defies_expectations',
    narrativeMode:
      resolvedIdentity?.resolvedNarrative ??
      ((prefs?.narrativeMode as string | undefined) !== 'auto'
        ? prefs?.narrativeMode
        : undefined) ??
      'investigation',
    productionLevel:
      resolvedIdentity?.productionLevel ??
      ((prefs?.productionLevel as string | undefined) !== 'auto'
        ? prefs?.productionLevel
        : undefined) ??
      'standard',
    channelIdentityPolicy: 'V2.1_always_injected',
    webVerificationPolicy: 'mandatory',
    persianStyle: prefs?.persianStyle ?? 'natural',
    customFocus: sanitizeFieldForEnglishPackage(
      prefs?.customFocus,
      'Non-English customFocus omitted',
    ),
    selectedAngle: sanitizeFieldForEnglishPackage(
      prefs?.selectedAngle,
      'Non-English selectedAngle omitted',
    ),
  };
}

const DISCOVERY_UPDATE_SIGNAL_RE =
  /\b(breaking|just discovered|new discovery|newly discovered|announced|announcement|press release|preprint|arxiv|alert|rapid response|this week|yesterday|today)\b/i;

function resolveIdentityContext(params: {
  prefs?: ProjectStudioPrefs;
  topic?: string;
  brief?: string;
  resolvedPillar?: ResolvedChannelPillarId;
  resolvedNarrativeMode?: ResolvedNarrativeModeId;
  resolvedProductionLevel?: ProductionLevelId;
}) {
  const rawPillar = params.prefs?.pillar as string | undefined;
  const rawNarrative = params.prefs?.narrativeMode as string | undefined;
  const rawProd = params.prefs?.productionLevel as string | undefined;

  const resolvedPillar: ResolvedChannelPillarId =
    params.resolvedPillar ??
    (rawPillar === 'defies_expectations' ||
    rawPillar === 'worlds_beyond_earth' ||
    rawPillar === 'cosmic_mysteries'
      ? rawPillar
      : 'defies_expectations');
  const resolvedNarrative: ResolvedNarrativeModeId =
    params.resolvedNarrativeMode ??
    (rawNarrative === 'investigation' || rawNarrative === 'mechanism_scale'
      ? rawNarrative
      : 'investigation');
  const inferredAutoProductionLevel: ProductionLevelId =
    rawProd === 'auto' &&
    DISCOVERY_UPDATE_SIGNAL_RE.test(`${params.topic ?? ''} ${params.brief ?? ''}`)
      ? 'discovery_update'
      : 'standard';
  const productionLevel: ProductionLevelId =
    params.resolvedProductionLevel ??
    (rawProd === 'standard' || rawProd === 'signature' || rawProd === 'discovery_update'
      ? rawProd
      : inferredAutoProductionLevel);

  return {
    resolvedPillar,
    resolvedNarrative,
    productionLevel,
  };
}

function buildFullIdentitySection(params: {
  prefs?: ProjectStudioPrefs;
  resolvedPillar?: ResolvedChannelPillarId;
  resolvedNarrativeMode?: ResolvedNarrativeModeId;
  resolvedProductionLevel?: ProductionLevelId;
  stageRole?: 'discovery' | 'script_audit';
}): string {
  const resolved = resolveIdentityContext(params);
  const stageRole = params.stageRole ?? 'discovery';
  return [
    '## Channel Identity Reference (V2.1)',
    buildOptimizedChannelIdentityMasterText({
      pillar: resolved.resolvedPillar,
      narrativeMode: resolved.resolvedNarrative,
      productionLevel: resolved.productionLevel,
    }),
    '',
    `Active Creator Brief: Pillar=${getChannelPillarMeta(resolved.resolvedPillar).enLabel} | Narrative=${getNarrativeModeMeta(resolved.resolvedNarrative).enLabel} | Production Level=${getProductionLevelMeta(resolved.productionLevel).enLabel}`,
    stageRole === 'script_audit'
      ? `Audit Scope Note: Script is already drafted for final QC — enforce full Channel Identity V2.1 and CosyVoice 3 (${COSYVOICE_META.version}, A-Q verbatim parity, ZERO [PAUSE], zero dry wit on tragedy).`
      : `Downstream Audio Note: Final script production uses CosyVoice 3 (${COSYVOICE_META.version}, A-Q directives). During discovery, do NOT write final scripts or modify voice instructions.`,
  ].join('\n');
}

function buildTargetedIdentitySection(params: {
  prefs?: ProjectStudioPrefs;
  resolvedPillar?: ResolvedChannelPillarId;
  resolvedNarrativeMode?: ResolvedNarrativeModeId;
  resolvedProductionLevel?: ProductionLevelId;
  stageLabel: 'Stage B Curation' | 'Stage C Follow-up';
}): string {
  const resolved = resolveIdentityContext(params);
  return [
    `## Focused Channel Identity Anchor (V2.1 — ${params.stageLabel})`,
    buildCompactChannelIdentityMasterText({
      pillar: resolved.resolvedPillar,
      narrativeMode: resolved.resolvedNarrative,
      productionLevel: resolved.productionLevel,
    }),
  ].join('\n');
}

const PERSIAN_SCRIPT_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const PERSIAN_SCRIPT_STRIP_RE = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

function englishOnlyText(text: string | undefined): string {
  if (!text) return '';
  const trimmed = text.trim();
  if (!trimmed || PERSIAN_SCRIPT_RE.test(trimmed)) return '';
  return trimmed;
}

/**
 * Final JSON-safe English-only exit gate for Stage A/B/C packages:
 * strips any accidental Persian/Arabic-script characters without injecting
 * unescaped double quotes or dropping JSON structural lines.
 */
function enforceEnglishOnlyPackageBoundary(text: string): string {
  if (!PERSIAN_SCRIPT_RE.test(text)) return text;
  return text
    .split('\n')
    .map((line) => {
      if (!PERSIAN_SCRIPT_RE.test(line)) return line;
      return line
        .replace(PERSIAN_SCRIPT_STRIP_RE, ' ')
        .replace(/[«»]/g, "'")
        .replace(/[ \t]{2,}/g, ' ')
        .trimEnd();
    })
    .join('\n');
}

export function summarizeTextForEnglishPackage(raw?: string, maxLen = 280): string {
  if (!raw) return '';
  const cleaned = raw.replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  if (!PERSIAN_SCRIPT_RE.test(cleaned)) {
    return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1)}…` : cleaned;
  }
  const latinParts = cleaned.match(/[A-Za-z0-9][A-Za-z0-9\-_.:/()'"]*/g);
  if (latinParts && latinParts.length > 0) {
    const joined = latinParts.join(' ');
    return joined.length > maxLen ? `${joined.slice(0, maxLen - 1)}…` : joined;
  }
  return '';
}

export interface CreatorSeedReference {
  kind: 'article' | 'video';
  id: string;
  title: string;
  sourceOrChannel: string;
  url?: string;
  tag?: string;
  note?: string;
  excerpt?: string;
  timestampNotes?: string[];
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
    (snapshot.youtubeSearch?.records?.length ?? 0) +
    (snapshot.opportunityRadar?.records?.length ?? 0) +
    (snapshot.pythonScout?.records?.length ?? 0) +
    (snapshot.channelAnalyzer?.channels?.length ?? 0)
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
  researchFingerprint?: string;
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
    ...(params.researchFingerprint ? { researchFingerprint: params.researchFingerprint } : {}),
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

function buildJsonDeliverableInstructions(jsonFileName: string): string {
  return [
    '## Required Deliverable Format (ONE Downloadable `.json` File)',
    `- **Primary deliverable**: Generate and attach **EXACTLY ONE downloadable UTF-8 JSON file** named \`${jsonFileName}\` containing the complete, valid JSON response object matching the contract below.`,
    '- **Chat reply rule**: Do NOT dump the entire JSON body as prose in chat when file download is supported. Write ONLY 2–3 concise English status lines confirming the file is ready (plus any key gap or limitation).',
    '- **Fallback ONLY if your platform cannot attach downloadable files**: Output a SINGLE raw ```` ```json ```` code block with valid JSON — **ZERO prose inside the block** and **ZERO Markdown backslash escapes** (never write `\\[`, `\\]`, `\\{`, `\\}`, or `\\_`).',
    '- Validate JSON syntax mentally before delivery (matching braces/brackets, double quotes around keys/strings, no trailing commas, no truncation).',
  ].join('\n');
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
  creatorSeedReferences?: readonly CreatorSeedReference[];
  roundIndex?: number;
  isAndroid?: boolean;
  hasYouTubeApiKey?: boolean;
  previousEpisodes?: CrossEpisodeMemoryReport | null;
  useResearchIdentityFingerprint?: boolean;
  requestId?: string;
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = params.roundIndex ?? 1;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = params.requestId?.trim() || generateRequestId('discovery', roundIndex);
  const researchFingerprint = computeResearchIdentityFingerprintFromPrefs({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    prefs: params.prefs,
  });
  const projectFingerprint = params.useResearchIdentityFingerprint
    ? researchFingerprint
    : computeProjectFingerprintFromPrefs({
        projectId: params.projectId,
        topic: params.topic,
        brief: params.brief,
        prefs: params.prefs,
      });
  const resolvedIdentity = resolveIdentityContext({
    prefs: params.prefs,
    topic: params.topic,
    brief: params.brief,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic, resolvedIdentity);
  const safeTopic = sanitizeFieldForEnglishPackage(
    params.topic,
    'Non-English topic omitted — English topic required',
  );
  const safeBrief = sanitizeBriefForEnglishPackage(params.brief);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    researchFingerprint,
    stage: 'discovery',
    roundIndex,
    createdAt,
    topic: safeTopic,
    settings,
  });

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'discovery',
    roundIndex,
    liveYouTubeSearchAvailable: false,
    liveWebSearchAvailable: false,
    topicInterpretation: '',
    disambiguationNotes: '',
    opportunityHypothesis: '',
    rationale: '',
    youtubeDiscoveryEvidence: [],
    channelCandidates: [],
    trendSignals: [],
    webDiscoverySignals: [],
    youtubeSearch: {
      query: '',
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
      query: '',
      order: 'viewCount',
      duration: 'any',
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: Boolean(params.isAndroid),
      topic: '',
      since: 'year',
      length: 'any',
      sort: 'breakout',
      maxResults: 30,
    },
    queryFanOut: {
      youtubeSearch: [],
      opportunityRadar: [],
      pythonScout: [],
    },
    channelAnalyzerTargets: [],
    channelAnalyzerMaxTargets: 3,
    channelAnalyzerMaxVideosPerChannel: 200,
    videoIntelEnabled: true,
    videoIntelMaxVideos: 3,
    externalWebResearchQueries: [],
    warnings: [],
    limitations: [],
  };

  const content = [
    '# MOHSEN SCOUT — Stage A: Viral Discovery & Four-Engine Query Plan',
    '',
    '> **YOUR ROLE: Senior Viral YouTube Space-Science Producer & Growth Strategist (NOT a dry academic librarian).**',
    '> **WORKFLOW CONTEXT**: We are executing a multi-stage research loop in ONE continuous chat thread (unlimited context).',
    '>   - **Stage A (NOW)**: You research live YouTube/web FIRST and design optimal queries, filters, and real channel targets for our 4 local device engines.',
    '>   - **Stage B (NEXT)**: We run all 4 local engines on-device (collecting proprietary Radar baselines, Python Excel metrics, and 200-upload Channel DNA audits unavailable on the web) and send the FULL raw snapshot back to you in this same chat to filter noise, select viral benchmarks, and run independent live scientific web research.',
    '>   - **Stage C (IF NEEDED)**: If any engine or evidence gap remains, we return targeted Follow-up packages until coverage is complete.',
    '>   - **Final Stage**: Our app compiles everything + full Channel Identity V2.1 + full CosyVoice 3 A–Q master into the final production prompt.',
    '> **LANGUAGE RULE**: Write ALL text in this package reply in **English only**. Do NOT include Persian text.',
    '> **DATA BOUNDARY**: Internal Space News and YouTube News tabs are permanently excluded — you own all live scientific, news, and trend discovery independently. Even if starting fresh without prior chat memory, this file is 100% self-contained.',
    '> Return your complete response as **ONE downloadable UTF-8 file** named `stage_a_discovery_response.json` matching the contract at the bottom (ZERO invented video/channel IDs, fake metrics, or Markdown-escaped brackets like `\\[` / `\\]`).',
    '',
    buildJsonDeliverableInstructions('stage_a_discovery_response.json'),
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Topic & User Brief',
    `- **Topic**: ${safeTopic}`,
    `- **Brief**: ${safeBrief}`,
    `- **Device**: ${params.isAndroid ? 'Android (ALL 4 engines available, including Python Scout)' : 'Web (3 API engines available; Python Scout unavailable on Web)'}`,
    `- **YouTube Data API Key Configured**: ${params.hasYouTubeApiKey === false ? 'No' : 'Yes'}`,
    params.hardConstraints
      ? `- **Hard Constraints**: \`${JSON.stringify(params.hardConstraints)}\``
      : null,
    params.creatorSeedReferences && params.creatorSeedReferences.length > 0
      ? [
          '',
          '## Creator-Attached Project Seed References (Read First — Do NOT Ignore)',
          ...params.creatorSeedReferences.slice(0, 12).map((ref) => {
            const parts = [
              `- **[${ref.kind.toUpperCase()}]** ${sanitizeFieldForEnglishPackage(ref.title, 'Non-English reference title') || ref.title} (${sanitizeFieldForEnglishPackage(ref.sourceOrChannel, 'Non-English source') || ref.sourceOrChannel})`,
              ref.url ? `  URL: ${ref.url}` : '',
              ref.tag ? `  Tag: ${sanitizeFieldForEnglishPackage(ref.tag, 'Non-English tag')}` : '',
              ref.note ? `  Creator Note: ${summarizeTextForEnglishPackage(ref.note, 220)}` : '',
              ref.excerpt ? `  Excerpt: ${summarizeTextForEnglishPackage(ref.excerpt, 240)}` : '',
              ref.timestampNotes && ref.timestampNotes.length > 0
                ? `  Timestamp Notes: ${ref.timestampNotes.slice(0, 4).join(' | ')}`
                : '',
            ].filter(Boolean);
            return parts.join('\n');
          }),
        ].join('\n')
      : null,
    '',
    buildFullIdentitySection({
      prefs: params.prefs,
      resolvedProductionLevel: resolvedIdentity.productionLevel,
      stageRole: 'discovery',
    }),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Required Discovery Protocol (Viral-First + Live Research FIRST)',
    '1. **Optimize for Viral Views, CTR & Retention**: Think like a producer whose channel income depends on breakout performance — NOT just summarizing a textbook topic. Hunt for physical paradoxes, high-curiosity tension, surprising measurements, and underserved viewer questions that fit Channel Identity V2.1.',
    '1b. **Broad-Topic Viral Expansion & Breakout Hunting Protocol (YOU Own Sub-Topic Selection)**: Whenever the user supplies a broad seed topic (e.g., `"Black Holes"`, `"The Sun"`, `"Mars"`, `"Dark Matter"`), **NEVER** mirror the generic textbook phrase blindly or blame the seed for being broad. Decompose it across **4 viral curiosity lenses** inside `queryFanOut` and your differentiated engine queries: (a) **Extreme Paradox / Anomaly** (what breaks intuition or defies current models), (b) **Fresh Observation / Reanalysis** (new telescope/mission measurements challenging old numbers), (c) **Human / Earth Stake** (concrete consequence, clock, or comparison viewers immediately feel), and (d) **Counterintuitive Mechanism** (how something impossible actually works physically). Design queries to surface **BOTH** multi-million-view evergreen benchmarks AND small-channel 5x–20x breakout outliers (`viewsPerSub` / `relativeToMedian`).',
    '2. **Search Live YouTube & Primary Web FIRST** (if your environment has web/YouTube search tools): Find real competing videos, emerging angles, and verified `UC...` / `@handle` science channels BEFORE choosing your 4-engine queries. Record standout outlier title paradox patterns and recurring viewer comment questions inside `youtubeDiscoveryEvidence[].notes` and `trendSignals`. Also live-check current YouTube SEO/discovery signals, YPP/Inauthentic Content & Altered/Synthetic disclosure updates (never assume historical rules stayed static) and fold relevant policy/discovery shifts into `trendSignals` / `webDiscoverySignals`. Set `liveYouTubeSearchAvailable: true` ONLY if you actually ran live YouTube search AND return at least one real observed entry in `youtubeDiscoveryEvidence` with a valid YouTube URL. Set `liveWebSearchAvailable: true` ONLY if you actually ran live web search AND return at least one real entry in `webDiscoverySignals` with `publisher` and a valid URL. Otherwise keep them `false` and record gaps in `limitations`.',
    '3. **ZERO Metric or ID Fabrication**: NEVER invent, guess, or recall view counts, subscriber counts, publish dates, `UC...` IDs, or `watch?v=` URLs from memory. The template uses empty arrays intentionally — do NOT copy boilerplate.',
    '4. **Differentiate Queries AND Tune Fetch Volume Across ALL Four Local Engines Intentionally** (do NOT paste one lazy query everywhere or blindly keep default counts):',
    '   - **Query Calibration:** *WEAK:* `"black holes explained"` / `"mars facts 101"` (returns crowded textbook surveys). *STRONG:* pair the subject with a physical tension/anomaly (*`"black hole horizon time paradox"`*, *`"nothing crosses event horizon"`*, *`"mars ocean lost magnetic field"`*). Make every `queryFanOut` slot test a **different angle**, never synonyms.',
    '   - `youtubeSearch`: Evergreen / comprehensive competition & benchmark sweep (`days: 0` unless strictly breaking news, `duration: "medium"` for 4–20m or `"any"` for 18–25m, **`count`: integer `5`–`50`** — use `35`–`50` for broad/crowded topics, `15`–`25` for narrow surgical topics).',
    '   - `opportunityRadar`: Breakout / high-`viewsPerSub` / anomaly velocity sweep (`days: 365` or `90`–`180` for fast topics, distinct angle query from `youtubeSearch`, `order: "viewCount"` or `"relevance"`, **`count`: integer `5`–`50`** — recommend `30`–`50` so its median baseline is statistically stable).',
    '   - `pythonScout`: Android Python Excel sweep (`enabled: true` on Android, clean broad noun-phrase `topic`, `sort: "breakout"` or `"momentum"`, `since: "year"` or `"month"` for breaking news, **`maxResults`: integer `5`–`50`** — Android `scout.py` hard cap is `50`).',
    '   - `channelAnalyzerTargets`: 2–5 real, verified `UC...` IDs, `@handles`, or `youtube.com` channel URLs strong in this pillar (never rank by subscriber count alone; explain topical fit). Use `[]` only if you could not verify IDs live so local engines can auto-discover them.',
    '   - `channelAnalyzerMaxTargets` (`1`–`10`) & `channelAnalyzerMaxVideosPerChannel` (`20`–`200`, default `200`): Tune how many benchmark channels and how many recent uploads per channel to audit (`200` gives rich long-term outlier baselines; `60`–`100` saves quota or isolates recent format pivots).',
    '5. Leave `videoIntelEnabled: true` (and tune `videoIntelMaxVideos`: `0`–`6`, default `3`) when extracting competitor hooks, chapters, and top comments sharpens differentiation (Video Intelligence is optional enrichment, NOT a fifth engine).',
    '6. **100% AI Quality & Noise Ownership**: Hard offline noise filtering and shorts-farm dropping are disabled (local snapshots provide only raw rows plus lightweight ranking/summary hints for prioritization) — you are responsible right now for keeping queries clean and disambiguated, and in Stage B you will own 100% of noise rejection, source vetting, and scientific verification.',
    '7. Copy `packageType`, `schemaVersion`, `requestId`, `projectFingerprint`, `stage`, and `roundIndex` verbatim into your JSON reply.',
    '',
    '## Exact Array Item Schemas (STRICT — Follow Exact Field Names & Types)',
    '> Keep arrays EMPTY (`[]`) if you have no real verified items. NEVER copy placeholder descriptions as real data.',
    '- `youtubeDiscoveryEvidence[]` (object): `{ "title": string (required), "url": "https://youtube.com/..." (optional, required if liveYouTubeSearchAvailable=true), "channel": string (optional), "notes": string }`',
    '- `channelCandidates[]` (object — **`target` is REQUIRED!**): `{ "target": "UC... OR @handle OR https://youtube.com/..." (required string), "title": string (optional), "rationale": string, "confidence": "high" | "medium" | "low" (optional) }`',
    '- `trendSignals[]` (**ARRAY OF PLAIN STRINGS — NOT objects!**): `["concise trend signal + brief evidence note", ...]`',
    '- `webDiscoverySignals[]` (object): `{ "title": string (required), "url": "https://..." (optional, required if liveWebSearchAvailable=true), "publisher": string (optional, required if liveWebSearchAvailable=true), "publishedAt": "YYYY-MM-DD or YYYY" (optional), "summary": string, "caveats": string (optional) }`',
    '- `channelAnalyzerTargets[]` (string OR object): `["@handle", "UC..."]` OR `[{ "target": "@handle or UC...", "reason": string }]`',
    '- `channelAnalyzerMaxTargets` (optional integer `1`–`10`), `channelAnalyzerMaxVideosPerChannel` (optional integer `20`–`200`).',
    '- `queryFanOut` (optional object — up to 3 complementary AI-authored queries per engine, executed verbatim with ZERO offline fallback): `{ "youtubeSearch": [{ "angle": "science" | "debate" | "viral" | "mechanism" | "custom", "query": string }], "opportunityRadar": [...], "pythonScout": [...] }`.',
    '- `externalWebResearchQueries[]`, `warnings[]`, `limitations[]`: **arrays of plain strings (`string[]`)**.',
    '',
    '## Required Response JSON Contract (English Only)',
    '> Neutral template defaults are intentionally empty (`false` / `""` / `[]`). Populate ONLY real observed findings and intentionally differentiated engine queries. Internal app Space News / YouTube News tabs are permanently excluded — you own all primary science & news discovery.',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
    params.previousEpisodes ? formatCrossEpisodeMemoryForPackage(params.previousEpisodes) : null,
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const finalContent = enforceEnglishOnlyPackageBoundary(content);

  return {
    fileName: `mohsen-scout-discovery-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content: finalContent,
    metadata: {
      requestId,
      projectFingerprint,
      researchFingerprint,
      stage: 'discovery',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(finalContent),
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
  previousEpisodes?: CrossEpisodeMemoryReport | null;
  negativeConstraints?: readonly NegativeConstraintEntry[];
  claimMatrix?: ClaimEvidenceMatrixReport | null;
  hookCommentClusters?: HookAndCommentClusterReport | null;
  useResearchIdentityFingerprint?: boolean;
  requestId?: string;
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = params.roundIndex ?? 1;
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = params.requestId?.trim() || generateRequestId('curation', roundIndex);
  const researchFingerprint = computeResearchIdentityFingerprintFromPrefs({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    prefs: params.prefs,
  });
  const projectFingerprint = params.useResearchIdentityFingerprint
    ? researchFingerprint
    : computeProjectFingerprintFromPrefs({
        projectId: params.projectId,
        topic: params.topic,
        brief: params.brief,
        prefs: params.prefs,
      });
  const resolvedIdentity = resolveIdentityContext({
    prefs: params.prefs,
    topic: params.topic,
    brief: params.brief,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic, resolvedIdentity);
  const safeTopic = sanitizeFieldForEnglishPackage(
    params.topic,
    'Non-English topic omitted — English topic required',
  );
  const safeBrief = sanitizeBriefForEnglishPackage(params.brief);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    researchFingerprint,
    stage: 'curation',
    roundIndex,
    parentRequestId: params.parentRequestId,
    createdAt,
    topic: safeTopic,
    settings,
  });

  const recordCount = countSnapshotRecords(params.snapshot);
  const ytCount = params.snapshot.youtubeSearch?.records?.length ?? 0;
  const radarCount = params.snapshot.opportunityRadar?.records?.length ?? 0;
  const pyCount = params.snapshot.pythonScout?.records?.length ?? 0;
  const chCount = params.snapshot.channelAnalyzer?.channels?.length ?? 0;
  const allChannelsForCompaction = [
    ...(params.snapshot.channelAnalyzer?.channels ?? []),
    ...(params.snapshot.channelAnalyzer?.runs?.flatMap((r) => r.channels ?? []) ?? []),
  ];
  const hasCompactedBaselineUploads = allChannelsForCompaction.some(
    (c) => (c.analyzedVideos?.length ?? 0) > MAX_EXTERNAL_AI_ANALYZED_VIDEOS_PER_CHANNEL,
  );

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
        note: '',
      },
      {
        engineId: 'opportunityRadar',
        receivedCount: radarCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: '',
      },
      {
        engineId: 'pythonScout',
        receivedCount: pyCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: '',
      },
      {
        engineId: 'channelAnalyzer',
        receivedCount: chCount,
        relevantCount: 0,
        rejectedCount: 0,
        note: '',
      },
    ],
    selectedRecords: [],
    rejectedRecords: [],
    crossEngineInsights: [],
    channelInsights: [],
    externalSources: [],
    factClaims: [],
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
      executiveSummary: '',
    },
    qualityPassed: false,
    refinementNeeded: true,
    completenessNote: '',
  };

  const priorPlanNote = englishOnlyText(params.plan?.rationaleFa);

  const content = [
    '# MOHSEN SCOUT — Stage B: Curation, Viral Audit & Independent Web Research',
    '',
    '> **CONTINUE OUR RESEARCH SESSION (also 100% self-contained if starting fresh).**',
    '> Our 4 device engines just finished executing the research plan and captured **raw, unfiltered** proprietary metrics unavailable anywhere on the public web (Radar baselines, Python Excel columns, Channel Analyzer 200-upload DNA audits, and Video Intelligence). **Hard offline noise filtering, shorts-farm dropping, and source-credibility gating are disabled locally** (lightweight ranking/summary hints appear only to aid prioritization) — you own 100% of quality judgment.',
    '> **YOUR MISSION**: (1) Audit and filter EVERY engine record strictly against the topic, settings, Channel Identity V2.1, and viral-growth potential (keep high-signal benchmarks/breakouts, ruthlessly reject homonyms/noise/off-topic channels). (2) Run your OWN independent live web research for primary science papers, institutional releases, breaking news, and trending angles (internal app news tabs are NOT connected).',
    '> **LANGUAGE RULE**: Write ALL fields in your JSON reply in **English only**. Do NOT include Persian text.',
    '> Do NOT fabricate or modify any internal `videoId`/`channelId`. Any external web sources you return will be labeled `ai_reported_unverified` in the app until independently checked.',
    '> Deliver your complete response as **ONE downloadable UTF-8 file** named `stage_b_curation_response.json` (ZERO Markdown-escaped brackets like `\\[` / `\\]`).',
    '',
    buildJsonDeliverableInstructions('stage_b_curation_response.json'),
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Topic & Brief',
    `- **Topic**: ${safeTopic}`,
    `- **Brief**: ${safeBrief}`,
    `- **Total Engine Records Included**: ${recordCount} (YT=${ytCount}, Radar=${radarCount}, Python=${pyCount}, Channels=${chCount}${hasCompactedBaselineUploads ? ' — all engine records verbatim; large Channel Analyzer baseline upload lists smartly compacted keeping 100% of topOutliers, breakouts & exact summary stats' : ' — complete verbatim snapshot, zero artificial truncation'})`,
    priorPlanNote ? `- **Prior Plan Note**: ${priorPlanNote}` : null,
    '',
    buildTargetedIdentitySection({
      prefs: params.prefs,
      resolvedProductionLevel: resolvedIdentity.productionLevel,
      stageLabel: 'Stage B Curation',
    }),
    '',
    '## Complete Local Four-Engine Research Snapshot',
    formatFourEngineSnapshotForExternalAi(params.snapshot),
    '',
    params.negativeConstraints && params.negativeConstraints.length > 0
      ? formatNegativeConstraintsForPackage(params.negativeConstraints)
      : null,
    params.claimMatrix ? formatClaimEvidenceMatrixForPackage(params.claimMatrix) : null,
    params.hookCommentClusters
      ? formatHookCommentClustersForPackage(params.hookCommentClusters)
      : null,
    params.previousEpisodes ? formatCrossEpisodeMemoryForPackage(params.previousEpisodes) : null,
    '',
    '## Curation, Engine Coverage & Web Verification Rules',
    '1. **Strict Grounding in Snapshot**: Reference ONLY exact `videoId` / `channelId` / `py_row_#` IDs present in the snapshot above. Unknown or hallucinated IDs are rejected automatically. When an engine sets `recordStorage: "per_run_only"`, its rows are stored exclusively inside `runs[].records` / `runs[].channels` (zero duplication) — include `runId` (`run_1`, `run_2`, etc.) to pinpoint the exact run. Channel Analyzer stores baseline uploads compactly via `analyzedVideosColumns` + `analyzedVideosCompact` tuples; when a channel has many uploads, `analyzedVideosTotalCount` / `analyzedVideosOmittedCount` disclose baseline rows omitted after retaining all `topOutliers`, `outlierRatio>=1.5` breakouts, and recent/top-viewed rows (while channel summary stats stay 100% exact). Video Intelligence (`videoIntelligence`) is optional enrichment (NOT a fifth engine) — use captions/chapters/comments carefully and distinguish real captions from unavailable transcripts.',
    `2. **Mandatory Exact \`engineCoverage\`**: Populate ALL FOUR engines exactly once with \`receivedCount\` matching the snapshot (\`youtubeSearch=${ytCount}\`, \`opportunityRadar=${radarCount}\`, \`pythonScout=${pyCount}\`, \`channelAnalyzer=${chCount}\`). When \`qualityPassed: true\`, EVERY record must be classified so \`relevantCount + rejectedCount === receivedCount\` (zero unclassified records).`,
    '3. **Ruthless 100% AI Noise Filtering & Cross-Engine Deduplication (ZERO Offline Pre-Filtering)**: Raw uncurated rows arrive here untouched by offline heuristics. Reject homonyms, songs/lyrics, movies/games, astrology/pseudoscience, Shorts-farm bloat, clickbait lacking observational backing, and weak/off-topic channels — log EVERY dropped snapshot ID in `rejectedRecords` with concise reasons. Note duplicates surfaced across multiple engines/runs (`seenInQueries` / `matchedQueryAngles`). Check whether any engine returned too few relevant rows due to narrow query or low requested count and request wider `count`/`maxResults`/`channelAnalyzerMaxTargets` in `followupPlan` if needed.',
    '4. **Exploit Proprietary Signals**: Use Opportunity Radar (`viewsPerSub`, `relativeToMedian`, `momentumScore`, `band`; never mix baselines across separate runs), Python Scout (`Creator`, `Video Link`, `Video ID`, `Views`, `Subscribers`, `Views/Sub`, `Peer Baseline`, `Views/Peer`, `Momentum Score`, `Posted`; never treat `Creator` as a channel ID), and Channel Analyzer (`sampleSize`, `durationSplit`, `viewsSkew`, `winningTitleWordsLong`/`Short`, `titlePatterns`, `topOutliers`, `bestTimes`).',
    '4b. **Evidence-Scored Viral Sub-Topic Tournament (MANDATORY When Seed Topic Is Broad)**: Do NOT pass a generic textbook brief downstream. Mine the snapshot (`views`, `viewsPerDay`, `viewsPerSub`, `relativeToMedian`, `outlierRatio`, `Top Comments`, and `winningTitleWords`) to generate **3–5 distinct candidate sub-topics/paradoxes** in `candidateAngles[]`. Score them on **5 viral gates**: (1) **Proven Demand & Breakout Ratio** (real outlier pull in Radar/Python?), (2) **Curiosity Gap & Surprise** (breaks intuition in 1 sentence?), (3) **Visualizability in 2D** (clear **3-Element Mobile-Safe** focal+contrast thumbnail readable at 168px), (4) **Underserved Competitor Gap** (specific viewer objections/confusions from `Top Comments` that top videos failed to answer), and (5) **Primary-Science Proof** (real paper/dataset backing). **Mediocrity Veto:** immediately eliminate any angle that reads like a Wikipedia heading (`"How X Works"` / `"X Explained"`) or lacks a concrete contradiction tied to a real metric/comment gap. Lock the **#1 winning sub-topic** inside `episodeBrief.unfairAdvantageAngle`, `episodeBrief.recommendedTitles` (Browse curiosity winner + Search variant), `episodeBrief.recommendedHooks` (0–5s contradiction citing the tension, zero title echo), `episodeBrief.seoPrimaryKeywords`, and put top viewer comment objections + thumbnail contrast ideas inside `titleAndHookSignals[]`.',
    '5. **Independent Live Web Research, Licensing & Evolving Policy Contract**: Internal app news tabs are NEVER connected — you own ALL breaking news, primary papers, and current YouTube/license policy checks. Prioritize primary institutional releases (NASA, ESA, JPL, STScI, ESO, CERN) and peer-reviewed journals (Nature, Science, ApJ, A&A, MNRAS) with real `doi` / `arxivId` (when applicable), exact `publishedAt`, separate `eventDate` if different, `publisher`, `supportsClaim`, and explicit `caveats`. Every `factClaims[].evidenceRefs` entry MUST resolve to a real snapshot ID/URL or a URL included in `externalSources`. Also flag any current commercial/attribution constraints (`ESA CC BY-SA 3.0 IGO`, `ESA/Webb CC BY 4.0`, external voice/music commercial plans) or live YouTube SEO/YPP/AI-disclosure shifts inside `productionResearchNeeds[]` rather than relying on frozen rules.',
    '6. Mark preprints (arXiv, bioRxiv, medRxiv) accurately with `isPreprint: true` and `peerReviewed: false`. Supply ONLY real `http://` or `https://` URLs.',
    '7. **Originality / Non-Copying**: Use competitor videos ONLY as structural, curiosity-gap, title, and market-opportunity signals. Build an original unfair-advantage narrative arc; NEVER copy or paraphrase competitor scripts.',
    '8. **Honest Sufficiency Defaults**: Keep `qualityPassed: false` and `refinementNeeded: true` unless EVERY engine record is classified, useful non-empty records were selected, primary scientific sources are included, and zero unresolved references remain. Populate `missingRequirements` / `followupPlan` when gaps exist.',
    '9. Copy `packageType`, `schemaVersion`, `requestId`, `projectFingerprint`, `stage`, and `roundIndex` verbatim.',
    '',
    '## Exact Array Item Schemas (STRICT — Follow Exact Field Names & Types)',
    '> Keep arrays empty (`[]`) if unused. NEVER fabricate snapshot IDs or URLs.',
    '- `engineCoverage[]`: EXACTLY 4 objects (one per engine: `youtubeSearch`, `opportunityRadar`, `pythonScout`, `channelAnalyzer`) with `{ "engineId", "receivedCount": integer, "relevantCount": integer, "rejectedCount": integer, "note": string }`.',
    '- `selectedRecords[]`: `{ "engineId": "youtubeSearch" | "opportunityRadar" | "pythonScout" | "channelAnalyzer", "recordId": string (exact snapshot videoId / channelId / py_row_#), "runId": string (optional, e.g. "run_1"), "role": "benchmark" | "breakout" | "channel_reference" | "outlier" | "mechanism_lead" | "supporting" (optional), "reason": string }`.',
    '- `rejectedRecords[]`: `{ "engineId": "youtubeSearch" | "opportunityRadar" | "pythonScout" | "channelAnalyzer" | "externalWebDiscovery", "recordId": string, "label": string (optional), "reason": string }`.',
    '- `externalSources[]`: `{ "title": string, "url": "https://...", "publisher": string, "sourceType": "primary" | "peer_reviewed" | "preprint" | "institutional" | "news" | "other", "publishedAt": "YYYY-MM-DD", "eventDate": string (optional), "doi": string (optional), "arxivId": string (optional), "snippet": string, "supportsClaim": string, "caveats": string, "epistemicStatus": "measured" | "hypothesis" | "open_question" | "news", "isPreprint": boolean, "peerReviewed": boolean }`.',
    '- `factClaims[]`: `{ "claim": string, "epistemicStatus": "measured" | "hypothesis" | "open_question" | "news" | "interpretation" | "model_prediction" | "speculation", "evidenceRefs": string[] (snapshot IDs or URLs from externalSources), "caveats": string (optional) }`.',
    '- `candidateAngles[]`: `{ "title": string, "audienceHook": string, "promise": string, "unfairAdvantage": string, "evidenceFit": string (optional) }`.',
    '- `crossEngineInsights[]`, `channelInsights[]`, `titleAndHookSignals[]`, `scienceGaps[]`, `productionResearchNeeds[]`, `missingRequirements[]`, and `episodeBrief.*` lists: **arrays of plain strings (`string[]`)**.',
    '',
    '## Required Response JSON Contract (English Only)',
    '> Neutral template defaults are intentionally empty (`[]`, `qualityPassed: false`, `refinementNeeded: true`). Populate real `selectedRecords`, `rejectedRecords`, `externalSources`, and `factClaims` — do NOT return empty boilerplate.',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const finalContent = enforceEnglishOnlyPackageBoundary(content);

  return {
    fileName: `mohsen-scout-curation-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content: finalContent,
    metadata: {
      requestId,
      projectFingerprint,
      researchFingerprint,
      stage: 'curation',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(finalContent),
      recordCount,
      parentRequestId: params.parentRequestId,
    },
  };
}

function readCountOption(raw: unknown, planValue: number | undefined, emptyLabel: string): string {
  if (typeof raw === 'number' && Number.isFinite(raw)) return String(raw);
  if (typeof planValue === 'number' && Number.isFinite(planValue)) return String(planValue);
  return emptyLabel;
}

/**
 * Targeted Follow-up Package for closing specific verified gaps.
 */
export function buildFollowupRequestPackage(params: {
  projectId: string;
  topic: string;
  brief?: string;
  prefs?: ProjectStudioPrefs;
  session: ExternalResearchSession;
  gaps: readonly (string | StructuredResearchGap)[];
  negativeConstraints?: readonly NegativeConstraintEntry[];
  previousEpisodes?: CrossEpisodeMemoryReport | null;
  claimMatrix?: ClaimEvidenceMatrixReport | null;
  hookCommentClusters?: HookAndCommentClusterReport | null;
  useResearchIdentityFingerprint?: boolean;
  requestId?: string;
  createdAt?: string;
}): GeneratedExternalPackage {
  const roundIndex = computeNextFollowupRoundIndex(params.session.roundsCompleted);
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = params.requestId?.trim() || generateRequestId('followup', roundIndex);
  const researchFingerprint = computeResearchIdentityFingerprintFromPrefs({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    prefs: params.prefs,
  });
  const projectFingerprint = params.useResearchIdentityFingerprint
    ? researchFingerprint
    : computeProjectFingerprintFromPrefs({
        projectId: params.projectId,
        topic: params.topic,
        brief: params.brief,
        prefs: params.prefs,
      });
  const resolvedIdentity = resolveIdentityContext({
    prefs: params.prefs,
    topic: params.topic,
    brief: params.brief,
    resolvedPillar: params.session.resolvedPillar,
    resolvedNarrativeMode: params.session.resolvedNarrativeMode,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic, resolvedIdentity);
  const safeTopic = sanitizeFieldForEnglishPackage(
    params.topic,
    'Non-English topic omitted — English topic required',
  );
  const safeBrief = sanitizeBriefForEnglishPackage(params.brief);
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    researchFingerprint,
    stage: 'followup',
    roundIndex,
    parentRequestId: params.session.activeRequestId,
    createdAt,
    topic: safeTopic,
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
          text:
            englishOnlyText(g) ||
            'Provide stronger primary sources, verified competitor channels, or sharper complementary queries to close remaining research gaps.',
        }
      : {
          gapId: g.gapId,
          severity: g.severity,
          category: g.category,
          targetEngine: g.targetEngine,
          text:
            englishOnlyText(g.detail) ||
            `Resolve ${g.category} gap for ${g.targetEngine ?? 'research session'}.`,
        },
  );

  const snap = params.session.researchSnapshot;
  const formatSkippedReasonEn = (raw?: string): string => {
    const clean = englishOnlyText(raw);
    return clean
      ? `, skippedReason="${clean}"`
      : raw
        ? ', skippedReason="engine skipped in local session"'
        : '';
  };
  const priorEngineState = snap
    ? [
        `- **YouTube Search**: status=${snap.youtubeSearch?.status ?? 'missing'}, records=${snap.youtubeSearch?.records?.length ?? 0}, requestedCount=${readCountOption(snap.youtubeSearch?.options?.count, params.session.plan?.youtubeSearch?.count, 'auto')}, lastQuery="${snap.youtubeSearch?.query ?? ''}"${snap.youtubeSearch?.error ? `, error="${englishOnlyText(snap.youtubeSearch.error) || 'engine error'}"` : ''}`,
        `- **Opportunity Radar**: status=${snap.opportunityRadar?.status ?? 'missing'}, records=${snap.opportunityRadar?.records?.length ?? 0}, requestedCount=${readCountOption(snap.opportunityRadar?.options?.count, params.session.plan?.opportunityRadar?.count, 'auto')}, lastQuery="${snap.opportunityRadar?.query ?? ''}"${snap.opportunityRadar?.error ? `, error="${englishOnlyText(snap.opportunityRadar.error) || 'engine error'}"` : ''}`,
        `- **Python Scout**: status=${snap.pythonScout?.status ?? 'missing'}, records=${snap.pythonScout?.records?.length ?? 0}, requestedMaxResults=${readCountOption(snap.pythonScout?.options?.maxResults, params.session.plan?.pythonScout?.maxResults, 'auto')}, topic="${snap.pythonScout?.topic ?? ''}"${snap.pythonScout?.error ? `, error="${englishOnlyText(snap.pythonScout.error) || 'engine error'}"` : ''}${formatSkippedReasonEn(snap.pythonScout?.skippedReason)}`,
        `- **Channel Analyzer**: status=${snap.channelAnalyzer?.status ?? 'missing'}, channels=${snap.channelAnalyzer?.channels?.length ?? 0}, requestedTargets=${readCountOption(snap.channelAnalyzer?.options?.maxTargets, params.session.plan?.channelAnalyzerMaxTargets, 'auto(3)')}, maxVideosPerChannel=${readCountOption(snap.channelAnalyzer?.options?.maxVideosPerChannel, params.session.plan?.channelAnalyzerMaxVideosPerChannel, '200')}, targets=${snap.channelAnalyzer?.targetIds?.join(', ') || 'none'}${(snap.channelAnalyzer?.errors?.length ?? 0) > 0 ? `, errors="${snap.channelAnalyzer.errors.join(' | ')}"` : ''}`,
      ]
    : ['- **Local Snapshot**: not executed yet.'];

  const queriesTried = params.session.searchQueries ?? [];
  const acceptedSummary = [
    ...(params.session.audit?.acceptedVideos ?? []).map((v) => {
      const metrics = [
        v.views ? `views=${v.views}` : '',
        v.subscribers ? `subs=${v.subscribers}` : '',
        v.viewsPerSub ? `v/sub=${v.viewsPerSub}` : '',
        v.publishedAt ? `date=${v.publishedAt}` : '',
      ]
        .filter(Boolean)
        .join(', ');
      return `${v.tab}:${v.videoId} "${v.title}"${metrics ? ` [${metrics}]` : ''}`;
    }),
    ...(params.session.audit?.acceptedChannels ?? []).map((c) => {
      const metrics = [
        c.subscribers !== null && c.subscribers !== undefined ? `subs=${c.subscribers}` : '',
        c.medianViews !== null && c.medianViews !== undefined ? `medViews=${c.medianViews}` : '',
        c.uploadsPerMonth !== null && c.uploadsPerMonth !== undefined
          ? `upm=${c.uploadsPerMonth}`
          : '',
      ]
        .filter(Boolean)
        .join(', ');
      return `ch:${c.channelId} "${c.title}"${metrics ? ` [${metrics}]` : ''}`;
    }),
  ];
  const rejectedSummary = (params.session.audit?.rejectedItems ?? []).map(
    (r) => `${r.tab}:${r.idOrHandle} — ${r.reason}`,
  );
  const priorExternalSummary = (params.session.externalSources ?? []).map((s) => ({
    title: s.title,
    url: s.url,
    publisher: s.publisher ?? 'unknown',
    publishedAt: s.publishedAt ?? 'unknown',
    sourceType: s.sourceType ?? 'other',
    isPreprint: Boolean(s.isPreprint),
    caveats: s.caveats ?? '',
  }));

  const ytIdsAll = snap?.youtubeSearch?.records?.map((r) => r.videoId) ?? [];
  const radarIdsAll = snap?.opportunityRadar?.records?.map((r) => r.videoId) ?? [];
  const pyRowKeysAll = (snap?.pythonScout?.records ?? []).map((row, idx) => {
    const vid = row['Video ID'] ?? row.video_id ?? row.videoId ?? row.id;
    return typeof vid === 'string' && vid.trim() ? vid.trim() : `py_row_${idx + 1}`;
  });
  const chIdsAll = snap?.channelAnalyzer?.channels?.map((c) => c.channelId) ?? [];
  const extUrlsAll = (params.session.externalSources ?? []).map((s) => s.url);

  const existingIds = {
    existingIdTotals: {
      youtubeVideoIds: ytIdsAll.length,
      radarVideoIds: radarIdsAll.length,
      pythonRowKeys: pyRowKeysAll.length,
      channelIds: chIdsAll.length,
      externalUrls: extUrlsAll.length,
    },
    youtubeVideoIds: ytIdsAll,
    radarVideoIds: radarIdsAll,
    pythonRowKeys: pyRowKeysAll,
    channelIds: chIdsAll,
    externalUrls: extUrlsAll,
  };

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'followup',
    roundIndex,
    rationale: '',
    gapProgress: normalizedGaps.map((g) => ({
      gapId: g.gapId,
      status: '',
      summary: '',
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
    queryFanOut: {
      youtubeSearch: [],
      opportunityRadar: [],
      pythonScout: [],
    },
    channelAnalyzerTargets: [],
    externalSources: [],
    factClaims: [],
    rejectedRecords: [],
    episodeBrief: {
      unfairAdvantageAngle: '',
      keyPhysicalMechanisms: [],
      commonMisconceptions: [],
      openQuestions: [],
      recommendedTitles: [],
      recommendedHooks: [],
      seoPrimaryKeywords: [],
      executiveSummary: '',
    },
    warnings: [],
    completenessNote: '',
  };

  const content = [
    `# MOHSEN SCOUT — Stage C (Round ${roundIndex}): Targeted Follow-up & Gap-Closure Package`,
    '',
    '> **CONTINUE OUR RESEARCH SESSION (also 100% self-contained if starting fresh).**',
    '> You already know our channel identity, viral goals, and earlier rounds — all prior validated evidence is safely preserved in the app.',
    '> Focus ONLY on closing the exact gaps listed below with genuinely NEW complementary queries, verified competitor channels, or authoritative primary web sources. Do NOT repeat already-collected records or queries. Empty no-op responses are rejected.',
    '> **Viral Breakout Pivot Rule**: If prior rounds only surfaced generic, textbook, or saturated angles for a broad topic, intentionally propose at least ONE sharper **anomaly / paradox / counterintuitive breakout query** via `queryFanOut` (plus an updated `episodeBrief.unfairAdvantageAngle` if stronger evidence emerges). Verify live any remaining licensing (`ESA CC BY-SA 3.0 IGO`, `ESA/Webb CC BY 4.0`) or current YouTube SEO/policy questions before closing `gapProgress`.',
    '> For every `gapProgress[].status`, explicitly choose `"resolved"`, `"partial"`, or `"blocked"` honestly (empty template strings are rejected by the validator).',
    '> **LANGUAGE RULE**: Write ALL fields in your JSON reply in **English only**. Do NOT include Persian text.',
    `> Deliver your complete response as **ONE downloadable UTF-8 file** named \`followup_r${roundIndex}_response.json\` (ZERO Markdown-escaped brackets like \`\\[\` / \`\\]\`).`,
    '',
    buildJsonDeliverableInstructions(`followup_r${roundIndex}_response.json`),
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelope, null, 2),
    '```',
    '',
    '## Topic & Brief',
    `- **Topic**: ${safeTopic}`,
    `- **Brief**: ${safeBrief}`,
    '',
    '## Specific Gaps to Close',
    ...normalizedGaps.map(
      (g) =>
        `- **[\`${g.gapId}\` | ${g.severity.toUpperCase()} | ${g.category}${g.targetEngine ? ` -> ${g.targetEngine}` : ''}]** ${g.text}`,
    ),
    '',
    '## Prior Engine Statuses, Errors & Queries Already Tried',
    ...priorEngineState,
    `- **Prior Search Queries Tried (${queriesTried.length})**: ${queriesTried.length > 0 ? queriesTried.join(' | ') : '(none)'}`,
    acceptedSummary.length > 0
      ? `- **Already Accepted (${acceptedSummary.length})**: ${acceptedSummary.join(' ; ')}`
      : null,
    rejectedSummary.length > 0
      ? `- **Already Rejected (${rejectedSummary.length})**: ${rejectedSummary.join(' ; ')}`
      : null,
    params.session.audit?.candidateAngles && params.session.audit.candidateAngles.length > 0
      ? `- **Existing Candidate Angles**: ${params.session.audit.candidateAngles.map((a) => a.title).join(' ; ')}`
      : null,
    (params.session.audit?.factClaims ?? []).some(
      (fc) => (fc.unresolvedEvidenceRefs?.length ?? 0) > 0,
    )
      ? `- **Unresolved Claim References**: ${(params.session.audit?.factClaims ?? [])
          .filter((fc) => (fc.unresolvedEvidenceRefs?.length ?? 0) > 0)
          .map((fc) => `"${fc.claim}" (missing: ${(fc.unresolvedEvidenceRefs ?? []).join(', ')})`)
          .join(' | ')}`
      : null,
    '',
    priorExternalSummary.length > 0
      ? `## Prior External Web Sources (Keep & Build Upon — Do NOT Duplicate)\n\`\`\`json\n${JSON.stringify(priorExternalSummary, null, 2)}\n\`\`\`\n`
      : null,
    formatNegativeConstraintsForPackage(
      params.negativeConstraints ?? params.session.negativeConstraints,
    ),
    params.claimMatrix ? formatClaimEvidenceMatrixForPackage(params.claimMatrix) : null,
    params.hookCommentClusters
      ? formatHookCommentClustersForPackage(params.hookCommentClusters)
      : null,
    params.previousEpisodes ? formatCrossEpisodeMemoryForPackage(params.previousEpisodes) : null,
    buildTargetedIdentitySection({
      prefs: params.prefs,
      resolvedPillar: params.session.resolvedPillar,
      resolvedNarrativeMode: params.session.resolvedNarrativeMode,
      resolvedProductionLevel: resolvedIdentity.productionLevel,
      stageLabel: 'Stage C Follow-up',
    }),
    '',
    formatEngineCatalogForPackage(),
    '',
    '## Already Collected IDs & URLs (Avoid Duplicating)',
    '```json',
    JSON.stringify(existingIds, null, 2),
    '```',
    '',
    '## Exact Array Item Schemas (STRICT — Follow Exact Field Names & Types)',
    '- `gapProgress[]`: `{ "gapId": string (match gap ID above), "status": "resolved" | "partial" | "blocked", "summary": string }`.',
    '- `channelAnalyzerTargets[]`: `["@handle", "UC..."]` OR `[{ "target": "@handle or UC...", "reason": string }]`.',
    '- Optional Stage C volume tuning (set ONLY if an engine needs deeper or lighter fetch volume): `youtubeSearch.count` (`5`–`50`), `opportunityRadar.count` (`5`–`50`), `pythonScout.maxResults` (`5`–`50`), `channelAnalyzerMaxTargets` (`1`–`10`), `channelAnalyzerMaxVideosPerChannel` (`20`–`200`).',
    '- `queryFanOut` (optional, up to 3 complementary AI-authored queries per engine, executed verbatim): `{ "youtubeSearch": [{ "angle": "science" | "debate" | "viral" | "mechanism" | "custom", "query": string }], "opportunityRadar": [...], "pythonScout": [...] }`.',
    '- `externalSources[]`: `{ "title": string, "url": "https://...", "publisher": string, "sourceType": "primary" | "peer_reviewed" | "preprint" | "institutional" | "news" | "other", "publishedAt": "YYYY-MM-DD", "eventDate": string (optional), "doi": string (optional), "arxivId": string (optional), "snippet": string, "supportsClaim": string, "caveats": string, "epistemicStatus": "measured" | "hypothesis" | "open_question" | "news", "isPreprint": boolean, "peerReviewed": boolean }`.',
    '- Optional Stage C evidence patch fields (include ONLY if closing claim/brief/rejection gaps): `factClaims[]`, `rejectedRecords[]`, and partial `episodeBrief` fields (`unfairAdvantageAngle`, `keyPhysicalMechanisms`, `commonMisconceptions`, `openQuestions`, `recommendedTitles`, `recommendedHooks`, `seoPrimaryKeywords`, `executiveSummary`).',
    '- `warnings[]`: **array of plain strings (`string[]`)**.',
    '',
    '## Required Response JSON Contract (English Only)',
    '> Supply at least one concrete resolution: `gapProgress`, new non-empty engine queries/targets or adjusted fetch volumes (leave an engine `query: ""` / `enabled: false` if it does not need re-running), or new real dated `externalSources`. Internal app news tabs are NEVER connected — you own all primary scientific & news discovery.',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  const finalContent = enforceEnglishOnlyPackageBoundary(content);

  return {
    fileName: `mohsen-scout-followup-r${roundIndex}-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content: finalContent,
    metadata: {
      requestId,
      projectFingerprint,
      researchFingerprint,
      stage: 'followup',
      roundIndex,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(finalContent),
      recordCount: countSnapshotRecords(params.session.researchSnapshot),
      parentRequestId: params.session.activeRequestId,
    },
  };
}

function formatSourceLineForAudit(text: string): string {
  const trimmed = text.replace(/\s+/g, ' ').trim();
  if (!trimmed) return '';
  if (PERSIAN_SCRIPT_RE.test(trimmed)) {
    return `${trimmed} [Non-English source text — interpret for verification; reply in English only]`;
  }
  return trimmed;
}

function resolveTargetWordCountHint(prefs?: ProjectStudioPrefs): {
  modeLabel: string;
  targetLength: string;
  wordBudget: string;
} {
  const mode = prefs?.mode ?? 'long';
  if (mode === 'short') {
    const targetLength = prefs?.shortLength ?? '45-60s';
    const budget = TARGET_WORD_BUDGETS[targetLength] ?? TARGET_WORD_BUDGETS['45-60s'];
    return {
      modeLabel: 'YouTube Short',
      targetLength,
      wordBudget: `~${budget.targetWordsEn}`,
    };
  }
  const targetLength = prefs?.longLength ?? '12-15m';
  const budget = TARGET_WORD_BUDGETS[targetLength] ?? TARGET_WORD_BUDGETS['12-15m'];
  return {
    modeLabel: 'Long-Form YouTube Video',
    targetLength,
    wordBudget: `~${budget.targetWordsEn}`,
  };
}

/**
 * External AI Script Audit Package (zero API calls — user exports and imports review JSON).
 */
export function buildScriptAuditRequestPackage(params: {
  projectId: string;
  topic: string;
  brief?: string;
  scriptText: string;
  cleanScriptText?: string;
  cosyVoiceScriptText?: string;
  prefs?: ProjectStudioPrefs;
  resolvedProductionLevel?: ProductionLevelId;
  keyFacts?: readonly string[];
  factClaims?: readonly {
    claim: string;
    epistemicStatus: string;
    caveats?: string;
    unresolvedEvidenceRefs?: readonly string[];
  }[];
  episodeBrief?: {
    unfairAdvantageAngle?: string;
    keyPhysicalMechanisms?: readonly string[];
    commonMisconceptions?: readonly string[];
  };
  referenceUrls?: readonly string[];
  /** Deprecated alias kept for caller backwards compatibility; treated identically as unverified references. */
  verifiedUrls?: readonly string[];
  scriptVariant?: 'clean_tts' | 'cosyvoice_timed' | 'both';
  useResearchIdentityFingerprint?: boolean;
  requestId?: string;
  createdAt?: string;
}): GeneratedExternalPackage {
  const createdAt = params.createdAt ?? new Date().toISOString();
  const requestId = params.requestId?.trim() || generateRequestId('script_audit', 1);
  const researchFingerprint = computeResearchIdentityFingerprintFromPrefs({
    projectId: params.projectId,
    topic: params.topic,
    brief: params.brief,
    prefs: params.prefs,
  });
  const projectFingerprint = params.useResearchIdentityFingerprint
    ? researchFingerprint
    : computeProjectFingerprintFromPrefs({
        projectId: params.projectId,
        topic: params.topic,
        brief: params.brief,
        prefs: params.prefs,
      });
  const resolvedIdentity = resolveIdentityContext({
    prefs: params.prefs,
    topic: params.topic,
    brief: params.brief,
    resolvedProductionLevel: params.resolvedProductionLevel,
  });
  const settings = buildSafeSettingsObject(params.prefs, params.topic, resolvedIdentity);
  const safeTopic = sanitizeFieldForEnglishPackage(
    params.topic,
    'Non-English topic omitted — English topic required',
  );
  const envelope = buildHeaderEnvelope({
    requestId,
    projectFingerprint,
    researchFingerprint,
    stage: 'script_audit',
    roundIndex: 1,
    createdAt,
    topic: safeTopic,
    settings,
  });

  const cleanTrimmed = params.cleanScriptText?.trim() ?? '';
  const cosyTrimmed = params.cosyVoiceScriptText?.trim() ?? '';
  const hasBothFiles = cleanTrimmed.length > 0 && cosyTrimmed.length > 0;
  const scriptContentHash = computeScriptContentHash(
    hasBothFiles ? cleanTrimmed : params.scriptText,
    hasBothFiles ? cosyTrimmed : '',
  );
  const envelopeWithHash = { ...envelope, scriptContentHash };

  const resolvedVariant =
    params.scriptVariant ??
    (hasBothFiles
      ? 'both'
      : (/^\s*Text to synthesize:/im.test(params.scriptText) &&
            /^\s*Instruction:\s*/im.test(params.scriptText)) ||
          /\[\s*\d{1,2}:\d{2}\s*[–—-]\s*\d{1,2}:\d{2}\s*\]/.test(params.scriptText)
        ? 'cosyvoice_timed'
        : 'clean_tts');
  const combinedRefUrls = Array.from(
    new Set(
      [...(params.referenceUrls ?? []), ...(params.verifiedUrls ?? [])]
        .map((u) => u.trim())
        .filter(Boolean),
    ),
  );

  const responseTemplate = {
    packageType: PACKAGE_TYPE_RESPONSE,
    schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
    requestId,
    projectFingerprint,
    stage: 'script_audit',
    roundIndex: 1,
    overallScore: 0,
    humanScore: 0,
    rhythmScore: 0,
    epistemicScore: 0,
    ttsScore: 0,
    policySafetyScore: 0,
    humanAuthenticityScore: 0,
    parityScore: 0,
    dimensionScores: {
      perplexityNaturalness: 0,
      burstinessMacroCadence: 0,
      structuralAntiFingerprint: 0,
      humanCreatorVoice: 0,
      antiTemplateMonetization: 0,
      disclosureAndLicensing: 0,
      epistemicAndShowHowWeKnow: 0,
      acousticProsodyCosyVoice: 0,
      twoFileParityCleanliness: 0,
      hookAndRetentionEnergy: 0,
      seoSpokenHierarchy: 0,
      factAndUnitRigor: 0,
    },
    livePolicyChecks: [],
    postProductionNotes: [],
    verdictLabel: '',
    summary: '',
    correctionSummary: '',
    issues: [
      {
        severity: 'warning',
        category: 'rhythm',
        title: '',
        detail: '',
        lineOrSegment: '',
        excerpt: '',
        suggestedFix: '',
      },
    ],
    fixPromptEn: '',
    warnings: [],
  };

  const variantGuide =
    resolvedVariant === 'clean_tts'
      ? '- **Submitted Script Variant**: `clean_tts` (clean spoken narration ONLY — DO NOT penalize it for lacking `Section:`/`Instruction:` blocks; DO flag markdown, URLs, parentheticals, `[PAUSE]`, or un-speakable symbols/units).'
      : resolvedVariant === 'cosyvoice_timed'
        ? '- **Submitted Script Variant**: `cosyvoice_timed` (production script with `Section:` + `Instruction:` + `Text to synthesize:` blocks — verify each `Instruction:` line matches one CosyVoice A–Q instruction verbatim and flag any unsupported `[PAUSE]` tag inside `Text to synthesize:`).'
        : '- **Submitted Script Variant**: `both` (TWO raw files supplied directly from the creator: `clean_tts_script.txt` AND `cosyvoice_production_script.txt` — audit BOTH independently AND perform a full character-by-character, sentence-by-sentence parity check yourself).';

  const factClaimLines = (params.factClaims ?? [])
    .map((fc) => {
      const formattedClaim = formatSourceLineForAudit(fc.claim);
      if (!formattedClaim) return '';
      const formattedCaveats = fc.caveats ? formatSourceLineForAudit(fc.caveats) : '';
      const caveats = formattedCaveats ? ` | Caveat: ${formattedCaveats}` : '';
      const unresolved =
        fc.unresolvedEvidenceRefs && fc.unresolvedEvidenceRefs.length > 0
          ? ` | UNRESOLVED REFS: ${fc.unresolvedEvidenceRefs.join(', ')}`
          : '';
      return `- **[${fc.epistemicStatus.toUpperCase()}]** ${formattedClaim}${caveats}${unresolved}`;
    })
    .filter(Boolean);

  const auditCorpus = [
    params.topic,
    params.brief ?? '',
    params.scriptText,
    params.cleanScriptText ?? '',
    params.cosyVoiceScriptText ?? '',
    ...combinedRefUrls,
  ].join(' ');
  const isSensitiveTragedy = SENSITIVE_TRAGEDY_GUARD_RE.test(auditCorpus);
  const needsEsaWebbCredit = ESA_WEBB_LICENSE_GUARD_RE.test(auditCorpus);
  const wordCountHint = resolveTargetWordCountHint(params.prefs);
  const activeGuardrailLines: string[] = [
    `- **Target Format**: ${wordCountHint.modeLabel} | **Target Length**: ${wordCountHint.targetLength} | **Expected Spoken Word Budget**: ${wordCountHint.wordBudget} (flag scripts that fall severely short or bloat well past the pacing budget).`,
    `- **Active Production Level**: \`${resolvedIdentity.productionLevel}\` (${getProductionLevelMeta(resolvedIdentity.productionLevel).enLabel})`,
    ...(isSensitiveTragedy
      ? [
          '- **SENSITIVE / TRAGIC TOPIC GUARDRAIL (ACTIVE)**: Enforce ZERO dry wit, jokes, sarcastic asides, or `[laughter]` / `<laughter>` cues anywhere in tragic/fatal passages per Channel Identity V2.1.',
        ]
      : []),
    ...(needsEsaWebbCredit
      ? [
          '- **ESA / ESA-WEBB LICENSING GUARDRAIL (ACTIVE)**: Verify the production notes/credits include mandatory **CC BY 4.0 on-screen or end-credit attribution** for any ESA/Webb imagery (video description alone is NOT sufficient).',
        ]
      : []),
  ];

  const scriptSections: string[] = hasBothFiles
    ? [
        '## Scripts to Audit (BOTH Files Supplied — Verify Individually & Cross-Check Exact Parity)',
        '### File 1 — Clean TTS Narration (`clean_tts_script.txt`)',
        buildSafeCodeFence(cleanTrimmed, 'text'),
        '',
        '### File 2 — CosyVoice 3 Timed Production Script (`cosyvoice_production_script.txt`)',
        buildSafeCodeFence(cosyTrimmed, 'text'),
      ]
    : ['## Script to Audit', buildSafeCodeFence(params.scriptText, 'text')];

  const deepAuditProtocol: string[] = [
    '## Independent External AI Deep Audit & Anti-Demonetization Protocol (ZERO Offline Bias)',
    'You are performing a **from-scratch, publication-gate, zero-bias audit** directly on the raw script(s) below. **No offline heuristic check was run or injected** — judge every single sentence, structure, claim, acoustic cue, and parity match **yourself** using your full reasoning ability AND live current web research.',
    'The creator’s livelihood depends on protecting this YouTube science channel from **Inauthentic Content demonetization**, **synthetic or template-sounding prose**, and **CosyVoice 3 / synthetic voice fatigue** while pushing scripts to a genuine **100/100 authentic human listener quality and natural stylometry** WITHOUT sacrificing topic accuracy, curiosity, or viral energy.',
    '',
    '### 1) Mandatory Live Web Search Before Scoring (Future-Proof Gate — Run FIRST)',
    '- Treat ALL embedded baseline rules below **strictly as a starting historical baseline — NEVER as static or frozen laws**. Whenever web search / browsing is available, **run extensive live searches RIGHT NOW** before scoring for:',
    '  1. **YouTube Partner Program (YPP) Enforcement (Latest):** current **Inauthentic Content** policy (replaced old "repetitious content"), mass-produced/template AI script enforcement, AI/cloned voiceover monetization reviews, **EDSA** ad-suitability updates, and **Altered/Synthetic Content** disclosure rules.',
    '  2. **Authentic Human Stylometry & Natural Prose (Latest):** newest research signals beyond old word lists — perplexity/curvature/token-probability smoothness, macro burstiness distributions, current Wikipedia `WP:AISIGNS` revisions (including historical vs emerging reasoning-model fingerprints), frontier LLM discourse markers, and RLHF/RLVR structural tells.',
    '  3. **AI-Voice / CosyVoice 3 / Neural TTS Naturalness (Latest):** prosody flattening, autoregressive F0 (fundamental pitch) monotone drift across long blocks, breath-to-speech ratio tells, vocoder/sibilance artifacts, acoustic watermarking notes, and scientific OOV pronunciation pitfalls.',
    '  4. **YouTube SEO & Creative Asset Licensing (Latest):** current YouTube Search/Browse/Shorts discovery weighting (spoken transcript, title/thumbnail synergy, chapter navigation value, tag/hashtag limits) PLUS current commercial licensing rules (**ESA general terms vs. `CC BY-SA 3.0 IGO`**, **ESA/Webb `CC BY 4.0`** visible credit requirement, external AI voice/music commercial plan rules). Always let live-verified current rules override stale baseline notes.',
    '- Write concise, factual summaries of what you actually checked inside `livePolicyChecks[]` (**NEVER fabricate URLs**). If web browsing is unavailable, explicitly put `"WEB SEARCH UNAVAILABLE - audited against embedded baseline rules"` in `livePolicyChecks[]` AND `warnings[]`.',
    '',
    '### 2) 12-Dimension Deep Inspection Rubric (Score 0–100 Honestly — Never Rubber-Stamp)',
    'Populate ALL top-level scores (CRITICAL SCALE — ALWAYS higher-is-better 0–100: `100 = BEST / COMPLETELY SAFE`, `0 = WORST / HIGHEST RISK`. NEVER invert! Emit ONLY the canonical `policySafetyScore` and `humanAuthenticityScore` keys — do NOT emit duplicate legacy alias keys `policyRiskScore` or `detectionRiskScore`. Also fill `overallScore`, `humanScore`, `rhythmScore`, `epistemicScore`, `ttsScore`, `parityScore` where `100 = exact 1-to-1 match`) AND ALL 12 keys inside `dimensionScores`:',
    '1. **`perplexityNaturalness` (Statistical Predictability):** Hunt overly safe, textbook-average phrasing and predictable next-sentence progressions. Reject superficial "synonym-swap" humanization — detectors catch robotic skeletons even with rare synonyms.',
    '2. **`burstinessMacroCadence` (Sentence & Paragraph Geometry):** Measure real variance manually. Flag uniform 15–20 word metronome phrasing or symmetric paragraph lengths. Demand jagged human pacing (sharp 3–6 word beats mixed beside flowing 15–22 word explanations, rare dense clauses <=30 words).',
    '3. **`structuralAntiFingerprint` (Modern `WP:AISIGNS` & RLHF Tells):** Ruthlessly catch ALL modern LLM signatures (including latest live-checked `WP:AISIGNS` additions):',
    '   - **Negative parallelisms / antithesis** (*"not just X, but Y"*, *"it’s not about X, it’s about Y"*, *"more than just..."*)',
    '   - **"Stack of No’s" fragments** (*"No X. No Y. No Z. Just W."*)',
    '   - **Rule of Three / tricolons** (repeated 3-item stacks ending in an abstract noun)',
    '   - **Exaggerated significance / puffery** (*"stands as a testament"*, *"pivotal role"*, *"enduring legacy"*, *"paradigm shift"*, *"quietly/silently reshaped"*, *"what starts as X quickly evolves into Y"*)',
    '   - **Tailing negations & superficial `-ing` tails** (*", highlighting..."*, *", underscoring..."*, *"no guesswork required"*)',
    '   - **Movie-trailer aphorisms & epigrammatic dialogue** (*"it wasn’t just a mission anymore — it was a race against time"*)',
    '   - **Bow-tie paragraph symmetry & RLHF balance** (uniform Topic → Point → Point → Tidy Wrap-Up paragraphs, identical paragraph openers, artificial diplomatic hedging)',
    '   - **Punctuation drift** (historical em-dash overuse >2 per ~500w OR sterile flat punctuation that never breathes)',
    '4. **`humanCreatorVoice` (Authentic Spoken Texture):** Verify natural contractions, concrete physical imagery (ban marble/soccer-ball clichés), thinking-out-loud human reasoning order, subtle earned wit ONLY when natural (NO fixed joke quota, NEVER inside tragic/sensitive passages per V2.1), zero fake excitement, zero throat-clearing (*"In this video"*, *"Welcome back"*, *"Let’s dive in"*), and zero stock transitions (*"delve"*, *"furthermore"*, *"moreover"*, *"at its core"*, *"ultimately"*).',
    '5. **`antiTemplateMonetization` (Live-Verified YouTube Inauthentic Content Defense):** Evaluate against **latest live-checked YPP rules first** (using embedded notes only as a starting baseline). Run the **"noun-swap test"** — could a factory swap just the planet/object name to mass-produce 50 identical videos? Require an unmistakable original investigative perspective, transformative synthesis, zero emotionally manipulative shock-bait loops, zero AI-expert personas on high-stakes regulated claims, and clean **EDSA** educational/documentary framing for dramatic space/destruction language.',
    '6. **`disclosureAndLicensing` (Live-Verified YPP Compliance & Credits):** Confirm Altered/Synthetic Content disclosure against **current Studio policy** (`YES` for realistic altered/synthetic scenes, simulated real-person speech, or prominent AI-generated music; `NO` baseline for stylized 2D motion graphics + script aids + own-voice clone alone — ALWAYS verify live Studio exceptions for sensitive topics and C2PA metadata). Flag any visual/source needing **ESA `CC BY-SA 3.0 IGO`** commercial/adaptation compliance (general ESA terms require written permission unless explicitly `CC BY-SA 3.0 IGO`), **ESA / ESA-Webb (`CC BY 4.0` on-screen or end-credit attribution — description alone is insufficient)**, or external AI voice/music commercial plan checks.',
    '7. **`epistemicAndShowHowWeKnow` (Scientific Trust & Honesty):** Verify clear separation of `What We Know / What It Means / What We Still Don’t Know`. Require concrete `Show How We Know` explanations naming the real telescope, instrument, mission, or model (ban vague *"scientists say"* / *"experts agree"*), clear candidate-vs-confirmed labels, error bars, preprint caveats, and non-spoken visual evidence tags (`[OBSERVED IMAGE]`, `[MEASURED DATA]`, `[MODEL / SIMULATION]`, `[ARTIST’S CONCEPT]`).',
    '8. **`acousticProsodyCosyVoice` (CosyVoice 3 Naturalness & Listener Fatigue):**',
    '   - Verify EVERY `Instruction:` matches one CosyVoice A–Q directive **verbatim** (never code-only or shortened).',
    '   - Flag overly long uninterrupted `Text to synthesize:` blocks that trigger autoregressive monotone/F0 (fundamental pitch) flattening (suggest breath-group splits).',
    '   - Flag **ANY `[PAUSE]` tag** (strictly forbidden in CosyVoice 3 v4), unbalanced `<strong>` tags, spammy inline tags, or `[laughter]` near tragic/sensitive beats.',
    '   - Baseline-tested (verify locally on your GGUF build) inline tags: `[breath]`, `[laughter]`, balanced `<strong>2–5 words</strong>`. Tokenizer tags requiring a local GGUF/C++ test BEFORE production use: `[quick_breath]`, `[sigh]`, `[cough]`, `[hissing]`, `[vocalized-noise]`, `[lipsmack]`, `[clucking]`, `[noise]`, `<laughter>...</laughter>`.',
    '   - Flag harsh sibilant clusters (`/s/`, `/sh/`, `/z/` tongue-twisters), OOV scientific terms/catalog names needing phonetic guidance (`JWST`, `K2-18b`, `TRAPPIST-1`, `Sgr A*`, etc.), un-spoken symbols (`~`, `10^`, `km/s`, `%`, `vs.`), URLs/markdown/parentheticals, and repetitive dramatic line-endings.',
    '   - Put optional DAW/post-production micro-pause (100–300ms), warmth EQ, or ambient ducking (`-22dB` to `-28dB`) tips strictly inside `postProductionNotes[]` — NEVER inside spoken text.',
    '9. **`twoFileParityCleanliness` (Independent Cross-File & 152 WPM Runtime Calibration Check):**',
    hasBothFiles
      ? '   - Compare `File 1 (clean_tts_script.txt)` against EVERY `Text to synthesize:` block inside `File 2 (cosyvoice_production_script.txt)` **character-for-character and sentence-for-sentence** (ignoring ONLY approved CosyVoice 3 non-spoken control tokens above). Also verify **mathematical timestamp calibration (`cumulative spoken words ÷ ~152 WPM`)**: every BODY `[MM:SS–MM:SS]` block and BOTTOM `00:00` Chapter must align 1:1 with cumulative spoken word count (flag guessed or drifted timestamps under `"structure"`). Report EVERY mismatch, metadata leak in `clean_tts_script.txt`, or incomplete TOP/BODY/BOTTOM layout.'
      : '   - Only one file was supplied; audit its internal structural cleanliness, zero metadata leaks (if `clean_tts`), or complete TOP/BODY/BOTTOM layout + verbatim A–Q `Instruction:` blocks + **`cumulative spoken words ÷ ~152 WPM`** timestamp calibration and 1:1 BODY-to-BOTTOM chapter parity (if `cosyvoice_timed`). Score `parityScore` accordingly and note single-file audit.',
    '10. **`hookAndRetentionEnergy` (Viral Craft Without Losing Truth):** Check 0–5s cold-open paradox/anomaly, 0–15s value-proof, Title (`<60` chars) + Thumbnail (clean visual; `2–4` words max if text is used) + Hook zero verbatim overlap on ONE curiosity gap, curiosity re-hooks every 60–90s (long-form) or seamless loop (short-form), baton-passing transitions, midpoint perspective flip, and earned ending. NEVER recommend dulling down energy to pass detection!',
    '11. **`seoSpokenHierarchy` (Live-Verified YouTube SEO — Current Rules + Baseline Hierarchy):** Prioritize **latest live-checked YouTube SEO/discovery shifts first** (using the embedded hierarchy only when browsing is unavailable): natural primary keyword placement inside first 30–60s of spoken narration, Title keyword in first 3–5 words (`<60` chars), keyword in first 150 chars of description, optional `00:00`-anchored chapters synced to 152 WPM spoken timestamps when helpful for navigation, 3–5 targeted tags, and 3–5 hashtags (hard fail if >60).',
    '12. **`factAndUnitRigor` (Zero-Hallucination Math & Units):** Cross-check every number, date, distance, mass, temperature, velocity, radius-vs-diameter, orbital period, and error bar for internal consistency and live-search accuracy. Flag anything unverified as `[NEEDS VERIFICATION]`.',
    '',
    '### 3) Strict Silent Output & Iterative 100/100 Fix-Prompt Contract',
    '- **ZERO EXTRA COMMENTARY:** Do NOT write essays, praise, greetings, or explanations outside the JSON deliverable. Return **ONLY** the downloadable UTF-8 file `stage_d_script_audit_response.json` (plus zero extra chat fluff).',
    '- Allowed `issues[].category` values: `"human" | "rhythm" | "epistemic" | "cosyvoice" | "structure"`. Allowed `severity`: `"critical" | "warning" | "info"`.',
    '- Tag policy/demonetization/fact issues under `"epistemic"`, AI-detection/stylometry/`WP:AISIGNS` issues under `"human"`, pacing/hook/retention under `"rhythm"`, CosyVoice/sibilance/parity under `"cosyvoice"`, and file/SEO layout under `"structure"`.',
    '- Every issue MUST cite exact `lineOrSegment`, verbatim `excerpt`, and concrete `suggestedFix`.',
    '- **`fixPromptEn` (MOST CRITICAL — REPEATABLE LOOP TO 100/100):** Write ONE complete, surgical, standalone, ready-to-paste **English rewrite prompt** that:',
    '  1. Locks the **exact topic, verified scientific facts, Title/Thumbnail/Hook promise, cinematic wonder, and viral retention energy** (zero dumbing down, zero drift).',
    '  2. Lists concrete, line-targeted rewrite instructions eliminating **EVERY** `critical`, `warning`, and impactful `info` issue across perplexity/burstiness, current `WP:AISIGNS` fingerprints, YouTube Inauthentic Content safety, epistemic rigor, SEO, and CosyVoice 3 naturalness (including phonetic fixes for tricky acronyms and breath-group chunking).',
    '  3. Explicitly tells the writer AI to **run a fresh human-voice pass** before returning output and avoid replacing one cliché with another.',
    hasBothFiles
      ? '  4. Instructs the writer AI to output **BOTH** corrected downloadable UTF-8 files (`clean_tts_script.txt` AND `cosyvoice_production_script.txt`) with exact 1-to-1 spoken parity, verbatim A–Q `Instruction:` lines, ZERO `[PAUSE]`, ZERO metadata leaks, and **ZERO extra chat commentary** — ready to re-submit straight back into this audit loop until the script genuinely hits **100/100**.'
      : '  4. Instructs the writer AI to output the corrected clean UTF-8 script file with ZERO `[PAUSE]`, ZERO markdown/metadata leaks, and **ZERO extra chat commentary** — ready to re-submit straight back into this audit loop until the script genuinely hits **100/100**.',
  ];

  const content = [
    '# MOHSEN SCOUT — Pure External AI Deep Script Audit & Anti-Demonetization Package',
    '',
    '> **SILENT AUDIT ONLY — ZERO CONVERSATIONAL COMMENTARY.**',
    '> **INDEPENDENT FROM-SCRATCH AUDIT — NO OFFLINE CHECKS OR SCORES WERE RUN OR INJECTED.**',
    '> Audit the raw submitted script(s) directly for **100% authentic human listener quality, natural stylometry, YouTube Inauthentic Content monetization safety, epistemic honesty, viral retention rhythm, and CosyVoice 3 acoustic/parity perfection**. Run live web searches first when available, then return **ONLY** valid JSON matching the contract below.',
    '> **LANGUAGE RULE**: Write ALL fields in your JSON reply in **English only**. Source notes tagged `[Non-English source text — interpret for verification; reply in English only]` are creator/project source text preserved for accuracy — translate/interpret them internally and still output English-only JSON.',
    '> Deliver your complete audit response as **ONE downloadable UTF-8 file** named `stage_d_script_audit_response.json` (ZERO Markdown-escaped brackets like `\\[` / `\\]`).',
    '',
    buildJsonDeliverableInstructions('stage_d_script_audit_response.json'),
    '',
    '## Envelope (JSON)',
    '```json',
    JSON.stringify(envelopeWithHash, null, 2),
    '```',
    '',
    buildFullIdentitySection({
      prefs: params.prefs,
      resolvedProductionLevel: resolvedIdentity.productionLevel,
      stageRole: 'script_audit',
    }),
    '',
    buildOptimizedCosyVoiceMasterText(),
    '',
    '## Target Format, Duration Word-Count Budget & Active V2.1 Guardrails',
    ...activeGuardrailLines,
    '',
    '## Submitted Script Variant',
    variantGuide,
    '',
    ...deepAuditProtocol,
    '',
    params.prefs?.selectedAngle ||
    params.prefs?.selectedThumbnailText ||
    params.prefs?.selectedOpeningHook
      ? [
          '## Creative & Packaging Lock (Verify Script Delivers This Exact Promise)',
          params.prefs.selectedAngle
            ? `- **Locked Title/Angle**: ${formatSourceLineForAudit(params.prefs.selectedAngle)}`
            : null,
          params.prefs.selectedThumbnailText
            ? `- **Locked Thumbnail Text**: ${formatSourceLineForAudit(params.prefs.selectedThumbnailText)}`
            : null,
          params.prefs.selectedThumbnailVisual
            ? `- **Locked Thumbnail Visual**: ${formatSourceLineForAudit(params.prefs.selectedThumbnailVisual)}`
            : null,
          params.prefs.selectedOpeningHook
            ? `- **Locked Opening Hook (0–5s)**: ${formatSourceLineForAudit(params.prefs.selectedOpeningHook)}`
            : null,
          params.prefs.selectedOpeningCode
            ? `- **Locked Opening CosyVoice Code**: ${params.prefs.selectedOpeningCode}`
            : null,
        ]
          .filter((line): line is string => line !== null)
          .join('\n')
      : null,
    params.episodeBrief &&
    (params.episodeBrief.unfairAdvantageAngle ||
      (params.episodeBrief.keyPhysicalMechanisms?.length ?? 0) > 0 ||
      (params.episodeBrief.commonMisconceptions?.length ?? 0) > 0)
      ? [
          '## Episode Research Brief (Check Conceptual Accuracy & Depth)',
          params.episodeBrief.unfairAdvantageAngle
            ? `- **Unfair Advantage Angle**: ${formatSourceLineForAudit(params.episodeBrief.unfairAdvantageAngle)}`
            : null,
          params.episodeBrief.keyPhysicalMechanisms &&
          params.episodeBrief.keyPhysicalMechanisms.length > 0
            ? `- **Key Physical Mechanisms**: ${params.episodeBrief.keyPhysicalMechanisms
                .map((m) => formatSourceLineForAudit(m))
                .filter(Boolean)
                .join(' ; ')}`
            : null,
          params.episodeBrief.commonMisconceptions &&
          params.episodeBrief.commonMisconceptions.length > 0
            ? `- **Common Misconceptions to Avoid/Correct**: ${params.episodeBrief.commonMisconceptions
                .map((m) => formatSourceLineForAudit(m))
                .filter(Boolean)
                .join(' ; ')}`
            : null,
        ]
          .filter((line): line is string => line !== null)
          .join('\n')
      : null,
    factClaimLines.length > 0
      ? `## Structured Claim–Evidence Ledger (Check Caveats & Unresolved Refs)\n${factClaimLines.join('\n')}`
      : null,
    params.keyFacts && params.keyFacts.length > 0
      ? `## Reference Facts (From Project Research Session)\n${params.keyFacts
          .map((f) => `- ${formatSourceLineForAudit(f)}`)
          .filter((l) => l !== '- ')
          .join('\n')}`
      : null,
    combinedRefUrls.length > 0
      ? `## Reference URLs (Unverified AI/Local References — Do NOT Treat as Independently Confirmed)\n${combinedRefUrls.map((u) => `- ${u}`).join('\n')}`
      : null,
    ...scriptSections,
    '',
    '## Required Response JSON Contract (Return ONLY This File — No Extra Chat Text)',
    '```json',
    JSON.stringify(responseTemplate, null, 2),
    '```',
  ]
    .filter((line): line is string => line !== null)
    .join('\n');

  return {
    fileName: `mohsen-scout-script-audit-${sanitizeFileSlug(params.topic)}-${requestId.slice(-6)}.md`,
    mimeType: 'text/plain;charset=utf-8',
    content,
    metadata: {
      requestId,
      projectFingerprint,
      researchFingerprint,
      stage: 'script_audit',
      roundIndex: 1,
      schemaVersion: RESEARCH_PACKAGE_SCHEMA_VERSION,
      packageVersion: RESEARCH_PACKAGE_VERSION,
      createdAt,
      byteSize: utf8ByteSize(content),
      scriptContentHash,
    },
  };
}
