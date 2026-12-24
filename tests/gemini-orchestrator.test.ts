import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildGeminiFallbackChain,
  isSupportedGeminiTextModelId,
  sortGeminiModelsByStrength,
} from '../lib/scout/gemini-models';
import {
  createGeminiSession,
  discoverGeminiModels,
  extractJsonFromGeminiText,
  GeminiApiError,
  generateWithGemini,
} from '../lib/scout/gemini-client';
import {
  buildGeminiChannelContext,
  buildGeminiCosyVoiceContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from '../lib/scout/gemini-context';
import {
  runGeminiOrchestratedResearch,
  runGeminiScriptAudit,
} from '../lib/scout/gemini-orchestrator';
import type { ChannelAnalysis } from '../lib/scout/channel-analysis';
import type { OpportunityAnalysis } from '../lib/scout/opportunity';

function makeJsonResponse(status: number, payload: unknown): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function getRequestUrl(input: RequestInfo | URL): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return input.url;
}

function getModelFromUrl(url: string): string {
  const match = url.match(/\/models\/([^:]+):generateContent/);
  return decodeURIComponent(match?.[1] ?? '');
}

const groundingVerifyFetch: typeof fetch = async (_input, init) => {
  const rawBody = typeof init?.body === 'string' ? init.body : '{}';
  const parsed: unknown = JSON.parse(rawBody);
  assert.ok(parsed && typeof parsed === 'object');
  const hasSearch =
    'tools' in parsed &&
    Array.isArray(parsed.tools) &&
    parsed.tools.some((t: unknown) => t !== null && typeof t === 'object' && 'google_search' in t);
  assert.equal(hasSearch, true);
  const hasMime =
    'generationConfig' in parsed &&
    parsed.generationConfig !== null &&
    typeof parsed.generationConfig === 'object' &&
    'responseMimeType' in parsed.generationConfig;
  assert.equal(hasMime, false);
  return makeJsonResponse(200, {
    candidates: [
      {
        content: { parts: [{ text: '{"webFindings":[]}' }] },
        groundingMetadata: {
          webSearchQueries: ['NASA solar flare 2026'],
          groundingChunks: [
            { web: { uri: 'https://science.nasa.gov/sun/', title: 'NASA Sun Overview' } },
            { web: { uri: 'https://science.nasa.gov/sun/', title: 'Duplicate URL' } },
            { web: { uri: 'https://arxiv.org/abs/2601.00001', title: 'Solar Core Paper' } },
          ],
        },
      },
    ],
  });
};

const discoverModelsFetch: typeof fetch = async () =>
  makeJsonResponse(200, {
    models: [
      { name: 'models/gemini-1.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.0-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-3-pro-image', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.1-pro-preview', supportedGenerationMethods: ['generateContent'] },
      {
        name: 'models/gemini-3.1-pro-preview-customtools',
        supportedGenerationMethods: ['generateContent'],
      },
      { name: 'models/gemini-nano-banana-2.1', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/nano-banana-pro-preview', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemma-4-31b-it', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-flash-latest', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-3.5-flash', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-4-hydrogen', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-helium', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] },
    ],
  });

const perMinuteQuotaFetch: typeof fetch = async (input) => {
  const model = getModelFromUrl(getRequestUrl(input));
  if (model === 'gemini-helium') {
    return makeJsonResponse(429, {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded for GenerateRequestsPerMinutePerProjectPerModel-FreeTier',
      },
    });
  }
  return makeJsonResponse(200, {
    candidates: [{ content: { parts: [{ text: 'OK from flash' }] } }],
  });
};

const thinkingStarvationFetch: typeof fetch = async (_input, init) => {
  const rawBody = typeof init?.body === 'string' ? init.body : '{}';
  const parsed: unknown = JSON.parse(rawBody);
  const genCfg =
    parsed && typeof parsed === 'object' && 'generationConfig' in parsed
      ? parsed.generationConfig
      : undefined;
  const thinkingCfg =
    genCfg && typeof genCfg === 'object' && 'thinkingConfig' in genCfg
      ? genCfg.thinkingConfig
      : undefined;
  const thinkingBudget =
    thinkingCfg && typeof thinkingCfg === 'object' && 'thinkingBudget' in thinkingCfg
      ? thinkingCfg.thinkingBudget
      : undefined;

  // Simulate hidden thought tokens eating the entire initial budget -> MAX_TOKENS + empty visible text
  if (thinkingCfg && thinkingBudget !== 0) {
    return makeJsonResponse(200, {
      candidates: [
        {
          finishReason: 'MAX_TOKENS',
          content: { parts: [{ thought: true, text: 'Internal chain of thought...' }] },
        },
      ],
      usageMetadata: { thoughtsTokenCount: 256, totalTokenCount: 256 },
    });
  }

  return makeJsonResponse(200, {
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: 'Recovered visible output' }] },
      },
    ],
  });
};

