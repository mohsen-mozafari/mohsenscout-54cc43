import {
  getChannelPillarMeta,
  getNarrativeModeMeta,
  getProductionLevelMeta,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';
import type { GroundedSource } from './gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from './gemini-context';
import type { AiProviderId, FourEngineResearchSnapshot } from './gemini-types';

/**
 * Versioned, strictly stateless prompt templates for the 6-stage Research Director.
 *
 * CRITICAL ARCHITECTURAL INVARIANTS:
 * 1. Full Channel Identity V2.1 is ALWAYS re-sent inside Common Context on every AI call.
 * 2. CosyVoice 3 A–Q v4.0 Master is NEVER sent to ANY AI call (local final prompt compiler only).
 * 3. App Space News / YouTube News tabs are permanently excluded.
 * 4. Zero reliance on server-side conversation history — every planning, web-research,
 *    curation/synthesis, and follow-up call is 100% self-contained.
 */

export const RESEARCH_DIRECTOR_PROMPT_TEMPLATE_VERSION = '2026-04-director-v2';

export interface ResearchDirectorCommonContextInput {
  topic: string;
  manualBrief?: string;
  selectedAngle?: string;
  customFocus?: string;
  mode: string;
  workflow: string;
  tone: string;
  lengthLabel: string;
  longLength?: '8-10m' | '12-15m' | '18-25m';
  shortLength?: '30-45s' | '45-60s';
  audienceDepth: string;
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  voiceCard?: string;
  searchLanguage?: '' | 'en' | 'fa';
  searchRegion?: '' | 'US' | 'GB' | 'DE' | 'JP' | 'IR';
  searchDays?: number;
  isAndroid: boolean;
  hasYouTubeApiKey: boolean;
  requireWebVerification: boolean;
  provider?: AiProviderId;
}

/**
 * Stage-specific completion token budgets for Groq (designed to stay safely inside
 * conservative 8,000 TPM free-tier limits alongside compacted prompts and safety margin).
 */
export const GROQ_STAGE_BUDGETS = {
  planning_request: { maxCompletionTokens: 1200, maxInputTokens: 5400 },
  web_research: { maxCompletionTokens: 1400, maxInputTokens: 2800 },
  curation_synthesis: { maxCompletionTokens: 1800, maxInputTokens: 5200 },
  sufficiency_gate: { maxCompletionTokens: 900, maxInputTokens: 5000 },
  script_audit: { maxCompletionTokens: 1500, maxInputTokens: 5500 },
} as const;

/**
 * Maps episode mode & target length to accurate YouTube Data API videoDuration filter.
 * YouTube API buckets: short (<4m), medium (4-20m), long (>20m).
 */
export function resolveTargetYouTubeDuration(
  mode: string,
  lengthLabel?: string,
  longLength?: '8-10m' | '12-15m' | '18-25m',
): 'any' | 'short' | 'medium' | 'long' {
  if (mode === 'short') return 'short';
  const combined = `${longLength ?? ''} ${lengthLabel ?? ''}`.toLowerCase();
  if (/\b(8\s*[-–]\s*10|10\s*m|12\s*[-–]\s*15|8-10m|12-15m)\b/.test(combined)) {
    return 'medium';
  }
  if (/\b(18\s*[-–]\s*25|18-25m|15\s*[-–]\s*25)\b/.test(combined)) {
    return 'any'; // Spans YouTube's medium (<=20m) and long (>20m) buckets
  }
  if (mode === 'long') return 'medium';
  return 'any';
}

export function estimateTokenCount(text: string, charsPerToken = 3.5): number {
  const clean = text ?? '';
  if (!clean) return 0;
  // Conservative default (~3.5 chars per token for mixed English/JSON/structural text)
  return Math.ceil(clean.length / Math.max(2.0, charsPerToken));
}

/**
 * 1. Common Research Director Context (sent in EVERY stateless planning, curation, and follow-up call).
 */
export function buildCommonResearchDirectorContext(
  params: ResearchDirectorCommonContextInput,
): string {
  const pillarMeta = getChannelPillarMeta(params.pillar);
  const modeMeta = getNarrativeModeMeta(params.narrativeMode);
  const prodMeta = getProductionLevelMeta(params.productionLevel);
  const compactMode = params.provider === 'groq';

  return [
    `# MOHSEN SCOUT — STATELESS AI RESEARCH DIRECTOR (${RESEARCH_DIRECTOR_PROMPT_TEMPLATE_VERSION})`,
    'RESPONSIBILITY BOUNDARY:',
    '- You are the AI Research Director. Four local app engines collect internal YouTube & outlier data that NO web search can retrieve; the local coordinator handles execution, retries, provider-aware rate/token pacing, sufficiency, and final local prompt assembly.',
    '- VIRAL PERFORMANCE OBJECTIVE: Optimize every query, filter, curation choice, and competitor gap for HIGH-VIEW, high-momentum, breakout-proven YouTube science content — NOT a dry academic survey. Prioritize outliers (high views/sub, high views/day, high relativeToMedian), proven title/hook tension, and fresh trending scientific discoveries.',
    '- NEVER write the final production prompt or either script file (`cosyvoice_production_script.txt` / `clean_tts_script.txt`). NEVER mention or invent CosyVoice 3 A–Q delivery tags.',
    '- App Space News and YouTube News tabs are PERMANENTLY EXCLUDED (`acceptedNews: []`, `acceptedYouTubeUpdates: []`).',
    '',
    '# IMMUTABLE USER TOPIC & SETTINGS SNAPSHOT',
    `- Topic: "${params.topic.trim()}"`,
    params.manualBrief?.trim() ? `- Creator Brief: ${params.manualBrief.trim()}` : '',
    params.selectedAngle?.trim() ? `- Selected Angle: ${params.selectedAngle.trim()}` : '',
    params.customFocus?.trim() ? `- Custom Focus: ${params.customFocus.trim()}` : '',
    `- Active Pillar: ${pillarMeta.enLabel} | Narrative Mode: ${modeMeta.enLabel} | Production Level: ${prodMeta.enLabel}`,
    `- Target Format: mode=${params.mode}, workflow=${params.workflow}, tone=${params.tone}, length=${params.lengthLabel}, audienceDepth=${params.audienceDepth}`,
    `- Search Filter Constraints: duration=${resolveTargetYouTubeDuration(params.mode, params.lengthLabel, params.longLength)}, days=${params.searchDays ?? 365}, language=${params.searchLanguage || 'en'}, region=${params.searchRegion || 'global'}`,
    `- Runtime: isAndroid=${params.isAndroid}, hasYouTubeApiKey=${params.hasYouTubeApiKey}, requireWebVerification=${params.requireWebVerification}`,
    '',
    buildGeminiChannelContext({
      pillar: params.pillar,
      narrativeMode: params.narrativeMode,
      productionLevel: params.productionLevel,
      voiceCard: params.voiceCard,
    }),
    '',
    buildGeminiTabsCatalog(params.isAndroid, {
      hasYouTubeApiKey: params.hasYouTubeApiKey,
      compact: compactMode,
    }),
    '',
    compactMode ? '' : buildGeminiQualityPolicy(),
    compactMode ? '' : `\n${buildGeminiHumanizerRules()}`,
  ]
    .filter(Boolean)
    .join('\n');
}

/**
 * 2. Stage 2 Initial Planning Prompt (stateless — outputs ONLY the structured Research Plan JSON).
 */
export function buildStage2InitialPlanningPrompt(
  params: ResearchDirectorCommonContextInput,
): { systemInstruction: string; userPrompt: string } {
  const systemInstruction = buildCommonResearchDirectorContext(params);
  const preferredDuration = resolveTargetYouTubeDuration(
    params.mode,
    params.lengthLabel,
    params.longLength,
  );
  const defaultDays = params.searchDays && params.searchDays > 0 ? params.searchDays : 365;
  const userPrompt = [
    '# STAGE 2: STATELESS INITIAL RESEARCH PLANNING REQUEST',
    `Design a viral-oriented, evidence-led, disambiguated multi-engine execution plan for topic: "${params.topic.trim()}".`,
    '',
    'REQUIREMENTS:',
    '1. Think like a breakout YouTube strategist FIRST: disambiguate polysemous or generic terms (e.g. "Horizon", "Nova", "Sun", "Titan", "Mars", "Void", "Dark") into strict astrophysics / planetary science / space-exploration queries designed to uncover HIGH-DEMAND, high-momentum viral videos (never gaming, music, skincare, or pop culture).',
    '2. Provide clean, complementary parameters for ALL active internal engines (do not send identical lazy queries to every engine):',
    `   - youtubeSearch (evergreen performance + top framing; note YouTube buckets: short<4m, medium=4-20m, long>20m): { query, order ("relevance"|"date"|"viewCount"|"rating"), duration ("${preferredDuration}"), days (${defaultDays}), count (30), language ("${params.searchLanguage || 'en'}"), region ("${params.searchRegion || ''}"), definition ("any"|"high"), caption ("any"|"closedCaption"), eventType ("any"|"live"|"upcoming") }`,
    `   - opportunityRadar (highest-value breakout/velocity engine): { query, order ("viewCount"|"relevance"|"date"), duration ("${preferredDuration}"), days (${Math.min(defaultDays, 365)}), count (30), language ("${params.searchLanguage || 'en'}"), region ("${params.searchRegion || ''}") }`,
    `   - pythonScout (Android multi-metric Excel leaderboard): { enabled (${params.isAndroid}), topic, since ("year"|"month"|"week"|"today"|"any"), length ("${preferredDuration}"), sort ("breakout"|"momentum"|"views"|"engagement"|"likes"|"recent"), maxResults (30) }`,
    '   - channelAnalyzer: ALWAYS set strategy="discover_from_engines" by default unless explicit verified UC... IDs or @handles were provided in Creator Brief; Pass-1 discovery will immediately audit real breakout & emerging (<5k) science creators returned by the 3 video engines (returning outliers, tags, winning title words, duration split, and best upload times).',
    '   - videoIntelligence: { enabled: true, maxVideos: 3 }',
    '   - webResearchQueries: 2 to 4 concrete scientific + trending-discovery queries (NASA, ESA, JPL, STScI, EHT, CERN, peer-reviewed ApJ/Nature/Science/arXiv astro-ph, plus 2024–2026 breakthroughs).',
    '3. Return ONLY valid JSON matching the Research Plan schema.',
  ].join('\n');

  return { systemInstruction, userPrompt };
}

/**
 * 3. Stage 5A Independent Web Research Prompt (used by Groq `browser_search` OR Gemini `google_search` in standalone pass).
 */
export function buildStage5WebSearchPrompt(params: {
  topic: string;
  plannedQueries: readonly string[];
  existingUrls: readonly string[];
}): { systemInstruction: string; userPrompt: string } {
  const systemInstruction = [
    'You are an independent astrophysics & space-exploration fact verification researcher.',
    'Search authoritative institutional and peer-reviewed sources ONLY (NASA, ESA, JPL, STScI, ESO, EHT, CERN, Nature, Science, ApJ, MNRAS, A&A, NASA ADS, arXiv astro-ph).',
    'Never treat YouTube videos, blogs without primary citations, astrology, or entertainment fandoms as scientific truth.',
    'Explicitly distinguish measured/observed data, theoretical models, preprints (non-peer-reviewed), and open unknowns.',
    'Always cite exact source URLs retrieved from live search results.',
  ].join('\n');

  const queriesBlock =
    params.plannedQueries.length > 0
      ? params.plannedQueries.map((q, i) => `${i + 1}. ${q}`).join('\n')
      : `1. "${params.topic.trim()}" NASA ESA JPL official mission measurements\n2. "${params.topic.trim()}" peer-reviewed ApJ Nature Science paper`;

  const userPrompt = [
    `Topic to verify scientifically: "${params.topic.trim()}"`,
    '',
    'Run live web searches for these queries:',
    queriesBlock,
    params.existingUrls.length > 0
      ? `\nPreviously retrieved URLs (find deeper or complementary primary citations if needed):\n${params.existingUrls.slice(0, 8).map((u) => `- ${u}`).join('\n')}`
      : '',
    '',
    'For each verified scientific finding, state:',
    '- Exact source title, institution/journal, year, and verified URL',
    '- Concrete measured parameters / numbers / instrument names / error bars',
    '- Epistemic label: peer-reviewed journal paper vs institutional release vs preprint vs open unknown',
    '- Highlight any recent 2024–2026 breakthroughs, trending discoveries, surprising anomalies, or findings that overturn textbook assumptions — ideal hooks for a high-retention YouTube science episode.',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

function clipSnapshotForTokenBudget(
  snapshot: FourEngineResearchSnapshot,
  compact: boolean,
  ultraCompact = false,
): Record<string, unknown> {
  const maxVideoRows = ultraCompact ? 6 : compact ? 12 : 30;
  const maxChannelRows = ultraCompact ? 2 : compact ? 4 : 12;
  const maxOutliersPerCh = ultraCompact ? 3 : compact ? 5 : 15;
  const maxTagCount = ultraCompact ? 5 : compact ? 8 : 12;

  return {
    collectedAt: snapshot.collectedAt,
    freshness: snapshot.freshness,
    youtubeSearch: {
      status: snapshot.youtubeSearch.status,
      query: snapshot.youtubeSearch.query,
      totalAvailable: snapshot.youtubeSearch.totalAvailable,
      includedCount: snapshot.youtubeSearch.includedCount,
      error: snapshot.youtubeSearch.error,
      records: snapshot.youtubeSearch.records.slice(0, maxVideoRows).map((r) => ({
        videoId: r.videoId,
        title: r.title,
        url: r.url,
        channel: r.channel,
        channelId: r.channelId,
        views: r.views,
        likes: r.likes ?? null,
        comments: r.comments ?? null,
        subscribers: r.subscribers,
        viewsPerDay: r.viewsPerDay,
        engagementRatePct: r.engagementRatePct,
        duration: r.duration,
        publishedAt: r.publishedAt,
        relevanceRank: r.relevanceRank,
      })),
    },
    opportunityRadar: {
      status: snapshot.opportunityRadar.status,
      query: snapshot.opportunityRadar.query,
      medianViews: snapshot.opportunityRadar.medianViews,
      medianViewsPerDay: snapshot.opportunityRadar.medianViewsPerDay,
      avgEngagementPct: snapshot.opportunityRadar.avgEngagementPct,
      sampleConfidence: snapshot.opportunityRadar.sampleConfidence ?? null,
      marketSignal: snapshot.opportunityRadar.marketSignal,
      totalAvailable: snapshot.opportunityRadar.totalAvailable,
      error: snapshot.opportunityRadar.error,
      ...(snapshot.opportunityRadar.runs && snapshot.opportunityRadar.runs.length > 1
        ? {
            independentRunBaselines: snapshot.opportunityRadar.runs.map((run) => ({
              runIndex: run.runIndex,
              query: run.query,
              status: run.status,
              medianViews: run.medianViews,
              medianViewsPerDay: run.medianViewsPerDay,
              avgEngagementPct: run.avgEngagementPct ?? null,
              sampleConfidence: run.sampleConfidence ?? null,
              marketSignal: run.marketSignal ?? null,
              includedCount: run.includedCount,
            })),
          }
        : {}),
      records: snapshot.opportunityRadar.records.slice(0, maxVideoRows).map((r) => ({
        videoId: r.videoId,
        title: r.title,
        channel: r.channel,
        channelId: r.channelId,
        views: r.views,
        subscribers: r.subscribers,
        viewsPerSub: r.viewsPerSub,
        viewsPerDay: r.viewsPerDay,
        momentumScore: r.momentumScore,
        band: r.band,
        relativeToMedian: r.relativeToMedian,
        baselineKind: r.baselineKind,
        engagementRatePct: r.engagementRatePct,
        durationSeconds: r.durationSeconds,
        contentType: r.contentType,
        titleFormat: r.titleFormat,
        ...(r.scoreReasons && r.scoreReasons.length > 0
          ? { scoreReasons: r.scoreReasons.slice(0, compact ? 3 : 5) }
          : {}),
        sampleConfidence: r.sampleConfidence ?? null,
        publishedAt: r.publishedAt,
      })),
    },
    pythonScout: {
      status: snapshot.pythonScout.status,
      topic: snapshot.pythonScout.topic,
      ok: snapshot.pythonScout.ok,
      skippedReason: snapshot.pythonScout.skippedReason,
      error: snapshot.pythonScout.error,
      totalAvailable: snapshot.pythonScout.totalAvailable,
      columns: snapshot.pythonScout.columns,
      records: snapshot.pythonScout.records.slice(0, maxVideoRows),
    },
    channelAnalyzer: {
      status: snapshot.channelAnalyzer.status,
      totalAvailable: snapshot.channelAnalyzer.totalAvailable,
      errors: snapshot.channelAnalyzer.errors,
      channels: snapshot.channelAnalyzer.channels.slice(0, maxChannelRows).map((c) => ({
        channelId: c.channelId,
        title: c.title,
        subscriberCount: c.subscriberCount,
        medianViews: c.medianViews,
        meanViews: c.meanViews ?? null,
        uploadsPerMonth: c.uploadsPerMonth,
        sampleSize: c.sampleSize,
        sampleConfidence: c.sampleConfidence,
        viewsSkew: c.viewsSkew ?? null,
        consistencyCV: c.consistencyCV ?? null,
        ...(c.durationSplit ? { durationSplit: c.durationSplit } : {}),
        ...(c.bestTimes && c.bestTimes.length > 0 ? { bestTimes: c.bestTimes.slice(0, 4) } : {}),
        winningTitleWords: c.winningTitleWords.slice(0, compact ? 8 : 12),
        titlePatterns: c.titlePatterns.slice(0, 6),
        ...(c.titlePhrases && c.titlePhrases.length > 0
          ? { titlePhrases: c.titlePhrases.slice(0, 6) }
          : {}),
        ...(c.topTags && c.topTags.length > 0
          ? { topTags: c.topTags.slice(0, maxTagCount) }
          : {}),
        topOutliers: c.topOutliers.slice(0, maxOutliersPerCh).map((o) => ({
          videoId: o.videoId,
          title: o.title,
          views: o.views,
          likes: o.likes ?? null,
          comments: o.comments ?? null,
          viewsPerDay: o.viewsPerDay ?? null,
          outlierScore: o.outlierScore,
          peerOutlierScore: o.peerOutlierScore,
          momentumScore: o.momentumScore,
          band: o.band,
          contentType: o.contentType ?? null,
          duration: o.duration ?? null,
          titleFormat: o.titleFormat ?? null,
          publishedAt: o.publishedAt ?? null,
        })),
      })),
    },
    videoIntelligence: (snapshot.videoIntelligence?.records ?? []).slice(0, 4).map((v) => ({
      videoId: v.videoId,
      title: v.title,
      channel: v.channel,
      transcriptSource: v.transcriptSource,
      openingHook: v.openingHook,
      ...(v.transcriptSource === 'captions' && v.transcriptExcerpt
        ? { transcriptExcerpt: v.transcriptExcerpt.slice(0, compact ? 300 : 650) }
        : v.description
          ? { descriptionSnippet: v.description.slice(0, compact ? 180 : 320) }
          : {}),
      chapters: v.chapters.slice(0, 8),
      topComments: v.topComments.slice(0, compact ? 3 : 5),
    })),
  };
}

/**
 * 4. Stage 5B Stateless Curation & Synthesis Prompt
 * Compacts snapshot automatically if token estimate exceeds Groq soft budget while preserving all provenance.
 */
export function buildStage5CurationSynthesisPrompt(params: {
  common: ResearchDirectorCommonContextInput;
  snapshot: FourEngineResearchSnapshot;
  webNotes: string;
  groundedSources: readonly GroundedSource[];
  focusHint?: string;
}): { systemInstruction: string; userPrompt: string; compacted: boolean } {
  const systemInstruction = buildCommonResearchDirectorContext(params.common);
  const compactDefault = params.common.provider === 'groq';

  const makePromptBody = (compact: boolean, ultraCompact = false) => {
    const clippedSnap = clipSnapshotForTokenBudget(params.snapshot, compact, ultraCompact);
    const sourcesText =
      params.groundedSources.length > 0
        ? params.groundedSources
            .slice(0, ultraCompact ? 6 : compact ? 10 : 20)
            .map((s, idx) => `${idx + 1}. ${s.title || 'Untitled'} — ${s.url}`)
            .join('\n')
        : 'NONE (No verified external web sources returned yet).';

    return [
      '# STAGE 5: STATELESS EVIDENCE CURATION, COMPETITOR GAP & EPISODE STRATEGY SYNTHESIS',
      params.focusHint ? `FOCUS FOR THIS PASS: ${params.focusHint}` : '',
      '',
      'CRITICAL ANTI-HALLUCINATION CONTRACT:',
      '- ONLY reference `videoId`, `channelId`, `title`, and URLs explicitly present inside the 4-Engine Snapshot OR Verified Web Sources below.',
      '- NEVER copy an ID without matching its true title/tab/metrics. Reject off-topic music, gaming, fiction, astrology, or homonym clutter into `rejectedItems`.',
      '- Do NOT reject small (<5k subs) real science channels — evaluate them on topic relevance + outlier ratio.',
      '- Do NOT generate the production script or CosyVoice A–Q tags. Output ONLY the curated research synthesis JSON.',
      '',
      '## VERIFIED LIVE WEB SOURCES & SCIENTIFIC NOTES:',
      sourcesText,
      params.webNotes.trim()
        ? `\nWEB RESEARCH NOTES:\n${params.webNotes.trim().slice(0, ultraCompact ? 900 : compact ? 2000 : 4800)}`
        : '',
      '',
      '## COMPLETE FOUR-ENGINE COLLECTED DATASET:',
      JSON.stringify(clippedSnap),
    ]
      .filter(Boolean)
      .join('\n');
  };

  let userPrompt = makePromptBody(compactDefault, false);
  let compacted = compactDefault;
  const compactionThreshold =
    params.common.provider === 'groq'
      ? GROQ_STAGE_BUDGETS.curation_synthesis.maxInputTokens
      : 48_000;
  if (estimateTokenCount(systemInstruction + userPrompt) > compactionThreshold) {
    userPrompt = makePromptBody(true, params.common.provider === 'groq');
    compacted = true;
  }

  return { systemInstruction, userPrompt, compacted };
}

/**
 * 5. Stage 6 Targeted Follow-Up Query Prompt (ONLY generates replacement queries for missingCategories).
 */
export function buildTargetedFollowUpPrompt(params: {
  common: ResearchDirectorCommonContextInput;
  missingCategories: readonly string[];
  sufficiencyReason: string;
  previousQueries: {
    youtube: string[];
    radar: string[];
    python: string[];
    channels: string[];
    web: string[];
  };
  candidateChannelIds: readonly string[];
  followUpCycle: number;
}): { systemInstruction: string; userPrompt: string } {
  const systemInstruction = buildCommonResearchDirectorContext(params.common);
  const userPrompt = [
    `# STAGE 6: TARGETED RECOVERY PLAN FOR MISSING RESEARCH CATEGORIES (CYCLE ${params.followUpCycle})`,
    `SUFFICIENCY GATE REASON: ${params.sufficiencyReason}`,
    `MISSING CATEGORIES ONLY (DO NOT plan engines that are NOT in this list): ${JSON.stringify(params.missingCategories)}`,
    '',
    'PREVIOUSLY EXECUTED QUERIES (use genuinely DIFFERENT phrasing/angles/wider filters; never repeat identical failed queries):',
    JSON.stringify(params.previousQueries),
    params.candidateChannelIds.length > 0
      ? `DISCOVERED CHANNEL CANDIDATES FROM EXISTING RESULTS: ${JSON.stringify(params.candidateChannelIds)}`
      : '',
    '',
    'Return ONLY JSON containing broader/disambiguated recovery parameters strictly for the missing categories above.',
  ]
    .filter(Boolean)
    .join('\n');

  return { systemInstruction, userPrompt };
}

// ═══════════════════════════════════════════════════════════════════════════════
// STRICT JSON SCHEMAS FOR STATELESS GROQ / GEMINI STRUCTURED CALLS
// ═══════════════════════════════════════════════════════════════════════════════

export const STAGE2_PLAN_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  additionalProperties: false,
  properties: {
    topicInterpretation: { type: 'string' },
    disambiguationRisk: { type: 'string' },
    rationaleFa: { type: 'string' },
    youtubeSearch: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        order: { type: 'string', enum: ['relevance', 'date', 'viewCount', 'rating'] },
        duration: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        days: { type: 'integer' },
        count: { type: 'integer' },
        language: { type: 'string', enum: ['en', 'fa'] },
        region: { type: 'string', enum: ['US', 'GB', 'DE', 'JP', 'IR'] },
        definition: { type: 'string', enum: ['any', 'high'] },
        caption: { type: 'string', enum: ['any', 'closedCaption'] },
        eventType: { type: 'string', enum: ['any', 'live', 'upcoming'] },
      },
      required: ['query'],
    },
    opportunityRadar: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        order: { type: 'string', enum: ['relevance', 'date', 'viewCount'] },
        duration: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        days: { type: 'integer' },
        count: { type: 'integer' },
        language: { type: 'string', enum: ['en', 'fa'] },
        region: { type: 'string', enum: ['US', 'GB', 'DE', 'JP', 'IR'] },
      },
      required: ['query'],
    },
    pythonScout: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        topic: { type: 'string' },
        since: { type: 'string', enum: ['any', 'hour', 'today', 'week', 'month', 'year'] },
        length: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        sort: {
          type: 'string',
          enum: ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent'],
        },
        maxResults: { type: 'integer' },
      },
      required: ['enabled', 'topic'],
    },
    channelAnalyzer: {
      type: 'object',
      properties: {
        strategy: { type: 'string', enum: ['discover_from_engines', 'explicit'] },
        targets: { type: 'array', items: { type: 'string' } },
      },
      required: ['strategy'],
    },
    videoIntelligence: {
      type: 'object',
      properties: {
        enabled: { type: 'boolean' },
        maxVideos: { type: 'integer' },
      },
    },
    webResearchQueries: {
      type: 'array',
      items: { type: 'string' },
    },
  },
  required: [
    'topicInterpretation',
    'rationaleFa',
    'youtubeSearch',
    'opportunityRadar',
    'pythonScout',
    'channelAnalyzer',
    'webResearchQueries',
  ],
};

