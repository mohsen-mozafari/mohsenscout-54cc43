import {
  CHANNEL_IDENTITY,
  CHANNEL_PILLARS,
  COSYVOICE_INSTRUCTIONS,
  COSYVOICE_META,
  NARRATIVE_MODES,
  PRODUCTION_LEVELS,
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
  const pillar = CHANNEL_PILLARS.find((p) => p.id === params.pillar);
  const mode = NARRATIVE_MODES.find((m) => m.id === params.narrativeMode);
  const level = PRODUCTION_LEVELS.find((l) => l.id === params.productionLevel);
  const voiceBlock = params.voiceCard?.trim()
    ? `\nCREATOR VOICE CARD:\n${params.voiceCard.trim()}`
    : '';

  return [
    `# CHANNEL IDENTITY (${CHANNEL_IDENTITY.workingName} — ${CHANNEL_IDENTITY.niche})`,
    `Positioning: ${CHANNEL_IDENTITY.positioning} | Angle: ${CHANNEL_IDENTITY.angle}`,
    `Promise: ${CHANNEL_IDENTITY.promise} | Philosophy: ${CHANNEL_IDENTITY.philosophy}`,
    `Visual/Narrative Signature: ${CHANNEL_IDENTITY.visualPipeline2D}`,
    `Active Content Pillar: ${pillar ? `${pillar.enLabel} (${pillar.labelFa}) — ${pillar.enDirective}` : params.pillar}`,
    `Active Narrative Mode: ${mode ? `${mode.enLabel} (${mode.labelFa}) — ${mode.enDirective}` : params.narrativeMode}`,
    `Production Level: ${level ? `${level.enLabel} (${level.labelFa}) — ${level.enDirective}` : params.productionLevel}`,
    `Epistemic Rule ("${CHANNEL_IDENTITY.editorialRule}"): ${CHANNEL_IDENTITY.epistemicStandard} — layers: ${CHANNEL_IDENTITY.epistemicLayers.join(' → ')}. Never state speculation as proven fact.`,
    `Humor Rule: ${CHANNEL_IDENTITY.humorRule}`,
    voiceBlock,
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildGeminiTabsCatalog(isAndroid: boolean): string {
  return [
    '# AVAILABLE IN-APP RESEARCH TOOLS (YOUR HANDS & FEET)',
    'NOTE: Offline RSS news feeds are intentionally DISABLED in this workflow. You must verify current science news, NASA/ESA/STScI releases, and arXiv/Nature papers directly via Google Search Grounding.',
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
    '1. Relevance is defined STRICTLY by the Channel Identity above: real space science, astronomy, astrophysics, planetary science, cosmology, astrobiology (evidence-led), and space exploration missions/telescopes.',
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

export function buildGeminiCosyVoiceContext(codes: readonly CosyVoiceInstructionCode[]): string {
  const details = codes
    .map((code) => {
      const item = COSYVOICE_INSTRUCTIONS.find((c) => c.code === code);
      return item
        ? `- [${item.code}] ${item.useForEn} (${item.labelFa}): ${item.enInstruction}`
        : `- [${code}]`;
    })
    .join('\n');

  return [
    `# COSYVOICE 3 VOICE-DELIVERY CONTRACT (${COSYVOICE_META.version})`,
    'Selected instruction presets:',
    details,
    'HARD TTS RULES:',
    '- The external AI MUST output TWO separate downloadable text files:',
    '  1. `clean_tts_script.txt` — pure spoken English narration ONLY (zero timestamps, zero markdown headings, zero stage directions, zero brackets).',
    '  2. `cosyvoice_production_script.txt` — timestamped production script matching every line with exact CosyVoice instruction codes and breath/pacing cues.',
    '- NEVER write `[PAUSE]` anywhere inside spoken text. Use punctuation (em-dashes, ellipses, short sentences, paragraph breaks) for pacing.',
  ].join('\n');
}

export function buildGeminiHumanizerRules(): string {
  return [
    '# HUMAN-SOUNDING SPOKEN SCRIPT RULES',
    '- Write like a curious, grounded science storyteller speaking to ONE friend — never a textbook or press release.',
    '- Vary sentence length aggressively (burstiness): mix punchy 3–6 word beats with vivid 18–26 word explanations.',
    "- Use natural spoken contractions (it's, don't, we're, didn't, that's).",
    '- BANNED AI CLICHÉS: "dive into", "tapestry", "ever-evolving", "in the vast expanse", "buckled up", "buckle up", "it\'s worth noting", "at the end of the day", "testament to", "mind-boggling", "jaw-dropping", "unlock the secrets", "delve".',
    '- Hook must open with a concrete visual/physical tension inside the first 2 sentences, never "Hello everyone" or "In this video".',
  ].join('\n');
}
