import {
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
  isLikelyCosyVoiceProductionScript,
} from './humanizer-audit';
import type { PromptWorkflow } from './project-prompt';
import type { ExternalScriptAuditResult } from './research-types';
import type { ResearchProject } from './research-utils';

export function resolveStudioProject(
  projects: readonly ResearchProject[],
  requestedProjectId?: string | string[] | null,
): ResearchProject | null {
  if (projects.length === 0) return null;
  const rawId = Array.isArray(requestedProjectId) ? requestedProjectId[0] : requestedProjectId;
  const normalizedId = typeof rawId === 'string' ? rawId.trim() : '';
  if (normalizedId) {
    const exact = projects.find((project) => project.id === normalizedId);
    if (exact) return exact;
  }
  let latest = projects[0] ?? null;
  for (const candidate of projects) {
    if (latest && candidate.updatedAt > latest.updatedAt) {
      latest = candidate;
    }
  }
  return latest;
}

export interface StudioSourceMetricsInput {
  storyCount: number;
  videoCount: number;
  cachedArticleCount: number;
  transcriptVideoCount: number;
  liveMatchCount: number;
  matchedSpaceCount: number;
  gapCount: number;
  radarVideoCount: number;
  pythonRowCount: number;
  channelVideoCount: number;
  searchVideoCount: number;
  noteCount: number;
  quoteCount: number;
  timestampCount: number;
  glossaryCount: number;
  verifiedUrlCount: number;
}

export function buildStudioMetaParts(metrics: StudioSourceMetricsInput): string[] {
  const parts: string[] = [`${metrics.storyCount} خبر`, `${metrics.videoCount} ویدئو`];
  if (metrics.cachedArticleCount > 0) {
    parts.push(`${metrics.cachedArticleCount} متن کامل مقاله`);
  }
  if (metrics.transcriptVideoCount > 0) {
    parts.push(`${metrics.transcriptVideoCount} زیرنویس ویدئو`);
  }
  if (metrics.liveMatchCount > 0) {
    parts.push(`${metrics.liveMatchCount} خبر زنده علمی`);
  }
  if (metrics.matchedSpaceCount > 0) {
    parts.push(`${metrics.matchedSpaceCount} خبر هم‌موضوع`);
  }
  if (metrics.gapCount > 0) {
    parts.push(`${metrics.gapCount} شکاف محتوا`);
  }
  if (metrics.radarVideoCount > 0) {
    parts.push(`${metrics.radarVideoCount} ویدئوی رادار`);
  }
  if (metrics.pythonRowCount > 0) {
    parts.push(`${metrics.pythonRowCount} ردیف پایتون`);
  }
  if (metrics.channelVideoCount > 0) {
    parts.push(`${metrics.channelVideoCount} ویدئوی تحلیل کانال`);
  }
  if (metrics.searchVideoCount > 0) {
    parts.push(`${metrics.searchVideoCount} ویدئوی سرچ یوتیوب`);
  }
  if (metrics.noteCount > 0) parts.push(`${metrics.noteCount} یادداشت`);
  if (metrics.quoteCount > 0) parts.push(`${metrics.quoteCount} نقل‌قول`);
  if (metrics.timestampCount > 0) parts.push(`${metrics.timestampCount} تایم‌استمپ`);
  if (metrics.glossaryCount > 0) parts.push(`${metrics.glossaryCount} واژه تخصصی`);
  if (metrics.verifiedUrlCount > 0) {
    parts.push(`${metrics.verifiedUrlCount} لینک تأییدشده`);
  }
  return parts;
}

export function resolveWorkflowCopyLabel(workflow: PromptWorkflow, copied: boolean): string {
  if (copied) return 'کپی شد';
  if (workflow === 'phase1') return 'کپی مرحله ۱ (تیتر)';
  if (workflow === 'phase2') return 'کپی مرحله ۲ (سناریو)';
  return 'کپی پرامپت اصلی';
}

export interface ResolvedTwoFileAuditPair {
  cleanScriptText: string;
  cosyVoiceScriptText: string;
  hasBothFiles: boolean;
}