export const STAGE5_SYNTHESIS_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    acceptedVideos: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          videoId: { type: 'string' },
          tab: {
            type: 'string',
            enum: ['youtubeSearch', 'opportunityRadar', 'pythonScout', 'externalWebDiscovery'],
          },
          reason: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          channel: { type: 'string' },
        },
        required: ['videoId', 'tab', 'reason'],
      },
    },
    featuredVideoIds: { type: 'array', items: { type: 'string' } },
    acceptedChannels: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          channelId: { type: 'string' },
          input: { type: 'string' },
          title: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['channelId', 'title', 'reason'],
      },
    },
    rejectedItems: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tab: { type: 'string' },
          label: { type: 'string' },
          idOrHandle: { type: 'string' },
          reason: { type: 'string' },
        },
        required: ['tab', 'label', 'reason'],
      },
    },
    webFindings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          url: { type: 'string' },
          sourceName: { type: 'string' },
          publishedOrYear: { type: 'string' },
          keyFact: { type: 'string' },
          epistemicStatus: {
            type: 'string',
            enum: ['measured', 'hypothesis', 'open_question', 'news'],
          },
          evidenceClassification: { type: 'string' },
          isPreprint: { type: 'boolean' },
          peerReviewed: { type: 'boolean' },
        },
        required: ['title', 'url', 'sourceName', 'keyFact', 'epistemicStatus'],
      },
    },
    externalVideoCandidates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          videoId: { type: 'string' },
          url: { type: 'string' },
          title: { type: 'string' },
          channel: { type: 'string' },
          note: { type: 'string' },
        },
      },
    },
    competitorAnalysis: {
      type: 'object',
      properties: {
        strongestBreakouts: { type: 'array', items: { type: 'string' } },
        channelOutperformers: { type: 'array', items: { type: 'string' } },
        commonTitlePatterns: { type: 'array', items: { type: 'string' } },
        contentSaturation: { type: 'string' },
        audienceSignals: { type: 'array', items: { type: 'string' } },
        overlookedGaps: { type: 'array', items: { type: 'string' } },
      },
    },
    contentOpportunity: {
      type: 'object',
      properties: {
        competitorsAlreadyCovered: { type: 'array', items: { type: 'string' } },
        oversimplifiedAreas: { type: 'array', items: { type: 'string' } },
        unansweredQuestions: { type: 'array', items: { type: 'string' } },
        differentiatedFinding: { type: 'string' },
        unfairAdvantageAngle: { type: 'string' },
        whyStronger: { type: 'string' },
      },
    },
    recommendedPackaging: {
      type: 'object',
      properties: {
        titleDirection: { type: 'string' },
        alternativeTitles: { type: 'array', items: { type: 'string' } },
        thumbnailTension: { type: 'string' },
        openingHookConcept: { type: 'string' },
        firstScientificReveal: { type: 'string' },
        seoKeywords: { type: 'array', items: { type: 'string' } },
      },
    },
    episodeBrief: {
      type: 'object',
      properties: {
        unfairAdvantageAngle: { type: 'string' },
        keyPhysicalMechanisms: { type: 'array', items: { type: 'string' } },
        commonMisconceptions: { type: 'array', items: { type: 'string' } },
        openQuestions: { type: 'array', items: { type: 'string' } },
        recommendedTitles: { type: 'array', items: { type: 'string' } },
        recommendedHooks: { type: 'array', items: { type: 'string' } },
        seoPrimaryKeywords: { type: 'array', items: { type: 'string' } },
        disambiguatedSearchQueries: { type: 'array', items: { type: 'string' } },
        persianSummaryFa: { type: 'string' },
      },
    },
    dataLimitations: { type: 'array', items: { type: 'string' } },
    qualityPassed: { type: 'boolean' },
    completenessNoteFa: { type: 'string' },
  },
  required: [
    'acceptedVideos',
    'acceptedChannels',
    'rejectedItems',
    'webFindings',
    'episodeBrief',
    'qualityPassed',
    'completenessNoteFa',
  ],
};

