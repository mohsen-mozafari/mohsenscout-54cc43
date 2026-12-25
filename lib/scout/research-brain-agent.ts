import { extractJsonPayloadFromImportText } from './external-research-import';
import type { BrainSynthesisReport } from './research-brain';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from './research-engine-catalog';
import type {
  ExternalPackageStage,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from './research-types';

/**
 * Pure, non-conversational diagnostic & AI-file helper utilities for the internal brain.
 *
 * STRICT ARCHITECTURE RULES:
 * - NO chat mode, NO conversational turns, NO message history.
 * - NO autonomous/offline query generation or tool execution.
 *   Engines may ONLY execute queries explicitly returned and validated from the external AI.
 */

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
    `## Internal Brain — Targeted Research Questions for External AI`,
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

export function summarizeLocalJsonDraft(raw: string): {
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
