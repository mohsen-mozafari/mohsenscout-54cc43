import { classifyScientificWebSource } from './research-quality-helpers';
import type {
  EngineId,
  EpistemicStatus,
  ExternalPackageStage,
  ExternalResearchSession,
  ExternalWebSource,
  FourEngineResearchSnapshot,
  NegativeConstraintEntry,
  ResearchCurationAudit,
  ResearchImportDiffReport,
} from './research-types';

/**
 * Pure, zero-network, zero-internal-news research intelligence module.
 *
 * STRICT BOUNDARY:
 * - Never imports Space News, YouTube News, or any internal fetcher (arXiv/Crossref/NASA/ESA).
 * - Operates strictly on the existing 4-engine local snapshot, external-AI imported sources,
 *   and prior projects' saved `researchSessionsByProject` memory.
 * - Hermes-safe JavaScript only (no `.toSorted()` or `.toReversed()`).
 */

export type ClaimSupportStatus =
  | 'verified'
  | 'preprint_only'
  | 'single_source'
  | 'unsupported'
  | 'debated';

export interface ClaimMatrixRow {
  claim: string;
  epistemicStatus: EpistemicStatus;
  supportStatus: ClaimSupportStatus;
  matchedSourceCount: number;
  peerReviewedCount: number;
  preprintCount: number;
  institutionalCount: number;
  newsOnlyCount: number;
  snapshotRefCount: number;
  unresolvedRefs: string[];
  contradictions: string[];
  missingCaveat: boolean;
  missingDate: boolean;
}

export interface ClaimEvidenceMatrixReport {
  totalClaims: number;
  verifiedCount: number;
  preprintOnlyCount: number;
  singleSourceCount: number;
  unsupportedCount: number;
  debatedCount: number;
  contradictionCount: number;
  rows: ClaimMatrixRow[];
  summaryFa: string;
}

export type HookPatternKind =
  | 'question'
  | 'contrarian_claim'
  | 'number_shock'
  | 'story_scene'
  | 'mystery_tease'
  | 'direct_promise';

export interface ClassifiedHookEntry {
  videoId: string;
  title: string;
  channel: string;
  pattern: HookPatternKind;
  hookSnippet: string;
  viewsPerSub: number | null;
  momentumScore: number | null;
}

export type CommentClusterKind =
  | 'questions'
  | 'objections_skepticism'
  | 'confusion_gaps'
  | 'requests';

export interface CommentClusterEntry {
  kind: CommentClusterKind;
  labelEn: string;
  labelFa: string;
  count: number;
  samples: string[];
}

export interface HookAndCommentClusterReport {
  analyzedVideosCount: number;
  hooks: ClassifiedHookEntry[];
  dominantHookPatterns: Array<{ pattern: HookPatternKind; count: number }>;
  totalCommentsScanned: number;
  commentClusters: CommentClusterEntry[];
  summaryFa: string;
}

export interface OverlappingEpisodeEntry {
  projectId: string;
  topic: string;
  overlapScore: number;
  sharedTerms: string[];
  recommendedTitles: string[];
  unfairAdvantageAngle: string;
}

export interface CrossEpisodeMemoryReport {
  pastEpisodesScanned: number;
  overlappingEpisodes: OverlappingEpisodeEntry[];
  overlapWarningsFa: string[];
  avoidRepeatingTitles: string[];
  previouslyBenchmarkedChannels: string[];
  previouslyUsedUrls: string[];
}

const PERSIAN_STRIP_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]+/g;

function cleanEnglishText(raw: string | undefined | null, maxLen = 220): string {
  if (!raw) return '';
  const cleaned = raw.replace(PERSIAN_STRIP_RE, ' ').replace(/\s+/g, ' ').trim();
  return cleaned.length > maxLen ? `${cleaned.slice(0, maxLen - 1).trim()}…` : cleaned;
}

function normalizeLookupKey(raw: string): string {
  return raw.trim().toLowerCase().replace(/\/+$/, '');
}

function isPreprintSource(src: ExternalWebSource): boolean {
  return classifyScientificWebSource(src).isPreprint;
}

function isPeerReviewedSource(src: ExternalWebSource): boolean {
  const cls = classifyScientificWebSource(src);
  if (cls.isPreprint) return false;
  if (cls.isInstitutionalPressRelease && !cls.hasJournalDoi) return false;
  return cls.peerReviewed || cls.normalizedSourceType === 'peer_reviewed';
}

function isInstitutionalSource(src: ExternalWebSource): boolean {
  const cls = classifyScientificWebSource(src);
  return cls.isInstitutional;
}