/**
 * BUG-31: Deterministically maps Box 1 (Clean TTS) + Box 2 (CosyVoice Pair) OR
 * single combined delimited AI output into explicit Clean & CosyVoice files,
 * ignoring UI raw-audit toggle and never silently reversing Box 2 into Clean
 * when Box 2 simply has broken/missing CosyVoice headers.
 */
export function resolveTwoFileAuditPair(
  primaryRaw: string,
  pairRaw?: string,
): ResolvedTwoFileAuditPair {
  const primaryTrim = primaryRaw.trim();
  const pairTrim = (pairRaw ?? '').trim();
  const cleanPrimary = extractCleanScriptFromAiOutput(primaryTrim);
  const cosyPrimary = extractCosyVoiceTimedScriptFromAiOutput(primaryTrim);

  if (pairTrim && primaryTrim) {
    const primaryIsCosy = isLikelyCosyVoiceProductionScript(primaryTrim);
    const pairIsCosy = isLikelyCosyVoiceProductionScript(pairTrim);
    if (primaryIsCosy && !pairIsCosy) {
      const cleanFromPair = extractCleanScriptFromAiOutput(pairTrim);
      return {
        cleanScriptText: cleanFromPair.cleanText || pairTrim,
        cosyVoiceScriptText: cosyPrimary.text || primaryTrim,
        hasBothFiles: true,
      };
    }
    return {
      cleanScriptText: cleanPrimary.cleanText || primaryTrim,
      cosyVoiceScriptText: pairTrim,
      hasBothFiles: true,
    };
  }

  if (
    cosyPrimary.extracted &&
    cleanPrimary.extractionMode === 'delimiter' &&
    cleanPrimary.cleanText.trim()
  ) {
    return {
      cleanScriptText: cleanPrimary.cleanText,
      cosyVoiceScriptText: cosyPrimary.text,
      hasBothFiles: true,
    };
  }

  if (primaryTrim && isLikelyCosyVoiceProductionScript(primaryTrim)) {
    return {
      cleanScriptText: '',
      cosyVoiceScriptText: cosyPrimary.text || primaryTrim,
      hasBothFiles: false,
    };
  }

  return {
    cleanScriptText: primaryTrim ? cleanPrimary.cleanText || primaryTrim : '',
    cosyVoiceScriptText: '',
    hasBothFiles: false,
  };
}

/**
 * BUG-32: Honors per-issue accept/reject decisions made by the creator inside
 * External Script Audit UI when building the final fix prompt for copy/download.
 */
export function buildFilteredExternalFixPrompt(
  audit: ExternalScriptAuditResult | null | undefined,
): string {
  const basePrompt = audit?.fixPromptEn?.trim() ?? '';
  if (!audit || !basePrompt) return '';
  const hasDecisions = audit.issues.some(
    (iss) => iss.decision === 'accepted' || iss.decision === 'rejected',
  );
  if (!hasDecisions) return basePrompt;

  const rejected = audit.issues.filter((iss) => iss.decision === 'rejected');
  const accepted = audit.issues.filter((iss) => iss.decision === 'accepted');
  const active =
    accepted.length > 0 ? accepted : audit.issues.filter((iss) => iss.decision !== 'rejected');

  if (active.length === 0) return '';

  return [
    'CREATOR ISSUE TRIAGE OVERRIDE (Apply ONLY Approved Issues Below):',
    ...active.map((iss, idx) => {
      const label = iss.titleEn || iss.titleFa;
      const loc = iss.lineOrSegment ? ` @ ${iss.lineOrSegment}` : '';
      const fix = iss.suggestedFix ? ` — Fix: ${iss.suggestedFix}` : '';
      return `${idx + 1}. [${iss.severity.toUpperCase()} | ${iss.category}] ${label}${loc}${fix}`;
    }),
    ...(rejected.length > 0
      ? [
          '',
          `DO NOT APPLY these ${rejected.length} creator-rejected issue(s): ${rejected
            .map((r) => `"${r.titleEn || r.titleFa}"`)
            .join(' ; ')}`,
        ]
      : []),
    '',
    '--- BASE EXTERNAL AUDIT INSTRUCTIONS ---',
    basePrompt,
  ].join('\n');
}

