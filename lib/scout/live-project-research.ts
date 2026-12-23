import { Platform } from 'react-native';
import { fetchFullArticle } from './article-reader';
import {
  createChannelFetchJson,
  extractChannelHandle,
  extractChannelId,
  extractChannelUsername,
  loadChannelAnalysis,
} from './channel-analysis';
import { getKey, useConnection } from './connection';
import { canonicalStoryUrl, isPublicHttpUrl, parseFeedAsync, type Story } from './feed';
import { feedText } from './network';
import { useNews } from './news-store';
import { translateToEnglishOnline } from './online-translate';
import { isPythonScoutInvalidKey, runAndroidPythonScout } from './python-scout';
import {
  currentQuotaDay,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
} from './research-store';
import {
  DAILY_YOUTUBE_QUOTA_LIMIT,
  quotaUsageToday,
  type GlossaryEntry,
  type ItemAnnotation,
  type LastPythonScoutSession,
  type ResearchProject,
} from './research-utils';
import type { Source } from './sources';
import { tokenizeTitle } from './vendor/openoutlier/ai';
import { apiProblem, fetchChannelSubscribers, searchVideos, type Video } from './youtube';
import {
  fetchYouTubeTranscriptAndChapters,
  getCachedVideoTranscript,
  type VideoTranscriptBundle,
} from './youtube-transcripts';
import {
  buildArxivSearchQuery,
  deriveEnglishSeedTerms,
  finalizeSearchQuery,
  isArxivUrl,
  isGoogleNewsWrapperUrl,
  sameTopicRecent,
  type LiveResearchProgress,
  type LiveResearchStage,
  type LiveResearchSummary,
} from './live-research-types';

export {
  buildArxivSearchQuery,
  deriveEnglishSeedTerms,
  finalizeSearchQuery,
  isArxivUrl,
  isGoogleNewsWrapperUrl,
  sameTopicRecent,
};
export type { LiveResearchProgress, LiveResearchStage, LiveResearchSummary };

export interface LiveProjectResearchResult {
  liveStories: Story[];
  cachedArticlesPatch: Record<string, { title?: string; paragraphs: string[]; fetchedAt?: number }>;
  transcripts: Record<string, VideoTranscriptBundle>;
  summary: LiveResearchSummary;
}

const FRESH_DESK_MS = 25 * 60_000;
const FRESH_YT_SCAN_MS = 20 * 60_000;
const MAX_FULL_ARTICLES_TO_FETCH = 4;
const MAX_TRANSCRIPTS_TO_FETCH = 5;
const MAX_COMMENT_VIDEOS = 3;

function makeAbortError(): Error {
  const err = new Error('Live research cancelled.');
  err.name = 'AbortError';
  return err;
}

function isOfficialDomain(url: string): boolean {
  return /\b(?:nasa\.gov|esa\.int|jpl\.nasa\.gov|stsci\.edu|arxiv\.org|nature\.com|science\.org|iop\.org|eso\.org|almaobservatory\.org|eventhorizontelescope\.org|noirlab\.edu|cern\.ch)\b/i.test(
    url,
  );
}

function storyMatchesTopicTokens(story: Story, topicTokens: Set<string>): boolean {
  if (topicTokens.size === 0) return true;
  const hay = new Set(tokenizeTitle(`${story.title} ${story.summary}`));
  let hits = 0;
  for (const tok of topicTokens) {
    if (hay.has(tok)) hits += 1;
  }
  if (topicTokens.size === 1) return hits === 1;
  return hits >= Math.min(2, topicTokens.size);
}

function scalarToText(val: unknown): string {
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  if (typeof val === 'string') return val.trim();
  return '';
}

function reserveSingleQuota(kind: 'search' | 'details' | 'direct'): boolean {
  return tryReserveQuota(kind, 1);
}