function canonicalUrlLookup(raw: string): string {
  const trimmed = raw.trim();
  if (!/^https?:\/\//i.test(trimmed)) return normalizeLookupKey(trimmed);
  try {
    const parsed = new URL(trimmed);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}`.toLowerCase();
  } catch {
    return normalizeLookupKey(trimmed);
  }
}

function buildSourceIndex(sources: readonly ExternalWebSource[]): Map<string, ExternalWebSource> {
  const index = new Map<string, ExternalWebSource>();
  for (const src of sources) {
    index.set(normalizeLookupKey(src.url), src);
    index.set(canonicalUrlLookup(src.url), src);
    if (src.canonicalUrl) {
      index.set(normalizeLookupKey(src.canonicalUrl), src);
      index.set(canonicalUrlLookup(src.canonicalUrl), src);
    }
    if (src.doi) index.set(normalizeLookupKey(src.doi), src);
    if (src.arxivId) index.set(normalizeLookupKey(src.arxivId), src);
  }
  return index;
}

function collectSnapshotIds(snapshot?: FourEngineResearchSnapshot): Set<string> {
  const ids = new Set<string>();
  if (!snapshot) return ids;
  const addPyRows = (rows: Array<Record<string, unknown>>, startIndex = 0) => {
    for (const [idx, row] of rows.entries()) {
      ids.add(`py_row_${startIndex + idx + 1}`);
      const vid =
        typeof row['Video ID'] === 'string'
          ? row['Video ID'].trim()
          : typeof row.videoId === 'string'
            ? row.videoId.trim()
            : typeof row.video_id === 'string'
              ? row.video_id.trim()
              : typeof row.id === 'string'
                ? row.id.trim()
                : '';
      if (vid) ids.add(vid);
    }
  };
  for (const r of snapshot.youtubeSearch?.records ?? []) {
    ids.add(r.videoId);
    ids.add(normalizeLookupKey(r.url));
  }
  for (const run of snapshot.youtubeSearch?.runs ?? []) {
    for (const r of run.records ?? []) {
      ids.add(r.videoId);
      ids.add(normalizeLookupKey(r.url));
    }
  }
  for (const r of snapshot.opportunityRadar?.records ?? []) {
    ids.add(r.videoId);
    ids.add(normalizeLookupKey(r.url));
  }
  for (const run of snapshot.opportunityRadar?.runs ?? []) {
    for (const r of run.records ?? []) {
      ids.add(r.videoId);
      ids.add(normalizeLookupKey(r.url));
    }
  }
  for (const ch of snapshot.channelAnalyzer?.channels ?? []) {
    ids.add(ch.channelId);
  }
  for (const run of snapshot.channelAnalyzer?.runs ?? []) {
    for (const ch of run.channels ?? []) {
      ids.add(ch.channelId);
    }
  }
  const topPy = snapshot.pythonScout?.records ?? [];
  addPyRows(topPy, 0);
  for (const run of snapshot.pythonScout?.runs ?? []) {
    addPyRows(run.records ?? [], topPy.length);
  }
  return ids;
}

const CONTRADICTION_NEGATION_RE =
  /\b(contradict|disput|refut|debunk|no evidence|failed to confirm|unlikely|ruled out|cannot explain|inconsistent|challenged|contested|conflict)\b/i;

/**
 * Maps every fact claim in `session.audit.factClaims` to its backing external-AI sources
 * and snapshot IDs, flagging weak support and internal contradictions.
 */
export function buildClaimEvidenceMatrix(
  session: ExternalResearchSession | null | undefined,
): ClaimEvidenceMatrixReport {
  const claims = session?.audit?.factClaims ?? [];
  const sources = session?.externalSources ?? [];
  const sourceIndex = buildSourceIndex(sources);
  const snapshotIds = collectSnapshotIds(session?.researchSnapshot);

  const rows: ClaimMatrixRow[] = [];
  let verifiedCount = 0;
  let preprintOnlyCount = 0;
  let singleSourceCount = 0;
  let unsupportedCount = 0;
  let debatedCount = 0;
  let contradictionCount = 0;

  // Group claim normalized stems to detect conflicting epistemic stances on similar claims
  const claimStances = claims.map((c) => ({
    raw: c,
    tokens: tokenizeMeaningful(c.claim),
    hasNegation: CONTRADICTION_NEGATION_RE.test(c.claim),
  }));

  for (const [idx, claim] of claims.entries()) {
    const matchedSources = new Map<string, ExternalWebSource>();
    let snapshotRefCount = 0;
    const unresolvedRefs: string[] = [];

    for (const ref of claim.evidenceRefs ?? []) {
      const key = normalizeLookupKey(ref);
      const urlKey = canonicalUrlLookup(ref);
      const src = sourceIndex.get(key) ?? sourceIndex.get(urlKey);
      if (src) {
        matchedSources.set(canonicalUrlLookup(src.url), src);
      } else if (snapshotIds.has(ref.trim()) || snapshotIds.has(key)) {
        snapshotRefCount += 1;
      } else if (ref.trim()) {
        unresolvedRefs.push(ref.trim());
      }
    }

    const srcList = [...matchedSources.values()];
    const peerReviewedCount = srcList.filter(isPeerReviewedSource).length;
    const preprintCount = srcList.filter(isPreprintSource).length;
    const institutionalCount = srcList.filter(
      (s) => !isPeerReviewedSource(s) && !isPreprintSource(s) && isInstitutionalSource(s),
    ).length;
    const newsOnlyCount = srcList.filter(
      (s) => !isPeerReviewedSource(s) && !isPreprintSource(s) && !isInstitutionalSource(s),
    ).length;

    const contradictions: string[] = [];
    const missingDate = srcList.length > 0 && srcList.every((s) => !s.publishedAt && !s.eventDate);
    const missingCaveat =
      !claim.caveats?.trim() &&
      (claim.epistemicStatus === 'hypothesis' ||
        claim.epistemicStatus === 'model_prediction' ||
        claim.epistemicStatus === 'speculation' ||
        (preprintCount > 0 && peerReviewedCount === 0));

    if (
      claim.epistemicStatus === 'measured' &&
      peerReviewedCount === 0 &&
      institutionalCount === 0 &&
      preprintCount > 0
    ) {
      contradictions.push('Marked "measured" but backed only by preprint source(s).');
    }
    if (
      claim.epistemicStatus === 'measured' &&
      peerReviewedCount === 0 &&
      institutionalCount === 0 &&
      preprintCount === 0 &&
      newsOnlyCount > 0
    ) {
      contradictions.push('Marked "measured" but backed only by secondary news source(s).');
    }
    if (
      claim.epistemicStatus === 'measured' &&
      srcList.some(
        (s) => s.epistemicStatus === 'hypothesis' || s.epistemicStatus === 'open_question',
      )
    ) {
      contradictions.push('Claim labeled "measured" conflicts with source epistemic status.');
    }
    if (srcList.some((s) => s.caveats && CONTRADICTION_NEGATION_RE.test(s.caveats))) {
      contradictions.push('Backing source caveat signals dispute, uncertainty, or contradiction.');
    }

    // Cross-claim tension check
    const cur = claimStances[idx];
    if (cur && cur.tokens.length >= 3) {
      for (const [otherIdx, other] of claimStances.entries()) {
        if (otherIdx === idx || other.tokens.length < 3) continue;
        const overlap = computeTokenJaccard(cur.tokens, other.tokens);
        if (overlap >= 0.45 && cur.hasNegation !== other.hasNegation) {
          contradictions.push('Conflicts in stance with another claim on overlapping terms.');
          break;
        }
        if (
          overlap >= 0.5 &&
          ((claim.epistemicStatus === 'measured' &&
            other.raw.epistemicStatus === 'open_question') ||
            (claim.epistemicStatus === 'measured' && other.raw.epistemicStatus === 'speculation'))
        ) {
          contradictions.push(
            `Status tension with another claim (${claim.epistemicStatus} vs ${other.raw.epistemicStatus}).`,
          );
          break;
        }
      }
    }

    let supportStatus: ClaimSupportStatus;
    if (contradictions.length > 0) {
      supportStatus = 'debated';
      debatedCount += 1;
      contradictionCount += contradictions.length;
    } else if (srcList.length === 0 && snapshotRefCount === 0) {
      supportStatus = 'unsupported';
      unsupportedCount += 1;
    } else if (preprintCount > 0 && peerReviewedCount === 0 && institutionalCount === 0) {
      supportStatus = 'preprint_only';
      preprintOnlyCount += 1;
    } else if (
      peerReviewedCount >= 2 ||
      (peerReviewedCount >= 1 && institutionalCount >= 1) ||
      institutionalCount >= 2
    ) {
      supportStatus = 'verified';
      verifiedCount += 1;
    } else if (srcList.length === 1 && peerReviewedCount + institutionalCount === 0) {
      supportStatus = 'single_source';
      singleSourceCount += 1;
    } else if (peerReviewedCount >= 1 || institutionalCount >= 1) {
      supportStatus = srcList.length >= 2 ? 'verified' : 'single_source';
      if (supportStatus === 'verified') verifiedCount += 1;
      else singleSourceCount += 1;
    } else {
      supportStatus = 'single_source';
      singleSourceCount += 1;
    }

    rows.push({
      claim: claim.claim,
      epistemicStatus: claim.epistemicStatus,
      supportStatus,
      matchedSourceCount: srcList.length,
      peerReviewedCount,
      preprintCount,
      institutionalCount,
      newsOnlyCount,
      snapshotRefCount,
      unresolvedRefs,
      contradictions,
      missingCaveat,
      missingDate,
    });
  }

  const summaryFa =
    rows.length === 0
      ? 'هنوز ادعای علمی (factClaims) وارد نشده است.'
      : `ماتریس ادعاها: ${verifiedCount} تأییدشده، ${singleSourceCount} تک‌منبع، ${preprintOnlyCount} فقط پری‌پرینت، ${unsupportedCount} بدون پشتوانه، ${debatedCount} نیازمند احتیاط/دارای تناقض.`;

  return {
    totalClaims: rows.length,
    verifiedCount,
    preprintOnlyCount,
    singleSourceCount,
    unsupportedCount,
    debatedCount,
    contradictionCount,
    rows,
    summaryFa,
  };
}

function classifyOpeningHook(rawHook: string): HookPatternKind {
  const text = rawHook.trim();
  const lower = text.toLowerCase();
  if (
    /^(what if|why|how|did you|have you|could|is |are |do |does |can )/.test(lower) ||
    /\?/.test(text.slice(0, 180))
  ) {
    return 'question';
  }
  if (
    /\b(wrong|lied|myth|actually|never|opposite|mistake|everyone thinks|not what|doesn't|isn't)\b/i.test(
      text,
    )
  ) {
    return 'contrarian_claim';
  }
  if (
    /\b\d+(?:[.,]\d+)?\s*(%|billion|million|thousand|years?|light[\s-]?years?|km|miles|x|times)\b/i.test(
      text,
    )
  ) {
    return 'number_shock';
  }
  if (
    /\b(secret|hidden|mystery|nobody|unexplained|strange|weird|bizarre|discovered|wait until)\b/i.test(
      text,
    )
  ) {
    return 'mystery_tease';
  }
  if (
    /\b(imagine|picture this|in \d{4}|on a |years ago|right now|deep inside|far beyond)\b/i.test(
      text,
    )
  ) {
    return 'story_scene';
  }
  return 'direct_promise';
}

const COMMENT_PATTERNS: ReadonlyArray<{
  kind: CommentClusterKind;
  labelEn: string;
  labelFa: string;
  regex: RegExp;
}> = [
  {
    kind: 'questions',
    labelEn: 'Viewer Questions',
    labelFa: 'سوالات مخاطبان',
    regex: /\?|^(?:why|how|what|when|where|does|did|is|are|can|could|would|should)\b/i,
  },
  {
    kind: 'objections_skepticism',
    labelEn: 'Objections & Skepticism',
    labelFa: 'اعتراض و تردید علمی',
    regex:
      /\b(fake|wrong|clickbait|nonsense|disagree|source\??|proof\??|actually|misleading|incorrect|myth|doubt|skeptic|not true|cgi|ai slop)\b/i,
  },
  {
    kind: 'confusion_gaps',
    labelEn: 'Confusion & Missing Context',
    labelFa: 'ابهام و خلأ توضیح',
    regex:
      /\b(confus\w*|didn't understand|don't understand|lost me|what does .* mean|hard to follow|too fast|skip|missed|explain|clarify)\b/i,
  },
  {
    kind: 'requests',
    labelEn: 'Topic & Follow-up Requests',
    labelFa: 'درخواست موضوع بعدی',
    regex:
      /\b(please make|make a video|next video|part 2|do a video|cover |can you talk about|would love to see|follow[- ]?up)\b/i,
  },
];

/**
 * Purely analyzes existing `snapshot.videoIntelligence` (captions/hooks/comments)
 * and pairs hooks with `opportunityRadar` metrics. ZERO new engines or network fetches.
 */
export function clusterHookAndCommentGaps(
  snapshot: FourEngineResearchSnapshot | null | undefined,
): HookAndCommentClusterReport {
  const intel = snapshot?.videoIntelligence?.records ?? [];
  const radarById = new Map<string, { viewsPerSub: number | null; momentumScore: number | null }>();
  for (const r of snapshot?.opportunityRadar?.records ?? []) {
    radarById.set(r.videoId, {
      viewsPerSub: r.viewsPerSub,
      momentumScore: r.momentumScore,
    });
  }

  const hooks: ClassifiedHookEntry[] = [];
  const patternCounts = new Map<HookPatternKind, number>();
  const clusterBuckets = new Map<CommentClusterKind, string[]>();
  const seenComments = new Set<string>();
  let totalCommentsScanned = 0;

  for (const item of intel) {
    if (!item || typeof item !== 'object') continue;
    const hookText = (item.openingHook ?? item.transcriptExcerpt ?? '').trim();
    if (hookText.length >= 16) {
      const pattern = classifyOpeningHook(hookText);
      patternCounts.set(pattern, (patternCounts.get(pattern) ?? 0) + 1);
      const radar = radarById.get(item.videoId);
      hooks.push({
        videoId: item.videoId,
        title: item.title,
        channel: item.channel,
        pattern,
        hookSnippet: hookText.slice(0, 180),
        viewsPerSub: radar?.viewsPerSub ?? null,
        momentumScore: radar?.momentumScore ?? null,
      });
    }

    for (const rawComment of item.topComments ?? []) {
      const comment = rawComment.replace(/\s+/g, ' ').trim();
      if (comment.length < 10) continue;
      const dedupeKey = comment.toLowerCase().slice(0, 90);
      if (seenComments.has(dedupeKey)) continue;
      seenComments.add(dedupeKey);
      totalCommentsScanned += 1;

      for (const spec of COMMENT_PATTERNS) {
        if (spec.regex.test(comment)) {
          const list = clusterBuckets.get(spec.kind) ?? [];
          list.push(comment.slice(0, 200));
          clusterBuckets.set(spec.kind, list);
        }
      }
    }
  }

  const dominantHookPatterns = [...patternCounts.entries()]
    .map(([pattern, count]) => ({ pattern, count }))
    .sort((a, b) => b.count - a.count);

  const commentClusters: CommentClusterEntry[] = COMMENT_PATTERNS.map((spec) => {
    const list = clusterBuckets.get(spec.kind) ?? [];
    return {
      kind: spec.kind,
      labelEn: spec.labelEn,
      labelFa: spec.labelFa,
      count: list.length,
      samples: list.slice(0, 5),
    };
  }).filter((c) => c.count > 0);

  const highSignalComments = commentClusters.reduce((acc, c) => acc + c.count, 0);
  const summaryFa =
    intel.length === 0
      ? 'داده هوک/کامنت از موتورهای فعلی هنوز ثبت نشده است.'
      : `${hooks.length} الگوی هوک و ${highSignalComments} سیگنال از ${totalCommentsScanned} کامنت واقعی استخراج شد.`;

  return {
    analyzedVideosCount: intel.length,
    hooks: hooks.sort((a, b) => (b.viewsPerSub ?? -1) - (a.viewsPerSub ?? -1)),
    dominantHookPatterns,
    totalCommentsScanned,
    commentClusters,
    summaryFa,
  };
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'about',
  'into',
  'your',
  'what',
  'why',
  'how',
  'when',
  'where',
  'does',
  'have',
  'will',
  'can',
  'not',
  'are',
  'was',
  'were',
  'been',
  'their',
  'there',
  'they',
  'more',
  'than',
  'most',
  'very',
  'just',
  'like',
  'could',
  'would',
  'should',
  'space',
  'video',
  'youtube',
  'episode',
  'در',
  'به',
  'از',
  'که',
  'این',
  'آن',
  'با',
  'برای',
  'یک',
  'را',
  'و',
  'یا',
  'است',
  'هست',
  'چرا',
  'چگونه',
  'درباره',
]);

function tokenizeMeaningful(text: string): string[] {
  if (!text) return [];
  const raw = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/);
  const out = new Set<string>();
  for (const token of raw) {
    if (token.length < 3) continue;
    if (STOP_WORDS.has(token)) continue;
    out.add(token);
  }
  return [...out];
}

function computeTokenJaccard(a: readonly string[], b: readonly string[]): number {
  if (a.length === 0 || b.length === 0) return 0;
  const setA = new Set(a);
  const setB = new Set(b);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  const union = setA.size + setB.size - shared;
  return union > 0 ? shared / union : 0;
}

/**
 * Pure cross-episode long-term channel memory scanner over OTHER projects in
 * `useResearch.getState().researchSessionsByProject`. Zero internal news or network calls.
 */
export function buildCrossEpisodeMemory(params: {
  currentProjectId: string;
  currentTopic: string;
  allSessions: Record<string, ExternalResearchSession | undefined> | null | undefined;
}): CrossEpisodeMemoryReport {
  const entries: Array<[string, ExternalResearchSession]> = [];
  for (const [pid, sess] of Object.entries(params.allSessions ?? {})) {
    if (pid !== params.currentProjectId && sess && sess.topic?.trim()) {
      entries.push([pid, sess]);
    }
  }

  const currentTokens = tokenizeMeaningful(params.currentTopic);
  const overlappingEpisodes: OverlappingEpisodeEntry[] = [];
  const overlapWarningsFa: string[] = [];
  const avoidRepeatingTitles: string[] = [];
  const channelSet = new Set<string>();
  const urlSet = new Set<string>();

  for (const [projectId, sess] of entries) {
    const titles = sess.audit?.episodeBrief?.recommendedTitles ?? [];
    for (const t of titles.slice(0, 2)) {
      if (t.trim() && avoidRepeatingTitles.length < 12) {
        avoidRepeatingTitles.push(t.trim());
      }
    }
    for (const ch of sess.audit?.acceptedChannels ?? []) {
      if (ch.title?.trim()) channelSet.add(ch.title.trim());
      else if (ch.channelId?.trim()) channelSet.add(ch.channelId.trim());
    }
    for (const src of sess.externalSources ?? []) {
      if (src.url?.trim()) urlSet.add(src.url.trim());
    }

    const combinedPastText = [
      sess.topic,
      sess.audit?.episodeBrief?.unfairAdvantageAngle ?? '',
      ...titles.slice(0, 3),
    ].join(' ');
    const pastTokens = tokenizeMeaningful(combinedPastText);
    const sharedTerms = currentTokens.filter((t) => pastTokens.includes(t));
    const jaccard = computeTokenJaccard(currentTokens, tokenizeMeaningful(sess.topic));
    const overlapScore = Math.min(
      100,
      Math.round(Math.max(jaccard * 100, sharedTerms.length * 22)),
    );

    if (sharedTerms.length >= 2 || overlapScore >= 40) {
      overlappingEpisodes.push({
        projectId,
        topic: sess.topic,
        overlapScore,
        sharedTerms: sharedTerms.slice(0, 6),
        recommendedTitles: titles.slice(0, 3),
        unfairAdvantageAngle: sess.audit?.episodeBrief?.unfairAdvantageAngle ?? '',
      });
    }
  }

  overlappingEpisodes.sort((a, b) => b.overlapScore - a.overlapScore);

  for (const ep of overlappingEpisodes.slice(0, 3)) {
    overlapWarningsFa.push(
      `هم‌پوشانی ${ep.overlapScore}٪ با اپیزود قبلی «${ep.topic}» (${ep.sharedTerms.join('، ')}). زاویه و هوک تکراری نسازید.`,
    );
  }

  return {
    pastEpisodesScanned: entries.length,
    overlappingEpisodes: overlappingEpisodes.slice(0, 6),
    overlapWarningsFa,
    avoidRepeatingTitles,
    previouslyBenchmarkedChannels: [...channelSet].slice(0, 12),
    previouslyUsedUrls: [...urlSet].slice(0, 20),
  };
}

/**
 * Extracts structured negative constraints from Stage B `rejectedItems` so Stage C
 * and later AI rounds never repeat already-rejected noise videos/channels/sources.
 */
export function buildNegativeConstraintsFromAudit(
  audit: ResearchCurationAudit | null | undefined,
  existing: readonly NegativeConstraintEntry[] = [],
  maxItems = 30,
): NegativeConstraintEntry[] {
  const out: NegativeConstraintEntry[] = [];
  const seen = new Set<string>();

  const pushEntry = (entry: NegativeConstraintEntry) => {
    const id = entry.recordId.trim();
    if (!id) return;
    const key = `${entry.engineId}:${id.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      engineId: entry.engineId,
      recordId: id,
      ...(entry.label?.trim() ? { label: entry.label.trim().slice(0, 120) } : {}),
      ...(entry.reason?.trim() ? { reason: entry.reason.trim().slice(0, 180) } : {}),
    });
  };

  for (const prev of existing) pushEntry(prev);
  for (const item of audit?.rejectedItems ?? []) {
    pushEntry({
      engineId: item.tab,
      recordId: item.idOrHandle || item.label,
      label: item.label,
      reason: item.reason,
    });
  }

  return out.slice(0, maxItems);
}

