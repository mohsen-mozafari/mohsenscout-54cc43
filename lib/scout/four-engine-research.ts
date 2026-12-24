import type { ChannelAnalysis } from './channel-analysis';
import type {
  ChannelAnalyzerEngineRecord,
  EngineRunStatus,
  FourEngineResearchSnapshot,
  OpportunityRadarEngineRecord,
  YouTubeSearchEngineRecord,
} from './gemini-types';
import type { OpportunityAnalysis } from './opportunity';
import type { AndroidPythonScoutResponse } from './python-scout';
import type { Options, Video } from './youtube';

/**
 * Pure four-engine research snapshot builder, formatter, and single-flight deduplicator.
 *
 * Strictly handles ONLY the 4 authorized internal research engines:
 *   1. YouTube Search
 *   2. Opportunity Radar
 *   3. Python Scout (Android Chaquopy)
 *   4. Channel Analyzer
 *
 * Zero React Native / Expo imports. Zero news-store / SNAPI / arXiv / OpenAlex imports.
 */

export const MAX_YT_RECORDS_IN_SNAPSHOT = 20;
export const MAX_RADAR_RECORDS_IN_SNAPSHOT = 20;
export const MAX_PYTHON_RECORDS_IN_SNAPSHOT = 20;
export const MAX_CHANNELS_IN_SNAPSHOT = 4;

function parseNumericStat(raw: string | number | undefined | null): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw !== 'string') return null;
  const clean = raw.trim().replace(/,/g, '').toUpperCase();
  if (!clean) return null;
  const match = clean.match(/^(\d+(?:\.\d+)?)([KMB])?$/);
  if (!match) return null;
  const num = Number(match[1]);
  if (!Number.isFinite(num)) return null;
  if (match[2] === 'B') return Math.round(num * 1_000_000_000);
  if (match[2] === 'M') return Math.round(num * 1_000_000);
  if (match[2] === 'K') return Math.round(num * 1_000);
  return Math.round(num);
}

function readVideoStatOrNull(video: Video, label: string): number | null {
  const hit = video.stats.find((s) => s.label.toLowerCase() === label.toLowerCase());
  return hit ? parseNumericStat(hit.count) : null;
}

function finiteOrNull(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function roundOrNull(value: number | null | undefined, digits: number): number | null {
  const n = finiteOrNull(value);
  if (n === null) return null;
  const factor = 10 ** digits;
  return Math.round(n * factor) / factor;
}

function fmtNum(n: number | null | undefined): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return n.toLocaleString('en-US');
}

function fmtDec(n: number | null | undefined, digits = 2): string {
  if (typeof n !== 'number' || !Number.isFinite(n)) return 'n/a';
  return n.toFixed(digits);
}

function safeOptionsRecord(options: Options | undefined): Record<string, unknown> | undefined {
  if (!options) return undefined;
  return {
    order: options.order,
    duration: options.duration,
    days: options.days,
    count: options.count,
    language: options.language ?? '',
    regionCode: options.regionCode ?? '',
  };
}

export interface BuildFourEngineSnapshotInput {
  collectedAt?: string;
  youtubeQuery: string;
  youtubeOptions?: Options;
  youtubeVideos: readonly Video[];
  youtubeFromCache?: boolean;
  youtubeError?: string;
  youtubeSkippedReason?: string;
  radarQuery: string;
  radarOptions?: Options;
  radarAnalysis: OpportunityAnalysis | null;
  radarFromCache?: boolean;
  radarError?: string;
  radarSkippedReason?: string;
  pythonTopic: string;
  pythonOptions?: Record<string, unknown>;
  pythonResponse: AndroidPythonScoutResponse | null;
  pythonFromCache?: boolean;
  pythonError?: string;
  pythonSkippedReason?: string;
  channelTargets: readonly string[];
  channelAnalyses: readonly ChannelAnalysis[];
  channelFromCache?: boolean;
  channelErrors: readonly string[];
  channelSkippedReason?: string;
}