const thinking400StripFetch: typeof fetch = async (_input, init) => {
  const rawBody = typeof init?.body === 'string' ? init.body : '{}';
  if (rawBody.includes('thinkingConfig')) {
    return makeJsonResponse(400, {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'thinkingConfig is not supported for this model version.',
      },
    });
  }
  return makeJsonResponse(200, {
    candidates: [{ content: { parts: [{ text: 'Clean without thinkingConfig' }] } }],
  });
};

const mockChannel: ChannelAnalysis = {
  channelId: 'UCastrum12345678901234',
  dataset: {
    channel: {
      id: 'UCastrum12345678901234',
      title: 'Astrum',
      description: 'Space science documentaries',
      publishedAt: '2014-01-01T00:00:00Z',
      subscriberCount: 2_100_000,
      totalViewCount: 300_000_000,
      videoCount: 400,
      uploadsPlaylistId: 'UUastrum12345678901234',
      thumbnail: '',
    },
    summary: {
      videoCount: 30,
      totalViews: 15_600_000,
      medianViews: 450_000,
      meanViews: 520_000,
      avgUploadGapDays: 5,
      bestDayOfWeek: 'Saturday',
      bestHourUTC: 18,
      topPerformers: [],
      bottomPerformers: [],
    },
    videos: [],
    generatedAt: '2026-12-20T00:00:00Z',
  },
  windowDays: null,
  candidates: [],
  viewsSkew: null,
  consistencyCV: null,
  uploadsPerMonth: 6,
  durationSplit: {
    shorts: { count: 0, medianViews: 0, measurableCount: 0 },
    long: { count: 30, medianViews: 450_000, measurableCount: 30 },
  },
  distribution: [],
  uploadHeatmap: [],
  bestTimes: [],
  topTags: [],
  winningTitleWords: [{ word: 'sun', count: 5 }],
  winningTitleWordsLong: [],
  winningTitleWordsShort: [],
  titlePatterns: [],
  titlePhrases: [],
  velocityLeaders: [],
  relatedTitlePairs: [],
  sampleConfidence: 'high',
};

const mockRadar: OpportunityAnalysis = {
  candidates: [
    {
      video: {
        id: 'vidRealSun1',
        title: 'What NASA Just Discovered Inside the Sun',
        description: 'Astrophysics explainer about solar probes.',
        channel: 'Astrum',
        channelId: 'UCastrum12345678901234',
        date: '2026-11-01T00:00:00Z',
        stats: [{ label: 'Views', count: '1200000' }],
      },
      views: 1_200_000,
      likes: null,
      comments: null,
      viewsPerDay: 24_000,
      viewsDelta: null,
      deltaHours: null,
      velocityDeltaPerDay: null,
      engagementRatePct: null,
      relativeToMedian: 2,
      baselineKind: 'long',
      channelSubscribers: 2_100_000,
      viewsPerSub: 0.57,
      momentumScore: 84,
      band: 'fire',
      scoreReasons: [],
      confidence: 'high',
      titleFormat: 'question',
      durationSeconds: 900,
      contentType: 'long',
    },
    {
      video: {
        id: 'vidTiny200',
        title: 'Sun vlog',
        description: 'Random vlog',
        channel: 'TinyRandom',
        channelId: 'UCtiny0000000000000000',
        date: '2026-11-05T00:00:00Z',
        stats: [{ label: 'Views', count: '400' }],
      },
      views: 400,
      likes: null,
      comments: null,
      viewsPerDay: 10,
      viewsDelta: null,
      deltaHours: null,
      velocityDeltaPerDay: null,
      engagementRatePct: null,
      relativeToMedian: 0.1,
      baselineKind: 'long',
      channelSubscribers: 200,
      viewsPerSub: 2.0,
      momentumScore: 30,
      band: 'warm',
      scoreReasons: [],
      confidence: 'low',
      titleFormat: 'statement',
      durationSeconds: 300,
      contentType: 'long',
    },
  ],
  medianViews: 600_200,
  medianViewsPerDay: 12_005,
  avgEngagementPct: null,
  titleFormats: {
    'number-led': 0,
    question: 1,
    'how-to': 0,
    'personal-story': 0,
    statement: 1,
  },
  bandCounts: { fire: 1, hot: 0, warm: 1, unscored: 0 },
  lengthSplit: {
    shortCount: 0,
    longCount: 2,
    shortMedianViews: null,
    longMedianViews: 600_200,
  },
  topPatterns: [],
  topPhrases: [],
  topChannels: [],
  similarPairs: [],
  analyzedVideos: 2,
  scoredVideos: 2,
  sampleConfidence: 'low',
  sampleNote: 'mock',
  marketSignal: { kind: 'active', label: 'Active', rationale: 'mock' },
  subscribersLoaded: true,
  shortDurationIsEstimate: true,
};

