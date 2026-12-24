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
 * never drifts from MOHSEN SCOUT's Channel Identity V2.1, tab filter schemas, or quality policy.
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

export function buildGeminiTabsCatalog(isAndroid: boolean): string {
  return [
    '# AVAILABLE IN-APP RESEARCH TOOLS (YOUR HANDS & FEET)',
    'NOTE: Blind/unfiltered offline RSS news injection is intentionally DISABLED. Any pre-trimmed Space News or YouTube Creator News candidates provided in Stage 3 MUST pass your strict Channel-Identity noise audit (reject unrelated/clickbait headlines into `rejectedItems`), paired with Google Search Grounding for NASA/ESA/STScI/arXiv verification.',
    '',
    '## TAB 1: YouTube Search (`youtubeSearch`)',
    '- Purpose: Find high-authority space-science explainer videos & documentary benchmarks.',
    '- Allowed filters:',
    '  - `query`: English search string (MUST include space/astronomy disambiguating terms so homonyms like "sun", "eclipse", "black hole" never return music videos or movies).',
    '  - `order`: "relevance" | "date" | "viewCount"',
    '  - `duration`: "any" | "short" | "medium" | "long" (prefer "medium" or "long" for deep-dive documentaries; "short" for Shorts)',
    '  - `days`: 0 (any) | 7 | 30 | 90 | 365',
    '  - `count`: integer 10..25',
    '  - `language`: "en" | ""',
    '  - `region`: "" | "US" | "GB"',
    '',
    '## TAB 2: Opportunity Radar (`opportunityRadar`)',
    '- Purpose: Discover breakout/outlier videos (views/subscriber ratio) and title hooks.',
    '- Allowed filters:',
    '  - `query`: disambiguated space-science English query',
    '  - `order`: "relevance" | "date" | "viewCount"',
    '  - `duration`: "any" | "short" | "medium" | "long"',
    '  - `days`: 7 | 30 | 90 | 180 | 365',
    '  - `count`: integer 15..25',
    '  - `language`: "en" | ""',
    '',
    '## TAB 3: Channel Analyzer (`channelAnalyzerTargets`)',
    '- Purpose: Audit 1 to 3 STRONG established space/astronomy channels (handle like `@astrumspace`, `@coolworldslab`, `@pbsspacetime`, `@antonpetrov`, `@drbecky`, `@launchpadastra`, `@nasagoddard`, `@scottmanley`, OR exact UC channel ID) to learn outlier packaging, median views, and title patterns.',
    '- CRITICAL: Do NOT pick random tiny channels (<5,000 subscribers) unless there is an extraordinary verified viral outlier in astronomy.',
    '',
    `## TAB 4: Python Scout (\`pythonScout\`) — ${isAndroid ? 'AVAILABLE on this Android device' : 'UNAVAILABLE on Web/iOS (will be skipped gracefully)'}`,
    '- Allowed filters:',
    '  - `enabled`: boolean',
    '  - `topic`: disambiguated English topic',
    '  - `since`: "any" | "hour" | "today" | "week" | "month" | "year"',
    '  - `length`: "any" | "short" | "medium" | "long"',
    '  - `sort`: "breakout" | "momentum" | "views" | "engagement" | "likes" | "recent"',
    '  - `maxResults`: integer 10..25',
  ].join('\n');
}

export function buildGeminiQualityPolicy(): string {
  return [
    '# STRICT CHANNEL-IDENTITY RELEVANCE & NOISE REJECTION POLICY',
    '1. Relevance is defined STRICTLY by Channel Identity V2.1 above: real space science, astronomy, astrophysics, planetary science, cosmology, astrobiology (evidence-led), and space exploration missions/telescopes.',
    '2. REJECT ANY item whose core subject is outside space science — regardless of matching keywords or homonyms! Examples of unrelated noise to reject and log in `rejectedItems`:',
    '   - Music, songs, lyrics, music videos, soundtracks, ambient sleep music',
    '   - Visual art/paintings/drawings/decor/wallpapers/tattoos sharing a cosmic name',
    '   - Cities, hotels, restaurants, streets, brands, skincare, solar panels, or commercial products sharing words like "Sun", "Solar", "Mercury", "Mars", "Titan", "Nova", "Eclipse", "Horizon", "Galaxy"',
    '   - Movies, TV shows, anime, comic lore, video games, sci-fi fiction, reactions, prank/vlog clips',
    '   - Astrology, horoscopes, tarot, pseudoscience, conspiracy/alien-proof sensationalism, AI-slop clickbait',
    '3. REJECT weak/tiny authority channels in Channel Analyzer (<5,000 subscribers or <5,000 median views) unless clearly flagged as an extraordinary verified astronomy micro-channel breakout.',
    '4. For scientific claims, prefer primary authoritative institutions/journals (nasa.gov, science.nasa.gov, jpl.nasa.gov, esa.int, webbtelescope.org, hubblesite.org, stsci.edu, arxiv.org, nature.com, science.org, iopscience.iop.org, eso.org, universetoday.com).',
    '5. Never fabricate URLs, subscriber counts, view counts, paper DOIs, or quotes. Only cite URLs explicitly present in tool results or Google Search grounding metadata.',
  ].join('\n');
}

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
    '# HUMAN-SOUNDING SPOKEN SCRIPT, VERIFICATION, 2025/2026 SEO & RED TEAM RULES',
    '- Voice & Personality: Write Space Science Entertainment — investigative, cinematic, curiosity-led, and occasionally wry when earned, talking to ONE curious friend. NEVER write like a dry academic textbook or press release.',
    '- Pass B Internal Gate: Rewrite internally if a 50-point audit on Directness, Rhythm, Trust, Authenticity, and TTS Speakability scores below 40/50.',
    '- BANNED AI CLICHÉS: "dive into", "let\'s dive in", "tapestry", "ever-evolving", "in the vast expanse", "buckle up", "it\'s worth noting", "at the end of the day", "testament to", "mind-boggling", "jaw-dropping", "unlock the secrets", "delve", "game-changer", "paradigm shift", "breathtaking", "enigmatic", "unravel", "furthermore", "moreover", "additionally", "consequently", "in conclusion", "it\'s not just X — it\'s Y", "here\'s the kicker", "This changes everything", "But that\'s not all", "Let that sink in".',
    '- Hook must open with a concrete visual/physical tension inside the first 2 sentences — never "Hello everyone" or "In this video".',
    buildSharedExactConstraintsText(),
    '- Multi-Topic Scientific Verification (Applies to EVERY Space Topic — Black Holes Are Only ONE Example): Re-check every number, date, unit, equation, error bar, candidate-vs-confirmed status, redshift/distance, and arithmetic conversion independently across primary NASA/ESA/STScI/arXiv sources.',
    '- Live Trend/Retention/SEO & 2025/2026 SEO Hierarchy: Actively search current viral packaging, retention pacing, and YouTube updates; follow official SEO weight order: (1) Spoken Transcript/CC keywords in first 30–60s > (2) Title (<60 chars, keyword in first 3–5 words) > (3) Description (keyword in first 100–150 chars + `00:00` chapters) > (4) 3–5 Tags > (5) 3–5 Hashtags (never >60).',
    '- Brutal 10-Dimension Red Team Self-Attack Loop: Score 1–10 on Topic Strength, Trend Freshness, Scenario/Arc, Thumbnail Tension, Title CTR, 0–5s Hook Hold, Up-to-Date SEO, Tags/Hashtags Hygiene, Competitor Outperform, and Fact/Policy Safety. Any dimension <8.5/10 MUST be rewritten internally before delivery.',
  ].join('\n');
}