export function buildFourEngineSnapshot(
  input: BuildFourEngineSnapshotInput,
): FourEngineResearchSnapshot {
  const collectedAt = input.collectedAt ?? new Date().toISOString();

  // ── 1. YouTube Search ──
  const ytTotal = input.youtubeVideos.length;
  const ytRecords: YouTubeSearchEngineRecord[] = input.youtubeVideos
    .slice(0, MAX_YT_RECORDS_IN_SNAPSHOT)
    .map((v, idx) => ({
      videoId: v.id,
      title: v.title,
      url: `https://www.youtube.com/watch?v=${v.id}`,
      channel: v.channel,
      channelId: v.channelId ?? null,
      views: readVideoStatOrNull(v, 'Views'),
      subscribers: readVideoStatOrNull(v, 'Subscribers'),
      publishedAt: v.date || null,
      duration: v.duration || null,
      relevanceRank: idx + 1,
      query: input.youtubeQuery,
      retrievedAt: collectedAt,
    }));
  const ytOmitted = Math.max(0, ytTotal - ytRecords.length);
  const ytStatus: EngineRunStatus = input.youtubeSkippedReason
    ? 'skipped'
    : input.youtubeError && ytTotal === 0
      ? 'failed'
      : ytTotal > 0
        ? 'ok'
        : 'empty';

  // ── 2. Opportunity Radar ──
  const radarCandidates = input.radarAnalysis?.candidates ?? [];
  const sortedRadar = [...radarCandidates].sort(
    (a, b) => (b.momentumScore ?? -1) - (a.momentumScore ?? -1),
  );
  const radarTotal = sortedRadar.length;
  const radarRecords: OpportunityRadarEngineRecord[] = sortedRadar
    .slice(0, MAX_RADAR_RECORDS_IN_SNAPSHOT)
    .map((c) => ({
      videoId: c.video.id,
      title: c.video.title,
      url: `https://www.youtube.com/watch?v=${c.video.id}`,
      channel: c.video.channel,
      channelId: c.video.channelId ?? null,
      views: finiteOrNull(c.views),
      subscribers: finiteOrNull(c.channelSubscribers),
      viewsPerSub: roundOrNull(c.viewsPerSub, 2),
      viewsPerDay: roundOrNull(c.viewsPerDay, 1),
      momentumScore: roundOrNull(c.momentumScore, 1),
      band: c.band ?? null,
      relativeToMedian: roundOrNull(c.relativeToMedian, 2),
      baselineKind: c.baselineKind ?? null,
      publishedAt: c.video.date || null,
      sampleConfidence: c.confidence ?? null,
      query: input.radarQuery,
      retrievedAt: collectedAt,
    }));
  const radarOmitted = Math.max(0, radarTotal - radarRecords.length);
  const radarStatus: EngineRunStatus = input.radarSkippedReason
    ? 'skipped'
    : input.radarError && radarTotal === 0
      ? 'failed'
      : radarTotal > 0
        ? 'ok'
        : 'empty';

  // ── 3. Python Scout (preserve ALL returned columns) ──
  const pyRows = input.pythonResponse?.rows ?? [];
  const pyTotal = pyRows.length;
  const pyRecords: Array<Record<string, unknown>> = pyRows
    .slice(0, MAX_PYTHON_RECORDS_IN_SNAPSHOT)
    .map((row) => ({ ...row }));
  const pyOmitted = Math.max(0, pyTotal - pyRecords.length);
  const pyStatus: EngineRunStatus = input.pythonSkippedReason
    ? 'skipped'
    : input.pythonError && pyTotal === 0
      ? 'failed'
      : input.pythonResponse && !input.pythonResponse.ok && pyTotal === 0
        ? 'failed'
        : pyTotal > 0
          ? 'ok'
          : input.pythonResponse
            ? 'empty'
            : 'skipped';

  // ── 4. Channel Analyzer ──
  const chTotal = input.channelAnalyses.length;
  const chRecords: ChannelAnalyzerEngineRecord[] = input.channelAnalyses
    .slice(0, MAX_CHANNELS_IN_SNAPSHOT)
    .map((audit) => {
      const ch = audit.dataset.channel;
      const topOutliers = [...audit.candidates]
        .sort(
          (a, b) =>
            (b.row.peerOutlierScore ?? b.row.outlierScore ?? -1) -
            (a.row.peerOutlierScore ?? a.row.outlierScore ?? -1),
        )
        .slice(0, 6)
        .map((c) => ({
          videoId: c.row.videoId,
          title: c.row.title,
          url: `https://www.youtube.com/watch?v=${c.row.videoId}`,
          views: c.row.viewsAvailable === false ? null : finiteOrNull(c.row.viewCount),
          likes: c.row.likesAvailable === false ? null : finiteOrNull(c.row.likeCount),
          comments: c.row.commentsAvailable === false ? null : finiteOrNull(c.row.commentCount),
          viewsPerDay: roundOrNull(c.row.viewsPerDay, 1),
          outlierScore: roundOrNull(c.row.outlierScore, 2),
          peerOutlierScore: roundOrNull(c.row.peerOutlierScore, 2),
          momentumScore: roundOrNull(c.momentumScore, 1),
          band: c.band ?? null,
          publishedAt: c.row.publishedAt || null,
        }));
      return {
        channelId: audit.channelId,
        title: ch.title,
        subscriberCount:
          ch.subscriberCountAvailable === false ? null : finiteOrNull(ch.subscriberCount),
        medianViews: finiteOrNull(audit.dataset.summary.medianViews),
        meanViews: finiteOrNull(audit.dataset.summary.meanViews),
        uploadsPerMonth: roundOrNull(audit.uploadsPerMonth, 2),
        sampleSize: audit.dataset.summary.videoCount,
        sampleConfidence: audit.sampleConfidence,
        winningTitleWords: audit.winningTitleWords.slice(0, 10).map((w) => w.word),
        titlePatterns: audit.titlePatterns.slice(0, 6),
        topOutliers,
        retrievedAt: collectedAt,
      };
    });
  const chOmitted = Math.max(0, chTotal - chRecords.length);
  const chStatus: EngineRunStatus = input.channelSkippedReason
    ? 'skipped'
    : chTotal > 0
      ? 'ok'
      : input.channelErrors.length > 0
        ? 'failed'
        : 'empty';

  const cacheFlags = [
    ytStatus === 'ok' ? Boolean(input.youtubeFromCache) : null,
    radarStatus === 'ok' ? Boolean(input.radarFromCache) : null,
    pyStatus === 'ok' ? Boolean(input.pythonFromCache) : null,
    chStatus === 'ok' ? Boolean(input.channelFromCache) : null,
  ].filter((x): x is boolean => x !== null);

  const freshness: 'live' | 'cached' | 'mixed' =
    cacheFlags.length === 0
      ? 'live'
      : cacheFlags.every(Boolean)
        ? 'cached'
        : cacheFlags.some(Boolean)
          ? 'mixed'
          : 'live';

  return {
    collectedAt,
    freshness,
    youtubeSearch: {
      status: ytStatus,
      query: input.youtubeQuery,
      options: safeOptionsRecord(input.youtubeOptions),
      retrievedAt: collectedAt,
      fromCache: Boolean(input.youtubeFromCache),
      totalAvailable: ytTotal,
      includedCount: ytRecords.length,
      omittedCount: ytOmitted,
      selectionRule:
        ytOmitted > 0
          ? `Top ${ytRecords.length} by YouTube relevance rank (omitted ${ytOmitted}).`
          : undefined,
      error: input.youtubeError || input.youtubeSkippedReason || undefined,
      records: ytRecords,
    },
    opportunityRadar: {
      status: radarStatus,
      query: input.radarQuery,
      options: safeOptionsRecord(input.radarOptions),
      methodology:
        'OpenOutlier momentumScore (views/sub breakout ratio, views/day velocity, peer-baseline median relative ratio; missing metrics remain null).',
      sampleConfidence: input.radarAnalysis?.sampleConfidence,
      medianViews: finiteOrNull(input.radarAnalysis?.medianViews),
      medianViewsPerDay: roundOrNull(input.radarAnalysis?.medianViewsPerDay, 1),
      marketSignal: input.radarAnalysis?.marketSignal
        ? `${input.radarAnalysis.marketSignal.label}: ${input.radarAnalysis.marketSignal.rationale}`
        : undefined,
      retrievedAt: collectedAt,
      fromCache: Boolean(input.radarFromCache),
      totalAvailable: radarTotal,
      includedCount: radarRecords.length,
      omittedCount: radarOmitted,
      selectionRule:
        radarOmitted > 0
          ? `Top ${radarRecords.length} sorted by momentumScore descending (omitted ${radarOmitted}).`
          : undefined,
      error: input.radarError || input.radarSkippedReason || undefined,
      records: radarRecords,
    },
    pythonScout: {
      status: pyStatus,
      topic: input.pythonTopic,
      options: input.pythonOptions,
      ok: Boolean(input.pythonResponse?.ok),
      retrievedAt: collectedAt,
      fromCache: Boolean(input.pythonFromCache),
      totalAvailable: pyTotal,
      includedCount: pyRecords.length,
      omittedCount: pyOmitted,
      selectionRule:
        pyOmitted > 0
          ? `First ${pyRecords.length} rows in Python Scout sort order (omitted ${pyOmitted}).`
          : undefined,
      warnings: input.pythonResponse?.warnings ?? [],
      error: input.pythonError || input.pythonResponse?.error || undefined,
      skippedReason: input.pythonSkippedReason,
      records: pyRecords,
    },
    channelAnalyzer: {
      status: chStatus,
      targetIds: [...input.channelTargets],
      retrievedAt: collectedAt,
      fromCache: Boolean(input.channelFromCache),
      totalAvailable: chTotal,
      includedCount: chRecords.length,
      omittedCount: chOmitted,
      errors: [...input.channelErrors],
      channels: chRecords,
    },
  };
}