export const STAGE6_FOLLOW_UP_JSON_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    rationaleFa: { type: 'string' },
    youtubeSearch: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        order: { type: 'string', enum: ['relevance', 'date', 'viewCount', 'rating'] },
        duration: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        days: { type: 'integer' },
        count: { type: 'integer' },
        language: { type: 'string', enum: ['en', 'fa'] },
      },
    },
    opportunityRadar: {
      type: 'object',
      properties: {
        query: { type: 'string' },
        order: { type: 'string', enum: ['relevance', 'date', 'viewCount'] },
        duration: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        days: { type: 'integer' },
        count: { type: 'integer' },
        language: { type: 'string', enum: ['en', 'fa'] },
      },
    },
    pythonScout: {
      type: 'object',
      properties: {
        topic: { type: 'string' },
        since: { type: 'string', enum: ['any', 'hour', 'today', 'week', 'month', 'year'] },
        length: { type: 'string', enum: ['any', 'short', 'medium', 'long'] },
        sort: {
          type: 'string',
          enum: ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent'],
        },
        maxResults: { type: 'integer' },
      },
    },
    channelTargets: { type: 'array', items: { type: 'string' } },
    webResearchQueries: { type: 'array', items: { type: 'string' } },
  },
  required: ['rationaleFa'],
};
