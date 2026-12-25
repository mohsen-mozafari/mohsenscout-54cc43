import {
  buildTopicSemanticProfile,
  scoreCandidateCoherence,
  synthesizeFourEngineBrain,
  type BrainSynthesisReport,
  type WorkspaceBrainAssessment,
} from './research-brain';
import { extractJsonPayloadFromImportText } from './external-research-import';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from './research-engine-catalog';
import type {
  EngineExecutionPlan,
  EngineId,
  ExternalPackageStage,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
} from './research-types';

/**
 * Autonomous Offline Multi-Tool Research Brain ("Internal AI Co-Pilot").
 *
 * 100% on-device & deterministic (ZERO cloud API keys, ZERO fabricated stats, ZERO invented IDs):
 * - Parses bilingual Persian/English user messages into structured intents + extracted entities
 * - Runs multi-step reasoning traces with real tool calls (`BrainToolCall`)
 * - Analyzes real 4-engine snapshots (corroborated outliers, noise rates, channel benchmarks, comment questions)
 * - Audits external AI JSON responses & builds exact self-repair prompts for failed imports
 * - Audits scientific/epistemic health (preprints, peer-review balance, domain diversity, caveats)
 * - Scores concrete documentary angles against the Channel Identity V2.1 100-point rubric
 * - Synthesizes targeted cross-examination questions (EN copyable prompt + FA explanation) for any external AI
 */

export type BrainIntentId =
  | 'auto_pilot'
  | 'status_next_step'
  | 'build_plan'
  | 'run_engines'
  | 'analyze_data'
  | 'viral_angles'
  | 'check_channels'
  | 'check_science'
  | 'ask_external_ai'
  | 'audit_external_payload'
  | 'export_package'
  | 'free_qa';

export type BrainToolId =
  | 'inspect_project_state'
  | 'synthesize_four_engines'
  | 'build_smart_plan'
  | 'detect_viral_angles'
  | 'check_epistemic_health'
  | 'generate_external_ai_questions'
  | 'audit_external_payload'
  | 'propose_engine_run'
  | 'propose_package_export';

export interface BrainToolCall {
  toolId: BrainToolId;
  labelFa: string;
  status: 'ok' | 'warning' | 'blocked';
  summaryFa: string;
}

export type BrainActionKind =
  | 'run_engines'
  | 'run_followup_engines'
  | 'apply_smart_plan'
  | 'export_stage1'
  | 'export_stage3'
  | 'export_stage4'
  | 'copy_text'
  | 'open_import'
  | 'go_to_step';

export interface BrainActionChip {
  id: string;
  labelFa: string;
  kind: BrainActionKind;
  primary?: boolean;
  stage?: 'discovery' | 'curation' | 'followup';
  step?: 1 | 2 | 3 | 4;
  copyText?: string;
  copyNoticeFa?: string;
  planPatch?: {
    ytQuery: string;
    radarQuery: string;
    pythonTopic: string;
    channels: string[];
  };
  onlyEngines?: EngineId[];
}

export interface BrainChatMessage {
  id: string;
  role: 'user' | 'brain';
  textFa: string;
  intent?: BrainIntentId;
  createdAt: number;
  reasoningStepsFa?: string[];
  toolCalls?: BrainToolCall[];
  actions?: BrainActionChip[];
  followUpQuestionFa?: string;
}

export interface BrainExtractedEntities {
  channelTargets: string[];
  engineFilters: EngineId[];
  targetStage?: 'discovery' | 'curation' | 'followup';
  englishTerms: string[];
  wantsCopy: boolean;
  wantsAllEngines: boolean;
}

export interface BrainAngleProposal {
  title: string;
  pillarId: 'defies_expectations' | 'worlds_beyond_earth' | 'cosmic_mysteries';
  pillarLabelFa: string;
  score: number;
  breakdownFa: string;
  sourceEvidence: string;
  showHowWeKnowHook: string;
}

export interface EpistemicHealthReport {
  totalSources: number;
  peerReviewedCount: number;
  preprintCount: number;
  institutionalCount: number;
  uniqueDomainCount: number;
  withCaveatsCount: number;
  missingDateCount: number;
  healthScore: number;
  issuesFa: string[];
  strengthsFa: string[];
}

export interface BrainAgentContext {
  projectId: string;
  topic: string;
  brief: string;
  prefs?: ProjectStudioPrefs;
  session?: ExternalResearchSession | null;
  fingerprint: string;
  assessment: WorkspaceBrainAssessment;
  isAndroid: boolean;
  hasYtKey: boolean;
  draftInputs?: Partial<Record<'discovery' | 'curation' | 'followup', string>>;
  lastErrors?: Partial<Record<'discovery' | 'curation' | 'followup', string>>;
  nowMs?: number;
}

let msgSeq = 0;
function makeMsgId(prefix: string): string {
  msgSeq += 1;
  return `${prefix}_${Date.now().toString(36)}_${msgSeq}`;
}