export function collectSnapshotUrls(snapshot: FourEngineResearchSnapshot | undefined): string[] {
  if (!snapshot) return [];
  const urls: string[] = [];
  for (const v of snapshot.youtubeSearch.records) urls.push(v.url);
  for (const r of snapshot.opportunityRadar.records) urls.push(r.url);
  for (const row of snapshot.pythonScout.records) {
    const rawUrl = row.url ?? row.URL ?? row.video_url ?? row.videoUrl;
    if (typeof rawUrl === 'string' && /^https?:\/\//i.test(rawUrl.trim())) {
      urls.push(rawUrl.trim());
    }
    const vid = row.video_id ?? row.videoId ?? row.id;
    if (typeof vid === 'string' && /^[A-Za-z0-9_-]{6,20}$/.test(vid.trim())) {
      urls.push(`https://www.youtube.com/watch?v=${vid.trim()}`);
    }
  }
  for (const ch of snapshot.channelAnalyzer.channels) {
    urls.push(`https://www.youtube.com/channel/${ch.channelId}`);
    for (const o of ch.topOutliers) urls.push(o.url);
  }
  return urls;
}

export function formatFourEngineSnapshotForGemini(
  snapshot: FourEngineResearchSnapshot,
): string {
  const payload = {
    collectedAt: snapshot.collectedAt,
    freshness: snapshot.freshness,
    engine1_youtubeSearch: {
      status: snapshot.youtubeSearch.status,
      query: snapshot.youtubeSearch.query,
      options: snapshot.youtubeSearch.options,
      fromCache: snapshot.youtubeSearch.fromCache,
      totalAvailable: snapshot.youtubeSearch.totalAvailable,
      includedCount: snapshot.youtubeSearch.includedCount,
      omittedCount: snapshot.youtubeSearch.omittedCount,
      selectionRule: snapshot.youtubeSearch.selectionRule,
      error: snapshot.youtubeSearch.error,
      records: snapshot.youtubeSearch.records,
    },
    engine2_opportunityRadar: {
      status: snapshot.opportunityRadar.status,
      query: snapshot.opportunityRadar.query,
      methodology: snapshot.opportunityRadar.methodology,
      sampleConfidence: snapshot.opportunityRadar.sampleConfidence,
      medianViews: snapshot.opportunityRadar.medianViews,
      medianViewsPerDay: snapshot.opportunityRadar.medianViewsPerDay,
      marketSignal: snapshot.opportunityRadar.marketSignal,
      fromCache: snapshot.opportunityRadar.fromCache,
      totalAvailable: snapshot.opportunityRadar.totalAvailable,
      includedCount: snapshot.opportunityRadar.includedCount,
      omittedCount: snapshot.opportunityRadar.omittedCount,
      selectionRule: snapshot.opportunityRadar.selectionRule,
      error: snapshot.opportunityRadar.error,
      records: snapshot.opportunityRadar.records,
    },
    engine3_pythonScout: {
      status: snapshot.pythonScout.status,
      topic: snapshot.pythonScout.topic,
      ok: snapshot.pythonScout.ok,
      fromCache: snapshot.pythonScout.fromCache,
      totalAvailable: snapshot.pythonScout.totalAvailable,
      includedCount: snapshot.pythonScout.includedCount,
      omittedCount: snapshot.pythonScout.omittedCount,
      selectionRule: snapshot.pythonScout.selectionRule,
      skippedReason: snapshot.pythonScout.skippedReason,
      error: snapshot.pythonScout.error,
      warnings: snapshot.pythonScout.warnings,
      records: snapshot.pythonScout.records,
    },
    engine4_channelAnalyzer: {
      status: snapshot.channelAnalyzer.status,
      targetIds: snapshot.channelAnalyzer.targetIds,
      fromCache: snapshot.channelAnalyzer.fromCache,
      totalAvailable: snapshot.channelAnalyzer.totalAvailable,
      includedCount: snapshot.channelAnalyzer.includedCount,
      omittedCount: snapshot.channelAnalyzer.omittedCount,
      errors: snapshot.channelAnalyzer.errors,
      channels: snapshot.channelAnalyzer.channels,
    },
  };
  return JSON.stringify(payload);
}