function mapPythonRowsToVideos(rows: Record<string, unknown>[]): Video[] {
  const out: Video[] = [];
  for (const row of rows) {
    const id = typeof row['Video ID'] === 'string' ? row['Video ID'].trim() : '';
    const title = typeof row['Title'] === 'string' ? row['Title'].trim() : '';
    if (!id || !title) continue;
    const channel = typeof row['Creator'] === 'string' ? row['Creator'].trim() : 'YouTube';
    const description = typeof row['Description'] === 'string' ? row['Description'] : '';
    const published = typeof row['Published'] === 'string' ? row['Published'].trim() : '';
    const durationNum =
      typeof row['Duration s'] === 'number'
        ? row['Duration s']
        : typeof row['Duration s'] === 'string'
          ? Number(row['Duration s'])
          : NaN;
    let duration: string | undefined;
    if (Number.isFinite(durationNum) && durationNum > 0) {
      const s = Math.round(durationNum);
      const mins = Math.floor(s / 60);
      const rem = s % 60;
      duration = `${mins}:${String(rem).padStart(2, '0')}`;
    }
    const views = scalarToText(row['Views']);
    const likes = scalarToText(row['Likes']);
    const comments = scalarToText(row['Comments']);
    const stats: { label: string; count: string }[] = [];
    if (views) stats.push({ label: 'views', count: views });
    if (likes) stats.push({ label: 'likes', count: likes });
    if (comments) stats.push({ label: 'comments', count: comments });
    const rawChannelUrl = typeof row['Channel URL'] === 'string' ? row['Channel URL'].trim() : '';
    const chIdMatch = rawChannelUrl.match(/\/channel\/(UC[\w-]{20,})/i);
    out.push({
      id,
      title,
      description,
      channel,
      ...(chIdMatch?.[1] ? { channelId: chIdMatch[1] } : {}),
      date: published ? `${published}T00:00:00Z` : undefined,
      duration,
      stats,
    });
  }
  return out;
}

async function fetchLiveScienceFeeds(topicQuery: string, signal?: AbortSignal): Promise<Story[]> {
  if (!topicQuery.trim()) return [];
  const encodedTopic = encodeURIComponent(topicQuery);
  const arxivQuery = buildArxivSearchQuery(topicQuery) || `all:${encodedTopic}`;
  const topicTokens = new Set(tokenizeTitle(topicQuery));
  const scienceQuery = encodeURIComponent(
    `${topicQuery} (site:nasa.gov OR site:esa.int OR site:jpl.nasa.gov OR site:science.org OR site:nature.com OR site:space.com OR site:phys.org)`,
  );
  const feedConfigs: Array<{ source: Source; url: string; filterByTopic: boolean }> = [
    {
      source: {
        name: 'arXiv Live Preprints',
        site: 'https://arxiv.org/',
        feed: `https://export.arxiv.org/api/query?search_query=${arxivQuery}&start=0&max_results=6&sortBy=submittedDate&sortOrder=descending`,
        official: true,
        relevance: false,
      },
      url: `https://export.arxiv.org/api/query?search_query=${arxivQuery}&start=0&max_results=6&sortBy=submittedDate&sortOrder=descending`,
      filterByTopic: false,
    },
    {
      source: {
        name: 'NASA Official Feed',
        site: 'https://www.nasa.gov/',
        feed: 'https://www.nasa.gov/feed/',
        official: true,
        relevance: false,
      },
      url: 'https://www.nasa.gov/feed/',
      filterByTopic: true,
    },
    {
      source: {
        name: 'NASA JPL News',
        site: 'https://www.jpl.nasa.gov/',
        feed: 'https://www.jpl.nasa.gov/feeds/news/',
        official: true,
        relevance: false,
      },
      url: 'https://www.jpl.nasa.gov/feeds/news/',
      filterByTopic: true,
    },
    {
      source: {
        name: 'Chandra X-ray Observatory',
        site: 'https://chandra.harvard.edu/',
        feed: 'https://chandra.harvard.edu/press/chandra_rss.xml',
        official: true,
        relevance: false,
      },
      url: 'https://chandra.harvard.edu/press/chandra_rss.xml',
      filterByTopic: true,
    },
    {
      source: {
        name: 'ESA Space Science',
        site: 'https://www.esa.int/',
        feed: 'https://www.esa.int/rssfeed/Our_Activities/Space_Science',
        official: true,
        relevance: false,
      },
      url: 'https://www.esa.int/rssfeed/Our_Activities/Space_Science',
      filterByTopic: true,
    },
    {
      source: {
        name: 'NASA / Official Science Live Search',
        site: 'https://news.google.com/',
        feed: `https://news.google.com/rss/search?q=${scienceQuery}&hl=en-US&gl=US&ceid=US:en`,
        official: true,
        relevance: false,
      },
      url: `https://news.google.com/rss/search?q=${scienceQuery}&hl=en-US&gl=US&ceid=US:en`,
      filterByTopic: false,
    },
  ];

  const settled = await Promise.allSettled(
    feedConfigs.map(async (cfg) => {
      const xml = await feedText(cfg.url, signal, { timeout: 9_000, retries: 1 });
      const parsed = await parseFeedAsync(xml, cfg.source);
      return parsed
        .filter((story) =>
          !cfg.filterByTopic
            ? topicTokens.size < 2 || storyMatchesTopicTokens(story, topicTokens)
            : storyMatchesTopicTokens(story, topicTokens),
        )
        .map((story) => ({
          ...story,
          official: story.official || isOfficialDomain(story.url),
        }));
    }),
  );

  const seenUrls = new Set<string>();
  const directStories: Story[] = [];
  const wrapperStories: Story[] = [];
  for (const res of settled) {
    if (res.status !== 'fulfilled') continue;
    for (const story of res.value) {
      if (!isPublicHttpUrl(story.url)) continue;
      const canon = canonicalStoryUrl(story.url);
      if (seenUrls.has(canon)) continue;
      seenUrls.add(canon);
      if (isGoogleNewsWrapperUrl(story.url)) {
        wrapperStories.push(story);
      } else {
        directStories.push(story);
      }
    }
  }
  return [...directStories, ...wrapperStories].slice(0, 14);
}