void test('gemini-models blocks deprecated, paid/pro, image, gemma, and alias models and orders free models strongest -> lightest', () => {
  assert.equal(isSupportedGeminiTextModelId('gemini-helium'), true);
  assert.equal(isSupportedGeminiTextModelId('gemini-4-hydrogen'), true);
  assert.equal(isSupportedGeminiTextModelId('gemini-3.5-flash'), true);
  assert.equal(isSupportedGeminiTextModelId('gemini-3.5-flash-lite'), true);
  assert.equal(isSupportedGeminiTextModelId('gemini-1.5-flash'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-1.5-pro'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-2.0-flash'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-pro'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-2.5-pro'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-3.1-pro-preview'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-3.1-pro-preview-customtools'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-4-neon'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-4-carbon'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-flash-latest'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-nano-banana-2.1'), false);
  assert.equal(isSupportedGeminiTextModelId('nano-banana-pro-preview'), false);
  assert.equal(isSupportedGeminiTextModelId('gemma-4-31b-it'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-3-pro-image'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-3.8-flash-tts'), false);
  assert.equal(isSupportedGeminiTextModelId('gemini-embedding-2'), false);
  assert.equal(isSupportedGeminiTextModelId('lyria-4'), false);

  const sorted = sortGeminiModelsByStrength([
    'gemini-2.5-flash-lite',
    'gemini-3.5-flash',
    'gemini-4-hydrogen',
    'gemini-2.5-flash',
    'gemini-helium',
    'gemini-3.5-flash-lite',
  ]);
  assert.deepEqual(sorted, [
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.5-flash',
    'gemini-2.5-flash',
    'gemini-3.5-flash-lite',
    'gemini-2.5-flash-lite',
  ]);

  const chain = buildGeminiFallbackChain('gemini-4-hydrogen', [
    'gemini-1.5-flash',
    'gemini-2.0-flash',
    'gemini-3.1-pro-preview',
    'gemini-nano-banana-3',
    'gemma-4-26b-a4b-it',
    'gemini-3.7-flash',
    'gemini-3.6-flash',
    'gemini-3.5-flash',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
    'gemini-helium',
  ]);
  assert.equal(chain[0], 'gemini-4-hydrogen');
  assert.equal(chain[1], 'gemini-helium');
  assert.equal(chain.length, 6);
  assert.equal(chain.includes('gemini-3.1-pro-preview'), false);
  assert.equal(chain.includes('gemini-nano-banana-3'), false);
  assert.equal(chain.includes('gemma-4-26b-a4b-it'), false);
  assert.equal(new Set(chain).size, chain.length);
});

void test('gemini-client uses x-goog-api-key header exclusively and never leaks key in URL', async () => {
  const seen: Array<{ url: string; headerKey: string | null }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const url = getRequestUrl(input);
    const headers = new Headers(init?.headers);
    seen.push({ url, headerKey: headers.get('x-goog-api-key') });
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    });
  };

  const res = await generateWithGemini({
    apiKey: 'SECRET_TEST_KEY_123',
    prompt: 'Say OK',
    selectedModel: 'gemini-helium',
    fetchImpl: fakeFetch,
  });

  assert.equal(res.text, 'OK');
  assert.equal(res.model, 'gemini-helium');
  assert.equal(seen[0]?.headerKey, 'SECRET_TEST_KEY_123');
  assert.equal(seen[0]?.url.includes('SECRET_TEST_KEY_123'), false);
  assert.equal(seen[0]?.url.includes('key='), false);
});

