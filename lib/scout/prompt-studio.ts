import type { PromptWorkflow } from './project-prompt';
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