/**
 * Computes a concise Import Diff & Health Report after importing Stage A/B/C responses.
 */
export function computeResearchImportDiff(params: {
  stage: ExternalPackageStage;
  prevSession: ExternalResearchSession | null | undefined;
  nextSession: ExternalResearchSession;
  invalidRefsRejected: number;
  negativeConstraintsAdded?: number;
  importedAt?: string;
}): ResearchImportDiffReport {
  const prevSnap = params.prevSession?.researchSnapshot;
  const nextSnap = params.nextSession.researchSnapshot;

  const prevYt = prevSnap?.youtubeSearch.records.length ?? 0;
  const nextYt = nextSnap?.youtubeSearch.records.length ?? 0;
  const prevRadar = prevSnap?.opportunityRadar.records.length ?? 0;
  const nextRadar = nextSnap?.opportunityRadar.records.length ?? 0;
  const prevPy = prevSnap?.pythonScout.records.length ?? 0;
  const nextPy = nextSnap?.pythonScout.records.length ?? 0;
  const prevCh = prevSnap?.channelAnalyzer.channels.length ?? 0;
  const nextCh = nextSnap?.channelAnalyzer.channels.length ?? 0;

  const newYoutubeRecords = Math.max(0, nextYt - prevYt);
  const newRadarRecords = Math.max(0, nextRadar - prevRadar);
  const newPythonRecords = Math.max(0, nextPy - prevPy);
  const newChannelRecords = Math.max(0, nextCh - prevCh);
  const newRecordsTotal =
    newYoutubeRecords + newRadarRecords + newPythonRecords + newChannelRecords;

  const prevUrls = new Set(
    (params.prevSession?.externalSources ?? []).map((s) => canonicalUrlLookup(s.url)),
  );
  const nextSources = params.nextSession.externalSources ?? [];
  const newExternalSources = nextSources.filter(
    (s) => !prevUrls.has(canonicalUrlLookup(s.url)),
  ).length;
  const peerReviewedSourcesCount = nextSources.filter(isPeerReviewedSource).length;
  const preprintSourcesCount = nextSources.filter(isPreprintSource).length;

  const prevGaps = params.prevSession?.completenessGate?.gaps.length ?? 0;
  const nextGaps = params.nextSession.completenessGate?.gaps.length ?? 0;
  const gapsClosed = Math.max(0, prevGaps - nextGaps);
  const gapsRemaining = nextGaps;

  const allEngines: EngineId[] = [
    'youtubeSearch',
    'opportunityRadar',
    'pythonScout',
    'channelAnalyzer',
  ];
  const engineCounts: Record<EngineId, number> = {
    youtubeSearch: nextYt,
    opportunityRadar: nextRadar,
    pythonScout: nextPy,
    channelAnalyzer: nextCh,
  };
  const enginesWithData = allEngines.filter((id) => engineCounts[id] > 0);
  const enginesWithoutData = allEngines.filter((id) => engineCounts[id] === 0);
  const negAdded = params.negativeConstraintsAdded ?? 0;

  const stageLabel =
    params.stage === 'discovery'
      ? 'مرحله ۱'
      : params.stage === 'curation'
        ? 'مرحله ۳'
        : params.stage === 'followup'
          ? 'مرحله ۴'
          : 'ممیزی اسکریپت';

  const summaryFa = `${stageLabel}: +${newRecordsTotal} رکورد، +${newExternalSources} منبع علمی (${peerReviewedSourcesCount} داوری‌شده، ${preprintSourcesCount} پری‌پرینت)، ${params.invalidRefsRejected} ارجاع نامعتبر ردشده، ${negAdded} محدودیت منفی جدید.`;

  return {
    stage: params.stage,
    importedAt: params.importedAt ?? new Date().toISOString(),
    newRecordsTotal,
    newYoutubeRecords,
    newRadarRecords,
    newPythonRecords,
    newChannelRecords,
    newExternalSources,
    peerReviewedSourcesCount,
    preprintSourcesCount,
    invalidRefsRejected: params.invalidRefsRejected,
    gapsClosed,
    gapsRemaining,
    enginesWithData,
    enginesWithoutData,
    negativeConstraintsAdded: negAdded,
    summaryFa,
  };
}