function formatPythonCell(v: unknown): string {
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'bigint') {
    return String(v);
  }
  try {
    return JSON.stringify(v) ?? '';
  } catch {
    return '';
  }
}

export function formatFourEngineSnapshotForPrompt(
  snapshot: FourEngineResearchSnapshot,
): string[] {
  const lines: string[] = [
    `_Snapshot collected: ${snapshot.collectedAt} · Freshness: ${snapshot.freshness} (missing metrics remain \`n/a\`, never zero)._`,
    '',
    `#### A. YouTube Search Data (status: ${snapshot.youtubeSearch.status}, ${snapshot.youtubeSearch.includedCount}/${snapshot.youtubeSearch.totalAvailable} records${snapshot.youtubeSearch.fromCache ? ', CACHED' : ', LIVE'})`,
  ];

  if (snapshot.youtubeSearch.error) {
    lines.push(`- Note/Error: ${snapshot.youtubeSearch.error}`);
  }
  if (snapshot.youtubeSearch.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.youtubeSearch.selectionRule}`);
  }
  if (snapshot.youtubeSearch.records.length > 0) {
    lines.push(`- Query: "${snapshot.youtubeSearch.query}"`);
    for (const r of snapshot.youtubeSearch.records) {
      lines.push(
        `- #${r.relevanceRank} **${r.title}** | ID: \`${r.videoId}\` | Channel: ${r.channel}${r.channelId ? ` (\`${r.channelId}\`)` : ''} | Views: ${fmtNum(r.views)} | Subs: ${fmtNum(r.subscribers)} | Duration: ${r.duration ?? 'n/a'} | Date: ${r.publishedAt ?? 'n/a'} | ${r.url}`,
      );
    }
  } else {
    lines.push('- No YouTube Search records collected.');
  }

  lines.push(
    '',
    `#### B. Opportunity Radar Data (status: ${snapshot.opportunityRadar.status}, ${snapshot.opportunityRadar.includedCount}/${snapshot.opportunityRadar.totalAvailable} records${snapshot.opportunityRadar.fromCache ? ', CACHED' : ', LIVE'})`,
    `- Methodology: ${snapshot.opportunityRadar.methodology}`,
    `- Sample Median Views: ${fmtNum(snapshot.opportunityRadar.medianViews)} | Median Views/Day: ${fmtDec(snapshot.opportunityRadar.medianViewsPerDay, 1)} | Confidence: ${snapshot.opportunityRadar.sampleConfidence ?? 'n/a'}${snapshot.opportunityRadar.marketSignal ? ` | Market Signal: ${snapshot.opportunityRadar.marketSignal}` : ''}`,
  );
  if (snapshot.opportunityRadar.error) {
    lines.push(`- Note/Error: ${snapshot.opportunityRadar.error}`);
  }
  if (snapshot.opportunityRadar.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.opportunityRadar.selectionRule}`);
  }
  if (snapshot.opportunityRadar.records.length > 0) {
    for (const r of snapshot.opportunityRadar.records) {
      lines.push(
        `- **${r.title}** | ID: \`${r.videoId}\` | Channel: ${r.channel}${r.channelId ? ` (\`${r.channelId}\`)` : ''} | Views: ${fmtNum(r.views)} | Subs: ${fmtNum(r.subscribers)} | Views/Sub: ${fmtDec(r.viewsPerSub, 2)}x | Views/Day: ${fmtDec(r.viewsPerDay, 1)} | Momentum: ${fmtDec(r.momentumScore, 1)} | Band: ${r.band ?? 'n/a'} | RelToMedian: ${fmtDec(r.relativeToMedian, 2)}x (${r.baselineKind ?? 'n/a'}) | Date: ${r.publishedAt ?? 'n/a'} | ${r.url}`,
      );
    }
  } else {
    lines.push('- No Opportunity Radar records collected.');
  }

  lines.push(
    '',
    `#### C. Python Scout Data (status: ${snapshot.pythonScout.status}, ${snapshot.pythonScout.includedCount}/${snapshot.pythonScout.totalAvailable} rows${snapshot.pythonScout.fromCache ? ', CACHED' : ', LIVE'})`,
  );
  if (snapshot.pythonScout.skippedReason) {
    lines.push(`- Skipped: ${snapshot.pythonScout.skippedReason}`);
  }
  if (snapshot.pythonScout.error) {
    lines.push(`- Error: ${snapshot.pythonScout.error}`);
  }
  if (snapshot.pythonScout.selectionRule) {
    lines.push(`- Selection rule: ${snapshot.pythonScout.selectionRule}`);
  }
  if (snapshot.pythonScout.warnings.length > 0) {
    lines.push(`- Warnings: ${snapshot.pythonScout.warnings.slice(0, 4).join(' ; ')}`);
  }
  if (snapshot.pythonScout.records.length > 0) {
    for (const row of snapshot.pythonScout.records) {
      const pairs = Object.entries(row)
        .map(([k, v]) => [k, formatPythonCell(v)] as const)
        .filter(([, text]) => text !== '')
        .map(([k, text]) => `${k}: ${text.slice(0, 140)}`);
      lines.push(`- ${pairs.join(' | ')}`);
    }
  } else {
    lines.push('- No Python Scout rows collected.');
  }

  lines.push(
    '',
    `#### D. Channel Analyzer Data (status: ${snapshot.channelAnalyzer.status}, ${snapshot.channelAnalyzer.includedCount}/${snapshot.channelAnalyzer.totalAvailable} channels${snapshot.channelAnalyzer.fromCache ? ', CACHED' : ', LIVE'})`,
  );
  if (snapshot.channelAnalyzer.errors.length > 0) {
    lines.push(`- Errors: ${snapshot.channelAnalyzer.errors.slice(0, 4).join(' ; ')}`);
  }
  if (snapshot.channelAnalyzer.channels.length > 0) {
    for (const ch of snapshot.channelAnalyzer.channels) {
      lines.push(
        `- **${ch.title}** (\`${ch.channelId}\`) | Subs: ${fmtNum(ch.subscriberCount)} | Median Views: ${fmtNum(ch.medianViews)} | Mean Views: ${fmtNum(ch.meanViews)} | Cadence: ${ch.uploadsPerMonth !== null ? `${ch.uploadsPerMonth}/mo` : 'n/a'} | Sample: ${ch.sampleSize} (${ch.sampleConfidence})`,
        `  * Winning Title Words: ${ch.winningTitleWords.join(', ') || 'n/a'}`,
        ...(ch.titlePatterns.length > 0
          ? [`  * Title Patterns: ${ch.titlePatterns.join(' · ')}`]
          : []),
      );
      if (ch.topOutliers.length > 0) {
        lines.push('  * Top Outlier Videos:');
        for (const o of ch.topOutliers) {
          lines.push(
            `    - **${o.title}** (\`${o.videoId}\`) | Views: ${fmtNum(o.views)} | Likes: ${fmtNum(o.likes)} | Comments: ${fmtNum(o.comments)} | Views/Day: ${fmtDec(o.viewsPerDay, 1)} | Outlier: ${fmtDec(o.outlierScore, 2)}x | PeerOutlier: ${fmtDec(o.peerOutlierScore, 2)}x | Momentum: ${fmtDec(o.momentumScore, 1)} | Band: ${o.band ?? 'n/a'} | Date: ${o.publishedAt ?? 'n/a'} | ${o.url}`,
          );
        }
      }
    }
  } else {
    lines.push('- No Channel Analyzer records collected.');
  }

  return lines;
}

/**
 * Deduplicates concurrent identical async calls so they share ONE in-flight Promise.
 */
export function createSingleFlightRunner<T = unknown>() {
  const inflight = new Map<string, Promise<T>>();

  return async function runOnce(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = inflight.get(key);
    if (existing) {
      return existing;
    }
    const promise = fn().finally(() => {
      inflight.delete(key);
    });
    inflight.set(key, promise);
    return promise;
  };
}
