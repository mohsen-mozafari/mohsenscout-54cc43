import {
  extractCleanScriptFromAiOutput,
  extractCosyVoiceTimedScriptFromAiOutput,
  hydrateCosyVoiceInstructions,
  isLikelyCosyVoiceProductionScript,
} from './script-extraction';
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
  pairIssueKind?:
    | 'both_cosy'
    | 'identical_duplicate'
    | 'missing_cosy_headers_in_box2'
    | 'primary_already_combined';
  pairErrorFa?: string;
  wasAutoSwapped?: boolean;
  swappedNoticeFa?: string;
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
    if (
      cosyPrimary.extracted &&
      cleanPrimary.extractionMode === 'delimiter' &&
      cleanPrimary.cleanText.trim()
    ) {
      return {
        cleanScriptText: cleanPrimary.cleanText,
        cosyVoiceScriptText: cosyPrimary.text,
        hasBothFiles: true,
        pairIssueKind: 'primary_already_combined',
        pairErrorFa:
          'کادر اول هم‌اکنون هر دو فایل جداشده (Clean TTS و CosyVoice) را دارد و کادر دوم هم پر است! لطفاً کادر دوم را خالی کنید تا دو نسخه مختلف با هم قاطی نشوند.',
      };
    }
    const primaryIsCosy = isLikelyCosyVoiceProductionScript(primaryTrim);
    const pairIsCosy = isLikelyCosyVoiceProductionScript(pairTrim);
    const normalizedPrimary = primaryTrim.replace(/\s+/g, ' ');
    const normalizedPair = pairTrim.replace(/\s+/g, ' ');
    if (primaryIsCosy && pairIsCosy) {
      return {
        cleanScriptText: cleanPrimary.cleanText || primaryTrim,
        cosyVoiceScriptText: pairTrim,
        hasBothFiles: true,
        pairIssueKind: 'both_cosy',
        pairErrorFa:
          'هر دو کادر دارای ساختار فایل تولیدی CosyVoice هستند! لطفاً در کادر اول فقط فایل تمیز TTS (`clean_tts_script.txt`) را قرار دهید.',
      };
    }
    if (normalizedPrimary === normalizedPair) {
      return {
        cleanScriptText: cleanPrimary.cleanText || primaryTrim,
        cosyVoiceScriptText: pairTrim,
        hasBothFiles: true,
        pairIssueKind: 'identical_duplicate',
        pairErrorFa:
          'متن کادر اول و کادر دوم دقیقاً یکسان است! در کادر اول فایل تمیز TTS و در کادر دوم فایل CosyVoice (با هدرهای `Instruction:` و `Text to synthesize:`) را قرار دهید.',
      };
    }
    if (primaryIsCosy && !pairIsCosy) {
      const cleanFromPair = extractCleanScriptFromAiOutput(pairTrim);
      return {
        cleanScriptText: cleanFromPair.cleanText || pairTrim,
        cosyVoiceScriptText: cosyPrimary.text || primaryTrim,
        hasBothFiles: true,
        wasAutoSwapped: true,
        swappedNoticeFa:
          'کادر اول (CosyVoice) و کادر دوم (Clean TTS) جابه‌جا وارد شده بودند و به‌صورت خودکار جابه‌جا شدند؛ لطفاً پیش از تأیید نهایی صحت دو فایل را بررسی کنید.',
      };
    }
    if (!pairIsCosy) {
      return {
        cleanScriptText: cleanPrimary.cleanText || primaryTrim,
        cosyVoiceScriptText: pairTrim,
        hasBothFiles: true,
        pairIssueKind: 'missing_cosy_headers_in_box2',
        pairErrorFa:
          'کادر دوم (`CosyVoice`) هدرهای معتبر `Instruction:` و `Text to synthesize:` را ندارد. مطمئن شوید فایل کامل `cosyvoice_production_script.txt` را جای‌گذاری کرده‌اید.',
      };
    }
    const cosyPair = extractCosyVoiceTimedScriptFromAiOutput(pairTrim);
    return {
      cleanScriptText: cleanPrimary.cleanText || primaryTrim,
      cosyVoiceScriptText: cosyPair.text || hydrateCosyVoiceInstructions(pairTrim).text,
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
 * External Script Audit UI when building the final fix prompt for copy/download,
 * and embeds the current script files when provided for zero-context external AI turns.
 */
export function buildFilteredExternalFixPrompt(
  audit: ExternalScriptAuditResult | null | undefined,
  scripts?: { cleanScriptText?: string; cosyVoiceScriptText?: string },
  options?: { isStale?: boolean },
): string {
  const basePrompt = audit?.fixPromptEn?.trim() ?? '';
  if (!audit || !basePrompt) return '';
  const isStale = Boolean(options?.isStale);
  const hasDecisions = audit.issues.some(
    (iss) => iss.decision === 'accepted' || iss.decision === 'rejected',
  );

  const rejected = audit.issues.filter((iss) => iss.decision === 'rejected');
  const accepted = audit.issues.filter((iss) => iss.decision === 'accepted');
  const active = hasDecisions
    ? accepted.length > 0
      ? accepted
      : audit.issues.filter((iss) => iss.decision !== 'rejected')
    : [];

  if (hasDecisions && active.length === 0) return '';

  const headerParts = hasDecisions
    ? [
        accepted.length > 0
          ? 'CREATOR ISSUE TRIAGE OVERRIDE (Apply ONLY Creator-Approved Issues Below):'
          : 'CREATOR ISSUE TRIAGE OVERRIDE (Apply Remaining Unrejected Issues Below — Ignore Rejected Ones):',
        ...active.map((iss, idx) => {
          const label = iss.titleEn || iss.titleFa;
          const loc = iss.lineOrSegment ? ` @ ${iss.lineOrSegment}` : '';
          const fix = iss.suggestedFix ? ` — Fix: ${iss.suggestedFix}` : '';
          const tag = iss.decision === 'accepted' ? 'APPROVED' : 'OPEN';
          return `${idx + 1}. [${tag} | ${iss.severity.toUpperCase()} | ${iss.category}] ${label}${loc}${fix}`;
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
      ]
    : [basePrompt];

  if (isStale) {
    headerParts.unshift(
      '!!! STALE AUDIT MISMATCH WARNING !!!',
      'The active script draft has changed since this external audit was generated. Active draft files are NOT attached to prevent mixing mismatched edits. Re-export and re-import Stage D on the current script before applying automated fixes.',
      '',
    );
  } else {
    const cleanText = scripts?.cleanScriptText?.trim() ?? '';
    const cosyText = scripts?.cosyVoiceScriptText?.trim() ?? '';
    if (cleanText || cosyText) {
      headerParts.push('');
      headerParts.push('--- ATTACHED ACTIVE SCRIPT FILES TO REWRITE ---');
      if (cleanText) {
        headerParts.push('=== CLEAN TTS SCRIPT (`clean_tts_script.txt`) ===');
        headerParts.push(cleanText);
      }
      if (cosyText) {
        headerParts.push('=== COSYVOICE PRODUCTION SCRIPT (`cosyvoice_production_script.txt`) ===');
        headerParts.push(cosyText);
      }
    }
  }

  return headerParts.join('\n');
}

/**
 * Splits a potentially large (40KB+) prompt into compact line-preserving chunks
 * (~1.6KB each) so React Native/Web layouts never freeze shaping one giant <Text>.
 * Guaranteed lossless: `chunks.join('\n') === text` when non-empty.
 */
export function splitPromptIntoRenderChunks(text: string, targetChunkChars = 1600): string[] {
  if (!text) return [];
  const safeTarget = Math.max(400, Math.round(targetChunkChars));
  if (text.length <= safeTarget) return [text];

  const lines = text.split('\n');
  const chunks: string[] = [];
  let bucket: string[] = [];
  let bucketLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const addedLen = bucket.length > 0 ? line.length + 1 : line.length;
    const isBlankBoundary = line.trim().length === 0;
    const softThreshold = Math.round(safeTarget * 0.65);

    if (
      bucket.length > 0 &&
      (bucketLen + addedLen > safeTarget || (isBlankBoundary && bucketLen >= softThreshold))
    ) {
      chunks.push(bucket.join('\n'));
      bucket = [line];
      bucketLen = line.length;
    } else {
      bucket.push(line);
      bucketLen += addedLen;
    }
  }

  if (bucket.length > 0) {
    chunks.push(bucket.join('\n'));
  }

  return chunks;
}