void test('gemini-client immediately falls back on PerDay 429 quota exhaustion and 404 model missing', async () => {
  const attemptedModels: string[] = [];
  const fakeFetch: typeof fetch = async (input) => {
    const model = getModelFromUrl(getRequestUrl(input));
    attemptedModels.push(model);
    if (model === 'gemini-helium') {
      return makeJsonResponse(429, {
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for metric: generate_content_free_tier_requests PerDay',
        },
      });
    }
    if (model === 'gemini-4-hydrogen') {
      return makeJsonResponse(404, {
        error: { code: 404, status: 'NOT_FOUND', message: 'Model not found' },
      });
    }
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: 'Recovered via fallback' }] } }],
    });
  };

  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'hello',
    selectedModel: 'auto',
    fetchImpl: fakeFetch,
  });

  assert.deepEqual(attemptedModels, ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash']);
  assert.equal(res.model, 'gemini-3.5-flash');
  assert.equal(res.text, 'Recovered via fallback');
  assert.equal(res.fallbackHistory.length, 2);
});

void test('gemini-client classifies PerMinute FreeTier 429 as rate_limit rather than daily exhaustion', async () => {
  const session = createGeminiSession();
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'test rpm',
    selectedModel: 'auto',
    session,
    fetchImpl: perMinuteQuotaFetch,
  });

  assert.equal(res.model, 'gemini-4-hydrogen');
  assert.equal(res.text, 'OK from flash');
  assert.equal(session.exhaustedDailyModels.has('gemini-helium'), false);
  assert.equal(session.cooldownModels.has('gemini-helium'), true);
  assert.match(res.fallbackHistory[0]?.reason ?? '', /RPM/);
});

void test('gemini-client recovers automatically from MAX_TOKENS thinking starvation instead of throwing empty', async () => {
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'complex prompt',
    selectedModel: 'gemini-2.5-flash',
    thinkingMode: 'balanced',
    maxOutputTokens: 2048,
    fetchImpl: thinkingStarvationFetch,
  });

  assert.equal(res.model, 'gemini-2.5-flash');
  assert.equal(res.text, 'Recovered visible output');
  assert.equal(res.fallbackHistory.length, 0);
});

void test('gemini-client strips thinkingConfig automatically if a model returns HTTP 400 rejecting thinkingConfig', async () => {
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'strip check',
    selectedModel: 'gemini-4-hydrogen',
    thinkingMode: 'low',
    fetchImpl: thinking400StripFetch,
  });

  assert.equal(res.text, 'Clean without thinkingConfig');
  assert.equal(res.model, 'gemini-4-hydrogen');
});

void test('gemini-client session skips models exhausted earlier in the same run across stages', async () => {
  const session = createGeminiSession();
  const callsByCallNum: string[] = [];

  const fakeFetch: typeof fetch = async (input) => {
    const model = getModelFromUrl(getRequestUrl(input));
    callsByCallNum.push(model);
    if (model === 'gemini-helium') {
      return makeJsonResponse(429, {
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for metric PerDay',
        },
      });
    }
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
    });
  };

  const first = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'stage 1 plan',
    selectedModel: 'auto',
    session,
    fetchImpl: fakeFetch,
  });
  const second = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'stage 3 audit',
    selectedModel: 'auto',
    session,
    fetchImpl: fakeFetch,
  });

  assert.equal(first.model, 'gemini-4-hydrogen');
  assert.equal(second.model, 'gemini-4-hydrogen');
  // Stage 3 goes directly to preferredWorkingModel without re-hitting gemini-helium
  assert.deepEqual(callsByCallNum, ['gemini-helium', 'gemini-4-hydrogen', 'gemini-4-hydrogen']);
});

void test('gemini-client aborts immediately on invalid API key without trying fallback models', async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls += 1;
    return makeJsonResponse(400, {
      error: {
        code: 400,
        status: 'INVALID_ARGUMENT',
        message: 'API key not valid. Please pass a valid API key.',
        details: [{ reason: 'API_KEY_INVALID' }],
      },
    });
  };

  await assert.rejects(
    () =>
      generateWithGemini({
        apiKey: 'BAD_KEY',
        prompt: 'hello',
        selectedModel: 'auto',
        fetchImpl: fakeFetch,
      }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'invalid_key',
  );
  assert.equal(calls, 1);
});

void test('gemini-client extracts google_search grounding metadata citations cleanly', async () => {
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'check sun',
    enableGoogleSearch: true,
    jsonMode: true,
    fetchImpl: groundingVerifyFetch,
  });

  assert.equal(res.grounded, true);
  assert.equal(res.groundedSources.length, 2);
  assert.equal(res.searchQueries[0], 'NASA solar flare 2026');
});

