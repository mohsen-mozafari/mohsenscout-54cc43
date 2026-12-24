import type { Story } from './feed';
import type { GeminiNewsCandidate } from './gemini-types';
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

const NEWS_STOPWORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'how',
  'why',
  'what',
  'when',
  'where',
  'which',
  'about',
  'into',
  'from',
  'that',
  'this',
  'their',
  'they',
  'will',
  'have',
  'your',
  'are',
  'was',
  'were',
]);

function extractTopicTokens(text: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const raw = text.toLowerCase().match(/[a-z0-9\u0600-\u06ff]+/g) ?? [];
  for (const tok of raw) {
    if (tok.length < 2 || NEWS_STOPWORDS.has(tok) || seen.has(tok)) continue;
    seen.add(tok);
    out.push(tok);
    if (out.length >= 16) break;
  }
  return out;
}

function storyTimestamp(story: Story): number {
  return typeof story.date === 'number' && Number.isFinite(story.date) ? story.date : 0;
}

function scoreStoryCandidate(story: Story, tokens: readonly string[]): number {
  const titleLower = story.title.toLowerCase();
  const bodyLower = `${story.summary} ${story.source}`.toLowerCase();
  let score = story.official ? 8 : 0;
  for (const tok of tokens) {
    if (titleLower.includes(tok)) score += 30;
    else if (bodyLower.includes(tok)) score += 12;
  }
  const ts = storyTimestamp(story);
  if (ts > 0) {
    const ageDays = Math.max(0, (Date.now() - ts) / 86_400_000);
    if (ageDays <= 3) score += 6;
    else if (ageDays <= 14) score += 3;
    else if (ageDays <= 45) score += 1;
  }
  return score;
}

function mapStoryToNewsCandidate(story: Story, desk: 'space' | 'youtube'): GeminiNewsCandidate {
  const summaryClean = (story.summary || '').replace(/\s+/g, ' ').trim();
  const publishedAt =
    typeof story.date === 'number' && Number.isFinite(story.date)
      ? new Date(story.date).toISOString().slice(0, 10)
      : undefined;
  return {
    id: story.id,
    desk,
    title: story.title,
    source: story.source,
    official: story.official,
    publishedAt,
    url: story.url,
    summary: summaryClean.length > 260 ? `${summaryClean.slice(0, 257)}…` : summaryClean || undefined,
  };
}

export interface SelectNewsCandidatesInput {
  topic: string;
  brief?: string;
  spaceItems: readonly Story[];
  youtubeItems: readonly Story[];
  maxSpace?: number;
  maxYouTube?: number;
}

/**
 * Selects the strongest in-app Space News and YouTube Creator News items to pass
 * into Gemini's strict noise-audit stage (Stage 3). Off-topic feeds are NEVER injected
 * directly into prompts; Gemini filters these candidates and drops unrelated homonyms/noise.
 */
export function selectNewsCandidatesForGemini(input: SelectNewsCandidatesInput): {
  spaceNewsCandidates: GeminiNewsCandidate[];
  youtubeNewsCandidates: GeminiNewsCandidate[];
} {
  const tokens = extractTopicTokens(`${input.topic} ${input.brief ?? ''}`);
  const maxSpace = Math.max(0, Math.min(25, input.maxSpace ?? 14));
  const maxYouTube = Math.max(0, Math.min(15, input.maxYouTube ?? 8));

  const rankDesk = (items: readonly Story[], limit: number, desk: 'space' | 'youtube') => {
    if (limit === 0 || items.length === 0) return [];
    const seenUrls = new Set<string>();
    const scored = items
      .filter((s) => {
        if (!s?.title?.trim() || !s?.url?.trim()) return false;
        const key = s.url.trim().toLowerCase();
        if (seenUrls.has(key)) return false;
        seenUrls.add(key);
        return true;
      })
      .map((story) => ({
        story,
        score: scoreStoryCandidate(story, tokens),
        ts: storyTimestamp(story),
      }));

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return b.ts - a.ts;
    });

    return scored.slice(0, limit).map((entry) => mapStoryToNewsCandidate(entry.story, desk));
  };

  return {
    spaceNewsCandidates: rankDesk(input.spaceItems, maxSpace, 'space'),
    youtubeNewsCandidates: rankDesk(input.youtubeItems, maxYouTube, 'youtube'),
  };
}