// ---------- Concise English-Only Package Formatters ----------

export function formatClaimEvidenceMatrixForPackage(
  report: ClaimEvidenceMatrixReport | null | undefined,
): string {
  if (!report || report.totalClaims === 0) return '';
  const lines: string[] = [
    '## Claim-Evidence Matrix & Contradiction Check (Pre-Computed Locally)',
    `- Summary: total=${report.totalClaims}, verified=${report.verifiedCount}, single_source=${report.singleSourceCount}, preprint_only=${report.preprintOnlyCount}, unsupported=${report.unsupportedCount}, debated=${report.debatedCount}, contradictions=${report.contradictionCount}`,
  ];
  const flagged = report.rows
    .filter(
      (r) =>
        r.supportStatus === 'debated' ||
        r.supportStatus === 'unsupported' ||
        r.supportStatus === 'preprint_only' ||
        r.unresolvedRefs.length > 0,
    )
    .slice(0, 10);
  for (const row of flagged) {
    const notes: string[] = [];
    if (row.contradictions.length > 0) notes.push(`CONTRADICTION: ${row.contradictions.join(' ')}`);
    if (row.unresolvedRefs.length > 0)
      notes.push(`UNRESOLVED_REFS: ${row.unresolvedRefs.join(', ')}`);
    if (row.missingCaveat) notes.push('MISSING_CAVEAT');
    if (row.missingDate) notes.push('MISSING_DATE');
    lines.push(
      `- [${row.supportStatus.toUpperCase()} | declared=${row.epistemicStatus}] "${cleanEnglishText(row.claim, 180)}"${notes.length > 0 ? ` — ${cleanEnglishText(notes.join(' | '), 220)}` : ''}`,
    );
  }
  return lines.join('\n');
}