void test('gemini-client falls back to ungrounded on the SAME model on google_search 429 without 20-model storm', async () => {
  const calls: Array<{ model: string; hasSearch: boolean }> = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const model = getModelFromUrl(getRequestUrl(input));
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const hasSearch = rawBody.includes('google_search');
    calls.push({ model, hasSearch });
    if (hasSearch) {
      return makeJsonResponse(429, {
        error: {
          code: 429,
          status: 'RESOURCE_EXHAUSTED',
          message: 'Quota exceeded for metric: grounding',
        },
      });
    }
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
    });
  };

  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'audit topic',
    selectedModel: 'auto',
    discoveredModels: ['gemini-3.5-flash', 'gemini-2.5-flash', 'gemini-2.5-flash-lite'],
    enableGoogleSearch: true,
    jsonMode: true,
    fetchImpl: fakeFetch,
  });

  assert.deepEqual(calls, [
    { model: 'gemini-helium', hasSearch: true },
    { model: 'gemini-helium', hasSearch: false },
  ]);
  assert.equal(res.model, 'gemini-helium');
  assert.equal(res.grounded, false);
  assert.equal(res.groundingBlocked, true);
  assert.equal(res.fallbackHistory.length, 0);
  assert.ok(res.groundingWarning);
});

void test('discoverGeminiModels filters out deprecated, paid, image, gemma, and alias models and sorts strongest -> lightest', async () => {
  const models = await discoverGeminiModels('KEY', { fetchImpl: discoverModelsFetch });
  assert.deepEqual(models, [
    'gemini-helium',
    'gemini-4-hydrogen',
    'gemini-3.5-flash',
    'gemini-2.5-flash',
    'gemini-2.5-flash-lite',
  ]);
});

void test('extractJsonFromGeminiText handles fenced JSON and trailing text', () => {
  const parsed = extractJsonFromGeminiText(
    'Here you go:\n```json\n{"ok":true,"count":3}\n```\nDone!',
  );
  assert.deepEqual(parsed, { ok: true, count: 3 });
});

void test('gemini-context enforces universal Channel-Identity noise rejection beyond music', () => {
  const policy = buildGeminiQualityPolicy();
  assert.match(policy, /paintings/i);
  assert.match(policy, /Cities/i);
  assert.match(policy, /skincare/i);
  assert.match(policy, /Music/i);
});

