import {
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  buildSharedExactConstraintsText,
  type CosyVoiceInstructionCode,
  type ProductionLevelId,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from './channel-blueprint';

/**
 * Stateless Gemini context builders: re-sent on EVERY orchestration turn so Gemini
 * never drifts from MOHSEN SCOUT's Channel Identity V2.1, 4-engine schemas, or quality policy.
 */

export function buildGeminiChannelContext(params: {
  pillar: ResolvedChannelPillarId;
  narrativeMode: ResolvedNarrativeModeId;
  productionLevel: ProductionLevelId;
  voiceCard?: string;
}): string {
  const identityMaster = buildOptimizedChannelIdentityMasterText({
    pillar: params.pillar,
    narrativeMode: params.narrativeMode,
    productionLevel: params.productionLevel,
  });
  const voiceBlock = params.voiceCard?.trim()
    ? `\n\nCREATOR VOICE CARD:\n${params.voiceCard.trim()}`
    : '';

  return `${identityMaster}${voiceBlock}`;
}

export function buildGeminiTabsCatalog(
  isAndroid: boolean,
  options?: { hasYouTubeApiKey?: boolean; compact?: boolean },
): string {
  const ytKeyNote =
    options?.hasYouTubeApiKey === false
      ? 'WARNING: YouTube Data API key is currently MISSING — YouTube Search, Opportunity Radar, and Channel Analyzer calls may fail unless cached or skipped.'
      : 'YouTube Data API key is available inside the native tool runner (never ask for or echo API keys).';
  const compact = Boolean(options?.compact);
  return [
    '# AVAILABLE RESEARCH DIRECTOR TOOLS (FOUR INTERNAL ENGINES + VIDEO INTELLIGENCE + LIVE WEB SEARCH)',
    `RUNTIME ENVIRONMENT: platform=${isAndroid ? 'android' : 'web_or_ios'} | ${ytKeyNote}`,
    'PRIMARY MISSION: Hunt for VIRAL, high-velocity, breakout-proven space-science videos, channels, and trending scientific discoveries — NOT generic textbook summaries.',
    'STRICT SOURCE RULE: App Space News & YouTube News tabs are PERMANENTLY EXCLUDED (`acceptedNews: []`, `acceptedYouTubeUpdates: []`).',
    '',
    '## ENGINE 1: YouTube Search (`search_youtube_videos`)',
    '- Purpose: Query-driven supply, framing, duration, view/subscriber metrics, and title competition across space-science explainers (use this instead of searching YouTube manually via web search).',
    '- Parameters:',
    '  - `query`: disambiguated English search string (MUST include space/astronomy terms so homonyms like "Sun", "Nova", "Horizon", "Titan", "Mars" stay in astrophysics).',
    '  - `order`: "relevance" | "date" | "viewCount" | "rating"',
    '  - `duration`: "any" | "short" | "medium" | "long" ("medium" or "long" for deep-dives; "short" for Shorts)',
    '  - `days`: 0..730 (e.g. 7 | 30 | 90 | 365; 0 = all time)',
    '  - `count`: 1..50 (default 30)',
    '  - `language`: "en" | "fa" (optional; omit for any language)',
    '  - `region`: "US" | "GB" | "DE" | "JP" | "IR" (optional; omit for global)',
    '  - `definition`: "any" | "high" | `caption`: "any" | "closedCaption" | `eventType`: "any" | "live" | "upcoming"',
    compact
      ? '- Returned fields: `videoId`, `title`, `url`, `channel`, `channelId`, `views`, `likes`, `comments`, `subscribers`, `viewsPerDay`, `engagementRatePct`, `publishedAt`, `duration`, `relevanceRank`.'
      : '- Returned fields: `videoId`, `title`, `url`, `channel`, `channelId`, `views`, `likes`, `comments`, `subscribers`, `viewsPerDay`, `engagementRatePct`, `publishedAt`, `duration`, `relevanceRank`, `query`, `retrievedAt`.',
    '',
    '## ENGINE 2: Opportunity Radar (`run_opportunity_radar`) — HIGHEST-VALUE OpenOutlier Breakout Engine',
    '- Purpose: Crown-jewel outlier engine that uncovers high-momentum, fast-growing breakout videos relative to EACH run\'s own sample baseline (data unavailable via ordinary web search).',
    '- Parameters: `query`, `order` ("relevance"|"date"|"viewCount"), `duration`, `days` (0..730), `count` (1..50, default 30), `language` ("en"|"fa"), `region` ("US"|"GB"|"DE"|"JP"|"IR").',
    '- OpenOutlier metrics preserved verbatim per run: `views`, `subscribers`, `viewsPerSub`, `viewsPerDay`, `momentumScore` (unbounded OpenOutlier score), `band` (`fire` | `hot` | `warm`), `relativeToMedian` (x baseline), `baselineKind`, `engagementRatePct`, `durationSeconds`, `contentType`, `titleFormat`, `scoreReasons`, `sampleConfidence`, plus independent run baseline (`medianViews`, `medianViewsPerDay`, `avgEngagementPct`, `marketSignal`).',
    '- CRITICAL: Never fabricate or recalculate `momentumScore` or `band` for external videos outside Opportunity Radar.',
    '',
    `## ENGINE 3: Python Scout (\`run_python_scout\`) — ${isAndroid ? 'AVAILABLE on this Android device (Chaquopy native Python)' : 'UNAVAILABLE on Web/iOS (returns status="skipped" cleanly; do not retry)'}`,
    '- Purpose: Local Android Python multi-metric YouTube breakout scraper (categorized Excel workbook leaderboard with peer-relative metrics & custom computed columns).',
    '- Parameters: `topic`, `since` ("any"|"hour"|"today"|"week"|"month"|"year"), `length` ("any"|"short"|"medium"|"long"), `sort` ("breakout"|"momentum"|"views"|"engagement"|"likes"|"recent"), `maxResults` (1..50, default 30).',
    compact
      ? '- Preserves `scout.py` columns: `Video ID`, `Title`, `Creator`, `Views`, `Subscribers`, `Views / Day`, `Views / Subscriber`, `Views / Peer Median`, `Engagement %`, `Momentum Score`, `Score Reasons`, `Top Comment` + custom columns.'
      : '- Preserves ALL `scout.py` columns verbatim (`Video ID`, `Title`, `Creator`, `Views`, `Subscribers`, `Views / Day`, `Views / Subscriber`, `Views / Peer Median`, `Engagement %`, `Momentum Score`, `Score Reasons`, `Top Comment`, plus custom columns), `warnings`, `quota`, `workbookFileName`.',
    '',
    '## ENGINE 4: Channel Analyzer (`analyze_youtube_channel`)',
    '- Strategy: Use `strategy: "discover_from_engines"` by default (Pass-1 immediately extracts real `UC...` creators discovered by Search/Radar/Python — including emerging <5k breakout science channels — preventing hallucinated channel IDs) or `strategy: "explicit"` with 1–3 verified `UC...` / `@handle` targets.',
    compact
      ? '- Returned metrics: `subscriberCount`, `medianViews`, `uploadsPerMonth`, `durationSplit`, `bestTimes`, `winningTitleWords`, `titlePatterns`, `titlePhrases`, `topTags`, `topOutliers[]` (with `viewsPerDay`, `outlierScore`, `peerOutlierScore`, `momentumScore`, `band`).'
      : '- Returned full metrics: `subscriberCount`, `medianViews`, `meanViews`, `uploadsPerMonth`, `sampleSize`, `sampleConfidence`, `viewsSkew`, `consistencyCV`, `durationSplit`, `bestTimes`, `winningTitleWords`, `titlePatterns`, `titlePhrases`, `topTags`, and `topOutliers[]` (`views`, `likes`, `comments`, `viewsPerDay`, `outlierScore`, `peerOutlierScore`, `momentumScore`, `band`, `contentType`, `duration`, `titleFormat`).',
    '',
    '## HELPER TOOL: Strategic Video Intelligence (`fetch_video_intelligence`)',
    '- Purpose: Inspect up to 3 benchmark video IDs for opening hook, chapters, top audience comments, spoken transcript excerpt, and description (`transcriptSource: "captions"` vs `"none"` — NEVER treat descriptions as transcripts).',
    '',
    '## EXTERNAL VIDEO DISCOVERY & SCIENTIFIC WEB RESEARCH RULES',
    '- External YouTube URLs found in live web research go ONLY in `externalVideoCandidates` (never with fabricated `momentumScore`/`band`).',
    '- NEVER treat any YouTube video URL as a peer-reviewed scientific paper or primary scientific source.',
    '- Earlier runs stay preserved independently — explore complementary queries rather than repeating identical parameters.',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildGeminiQualityPolicy(): string {
  return [
    '# STRICT CHANNEL-IDENTITY RELEVANCE & EVIDENCE INTEGRITY POLICY',
    '1. Relevance is defined STRICTLY by Channel Identity V2.1 above: real space science, astronomy, astrophysics, planetary science, cosmology, astrobiology (evidence-led), and space exploration missions/telescopes.',
    '2. REJECT ANY item whose core subject is outside space science — regardless of matching keywords or homonyms! Examples of unrelated noise to reject and log in `rejectedItems`:',
    '   - Music, songs, lyrics, music videos, soundtracks, ambient sleep music',
    '   - Visual art/paintings/drawings/decor/wallpapers/tattoos sharing a cosmic name',
    '   - Cities, hotels, restaurants, streets, brands, skincare, solar panels, or commercial products sharing words like "Sun", "Solar", "Mercury", "Mars", "Titan", "Nova", "Eclipse", "Horizon", "Galaxy"',
    '   - Movies, TV shows, anime, comic lore, video games, sci-fi fiction, reactions, prank/vlog clips',
    '   - Astrology, horoscopes, tarot, pseudoscience, conspiracy/alien-proof sensationalism, mass-template clickbait',
    '3. Evaluate Channel Analyzer targets strictly by evidence — NEVER reject a channel solely because it has fewer than 5,000 subscribers or median views. Small space-science channels remain eligible for emerging creator discovery, unusual topic selection, unique explanations, and video-level breakout research. Judge by: (a) topic/channel relevance to Channel Identity V2.1, (b) scientific credibility, (c) video-level outlier performance relative to the channel baseline, (d) upload consistency, and (e) sample size/confidence. Distinguish relevance, strategic significance, and channel size rather than treating small channels as automatic major competitors.',
    '4. Separate peer-reviewed journal papers (`peerReviewed: true`, e.g., Nature, Science, ApJ, MNRAS, A&A), institutional releases (NASA, ESA, JPL, STScI, ESO, CERN), and preprints (`isPreprint: true`, `peerReviewed: false`, e.g., arXiv).',
    '5. Never fabricate URLs, subscriber counts, view counts, `momentumScore`, paper DOIs, or quotes. Keep unknown numeric fields strictly `null`. Only cite URLs explicitly present in tool results or Google Search grounding metadata.',
  ].join('\n');
}

/**
 * LOCAL-ONLY helper retained for legacy/contract inspection.
 * NON-NEGOTIABLE ARCHITECTURE RULE: NEVER pass this output to ANY Gemini API call
 * (Research Director, synthesis, retries, fallbacks, or script audit).
 * The full CosyVoice 3 A–Q master belongs exclusively in the locally compiled
 * final production prompt (`buildProjectPrompt` / `buildChannelAndCosyVoiceBlock`).
 */
export function buildGeminiCosyVoiceContext(
  _codes: readonly CosyVoiceInstructionCode[] = [],
): string {
  return [
    buildOptimizedCosyVoiceMasterText(),
    '',
    '# EXACT 2-FILE FINAL DELIVERY CONTRACT (ZERO CHAT DUPLICATION)',
    '- The external LLM MUST attach EXACTLY TWO downloadable UTF-8 `.txt` files (do NOT echo full scripts inline in chat):',
    '  1. `cosyvoice_production_script.txt` — Master Production File with this exact 3-part layout:',
    '     - **TOP (Packaging & Recommendations):** Winning Title + 2 A/B Alternates (<60 chars, keyword in first 3–5 words), Thumbnail Visual + 2–4 Word Overlay (zero overlap with Title), 0–5s Spoken Hook, and concise AI recommendations.',
    '     - **BODY (Timed Script + CosyVoice A–Q):** Complete `00:00`-to-end sections. Each section pairs `[00:00–00:35] | Section: ... | Code: [COSYVOICE X] | Speaker: Mohsen | Speed: 1.00x`, the FULL verbatim `Instruction:` copied from codes `A`–`Q` above (chosen autonomously by the AI), and `Text to synthesize:` matching File 2 verbatim.',
    '     - **BOTTOM (2025/2026 SEO Package):** Natural 200–250 word Description (primary keyword in first 100–150 chars, source/license/ESA-Webb credit reminder, `00:00` Chapters), 3–5 focused Tags only, and 3–5 Hashtags max (never >60).',
    '  2. `clean_tts_script.txt` — Raw Spoken English Narration ONLY for in-app `Test AI`:',
    '     - PURE spoken English prose ONLY: ZERO timestamps, ZERO titles, ZERO thumbnails, ZERO descriptions, ZERO tags/hashtags, ZERO markdown headers (`#`, `**`), ZERO URLs, ZERO `[COSYVOICE X]`/`[B-ROLL]`/`[SFX]`/`[PAUSE]` tags, ZERO parentheses.',
    '- NEVER write `[PAUSE]` anywhere inside spoken text. Use punctuation and paragraph breaks for pacing.',
    '- In chat (outside both files), output ONE concise Audit & Suggestions Summary Report covering web-search status, verified claims vs. `[NEEDS VERIFICATION]`, Red Team 10-dimension scores, YouTube 2025/2026 policy verdict (Inauthentic Content, Altered/Synthetic disclosure YES/NO, EDSA, ESA/Webb CC BY 4.0 on-screen/end-credit), and a compact 2D Visual Cue Map.',
  ].join('\n');
}

export function buildGeminiHumanizerRules(): string {
  return [
    '# NATURAL HUMAN-SOUNDING SPOKEN SCRIPT, VERIFICATION, 2025/2026 SEO & RED TEAM RULES',
    '- Voice & Personality: Write Space Science Entertainment — investigative, cinematic, curiosity-led, and occasionally wry when earned, talking to ONE curious friend. NEVER write like a dry academic textbook or press release.',
    '- Pass B Internal Gate: Rewrite internally if a 50-point audit on Directness, Rhythm, Trust, Authenticity, and TTS Speakability scores below 40/50.',
    '- BANNED GENERIC CLICHÉS: "dive into", "let\'s dive in", "tapestry", "ever-evolving", "in the vast expanse", "buckle up", "it\'s worth noting", "at the end of the day", "testament to", "mind-boggling", "jaw-dropping", "unlock the secrets", "delve", "game-changer", "paradigm shift", "breathtaking", "enigmatic", "unravel", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "it\'s not just X — it\'s Y", "here\'s the kicker", "This changes everything", "But that\'s not all", "Let that sink in".',
    '- Hook must open with a concrete visual/physical tension inside the first 2 sentences — never "Hello everyone" or "In this video".',
    buildSharedExactConstraintsText(),
    '- Multi-Topic Scientific Verification (Applies to EVERY Space Topic — Black Holes Are Only ONE Example): Re-check every number, date, unit, equation, error bar, candidate-vs-confirmed status, redshift/distance, and arithmetic conversion independently across primary NASA/ESA/STScI/arXiv sources.',
    '- Live Trend/Retention/SEO & 2025/2026 SEO Hierarchy: Actively search current viral packaging, retention pacing, and YouTube updates; follow official SEO weight order: (1) Spoken Transcript/CC keywords in first 30–60s > (2) Title (<60 chars, keyword in first 3–5 words) > (3) Description (keyword in first 100–150 chars + `00:00` chapters) > (4) 3–5 Tags > (5) 3–5 Hashtags (never >60).',
    '- Brutal 10-Dimension Red Team Self-Attack Loop: Score 1–10 on Topic Strength, Trend Freshness, Scenario/Arc, Thumbnail Tension, Title CTR, 0–5s Hook Hold, Up-to-Date SEO, Tags/Hashtags Hygiene, Competitor Outperform, and Fact/Policy Safety. Any dimension <8.5/10 MUST be rewritten internally before delivery.',
  ].join('\n');
}