export function formatHookCommentClustersForPackage(
  report: HookAndCommentClusterReport | null | undefined,
): string {
  if (!report || (report.hooks.length === 0 && report.commentClusters.length === 0)) return '';
  const lines: string[] = [
    '## Competitor Hook Patterns & Real Viewer Comment Gaps (From Existing 4-Engine Data)',
  ];
  if (report.dominantHookPatterns.length > 0) {
    lines.push(
      `- Dominant Hook Patterns: ${report.dominantHookPatterns
        .map((p) => `${p.pattern} (${p.count})`)
        .join(', ')}`,
    );
  }
  for (const h of report.hooks.slice(0, 4)) {
    const metric = h.viewsPerSub !== null ? ` [viewsPerSub=${h.viewsPerSub}]` : '';
    lines.push(
      `- Hook [${h.pattern}]${metric} "${cleanEnglishText(h.title, 90)}": "${cleanEnglishText(h.hookSnippet, 140)}"`,
    );
  }
  for (const cluster of report.commentClusters) {
    lines.push(
      `- Comment Cluster **${cluster.labelEn}** (${cluster.count}): ${cluster.samples
        .slice(0, 3)
        .map((s) => `"${cleanEnglishText(s, 120)}"`)
        .join(' | ')}`,
    );
  }
  return lines.join('\n');
}