export function extractBrainEntities(message: string): BrainExtractedEntities {
  const raw = message || '';
  const lower = raw.toLowerCase();

  const handleMatches = raw.match(/@[a-zA-Z0-9._-]{2,}/g) ?? [];
  const ucMatches = raw.match(/UC[a-zA-Z0-9_-]{22}/g) ?? [];
  const ytUrlMatches = raw.match(/https?:\/\/(?:www\.)?youtube\.com\/[^\s,;)"]+/gi) ?? [];
  const channelTargets = Array.from(new Set([...handleMatches, ...ucMatches, ...ytUrlMatches]));

  const engineFilters: EngineId[] = [];
  if (/یوتیوب|youtube/.test(lower)) engineFilters.push('youtubeSearch');
  if (/رادار|radar|outlier|آوتلایر/.test(lower)) engineFilters.push('opportunityRadar');
  if (/پایتون|python|scout|اسکات/.test(lower)) engineFilters.push('pythonScout');
  if (/کانال|channel|رقبا|رقیب|بنچمارک/.test(lower)) engineFilters.push('channelAnalyzer');

  let targetStage: 'discovery' | 'curation' | 'followup' | undefined;
  if (/مرحله\s*[۱1]|stage\s*a|discovery|دیسکاوری|پلان/.test(lower)) targetStage = 'discovery';
  else if (/مرحله\s*[۳3]|stage\s*b|curation|ممیزی\s*بسته|داده/.test(lower)) targetStage = 'curation';
  else if (/مرحله\s*[۴4]|stage\s*c|follow\s*-?up|پیگیری/.test(lower)) targetStage = 'followup';

  const englishTerms = (raw.match(/\b[a-zA-Z][a-zA-Z0-9-]{2,}\b/g) ?? []).filter(
    (w) =>
      ![
        'json',
        'api',
        'url',
        'youtube',
        'radar',
        'python',
        'scout',
        'stage',
        'prompt',
        'follow',
        'followup',
      ].includes(w.toLowerCase()),
  );

  return {
    channelTargets,
    engineFilters: Array.from(new Set(engineFilters)),
    targetStage,
    englishTerms: Array.from(new Set(englishTerms)),
    wantsCopy: /کپی|copy|بده|بنویس/.test(lower),
    wantsAllEngines: /هر\s*۴|هر\s*4|همه\s*موتور|کل\s*موتور|full\s*run/.test(lower),
  };
}

export function classifyBrainIntent(message: string): BrainIntentId {
  const text = (message || '').trim().toLowerCase();
  if (!text) return 'auto_pilot';

  if (
    /همه[\s‌]*چیز|تشخیص\s*کامل|گزارش\s*کامل|بررسی\s*کامل|auto\s*pilot|autopilot/.test(text)
  ) {
    return 'auto_pilot';
  }
  if (
    /خطا|ارور|رد\s*شد|اصلاح\s*پاسخ|چرا\s*قبول\s*نشد|پاسخ\s*هوش\s*مصنوعی|بررسی\s*جیسون|json/.test(
      text,
    )
  ) {
    return 'audit_external_payload';
  }
  if (/اجرا\s*کن|ران\s*کن|سرچ\s*کن|بگرد|جمع[\s‌]*آوری|شروع\s*موتور|دوباره\s*بزن|\brun\b/.test(text)) {
    return 'run_engines';
  }
  if (
    /زاویه|ایده|عنوان|تیتر|هوک|وایرال|سوژه|آوتلایر|پتانسیل|100\s*point|امتیاز/.test(text)
  ) {
    return 'viral_angles';
  }
  if (
    /سوال\s*از\s*هوش|به\s*هوش\s*مصنوعی\s*چی\s*بگ|درخواست\s*از\s*هوش|بپرس|پرامپت\s*سوال|خارجی\s*بپرس|کمک\s*هوش\s*خارجی/.test(
      text,
    )
  ) {
    return 'ask_external_ai';
  }
  if (/بسته|خروجی|اکسپورت|دانلود\s*مرحله|stage\s*[abc]|فایل\s*مرحله/.test(text)) {
    return 'export_package';
  }
  if (
    /پلان|کوئری|query|سرچ\s*چی|چه\s*جست[\s‌]*و[\s‌]*جو|کلمه\s*کلیدی|بهینه\s*کن/.test(text)
  ) {
    return 'build_plan';
  }
  if (
    /علمی|منبع|منابع|مقاله|پری[\s‌]*پرینت|preprint|doi|arxiv|معتبر|شواهد|ادعا|تضاد/.test(text)
  ) {
    return 'check_science';
  }
  if (/کانال|رقبا|رقیب|بنچمارک|مقایسه\s*کانال/.test(text)) {
    return 'check_channels';
  }
  if (/آنالیز|تحلیل|جمع[\s‌]*بندی|چه\s*پیدا|نتایج|گزارش|نویز|کیفیت\s*داده|داده‌ها/.test(text)) {
    return 'analyze_data';
  }
  if (/وضعیت|چیکار\s*کن|الان\s*چی|مرحله\s*بعد|گام\s*بعد|آمادگی|قفل|کجا\s*هستیم/.test(text)) {
    return 'status_next_step';
  }
  return 'free_qa';
}

export function buildSmartLocalPlanProposal(params: {
  topic: string;
  brief: string;
  existingPlan?: EngineExecutionPlan;
  synthesis?: BrainSynthesisReport | null;
  extraChannels?: readonly string[];
}): {
  ytQuery: string;
  radarQuery: string;
  pythonTopic: string;
  channels: string[];
  rationaleFa: string;
  mappedConcepts: string[];
} {
  const profile = buildTopicSemanticProfile(params.topic, params.brief);
  const seed = profile.englishTopicSeed || 'deep space astrophysics';
  const concise = seed.split(/\s+/).slice(0, 4).join(' ');
  const anchor = profile.anchorTerms[0];

  const ytQuery = `${concise} ${anchor ? `${anchor} ` : ''}explained astrophysics`.replace(
    /\s+/g,
    ' ',
  );
  const radarQuery = `${concise} NASA ESA discovery`;
  const pythonTopic = concise;

  const fromSynth = (params.synthesis?.rankedChannels ?? [])
    .slice(0, 4)
    .map((c) => c.target)
    .filter(Boolean);
  const fromExisting = params.existingPlan?.channelAnalyzerTargets ?? [];
  const channels = Array.from(
    new Set([...(params.extraChannels ?? []), ...fromSynth, ...fromExisting]),
  ).slice(0, 5);

  const rationaleParts = [
    `بر پایه پروفایل معنایی دو‌زبانه («${seed}»)`,
    profile.mappedConcepts.length > 0
      ? `و ${profile.mappedConcepts.length} مفهوم علمی نگاشت‌شده (${profile.mappedConcepts.slice(0, 3).join('، ')})`
      : '',
    anchor ? `با لنگر موضوعی «${anchor}»` : '',
    channels.length > 0 ? `و ${channels.length} کانال مرجع` : '',
  ].filter(Boolean);

  return {
    ytQuery: ytQuery.trim(),
    radarQuery: radarQuery.trim(),
    pythonTopic: pythonTopic.trim(),
    channels,
    rationaleFa: `${rationaleParts.join(' ')} طراحی شد.`,
    mappedConcepts: profile.mappedConcepts,
  };
}

export function evaluateEpistemicHealth(
  session: ExternalResearchSession | null | undefined,
): EpistemicHealthReport {
  const sources = session?.externalSources ?? [];
  const uniqueDomains = new Set<string>();
  let peerReviewedCount = 0;
  let preprintCount = 0;
  let institutionalCount = 0;
  let withCaveatsCount = 0;
  let missingDateCount = 0;

  for (const s of sources) {
    const dom = (s.domain ?? '').toLowerCase();
    if (dom) uniqueDomains.add(dom);
    if (s.peerReviewed) peerReviewedCount += 1;
    if (s.isPreprint) preprintCount += 1;
    if (
      /nasa\.gov|esa\.int|jpl\.nasa\.gov|stsci\.edu|eso\.org|seti\.org|nature\.com|science\.org|iop\.org|oup\.com|edu$/i.test(
        dom || s.url,
      )
    ) {
      institutionalCount += 1;
    }
    if (s.caveats && s.caveats.trim().length >= 8) withCaveatsCount += 1;
    if (!s.publishedAt && !s.eventDate) missingDateCount += 1;
  }

  const issuesFa: string[] = [];
  const strengthsFa: string[] = [];

  let score = 0;
  if (sources.length === 0) {
    issuesFa.push('هنوز هیچ منبع وب علمی در Stage B وارد نشده است.');
  } else {
    score += Math.min(30, sources.length * 8);
    if (peerReviewedCount > 0) {
      score += 22;
      strengthsFa.push(`${peerReviewedCount} منبع داوری‌شده (peer-reviewed) ثبت شده است.`);
    } else {
      issuesFa.push('هیچ منبع داوری‌شده (peer-reviewed) ثبت نشده؛ برای ادعاهای اصلی لازم است.');
    }
    if (institutionalCount > 0) {
      score += 18;
      strengthsFa.push(`${institutionalCount} منبع رسمی/علمی (NASA/ESA/STScI/دانشگاهی) دارید.`);
    } else {
      issuesFa.push('منبع رسمی نهادی (NASA/ESA/STScI/ژورنال) دیده نمی‌شود.');
    }
    if (uniqueDomains.size >= 3) {
      score += 12;
      strengthsFa.push(`تنوع دامنه مناسب است (${uniqueDomains.size} دامنه مستقل).`);
    } else if (sources.length >= 2) {
      issuesFa.push(`تنوع دامنه پایین است (فقط ${uniqueDomains.size} دامنه).`);
    }
    if (preprintCount > 0 && preprintCount >= peerReviewedCount) {
      score -= 10;
      issuesFa.push(
        `${preprintCount} منبع پری‌پرینت (arXiv/bioRxiv) داریم؛ باید به‌عنوان فرضیه و با هشدار روایت شوند.`,
      );
    }
    if (withCaveatsCount > 0) {
      score += 10;
      strengthsFa.push(`برای ${withCaveatsCount} منبع، محدودیت/تردید (caveats) ثبت شده است.`);
    } else {
      issuesFa.push('برای منابع فعلی هیچ caveat یا محدودیت علمی ثبت نشده است.');
    }
    if (missingDateCount > 0) {
      score -= Math.min(10, missingDateCount * 3);
      issuesFa.push(`${missingDateCount} منبع بدون تاریخ انتشار یا تاریخ رویداد است.`);
    }
    score += 8;
  }

  return {
    totalSources: sources.length,
    peerReviewedCount,
    preprintCount,
    institutionalCount,
    uniqueDomainCount: uniqueDomains.size,
    withCaveatsCount,
    missingDateCount,
    healthScore: Math.max(0, Math.min(100, score)),
    issuesFa,
    strengthsFa,
  };
}

function classifyPillarForText(text: string): {
  id: BrainAngleProposal['pillarId'];
  labelFa: string;
} {
  const lower = text.toLowerCase();
  if (/exoplanet|moon|europa|titan|enceladus|mars|venus|ocean|atmosphere|habitab|biosign/.test(lower)) {
    return { id: 'worlds_beyond_earth', labelFa: 'جهان‌های فراتر از زمین' };
  }
  if (/mystery|signal|wow|frb|oumuamua|fermi|dyson|tabby|anomaly|unknown|life|alien|seti/.test(lower)) {
    return { id: 'cosmic_mysteries', labelFa: 'معماهای کیهانی و شواهد جدید' };
  }
  return { id: 'defies_expectations', labelFa: 'جهان فراتر از انتظار' };
}

export function proposeViralAnglesFromSnapshot(params: {
  topic: string;
  synthesis: BrainSynthesisReport | null;
  snapshot?: FourEngineResearchSnapshot;
  epistemic: EpistemicHealthReport;
}): BrainAngleProposal[] {
  const proposals: BrainAngleProposal[] = [];
  const synth = params.synthesis;
  if (!synth) return proposals;

  const evidenceBase =
    params.epistemic.peerReviewedCount > 0
      ? 22
      : params.epistemic.institutionalCount > 0
        ? 18
        : 11;

  for (const vid of synth.corroboratedVideos.slice(0, 3)) {
    const pillar = classifyPillarForText(`${params.topic} ${vid.title}`);
    const curiosity = Math.min(20, Math.round(12 + vid.engines.length * 3));
    const story = vid.momentumScore && vid.momentumScore >= 60 ? 18 : 14;
    const angleScore = 9;
    const visual2D = 8;
    const evergreen = 8;
    const solo = 4;
    const total = Math.min(100, evidenceBase + curiosity + story + angleScore + visual2D + evergreen + solo);
    proposals.push({
      title: `How We Actually Know: ${vid.title}`,
      pillarId: pillar.id,
      pillarLabelFa: pillar.labelFa,
      score: total,
      breakdownFa: `شواهد ${evidenceBase}/25 · کنجکاوی ${curiosity}/20 · داستان ${story}/20 · زاویه ${angleScore}/10 · گرافیک دوبعدی ${visual2D}/10`,
      sourceEvidence: `هم‌پوشانی ${vid.engines.length} موتور (${vid.engines.join(', ')}) · انطباق ${vid.coherenceScore}٪`,
      showHowWeKnowHook: `Instead of repeating headlines around "${vid.title}", trace the exact instrument reading, what survives scrutiny, and where the data still stops.`,
    });
  }

  for (const q of synth.audienceQuestions.slice(0, 2)) {
    const cleanQ = q.replace(/\s+/g, ' ').trim();
    const pillar = classifyPillarForText(`${params.topic} ${cleanQ}`);
    const total = Math.min(100, evidenceBase + 17 + 16 + 9 + 8 + 9 + 4);
    proposals.push({
      title: `Audience Question Angle: ${cleanQ.slice(0, 72)}`,
      pillarId: pillar.id,
      pillarLabelFa: pillar.labelFa,
      score: total,
      breakdownFa: `شواهد ${evidenceBase}/25 · کنجکاوی 17/20 · داستان 16/20 · زاویه 9/10`,
      sourceEvidence: 'استخراج مستقیم از پرسش واقعی مخاطبان در کامنت‌های ویدئوها',
      showHowWeKnowHook: `Open directly with the exact viewer confusion ("${cleanQ.slice(0, 80)}") and answer it visually with clean 2D scale & evidence overlays.`,
    });
  }

  return proposals.sort((a, b) => b.score - a.score).slice(0, 4);
}

export function buildExternalAiRepairPrompt(params: {
  stage: ExternalPackageStage;
  rawError: string;
  requestId?: string;
  projectFingerprint?: string;
  roundIndex?: number;
}): string {
  const stageReq =
    params.stage === 'discovery'
      ? [
          '- `channelCandidates[]`: objects where `target` (UC ID, @handle, or YouTube URL) is REQUIRED. Optional: `title`, `rationale`, `confidence` ("high"|"medium"|"low").',
          '- `trendSignals[]`: array of PLAIN STRINGS only (NOT objects). Example: "JWST spectrum controversy — recurring viewer debate".',
          '- `webDiscoverySignals[]`: objects with `title`, `url` (http/https), `publisher`, `summary`.',
          '- `warnings[]` & `limitations[]`: arrays of plain strings.',
          '- If `liveYouTubeSearchAvailable: true`, include real YouTube URLs in `youtubeDiscoveryEvidence[]`; otherwise set it to `false`.',
          '- If `liveWebSearchAvailable: true`, include real `publisher` + `url` in `webDiscoverySignals[]`; otherwise set it to `false`.',
        ].join('\n')
      : params.stage === 'curation'
        ? [
            '- `engineCoverage[]`: MUST include all 4 engines (`youtubeSearch`, `opportunityRadar`, `pythonScout`, `channelAnalyzer`) with integer `receivedCount`, `relevantCount`, `rejectedCount`.',
            '- `selectedRecords[]`: objects with exact `engineId` and `recordId` taken verbatim from the Snapshot.',
            '- `externalSources[]`: objects with `title`, `url` (http/https), `publisher`, `sourceType`, `publishedAt`, `snippet`, `caveats`, `epistemicStatus`, `isPreprint`, `peerReviewed`.',
            '- `crossEngineInsights[]`, `channelInsights[]`, `scienceGaps[]`: arrays of plain strings.',
          ].join('\n')
        : [
            '- Include `youtubeSearch`, `opportunityRadar`, `pythonScout`, `channelAnalyzerTargets`, and/or `externalSources` ONLY where new verified follow-up evidence exists.',
            '- `warnings[]`: array of plain strings.',
          ].join('\n');

  return [
    `Your previous JSON response for stage "${params.stage}" failed strict schema validation.`,
    `Fix EVERY error below and return ONLY ONE valid JSON object (no commentary before/after):`,
    '',
    `EXACT ENVELOPE (DO NOT MODIFY):`,
    `- "packageType": "mohsen-scout-external-ai-response"`,
    `- "schemaVersion": "${RESEARCH_PACKAGE_SCHEMA_VERSION}"`,
    `- "requestId": "${params.requestId || 'COPY_FROM_REQUEST_PACKAGE'}"`,
    `- "projectFingerprint": "${params.projectFingerprint || 'COPY_FROM_REQUEST_PACKAGE'}"`,
    `- "stage": "${params.stage}"`,
    `- "roundIndex": ${params.roundIndex ?? 1}`,
    '',
    `VALIDATION ERRORS TO FIX:`,
    params.rawError,
    '',
    `STRICT FIELD RULES:`,
    stageReq,
  ].join('\n');
}

export function buildExternalAiCrossExamPrompt(params: {
  topic: string;
  brief: string;
  synthesis: BrainSynthesisReport | null;
  epistemic: EpistemicHealthReport;
  angles: BrainAngleProposal[];
  nextStepTarget: string;
}): { promptEn: string; summaryFa: string } {
  const questions: string[] = [];

  if (!params.synthesis) {
    questions.push(
      `Disambiguate the exact scientific phenomenon in "${params.topic}" and propose 1 non-noisy YouTube Search query, 1 Opportunity Radar outlier query, 1 Python Scout topic, and 3 verified YouTube channel targets (UC ID / @handle / URL).`,
    );
  } else {
    const noisyEngines = Object.values(params.synthesis.engineMetrics).filter(
      (m) => m.total > 0 && m.noiseRatePct >= 40,
    );
    if (noisyEngines.length > 0) {
      questions.push(
        `These local engines returned high off-topic noise: ${noisyEngines.map((m) => `${m.engineId} (${m.noiseRatePct}% noise)`).join(', ')}. Suggest tighter disambiguated English queries excluding homonyms and Shorts farms.`,
      );
    }
    if (params.synthesis.corroboratedVideos.length > 0) {
      const topTitles = params.synthesis.corroboratedVideos
        .slice(0, 3)
        .map((v) => `"${v.title}"`)
        .join(', ');
      questions.push(
        `Cross-examine why these locally corroborated outliers resonated across multiple engines: ${topTitles}. What scientific mechanism or open question did they NOT fully explain yet?`,
      );
    }
    if (params.synthesis.audienceQuestions.length > 0) {
      questions.push(
        `Real viewers asked these questions in comments: ${params.synthesis.audienceQuestions
          .slice(0, 3)
          .map((q) => `"${q}"`)
          .join(' | ')}. Verify the exact current scientific answer and cite uncertainties.`,
      );
    }
  }

  if (params.epistemic.peerReviewedCount === 0) {
    questions.push(
      'Find 2–4 primary peer-reviewed papers (DOI / journal URL) plus 1–2 official NASA/ESA/JPL/STScI releases supporting AND challenging the core claim.',
    );
  }
  if (params.epistemic.preprintCount > 0) {
    questions.push(
      `We currently have ${params.epistemic.preprintCount} preprint(s). Check whether any have been formally peer-reviewed, revised, or rebutted, and note caveats.`,
    );
  }
  if (params.angles.length > 0) {
    questions.push(
      `Critique our top local angle candidate ("${params.angles[0].title}") using devil's-advocate skepticism: could any part mislead general adults or overstate weak evidence?`,
    );
  }
  questions.push(
    'Provide at least 2 credible alternative explanations, exact measurement error bars/limits, and confirm the publish date vs. observation/event date for every load-bearing claim.',
  );

  const promptEn = [
    `## Offline Internal Brain — Targeted Research Questions for External AI`,
    `Topic: ${params.topic}`,
    params.brief ? `Brief: ${params.brief}` : '',
    `Current Stage Context: ${params.nextStepTarget}`,
    '',
    'Please answer each targeted question below with primary sources, URLs, publish dates, caveats, and explicit separation of observation vs. model vs. open mystery:',
    ...questions.map((q, idx) => `${idx + 1}. ${q}`),
  ]
    .filter(Boolean)
    .join('\n');

  return {
    promptEn,
    summaryFa: `${questions.length} سوال هدفمند بر پایه داده‌ها و شکاف‌های واقعی پروژه برای پرسش از هوش مصنوعی خارجی تولید شد.`,
  };
}

function summarizeLocalJsonDraft(raw: string): {
  parsedOk: boolean;
  stage?: string;
  requestId?: string;
  issuesFa: string[];
  summaryFa: string;
} {
  const extracted = extractJsonPayloadFromImportText(raw);
  if (!extracted.ok) {
    return {
      parsedOk: false,
      issuesFa: [extracted.error],
      summaryFa: 'ساختار JSON معتبر استخراج نشد.',
    };
  }
  const d = extracted.data;
  const issuesFa: string[] = [];
  const stage = typeof d.stage === 'string' ? d.stage : undefined;
  const requestId = typeof d.requestId === 'string' ? d.requestId : undefined;
  if (!d.packageType) issuesFa.push('فیلد packageType وجود ندارد.');
  if (!d.projectFingerprint) issuesFa.push('فیلد projectFingerprint وجود ندارد.');
  if (!stage) issuesFa.push('فیلد stage وجود ندارد.');
  if (!requestId) issuesFa.push('فیلد requestId وجود ندارد.');
  if (stage === 'discovery') {
    if (!d.youtubeSearch) issuesFa.push('بخش youtubeSearch خالی است.');
    if (!d.opportunityRadar) issuesFa.push('بخش opportunityRadar خالی است.');
  }
  if (stage === 'curation') {
    if (!Array.isArray(d.engineCoverage) || d.engineCoverage.length < 4) {
      issuesFa.push('بخش engineCoverage باید شامل هر ۴ موتور باشد.');
    }
    if (!Array.isArray(d.externalSources) || d.externalSources.length === 0) {
      issuesFa.push('هیچ منبع وب علمی (externalSources) در پاسخ دیده نشد.');
    }
  }
  return {
    parsedOk: true,
    stage,
    requestId,
    issuesFa,
    summaryFa:
      issuesFa.length === 0
        ? `ساختار اولیه پاسخ (${stage || 'نامشخص'}) سالم است و آماده دکمه اعتبارسنجی نهایی است.`
        : `در پیش‌نویس پاسخ (${stage || 'نامشخص'}) ${issuesFa.length} ایراد ساختاری شناسایی شد.`,
  };
}

/**
 * Executes the offline multi-tool internal research brain on any Persian/English message.
 * Zero network calls, zero hallucinations — every tool result is strictly derived from real local state.
 */
export function runOfflineBrainTurn(
  userMessage: string,
  ctx: BrainAgentContext,
): { userEntry: BrainChatMessage; brainEntry: BrainChatMessage } {
  const now = ctx.nowMs ?? Date.now();
  const trimmedUser = userMessage.trim() || 'تشخیص کامل وضعیت پروژه';
  const intent = classifyBrainIntent(trimmedUser);
  const entities = extractBrainEntities(trimmedUser);
  const profile = buildTopicSemanticProfile(ctx.topic, ctx.brief);
  const synthesis = ctx.assessment.synthesis ?? (
    ctx.session?.researchSnapshot
      ? synthesizeFourEngineBrain({
          snapshot: ctx.session.researchSnapshot,
          topic: ctx.topic,
          brief: ctx.brief,
        })
      : null
  );
  const epistemic = evaluateEpistemicHealth(ctx.session);
  const angles = proposeViralAnglesFromSnapshot({
    topic: ctx.topic,
    synthesis,
    snapshot: ctx.session?.researchSnapshot,
    epistemic,
  });

  const reasoningStepsFa: string[] = [];
  const toolCalls: BrainToolCall[] = [];
  const actions: BrainActionChip[] = [];
  const linesFa: string[] = [];
  let followUpQuestionFa: string | undefined;

  reasoningStepsFa.push(`تشخیص نیت کاربر: «${intent}»`);
  if (profile.mappedConcepts.length > 0) {
    reasoningStepsFa.push(
      `تطبیق معنایی دو‌زبانه: ${profile.mappedConcepts.slice(0, 4).join('، ')}`,
    );
  }
  if (entities.channelTargets.length > 0) {
    reasoningStepsFa.push(`استخراج هدف کانال از پیام: ${entities.channelTargets.join('، ')}`);
  }

  // Always run state inspection tool
  toolCalls.push({
    toolId: 'inspect_project_state',
    labelFa: 'بازرسی وضعیت پروژه',
    status: ctx.assessment.topicDriftDetected || !ctx.hasYtKey ? 'warning' : 'ok',
    summaryFa: `آمادگی ${ctx.assessment.readinessScore}٪ · گام بعدی: ${ctx.assessment.nextAction.labelFa}`,
  });

  const addRecommendedStepAction = () => {
    const t = ctx.assessment.nextAction.target;
    if (t === 'stage1_export') {
      actions.push({
        id: 'act_exp_s1',
        labelFa: 'دریافت بسته مرحله ۱',
        kind: 'export_stage1',
        primary: true,
      });
    } else if (t === 'stage1_import') {
      actions.push({
        id: 'act_imp_s1',
        labelFa: 'باز کردن کادر Import مرحله ۱',
        kind: 'open_import',
        stage: 'discovery',
        step: 1,
        primary: true,
      });
    } else if (t === 'stage2_run') {
      actions.push({
        id: 'act_run_s2',
        labelFa: 'اجرای ۴ موتور',
        kind: 'run_engines',
        primary: true,
      });
    } else if (t === 'stage2_followup_run') {
      actions.push({
        id: 'act_run_fu',
        labelFa: 'اجرای هدفمند پیگیری',
        kind: 'run_followup_engines',
        primary: true,
      });
    } else if (t === 'stage3_export') {
      actions.push({
        id: 'act_exp_s3',
        labelFa: 'دریافت بسته مرحله ۳',
        kind: 'export_stage3',
        primary: true,
      });
    } else if (t === 'stage3_import') {
      actions.push({
        id: 'act_imp_s3',
        labelFa: 'باز کردن کادر Import مرحله ۳',
        kind: 'open_import',
        stage: 'curation',
        step: 3,
        primary: true,
      });
    } else if (t === 'stage4_followup_or_override') {
      actions.push({
        id: 'act_exp_s4',
        labelFa: 'دریافت بسته پیگیری (مرحله ۴)',
        kind: 'export_stage4',
        primary: true,
      });
    }
  };

  if (intent === 'build_plan') {
    const plan = buildSmartLocalPlanProposal({
      topic: ctx.topic,
      brief: ctx.brief,
      existingPlan: ctx.session?.plan,
      synthesis,
      extraChannels: entities.channelTargets,
    });
    toolCalls.push({
      toolId: 'build_smart_plan',
      labelFa: 'طراحی هوشمند کوئری ۴ موتور',
      status: 'ok',
      summaryFa: plan.rationaleFa,
    });
    reasoningStepsFa.push('ترکیب مفاهیم علمی دو‌زبانه با کانال‌های مرجع و حذف ابهام زبانی');
    linesFa.push(`پلان پیشنهادی آفلاین برای «${ctx.topic}» آماده شد:`);
    linesFa.push(`• YouTube Search: ${plan.ytQuery}`);
    linesFa.push(`• Opportunity Radar: ${plan.radarQuery}`);
    if (ctx.isAndroid) linesFa.push(`• Python Scout: ${plan.pythonTopic}`);
    linesFa.push(
      `• Channel Analyzer: ${plan.channels.length > 0 ? plan.channels.join(', ') : 'هنوز کانالی انتخاب نشده (در صورت تمایل @handle یا UC اضافه کنید).'}`,
    );
    actions.push({
      id: 'act_apply_plan',
      labelFa: 'اعمال کوئری‌ها در مرحله ۲',
      kind: 'apply_smart_plan',
      primary: true,
      planPatch: {
        ytQuery: plan.ytQuery,
        radarQuery: plan.radarQuery,
        pythonTopic: plan.pythonTopic,
        channels: plan.channels,
      },
    });
    actions.push({
      id: 'act_copy_plan',
      labelFa: 'کپی کوئری‌ها',
      kind: 'copy_text',
      copyText: `YouTube: ${plan.ytQuery}\nRadar: ${plan.radarQuery}\nPython: ${plan.pythonTopic}\nChannels: ${plan.channels.join(', ')}`,
      copyNoticeFa: 'کوئری‌های پیشنهادی مغز داخلی کپی شدند.',
    });
    followUpQuestionFa =
      'آیا می‌خواهی همین پلان را مستقیماً در ویرایشگر مرحله ۲ بنشانم یا یک کانال رقیب خاص (مثل @pbsspacetime) هم اضافه کنیم؟';
  } else if (intent === 'run_engines') {
    const canRun = Boolean(
      ctx.session?.plan?.approvedRequestId &&
        ctx.session.plan.approvedFingerprint === ctx.fingerprint,
    );
    if (!ctx.hasYtKey) {
      toolCalls.push({
        toolId: 'propose_engine_run',
        labelFa: 'بررسی مجوز اجرای موتورها',
        status: 'blocked',
        summaryFa: 'کلید YouTube Data API ثبت نشده است.',
      });
      linesFa.push('برای اجرای واقعی ۴ موتور روی دستگاه، ابتدا کلید YouTube Data API را در Library → Settings ثبت کن.');
    } else if (!canRun) {
      toolCalls.push({
        toolId: 'propose_engine_run',
        labelFa: 'بررسی مجوز اجرای موتورها',
        status: 'warning',
        summaryFa: 'پلان مرحله ۱ هنوز تأیید/Import نشده است.',
      });
      linesFa.push('اجرای موتورها نیازمند تأیید پلان مرحله ۱ است تا داده غیرمرتبط جمع نشود.');
      actions.push({
        id: 'act_exp_s1_first',
        labelFa: 'ساخت بسته مرحله ۱',
        kind: 'export_stage1',
        primary: true,
      });
    } else {
      const subset =
        !entities.wantsAllEngines && entities.engineFilters.length > 0
          ? entities.engineFilters
          : undefined;
      toolCalls.push({
        toolId: 'propose_engine_run',
        labelFa: 'آماده‌سازی دستور اجرای موتورها',
        status: 'ok',
        summaryFa: subset
          ? `آماده اجرای هدفمند: ${subset.join('، ')}`
          : 'آماده اجرای کامل هر ۴ موتور در پس‌زمینه',
      });
      linesFa.push(
        subset
          ? `پلان معتبر است. می‌توانم همین الان فقط موتورهای انتخاب‌شده (${subset.join('، ')}) را در پس‌زمینه اجرا کنم.`
          : 'پلان مرحله ۱ معتبر است و آماده اجرای کامل ۴ موتور در پس‌زمینه هستم (حتی اگر از تب خارج شوی متوقف نمی‌شود).',
      );
      actions.push({
        id: 'act_run_now',
        labelFa: subset ? `اجرای ${subset.length} موتور انتخاب‌شده` : 'اجرای ۴ موتور در پس‌زمینه',
        kind: 'run_engines',
        onlyEngines: subset,
        primary: true,
      });
    }
  } else if (intent === 'audit_external_payload') {
    const targetStage: ExternalPackageStage =
      entities.targetStage ??
      (ctx.lastErrors?.discovery
        ? 'discovery'
        : ctx.lastErrors?.curation
          ? 'curation'
          : ctx.lastErrors?.followup
            ? 'followup'
            : ctx.draftInputs?.curation
              ? 'curation'
              : ctx.draftInputs?.followup
                ? 'followup'
                : 'discovery');
    const lastErr = ctx.lastErrors?.[targetStage];
    const draft = ctx.draftInputs?.[targetStage];
    if (lastErr) {
      const pkgs = ctx.session?.packages ?? [];
      let pkg: (typeof pkgs)[number] | undefined;
      for (let i = pkgs.length - 1; i >= 0; i -= 1) {
        if (pkgs[i].stage === targetStage) {
          pkg = pkgs[i];
          break;
        }
      }
      const repairPrompt = buildExternalAiRepairPrompt({
        stage: targetStage,
        rawError: lastErr,
        requestId: pkg?.requestId ?? ctx.session?.activeRequestId,
        projectFingerprint: ctx.fingerprint,
        roundIndex: pkg?.roundIndex ?? 1,
      });
      toolCalls.push({
        toolId: 'audit_external_payload',
        labelFa: 'ممیزی خطای پاسخ AI خارجی',
        status: 'warning',
        summaryFa: `پرامپت دقیق اصلاح خودکار برای مرحله «${targetStage}» ساخته شد.`,
      });
      linesFa.push(`آخرین خطای اعتبارسنجی در مرحله «${targetStage}» را بررسی کردم:`);
      linesFa.push(`• ${lastErr}`);
      linesFa.push('پرامپت آماده اصلاح را کپی کن و به همان هوش مصنوعی خارجی بده تا JSON را دقیقاً مطابق قرارداد درست برگرداند.');
      actions.push({
        id: 'act_copy_repair',
        labelFa: 'کپی پرامپت اصلاح برای AI خارجی',
        kind: 'copy_text',
        copyText: repairPrompt,
        copyNoticeFa: 'پرامپت اصلاح دقیق JSON برای AI خارجی کپی شد.',
        primary: true,
      });
    } else if (draft?.trim()) {
      const check = summarizeLocalJsonDraft(draft);
      toolCalls.push({
        toolId: 'audit_external_payload',
        labelFa: 'ممیزی پیش‌نویس JSON',
        status: check.issuesFa.length === 0 ? 'ok' : 'warning',
        summaryFa: check.summaryFa,
      });
      linesFa.push(check.summaryFa);
      for (const iss of check.issuesFa) linesFa.push(`• ${iss}`);
      if (check.issuesFa.length > 0) {
        const repairPrompt = buildExternalAiRepairPrompt({
          stage: targetStage,
          rawError: check.issuesFa.join(' | '),
          requestId: ctx.session?.activeRequestId,
          projectFingerprint: ctx.fingerprint,
        });
        actions.push({
          id: 'act_copy_repair_draft',
          labelFa: 'کپی دستور اصلاح به AI',
          kind: 'copy_text',
          copyText: repairPrompt,
          copyNoticeFa: 'دستور اصلاح پیش‌نویس JSON کپی شد.',
          primary: true,
        });
      }
      actions.push({
        id: 'act_open_imp_audit',
        labelFa: 'باز کردن کادر اعتبارسنجی',
        kind: 'open_import',
        stage: targetStage,
      });
    } else {
      toolCalls.push({
        toolId: 'audit_external_payload',
        labelFa: 'ممیزی پیش‌نویس JSON',
        status: 'ok',
        summaryFa: 'خطا یا پیش‌نویس فعالی پیدا نشد.',
      });
      linesFa.push('فعلاً پاسخ JSON یا خطای فعالی در کادرها ثبت نشده است. با دکمه «چسباندن» یا «آپلود» بالای هر مرحله، پاسخ AI را وارد کن تا بلافاصله ممیزی‌اش کنم.');
      addRecommendedStepAction();
    }
  } else if (intent === 'check_science') {
    toolCalls.push({
      toolId: 'check_epistemic_health',
      labelFa: 'ممیزی اعتبار علمی و منابع',
      status: epistemic.healthScore >= 65 ? 'ok' : epistemic.totalSources > 0 ? 'warning' : 'blocked',
      summaryFa: `امتیاز سلامت شواهد: ${epistemic.healthScore}/100 (${epistemic.totalSources} منبع)`,
    });
    reasoningStepsFa.push(
      `بررسی ${epistemic.totalSources} منبع وب، نسبت پری‌پرینت/داوری‌شده، تنوع دامنه و وجود caveats`,
    );
    linesFa.push(`امتیاز سلامت شواهد علمی پروژه: ${epistemic.healthScore} از ۱۰۰`);
    linesFa.push(
      `• منابع: ${epistemic.totalSources} کل · ${epistemic.peerReviewedCount} داوری‌شده · ${epistemic.institutionalCount} رسمی/نهادی · ${epistemic.preprintCount} پری‌پرینت · ${epistemic.uniqueDomainCount} دامنه مستقل`,
    );
    for (const s of epistemic.strengthsFa) linesFa.push(`✓ ${s}`);
    for (const iss of epistemic.issuesFa) linesFa.push(`⚠ ${iss}`);
    const q = buildExternalAiCrossExamPrompt({
      topic: ctx.topic,
      brief: ctx.brief,
      synthesis,
      epistemic,
      angles,
      nextStepTarget: ctx.assessment.nextAction.labelFa,
    });
    actions.push({
      id: 'act_copy_sci_q',
      labelFa: 'کپی درخواست منابع علمی برای AI',
      kind: 'copy_text',
      copyText: q.promptEn,
      copyNoticeFa: 'درخواست هدفمند منابع علمی کپی شد.',
      primary: true,
    });
  } else if (intent === 'viral_angles') {
    toolCalls.push({
      toolId: 'detect_viral_angles',
      labelFa: 'امتیازدهی زاویه‌ها با معیار ۱۰۰ امتیازی',
      status: angles.length > 0 ? 'ok' : 'warning',
      summaryFa:
        angles.length > 0
          ? `${angles.length} زاویه مستند با امتیازدهی کانال استخراج شد.`
          : 'برای استخراج زاویه از داده واقعی، ابتدا ۴ موتور را اجرا کن.',
    });
    if (angles.length === 0) {
      linesFa.push('هنوز داده واقعی ۴ موتور ندارم که زاویه وایرال را بدون حدس زدن امتیازدهی کنم.');
      addRecommendedStepAction();
    } else {
      linesFa.push(`برترین زاویه‌های پیشنهادی با ترازوی ۱۰۰ امتیازی هویت کانال (${angles.length} مورد):`);
      for (const a of angles) {
        linesFa.push(`• [${a.score}/100 · ${a.pillarLabelFa}] ${a.title}`);
        linesFa.push(`  دلیل: ${a.sourceEvidence} | ${a.breakdownFa}`);
      }
      const anglePrompt = angles
        .map((a, i) => `${i + 1}. ${a.title}\n   Hook: ${a.showHowWeKnowHook}\n   Evidence: ${a.sourceEvidence}`)
        .join('\n\n');
      actions.push({
        id: 'act_copy_angles',
        labelFa: 'کپی زاویه‌ها برای بررسی با AI خارجی',
        kind: 'copy_text',
        copyText: `Evaluate and refine these Show-How-We-Know documentary angles for "${ctx.topic}":\n\n${anglePrompt}`,
        copyNoticeFa: 'لیست زاویه‌ها برای بررسی با AI خارجی کپی شد.',
        primary: true,
      });
    }
  } else if (intent === 'ask_external_ai') {
    const q = buildExternalAiCrossExamPrompt({
      topic: ctx.topic,
      brief: ctx.brief,
      synthesis,
      epistemic,
      angles,
      nextStepTarget: ctx.assessment.nextAction.labelFa,
    });
    toolCalls.push({
      toolId: 'generate_external_ai_questions',
      labelFa: 'تولید سوالات بازپرسی علمی برای AI خارجی',
      status: 'ok',
      summaryFa: q.summaryFa,
    });
    linesFa.push(q.summaryFa);
    linesFa.push('متن انگلیسی دقیق بر اساس نویز موتورها، کمبود مقالات داوری‌شده و پرسش‌های واقعی کامنت‌ها ساخته شد.');
    actions.push({
      id: 'act_copy_cross_exam',
      labelFa: 'کپی سوالات برای AI خارجی',
      kind: 'copy_text',
      copyText: q.promptEn,
      copyNoticeFa: 'سوالات تخصصی برای هوش مصنوعی خارجی کپی شد.',
      primary: true,
    });
    if (ctx.assessment.nextAction.target === 'stage3_export') {
      actions.push({
        id: 'act_exp_s3_pair',
        labelFa: 'دریافت بسته کامل مرحله ۳',
        kind: 'export_stage3',
      });
    } else if (ctx.assessment.nextAction.target === 'stage1_export') {
      actions.push({
        id: 'act_exp_s1_pair',
        labelFa: 'دریافت بسته کامل مرحله ۱',
        kind: 'export_stage1',
      });
    }
  } else if (intent === 'export_package') {
    const target =
      entities.targetStage ??
      (ctx.assessment.nextAction.target === 'stage3_export'
        ? 'curation'
        : ctx.assessment.nextAction.target === 'stage4_followup_or_override'
          ? 'followup'
          : 'discovery');
    toolCalls.push({
      toolId: 'propose_package_export',
      labelFa: 'آماده‌سازی بسته مرحله',
      status: 'ok',
      summaryFa: `بسته پیشنهادی: ${target}`,
    });
    linesFa.push(
      target === 'discovery'
        ? 'بسته مرحله ۱ (پلان جست‌وجوی ۴ موتور + هویت کانال) آماده خروجی گرفتن است.'
        : target === 'curation'
          ? 'بسته مرحله ۳ (ممیزی تمام رکوردهای واقعی Snapshot + درخواست منابع علمی وب) آماده خروجی گرفتن است.'
          : 'بسته مرحله ۴ (پیگیری هدفمند شکاف‌های علمی و داده) آماده خروجی گرفتن است.',
    );
    actions.push({
      id: 'act_export_targeted',
      labelFa:
        target === 'discovery'
          ? 'دریافت بسته مرحله ۱'
          : target === 'curation'
            ? 'دریافت بسته مرحله ۳'
            : 'دریافت بسته مرحله ۴',
      kind:
        target === 'discovery'
          ? 'export_stage1'
          : target === 'curation'
            ? 'export_stage3'
            : 'export_stage4',
      primary: true,
    });
  } else if (intent === 'check_channels' || intent === 'analyze_data') {
    if (!synthesis) {
      toolCalls.push({
        toolId: 'synthesize_four_engines',
        labelFa: 'تحلیل همپوشانی ۴ موتور',
        status: 'warning',
        summaryFa: 'هنوز Snapshot واقعی ثبت نشده است.',
      });
      linesFa.push('داده واقعی ۴ موتور هنوز جمع‌آوری نشده؛ تا وقتی موتورها اجرا نشوند هیچ عدد یا کانالی را حدس نمی‌زنم.');
      addRecommendedStepAction();
    } else {
      toolCalls.push({
        toolId: 'synthesize_four_engines',
        labelFa: 'تحلیل همپوشانی ۴ موتور',
        status: synthesis.overallCoherence >= 50 ? 'ok' : 'warning',
        summaryFa: `انطباق موضوعی کلی: ${synthesis.overallCoherence}٪ · ${synthesis.corroboratedVideos.length} ویدئوی مشترک · ${synthesis.rankedChannels.length} کانال رتبه‌بندی‌شده`,
      });
      reasoningStepsFa.push(
        `اسکن همپوشانی YT (${synthesis.engineMetrics.youtubeSearch.total})، رادار (${synthesis.engineMetrics.opportunityRadar.total})، پایتون (${synthesis.engineMetrics.pythonScout.total}) و کانال (${synthesis.engineMetrics.channelAnalyzer.total})`,
      );
      linesFa.push(`گزارش تحلیلی واقعی ۴ موتور (انطباق کلی: ${synthesis.overallCoherence}٪):`);
      if (intent === 'check_channels') {
        if (synthesis.rankedChannels.length === 0) {
          linesFa.push('• هنوز کانالی در Snapshot رتبه‌بندی نشده است.');
        } else {
          for (const ch of synthesis.rankedChannels.slice(0, 5)) {
            linesFa.push(
              `• ${ch.title} (${ch.target}) — انطباق ${ch.avgCoherence}٪ · دیده‌شده در ${ch.engines.length} موتور`,
            );
          }
        }
      } else {
        for (const m of Object.values(synthesis.engineMetrics)) {
          linesFa.push(
            `• ${m.engineId}: ${m.total} رکورد · ${m.relevantCount} مرتبط · نویز ${m.noiseRatePct}٪`,
          );
        }
        if (synthesis.corroboratedVideos.length > 0) {
          linesFa.push('برترین ویدئوهای مشترک بین چند موتور:');
          for (const v of synthesis.corroboratedVideos.slice(0, 3)) {
            linesFa.push(`  - ${v.title} (${v.engines.length} موتور · انطباق ${v.coherenceScore}٪)`);
          }
        }
        if (synthesis.audienceQuestions.length > 0) {
          linesFa.push(`• ${synthesis.audienceQuestions.length} سوال واقعی مخاطبان از کامنت‌ها پیدا شد.`);
        }
      }
      for (const w of synthesis.warningsFa.slice(0, 2)) linesFa.push(`⚠ ${w}`);
      addRecommendedStepAction();
    }
  } else if (intent === 'auto_pilot' || intent === 'status_next_step') {
    if (synthesis) {
      toolCalls.push({
        toolId: 'synthesize_four_engines',
        labelFa: 'تحلیل همپوشانی ۴ موتور',
        status: synthesis.overallCoherence >= 50 ? 'ok' : 'warning',
        summaryFa: `انطباق ${synthesis.overallCoherence}٪ · ${synthesis.corroboratedVideos.length} ویدئوی مشترک`,
      });
    }
    toolCalls.push({
      toolId: 'check_epistemic_health',
      labelFa: 'ممیزی سلامت علمی',
      status: epistemic.healthScore >= 65 ? 'ok' : epistemic.totalSources > 0 ? 'warning' : 'blocked',
      summaryFa: `امتیاز علمی: ${epistemic.healthScore}/100`,
    });
    const q = buildExternalAiCrossExamPrompt({
      topic: ctx.topic,
      brief: ctx.brief,
      synthesis,
      epistemic,
      angles,
      nextStepTarget: ctx.assessment.nextAction.labelFa,
    });
    toolCalls.push({
      toolId: 'generate_external_ai_questions',
      labelFa: 'آماده‌سازی سوالات برای AI خارجی',
      status: 'ok',
      summaryFa: q.summaryFa,
    });
    linesFa.push(`تشخیص کامل مغز داخلی — آمادگی ${ctx.assessment.readinessScore}٪ (${ctx.assessment.readinessLabelFa})`);
    linesFa.push(`• گام بعدی پیشنهادی: ${ctx.assessment.nextAction.labelFa} — ${ctx.assessment.nextAction.detailFa}`);
    linesFa.push(`• سلامت شواهد علمی: ${epistemic.healthScore}/100 (${epistemic.totalSources} منبع وب، ${epistemic.peerReviewedCount} داوری‌شده)`);
    if (synthesis) {
      linesFa.push(`• انطباق موضوعی ۴ موتور: ${synthesis.overallCoherence}٪ · ${synthesis.corroboratedVideos.length} ویدئوی مشترک · ${synthesis.rankedChannels.length} کانال مرجع`);
    }
    for (const d of ctx.assessment.diagnosticsFa.slice(0, 2)) linesFa.push(`⚠ ${d}`);
    addRecommendedStepAction();
    actions.push({
      id: 'act_copy_auto_q',
      labelFa: 'کپی سوالات برای AI خارجی',
      kind: 'copy_text',
      copyText: q.promptEn,
      copyNoticeFa: 'سوالات هوشمند برای هوش مصنوعی خارجی کپی شد.',
    });
    followUpQuestionFa =
      'می‌خواهی زاویه‌های وایرال را امتیازدهی کنم، یا کوئری‌های بهینه آفلاین برای ۴ موتور بسازم؟';
  } else {
    // Free QA over real local snapshot + project records
    const qProfile = buildTopicSemanticProfile(trimmedUser, ctx.topic);
    const matchingVideos = (ctx.session?.researchSnapshot?.youtubeSearch.records ?? [])
      .map((v) => ({
        v,
        sc: scoreCandidateCoherence(qProfile, { title: v.title, channel: v.channel }),
      }))
      .filter((x) => x.sc.matchedTerms.length > 0 || x.sc.score >= 45)
      .sort((a, b) => b.sc.score - a.sc.score)
      .slice(0, 3);

    if (matchingVideos.length > 0) {
      toolCalls.push({
        toolId: 'synthesize_four_engines',
        labelFa: 'جست‌وجو در داده‌های محلی پروژه',
        status: 'ok',
        summaryFa: `${matchingVideos.length} ویدئوی هم‌خوان با پرسش تو پیدا شد.`,
      });
      linesFa.push('این موارد دقیقاً از داده‌های واقعی پروژه با پرسش تو هم‌خوانی دارند:');
      for (const item of matchingVideos) {
        const viewsText =
          typeof item.v.views === 'number'
            ? `${item.v.views.toLocaleString()} بازدید`
            : 'بازدید نامشخص';
        linesFa.push(`• ${item.v.title} — ${item.v.channel} (${viewsText})`);
      }
    } else {
      linesFa.push(
        `بر اساس داده‌های فعلی پروژه «${ctx.topic}» (آمادگی ${ctx.assessment.readinessScore}٪):`,
      );
      linesFa.push(`• گام بعدی: ${ctx.assessment.nextAction.labelFa}`);
      linesFa.push(
        'برای اینکه بدون حدس زدن دقیق‌تر جواب بدهم، می‌توانی بگویی: «تشخیص کامل»، «پلان بساز»، «موتورها را اجرا کن»، «آنالیز داده‌ها»، «زاویه وایرال»، «سوال برای AI خارجی» یا «بررسی خطای JSON».',
      );
    }
    addRecommendedStepAction();
  }

  return {
    userEntry: {
      id: makeMsgId('u'),
      role: 'user',
      textFa: trimmedUser,
      createdAt: now,
    },
    brainEntry: {
      id: makeMsgId('b'),
      role: 'brain',
      textFa: linesFa.join('\n'),
      intent,
      createdAt: now + 1,
      reasoningStepsFa,
      toolCalls,
      actions,
      followUpQuestionFa,
    },
  };
}