function isResolvableChannelInput(raw: string): boolean {
  const clean = raw.trim();
  if (!clean) return false;
  return Boolean(
    extractChannelId(clean) || extractChannelHandle(clean) || extractChannelUsername(clean),
  );
}

/**
 * Runs the app's own internal Autonomous Live Research Pipeline (zero external LLM API):
 * 1. Builds & translates English research query
 * 2. Refreshes Space/YouTube desks + fetches targeted NASA/Official/arXiv news for topic
 * 3. Downloads full offline article texts for key matched/project stories
 * 4. Runs topic-targeted Python Scout (Android) or Opportunity Radar (Web/fallback)
 * 5. Extracts spoken YouTube transcripts, opening hooks, chapters & top viewer comments
 * 6. Runs Channel Analyzer on top on-topic outlier channel (0 search quota)
 */
export async function runAutonomousProjectResearch(
  params: {
    project: ResearchProject;
    stories: Story[];
    videos: Video[];
    annotations: Record<string, ItemAnnotation>;
    glossary?: GlossaryEntry[];
    customFocus?: string;
  },
  options: {
    signal?: AbortSignal;
    onProgress?: (progress: LiveResearchProgress) => void;
  } = {},
): Promise<LiveProjectResearchResult> {
  const { project, stories, videos, annotations, glossary = [], customFocus = '' } = params;
  const { signal, onProgress } = options;
  const warnings: string[] = [];
  let searchCallsSpent = 0;
  let generalUnitsSpent = 0;

  const emit = (stage: LiveResearchStage, messageFa: string, progressPct: number) => {
    onProgress?.({ stage, messageFa, progressPct });
  };

  if (signal?.aborted) throw makeAbortError();

  // STAGE 1: Topic normalization & free query translation
  emit('query', 'در حال تحلیل موضوع و ساخت کلیدواژهٔ علمی انگلیسی…', 10);
  const seed = deriveEnglishSeedTerms({
    project,
    stories,
    videos,
    annotations,
    glossary,
    customFocus,
  });

  let topicQuery = seed.seedQuery;
  if (seed.needsOnlineTranslation || !topicQuery) {
    try {
      const translated = await translateToEnglishOnline(seed.rawPersianInput, signal);
      const merged = [seed.seedQuery, translated].filter(Boolean).join(' ');
      topicQuery = finalizeSearchQuery(merged);
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw makeAbortError();
      }
      topicQuery = finalizeSearchQuery(seed.seedQuery);
    }
  } else {
    topicQuery = finalizeSearchQuery(topicQuery);
  }

  if (!topicQuery) {
    topicQuery = 'astronomy space discovery';
    warnings.push('عنوان پروژه واژه انگلیسی واضح نداشت؛ جست‌وجو روی کلیدواژه عمومی نجوم انجام شد.');
  }

  // Ensure stores are ready
  if (!useResearch.getState().ready) {
    await useResearch
      .getState()
      .load()
      .catch(() => undefined);
  }
  if (signal?.aborted) throw makeAbortError();

  // STAGE 2: Refresh stale Space/YouTube news desks + live topic science & arXiv RSS search
  emit('news', `جست‌وجوی زنده منابع علمی و اخبار برای «${topicQuery}»…`, 25);
  const newsState = useNews.getState();
  const now = Date.now();
  const deskTasks: Promise<void>[] = [];
  if (!newsState.space.updated || now - newsState.space.updated > FRESH_DESK_MS) {
    deskTasks.push(newsState.refresh('space').catch(() => undefined));
  }
  if (!newsState.youtube.updated || now - newsState.youtube.updated > FRESH_DESK_MS) {
    deskTasks.push(newsState.refresh('youtube').catch(() => undefined));
  }

  const [liveStories] = await Promise.all([
    fetchLiveScienceFeeds(topicQuery, signal).catch((err) => {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw makeAbortError();
      }
      return [] as Story[];
    }),
    ...deskTasks,
  ]);

  if (signal?.aborted) throw makeAbortError();

  // STAGE 3: Download full article texts for top project & direct live science stories
  emit('articles', 'دریافت متن کامل مقالات علمی و منابع رسمی…', 42);
  const cachedArticlesPatch: LiveProjectResearchResult['cachedArticlesPatch'] = {};
  const articleCandidates: Story[] = [];
  const seenArticleIds = new Set<string>();
  let skippedWrapperCount = 0;

  for (const s of [...stories, ...liveStories]) {
    if (!s.id || seenArticleIds.has(s.id) || !isPublicHttpUrl(s.url)) continue;
    seenArticleIds.add(s.id);

    // arXiv Atom feeds already ship the complete paper abstract in `summary`.
    if (isArxivUrl(s.url) && s.summary.trim().length >= 160) {
      const paragraphs = s.summary
        .replace(/\s+/g, ' ')
        .trim()
        .split(/(?<=[.!?])\s+(?=[A-Z])/)
        .reduce<string[]>((acc, sent) => {
          const last = acc[acc.length - 1];
          if (last && last.length + sent.length < 480) {
            acc[acc.length - 1] = `${last} ${sent}`;
          } else {
            acc.push(sent);
          }
          return acc;
        }, []);
      cachedArticlesPatch[s.id] = {
        title: s.title,
        paragraphs: paragraphs.length > 0 ? paragraphs : [s.summary.trim()],
        fetchedAt: Date.now(),
      };
      if (Object.keys(cachedArticlesPatch).length >= MAX_FULL_ARTICLES_TO_FETCH + 2) break;
      continue;
    }

    // Google News RSS article URLs are JS redirect shells, not readable publisher HTML.
    if (isGoogleNewsWrapperUrl(s.url)) {
      skippedWrapperCount += 1;
      continue;
    }

    articleCandidates.push(s);
    if (articleCandidates.length >= MAX_FULL_ARTICLES_TO_FETCH) break;
  }

  let nextArtIdx = 0;
  const articleWorker = async () => {
    while (nextArtIdx < articleCandidates.length) {
      if (signal?.aborted) return;
      const story = articleCandidates[nextArtIdx++];
      if (!story) continue;
      try {
        const full = await fetchFullArticle(story, { signal });
        if (full && full.paragraphs.length > 0) {
          cachedArticlesPatch[story.id] = {
            title: full.title,
            paragraphs: full.paragraphs,
            fetchedAt: full.fetchedAt,
          };
        }
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw makeAbortError();
        }
        // Individual publisher blocks are tolerated smoothly.
      }
    }
  };
  await Promise.all([articleWorker(), articleWorker()]);
  if (
    Object.keys(cachedArticlesPatch).length === 0 &&
    (articleCandidates.length > 0 || skippedWrapperCount > 0)
  ) {
    warnings.push(
      Platform.OS === 'web'
        ? 'دریافت متن کامل مقالات روی وب به‌دلیل محدودیت CORS مرورگر مسدود شد؛ روی اندروید متن کامل دریافت می‌شود.'
        : skippedWrapperCount > 0 && articleCandidates.length === 0
          ? 'لینک‌های یافت‌شده ریدایرکت Google News بودند؛ برای متن کامل از منابع مستقیم NASA/ESA/arXiv استفاده کنید.'
          : 'متن کامل مقالات به‌دلیل محدودیت سایت‌های ناشر یا خطای شبکه استخراج نشد.',
    );
  }
  if (signal?.aborted) throw makeAbortError();

  // STAGE 4: Live YouTube Breakout Search (Python Scout on Android / Opportunity Radar cross-platform)
  emit('youtube', `اسکن ترندها و ویدئوهای جهشی یوتیوب برای «${topicQuery}»…`, 60);
  const apiKey = await getKey().catch(() => '');
  const cleanKey = apiKey.trim();
  const researchSnapshot = useResearch.getState();
  let radarCount = 0;
  let pythonCount = 0;
  let breakoutVideos: Video[] = [];

  const existingRadarFresh =
    researchSnapshot.lastRadarSearch &&
    researchSnapshot.lastRadarSearch.items.length > 0 &&
    now - researchSnapshot.lastRadarSearch.savedAt < FRESH_YT_SCAN_MS &&
    sameTopicRecent(researchSnapshot.lastRadarSearch.query, topicQuery);

  const existingPythonFresh =
    researchSnapshot.lastPythonScout?.response.ok &&
    researchSnapshot.lastPythonScout.response.rows.length > 0 &&
    now - researchSnapshot.lastPythonScout.savedAt < FRESH_YT_SCAN_MS &&
    sameTopicRecent(researchSnapshot.lastPythonScout.topic, topicQuery);

  if (existingRadarFresh && researchSnapshot.lastRadarSearch) {
    radarCount = researchSnapshot.lastRadarSearch.items.length;
    breakoutVideos = researchSnapshot.lastRadarSearch.items;
  }
  if (existingPythonFresh && researchSnapshot.lastPythonScout) {
    pythonCount = researchSnapshot.lastPythonScout.response.rows.length;
    if (breakoutVideos.length === 0) {
      breakoutVideos = mapPythonRowsToVideos(researchSnapshot.lastPythonScout.response.rows);
    }
  }

  const quotaGuard = reserveSingleQuota;

  if (!existingRadarFresh && !existingPythonFresh && cleanKey) {
    let usedPythonOnAndroid = false;
    let keyRejectedByPython = false;

    if (Platform.OS === 'android') {
      const pyDay = currentQuotaDay();
      if (tryReserveQuota('search', 1)) {
        if (tryReserveQuota('details', 3)) {
          try {
            const pyRes = await runAndroidPythonScout(topicQuery, cleanKey, {
              maxResults: 25,
              since: 'month',
              length: 'any',
              sort: 'breakout',
              signal,
            });
            searchCallsSpent += pyRes.quota.searchCalls;
            generalUnitsSpent += pyRes.quota.generalUnits;
            if (pyRes.quota.searchCalls > 0 || pyRes.quota.generalUnits > 0) {
              useResearch.getState().recordQuotaUsage(pyRes.quota.generalUnits, {
                searchRequests: pyRes.quota.searchCalls,
                detailRequests: pyRes.quota.generalUnits,
              });
            }
            if (pyRes.ok) {
              usedPythonOnAndroid = true;
              pythonCount = pyRes.rows.length;
              useConnection.getState().mark('Connected');
              const session: LastPythonScoutSession = {
                topic: topicQuery,
                since: 'month',
                length: 'any',
                sort: 'breakout',
                maxResults: 25,
                response: pyRes,
                savedAt: Date.now(),
              };
              useResearch.getState().setLastPythonScout(session);
              breakoutVideos = mapPythonRowsToVideos(pyRes.rows);
            } else {
              if (isPythonScoutInvalidKey(pyRes)) {
                keyRejectedByPython = true;
                useConnection.getState().mark('Invalid');
              }
              if (pyRes.error) {
                warnings.push(`پایتون اسکواد: ${pyRes.error}`);
              }
            }
          } catch (err) {
            if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
              throw makeAbortError();
            }
            const msg = err instanceof Error ? err.message : 'خطای ناشناخته';
            warnings.push(`پایتون اسکواد: ${msg}`);
          } finally {
            releaseQuotaReservation('details', 3, pyDay);
            releaseQuotaReservation('search', 1, pyDay);
          }
        } else {
          releaseQuotaReservation('search', 1, pyDay);
          warnings.push('سهمیه واحدهای جزئیات یوتیوب برای اجرای پایتون اسکواد کافی نبود.');
        }
      } else {
        warnings.push('سهمیه روزانه جست‌وجوی یوتیوب (۱۰۰ بار در روز) پر شده است.');
      }
    }

    // Fallback or Web path: Opportunity Radar live search (1 search call + 1-2 general units)
    if (!usedPythonOnAndroid && !keyRejectedByPython && !signal?.aborted) {
      const radarDay = currentQuotaDay();
      if (tryReserveQuota('search', 1)) {
        // release slot immediately so searchVideos's own beforeApiRequest can reserve cleanly, OR track via searchVideos callbacks:
        releaseQuotaReservation('search', 1, radarDay);
        try {
          const page = await searchVideos(
            topicQuery,
            {
              order: 'relevance',
              duration: 'any',
              days: 90,
              count: 25,
              language: 'en',
            },
            cleanKey,
            undefined,
            signal,
            Date.now(),
            (units, buckets) => {
              generalUnitsSpent += units;
              searchCallsSpent += buckets.searchRequests ?? 0;
              useResearch.getState().recordQuotaUsage(units, buckets);
            },
            quotaGuard,
            (kind) => releaseQuotaReservation(kind, 1, radarDay),
          );
          if (page.items.length > 0) {
            useConnection.getState().mark('Connected');
            const channelIds = [
              ...new Set(
                page.items
                  .map((v) => v.channelId?.trim())
                  .filter((id): id is string => Boolean(id)),
              ),
            ];
            let subscriberCounts: Record<string, number> = {};
            if (channelIds.length > 0 && !signal?.aborted) {
              subscriberCounts = await fetchChannelSubscribers(
                channelIds,
                cleanKey,
                signal,
                (units, buckets) => {
                  generalUnitsSpent += units;
                  useResearch.getState().recordQuotaUsage(units, buckets);
                },
                (kind) => tryReserveQuota(kind, 1),
                (kind) => releaseQuotaReservation(kind, 1, radarDay),
              );
            }
            useResearch.getState().setLastRadarSearch({
              query: topicQuery,
              days: 90,
              order: 'relevance',
              duration: 'any',
              language: 'en',
              count: 25,
              items: page.items,
              subscriberCounts,
              savedAt: Date.now(),
            });
            radarCount = page.items.length;
            breakoutVideos = page.items;
          }
        } catch (err) {
          if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
            throw makeAbortError();
          }
          warnings.push(`رادار یوتیوب: ${apiProblem(err)}`);
        }
      } else if (warnings.length === 0) {
        warnings.push('سهمیه روزانه جست‌وجوی یوتیوب (۱۰۰ بار در روز) پر شده است.');
      }
    }
  } else if (!cleanKey) {
    warnings.push('کلید YouTube API تنظیم نشده؛ اسکن رادار/پایتون و تحلیل کانال اجرا نشد.');
  }

  if (signal?.aborted) throw makeAbortError();

  // STAGE 5: Extract YouTube video transcripts, opening hooks, chapters & top viewer comments
  emit('transcripts', 'استخراج زیرنویس، اسکریپت قلاب، فصل‌ها و کامنت‌های برتر ویدئوها…', 78);
  const queryTokens = new Set(tokenizeTitle(topicQuery));
  const videoMatchesQuery = (v: Video): boolean => {
    if (queryTokens.size === 0) return true;
    const hay = new Set(tokenizeTitle(`${v.title} ${v.channel}`));
    let hits = 0;
    for (const tok of queryTokens) {
      if (hay.has(tok)) hits += 1;
    }
    return queryTokens.size === 1 ? hits === 1 : hits >= 1;
  };
  const onTopicBreakouts = breakoutVideos.filter(videoMatchesQuery);
  const offTopicDropped = breakoutVideos.length - onTopicBreakouts.length;
  if (breakoutVideos.length > 0 && offTopicDropped === breakoutVideos.length) {
    warnings.push(
      `ویدئوهای یافت‌شده برای «${topicQuery}» تطابق مستقیمی با عنوان پروژه نداشتند؛ برای جلوگیری از آلوده‌شدن پرامپت، کنار گذاشته شدند.`,
    );
  }
  const transcripts: Record<string, VideoTranscriptBundle> = {};
  const videoTargets: Video[] = [];
  const seenVidIds = new Set<string>();
  for (const v of [...videos, ...onTopicBreakouts]) {
    if (!v.id || seenVidIds.has(v.id)) continue;
    seenVidIds.add(v.id);
    videoTargets.push(v);
    if (videoTargets.length >= MAX_TRANSCRIPTS_TO_FETCH) break;
  }

  let nextVidIdx = 0;
  let commentFetchesDone = 0;
  const commentQuotaDay = currentQuotaDay();

  const videoWorker = async () => {
    while (nextVidIdx < videoTargets.length) {
      if (signal?.aborted) return;
      const idx = nextVidIdx++;
      const video = videoTargets[idx];
      if (!video) continue;
      let allowComments = false;
      if (cleanKey && commentFetchesDone < MAX_COMMENT_VIDEOS) {
        const cached = await getCachedVideoTranscript(video.id);
        // Re-check synchronously after await so two parallel workers never overshoot MAX_COMMENT_VIDEOS.
        if (
          (!cached || cached.topComments.length === 0) &&
          commentFetchesDone < MAX_COMMENT_VIDEOS
        ) {
          allowComments = true;
          commentFetchesDone += 1;
        }
      }

      try {
        const bundle = await fetchYouTubeTranscriptAndChapters(video, {
          signal,
          apiKey: allowComments ? cleanKey : undefined,
          onQuotaCharge: (units, buckets) => {
            generalUnitsSpent += units;
            useResearch.getState().recordQuotaUsage(units, buckets);
          },
          beforeApiRequest: (kind) => tryReserveQuota(kind, 1),
          onQuotaRelease: (kind) => releaseQuotaReservation(kind, 1, commentQuotaDay),
        });
        transcripts[video.id] = bundle;
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw makeAbortError();
        }
      }
    }
  };
  await Promise.all([videoWorker(), videoWorker()]);
  if (signal?.aborted) throw makeAbortError();

  // STAGE 6: Channel Analyzer benchmark on top relevant competitor channel (0 Search Quota)
  emit('channel', 'تحلیل الگوی تایتل و ویدئوهای وایرال برترین کانال هم‌موضوع…', 92);
  let channelAnalyzedTitle = '';
  const latestResearch = useResearch.getState();

  const channelCandidates: Array<{ input: string; label: string }> = [];
  const seenChKeys = new Set<string>();
  const pushChannelCandidate = (rawInput: string | undefined, label: string | undefined) => {
    const clean = rawInput?.trim() ?? '';
    if (!clean || !isResolvableChannelInput(clean)) return;
    const key = clean.toLowerCase();
    if (seenChKeys.has(key)) return;
    seenChKeys.add(key);
    channelCandidates.push({ input: clean, label: label?.trim() || clean });
  };

  for (const v of onTopicBreakouts) {
    pushChannelCandidate(v.channelId, v.channel);
  }
  for (const v of videos) {
    pushChannelCandidate(v.channelId, v.channel);
  }
  const pySessionFreshMatchesTopic =
    latestResearch.lastPythonScout?.response.ok &&
    sameTopicRecent(latestResearch.lastPythonScout.topic, topicQuery);
  if (pySessionFreshMatchesTopic) {
    for (const r of latestResearch.lastPythonScout?.response.rows ?? []) {
      const title = typeof r['Title'] === 'string' ? r['Title'] : '';
      const creator = typeof r['Creator'] === 'string' ? r['Creator'] : '';
      let matches = queryTokens.size === 0;
      if (!matches) {
        const hay = new Set(tokenizeTitle(title));
        for (const tok of queryTokens) {
          if (hay.has(tok)) {
            matches = true;
            break;
          }
        }
      }
      if (!matches) continue;
      const pyUrl = typeof r['Channel URL'] === 'string' ? r['Channel URL'].trim() : '';
      const pyHandle = typeof r['Handle'] === 'string' ? r['Handle'].trim() : '';
      pushChannelCandidate(pyUrl, creator);
      if (pyHandle) {
        pushChannelCandidate(pyHandle.startsWith('@') ? pyHandle : `@${pyHandle}`, creator);
      }
    }
  }

  const primaryCandidate = channelCandidates[0];
  const quotaToday = quotaUsageToday(latestResearch.quota);
  const generalRemaining = DAILY_YOUTUBE_QUOTA_LIMIT - quotaToday.generalUnits;
  const alreadyAnalyzedSame =
    Boolean(primaryCandidate) &&
    (latestResearch.lastChannelAnalysis?.channelId === primaryCandidate?.input ||
      latestResearch.lastChannelAnalysis?.input.toLowerCase() ===
        primaryCandidate?.input.toLowerCase());

  if (cleanKey && channelCandidates.length > 0 && generalRemaining >= 15 && !alreadyAnalyzedSame) {
    let lastChannelErrMsg = '';
    let attempted = 0;
    for (const candidate of channelCandidates.slice(0, 3)) {
      if (signal?.aborted) throw makeAbortError();
      const currentQuota = quotaUsageToday(useResearch.getState().quota);
      if (DAILY_YOUTUBE_QUOTA_LIMIT - currentQuota.generalUnits < 10) break;
      attempted += 1;
      try {
        const chDay = currentQuotaDay();
        const chFetchJson = createChannelFetchJson<boolean>(
          (units, buckets) => {
            generalUnitsSpent += units;
            useResearch.getState().recordQuotaUsage(units, buckets);
          },
          12_000,
          () => tryReserveQuota('details', 1),
          (reserved) => {
            if (reserved) releaseQuotaReservation('details', 1, chDay);
          },
        );
        const analysis = await loadChannelAnalysis(
          candidate.input,
          cleanKey,
          chFetchJson,
          undefined,
          signal,
        );
        useResearch.getState().setLastChannelAnalysis({
          input: candidate.label || candidate.input,
          channelId: analysis.channelId,
          dataset: analysis.dataset,
          savedAt: Date.now(),
        });
        channelAnalyzedTitle = analysis.dataset.channel.title;
        lastChannelErrMsg = '';
        break;
      } catch (err) {
        if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          throw makeAbortError();
        }
        const status =
          err && typeof err === 'object' && 'status' in err
            ? Number((err as { status?: unknown }).status)
            : NaN;
        const msg = err instanceof Error ? err.message : '';
        lastChannelErrMsg =
          status === 404 || /playlist|not found|resolve this channel|no public uploads/i.test(msg)
            ? 'کانال رقیب انتخاب‌شده لیست ویدئوی عمومی قابل‌خواندن نداشت؛ از بنچمارک ویدئوهای رادار استفاده شد.'
            : `تحلیل کانال: ${apiProblem(err)}`;
        // Retry with the next valid candidate on 404 / unresolvable / empty uploads playlist.
        if (
          status === 404 ||
          /playlist|not found|resolve this channel|no public uploads/i.test(msg)
        ) {
          continue;
        }
        break;
      }
    }
    if (!channelAnalyzedTitle && attempted > 0 && lastChannelErrMsg) {
      // Keep any previous valid channel analysis silently without scaring the user with raw HTTP 404.
      if (!latestResearch.lastChannelAnalysis?.dataset.channel.title) {
        warnings.push(lastChannelErrMsg);
      }
    }
  } else {
    if (cleanKey && channelCandidates.length > 0 && !alreadyAnalyzedSame && generalRemaining < 15) {
      warnings.push('سهمیه عمومی یوتیوب برای اجرای تحلیل کانال کافی نبود (نیاز به حداقل ۱۵ واحد).');
    }
    if (alreadyAnalyzedSame && latestResearch.lastChannelAnalysis?.dataset.channel.title) {
      channelAnalyzedTitle = latestResearch.lastChannelAnalysis.dataset.channel.title;
    }
  }

  let transcriptCount = 0;
  let chapterVideoCount = 0;
  let commentVideoCount = 0;
  let sawCorsCaptionsError = false;
  let sawNoCaptions = false;
  for (const t of Object.values(transcripts)) {
    if (t.excerpt) transcriptCount += 1;
    if (t.chapters.length > 0) chapterVideoCount += 1;
    if (t.topComments.length > 0) commentVideoCount += 1;
    if (t.captionsError === 'cors') sawCorsCaptionsError = true;
    if (t.captionsError === 'no-captions') sawNoCaptions = true;
  }

  if (videoTargets.length > 0 && transcriptCount === 0) {
    if (Platform.OS === 'web' || sawCorsCaptionsError) {
      warnings.push(
        'استخراج زیرنویس یوتیوب در مرورگر وب به‌دلیل محدودیت CORS مسدود می‌شود؛ روی اپلیکیشن اندروید به‌صورت خودکار انجام می‌شود.',
      );
    } else if (sawNoCaptions) {
      warnings.push('زیرنویس عمومی برای ویدئوهای بررسی‌شده فعال نبود یا در دسترس نیست.');
    } else {
      warnings.push('استخراج زیرنویس گفتاری ویدئوها با محدودیت شبکه/یوتیوب مواجه شد.');
    }
  }

  if (liveStories.length === 0) {
    warnings.push(
      Platform.OS === 'web'
        ? 'مرورگر وب اجازه دریافت مستقیم برخی فیدهای علمی خارجی را نداد (CORS)؛ در اپلیکیشن اندروید دریافت زنده کامل انجام می‌شود.'
        : 'خبر زنده جدیدی برای این کلیدواژه پیدا نشد؛ کش اخبار برنامه بررسی شد.',
    );
  }

  emit('done', 'تحقیق زنده کامل شد و پرامپت به‌روزرسانی گردید.', 100);

  return {
    liveStories,
    cachedArticlesPatch,
    transcripts,
    summary: {
      topicQuery,
      liveNewsCount: liveStories.length,
      fullArticlesCount: Object.keys(cachedArticlesPatch).length,
      radarVideoCount: radarCount,
      pythonRowCount: pythonCount,
      transcriptCount,
      chapterVideoCount,
      commentVideoCount,
      channelAnalyzedTitle,
      searchCallsSpent,
      generalUnitsSpent,
      completedAt: Date.now(),
      warnings,
    },
  };
}
