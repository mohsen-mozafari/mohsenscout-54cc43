import { detectTopicDisambiguation } from './brain-semantic-engine';
import { extractJsonPayloadFromImportText } from './external-research-import';
import type { BrainSynthesisReport } from './research-brain';
import { RESEARCH_PACKAGE_SCHEMA_VERSION } from './research-engine-catalog';
import {
  classifyScientificWebSource,
  isPeerReviewedJournalHost,
  isVerifiedInstitutionalHost,
} from './research-quality-helpers';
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

function extractNormalizedHostname(domain?: string, url?: string): string {
  const rawDomain = (domain ?? '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  if (rawDomain && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(rawDomain)) return rawDomain;
  if (!url) return '';
  try {
    return new URL(url).hostname
      .trim()
      .toLowerCase()
      .replace(/^www\./, '');
  } catch {
    return '';
  }
}

function hasPlausibleCaveat(text?: string): boolean {
  const t = (text ?? '').trim();
  if (t.length < 18) return false;
  if (/^(?:tbd|todo|none|n\/a|pending|unknown|soon|to be determined)\b/i.test(t)) return false;
  return t.split(/\s+/).filter(Boolean).length >= 3;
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
  let unverifiedPeerClaims = 0;

  for (const s of sources) {
    const cls = classifyScientificWebSource(s);
    const host = cls.host || extractNormalizedHostname(s.domain, s.url);
    if (host) uniqueDomains.add(host);
    const isInst = cls.isInstitutional || isVerifiedInstitutionalHost(host);
    if (isInst) institutionalCount += 1;
    if (cls.isPreprint) {
      preprintCount += 1;
    } else if (cls.peerReviewed) {
      const hasIndependentAnchor =
        cls.hasJournalDoi || (!cls.isInstitutionalPressRelease && isPeerReviewedJournalHost(host));
      if (hasIndependentAnchor) {
        peerReviewedCount += 1;
      } else {
        unverifiedPeerClaims += 1;
      }
    }
    if (hasPlausibleCaveat(s.caveats)) withCaveatsCount += 1;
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
      strengthsFa.push(
        `${peerReviewedCount} منبع داوری‌شده (دارای DOI یا دامنه علمی معتبر) ثبت شده است.`,
      );
    } else {
      issuesFa.push(
        'هیچ منبع داوری‌شده با DOI/دامنه علمی معتبر ثبت نشده؛ برای ادعاهای اصلی لازم است.',
      );
    }
    if (unverifiedPeerClaims > 0) {
      score -= Math.min(12, unverifiedPeerClaims * 4);
      issuesFa.push(
        `${unverifiedPeerClaims} منبع بدون DOI یا دامنه ژورنال/نهاد رسمی، ادعای peerReviewed دارد و نیازمند راستی‌آزمایی مستقل است.`,
      );
    }
    if (institutionalCount > 0) {
      score += 18;
      strengthsFa.push(
        `${institutionalCount} منبع رسمی/علمی (NASA/ESA/STScI/مؤسسات جهانی/دانشگاهی) دارید.`,
      );
    } else {
      issuesFa.push('منبع رسمی نهادی (NASA/ESA/STScI/ژورنال معتبر) دیده نمی‌شود.');
    }
    if (uniqueDomains.size >= 3) {
      score += 12;
      strengthsFa.push(`تنوع دامنه مناسب است (${uniqueDomains.size} دامنه مستقل).`);
    } else if (sources.length >= 2) {
      issuesFa.push(`تنوع دامنه پایین است (فقط ${uniqueDomains.size} دامنه).`);
    }
    if (preprintCount > 0) {
      const preprintRatio = preprintCount / sources.length;
      const penalty = preprintRatio >= 1 ? 26 : preprintCount >= peerReviewedCount ? 16 : 8;
      score -= penalty;
      issuesFa.push(
        `${preprintCount} منبع پری‌پرینت (${Math.round(preprintRatio * 100)}٪ کل منابع) داریم؛ باید به‌عنوان فرضیه و با هشدار صریح روایت شوند.`,
      );
    }
    if (withCaveatsCount > 0) {
      score += 10;
      strengthsFa.push(
        `برای ${withCaveatsCount} منبع، محدودیت/تردید علمی مشخص (caveats) ثبت شده است.`,
      );
    } else {
      issuesFa.push('برای منابع فعلی هیچ caveat یا محدودیت علمی دقیق ثبت نشده است.');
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
  if (
    /exoplanet|moon|europa|titan|enceladus|mars|venus|ocean|atmosphere|habitab|biosign/.test(lower)
  ) {
    return { id: 'worlds_beyond_earth', labelFa: 'جهان‌های فراتر از زمین' };
  }
  if (
    /mystery|signal|wow|frb|oumuamua|fermi|dyson|tabby|anomaly|unknown|life|alien|seti/.test(lower)
  ) {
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

  const hasZeroScientificBacking =
    params.epistemic.peerReviewedCount === 0 && params.epistemic.institutionalCount === 0;
  const evidenceBase =
    params.epistemic.peerReviewedCount > 0 ? 22 : params.epistemic.institutionalCount > 0 ? 18 : 4;
  const vetoNoteFa = hasZeroScientificBacking
    ? ' · [وتو/تعلیق V2.1: بدون منبع علمی تأییدشده — سقف امتیاز زیر ۷۰ تا زمان ثبت مرجع]'
    : '';

  for (const vid of synth.corroboratedVideos.slice(0, 3)) {
    const pillar = classifyPillarForText(`${params.topic} ${vid.title}`);
    const curiosity = Math.min(
      20,
      Math.round(10 + vid.engines.length * 3 + (vid.coherenceScore >= 70 ? 2 : 0)),
    );
    const story =
      vid.momentumScore && vid.momentumScore >= 60
        ? 18
        : vid.momentumScore && vid.momentumScore >= 35
          ? 15
          : 12;
    const angleScore = Math.min(
      10,
      5 + (vid.engines.length >= 2 ? 3 : 1) + (vid.title.includes('?') ? 2 : 1),
    );
    const visual2D =
      /scale|orbit|layer|black hole|wave|field|ocean|atmosphere|spectrum|signal|star/i.test(
        `${params.topic} ${vid.title}`,
      )
        ? 9
        : 6;
    const evergreen = /202[0-9]|today|breaking|yesterday|this week/i.test(vid.title) ? 6 : 9;
    const solo = 4;
    const rawTotal = evidenceBase + curiosity + story + angleScore + visual2D + evergreen + solo;
    const total = hasZeroScientificBacking ? Math.min(64, rawTotal) : Math.min(100, rawTotal);
    proposals.push({
      title: `How We Actually Know: ${vid.title}`,
      pillarId: pillar.id,
      pillarLabelFa: pillar.labelFa,
      score: total,
      breakdownFa: `شواهد ${evidenceBase}/25 · کنجکاوی ${curiosity}/20 · داستان ${story}/20 · زاویه ${angleScore}/10 · گرافیک دوبعدی ${visual2D}/10 · ماندگاری ${evergreen}/10 · ظرفیت ${solo}/5${vetoNoteFa}`,
      sourceEvidence: `هم‌پوشانی ${vid.engines.length} موتور (${vid.engines.join(', ')}) · انطباق ${vid.coherenceScore}٪`,
      showHowWeKnowHook: `Instead of repeating headlines around "${vid.title}", trace the exact instrument reading, what survives scrutiny, and where the data still stops.`,
    });
  }

  for (const q of synth.audienceQuestions.slice(0, 2)) {
    const cleanQ = q.replace(/\s+/g, ' ').trim();
    const pillar = classifyPillarForText(`${params.topic} ${cleanQ}`);
    const curiosity = cleanQ.includes('?') ? 17 : 14;
    const story = cleanQ.length >= 35 ? 16 : 13;
    const angleScore = 8;
    const visual2D = /why|how|size|far|deep|orbit|inside|looks like|sound/i.test(cleanQ) ? 8 : 6;
    const evergreen = /202[0-9]|today|now|this week/i.test(cleanQ) ? 6 : 9;
    const solo = 4;
    const rawTotal = evidenceBase + curiosity + story + angleScore + visual2D + evergreen + solo;
    const total = hasZeroScientificBacking ? Math.min(64, rawTotal) : Math.min(100, rawTotal);
    proposals.push({
      title: `Audience Question Angle: ${cleanQ.slice(0, 72)}`,
      pillarId: pillar.id,
      pillarLabelFa: pillar.labelFa,
      score: total,
      breakdownFa: `شواهد ${evidenceBase}/25 · کنجکاوی ${curiosity}/20 · داستان ${story}/20 · زاویه ${angleScore}/10 · گرافیک دوبعدی ${visual2D}/10 · ماندگاری ${evergreen}/10 · ظرفیت ${solo}/5${vetoNoteFa}`,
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
  const disambiguation = detectTopicDisambiguation(params.topic, params.brief);

  if (disambiguation.isAmbiguous) {
    questions.push(
      `CRITICAL HOMONYM LOCK: "${params.topic}" is ambiguous. Constrain every query and evidence check strictly to ${disambiguation.canonicalDomainPhrase} and exclude off-topic domains (${disambiguation.exclusionTermsEn.join(', ')}).`,
    );
  }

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
    if (params.synthesis.audienceSignals?.misconceptions?.length > 0) {
      questions.push(
        `Viewers expressed these common misconceptions in comments: ${params.synthesis.audienceSignals.misconceptions
          .slice(0, 3)
          .map((m) => `"${m}"`)
          .join(
            ' | ',
          )}. Identify the strongest physics counter-evidence and empirical demonstrations to debunk them clearly.`,
      );
    }
    if (params.synthesis.audienceSignals?.skepticChallenges?.length > 0) {
      questions.push(
        `Skeptical viewers raised these methodological/systematic questions: ${params.synthesis.audienceSignals.skepticChallenges
          .slice(0, 3)
          .map((s) => `"${s}"`)
          .join(' | ')}. Address calibration, error bars, and abiotic alternatives directly.`,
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
  const stage = typeof d.stage === 'string' ? d.stage.trim() : undefined;
  const requestId = typeof d.requestId === 'string' ? d.requestId.trim() : undefined;
  const projectFingerprint =
    typeof d.projectFingerprint === 'string' ? d.projectFingerprint.trim() : undefined;
  if (!d.packageType) issuesFa.push('فیلد packageType وجود ندارد.');
  else if (d.packageType !== 'mohsen-scout-external-ai-response') {
    issuesFa.push('مقدار packageType باید دقیقاً mohsen-scout-external-ai-response باشد.');
  }
  if (!d.schemaVersion) issuesFa.push('فیلد schemaVersion وجود ندارد.');
  else if (d.schemaVersion !== RESEARCH_PACKAGE_SCHEMA_VERSION) {
    issuesFa.push(`نسخه schemaVersion نامعتبر است (انتظار: ${RESEARCH_PACKAGE_SCHEMA_VERSION}).`);
  }
  if (typeof d.roundIndex !== 'number' || !Number.isInteger(d.roundIndex) || d.roundIndex < 1) {
    issuesFa.push('فیلد roundIndex باید یک عدد صحیح مثبت باشد.');
  }
  if (!projectFingerprint) issuesFa.push('فیلد projectFingerprint وجود ندارد.');
  else if (projectFingerprint.length < 3) {
    issuesFa.push('مقدار projectFingerprint بسیار کوتاه یا نامعتبر است (حداقل ۳ کاراکتر).');
  }
  if (!stage) issuesFa.push('فیلد stage وجود ندارد.');
  if (!requestId) issuesFa.push('فیلد requestId وجود ندارد.');
  else if (requestId.length < 3) {
    issuesFa.push('مقدار requestId بسیار کوتاه یا نامعتبر است (حداقل ۳ کاراکتر).');
  }
  if (stage === 'discovery') {
    if (!d.youtubeSearch) issuesFa.push('بخش youtubeSearch خالی است.');
    if (!d.opportunityRadar) issuesFa.push('بخش opportunityRadar خالی است.');
    if (!d.pythonScout) issuesFa.push('بخش pythonScout وجود ندارد.');
    const chAnalyzerObj =
      d.channelAnalyzer && typeof d.channelAnalyzer === 'object'
        ? (d.channelAnalyzer as Record<string, unknown>)
        : null;
    const hasChannelAnalyzerTargets =
      Array.isArray(chAnalyzerObj?.targets) && chAnalyzerObj.targets.length > 0;
    const hasChannelCandidates =
      Array.isArray(d.channelCandidates) && d.channelCandidates.length > 0;
    if (!hasChannelCandidates && !hasChannelAnalyzerTargets) {
      issuesFa.push('فهرست channelCandidates (یا channelAnalyzer.targets) خالی است یا وجود ندارد.');
    }
  }
  if (stage === 'curation') {
    if (!Array.isArray(d.engineCoverage) || d.engineCoverage.length < 4) {
      issuesFa.push('بخش engineCoverage باید شامل هر ۴ موتور باشد.');
    }
    if (!Array.isArray(d.externalSources) || d.externalSources.length === 0) {
      issuesFa.push('هیچ منبع وب علمی (externalSources) در پاسخ دیده نشد.');
    }
  }
  if (stage === 'script_audit') {
    const requiredScores = [
      'overallScore',
      'humanScore',
      'rhythmScore',
      'epistemicScore',
      'ttsScore',
    ] as const;
    for (const key of requiredScores) {
      const val = d[key];
      if (typeof val !== 'number' || !Number.isFinite(val) || val < 0 || val > 100) {
        issuesFa.push(`فیلد ${key} باید عددی معتبر بین ۰ تا ۱۰۰ باشد.`);
      }
    }
    if (!Array.isArray(d.issues)) {
      issuesFa.push('فیلد issues باید به‌صورت آرایه باشد.');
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