void test('gemini-context injects full Channel Identity V2.1, all 4 tab schemas, and forbids [PAUSE]', () => {
  const chCtx = buildGeminiChannelContext({
    pillar: 'defies_expectations',
    narrativeMode: 'mechanism_scale',
    productionLevel: 'standard',
    voiceCard: 'Sharp visual metaphors, calm pace.',
  });
  assert.match(chCtx, /CHANNEL IDENTITY/);
  assert.match(chCtx, /Show How We Know/);
  assert.match(chCtx, /Space Science Entertainment/);
  assert.match(chCtx, /Channel-Wide Portfolio Context/);
  assert.match(chCtx, /CREATOR VOICE CARD/);

  const tabsWeb = buildGeminiTabsCatalog(false);
  assert.match(tabsWeb, /youtubeSearch/);
  assert.match(tabsWeb, /opportunityRadar/);
  assert.match(tabsWeb, /channelAnalyzerTargets/);
  assert.match(tabsWeb, /pythonScout/);
  assert.match(tabsWeb, /UNAVAILABLE on Web\/iOS/);
  assert.match(tabsWeb, /Offline RSS news feeds are intentionally DISABLED/);

  const tabsAndroid = buildGeminiTabsCatalog(true);
  assert.match(tabsAndroid, /AVAILABLE on this Android device/);

  const cosy = buildGeminiCosyVoiceContext(['A', 'D', 'P']);
  assert.match(cosy, /NEVER write `\[PAUSE\]`/);
  assert.match(cosy, /clean_tts_script\.txt/);
  assert.match(cosy, /cosyvoice_production_script\.txt/);
  assert.match(cosy, /TOP \(Packaging & Recommendations\)/);
  assert.match(cosy, /BODY \(Timed Script \+ CosyVoice A–Q\)/);
  assert.match(cosy, /BOTTOM \(2025\/2026 SEO Package\)/);
  assert.equal((cosy.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);

  const rules = buildGeminiHumanizerRules();
  assert.match(rules, /Space Science Entertainment/);
  assert.match(rules, /40\/50/);
  assert.match(rules, /Black Holes Are Only ONE Example/);
  assert.match(rules, /8\.5\/10/);
  assert.match(rules, /2025\/2026 SEO Hierarchy/);
});

void test('Gemini orchestrator completes strong runs in 2 Gemini calls and deterministically compiles complete V2.1 + CosyVoice prompts', async () => {
  let geminiCallCount = 0;

  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
      youtubeApiKey: 'YT_KEY',
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15 min',
      audienceDepth: 'broad',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: false,
      maxRounds: 2,
    },
    {
      deps: {
        callGemini: async (opts) => {
          geminiCallCount += 1;
          assert.ok(opts.session, 'Must pass shared GeminiSessionState across calls');
          if (geminiCallCount === 1) {
            assert.equal(opts.thinkingMode, 'none');
            return {
              text: JSON.stringify({
                rationaleFa: 'اضافه کردن واژه‌های اخترفیزیک برای حذف موزیک',
                youtubeSearch: {
                  query: 'Sun solar astrophysics documentary',
                  order: 'relevance',
                  duration: 'long',
                  days: 365,
                  count: 15,
                  language: 'en',
                  region: '',
                },
                opportunityRadar: {
                  query: 'Sun Parker Solar Probe NASA',
                  order: 'viewCount',
                  duration: 'long',
                  days: 180,
                  count: 20,
                  language: 'en',
                },
                channelAnalyzerTargets: ['@astrumspace'],
                pythonScout: {
                  enabled: false,
                  topic: 'Sun astrophysics',
                  since: 'month',
                  length: 'long',
                  sort: 'breakout',
                  maxResults: 15,
                },
              }),
              model: 'gemini-helium',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [
                {
                  videoId: 'vidRealSun1',
                  title: 'What NASA Just Discovered Inside the Sun',
                  channel: 'Astrum',
                  tab: 'opportunityRadar',
                  reason: 'Strong astrophysics documentary',
                  url: 'https://www.youtube.com/watch?v=vidRealSun1',
                },
                {
                  videoId: 'vidRealSun2',
                  title: 'Why the Sun Corona Is Hotter Than Its Surface',
                  channel: 'PBS Space Time',
                  tab: 'youtubeSearch',
                  reason: 'Direct physics mechanism explanation',
                  url: 'https://www.youtube.com/watch?v=vidRealSun2',
                },
              ],
              acceptedChannels: [
                {
                  input: '@astrumspace',
                  channelId: 'UCastrum12345678901234',
                  title: 'Astrum',
                  subscribers: 2_100_000,
                  medianViews: 450_000,
                  uploadsPerMonth: 6,
                  topOutliers: ['What NASA Just Discovered Inside the Sun'],
                  winningTitleWords: ['sun'],
                  reason: '2.1M space authority channel',
                },
              ],
              rejectedItems: [
                {
                  tab: 'youtubeSearch',
                  label: 'Walkin on the Sun Music Video',
                  idOrHandle: 'vidMusic1',
                  reason: 'Music homonym unrelated to astrophysics',
                },
              ],
              webFindings: [
                {
                  title: 'NASA Parker Solar Probe Close Approach',
                  url: 'https://science.nasa.gov/mission/parker-solar-probe/',
                  sourceName: 'NASA',
                  publishedOrYear: '2026',
                  keyFact: 'Collected in-situ magnetic switchback data inside the corona.',
                  epistemicStatus: 'measured',
                },
              ],
              episodeBrief: {
                unfairAdvantageAngle:
                  'Show how Parker Solar Probe actually flew through magnetic switchbacks to measure Alfven waves firsthand.',
                keyPhysicalMechanisms: [
                  'Coronal heating paradox: 5,800 K photosphere vs >1 million K corona.',
                ],
                commonMisconceptions: [
                  'The Sun is burning chemical fire rather than fusing nuclei.',
                ],
                openQuestions: ['Exact heating share between nanoflares and Alfven waves.'],
                recommendedTitles: ['How NASA Flew Into the Sun to Solve a 70-Year Paradox'],
                recommendedHooks: ['Imagine flying through million-degree plasma at 690,000 km/h.'],
                seoPrimaryKeywords: ['parker solar probe', 'coronal heating', 'sun physics'],
                disambiguatedSearchQueries: ['NASA Parker Solar Probe corona heating paper'],
                persianSummaryFa:
                  'زاویه برتر: پرواز واقعی پارکر از میان تاج خورشیدی و حل معمای دما.',
              },
              qualityPassed: true,
              completenessNoteFa: 'ممیزی کامل شد و منابع کافی هستند.',
              refinementNeeded: false,
            }),
            model: 'gemini-4-hydrogen',
            grounded: true,
            groundedSources: [
              {
                title: 'NASA Parker Solar Probe',
                url: 'https://science.nasa.gov/mission/parker-solar-probe/',
              },
            ],
            searchQueries: ['NASA Parker Solar Probe 2026'],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [
          {
            id: 'vidRealSun2',
            title: 'Why the Sun Corona Is Hotter Than Its Surface',
            channel: 'PBS Space Time',
            duration: '14:00',
            date: '2026-09-01T00:00:00Z',
            description: '',
            stats: [{ label: 'Views', count: '900K' }],
          },
        ],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
      },
    },
  );

  assert.equal(geminiCallCount, 2);
  assert.equal(result.roundsCompleted, 1);
  assert.equal(result.counts.youtubeAccepted, 1);
  assert.equal(result.counts.radarAccepted, 1);
  assert.equal(result.counts.channelsAccepted, 1);
  assert.equal(result.counts.rejectedTotal, 1);
  assert.match(result.englishPrompt, /# GEMINI STRATEGIC & SCIENTIFIC INTELLIGENCE PACKET/);
  assert.match(result.englishPrompt, /magnetic switchbacks/);
  assert.match(result.englishPrompt, /clean_tts_script\.txt/);
  assert.match(result.englishPrompt, /\[COSYVOICE Q —/);
  assert.match(result.persianAuditPrompt, /زاویه پیشنهادی متمایز/);
  assert.match(result.persianAuditPrompt, /پارکر/);
});

void test('Gemini orchestrator loops Round 2 when Round 1 is sparse and refines queries', async () => {
  let geminiCallCount = 0;
  let ytCalls = 0;
  let auditCalls = 0;

  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
      youtubeApiKey: 'YT_KEY',
      mode: 'long',
      workflow: 'single',
      tone: 'investigative',
      lengthLabel: '8-12 min',
      audienceDepth: 'intermediate',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: false,
      maxRounds: 2,
    },
    {
      deps: {
        callGemini: async (_opts) => {
          geminiCallCount += 1;
          if (geminiCallCount === 1) {
            return {
              text: JSON.stringify({
                rationaleFa: 'اضافه کردن واژه‌های اخترفیزیک برای حذف موزیک',
                youtubeSearch: {
                  query: 'Sun solar astrophysics documentary',
                  order: 'relevance',
                  duration: 'long',
                  days: 365,
                  count: 15,
                  language: 'en',
                  region: '',
                },
                opportunityRadar: {
                  query: 'Sun Parker Solar Probe NASA',
                  order: 'viewCount',
                  duration: 'long',
                  days: 180,
                  count: 20,
                  language: 'en',
                },
                channelAnalyzerTargets: ['@astrumspace'],
                pythonScout: {
                  enabled: false,
                  topic: 'Sun astrophysics',
                  since: 'month',
                  length: 'long',
                  sort: 'breakout',
                  maxResults: 15,
                },
              }),
              model: 'gemini-helium',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          auditCalls += 1;
          if (geminiCallCount === 2) {
            return {
              text: JSON.stringify({
                acceptedVideos: [
                  {
                    videoId: 'vidRealSun1',
                    title: 'What NASA Just Discovered Inside the Sun',
                    channel: 'Astrum',
                    tab: 'opportunityRadar',
                    reason: 'Strong astrophysics documentary',
                    url: 'https://www.youtube.com/watch?v=vidRealSun1',
                  },
                ],
                acceptedChannels: [
                  {
                    input: '@astrumspace',
                    channelId: 'UCastrum12345678901234',
                    title: 'Astrum',
                    subscribers: 2_100_000,
                    medianViews: 450_000,
                    uploadsPerMonth: 6,
                    topOutliers: ['What NASA Just Discovered Inside the Sun'],
                    winningTitleWords: ['sun'],
                    reason: '2.1M space authority channel',
                  },
                ],
                rejectedItems: [
                  {
                    tab: 'youtubeSearch',
                    label: 'Walkin on the Sun (Official Music Video)',
                    idOrHandle: 'vidMusic1',
                    reason: 'Music homonym unrelated to astrophysics',
                  },
                  {
                    tab: 'opportunityRadar',
                    label: 'Sun vlog (200 subs)',
                    idOrHandle: 'vidTiny200',
                    reason: 'Channel too small (<5,000 subscribers)',
                  },
                ],
                webFindings: [
                  {
                    title: 'NASA Parker Solar Probe Close Approach',
                    url: 'https://science.nasa.gov/mission/parker-solar-probe/',
                    sourceName: 'NASA',
                    publishedOrYear: '2026',
                    keyFact: 'Collected coronal magnetic reconnection data.',
                    epistemicStatus: 'measured',
                  },
                ],
                qualityPassed: false,
                completenessNoteFa: 'تعداد ویدئوی تأییدشده کافی نیست؛ نیاز به دور دوم.',
                refinementNeeded: true,
                refinementAdvice: {
                  reasonFa: 'جستجوی دقیق‌تر با Parker Solar Probe',
                  youtubeQuery: 'Parker Solar Probe corona physics',
                },
              }),
              model: 'gemini-4-hydrogen',
              grounded: true,
              groundedSources: [
                {
                  title: 'NASA Parker Solar Probe',
                  url: 'https://science.nasa.gov/mission/parker-solar-probe/',
                },
              ],
              searchQueries: ['NASA Parker Solar Probe 2026'],
              fallbackHistory: [
                {
                  fromModel: 'gemini-helium',
                  toModel: 'gemini-4-hydrogen',
                  reason: 'اتمام سهمیه روزانه',
                },
              ],
            };
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [
                {
                  videoId: 'vidRealSun2',
                  title: 'Why the Sun Corona Is Hotter Than Its Surface',
                  channel: 'PBS Space Time',
                  tab: 'youtubeSearch',
                  reason: 'Direct physics mechanism explanation',
                  url: 'https://www.youtube.com/watch?v=vidRealSun2',
                },
              ],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              qualityPassed: true,
              completenessNoteFa: 'کیفیت کامل شد.',
              refinementNeeded: false,
            }),
            model: 'gemini-4-hydrogen',
            grounded: true,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => {
          ytCalls += 1;
          return [
            {
              id: ytCalls === 1 ? 'vidMusic1' : 'vidRealSun2',
              title:
                ytCalls === 1
                  ? 'Walkin on the Sun (Official Music Video)'
                  : 'Why the Sun Corona Is Hotter Than Its Surface',
              channel: ytCalls === 1 ? 'Smash Mouth VEVO' : 'PBS Space Time',
              duration: '12:00',
              date: '2026-09-01T00:00:00Z',
              description: '',
              stats: [{ label: 'Views', count: '500K' }],
            },
          ];
        },
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
      },
    },
  );

  assert.equal(result.roundsCompleted, 2);
  assert.equal(auditCalls, 2);
  assert.equal(geminiCallCount, 3);
  assert.equal(result.counts.rejectedTotal, 2);
  assert.equal(result.counts.youtubeAccepted, 1);
  assert.equal(result.counts.radarAccepted, 1);
  assert.equal(result.counts.channelsAccepted, 1);
  assert.equal(result.grounded, true);
  assert.equal(result.fallbackHistory.length, 1);
  assert.match(result.englishPrompt, /clean_tts_script\.txt/);
  assert.match(result.persianAuditPrompt, /ممیزی فارسی/);
});

void test('runGeminiScriptAudit returns structured scores and copyable surgical fix prompt', async () => {
  const out = await runGeminiScriptAudit(
    {
      scriptText:
        'Let us dive into the vast expanse of the sun! It is 100% certain aliens live there.',
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
      mode: 'long',
      tone: 'investigative',
      workflow: 'single',
      lengthLabel: '8-12 min',
      audienceDepth: 'intermediate',
      includeCosyVoicePlan: true,
      cosyVoiceCodes: ['A', 'D', 'P'],
    },
    {
      callGemini: async () => ({
        text: JSON.stringify({
          overallScore: 42,
          humanScore: 38,
          rhythmScore: 55,
          epistemicScore: 20,
          ttsScore: 70,
          verdictLabelFa: 'نیاز به بازنویسی جدی',
          summaryFa: 'متن دارای کلیشه‌های هوش مصنوعی و ادعای غیرعلمی است.',
          issues: [
            {
              severity: 'critical',
              category: 'epistemic',
              titleFa: 'ادعای اثبات‌نشده',
              detailFa: 'وجود بیگانگان در خورشید هیچ پشتوانه علمی ندارد.',
              example: 'It is 100% certain aliens live there.',
            },
          ],
          fixPromptEn:
            'Rewrite the opening removing AI clichés and unsupported claims. Output clean_tts_script.txt and cosyvoice_production_script.txt with ZERO [PAUSE].',
        }),
        model: 'gemini-helium',
        grounded: false,
        groundedSources: [],
        searchQueries: [],
        fallbackHistory: [],
      }),
    },
  );

  assert.equal(out.overallScore, 42);
  assert.equal(out.epistemicScore, 20);
  assert.equal(out.issues.length, 1);
  assert.equal(out.issues[0]?.severity, 'critical');
  assert.match(out.fixPromptEn, /clean_tts_script\.txt/);
  assert.match(out.fixPromptEn, /ZERO \[PAUSE\]/);
});