export function formatCrossEpisodeMemoryForPackage(
  memory: CrossEpisodeMemoryReport | null | undefined,
): string {
  if (!memory || memory.pastEpisodesScanned === 0) return '';
  if (
    memory.overlappingEpisodes.length === 0 &&
    memory.avoidRepeatingTitles.length === 0 &&
    memory.previouslyBenchmarkedChannels.length === 0
  ) {
    return '';
  }
  const lines: string[] = [
    '## Cross-Episode Channel Memory (Avoid Repetition & Inauthentic Content Risk)',
    `- Past episodes scanned locally: ${memory.pastEpisodesScanned}`,
  ];
  if (memory.overlappingEpisodes.length > 0) {
    lines.push('- Overlapping past episodes (DO NOT reuse their core angle or hook):');
    for (const ep of memory.overlappingEpisodes.slice(0, 4)) {
      const epTopic = cleanEnglishText(ep.topic, 100) || `project-${ep.projectId.slice(-6)}`;
      const shared = ep.sharedTerms
        .map((t) => cleanEnglishText(t, 40))
        .filter(Boolean)
        .join(', ');
      const angle = cleanEnglishText(ep.unfairAdvantageAngle, 120);
      lines.push(
        `  - "${epTopic}" (overlap=${ep.overlapScore}%${shared ? `, shared: ${shared}` : ''})${angle ? ` — prior angle: "${angle}"` : ''}`,
      );
    }
  }
  if (memory.avoidRepeatingTitles.length > 0) {
    const cleanTitles = memory.avoidRepeatingTitles
      .map((t) => cleanEnglishText(t, 80))
      .filter(Boolean)
      .slice(0, 6);
    if (cleanTitles.length > 0) {
      lines.push(
        `- Prior episode titles to differentiate from: ${cleanTitles.map((t) => `"${t}"`).join(' | ')}`,
      );
    }
  }
  if (memory.previouslyBenchmarkedChannels.length > 0) {
    const cleanChannels = memory.previouslyBenchmarkedChannels
      .map((c) => cleanEnglishText(c, 50))
      .filter(Boolean)
      .slice(0, 8);
    if (cleanChannels.length > 0) {
      lines.push(
        `- Previously benchmarked channels (seek fresh competitors too): ${cleanChannels.join(', ')}`,
      );
    }
  }
  return lines.join('\n');
}

export function formatNegativeConstraintsForPackage(
  constraints: readonly NegativeConstraintEntry[] | null | undefined,
): string {
  if (!constraints || constraints.length === 0) return '';
  const lines: string[] = [
    '## Negative Constraints (Rejected in Prior Rounds — Do NOT Repeat)',
    '- Do NOT re-select, re-query, or rely on any rejected video/channel/source below:',
  ];
  for (const item of constraints.slice(0, 20)) {
    const label = cleanEnglishText(item.label, 80);
    const reason = cleanEnglishText(item.reason, 120);
    lines.push(
      `- [${item.engineId}] \`${cleanEnglishText(item.recordId, 60)}\`${label ? ` "${label}"` : ''}${reason ? ` — rejected because: ${reason}` : ''}`,
    );
  }
  return lines.join('\n');
}
