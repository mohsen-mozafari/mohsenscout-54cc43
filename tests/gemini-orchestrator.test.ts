import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  buildFourEngineSnapshot,
  createSingleFlightRunner,
  formatFourEngineSnapshotForGemini,
  formatFourEngineSnapshotForPrompt,
  MAX_CHANNEL_OUTLIERS_IN_SNAPSHOT,
  MAX_CHANNELS_IN_SNAPSHOT,
  MAX_PYTHON_RECORDS_IN_SNAPSHOT,
  MAX_RADAR_RECORDS_IN_SNAPSHOT,
  MAX_YT_RECORDS_IN_SNAPSHOT,
} from '../lib/scout/four-engine-research';
import {
  buildGeminiFallbackChain,
  isSupportedGeminiTextModelId,
  sortGeminiModelsByStrength,
} from '../lib/scout/gemini-models';
import {
  classifyHttpError,
  createGeminiSession,
  discoverGeminiModels,
  extractJsonFromGeminiText,
  findInvalidGeminiSchemaEnums,
  GeminiApiError,
  generateWithGemini,
  normalizeGeminiFunctionDeclarations,
  normalizeGeminiSchema,
} from '../lib/scout/gemini-client';
import {
  createEmptyToolSnapshotCollector,
  createGeminiToolBudget,
  DEFAULT_MAX_TOOL_EXECUTIONS,
  executeGeminiToolCall,
  GEMINI_TOOL_DECLARATIONS,
  GEMINI_TOOL_NAMES,
  TOOL_SPECIFIC_MAX_CALLS,
  type GeminiToolExecutionContext,
} from '../lib/scout/gemini-tools';
import {
  buildGeminiChannelContext,
  buildGeminiCosyVoiceContext,
  buildGeminiHumanizerRules,
  buildGeminiQualityPolicy,
  buildGeminiTabsCatalog,
} from '../lib/scout/gemini-context';
import {
  discoverTopChannelsFromSnapshot,
  evaluateResearchSufficiency,
  runGeminiOrchestratedResearch,
  runGeminiScriptAudit,
  verifyAndFilterUrlsAgainstEvidence,
} from '../lib/scout/gemini-orchestrator';
import {
  createTtlCache,
  GeminiQuotaLedger,
  orderModelsForTaskTier,
} from '../lib/scout/gemini-quota-manager';
import { reconstructOpenAlexAbstract, searchLiveScienceAndNews } from '../lib/scout/science-search';
import type { ChannelAnalysis } from '../lib/scout/channel-analysis';
import type { Story } from '../lib/scout/feed';
import type { GeminiResearchResult } from '../lib/scout/gemini-types';
import {
  auditEnglishScriptForHumanAndTts,
  extractCosyVoiceTimedScriptFromAiOutput,
  validateTwoFileNarrationConsistency,
} from '../lib/scout/humanizer-audit';
import {
  buildOptimizedChannelIdentityMasterText,
  buildOptimizedCosyVoiceMasterText,
  COSYVOICE_INSTRUCTIONS,
} from '../lib/scout/channel-blueprint';
import { analyzeOpportunityVideos, type OpportunityAnalysis } from '../lib/scout/opportunity';
import { buildProjectPrompt } from '../lib/scout/project-prompt';
import { selectNewsCandidatesForGemini } from '../lib/scout/prompt-studio';
import { hydrateResearchSections, replayPreReadyMutations } from '../lib/scout/research-store';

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

const limitZeroFetch: typeof fetch = async (input) => {
  const model = getModelFromUrl(getRequestUrl(input));
  if (model === 'gemini-helium') {
    return makeJsonResponse(429, {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded: limit: 0 for this free tier model.',
        details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '3s' }],
      },
    });
  }
  return makeJsonResponse(200, {
    candidates: [{ content: { parts: [{ text: 'OK' }] } }],
  });
};

const emptySearchFetch: typeof fetch = async (_input, init) => {
  const body = typeof init?.body === 'string' ? init.body : '';
  if (body.includes('google_search')) {
    return makeJsonResponse(200, {
      candidates: [{ finishReason: 'STOP', content: { parts: [] } }],
    });
  }
  return makeJsonResponse(200, {
    candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }],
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
  assert.equal(chain.length, 7);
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
    { model: 'gemini-3.5-flash', hasSearch: true },
    { model: 'gemini-3.5-flash', hasSearch: false },
  ]);
  assert.equal(res.model, 'gemini-3.5-flash');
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
  assert.match(tabsWeb, /search_youtube_videos/);
  assert.match(tabsWeb, /run_opportunity_radar/);
  assert.match(tabsWeb, /analyze_youtube_channel/);
  assert.match(tabsWeb, /run_python_scout/);
  assert.match(tabsWeb, /UNAVAILABLE on Web\/iOS/);
  assert.match(tabsWeb, /PERMANENTLY EXCLUDED/);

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

void test('Gemini orchestrator runs iterative Native Function Calling Research Director and feeds complete local compilation', async () => {
  let geminiCallCount = 0;
  const auditedTargets: string[] = [];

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
            return {
              text: JSON.stringify({
                topicInterpretation: 'Solar corona physics and Parker Solar Probe',
                disambiguationRisk: 'Sun newspaper / music homonyms',
                plannedYoutubeQueries: ['Parker Solar Probe solar corona physics'],
                plannedRadarQueries: ['Sun corona heating documentary'],
                plannedPythonTopics: ['solar corona'],
                plannedChannelTargets: ['UCrealS0larChannel123456'],
                scientificFocus: ['NASA Parker Solar Probe', 'Alfven wave switchbacks'],
                groundingQueriesPlanned: ['NASA Parker Solar Probe corona heating'],
              }),
              functionCalls: [
                {
                  id: 'fc-yt-1',
                  name: 'search_youtube_videos',
                  args: { query: 'Parker Solar Probe solar corona physics', count: 10 },
                },
                {
                  id: 'fc-rad-1',
                  name: 'run_opportunity_radar',
                  args: {
                    query: 'Sun corona heating documentary',
                    order: 'relevance',
                    duration: 'long',
                  },
                },
              ],
              model: 'gemini-4-hydrogen',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          if (geminiCallCount === 2) {
            return {
              text: '',
              functionCalls: [
                {
                  id: 'fc-ch-1',
                  name: 'analyze_youtube_channel',
                  args: { targets: ['UCrealS0larChannel123456'] },
                },
              ],
              model: 'gemini-4-hydrogen',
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
                  input: 'UCastrum12345678901234',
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
                  evidenceClassification: 'INSTITUTIONAL RELEASE',
                  isPreprint: false,
                  peerReviewed: false,
                },
              ],
              competitorAnalysis: {
                strongestBreakouts: ['What NASA Just Discovered Inside the Sun (1.2M views)'],
                channelOutperformers: ['Astrum (2.1M subs, 450k median)'],
                commonTitlePatterns: ['Mystery / Discovery question framing'],
                contentSaturation: 'Moderate for solar flare news, low for switchback physics.',
                audienceSignals: ['Strong appetite for physical mechanisms inside the corona'],
                overlookedGaps: ['In-situ magnetometer measurement chain'],
              },
              contentOpportunity: {
                competitorsAlreadyCovered: ['Surface temperature vs corona temperature'],
                oversimplifiedAreas: ['Why magnetic reconnection accelerates solar wind'],
                unansweredQuestions: ['Relative contribution of nanoflares vs Alfven waves'],
                differentiatedFinding:
                  'Magnetic switchback reversal signatures measured below 10 solar radii.',
                unfairAdvantageAngle:
                  'Show how Parker Solar Probe actually flew through magnetic switchbacks to measure Alfven waves firsthand.',
                whyStronger: 'Explains instrument evidence instead of repeating textbook trivia.',
              },
              recommendedPackaging: {
                titleDirection: 'How NASA Flew Into the Sun to Solve a 70-Year Paradox',
                alternativeTitles: ['Inside the Solar Corona: What Parker Probe Measured'],
                thumbnailTension: 'Glowing coronal loop + "1,000,000 K"',
                openingHookConcept:
                  'A spacecraft touching plasma hotter than metal melting points.',
                firstScientificReveal:
                  'In-situ Alfven wave switchbacks measured inside the corona.',
                seoKeywords: ['parker solar probe', 'coronal heating', 'sun physics'],
              },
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
              dataLimitations: ['Python Scout skipped on Web/iOS'],
              externalSearchQueries: ['NASA Parker Solar Probe Alfven switchbacks 2026'],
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
            channelId: 'UCrealS0larChannel123456',
            duration: '14:00',
            date: '2026-09-01T00:00:00Z',
            description: '',
            stats: [{ label: 'Views', count: '900K' }],
          },
        ],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async (target) => {
          auditedTargets.push(target);
          return mockChannel;
        },
      },
    },
  );

  assert.ok(geminiCallCount >= 3);
  assert.equal(result.orchestrationMode, 'function_calling');
  assert.equal(result.liveResearchStatus, 'grounded');
  assert.equal(result.englishPrompt, '', 'ProjectPromptStudio is the single local prompt compiler');
  assert.ok(auditedTargets.includes('UCrealS0larChannel123456'));
  assert.equal(result.counts.youtubeAccepted, 1);
  assert.equal(result.counts.radarAccepted, 1);
  assert.equal(result.counts.channelsAccepted, 1);
  assert.equal(result.counts.rejectedTotal, 1);
  assert.ok(result.initialPlan);
  assert.ok(result.budgetSummary);
  assert.ok(result.researchSnapshot);

  const built = buildProjectPrompt({
    project: {
      id: 'p-sun',
      name: 'Sun',
      description: '',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    audienceDepth: 'broad',
    geminiResearch: result,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
  });

  assert.match(built.prompt, /### Four-Engine Internal Research Snapshot/);
  assert.match(built.prompt, /#### E0\. External YouTube Video Discovery Candidates/);
  assert.match(
    built.prompt,
    /#### Independent External-AI Web Research Mandates \(Section-by-Section A–H\)/,
  );
  assert.match(built.prompt, /magnetic switchbacks/);
  assert.match(built.prompt, /clean_tts_script\.txt/);
  assert.match(built.prompt, /cosyvoice_production_script\.txt/);
  assert.match(built.prompt, /\[COSYVOICE Q —/);
});

void test('Gemini orchestrator handles grounding fallback, discovers real UC channels, and never leaks hardcoded targets', async () => {
  const auditedTargets: string[] = [];
  let ytCalls = 0;

  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
      youtubeApiKey: 'YT_KEY',
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '8-12 min',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: false,
    },
    {
      enableFunctionCalling: false,
      deps: {
        callGemini: async () => ({
          text: JSON.stringify({
            acceptedVideos: [
              {
                videoId: 'vidRealSun1',
                title: 'What NASA Just Discovered Inside the Sun',
                channel: 'Astrum',
                tab: 'opportunityRadar',
                reason: 'Strong astrophysics documentary',
              },
              {
                videoId: 'vidRealSun2',
                title: 'Why the Sun Corona Is Hotter Than Its Surface',
                channel: 'PBS Space Time',
                tab: 'youtubeSearch',
                reason: 'Direct physics mechanism explanation',
              },
            ],
            acceptedChannels: [
              {
                input: 'UCrealS0larChannel123456',
                channelId: 'UCrealS0larChannel123456',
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
            ],
            webFindings: [],
            qualityPassed: true,
            completenessNoteFa: 'داده‌های ۴ موتور داخلی بدون وب سرچ زنده بررسی شد.',
          }),
          model: 'gemini-4-hydrogen',
          grounded: false,
          groundingWarning: 'Google Search grounding quota unavailable',
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [
            {
              fromModel: 'gemini-helium',
              toModel: 'gemini-4-hydrogen',
              reason: 'اتمام سهمیه روزانه',
            },
          ],
        }),
        runYouTubeSearch: async () => {
          ytCalls += 1;
          return [
            {
              id: 'vidRealSun2',
              title: 'Why the Sun Corona Is Hotter Than Its Surface',
              channel: 'PBS Space Time',
              channelId: 'UCrealS0larChannel123456',
              duration: '12:00',
              date: '2026-09-01T00:00:00Z',
              description: '',
              stats: [{ label: 'Views', count: '500K' }],
            },
          ];
        },
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async (target) => {
          auditedTargets.push(target);
          return { ...mockChannel, channelId: target };
        },
      },
    },
  );

  assert.equal(ytCalls, 1);
  assert.ok(
    auditedTargets.length > 0 && auditedTargets.every((t) => /^UC[a-zA-Z0-9_-]{22}$/.test(t)),
  );
  assert.equal(result.orchestrationMode, 'json_fallback');
  assert.equal(result.liveResearchStatus, 'unavailable');
  assert.equal(result.sourceMode, 'four_engines_only');
  assert.equal(result.grounded, false);
  assert.ok(result.fallbackHistory.length >= 1);
  assert.equal(result.counts.youtubeAccepted, 1);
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

void test('selectNewsCandidatesForGemini ranks on-topic official stories, dedupes URLs, and bounds counts', () => {
  const now = Date.now();
  const spaceStories: Story[] = [
    {
      id: 'off-1',
      title: 'SpaceX Rocket Launch Schedule Update',
      url: 'https://example.org/launch',
      summary: 'Commercial launch manifest.',
      body: '',
      source: 'LaunchBlog',
      publisher: 'LaunchBlog',
      official: false,
      date: now - 86_400_000,
    },
    {
      id: 'sun-1',
      title: 'NASA Parker Solar Probe Measures Sun Corona Switchbacks',
      url: 'https://science.nasa.gov/sun-corona',
      summary: 'Solar magnetic reconnection near the Sun surface.',
      body: '',
      source: 'NASA Science',
      publisher: 'NASA',
      official: true,
      date: now - 2 * 86_400_000,
    },
    {
      id: 'sun-dup',
      title: 'Duplicate Sun Corona Link',
      url: 'https://science.nasa.gov/sun-corona',
      summary: 'Duplicate URL should be dropped.',
      body: '',
      source: 'Mirror',
      publisher: 'Mirror',
      official: false,
      date: now,
    },
  ];
  const ytStories: Story[] = [
    {
      id: 'yt-1',
      title: 'YouTube Documentary Packaging Shifts in 2026',
      url: 'https://blog.youtube/doc-packaging-2026',
      summary: 'Creator retention signals for science explainers.',
      body: '',
      source: 'YouTube Official Blog',
      publisher: 'YouTube',
      official: true,
      date: now - 86_400_000,
    },
    {
      id: 'yt-2',
      title: 'Gaming Shorts Monetization Update',
      url: 'https://example.org/gaming-shorts',
      summary: 'Gaming clips.',
      body: '',
      source: 'Creator News',
      publisher: 'Creator News',
      official: false,
      date: now - 10 * 86_400_000,
    },
  ];

  const selected = selectNewsCandidatesForGemini({
    topic: 'Sun Corona',
    brief: 'Parker Solar Probe astrophysics',
    spaceItems: spaceStories,
    youtubeItems: ytStories,
    maxSpace: 2,
    maxYouTube: 1,
  });

  assert.equal(selected.spaceNewsCandidates.length, 2);
  assert.equal(selected.spaceNewsCandidates[0]?.id, 'sun-1');
  assert.equal(selected.spaceNewsCandidates[0]?.desk, 'space');
  assert.equal(selected.youtubeNewsCandidates.length, 1);
  assert.equal(selected.youtubeNewsCandidates[0]?.id, 'yt-1');
  assert.equal(selected.youtubeNewsCandidates[0]?.desk, 'youtube');
});

void test('Gemini orchestrator strictly excludes Space News, YouTube News, and projectLinkedStories even when passed', async () => {
  let capturedPrompt = '';

  const res = await runGeminiOrchestratedResearch(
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
      spaceNewsCandidates: [
        {
          id: 'sp-banned',
          desk: 'space',
          title: 'EXCLUDED_SPACE_NEWS_CANDIDATE',
          source: 'NASA',
          official: true,
          url: 'https://science.nasa.gov/excluded-space-news',
        },
      ],
      youtubeNewsCandidates: [
        {
          id: 'yt-banned',
          desk: 'youtube',
          title: 'EXCLUDED_YT_NEWS_CANDIDATE',
          source: 'YouTube Blog',
          official: true,
          url: 'https://blog.youtube/excluded-yt-news',
        },
      ],
      projectLinkedStories: [
        {
          id: 'linked-banned',
          title: 'EXCLUDED_LINKED_STORY',
          url: 'https://esa.int/excluded-linked-story',
        },
      ],
    },
    {
      deps: {
        callGemini: async (opts) => {
          capturedPrompt = opts.prompt;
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
              acceptedChannels: [],
              acceptedNews: [
                {
                  id: 'sp-banned',
                  title: 'EXCLUDED_SPACE_NEWS_CANDIDATE',
                  source: 'NASA',
                  official: true,
                  url: 'https://science.nasa.gov/excluded-space-news',
                  keyTakeaway: 'Must be stripped.',
                  epistemicStatus: 'measured',
                },
              ],
              acceptedYouTubeUpdates: [
                {
                  title: 'EXCLUDED_YT_NEWS_CANDIDATE',
                  source: 'YouTube Blog',
                  url: 'https://blog.youtube/excluded-yt-news',
                  relevanceNote: 'Must be stripped.',
                },
              ],
              rejectedItems: [],
              webFindings: [],
              qualityPassed: true,
              completenessNoteFa: 'فقط ۴ موتور داخلی استفاده شد.',
            }),
            model: 'gemini-4-hydrogen',
            grounded: false,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
      },
    },
  );

  assert.equal(capturedPrompt.includes('EXCLUDED_SPACE_NEWS_CANDIDATE'), false);
  assert.equal(capturedPrompt.includes('EXCLUDED_YT_NEWS_CANDIDATE'), false);
  assert.equal(capturedPrompt.includes('EXCLUDED_LINKED_STORY'), false);
  assert.equal(res.audit.acceptedNews.length, 0);
  assert.equal(res.audit.acceptedYouTubeUpdates.length, 0);
  assert.equal(res.counts.spaceNewsRaw, 0);
  assert.equal(res.counts.spaceNewsAccepted, 0);
  assert.equal(res.counts.youtubeNewsRaw, 0);
  assert.equal(res.counts.youtubeNewsAccepted, 0);
});

void test('buildProjectPrompt reacts live to Studio toggles with Gemini packet and enforces Manual Mode isolation', () => {
  const sampleGemini: GeminiResearchResult = {
    topic: 'Sun',
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'mechanism_scale',
    selectedCosyCodes: ['A', 'D', 'P'],
    roundsCompleted: 1,
    modelUsed: 'gemini-4-hydrogen',
    grounded: true,
    fallbackHistory: [],
    lastPlan: {
      rationaleFa: 'بررسی دقیق خورشید',
      youtubeSearch: {
        query: 'Sun corona physics',
        order: 'relevance',
        duration: 'long',
        days: 365,
        count: 15,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'Parker Solar Probe',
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
    },
    audit: {
      acceptedVideos: [
        {
          videoId: 'vidRealSun1',
          title: 'What NASA Just Discovered Inside the Sun',
          channel: 'Astrum',
          tab: 'opportunityRadar',
          reason: 'Strong astrophysics benchmark',
          url: 'https://www.youtube.com/watch?v=vidRealSun1',
        },
      ],
      acceptedChannels: [],
      acceptedNews: [
        {
          id: 'sp-1',
          title: 'Parker Solar Probe Corona Update',
          source: 'NASA',
          official: true,
          url: 'https://science.nasa.gov/parker',
          keyTakeaway: 'Direct coronal magnetic boundary measurements.',
          epistemicStatus: 'measured',
        },
      ],
      acceptedYouTubeUpdates: [],
      rejectedItems: [
        {
          tab: 'youtubeSearch',
          label: 'Sun Music Video',
          idOrHandle: 'm1',
          reason: 'Music homonym',
        },
      ],
      webFindings: [
        {
          title: 'Coronal Heating Switchbacks',
          url: 'https://science.nasa.gov/switchbacks',
          sourceName: 'NASA',
          publishedOrYear: '2026',
          keyFact: 'Magnetic switchbacks release stored field energy in the corona.',
          epistemicStatus: 'measured',
        },
      ],
      episodeBrief: {
        unfairAdvantageAngle: 'Fly inside the Alfven critical surface.',
        keyPhysicalMechanisms: ['Magnetic reconnection in the solar corona'],
        commonMisconceptions: ['The Sun burns like chemical fire'],
        openQuestions: ['Nanoflare energy fraction'],
        recommendedTitles: ['Inside the Sun Boundary NASA Touched'],
        recommendedHooks: ['Why a million-degree halo wraps a cooler star surface'],
        seoPrimaryKeywords: ['parker solar probe', 'solar corona'],
        disambiguatedSearchQueries: ['NASA Parker Solar Probe corona'],
        persianSummaryFa: 'خلاصه فارسی خورشید',
      },
      qualityPassed: true,
      completenessNoteFa: 'کامل',
      refinementNeeded: false,
    },
    groundedSources: [{ title: 'NASA', url: 'https://science.nasa.gov/parker' }],
    searchQueries: ['Parker Solar Probe'],
    counts: {
      youtubeRaw: 5,
      youtubeAccepted: 1,
      radarRaw: 4,
      radarAccepted: 1,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 0,
      spaceNewsRaw: 1,
      spaceNewsAccepted: 1,
      youtubeNewsRaw: 0,
      youtubeNewsAccepted: 0,
      rejectedTotal: 1,
      webFindingsCount: 1,
      groundedSourcesCount: 1,
    },
    warnings: [],
    completedAt: Date.now(),
  };

  const baseProject = {
    id: 'proj-sun',
    name: 'Sun',
    description: 'Why the corona is hotter than the photosphere',
    storyIds: [],
    videoIds: [],
    createdAt: 1000,
    updatedAt: 2000,
  };

  const emptyOffline = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
  });
  assert.equal(emptyOffline.isEmpty, true);

  const phase2WithGemini = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    workflow: 'phase2',
    selectedAngle: 'How NASA Crossed the Alfven Surface',
    mode: 'short',
    tone: 'calm',
    targetLength: '45-60s',
    includeChannelIdentity: false,
    includeCosyVoicePlan: false,
    requireWebVerification: false,
    persianStyle: 'faithful',
    geminiResearch: sampleGemini,
  });

  assert.equal(phase2WithGemini.isEmpty, false);
  assert.ok(phase2WithGemini.audit.readinessScore > emptyOffline.audit.readinessScore);
  assert.match(phase2WithGemini.prompt, /# GEMINI STRATEGIC & SCIENTIFIC INTELLIGENCE PACKET/);
  assert.match(phase2WithGemini.prompt, /How NASA Crossed the Alfven Surface/);
  assert.match(phase2WithGemini.prompt, /Magnetic switchbacks release stored field energy/);
  assert.ok(!phase2WithGemini.prompt.includes('MASTER REFERENCE 1'));
  assert.ok(!phase2WithGemini.prompt.includes('MASTER REFERENCE 2'));
  assert.match(phase2WithGemini.persianAuditPrompt, /وفادار، خط‌به‌خط/);

  // Manual mode isolation: Gemini research packet must NOT leak into prompt.
  const manualPrompt = buildProjectPrompt({
    project: baseProject,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    tone: 'scientific',
    promptSourceMode: 'manual',
    manualTopic: 'Rogue Planets Drift Without Any Star',
    manualBrief: 'Focus on gravitational microlensing detection.',
    geminiResearch: sampleGemini,
  });
  assert.match(manualPrompt.prompt, /Manual Topic-Only/);
  assert.match(manualPrompt.prompt, /Rogue Planets Drift Without Any Star/);
  assert.ok(!manualPrompt.prompt.includes('# GEMINI STRATEGIC & SCIENTIFIC INTELLIGENCE PACKET'));
});

void test('runGeminiScriptAudit forwards grounded Gemini researchContext facts for epistemic checking', async () => {
  let capturedPrompt = '';
  const out = await runGeminiScriptAudit(
    {
      scriptText: 'Parker Solar Probe touched the corona using magnetic switchbacks.',
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
      pillar: 'defies_expectations',
      narrativeMode: 'mechanism_scale',
      productionLevel: 'standard',
      mode: 'long',
      tone: 'scientific',
      workflow: 'single',
      lengthLabel: '12-15 min',
      audienceDepth: 'broad',
      includeCosyVoicePlan: true,
      cosyVoiceCodes: ['A', 'D'],
      researchContext: {
        unfairAdvantageAngle: 'In-situ corona measurements inside the Alfven boundary.',
        keyFacts: ['Photosphere is ~5,800 K while corona exceeds 1 million K.'],
        misconceptions: ['The Sun burns coal or chemical fire.'],
        verifiedUrls: ['https://science.nasa.gov/parker'],
      },
    },
    {
      callGemini: async (opts) => {
        capturedPrompt = opts.prompt;
        return {
          text: JSON.stringify({
            overallScore: 86,
            humanScore: 88,
            rhythmScore: 84,
            epistemicScore: 90,
            ttsScore: 85,
            verdictLabelFa: 'آماده تولید',
            summaryFa: 'متن منطبق با یافته‌های علمی پژوهش است.',
            issues: [],
            fixPromptEn: '',
          }),
          model: 'gemini-4-hydrogen',
          grounded: false,
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [],
        };
      },
    },
  );

  assert.match(capturedPrompt, /VERIFIED PROJECT RESEARCH CONTEXT/);
  assert.match(capturedPrompt, /5,800 K/);
  assert.match(capturedPrompt, /https:\/\/science\.nasa\.gov\/parker/);
  assert.equal(out.overallScore, 86);
});

void test('research-store hydrates and persists Gemini research + Studio prefs, supports legacy data, and cleans up on deleteProject', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  // 1) Legacy JSON without geminiResearchByProject or projectStudioPrefsByProject must hydrate cleanly
  const legacyHydrated = hydrateResearchSections({
    search: JSON.stringify({
      searchHistory: ['black hole'],
      savedSearches: [],
      lastSearch: null,
    }),
  });
  assert.equal(legacyHydrated.corruptSections.length, 0);
  assert.deepEqual(legacyHydrated.state.geminiResearchByProject, {});
  assert.deepEqual(legacyHydrated.state.projectStudioPrefsByProject, {});

  // 2) Full round-trip + pre-ready replay + deleteProject cleanup
  const hydrated = hydrateResearchSections({
    projects: JSON.stringify([
      {
        id: 'proj-g1',
        name: 'Sun',
        storyIds: [],
        videoIds: [],
        createdAt: now,
        updatedAt: now,
      },
    ]),
    search: JSON.stringify({
      searchHistory: [],
      savedSearches: [],
      lastSearch: null,
      geminiResearchByProject: {
        'proj-g1': {
          topic: 'Sun',
          englishPrompt: 'Prompt text',
          persianAuditPrompt: 'ممیزی',
          resolvedPillar: 'defies_expectations',
          resolvedNarrativeMode: 'mechanism_scale',
          selectedCosyCodes: ['A', 'D'],
          roundsCompleted: 1,
          modelUsed: 'gemini-4-hydrogen',
          grounded: true,
          fallbackHistory: [],
          lastPlan: {
            rationaleFa: 'برنامه تحقیق',
            youtubeSearch: {
              query: 'Sun corona',
              order: 'relevance',
              duration: 'long',
              days: 365,
              count: 15,
              language: 'en',
              region: '',
            },
            opportunityRadar: {
              query: 'Sun astrophysics',
              order: 'viewCount',
              duration: 'long',
              days: 180,
              count: 20,
              language: 'en',
            },
            channelAnalyzerTargets: ['@astrumspace'],
            pythonScout: {
              enabled: false,
              topic: 'Sun',
              since: 'month',
              length: 'long',
              sort: 'breakout',
              maxResults: 15,
            },
          },
          audit: {
            acceptedVideos: [],
            acceptedChannels: [],
            acceptedNews: [],
            acceptedYouTubeUpdates: [],
            rejectedItems: [],
            webFindings: [],
            qualityPassed: true,
            completenessNoteFa: 'تکمیل',
            refinementNeeded: false,
          },
          groundedSources: [],
          searchQueries: [],
          counts: {
            youtubeRaw: 0,
            youtubeAccepted: 0,
            radarRaw: 0,
            radarAccepted: 0,
            pythonRaw: 0,
            pythonAccepted: 0,
            channelsRaw: 0,
            channelsAccepted: 0,
            spaceNewsRaw: 0,
            spaceNewsAccepted: 0,
            youtubeNewsRaw: 0,
            youtubeNewsAccepted: 0,
            rejectedTotal: 0,
            webFindingsCount: 0,
            groundedSourcesCount: 0,
          },
          warnings: [],
          completedAt: now,
        },
      },
      projectStudioPrefsByProject: {
        'proj-g1': {
          workflow: 'phase2',
          tone: 'calm',
          updatedAt: now,
        },
      },
    }),
  });

  assert.equal(hydrated.corruptSections.length, 0);
  assert.equal(hydrated.state.geminiResearchByProject['proj-g1']?.modelUsed, 'gemini-4-hydrogen');
  assert.equal(hydrated.state.projectStudioPrefsByProject['proj-g1']?.workflow, 'phase2');

  const updatedPrefs = replayPreReadyMutations(hydrated.state, [
    {
      section: 'search',
      op: 'setProjectStudioPrefs',
      projectId: 'proj-g1',
      patch: { mode: 'short', persianStyle: 'faithful' },
      updatedAt: now + 500,
    },
  ]);
  assert.equal(updatedPrefs.state.projectStudioPrefsByProject['proj-g1']?.workflow, 'phase2');
  assert.equal(updatedPrefs.state.projectStudioPrefsByProject['proj-g1']?.mode, 'short');
  assert.equal(updatedPrefs.state.projectStudioPrefsByProject['proj-g1']?.persianStyle, 'faithful');

  const afterDelete = replayPreReadyMutations(updatedPrefs.state, [
    { section: 'projects', op: 'deleteProject', projectId: 'proj-g1' },
  ]);
  assert.equal(afterDelete.state.projects.length, 0);
  assert.equal(afterDelete.state.geminiResearchByProject['proj-g1'], undefined);
  assert.equal(afterDelete.state.projectStudioPrefsByProject['proj-g1'], undefined);
  assert.ok(afterDelete.sections.includes('search'));
});

void test('Gemini orchestrator parses scout.py Title-Case rows, backfills stats/tab from raw snapshots, and sends complete four-engine snapshot to Gemini', async () => {
  let auditSystem = '';
  let auditPrompt = '';

  const res = await runGeminiOrchestratedResearch(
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
      voiceCard: 'Sharp visual metaphors, zero hype.',
      customFocus: 'Focus on Alfven critical surface.',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: true,
    },
    {
      deps: {
        callGemini: async (opts) => {
          if (!auditPrompt || opts.prompt.includes('pyTitle1234')) {
            auditSystem = opts.systemInstruction ?? '';
            auditPrompt = opts.prompt;
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [
                {
                  videoId: 'pyTitle1234',
                  title: 'Inside the Alfven Boundary',
                  channel: 'PBS Space Time',
                  tab: 'python_scout',
                  reason: 'Breakout solar physics video',
                },
                {
                  videoId: 'vidRealSun1',
                  title: 'What NASA Just Discovered Inside the Sun',
                  channel: 'Astrum',
                  tab: 'youtubeSearch',
                  reason: 'Strong Radar breakout',
                },
              ],
              acceptedChannels: [],
              rejectedItems: [
                {
                  tab: 'opportunity_radar',
                  label: 'Sun vlog',
                  idOrHandle: 'vidTiny200',
                  reason: 'Small channel',
                },
              ],
              webFindings: [],
              qualityPassed: true,
              completenessNoteFa: 'خوب',
            }),
            model: 'gemini-4-hydrogen',
            grounded: false,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
        runPythonScout: async () => ({
          ok: true,
          topic: 'Solar corona NASA',
          workbookFileName: 'scout.xlsx',
          quota: { searchCalls: 1, generalUnits: 2 },
          warnings: [],
          error: null,
          rows: [
            {
              'Video ID': 'pyTitle1234',
              Title: 'Inside the Alfven Boundary',
              Creator: 'PBS Space Time',
              Subscribers: 3200000,
              Views: 950000,
              'Views/Sub': 0.3,
              'Momentum Score': 78,
              Published: '2026-11-20',
              Format: 'Long',
              CustomColumnScore: 99,
              'Video Link': 'https://www.youtube.com/watch?v=pyTitle1234',
            },
          ],
        }),
      },
    },
  );

  // Full Python Scout row + custom columns reached Gemini snapshot payload intact.
  assert.match(auditPrompt, /pyTitle1234/);
  assert.match(auditPrompt, /Inside the Alfven Boundary/);
  assert.match(auditPrompt, /950000/);
  assert.match(auditPrompt, /CustomColumnScore/);
  assert.match(auditSystem, /Sharp visual metaphors, zero hype\./);
  assert.match(auditSystem, /Focus on Alfven critical surface\./);

  // Tab attribution & stats grounded in raw snapshots.
  assert.equal(res.counts.pythonRaw, 1);
  assert.equal(res.counts.pythonAccepted, 1);
  assert.equal(res.counts.radarAccepted, 1);
  assert.equal(res.counts.youtubeAccepted, 0);
  const pyAccepted = res.audit.acceptedVideos.find((v) => v.videoId === 'pyTitle1234');
  assert.equal(pyAccepted?.tab, 'pythonScout');
  assert.equal(pyAccepted?.views, '950000');
  assert.equal(pyAccepted?.subscribers, '3200000');
  assert.equal(pyAccepted?.viewsPerSub, '0.3');
  assert.equal(res.audit.rejectedItems[0]?.tab, 'opportunityRadar');
  assert.equal(res.researchSnapshot?.pythonScout.status, 'ok');
  assert.equal(res.researchSnapshot?.pythonScout.records[0]?.CustomColumnScore, 99);
});

void test('Gemini orchestrator widens empty Radar once, surfaces tool errors into warnings, and preserves snapshot', async () => {
  const radarQueries: Array<{ days: number; order: string; duration: string }> = [];

  const res = await runGeminiOrchestratedResearch(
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
      isAndroid: true,
    },
    {
      deps: {
        callGemini: async () => ({
          text: JSON.stringify({
            acceptedVideos: [
              {
                videoId: 'ytA',
                title: 'Solar Corona Explained',
                channel: 'Astrum',
                tab: 'youtubeSearch',
                reason: 'Relevant',
              },
              {
                videoId: 'ytB',
                title: 'Parker Probe Touching the Sun',
                channel: 'PBS Space Time',
                tab: 'youtubeSearch',
                reason: 'Relevant',
              },
              {
                videoId: 'vidRealSun1',
                title: 'What NASA Just Discovered Inside the Sun',
                channel: 'Astrum',
                tab: 'opportunityRadar',
                reason: 'Radar breakout',
              },
            ],
            acceptedChannels: [],
            rejectedItems: [],
            webFindings: [],
            qualityPassed: true,
            completenessNoteFa: 'تکمیل شد.',
          }),
          model: 'gemini-4-hydrogen',
          grounded: false,
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [],
        }),
        runYouTubeSearch: async () => [
          {
            id: 'ytA',
            title: 'Solar Corona Explained',
            channel: 'Astrum',
            channelId: 'UCastrum12345678901234',
            description: '',
            stats: [{ label: 'Views', count: '500000' }],
          },
          {
            id: 'ytB',
            title: 'Parker Probe Touching the Sun',
            channel: 'PBS Space Time',
            channelId: 'UCpbs00000000000000000',
            description: '',
            stats: [{ label: 'Views', count: '700000' }],
          },
        ],
        runRadarSearch: async (_q, opts) => {
          radarQueries.push({ days: opts.days, order: opts.order, duration: opts.duration });
          if (opts.days <= 365) {
            return { ...mockRadar, candidates: [], analyzedVideos: 0, scoredVideos: 0 };
          }
          return mockRadar;
        },
        runChannelAudit: async () => mockChannel,
        runPythonScout: async () => {
          throw new Error('Python bridge timeout');
        },
      },
    },
  );

  assert.ok(
    radarQueries.some((q) => q.days === 730 && q.order === 'relevance' && q.duration === 'any'),
  );
  assert.equal(res.counts.youtubeAccepted, 2);
  assert.equal(res.counts.radarAccepted, 1);
  assert.equal(res.researchSnapshot?.pythonScout.status, 'failed');
  assert.ok(
    res.warnings.some((w) => w.includes('پایتون اسکات') && w.includes('Python bridge timeout')),
  );
});

void test('Gemini orchestrator repairs malformed synthesis JSON in at most 2 calls (1 primary + 1 repair)', async () => {
  let callNum = 0;
  const res = await runGeminiOrchestratedResearch(
    {
      topic: 'Sun',
      geminiApiKey: 'GEMINI_KEY',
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
      requireWebVerification: false,
      isAndroid: false,
    },
    {
      enableFunctionCalling: false,
      deps: {
        callGemini: async () => {
          callNum += 1;
          if (callNum === 1) {
            return {
              text: '{"acceptedVideos":[], "episodeBrief":{"unfairAdvantageAngle":"Truncated',
              model: 'gemini-helium',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              episodeBrief: {
                unfairAdvantageAngle: 'Repaired solar angle',
                keyPhysicalMechanisms: ['Alfven waves'],
                commonMisconceptions: [],
                openQuestions: [],
                recommendedTitles: ['Solar Corona Mystery'],
                recommendedHooks: [],
                seoPrimaryKeywords: ['solar corona'],
                disambiguatedSearchQueries: ['NASA Parker Solar Probe'],
                persianSummaryFa: 'خلاصه بازیابی‌شده',
              },
              qualityPassed: true,
              completenessNoteFa: 'بازیابی JSON انجام شد.',
            }),
            model: 'gemini-4-hydrogen',
            grounded: false,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
      },
    },
  );

  assert.equal(callNum, 2);
  assert.ok((res.httpAttempts ?? 0) <= 3);
  assert.equal(res.audit.episodeBrief?.unfairAdvantageAngle, 'Repaired solar angle');
});

void test('selectNewsCandidatesForGemini uses word boundaries and drops zero-match filler when strong topic matches exist', () => {
  const now = Date.now();
  const spaceItems: Story[] = [
    {
      id: 'noise-sunday',
      title: 'Sunday Sunscreen Guide for Summer Trips',
      url: 'https://example.org/sunday-sunscreen',
      summary: 'Best SPF lotion for Sunday beach days.',
      body: '',
      source: 'Lifestyle',
      publisher: 'Lifestyle',
      official: false,
      date: now,
    },
    {
      id: 'noise-filler',
      title: 'New Mars Rover Wheel Design',
      url: 'https://example.org/mars-wheel',
      summary: 'Martian dust durability.',
      body: '',
      source: 'SpaceSite',
      publisher: 'SpaceSite',
      official: true,
      date: now,
    },
    {
      id: 'match-1',
      title: 'NASA Parker Probe Measures Sun Corona',
      url: 'https://science.nasa.gov/sun-1',
      summary: 'Solar corona data.',
      body: '',
      source: 'NASA',
      publisher: 'NASA',
      official: true,
      date: now - 86_400_000,
    },
    {
      id: 'match-2',
      title: 'ESA Solar Orbiter Tracks Sun Flare Plasma',
      url: 'https://esa.int/sun-2',
      summary: 'Magnetic reconnection in the Sun.',
      body: '',
      source: 'ESA',
      publisher: 'ESA',
      official: true,
      date: now - 2 * 86_400_000,
    },
    {
      id: 'match-3',
      title: 'New Study Explains Sun Magnetic Switchbacks',
      url: 'https://nature.com/sun-3',
      summary: 'Heliophysics findings on the Sun.',
      body: '',
      source: 'Nature',
      publisher: 'Nature',
      official: false,
      date: now - 3 * 86_400_000,
    },
  ];

  const selected = selectNewsCandidatesForGemini({
    topic: 'Sun',
    spaceItems,
    youtubeItems: [],
    maxSpace: 10,
  });

  const ids = selected.spaceNewsCandidates.map((c) => c.id);
  assert.equal(ids.includes('noise-sunday'), false);
  assert.equal(ids.includes('noise-filler'), false);
  assert.deepEqual(ids.sort(), ['match-1', 'match-2', 'match-3']);
});

void test('gemini-client treats limit:0 as unavailable model (not daily quota) and does not poison session grounding on transient empty search response', async () => {
  const session = createGeminiSession();

  const r1 = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'test',
    selectedModel: 'auto',
    session,
    fetchImpl: limitZeroFetch,
  });
  assert.equal(r1.model, 'gemini-4-hydrogen');
  assert.equal(session.exhaustedDailyModels.has('gemini-helium'), false);

  const emptySearchSession = createGeminiSession();
  const r2 = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'audit',
    selectedModel: 'gemini-4-hydrogen',
    enableGoogleSearch: true,
    session: emptySearchSession,
    fetchImpl: emptySearchFetch,
  });
  assert.equal(r2.grounded, false);
  assert.equal(emptySearchSession.groundingBlocked, false);
});

const liveScienceMockFetch: typeof fetch = async (input) => {
  const url = getRequestUrl(input);
  if (url.includes('spaceflightnewsapi.net')) {
    return makeJsonResponse(200, {
      results: [
        {
          id: 901,
          title: 'NASA Parker Solar Probe Measures Magnetic Switchbacks',
          news_site: 'NASA',
          published_at: '2026-02-10T12:00:00Z',
          url: 'https://science.nasa.gov/parker-switchbacks',
          summary: 'In-situ corona data from the Alfvén critical surface.',
        },
        {
          id: 902,
          title: 'Blocked Localhost URL',
          news_site: 'Bad',
          published_at: '2026-02-10T12:00:00Z',
          url: 'http://127.0.0.1/secret',
          summary: 'Should be filtered out.',
        },
      ],
    });
  }
  if (url.includes('export.arxiv.org')) {
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>
       <feed xmlns="http://www.w3.org/2005/Atom">
         <entry>
           <id>http://arxiv.org/abs/2602.12345v1</id>
           <published>2026-02-08T10:00:00Z</published>
           <title>Alfvén Wave Heating in the Solar Corona</title>
           <summary>Direct spacecraft measurements of turbulent dissipation inside the corona.</summary>
           <author><name>A. Solar</name></author>
           <author><name>B. Plasma</name></author>
         </entry>
       </feed>`,
      { status: 200, headers: { 'Content-Type': 'application/atom+xml' } },
    );
  }
  if (url.includes('api.openalex.org')) {
    return new Response('rate limited', { status: 429 });
  }
  return new Response('not found', { status: 404 });
};

const lightTierFetch: typeof fetch = async (input) => {
  const model = getModelFromUrl(getRequestUrl(input));
  return makeJsonResponse(200, {
    candidates: [
      {
        finishReason: 'STOP',
        content: { parts: [{ text: `ok:${model}` }] },
      },
    ],
  });
};

void test('GeminiQuotaLedger tracks Pacific-day exhaustion, RPM pacing, task-tier routing, and TTL cache', () => {
  const ledger = new GeminiQuotaLedger(Date.UTC(2026, 5, 1, 20, 0, 0));
  const t0 = Date.UTC(2026, 5, 1, 20, 0, 0);

  ledger.markModelExhaustedToday('gemini-helium', t0);
  assert.equal(ledger.isModelExhaustedToday('gemini-helium', t0), true);
  // Next Pacific day clears daily exhaustion automatically
  assert.equal(ledger.isModelExhaustedToday('gemini-helium', t0 + 36 * 60 * 60_000), false);

  ledger.recordModelRequest('gemini-3.5-flash-lite', t0);
  const wait = ledger.getRecommendedWaitMs(
    'gemini-3.5-flash-lite',
    { minSpacingMs: 1400 },
    t0 + 200,
  );
  assert.equal(wait, 1200);

  ledger.markModelCooldown('gemini-4-hydrogen', 5000, t0);
  assert.equal(ledger.getModelCooldownMs('gemini-4-hydrogen', t0 + 1000), 4000);

  const serialized = ledger.serialize(t0);
  const restored = new GeminiQuotaLedger(t0);
  restored.hydrate(serialized, t0);
  assert.equal(restored.getModelCooldownMs('gemini-4-hydrogen', t0 + 1000), 4000);

  const routed = orderModelsForTaskTier(
    ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash', 'gemini-3.5-flash-lite'],
    'light',
  );
  assert.equal(routed[0], 'gemini-3.5-flash-lite');
  assert.equal(routed[1], 'gemini-3.5-flash');

  const cache = createTtlCache<string>({ ttlMs: 5000, maxEntries: 2 });
  cache.set('a', '1', t0);
  cache.set('b', '2', t0);
  assert.equal(cache.get('a', t0 + 100), '1');
  cache.set('c', '3', t0 + 200);
  assert.equal(cache.get('b', t0 + 250), undefined);
  assert.equal(cache.get('a', t0 + 250), '1');
});

void test('generateWithGemini routes light tasks to high-RPD Flash-Lite models in auto mode', async () => {
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'plan json',
    selectedModel: 'auto',
    taskTier: 'light',
    fetchImpl: lightTierFetch,
  });
  assert.equal(res.model, 'gemini-3.5-flash-lite');
});

void test('searchLiveScienceAndNews parses SNAPI and arXiv, blocks unsafe URLs, survives partial failure, and reconstructs OpenAlex abstracts', async () => {
  const abstract = reconstructOpenAlexAbstract({
    Solar: [0],
    wind: [1],
    heats: [2],
    plasma: [3],
  });
  assert.equal(abstract, 'Solar wind heats plasma');

  const out = await searchLiveScienceAndNews({
    newsQuery: 'Parker Solar Probe',
    paperQuery: 'solar corona Alfven',
    fetchImpl: liveScienceMockFetch,
  });
  assert.equal(out.articles.length, 1);
  assert.equal(out.articles[0]?.official, true);
  assert.equal(out.papers.length, 1);
  assert.equal(out.papers[0]?.provider, 'arxiv');
  assert.match(out.papers[0]?.url ?? '', /^https:\/\/arxiv\.org\/abs\/2602\.12345v1$/);
  assert.equal(out.errors.length, 1);
  assert.match(out.errors[0] ?? '', /OpenAlex HTTP 429/);
});

void test('discoverTopChannelsFromSnapshot ranks multi-source real UC channelIds and rejects music/tiny channels', () => {
  const realChannelId = 'UCs0larPhY51csHub1234567';
  const musicChannelId = 'UCmu51cVevoChannel123456';
  const tinyChannelId = 'UCt1nySpaceChannel123456';
  const radar = analyzeOpportunityVideos(
    [
      {
        id: 'rd1',
        title: 'Parker Probe Breakthrough',
        channel: 'Solar Physics Hub',
        channelId: realChannelId,
        duration: '16:00',
        date: '2026-02-01T00:00:00Z',
        description: '',
        stats: [{ label: 'views', count: '400000' }],
      },
      {
        id: 'rd2',
        title: 'Tiny Channel Sun Video',
        channel: 'Tiny Space',
        channelId: tinyChannelId,
        duration: '8:00',
        date: '2026-02-01T00:00:00Z',
        description: '',
        stats: [{ label: 'views', count: '5000' }],
      },
    ],
    Date.UTC(2026, 1, 10),
    {
      query: 'Sun corona',
      subscriberCounts: {
        [realChannelId]: 100_000,
        [tinyChannelId]: 800,
      },
    },
  );
  const ranked = discoverTopChannelsFromSnapshot({
    youtubeVideos: [
      {
        id: 'yt1',
        title: 'Coronal Heating Explained',
        channel: 'Solar Physics Hub',
        channelId: realChannelId,
        duration: '14:00',
        date: '2026-01-01T00:00:00Z',
        description: '',
        stats: [{ label: 'Views', count: '850K' }],
      },
      {
        id: 'yt2',
        title: 'Walkin On The Sun',
        channel: 'Smash Mouth VEVO',
        channelId: musicChannelId,
        duration: '3:20',
        date: '2026-01-01T00:00:00Z',
        description: '',
        stats: [{ label: 'Views', count: '90M' }],
      },
    ],
    radarAnalysis: radar,
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
    scienceResult: null,
  });

  assert.equal(ranked.length, 1);
  assert.equal(ranked[0]?.channelId, realChannelId);
  assert.deepEqual(ranked[0]?.sources.sort(), ['Radar', 'YT']);
});

void test('orchestrator runs iterative function calling + dynamic channel discovery with zero app science search', async () => {
  const seenTiers: Array<string | undefined> = [];
  const auditedTargets: string[] = [];
  let scienceCalls = 0;
  let radarCalls = 0;
  let ytCalls = 0;
  let geminiTurn = 0;

  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Parker Solar Probe',
      geminiApiKey: 'GKEY',
      youtubeApiKey: 'YKEY',
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      isAndroid: false,
    },
    {
      deps: {
        callGemini: async (opts) => {
          geminiTurn += 1;
          seenTiers.push(opts.taskTier);
          if (geminiTurn === 1) {
            return {
              text: '',
              functionCalls: [
                {
                  id: 'p-yt',
                  name: 'search_youtube_videos',
                  args: { query: 'Parker Solar Probe' },
                },
                {
                  id: 'p-rad',
                  name: 'run_opportunity_radar',
                  args: { query: 'Parker Solar Probe physics' },
                },
              ],
              model: 'gemini-helium',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          if (geminiTurn === 2) {
            return {
              text: '',
              functionCalls: [
                {
                  id: 'p-ch',
                  name: 'analyze_youtube_channel',
                  args: { channelTarget: 'UCrealS0larChannel123456' },
                },
              ],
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
                  videoId: 'ytPark1',
                  title: 'How Parker Survives the Corona',
                  channel: 'Real Solar Channel',
                  tab: 'youtubeSearch',
                  reason: 'Strong mechanism explainer',
                  url: 'https://www.youtube.com/watch?v=ytPark1',
                },
                {
                  videoId: 'rdPark2',
                  title: 'Solar Corona Mystery Solved',
                  channel: 'Real Solar Channel',
                  tab: 'opportunityRadar',
                  reason: 'Breakout solar physics video',
                  url: 'https://www.youtube.com/watch?v=rdPark2',
                },
              ],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [
                {
                  title: 'Alfvén Wave Heating in the Solar Corona',
                  url: 'https://arxiv.org/abs/2602.12345v1',
                  sourceName: 'arXiv (astro-ph)',
                  publishedOrYear: '2026-02-08',
                  keyFact: 'Direct measurements of turbulent dissipation.',
                  epistemicStatus: 'measured',
                  evidenceClassification: 'PREPRINT',
                  isPreprint: true,
                  peerReviewed: false,
                },
              ],
              qualityPassed: true,
              completenessNoteFa: 'کامل شد.',
            }),
            model: 'gemini-helium',
            grounded: true,
            groundedSources: [
              {
                title: 'Alfvén Wave Heating in the Solar Corona',
                url: 'https://arxiv.org/abs/2602.12345v1',
              },
            ],
            searchQueries: ['site:arxiv.org Parker Solar Probe Alfven waves'],
            fallbackHistory: [],
          };
        },
        runScienceSearch: async () => {
          scienceCalls += 1;
          return { newsQuery: '', paperQuery: '', articles: [], papers: [], errors: [] };
        },
        runYouTubeSearch: async () => {
          ytCalls += 1;
          return [
            {
              id: 'ytPark1',
              title: 'How Parker Survives the Corona',
              channel: 'Real Solar Channel',
              channelId: 'UCrealS0larChannel123456',
              duration: '15:00',
              date: '2026-02-01T00:00:00Z',
              description: '',
              stats: [{ label: 'Views', count: '600K' }],
            },
          ];
        },
        runRadarSearch: async () => {
          radarCalls += 1;
          return analyzeOpportunityVideos(
            [
              {
                id: 'rdPark2',
                title: 'Solar Corona Mystery Solved',
                channel: 'Real Solar Channel',
                channelId: 'UCrealS0larChannel123456',
                duration: '14:00',
                date: '2026-02-05T00:00:00Z',
                description: '',
                stats: [{ label: 'views', count: '310000' }],
              },
            ],
            Date.UTC(2026, 1, 10),
            {
              query: 'Parker Solar Probe physics',
              subscriberCounts: { UCrealS0larChannel123456: 100_000 },
            },
          );
        },
        runChannelAudit: async (target) => {
          auditedTargets.push(target);
          return {
            ...mockChannel,
            channelId: 'UCrealS0larChannel123456',
          };
        },
      },
    },
  );

  assert.equal(result.orchestrationMode, 'function_calling');
  assert.ok(seenTiers.length >= 2);
  assert.equal(scienceCalls, 0);
  assert.equal(ytCalls, 1);
  assert.equal(radarCalls, 1);
  assert.equal(auditedTargets[0], 'UCrealS0larChannel123456');
  assert.equal(result.liveResearchStatus, 'grounded');
  assert.equal(result.audit.webFindings[0]?.evidenceClassification, 'PREPRINT');
  assert.equal(result.audit.webFindings[0]?.isPreprint, true);
  assert.equal(result.audit.webFindings[0]?.peerReviewed, false);

  const built = buildProjectPrompt({
    project: {
      id: 'p-parker',
      name: 'Parker Solar Probe',
      description: '',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    audienceDepth: 'deep',
    geminiResearch: result,
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
  });
  assert.match(built.prompt, /arxiv\.org\/abs\/2602\.12345v1/);
  assert.match(built.prompt, /PREPRINT \(NOT peer-reviewed\)/);
});

void test('buildGeminiFallbackChain strictly respects discoveredModels without injecting dead hardcoded IDs', () => {
  const chain = buildGeminiFallbackChain('auto', [
    'gemini-3.6-flash',
    'gemini-4-helium',
    'gemini-3.1-flash-lite',
  ]);
  assert.deepEqual(chain, ['gemini-4-helium', 'gemini-3.6-flash', 'gemini-3.1-flash-lite']);
  assert.equal(chain.includes('gemini-2.5-flash-lite'), false);
  assert.equal(chain.includes('gemini-3.5-flash-lite'), false);
  assert.equal(chain.includes('gemini-helium'), false);

  const selectedChain = buildGeminiFallbackChain('gemini-3.6-flash', [
    'gemini-3.6-flash',
    'gemini-4-helium',
  ]);
  assert.deepEqual(selectedChain, ['gemini-3.6-flash', 'gemini-4-helium']);
});

void test('GeminiQuotaLedger tracks unavailableModelsToday separately from exhaustedDailyModels and round-trips', () => {
  const now = Date.UTC(2026, 5, 10, 18, 0, 0);
  const ledger = new GeminiQuotaLedger(now);
  ledger.markModelUnavailableToday('gemini-2.5-flash-lite', now);
  ledger.markModelExhaustedToday('gemini-3.6-flash', now);
  ledger.setLastWorkingModel('gemini-2.5-flash-lite', now);

  assert.equal(ledger.isModelUnavailableToday('gemini-2.5-flash-lite', now), true);
  assert.equal(ledger.isModelExhaustedToday('gemini-2.5-flash-lite', now), false);
  assert.equal(ledger.getLastWorkingModel(now), undefined);

  const serialized = ledger.serialize(now);
  const restored = new GeminiQuotaLedger(now);
  restored.hydrate(serialized, now);
  assert.deepEqual(restored.getUnavailableModels(now), ['gemini-2.5-flash-lite']);
  assert.deepEqual(restored.getExhaustedModels(now), ['gemini-3.6-flash']);

  restored.clearUnavailableModels(now);
  assert.deepEqual(restored.getUnavailableModels(now), []);
  assert.deepEqual(restored.getExhaustedModels(now), ['gemini-3.6-flash']);
});

const rpmThen404Fetch: typeof fetch = async (input) => {
  const model = getModelFromUrl(getRequestUrl(input));
  if (model === 'gemini-4-helium') {
    return makeJsonResponse(429, {
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded for metric: RequestsPerMinute',
      },
    });
  }
  return makeJsonResponse(404, {
    error: { code: 404, status: 'NOT_FOUND', message: 'Model not found' },
  });
};

void test('generateWithGemini never lets a trailing 404 mask an earlier 429 RPM error', async () => {
  await assert.rejects(
    () =>
      generateWithGemini({
        apiKey: 'KEY',
        prompt: 'hello',
        selectedModel: 'auto',
        discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash-lite'],
        fetchImpl: rpmThen404Fetch,
      }),
    (err: unknown) => {
      assert.ok(err instanceof GeminiApiError);
      assert.equal(err.kind, 'rate_limit');
      assert.match(err.message, /RPM/);
      assert.match(err.message, /gemini-4-helium/);
      assert.match(err.message, /gemini-3\.5-flash-lite/);
      return true;
    },
  );
});

void test('generateWithGemini omits thinkingConfig when thinkingMode is none on Gemini 3/4 models', async () => {
  let hasThinkingConfig = true;
  const fakeFetch: typeof fetch = async (_input, init) => {
    const raw = typeof init?.body === 'string' ? init.body : '{}';
    hasThinkingConfig = raw.includes('thinkingConfig');
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    });
  };

  await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'Reply OK',
    selectedModel: 'gemini-4-helium',
    discoveredModels: ['gemini-4-helium'],
    thinkingMode: 'none',
    fetchImpl: fakeFetch,
  });

  assert.equal(hasThinkingConfig, false);
});

void test('verifyAndFilterUrlsAgainstEvidence drops hallucinated URLs and keeps canonicalized real sources', () => {
  const allowed = new Set(['https://arxiv.org/abs/2602.12345v1', 'https://science.nasa.gov/sun']);
  const auditPacket = {
    acceptedVideos: [],
    acceptedChannels: [],
    acceptedNews: [
      {
        id: 'n1',
        title: 'Real NASA story',
        source: 'NASA',
        official: true,
        url: 'https://science.nasa.gov/sun/?utm_source=test',
        keyTakeaway: 'Real finding',
        epistemicStatus: 'measured' as const,
      },
      {
        id: 'n2',
        title: 'Fake hallucinated URL',
        source: 'NASA',
        official: true,
        url: 'https://science.nasa.gov/made-up-discovery-9999',
        keyTakeaway: 'Invented',
        epistemicStatus: 'measured' as const,
      },
    ],
    acceptedYouTubeUpdates: [],
    rejectedItems: [],
    webFindings: [
      {
        title: 'Real arXiv Paper',
        url: 'https://arxiv.org/abs/2602.12345v1',
        sourceName: 'arXiv',
        publishedOrYear: '2026',
        keyFact: 'Measured magnetic reconnection.',
        epistemicStatus: 'measured' as const,
      },
      {
        title: 'Hallucinated Paper',
        url: 'https://arxiv.org/abs/9999.99999',
        sourceName: 'arXiv',
        publishedOrYear: '2026',
        keyFact: 'Fake.',
        epistemicStatus: 'hypothesis' as const,
      },
    ],
    qualityPassed: true,
    completenessNoteFa: 'ok',
    refinementNeeded: false,
  };

  const filtered = verifyAndFilterUrlsAgainstEvidence(auditPacket, allowed);
  assert.equal(filtered.droppedCount, 2);
  assert.equal(filtered.audit.acceptedNews.length, 1);
  assert.equal(filtered.audit.webFindings.length, 1);
  assert.equal(filtered.audit.acceptedNews[0]?.id, 'n1');
  assert.equal(filtered.audit.webFindings[0]?.title, 'Real arXiv Paper');
});

void test('runGeminiOrchestratedResearch auto-discovers models and returns structured synthesis for local prompt compilation', async () => {
  let stageCall = 0;
  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Parker Solar Probe Alfvén boundary',
      geminiApiKey: 'TEST_GEMINI_KEY',
      youtubeApiKey: 'TEST_YT_KEY',
      selectedModel: 'gemini-2.5-flash-lite',
      discoveredModels: [],
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'broad',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      maxRounds: 1,
      isAndroid: false,
    },
    {
      deps: {
        discoverModels: async () => ['gemini-4-helium', 'gemini-3.6-flash'],
        callGemini: async (opts) => {
          stageCall += 1;
          assert.deepEqual(opts.discoveredModels, ['gemini-4-helium', 'gemini-3.6-flash']);
          assert.equal(opts.selectedModel, 'auto');
          return {
            text: JSON.stringify({
              acceptedVideos: [
                {
                  videoId: 'vidHook123',
                  title: 'Touching the Sun Explained',
                  channel: 'Solar Lab',
                  tab: 'youtubeSearch',
                  views: '420K',
                  reason: 'Direct mission physics',
                  url: 'https://www.youtube.com/watch?v=vidHook123',
                },
              ],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [
                {
                  title: 'NASA Parker Solar Probe Crosses Alfvén Critical Surface',
                  url: 'https://science.nasa.gov/mission/parker-solar-probe/',
                  sourceName: 'NASA',
                  publishedOrYear: '2026',
                  keyFact: 'Crossed into sub-Alfvénic solar corona regime.',
                  epistemicStatus: 'measured',
                  evidenceClassification: 'INSTITUTIONAL RELEASE',
                  isPreprint: false,
                  peerReviewed: false,
                },
              ],
              competitorAnalysis: {
                strongestBreakouts: ['Touching the Sun Explained (420K views)'],
                channelOutperformers: ['Solar Lab'],
                commonTitlePatterns: ['Mystery at the edge of the Sun'],
                contentSaturation:
                  'Moderate for surface level, low for magnetic reconnection math.',
                audienceSignals: ['Viewers reward heat-shield thermal physics explanations'],
                overlookedGaps: ['Why sub-Alfvénic plasma decouples from solar wind'],
              },
              contentOpportunity: {
                competitorsAlreadyCovered: ['Closest perihelion speed milestone'],
                oversimplifiedAreas: ['Heat vs temperature in sparse corona'],
                unansweredQuestions: ['Why does the camera not melt inside the corona?'],
                differentiatedFinding: 'Low plasma density limits conductive heat flux.',
                unfairAdvantageAngle: 'Show-How-We-Know using WISPR + FIELDS sensor curves.',
                whyStronger: 'Moves past awe numbers into physical measurement proof.',
              },
              recommendedPackaging: {
                titleDirection: 'How NASA Touched a 2-Million-Degree Corona Without Melting',
                alternativeTitles: ['Inside the Sun Magnetic Boundary'],
                thumbnailTension: 'Glowing shield + 2M°C vs 1,400°C',
                openingHookConcept: 'Distinguish temperature from heat flux in 5 seconds.',
                firstScientificReveal: 'Show Alfvén Mach number dropping below 1.',
                seoKeywords: ['parker solar probe', 'alfven surface', 'solar corona'],
              },
              qualityPassed: true,
              completenessNoteFa: 'خوب',
              refinementNeeded: false,
            }),
            model: 'gemini-4-helium',
            grounded: true,
            groundedSources: [
              {
                title: 'NASA Parker Solar Probe',
                url: 'https://science.nasa.gov/mission/parker-solar-probe/',
              },
            ],
            searchQueries: ['Parker Solar Probe Alfven critical surface NASA'],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [
          {
            id: 'vidHook123',
            title: 'Touching the Sun Explained',
            channel: 'Solar Lab',
            channelId: 'UCrealS0larChannel123456',
            duration: '12:00',
            date: '2026-02-01T00:00:00Z',
            description: '00:00 Intro\n04:20 Alfven boundary',
            stats: [{ label: 'views', count: '420000' }],
          },
        ],
        runRadarSearch: async () =>
          analyzeOpportunityVideos([], Date.now(), {
            query: 'Parker Solar Probe corona',
          }),
        runChannelAudit: async () => mockChannel,
      },
    },
  );

  assert.ok(stageCall >= 1 && stageCall <= 8);
  assert.deepEqual(result.discoveredModelsUsed, ['gemini-4-helium', 'gemini-3.6-flash']);
  assert.equal(result.modelUsed, 'gemini-4-helium');
  assert.equal(result.orchestrationMode, 'function_calling');
  assert.equal(result.englishPrompt, '');
  assert.equal(
    result.competitorAnalysis?.overlookedGaps[0],
    'Why sub-Alfvénic plasma decouples from solar wind',
  );
  assert.equal(
    result.contentOpportunity?.unansweredQuestions[0],
    'Why does the camera not melt inside the corona?',
  );
  assert.ok(result.warnings.some((w) => w.includes('gemini-2.5-flash-lite')));
});

// ═══════════════════════════════════════════════════════════════════════════════
// MASTER UPGRADE: NATIVE FUNCTION CALLING, TOOL REGISTRY & SOURCE INTEGRITY
// ═══════════════════════════════════════════════════════════════════════════════

function buildTestToolContext(
  overrides?: Partial<GeminiToolExecutionContext>,
): GeminiToolExecutionContext {
  return {
    topic: 'JWST Hycean exoplanets',
    manualBrief: 'Focus on K2-18 b spectroscopy',
    selectedAngle: 'Measurement uncertainty vs headline hype',
    youtubeApiKey: 'YT_SECRET_TEST_KEY_999',
    geminiApiKey: 'GEM_SECRET_TEST_KEY_888',
    isAndroid: false,
    snapshot: {
      youtubeVideos: [],
      youtubeRuns: [],
      radarAnalysis: null,
      radarRuns: [],
      channelAnalyses: [],
      channelRuns: [],
      channelErrors: [],
      pythonResponse: null,
      pythonRuns: [],
      videoIntelById: new Map(),
      videoIntelRecords: [],
      videoIntelErrors: [],
    },
    budget: createGeminiToolBudget({ maxTotalExecutions: 8, maxPerTool: 2 }),
    runYouTubeSearch: async () => [
      {
        id: 'ytVid001abc',
        title: 'K2-18 b Explained',
        channel: 'Cool Worlds Lab',
        channelId: 'UCcoolworlds1234567890',
        duration: '18:00',
        date: '2026-02-01T00:00:00Z',
        description: 'Description text is NOT a transcript',
        stats: [],
      },
    ],
    runRadarSearch: async () => analyzeOpportunityVideos([], Date.now(), { query: 'K2-18 b' }),
    runChannelAudit: async () => {
      throw new Error('Channel lookup failed with key YT_SECRET_TEST_KEY_999');
    },
    runPythonScout: async () => ({
      ok: true,
      topic: 'K2-18 b',
      rows: [{ video_id: 'pyVid001abc', title: 'K2-18 b Breakout', views: 54000 }],
      workbookFileName: null,
      quota: { searchCalls: 1, generalUnits: 2 },
      warnings: [],
      error: null,
    }),
    fetchVideoIntel: async (video) => ({
      videoId: video.id,
      openingHook: '',
      excerpt: '',
      wordCount: 0,
      chapters: [],
      topComments: [],
      captionsError: 'no-captions',
      fetchedAt: Date.now(),
    }),
    ...overrides,
  };
}

void test('gemini-client preserves parallel functionCalls, rawContent thoughtSignature, and skips malformed calls', async () => {
  const capturedBodies: string[] = [];
  const fcFetch: typeof fetch = async (_url, init) => {
    capturedBodies.push(typeof init?.body === 'string' ? init.body : '');
    return makeJsonResponse(200, {
      candidates: [
        {
          content: {
            role: 'model',
            parts: [
              { text: 'Checking evidence first.' },
              {
                functionCall: { name: 'search_scientific_sources', args: { newsQuery: 'K2-18 b' } },
                thoughtSignature: 'SIG_ALPHA_12345',
              },
              {
                functionCall: { name: 'search_youtube_videos', args: { query: 'K2-18 b JWST' } },
              },
              {
                functionCall: { name: '', args: { bad: true } },
              },
            ],
          },
        },
      ],
    });
  };

  const session = createGeminiSession({ maxHttpAttempts: 8 });
  const res = await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'Research K2-18 b',
    selectedModel: 'gemini-3.6-flash',
    discoveredModels: ['gemini-3.6-flash'],
    functionDeclarations: GEMINI_TOOL_DECLARATIONS,
    toolConfig: { functionCallingConfig: { mode: 'AUTO' } },
    jsonMode: true,
    enableGoogleSearch: false,
    session,
    fetchImpl: fcFetch,
  });

  // Never send responseMimeType alongside functionDeclarations.
  const sentBody: unknown = JSON.parse(capturedBodies[0]);
  assert.ok(sentBody && typeof sentBody === 'object' && !Array.isArray(sentBody));
  const bodyObj = sentBody as { tools?: unknown; generationConfig?: Record<string, unknown> };
  assert.ok(Array.isArray(bodyObj.tools));
  assert.equal(
    bodyObj.generationConfig ? 'responseMimeType' in bodyObj.generationConfig : false,
    false,
  );
  assert.equal(res.text, 'Checking evidence first.');
  assert.equal(res.functionCalls?.length, 2);
  assert.equal(res.invalidFunctionCalls, 1);
  assert.equal(res.httpAttempts, 1);
  assert.equal(res.rawContent?.parts[1]?.thoughtSignature, 'SIG_ALPHA_12345');
  assert.equal(res.grounded, false);
});

const emptyGroundingFetch: typeof fetch = async () =>
  makeJsonResponse(200, {
    candidates: [
      {
        content: { parts: [{ text: '{"webFindings":[]}' }] },
        groundingMetadata: { webSearchQueries: ['mars water'], groundingChunks: [] },
      },
    ],
  });

void test('gemini-client sets grounded=false when google_search returns zero groundingChunks', async () => {
  const res = await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'Check mars water',
    selectedModel: 'gemini-3.6-flash',
    discoveredModels: ['gemini-3.6-flash'],
    enableGoogleSearch: true,
    fetchImpl: emptyGroundingFetch,
  });
  assert.equal(res.groundedSources.length, 0);
  assert.equal(res.grounded, false);
});

void test('gemini-client enforces maxHttpAttempts budget and throws budget_exhausted', async () => {
  let called = 0;
  const session = createGeminiSession({ maxHttpAttempts: 1 });
  const okFetch: typeof fetch = async () => {
    called += 1;
    return makeJsonResponse(200, {
      candidates: [{ content: { parts: [{ text: 'OK' }] } }],
    });
  };
  await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'First',
    selectedModel: 'gemini-3.6-flash',
    discoveredModels: ['gemini-3.6-flash'],
    session,
    fetchImpl: okFetch,
  });
  await assert.rejects(
    () =>
      generateWithGemini({
        apiKey: 'TEST_KEY',
        prompt: 'Second',
        selectedModel: 'gemini-3.6-flash',
        discoveredModels: ['gemini-3.6-flash'],
        session,
        fetchImpl: okFetch,
      }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'budget_exhausted',
  );
  assert.equal(called, 1);
});

void test('gemini-tools strict 5-tool allowlist, validation, secret redaction, dedupe, clamping, and missing metrics', async () => {
  const declaredNames = GEMINI_TOOL_DECLARATIONS.map((d) => d.name);
  assert.deepEqual([...declaredNames].sort(), [...GEMINI_TOOL_NAMES].sort());
  assert.deepEqual([...GEMINI_TOOL_NAMES].sort(), [
    'analyze_youtube_channel',
    'fetch_video_intelligence',
    'run_opportunity_radar',
    'run_python_scout',
    'search_youtube_videos',
  ]);
  // Ensure no declaration asks for an API key.
  assert.equal(/apikey|api_key|secret/i.test(JSON.stringify(GEMINI_TOOL_DECLARATIONS)), false);

  const ctx = buildTestToolContext();

  // Unknown and legacy banned news/science tools strictly rejected.
  const badTool = await executeGeminiToolCall({ name: 'delete_all_projects', args: {} }, ctx);
  assert.equal(badTool.logEntry.status, 'failed');

  const bannedSci = await executeGeminiToolCall(
    { name: 'search_scientific_sources', args: { newsQuery: 'K2-18 b' } },
    ctx,
  );
  assert.equal(bannedSci.logEntry.status, 'failed');

  const bannedCache = await executeGeminiToolCall(
    { name: 'search_project_news_cache', args: { query: 'K2-18' } },
    ctx,
  );
  assert.equal(bannedCache.logEntry.status, 'failed');

  // Invalid Zod args rejected.
  const badArgs = await executeGeminiToolCall(
    { name: 'analyze_youtube_channel', args: { channelTarget: 'not a handle' } },
    ctx,
  );
  assert.equal(badArgs.logEntry.status, 'failed');

  // Missing YouTube views stay null (never coerced to 0), duplicate calls cached.
  const ytRes = await executeGeminiToolCall(
    { name: 'search_youtube_videos', args: { query: 'K2-18 b', count: 50, apiKey: 'LEAK_ME' } },
    ctx,
  );
  assert.equal(ytRes.logEntry.status, 'ok');
  assert.equal(ytRes.logEntry.argsSummary?.includes('LEAK_ME'), false);
  assert.ok(Array.isArray(ytRes.response.videos));
  const ytVideo0: unknown = ytRes.response.videos[0];
  assert.ok(ytVideo0 && typeof ytVideo0 === 'object');
  assert.equal('views' in ytVideo0 ? ytVideo0.views : undefined, null);

  const ytDup = await executeGeminiToolCall(
    { name: 'search_youtube_videos', args: { count: 50, query: 'K2-18 b' } },
    ctx,
  );
  assert.equal(ytDup.logEntry.status, 'duplicate');
  assert.equal(ytDup.cacheHit, true);

  // Missing captions reported honestly — never treats description as transcript.
  const intelRes = await executeGeminiToolCall(
    { name: 'fetch_video_intelligence', args: { videoId: 'ytVid001abc' } },
    ctx,
  );
  assert.equal(intelRes.response.transcriptSource, 'none');
  assert.equal(intelRes.response.captionsAvailable, false);
  assert.equal(intelRes.response.transcriptExcerpt, null);

  // Python Scout skipped on non-Android.
  const pyRes = await executeGeminiToolCall(
    { name: 'run_python_scout', args: { topic: 'K2-18 b' } },
    ctx,
  );
  assert.equal(pyRes.logEntry.status, 'skipped');

  // Secret redacted from error messages.
  const errRes = await executeGeminiToolCall(
    { name: 'analyze_youtube_channel', args: { channelTarget: '@coolworldslab' } },
    ctx,
  );
  assert.equal(errRes.logEntry.status, 'failed');
  assert.equal(String(errRes.response.error).includes('YT_SECRET_TEST_KEY_999'), false);
  assert.ok(String(errRes.response.error).includes('[REDACTED]'));

  // Missing YouTube API key yields skipped.
  const noYtCtx = buildTestToolContext({ youtubeApiKey: '' });
  const ytSkipped = await executeGeminiToolCall(
    { name: 'search_youtube_videos', args: { query: 'K2-18 b' } },
    noYtCtx,
  );
  assert.equal(ytSkipped.logEntry.status, 'skipped');
});

void test('runGeminiOrchestratedResearch executes function_calling with fail-closed URL gate and excludes linked stories', async () => {
  let capturedPrompts: string[] = [];
  let turn = 0;

  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'K2-18 b JWST biosignature',
      geminiApiKey: 'KEY',
      youtubeApiKey: 'YTKEY',
      selectedModel: 'gemini-3.6-flash',
      discoveredModels: ['gemini-3.6-flash'],
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      projectLinkedStories: [
        {
          id: 'ps1',
          title: 'EXCLUDED_LINKED_STORY_ESA',
          url: 'https://esa.int/jwst-saved',
        },
      ],
      isAndroid: false,
    },
    {
      deps: {
        runYouTubeSearch: async () => [
          {
            id: 'realVid1234',
            title: 'K2-18 b Spectrum Analysis',
            channel: 'Cool Worlds Lab',
            channelId: 'UCcoolworlds1234567890',
            duration: '14:00',
            date: '2026-02-01T00:00:00Z',
            description: '',
            stats: [{ label: 'views', count: '120000' }],
          },
        ],
        runRadarSearch: async () =>
          analyzeOpportunityVideos([], Date.now(), { query: 'K2-18 b JWST biosignature' }),
        runChannelAudit: async () => ({
          ...mockChannel,
          channelId: 'UCcoolworlds1234567890',
        }),
        callGemini: async (opts) => {
          turn += 1;
          capturedPrompts.push(opts.prompt);
          if (turn === 1) {
            return {
              text: '',
              functionCalls: [
                { id: 'fc-yt', name: 'search_youtube_videos', args: { query: 'K2-18 b JWST' } },
                { id: 'fc-rad', name: 'run_opportunity_radar', args: { query: 'K2-18 b' } },
              ],
              model: 'gemini-3.6-flash',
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
                  videoId: 'realVid1234',
                  tab: 'youtubeSearch',
                  reason: 'Direct spectroscopy match',
                },
              ],
              acceptedChannels: [],
              acceptedNews: [
                {
                  id: 'ps1',
                  title: 'Should be excluded',
                  source: 'ESA',
                  official: true,
                  url: 'https://esa.int/jwst-saved',
                  keyTakeaway: 'Excluded',
                  epistemicStatus: 'news',
                },
              ],
              acceptedYouTubeUpdates: [
                {
                  title: 'Excluded YT update',
                  source: 'YT News',
                  url: 'https://blog.youtube/news',
                  relevanceNote: 'Excluded',
                },
              ],
              rejectedItems: [],
              webFindings: [
                {
                  title: 'NASA Webb K2-18 b observations',
                  url: 'https://science.nasa.gov/webb-k2-18b',
                  sourceName: 'NASA',
                  publishedOrYear: '2026',
                  keyFact: 'Observed methane and CO2.',
                  epistemicStatus: 'measured',
                  evidenceClassification: 'INSTITUTIONAL RELEASE',
                  isPreprint: false,
                  peerReviewed: false,
                },
                {
                  title: 'Invented Hallucinated Paper',
                  url: 'https://fake.example/invented',
                  sourceName: 'Fake Journal',
                  publishedOrYear: '2026',
                  keyFact: 'Should be dropped by URL gate',
                  epistemicStatus: 'measured',
                },
              ],
              qualityPassed: true,
              completenessNoteFa: 'کامل است.',
            }),
            model: 'gemini-3.6-flash',
            grounded: true,
            groundedSources: [
              {
                title: 'NASA Webb K2-18 b observations',
                url: 'https://science.nasa.gov/webb-k2-18b',
              },
            ],
            searchQueries: ['NASA Webb K2-18 b spectrum'],
            fallbackHistory: [],
          };
        },
      },
    },
  );

  assert.equal(
    capturedPrompts.some((p) => p.includes('EXCLUDED_LINKED_STORY_ESA')),
    false,
  );
  assert.equal(result.orchestrationMode, 'function_calling');
  assert.equal(result.sourceMode, 'google_grounded');
  assert.equal(result.grounded, true);
  assert.equal(result.audit.webFindings.length, 1);
  assert.equal(result.audit.webFindings[0]?.url, 'https://science.nasa.gov/webb-k2-18b');
  assert.equal(result.audit.webFindings[0]?.evidenceClassification, 'INSTITUTIONAL RELEASE');
  assert.equal(result.audit.acceptedNews.length, 0);
  assert.equal(result.audit.acceptedYouTubeUpdates.length, 0);
});

void test('runGeminiOrchestratedResearch recovers gracefully with partialResult=true when Gemini fails after partial tool collection', async () => {
  let callNum = 0;
  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Black hole accretion disk',
      geminiApiKey: 'KEY',
      youtubeApiKey: 'YT_KEY',
      selectedModel: 'gemini-2.5-flash',
      discoveredModels: ['gemini-2.5-flash'],
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: false,
    },
    {
      deps: {
        runYouTubeSearch: async () => [
          {
            id: 'bhVid001',
            title: 'How EHT Images Accretion Flows',
            channel: 'Astrum',
            channelId: 'UCrealS0larChannel123456',
            duration: '16:00',
            date: '2026-03-01T00:00:00Z',
            description: '',
            stats: [{ label: 'views', count: '550000' }],
          },
        ],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
        callGemini: async () => {
          callNum += 1;
          if (callNum === 1) {
            return {
              text: '',
              functionCalls: [
                {
                  id: 'bh-yt',
                  name: 'search_youtube_videos',
                  args: { query: 'Black hole accretion disk' },
                },
                {
                  id: 'bh-rad',
                  name: 'run_opportunity_radar',
                  args: { query: 'Black hole accretion disk' },
                },
              ],
              model: 'gemini-2.5-flash',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          throw new GeminiApiError('RPM quota exceeded across models', 'rate_limit', {
            status: 429,
            model: 'gemini-2.5-flash',
          });
        },
      },
    },
  );

  assert.equal(result.orchestrationMode, 'function_calling');
  assert.equal(result.liveResearchStatus, 'failed');
  assert.equal(result.partialResult, true);
  assert.equal(result.errorKind, 'rate_limit');
  assert.equal(result.sourceMode, 'four_engines_only');
  assert.equal(result.counts.youtubeRaw, 1);
  assert.ok(result.researchSnapshot);
  assert.equal(result.researchSnapshot.youtubeSearch.status, 'ok');
  assert.equal(result.researchSnapshot.opportunityRadar.status, 'ok');
  assert.equal(result.researchSnapshot.channelAnalyzer.status, 'ok');
  assert.equal(result.audit.acceptedNews.length, 0);
});

const scienceIntegrityMockFetch: typeof fetch = async (input) => {
  const url = getRequestUrl(input);
  if (url.includes('spaceflightnewsapi.net')) {
    return makeJsonResponse(200, {
      results: [
        {
          id: 101,
          title: 'Third party story mentioning NASA in slug',
          url: 'https://randomblog.example/nasa-europa-rumor',
          news_site: 'Random Space Blog',
          summary: 'Coverage mentioning NASA.',
          published_at: '2026-02-10T00:00:00Z',
        },
        {
          id: 102,
          title: 'Official NASA mission update',
          url: 'https://science.nasa.gov/missions/europa-clipper',
          news_site: 'SpaceNews Feed',
          summary: 'Direct official release.',
          published_at: '2026-02-11T00:00:00Z',
        },
      ],
    });
  }
  if (url.includes('export.arxiv.org')) {
    return new Response(
      `<?xml version="1.0" encoding="UTF-8"?>
        <feed xmlns="http://www.w3.org/2005/Atom">
          <entry>
            <id>https://arxiv.org/abs/2602.99999</id>
            <title>Europa Plume Constraints</title>
            <summary>Preprint abstract text.</summary>
            <published>2026-02-01T00:00:00Z</published>
            <author><name>J. Doe</name></author>
          </entry>
        </feed>`,
      { status: 200, headers: { 'Content-Type': 'application/atom+xml' } },
    );
  }
  return makeJsonResponse(200, {
    results: [
      {
        id: 'https://openalex.org/W1',
        title: 'Peer-Reviewed Europa Ocean Study',
        publication_date: '2026-01-15',
        doi: 'https://doi.org/10.1038/s41550-026-00001',
        cited_by_count: 14,
        primary_location: {
          source: { display_name: 'Nature Astronomy', type: 'journal' },
        },
        authorships: [{ author: { display_name: 'M. Scientist' } }],
        abstract_inverted_index: { Europa: [0], ocean: [1] },
      },
    ],
  });
};

void test('science-search enforces strict institutional official check and marks arXiv as non-peer-reviewed preprint', async () => {
  const sci = await searchLiveScienceAndNews({
    newsQuery: 'Europa Clipper',
    paperQuery: 'Europa plume',
    fetchImpl: scienceIntegrityMockFetch,
  });

  assert.ok(sci.retrievedAt);
  const thirdParty = sci.articles.find((a) => a.id === 'snapi:101');
  assert.equal(thirdParty?.official, false);
  assert.equal(thirdParty?.evidenceStatus, 'news_outlet');
  const officialItem = sci.articles.find((a) => a.id === 'snapi:102');
  assert.equal(officialItem?.official, true);
  assert.equal(officialItem?.evidenceStatus, 'institutional_release');

  const arxivPaper = sci.papers.find((p) => p.provider === 'arxiv');
  assert.equal(arxivPaper?.isPreprint, true);
  assert.equal(arxivPaper?.peerReviewed, false);
  assert.equal(arxivPaper?.evidenceStatus, 'preprint');

  const oaPaper = sci.papers.find((p) => p.provider === 'openalex');
  assert.equal(oaPaper?.isPreprint, false);
  assert.equal(oaPaper?.peerReviewed, true);
  assert.equal(oaPaper?.evidenceStatus, 'journal_article');
});

// ═══════════════════════════════════════════════════════════════════════════════
// PART 16 A–F: FOUR ENGINES + LIVE GEMINI RESEARCH + LOCAL PROMPT COMPILER +
//              TWO-FILE OUTPUT CONTRACT + 10-RUN RELIABILITY SIMULATION
// ═══════════════════════════════════════════════════════════════════════════════

void test('Part 16-A: Four-engine snapshot preserves null metrics, freshness, omissions, and Python Scout columns', () => {
  const snapshot = buildFourEngineSnapshot({
    youtubeQuery: 'JWST exoplanets',
    youtubeOptions: {
      order: 'relevance',
      duration: 'long',
      days: 365,
      count: 15,
      language: 'en',
      regionCode: '',
    },
    youtubeVideos: [
      {
        id: 'ytNull1',
        title: 'Exoplanet Atmospheres Explained',
        channel: 'Cool Worlds',
        channelId: 'UCcoolworlds1234567890',
        duration: '',
        date: '2026-04-01T00:00:00Z',
        description: 'Spectroscopy breakdown.',
        // Intentionally omit views/subscribers -> must remain null, never 0
        stats: [],
      },
    ],
    youtubeFromCache: false,
    radarQuery: 'JWST exoplanets',
    radarOptions: {
      order: 'viewCount',
      duration: 'long',
      days: 180,
      count: 20,
      language: 'en',
      regionCode: '',
    },
    radarAnalysis: mockRadar,
    radarFromCache: true,
    pythonTopic: 'JWST exoplanets',
    pythonOptions: {
      since: 'month',
      length: 'long',
      sort: 'breakout',
      maxResults: 15,
    },
    pythonResponse: {
      ok: true,
      topic: 'JWST exoplanets',
      workbookFileName: 'scout.xlsx',
      quota: { searchCalls: 1, generalUnits: 2 },
      warnings: [],
      error: null,
      rows: [
        {
          'Video ID': 'pyExtra1',
          Title: 'K2-18 b Explained',
          Creator: 'Astrum',
          Views: 410_000,
          Subscribers: null,
          CustomMetric: 'breakout-alpha',
        },
      ],
    },
    pythonFromCache: false,
    channelTargets: ['UCastrum12345678901234'],
    channelAnalyses: [mockChannel],
    channelFromCache: false,
    channelErrors: [],
  });

  assert.equal(snapshot.freshness, 'mixed');
  assert.equal(snapshot.youtubeSearch.records[0]?.views, null);
  assert.equal(snapshot.youtubeSearch.records[0]?.subscribers, null);
  assert.equal(snapshot.pythonScout.records[0]?.CustomMetric, 'breakout-alpha');

  const geminiJson = JSON.parse(formatFourEngineSnapshotForGemini(snapshot));
  assert.equal(geminiJson.engine1_youtubeSearch.records[0].views, null);
  assert.equal(geminiJson.engine3_pythonScout.records[0].CustomMetric, 'breakout-alpha');

  const promptLines = formatFourEngineSnapshotForPrompt(snapshot).join('\n');
  assert.match(promptLines, /missing metrics remain `n\/a`, never zero/);
  assert.match(promptLines, /CustomMetric: breakout-alpha/);
});

void test('Part 16-B: Forbidden Space News, YouTube News, and SNAPI/arXiv/OpenAlex calls are absent from production research modules', () => {
  const orchestratorSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'lib/scout/gemini-orchestrator.ts'),
    'utf8',
  );
  const studioSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'components/scout/ProjectPromptStudio.tsx'),
    'utf8',
  );
  const promptSrc = fs.readFileSync(
    path.resolve(process.cwd(), 'lib/scout/project-prompt.ts'),
    'utf8',
  );

  assert.equal(orchestratorSrc.includes('selectNewsCandidatesForGemini'), false);
  assert.equal(orchestratorSrc.includes('searchLiveScienceAndNews'), false);
  assert.equal(studioSrc.includes('useNews'), false);
  assert.equal(studioSrc.includes('selectNewsCandidatesForGemini'), false);
  assert.match(promptSrc, /Four-Engine Internal Research Snapshot/);
});

void test('Part 16-C: Grounding unavailable preserves honest liveResearchStatus, drops unverified/YouTube URLs from webFindings fail-closed, and labels preprints vs peer-reviewed studies', async () => {
  const unavailableRun = await runGeminiOrchestratedResearch(
    {
      topic: 'JWST sub-Neptune spectra',
      geminiApiKey: 'KEY',
      youtubeApiKey: 'YT_KEY',
      selectedModel: 'gemini-3-flash',
      discoveredModels: ['gemini-3-flash'],
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: false,
    },
    {
      deps: {
        runYouTubeSearch: async () => [],
        runRadarSearch: async () => mockRadar,
        runChannelAudit: async () => mockChannel,
        callGemini: async () => ({
          text: JSON.stringify({
            acceptedVideos: [],
            acceptedChannels: [],
            rejectedItems: [],
            webFindings: [
              {
                title: 'Fake Hallucinated Paper URL',
                url: 'https://arxiv.org/abs/9999.99999',
                sourceName: 'arXiv',
                publishedOrYear: '2026',
                keyFact: 'Unverified URL should be stripped.',
                epistemicStatus: 'hypothesis',
                evidenceClassification: 'PREPRINT',
                isPreprint: true,
                peerReviewed: false,
              },
              {
                title: 'YouTube Video Wrongly Put in WebFindings',
                url: 'https://www.youtube.com/watch?v=vidRealSun1',
                sourceName: 'Astrum',
                publishedOrYear: '2026',
                keyFact: 'YouTube URL must never pollute scientific webFindings.',
                epistemicStatus: 'measured',
              },
            ],
            qualityPassed: true,
            completenessNoteFa: 'بدون grounding وب',
          }),
          model: 'gemini-3-flash',
          grounded: false,
          groundingWarning: 'Google Search grounding disabled on free quota',
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [],
        }),
      },
    },
  );

  assert.equal(unavailableRun.liveResearchStatus, 'unavailable');
  assert.equal(unavailableRun.sourceMode, 'four_engines_only');
  assert.equal(unavailableRun.audit.webFindings.length, 0);
  assert.ok(unavailableRun.warnings.some((w) => w.includes('fail-closed')));
  assert.equal(unavailableRun.audit.acceptedNews.length, 0);
});

void test('Part 16-D: Mandatory Identity V2.1, CosyVoice A-Q, and 2-file contract cannot be disabled in full production workflow', () => {
  const geminiRes: GeminiResearchResult = {
    topic: 'Magnetar Starquakes',
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'mechanism_scale',
    selectedCosyCodes: ['A', 'D', 'P'],
    roundsCompleted: 1,
    modelUsed: 'gemini-4-hydrogen',
    grounded: true,
    liveResearchStatus: 'grounded',
    orchestrationMode: 'four_engine_direct',
    httpAttempts: 1,
    fallbackHistory: [],
    lastPlan: {
      rationaleFa: 'بررسی ستاره‌های مغناطیسی',
      youtubeSearch: {
        query: 'magnetar starquakes astrophysics',
        order: 'relevance',
        duration: 'long',
        days: 365,
        count: 15,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'magnetar starquake',
        order: 'viewCount',
        duration: 'long',
        days: 180,
        count: 20,
        language: 'en',
      },
      channelAnalyzerTargets: ['UCrealS0larChannel123456'],
      pythonScout: {
        enabled: false,
        topic: 'magnetar starquakes',
        since: 'month',
        length: 'long',
        sort: 'breakout',
        maxResults: 15,
      },
    },
    researchSnapshot: buildFourEngineSnapshot({
      youtubeQuery: 'magnetar starquakes astrophysics',
      youtubeOptions: {
        order: 'relevance',
        duration: 'long',
        days: 365,
        count: 15,
        language: 'en',
        regionCode: '',
      },
      youtubeVideos: [],
      youtubeFromCache: false,
      radarQuery: 'magnetar starquake',
      radarOptions: {
        order: 'viewCount',
        duration: 'long',
        days: 180,
        count: 20,
        language: 'en',
        regionCode: '',
      },
      radarAnalysis: mockRadar,
      radarFromCache: false,
      pythonTopic: 'magnetar starquakes',
      pythonOptions: { since: 'month', length: 'long', sort: 'breakout', maxResults: 15 },
      pythonResponse: null,
      pythonFromCache: false,
      pythonSkippedReason: 'Android-only',
      channelTargets: ['UCrealS0larChannel123456'],
      channelAnalyses: [mockChannel],
      channelFromCache: false,
      channelErrors: [],
    }),
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      acceptedNews: [
        {
          id: 'legacy-news',
          title: 'SHOULD_BE_SUPPRESSED_LEGACY_NEWS',
          source: 'SpaceBlog',
          official: false,
          url: 'https://example.org/legacy-news',
          keyTakeaway: 'Should not appear when researchSnapshot exists',
          epistemicStatus: 'news',
        },
      ],
      acceptedYouTubeUpdates: [],
      rejectedItems: [],
      webFindings: [
        {
          title: 'NASA NICER Magnetar Crust Measurements',
          url: 'https://science.nasa.gov/nicer-magnetar',
          sourceName: 'NASA',
          publishedOrYear: '2026',
          keyFact: 'Measured X-ray glitch recovery timescales.',
          epistemicStatus: 'measured',
          evidenceClassification: 'OBSERVED / MEASURED',
          isPreprint: false,
          peerReviewed: true,
        },
      ],
      qualityPassed: true,
      completenessNoteFa: 'معتبر',
      refinementNeeded: false,
    },
    groundedSources: [{ title: 'NASA NICER', url: 'https://science.nasa.gov/nicer-magnetar' }],
    searchQueries: [],
    counts: {
      youtubeRaw: 0,
      youtubeAccepted: 0,
      radarRaw: 2,
      radarAccepted: 1,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 1,
      spaceNewsRaw: 0,
      spaceNewsAccepted: 0,
      youtubeNewsRaw: 0,
      youtubeNewsAccepted: 0,
      rejectedTotal: 0,
      webFindingsCount: 1,
      groundedSourcesCount: 1,
    },
    warnings: [],
    completedAt: Date.now(),
  };

  // Even if caller passes includeChannelIdentity=false and includeCosyVoicePlan=false,
  // full production workflow overrides both to true and suppresses legacy acceptedNews.
  const built = buildProjectPrompt({
    project: {
      id: 'p-mag',
      name: 'Magnetar Starquakes',
      description: '',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    audienceDepth: 'deep',
    promptSourceMode: 'research',
    geminiResearch: geminiRes,
    includeChannelIdentity: false,
    includeCosyVoicePlan: false,
    stories: [
      {
        id: 'linked-story',
        title: 'SHOULD_BE_SUPPRESSED_LINKED_STORY',
        url: 'https://example.org/linked-story',
        summary: 'Excluded story',
        body: '',
        source: 'Tab5',
        publisher: 'Tab5',
        official: false,
        date: Date.now(),
      },
    ],
  });

  assert.equal(built.prompt.includes('SHOULD_BE_SUPPRESSED_LEGACY_NEWS'), false);
  assert.equal(built.prompt.includes('SHOULD_BE_SUPPRESSED_LINKED_STORY'), false);
  assert.match(built.prompt, /CHANNEL IDENTITY/);
  assert.match(built.prompt, /\[COSYVOICE Q —/);
  assert.match(built.prompt, /cosyvoice_production_script\.txt/);
  assert.match(built.prompt, /clean_tts_script\.txt/);
  assert.match(built.prompt, /OBSERVED \/ MEASURED/);
});

void test('Part 16-E: Two-file output contract validates clean_tts_script.txt and cosyvoice_production_script.txt delimiters & zero [PAUSE]', () => {
  const sampleExternalAiOutput = [
    'COSYVOICE_TIMED_SCRIPT_START',
    '# PACKAGING & STRATEGY',
    'Title: Inside a Magnetar Crust',
    '',
    'Segment 01 [00:00–00:18]',
    'Speaker: Mohsen',
    'Mode: Instruct',
    'Speed: 1.00x',
    'Instruction: [COSYVOICE A — Curious Measured Wonder]',
    'Visual cue: Deep-space X-ray pulsar visualization.',
    'Text: Four thousand kilometers beneath the crust of a neutron star, magnetic stress cracks the iron lattice in a fraction of a millisecond.',
    '',
    'PUBLISHING & SEO',
    'Tags: magnetar, neutron star, astrophysics',
    'COSYVOICE_TIMED_SCRIPT_END',
    '',
    'CLEAN_TTS_SCRIPT_START',
    'Four thousand kilometers beneath the crust of a neutron star, magnetic stress cracks the iron lattice in a fraction of a millisecond.',
    'CLEAN_TTS_SCRIPT_END',
  ].join('\n');

  const parsed = extractCosyVoiceTimedScriptFromAiOutput(sampleExternalAiOutput);
  assert.equal(parsed.extracted, true);
  assert.match(parsed.text, /Speaker: Mohsen/);
  assert.match(parsed.text, /Mode: Instruct/);
  assert.match(parsed.text, /Speed: 1\.00x/);

  const ttsOnly =
    'Four thousand kilometers beneath the crust of a neutron star, magnetic stress cracks the iron lattice in a fraction of a millisecond. How can a star the size of a city release more energy in one tenth of a second than our Sun emits in a hundred thousand years?';
  const audit = auditEnglishScriptForHumanAndTts(ttsOnly, {
    includeCosyVoiceFile: false,
  });
  assert.equal(
    audit.findings.some((f) => f.id === 'pause-tag'),
    false,
  );
  assert.ok(audit.wordCount > 30);
});

void test('Part 16-F: 10-run reliability simulation guarantees <= 8 httpAttempts per run, single-flight dedupe, RPD memory, and partial recovery', async () => {
  const ledger = new GeminiQuotaLedger(Date.UTC(2026, 5, 10, 18, 0, 0));
  const sharedSingleFlight = createSingleFlightRunner<string>();
  let concurrentExecutions = 0;

  const dedupedA = sharedSingleFlight('same-query', async () => {
    concurrentExecutions += 1;
    await Promise.resolve();
    return 'shared-result';
  });
  const dedupedB = sharedSingleFlight('same-query', async () => {
    concurrentExecutions += 1;
    return 'second-result';
  });
  assert.deepEqual(await Promise.all([dedupedA, dedupedB]), ['shared-result', 'shared-result']);
  assert.equal(concurrentExecutions, 1);

  const scenarios: Array<{
    topic: string;
    isAndroid: boolean;
    failMode:
      | 'grounded'
      | 'ungrounded'
      | 'UnavailableGrounding'
      | 'repairOnce'
      | 'rateLimitPartial'
      | 'exhaustRpd';
  }> = [
    { topic: 'Run01 JWST K2-18 b', isAndroid: false, failMode: 'grounded' },
    { topic: 'Run02 Europa Clipper', isAndroid: true, failMode: 'grounded' },
    { topic: 'Run03 Parker Solar Probe', isAndroid: false, failMode: 'UnavailableGrounding' },
    { topic: 'Run04 Magnetar FRB', isAndroid: true, failMode: 'repairOnce' },
    { topic: 'Run05 Neutron Star Mergers', isAndroid: false, failMode: 'ungrounded' },
    { topic: 'Run06 Enceladus Plumes', isAndroid: true, failMode: 'rateLimitPartial' },
    { topic: 'Run07 Void Cosmology', isAndroid: false, failMode: 'exhaustRpd' },
    { topic: 'Run08 Tabby Star', isAndroid: false, failMode: 'grounded' },
    { topic: 'Run09 Pulsar Timing Arrays', isAndroid: true, failMode: 'grounded' },
    {
      topic: 'Run10 Cosmic Microwave Anomalies',
      isAndroid: false,
      failMode: 'UnavailableGrounding',
    },
  ];

  const attemptCounts: number[] = [];

  for (const sc of scenarios) {
    let callsForRun = 0;
    const res = await runGeminiOrchestratedResearch(
      {
        topic: sc.topic,
        geminiApiKey: 'GKEY_SIM',
        youtubeApiKey: 'YKEY_SIM',
        mode: 'long',
        workflow: 'single',
        tone: 'scientific',
        lengthLabel: '12-15m',
        audienceDepth: 'deep',
        pillar: 'auto',
        narrativeMode: 'auto',
        productionLevel: 'standard',
        includeChannelIdentity: true,
        includeCosyVoicePlan: true,
        isAndroid: sc.isAndroid,
      },
      {
        deps: {
          runYouTubeSearch: async () => [
            {
              id: `yt-${sc.topic.slice(0, 5)}`,
              title: `${sc.topic} Explained`,
              channel: 'Space Lab',
              channelId: 'UCastrum12345678901234',
              duration: '14:00',
              date: '2026-04-01T00:00:00Z',
              description: '',
              stats: [{ label: 'views', count: '250000' }],
            },
          ],
          runRadarSearch: async () => mockRadar,
          runChannelAudit: async () => mockChannel,
          ...(sc.isAndroid
            ? {
                runPythonScout: async () => ({
                  ok: true,
                  topic: sc.topic,
                  workbookFileName: 'scout.xlsx',
                  quota: { searchCalls: 1, generalUnits: 1 },
                  warnings: [],
                  error: null,
                  rows: [{ 'Video ID': 'pySim1', Title: sc.topic, Creator: 'Space Lab' }],
                }),
              }
            : {}),
          callGemini: async () => {
            callsForRun += 1;
            if (sc.failMode === 'exhaustRpd') {
              ledger.markModelExhaustedToday('gemini-helium', Date.UTC(2026, 5, 10, 18, 0, 0));
            }
            if (sc.failMode === 'rateLimitPartial') {
              if (callsForRun === 1) {
                return {
                  text: '',
                  functionCalls: [
                    { id: 'sim-yt', name: 'search_youtube_videos', args: { query: sc.topic } },
                    { id: 'sim-rad', name: 'run_opportunity_radar', args: { query: sc.topic } },
                    ...(sc.isAndroid
                      ? [{ id: 'sim-py', name: 'run_python_scout', args: { topic: sc.topic } }]
                      : []),
                  ],
                  model: 'gemini-helium',
                  grounded: false,
                  groundedSources: [],
                  searchQueries: [],
                  fallbackHistory: [],
                };
              }
              throw new GeminiApiError('RPM limit hit', 'rate_limit', { status: 429 });
            }
            if (callsForRun === 1) {
              return {
                text: '',
                functionCalls: [
                  { id: 'sim-yt', name: 'search_youtube_videos', args: { query: sc.topic } },
                  { id: 'sim-rad', name: 'run_opportunity_radar', args: { query: sc.topic } },
                  ...(sc.isAndroid
                    ? [{ id: 'sim-py', name: 'run_python_scout', args: { topic: sc.topic } }]
                    : []),
                ],
                model: ledger.isModelExhaustedToday(
                  'gemini-helium',
                  Date.UTC(2026, 5, 10, 18, 0, 0),
                )
                  ? 'gemini-4-hydrogen'
                  : 'gemini-helium',
                grounded: false,
                groundedSources: [],
                searchQueries: [],
                fallbackHistory: [],
              };
            }
            if (sc.failMode === 'repairOnce' && callsForRun === 2) {
              return {
                text: '{"broken_json":',
                model: 'gemini-4-hydrogen',
                grounded: false,
                groundedSources: [],
                searchQueries: [],
                fallbackHistory: [],
              };
            }
            return {
              text: JSON.stringify({
                acceptedVideos: [],
                acceptedChannels: [],
                rejectedItems: [],
                webFindings:
                  sc.failMode === 'grounded'
                    ? [
                        {
                          title: `${sc.topic} NASA Release`,
                          url: 'https://science.nasa.gov/mission/webb',
                          sourceName: 'NASA',
                          publishedOrYear: '2026',
                          keyFact: 'Verified spacecraft observation.',
                          epistemicStatus: 'measured',
                          evidenceClassification: 'INSTITUTIONAL RELEASE',
                          isPreprint: false,
                          peerReviewed: false,
                        },
                      ]
                    : [],
                qualityPassed: true,
                completenessNoteFa: 'شبیه‌سازی موفق',
              }),
              model: ledger.isModelExhaustedToday('gemini-helium', Date.UTC(2026, 5, 10, 18, 0, 0))
                ? 'gemini-4-hydrogen'
                : 'gemini-helium',
              grounded: sc.failMode === 'grounded',
              ...(sc.failMode === 'UnavailableGrounding'
                ? { groundingWarning: 'Grounding quota unavailable on key' }
                : {}),
              groundedSources:
                sc.failMode === 'grounded'
                  ? [{ title: 'NASA Webb', url: 'https://science.nasa.gov/mission/webb' }]
                  : [],
              searchQueries: [],
              fallbackHistory: [],
            };
          },
        },
      },
    );

    attemptCounts.push(callsForRun);
    assert.ok(callsForRun <= 8, `Run ${sc.topic} exceeded 8 Gemini calls: ${callsForRun}`);
    assert.ok((res.httpAttempts ?? 0) <= 8);
    assert.equal(res.orchestrationMode, 'function_calling');
    assert.equal(res.audit.acceptedNews.length, 0);
    assert.equal(res.audit.acceptedYouTubeUpdates.length, 0);
    if (!sc.isAndroid) {
      assert.equal(res.researchSnapshot?.pythonScout.status, 'skipped');
    } else {
      assert.equal(res.researchSnapshot?.pythonScout.status, 'ok');
    }
    if (sc.failMode === 'rateLimitPartial') {
      assert.equal(res.partialResult, true);
      assert.equal(res.liveResearchStatus, 'failed');
    }
  }

  assert.equal(attemptCounts.length, 10);
  assert.equal(
    ledger.isModelExhaustedToday('gemini-helium', Date.UTC(2026, 5, 10, 18, 0, 0)),
    true,
  );
});

// ═══════════════════════════════════════════════════════════════════════════════
// FINAL GEMINI RESEARCH DIRECTOR TEST SUITE (CATEGORIES A–L)
// ═══════════════════════════════════════════════════════════════════════════════

void test('Director Category A & B & C & D & F & H & I & L: multi-turn refinement, multi-run separate Radar baselines, Python columns, external hydration, provenance, and prompt A–H mandates', async () => {
  let turn = 0;
  let hydratedIds: string[] = [];

  const radarRun1 = analyzeOpportunityVideos(
    [
      {
        id: 'rad1_a',
        title: 'Dark Energy Survey Update',
        channel: 'Cosmo Lab',
        channelId: 'UCcosmolab123456789012',
        duration: '15:00',
        date: '2026-08-01T00:00:00Z',
        description: '',
        stats: [{ label: 'views', count: '200000' }],
      },
    ],
    Date.UTC(2026, 8, 20),
    { query: 'DESI dark energy', subscriberCounts: { UCcosmolab123456789012: 50_000 } },
  );

  const radarRun2 = analyzeOpportunityVideos(
    [
      {
        id: 'rad2_b',
        title: 'Why Dark Energy Might Be Weakening',
        channel: 'Space Frontier',
        channelId: 'UCfrontier123456789012',
        duration: '18:30',
        date: '2026-09-01T00:00:00Z',
        description: '',
        stats: [{ label: 'views', count: '900000' }],
      },
    ],
    Date.UTC(2026, 8, 20),
    {
      query: 'cosmological constant tension',
      subscriberCounts: { UCfrontier123456789012: 120_000 },
    },
  );

  const res = await runGeminiOrchestratedResearch(
    {
      topic: 'Dark Energy DESI 2026',
      geminiApiKey: 'GKEY_DIR',
      youtubeApiKey: 'YKEY_DIR',
      mode: 'long',
      workflow: 'single',
      tone: 'scientific',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      isAndroid: true,
      maxRounds: 1,
    },
    {
      deps: {
        runYouTubeSearch: async (q) => [
          {
            id: q.includes('refined') ? 'ytRefined99' : 'ytBase01',
            title: q.includes('refined') ? 'DESI BAO Peaks Explained' : 'Dark Energy Paradox',
            channel: 'Cosmo Lab',
            channelId: 'UCcosmolab123456789012',
            duration: '14:10',
            date: '2026-08-15T00:00:00Z',
            description: '',
            stats: [], // missing views -> stays null!
          },
        ],
        runRadarSearch: async (q) => (q.includes('tension') ? radarRun2 : radarRun1),
        runPythonScout: async (plan) => ({
          ok: true,
          topic: plan.topic,
          workbookFileName: 'desi_scout.xlsx',
          quota: { searchCalls: 1, generalUnits: 3 },
          warnings: [],
          error: null,
          rows: [
            {
              'Video ID': 'pyRow01',
              Title: 'DESI DR2 Results Breakdown',
              Creator: 'Cosmo Lab',
              Views: 320_000,
              CustomBreakoutColumn: '4.8x_peer',
            },
          ],
        }),
        runChannelAudit: async (target) => ({
          ...mockChannel,
          channelId: target,
        }),
        fetchVideoIntel: async (video) => ({
          videoId: video.id,
          openingHook: '',
          excerpt: '',
          wordCount: 0,
          chapters: [
            { timestamp: '00:00', seconds: 0, title: 'Hook' },
            { timestamp: '02:15', seconds: 135, title: 'BAO Signal' },
          ],
          topComments: ['Can you explain why w0 != -1 matters?'],
          captionsError: 'no-captions',
          fetchedAt: Date.now(),
        }),
        hydrateExternalVideos: async (ids) => {
          hydratedIds = [...ids];
          return [
            {
              id: ids[0] ?? 'extVid00001',
              title: 'External Discovered Space Explainer',
              channel: 'Astro Deep',
              channelId: 'UCastrodeep12345678901',
              duration: '16:20',
              date: '2026-09-10T00:00:00Z',
              description: 'Independent explanation',
              stats: [
                { label: 'Views', count: '145000' },
                { label: 'Likes', count: '8200' },
              ],
            },
          ];
        },
        callGemini: async (opts) => {
          turn += 1;
          if (turn === 1) {
            // Stage 2: Explicit planning JSON before local engines run
            return {
              text: JSON.stringify({
                topicInterpretation: 'DESI baryon acoustic oscillation dark energy evolution',
                disambiguationRisk: 'Energy drinks / spiritual dark energy',
                youtubeSearch: { query: 'DESI dark energy BAO' },
                opportunityRadar: { query: 'DESI dark energy' },
                pythonScout: { enabled: true, topic: 'DESI dark energy' },
                channelAnalyzer: {
                  strategy: 'explicit',
                  targets: ['UCcosmolab123456789012'],
                },
                videoIntelligence: { enabled: true, maxVideos: 1 },
                webResearchQueries: ['DESI DR2 dark energy arxiv'],
                scientificFocus: ['DESI Collaboration', 'arXiv astro-ph.CO'],
              }),
              model: 'gemini-4-hydrogen',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          if (opts.enableGoogleSearch) {
            // Stage 5A pass 1 returns empty groundedSources so Stage 6 runs 1 real recovery cycle;
            // Stage 6 pass 2 returns DESIRED arXiv preprint + external YouTube candidate.
            if (turn === 2) {
              return {
                text: 'No live citations found on initial pass.',
                model: 'gemini-4-hydrogen',
                grounded: false,
                groundedSources: [],
                searchQueries: ['DESI 2026 evolving dark energy'],
                fallbackHistory: [],
              };
            }
            return {
              text: 'DESI 2026 VI preprint and external YouTube explainer located.',
              model: 'gemini-4-hydrogen',
              grounded: true,
              groundedSources: [
                { title: 'DESI 2026 Paper', url: 'https://arxiv.org/abs/2603.01234v1' },
                { title: 'Astro Deep Video', url: 'https://www.youtube.com/watch?v=extVid00001' },
              ],
              searchQueries: ['DESI 2026 evolving dark energy'],
              fallbackHistory: [],
            };
          }
          if (opts.prompt.includes('Follow-up') || opts.prompt.includes('MISSING')) {
            // Stage 6: Targeted follow-up requesting web research recovery
            return {
              text: JSON.stringify({
                webResearchQueries: ['DESI 2026 evolving dark energy arxiv'],
              }),
              model: 'gemini-4-hydrogen',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          // Stage 5B: Grounded synthesis including a web-discovered YouTube URL + arXiv preprint + bad YouTube URL in webFindings
          return {
            text: JSON.stringify({
              acceptedVideos: [
                { videoId: 'rad2_b', tab: 'opportunityRadar', reason: 'Top tension video' },
              ],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [
                {
                  title: 'DESI 2026 VI: Cosmological Constraints',
                  url: 'https://arxiv.org/abs/2603.01234v1',
                  sourceName: 'arXiv',
                  publishedOrYear: '2026',
                  keyFact: 'Prefers evolving dark energy at >3 sigma.',
                  epistemicStatus: 'measured',
                  evidenceClassification: 'PREPRINT',
                },
                {
                  title: 'YouTube link must be stripped from webFindings',
                  url: 'https://www.youtube.com/watch?v=extVid00001',
                  sourceName: 'Astro Deep',
                  publishedOrYear: '2026',
                  keyFact: 'Should only stay in externalVideoCandidates',
                  epistemicStatus: 'news',
                },
              ],
              qualityPassed: true,
              completenessNoteFa: 'تحقیق دو مرحله‌ای کامل شد.',
            }),
            model: 'gemini-4-hydrogen',
            grounded: true,
            groundedSources: [
              { title: 'DESI 2026 Paper', url: 'https://arxiv.org/abs/2603.01234v1' },
              { title: 'Astro Deep Video', url: 'https://www.youtube.com/watch?v=extVid00001' },
            ],
            searchQueries: ['DESI 2026 evolving dark energy'],
            fallbackHistory: [],
          };
        },
      },
    },
  );

  // Verify A & B
  assert.equal(res.orchestrationMode, 'function_calling');
  assert.equal(res.refinementCyclesCompleted, 1);
  assert.equal(
    res.initialPlan?.topicInterpretation,
    'DESI baryon acoustic oscillation dark energy evolution',
  );
  assert.ok(res.budgetSummary && res.budgetSummary.httpAttemptsUsed <= 8);

  // Verify C: Separate Radar baselines preserved without pooling in FourEngineSnapshot!
  const multiRunSnap = buildFourEngineSnapshot({
    youtubeQuery: 'DESI dark energy BAO',
    youtubeVideos: [],
    radarQuery: 'DESI dark energy',
    radarAnalysis: radarRun2,
    pythonTopic: 'DESI dark energy',
    pythonResponse: null,
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
    radarRuns: [
      { query: 'DESI dark energy', analysis: radarRun1, executionSource: 'gemini' },
      { query: 'cosmological constant tension', analysis: radarRun2, executionSource: 'gemini' },
    ],
  });
  assert.equal(multiRunSnap.opportunityRadar.runs?.length, 2);
  assert.equal(multiRunSnap.opportunityRadar.runs?.[0]?.medianViews, 200_000);
  assert.equal(multiRunSnap.opportunityRadar.runs?.[1]?.medianViews, 900_000);

  // Verify D: Python custom column + Video Intelligence transcriptSource + Channel outliers preserved
  assert.equal(res.researchSnapshot?.pythonScout.records[0]?.CustomBreakoutColumn, '4.8x_peer');
  assert.equal(res.researchSnapshot?.videoIntelligence?.records[0]?.transcriptSource, 'none');
  assert.equal(res.researchSnapshot?.youtubeSearch.records[0]?.views, null);

  // Verify F: External video candidate hydrated separately without fake Radar scores
  assert.deepEqual(hydratedIds, ['extVid00001']);
  assert.equal(res.externalVideoCandidates?.length, 1);
  assert.equal(res.externalVideoCandidates?.[0]?.views, 145_000);
  assert.equal('momentumScore' in (res.externalVideoCandidates?.[0] ?? {}), false);

  // Verify H: YouTube URL stripped from scientific webFindings & arXiv flagged PREPRINT
  assert.equal(res.audit.webFindings.length, 1);
  assert.equal(res.audit.webFindings[0]?.url, 'https://arxiv.org/abs/2603.01234v1');
  assert.equal(res.audit.webFindings[0]?.isPreprint, true);
  assert.equal(res.audit.webFindings[0]?.peerReviewed, false);
  assert.equal(res.audit.webFindings[0]?.evidenceClassification, 'PREPRINT');

  // Verify L: buildProjectPrompt compiles full telemetry, multi-run baselines, E0, and A-H mandates
  const built = buildProjectPrompt({
    project: {
      id: 'p-desi',
      name: 'Dark Energy DESI 2026',
      description: '',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 1,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    audienceDepth: 'deep',
    geminiResearch: {
      ...res,
      researchSnapshot: {
        ...(res.researchSnapshot ?? multiRunSnap),
        opportunityRadar: multiRunSnap.opportunityRadar,
      },
    },
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
  });

  assert.match(built.prompt, /Research Director Orchestration & Execution Telemetry/);
  assert.match(built.prompt, /Radar Run #1/);
  assert.match(built.prompt, /Radar Run #2/);
  assert.match(built.prompt, /CustomBreakoutColumn: 4\.8x_peer/);
  assert.match(built.prompt, /E0\. External YouTube Video Discovery Candidates/);
  assert.match(built.prompt, /External Discovered Space Explainer/);
  assert.match(
    built.prompt,
    /Independent External-AI Web Research Mandates \(Section-by-Section A–H\)/,
  );
  assert.match(built.prompt, /missing metrics remain `n\/a`, never zero/);
});

void test('Director Category E: generateWithGemini combined tools HTTP 400 falls back cleanly on SAME model without blocking standalone google_search', async () => {
  const seenRequests: Array<{ model: string; hasFc: boolean; hasGs: boolean }> = [];
  const fetch400Combined: typeof fetch = async (input, init) => {
    const model = getModelFromUrl(getRequestUrl(input));
    const body = typeof init?.body === 'string' ? init.body : '{}';
    const parsedRaw: unknown = JSON.parse(body);
    const toolsRaw =
      parsedRaw &&
      typeof parsedRaw === 'object' &&
      'tools' in parsedRaw &&
      Array.isArray(parsedRaw.tools)
        ? parsedRaw.tools
        : [];
    const tools = toolsRaw.filter(
      (t): t is Record<string, unknown> => Boolean(t) && typeof t === 'object',
    );
    const hasFc = tools.some((t) => 'functionDeclarations' in t);
    const hasGs = tools.some((t) => 'google_search' in t);
    seenRequests.push({ model, hasFc, hasGs });

    if (hasFc && hasGs) {
      return makeJsonResponse(400, {
        error: {
          code: 400,
          status: 'INVALID_ARGUMENT',
          message: 'Tool use with function calling and google_search together is unsupported.',
        },
      });
    }
    return makeJsonResponse(200, {
      candidates: [
        {
          content: {
            parts: [
              {
                functionCall: { name: 'search_youtube_videos', args: { query: 'Europa Clipper' } },
              },
            ],
          },
        },
      ],
    });
  };

  const session = createGeminiSession({ maxHttpAttempts: 5 });
  const res = await generateWithGemini({
    apiKey: 'KEY',
    prompt: 'Analyze Europa Clipper',
    selectedModel: 'gemini-3.6-flash',
    discoveredModels: ['gemini-3.6-flash', 'gemini-4-helium'],
    functionDeclarations: GEMINI_TOOL_DECLARATIONS,
    enableGoogleSearch: true,
    session,
    fetchImpl: fetch400Combined,
  });

  assert.equal(seenRequests.length, 2);
  assert.equal(seenRequests[0]?.model, 'gemini-3.6-flash');
  assert.equal(seenRequests[0]?.hasFc, true);
  assert.equal(seenRequests[0]?.hasGs, true);
  // Retried on the SAME model without google_search!
  assert.equal(seenRequests[1]?.model, 'gemini-3.6-flash');
  assert.equal(seenRequests[1]?.hasFc, true);
  assert.equal(seenRequests[1]?.hasGs, false);
  assert.equal(session.combinedToolsUnsupported, true);
  assert.equal(
    session.groundingBlocked,
    false,
    'Combined tool 400 must NOT block standalone google_search',
  );
  assert.equal(res.functionCalls?.[0]?.name, 'search_youtube_videos');
});

void test('Director Category K: validateTwoFileNarrationConsistency validates 1-to-1 sync, full instructions, [PAUSE], and metadata leaks', () => {
  const fullInstrA = COSYVOICE_INSTRUCTIONS.find((i) => i.code === 'A')?.enInstruction ?? '';
  const fullInstrB = COSYVOICE_INSTRUCTIONS.find((i) => i.code === 'B')?.enInstruction ?? '';

  const validCosy = [
    'Title: Why Enceladus Geysers Matter',
    '',
    '[00:00–00:20] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${fullInstrB}`,
    'Text to synthesize: Cassini flew straight through an icy plume erupting into space. Inside those frozen grains, instruments detected complex carbon molecules.',
    '',
    '[00:20–00:45] | Section: Evidence | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
    `Instruction: ${fullInstrA}`,
    'Text to synthesize: That discovery turned a tiny frozen moon into a top ocean-world target.',
    '',
    'Description: Full documentary summary.',
    'Tags: enceladus, cassini, ocean world',
  ].join('\n');

  const validClean =
    'Cassini flew straight through an icy plume erupting into space. Inside those frozen grains, instruments detected complex carbon molecules. That discovery turned a tiny frozen moon into a top ocean-world target.';

  const okReport = validateTwoFileNarrationConsistency(validCosy, validClean);
  assert.equal(okReport.ok, true);
  assert.equal(okReport.cosySectionCount, 2);
  assert.equal(okReport.cosySentenceCount, 3);
  assert.equal(okReport.cleanSentenceCount, 3);
  assert.equal(okReport.matchedSentenceCount, 3);
  assert.equal(okReport.issues.length, 0);

  // Code-only instruction + [PAUSE] + metadata leak + missing sentence
  const brokenCosy = [
    '[00:00–00:20] | Section: Hook | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: B',
    'Text to synthesize: Cassini flew straight through an icy plume erupting into space. [PAUSE] Inside those frozen grains, instruments detected complex carbon molecules.',
  ].join('\n');
  const brokenClean =
    '[00:00–00:20] Cassini flew straight through an icy plume erupting into space. Extra invented line in clean file.';

  const badReport = validateTwoFileNarrationConsistency(brokenCosy, brokenClean);
  assert.equal(badReport.ok, false);
  assert.equal(badReport.invalidInstructions.length, 1);
  assert.equal(badReport.pauseTagCount, 1);
  assert.ok(badReport.cleanMetadataLeaks.length >= 1);
  assert.equal(badReport.missingInClean.length, 1);
  assert.equal(badReport.extraInClean.length, 1);
  assert.ok(badReport.issues.some((i) => i.id === 'short-or-code-only-instruction'));
  assert.ok(badReport.issues.some((i) => i.id === 'pause-tag-present'));
  assert.ok(badReport.issues.some((i) => i.id === 'clean-metadata-leak'));
});

function countOccurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while (true) {
    const found = haystack.indexOf(needle, idx);
    if (found < 0) break;
    count += 1;
    idx = found + needle.length;
  }
  return count;
}

void test('Repair Category A: Full Channel Identity V2.1 sent to Director, Synthesis & Script Audit; ZERO CosyVoice master sent to Gemini; local compiler embeds both exactly once', async () => {
  const fullIdentity = buildOptimizedChannelIdentityMasterText({
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
  });
  const fullCosy = buildOptimizedCosyVoiceMasterText();
  const cosyProbe = COSYVOICE_INSTRUCTIONS.find((i) => i.code === 'K')?.enInstruction ?? '';
  assert.ok(fullIdentity.length > 500);
  assert.ok(cosyProbe.length > 40);

  const capturedDirectorAndSynth: Array<{ systemInstruction: string; label: string }> = [];
  let turn = 0;
  const fakeVideo = {
    id: 'vidReal0001',
    title: 'JWST Spectra of K2-18 b Explained',
    description: 'Deep science explainer.',
    channel: 'Space Lab',
    channelId: 'UCRealChannel0000000001',
    date: '2026-01-10',
    stats: [{ label: 'views', count: '120000' }],
  };

  const res = await runGeminiOrchestratedResearch(
    {
      topic: 'K2-18 b biosignature',
      geminiApiKey: 'TEST_GEMINI_KEY',
      youtubeApiKey: 'TEST_YT_KEY',
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'signature',
      voiceCard: 'UNIQUE_VOICE_MARKER_END_987654321',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      isAndroid: false,
    },
    {
      maxHttpAttempts: 6,
      deps: {
        callGemini: async (opts) => {
          turn += 1;
          capturedDirectorAndSynth.push({
            systemInstruction: opts.systemInstruction ?? '',
            label: `turn-${turn}`,
          });
          if (turn === 1) {
            return {
              text: JSON.stringify({
                initialPlan: {
                  topicInterpretation: 'K2-18 b exoplanet spectroscopy',
                  disambiguationRisk: 'none',
                  initialYoutubeQuery: 'K2-18 b JWST',
                  initialRadarQuery: 'K2-18 b JWST',
                  initialPythonTopic: null,
                  expectedChannelTypes: ['astrophysics'],
                  groundingQueriesPlanned: ['K2-18 b NASA Webb'],
                  sufficiencyTarget: 'engines + channels',
                },
              }),
              functionCalls: [
                { name: 'search_youtube_videos', args: { query: 'K2-18 b JWST' } },
                { name: 'run_opportunity_radar', args: { query: 'K2-18 b JWST' } },
              ],
              model: 'gemini-2.5-flash',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          // Return synthesis on Phase 5 (force Phase 5 by returning no synthesis JSON in turn 2)
          if (turn === 2) {
            return {
              text: 'Review complete.',
              model: 'gemini-2.5-flash',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [{ videoId: 'vidReal0001', reason: 'strong match' }],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              qualityPassed: true,
            }),
            model: 'gemini-2.5-flash',
            grounded: true,
            groundedSources: [{ title: 'NASA Webb', url: 'https://science.nasa.gov/webb' }],
            searchQueries: ['K2-18 b NASA Webb'],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [fakeVideo],
        runRadarSearch: async () => analyzeOpportunityVideos([fakeVideo], Date.now(), { query: 'K2-18 b JWST' }),
        runChannelAudit: async () =>
          buildTypedTestChannelAnalysis({
            channelId: 'UCRealChannel0000000001',
            title: 'Space Lab',
            subscriberCount: 50000,
            subscriberCountAvailable: true,
            medianViews: 45000,
            uploadsPerMonth: 4,
            winningTitleWords: [],
          }),
      },
    },
  );

  // Director (turn 1) AND Synthesis (turn 3) BOTH get full Channel Identity V2.1 and NO CosyVoice master
  assert.ok(capturedDirectorAndSynth.length >= 3);
  assert.ok(capturedDirectorAndSynth[0].systemInstruction.includes(fullIdentity));
  assert.ok(capturedDirectorAndSynth[0].systemInstruction.includes('UNIQUE_VOICE_MARKER_END_987654321'));
  assert.equal(capturedDirectorAndSynth[0].systemInstruction.includes(cosyProbe), false);
  // Ensure voice card is NOT duplicated as truncated prefix
  assert.equal(capturedDirectorAndSynth[0].systemInstruction.includes('Creator Voice DNA:'), false);

  const synthCall = capturedDirectorAndSynth[capturedDirectorAndSynth.length - 1];
  assert.ok(synthCall.systemInstruction.includes(fullIdentity));
  assert.ok(synthCall.systemInstruction.includes('UNIQUE_VOICE_MARKER_END_987654321'));
  assert.equal(synthCall.systemInstruction.includes(cosyProbe), false);

  // Script audit MUST NOT receive CosyVoice A-Q master even when includeCosyVoicePlan=true
  let auditSystemInstruction = '';
  await runGeminiScriptAudit(
    {
      scriptText: 'Cassini flew past Saturn and measured the icy plume directly.',
      topic: 'Enceladus',
      geminiApiKey: 'TEST_GEMINI_KEY',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'signature',
      mode: 'long',
      tone: 'cinematic',
      workflow: 'single',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      includeCosyVoicePlan: true,
      cosyVoiceCodes: ['A', 'B', 'K'],
    },
    {
      callGemini: async (opts) => {
        auditSystemInstruction = opts.systemInstruction ?? '';
        return {
          text: JSON.stringify({
            overallScore: 82,
            humanScore: 80,
            rhythmScore: 80,
            epistemicScore: 85,
            ttsScore: 88,
            verdictLabelFa: 'خوب',
            summaryFa: 'سالم',
            issues: [],
            fixPromptEn: '',
          }),
          model: 'gemini-2.5-flash',
          grounded: false,
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [],
        };
      },
    },
  );
  assert.ok(auditSystemInstruction.includes(fullIdentity));
  assert.equal(auditSystemInstruction.includes(cosyProbe), false);
  assert.equal(auditSystemInstruction.includes('COSYVOICE 3'), false);

  // Local prompt compiler MUST contain BOTH complete masters EXACTLY ONCE each
  const compiled = buildProjectPrompt({
    project: {
      id: 'proj-1',
      name: 'K2-18 b biosignature',
      storyIds: [],
      videoIds: [],
      createdAt: 1,
      updatedAt: 2,
    },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    geminiResearch: res,
    mode: 'long',
    workflow: 'single',
    tone: 'cinematic',
    audienceDepth: 'deep',
    targetLength: '12-15m',
    includeChannelIdentity: false,
    includeCosyVoicePlan: false,
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'signature',
  });
  assert.equal(countOccurrences(compiled.prompt, fullIdentity), 1);
  assert.equal(countOccurrences(compiled.prompt, fullCosy), 1);
});

void test('Repair Category B: Anti-hallucination gate rejects fabricated videoId/channelId, locks metrics to raw records, keeps nullables null, and blocks YouTube/unverified URLs', async () => {
  const realVideo = {
    id: 'realVid0001',
    title: 'Real Raw Video Title',
    description: 'desc',
    channel: 'Real Channel Name',
    channelId: 'UCRealChannel0000000001',
    date: '2026-02-01',
    stats: [{ label: 'views', count: '42000' }],
  };
  const realChannelNullSubs = buildTypedTestChannelAnalysis({
    channelId: 'UCRealChannel0000000001',
    title: 'Real Channel Name',
    subscriberCount: 0,
    subscriberCountAvailable: false,
    medianViews: 25000,
    uploadsPerMonth: 3,
    winningTitleWords: [{ word: 'jwst', count: 5 }],
  });

  let turn = 0;
  const res = await runGeminiOrchestratedResearch(
    {
      topic: 'JWST deep field',
      geminiApiKey: 'TEST_GEMINI_KEY',
      youtubeApiKey: 'TEST_YT_KEY',
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'cosmic_mysteries',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      isAndroid: false,
    },
    {
      deps: {
        callGemini: async () => {
          turn += 1;
          if (turn === 1) {
            return {
              text: JSON.stringify({
                youtubeSearch: { query: 'JWST deep field' },
                channelAnalyzer: {
                  strategy: 'explicit',
                  targets: ['UCRealChannel0000000001'],
                },
              }),
              model: 'gemini-2.5-flash',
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
                  videoId: 'realVid0001',
                  title: 'FAKE OVERWRITTEN TITLE',
                  channel: 'FAKE CHANNEL',
                  views: '999999999',
                  url: 'https://evil.example/fake',
                  reason: 'real pick',
                },
                {
                  videoId: 'fakeHallucinated999',
                  title: 'Invented Video',
                  reason: 'hallucinated',
                },
              ],
              acceptedChannels: [
                {
                  channelId: 'UCRealChannel0000000001',
                  title: 'FAKE CH NAME',
                  subscribers: 9999999,
                  medianViews: 8888888,
                  reason: 'real channel',
                },
                {
                  channelId: 'UCFakeChannel0000000009',
                  title: 'Invented Channel',
                  reason: 'hallucinated',
                },
              ],
              webFindings: [
                {
                  title: 'YouTube inside webFindings',
                  url: 'https://www.youtube.com/watch?v=abc12345678',
                  sourceName: 'YouTube',
                  publishedOrYear: '2026',
                  keyFact: 'should be filtered',
                  epistemicStatus: 'news',
                },
                {
                  title: 'Invented paper URL',
                  url: 'https://fake-journal.example/paper',
                  sourceName: 'Fake',
                  publishedOrYear: '2026',
                  keyFact: 'should fail closed',
                  epistemicStatus: 'measured',
                },
              ],
              qualityPassed: true,
            }),
            model: 'gemini-2.5-flash',
            grounded: true,
            groundedSources: [{ title: 'NASA', url: 'https://science.nasa.gov/jwst' }],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => [realVideo],
        runChannelAudit: async () => realChannelNullSubs,
      },
    },
  );

  // Only realVid0001 accepted, with RAW title/channel/views/url strictly enforced
  assert.equal(res.audit.acceptedVideos.length, 1);
  assert.equal(res.audit.acceptedVideos[0].videoId, 'realVid0001');
  assert.equal(res.audit.acceptedVideos[0].title, 'Real Raw Video Title');
  assert.equal(res.audit.acceptedVideos[0].channel, 'Real Channel Name');
  assert.equal(res.audit.acceptedVideos[0].views, '42000');
  assert.equal(
    res.audit.acceptedVideos[0].url,
    'https://www.youtube.com/watch?v=realVid0001',
  );
  // Featured shortlist matches accepted IDs
  assert.deepEqual(res.audit.featuredVideoIds, ['realVid0001']);

  // Only real channel accepted, with hidden subscribers preserved as null (NOT 0 or Gemini's 9999999)
  assert.equal(res.audit.acceptedChannels.length, 1);
  assert.equal(res.audit.acceptedChannels[0].title, 'Real Channel Name');
  assert.equal(res.audit.acceptedChannels[0].subscribers, null);
  assert.equal(res.audit.acceptedChannels[0].medianViews, 25000);
  assert.deepEqual(res.audit.acceptedChannels[0].winningTitleWords, ['jwst']);

  // Both hallucinated video and hallucinated channel logged in rejectedItems
  assert.ok(res.audit.rejectedItems.some((r) => r.idOrHandle === 'fakeHallucinated999'));
  assert.ok(res.audit.rejectedItems.some((r) => r.idOrHandle === 'UCFakeChannel0000000009'));

  // YouTube URL & unverified URL excluded from scientific webFindings
  assert.equal(
    res.audit.webFindings.some((w) => w.url.includes('youtube.com')),
    false,
  );
  assert.equal(
    res.audit.webFindings.some((w) => w.url.includes('fake-journal.example')),
    false,
  );
});

void test('Repair Category C: 30-record preservation across engines, tool budget matches sum, duplicate provenance & separate Radar baselines preserved', () => {
  assert.equal(MAX_YT_RECORDS_IN_SNAPSHOT, 30);
  assert.equal(MAX_RADAR_RECORDS_IN_SNAPSHOT, 30);
  assert.equal(MAX_PYTHON_RECORDS_IN_SNAPSHOT, 30);
  assert.equal(MAX_CHANNEL_OUTLIERS_IN_SNAPSHOT, 30);
  assert.equal(MAX_CHANNELS_IN_SNAPSHOT, 10);
  const expectedToolSum = Object.values(TOOL_SPECIFIC_MAX_CALLS).reduce((a, b) => a + b, 0);
  assert.equal(DEFAULT_MAX_TOOL_EXECUTIONS, expectedToolSum);

  const yt30 = Array.from({ length: 30 }, (_, i) => ({
    id: `ytVid_${String(i).padStart(2, '0')}abc`,
    title: `YT Video ${i}`,
    description: '',
    channel: `Ch ${i}`,
    date: '2026-01-15',
    stats: [{ label: 'views', count: String(10000 + i * 100) }],
  }));
  const radarRun1Videos = Array.from({ length: 30 }, (_, i) => ({
    id: `radVid_${String(i).padStart(2, '0')}ab`,
    title: `Radar Video ${i}`,
    description: '',
    channel: `RCh ${i}`,
    date: '2026-01-10',
    stats: [{ label: 'views', count: String(50000 + i * 500) }],
  }));
  const py30 = Array.from({ length: 30 }, (_, i) => ({
    'Video ID': `pyVid_${String(i).padStart(2, '0')}abc`,
    Title: `Python Video ${i}`,
    Creator: `PCh ${i}`,
    Views: 20000 + i,
    CustomMetricCol: `custom-${i}`,
  }));

  const sharedVideo = yt30[0];
  const snap = buildFourEngineSnapshot({
    youtubeQuery: 'query one',
    youtubeVideos: yt30,
    radarQuery: 'radar run 1',
    radarAnalysis: null,
    pythonTopic: 'space python',
    pythonResponse: null,
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
    youtubeRuns: [
      { query: 'query one', videos: yt30, fromCache: false },
      { query: 'query two', videos: [sharedVideo], fromCache: false },
    ],
    radarRuns: [
      {
        query: 'radar run 1',
        analysis: analyzeOpportunityVideos(radarRun1Videos, Date.now(), { query: 'radar run 1' }),
        fromCache: false,
      },
      {
        query: 'radar run 2',
        analysis: analyzeOpportunityVideos([radarRun1Videos[0]], Date.now(), {
          query: 'radar run 2',
        }),
        fromCache: false,
      },
    ],
    pythonRuns: [
      {
        topic: 'space python',
        response: {
          ok: true,
          topic: 'space python',
          rows: py30,
          workbookFileName: 'scout.xlsx',
          quota: { searchCalls: 1, generalUnits: 2 },
          warnings: [],
          error: null,
        },
        fromCache: false,
      },
    ],
  });

  assert.equal(snap.youtubeSearch.records.length, 30);
  assert.equal(snap.youtubeSearch.records[0].seenInRunIndexes?.length, 2);
  assert.deepEqual(snap.youtubeSearch.records[0].seenInQueries, ['query one', 'query two']);
  assert.equal(snap.opportunityRadar.runs?.length, 2);
  // Shared Radar video across run 1 & run 2 retains BOTH run records with separate baselines
  assert.equal(snap.opportunityRadar.records.length, 31);
  assert.equal(snap.pythonScout.records.length, 30);
  assert.equal(snap.pythonScout.records[29].CustomMetricCol, 'custom-29');
});

void test('Repair Category D: Honest sufficiency evaluation never returns sufficient solely for valid JSON', () => {
  const emptyRaw = {
    youtubeVideos: [],
    radarAnalysis: null,
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
    scienceResult: null,
  };

  const incomplete = evaluateResearchSufficiency({
    snapshot: emptyRaw,
    youtubeStatus: 'empty',
    radarStatus: 'empty',
    pythonStatus: 'skipped',
    channelStatus: 'empty',
    hasParsedSynthesis: true,
    hasYouTubeKey: true,
    isAndroid: false,
    requireWebVerification: true,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: false,
    stopReason: 'completed',
  });
  assert.equal(incomplete.sufficiencyMet, false);
  assert.equal(incomplete.sufficiencyStatus, 'incomplete');

  const quota = evaluateResearchSufficiency({
    snapshot: emptyRaw,
    youtubeStatus: 'failed',
    radarStatus: 'failed',
    pythonStatus: 'skipped',
    channelStatus: 'failed',
    hasParsedSynthesis: false,
    hasYouTubeKey: true,
    isAndroid: false,
    requireWebVerification: true,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: true,
    errorKind: 'quota_daily',
    stopReason: 'quota_exhausted',
  });
  assert.equal(quota.sufficiencyMet, false);
  assert.equal(quota.sufficiencyStatus, 'quota_limited');

  const skipped = evaluateResearchSufficiency({
    snapshot: emptyRaw,
    youtubeStatus: 'skipped',
    radarStatus: 'skipped',
    pythonStatus: 'skipped',
    channelStatus: 'skipped',
    hasParsedSynthesis: true,
    hasYouTubeKey: false,
    isAndroid: false,
    requireWebVerification: true,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: false,
    stopReason: 'completed',
  });
  assert.equal(skipped.sufficiencyMet, false);
  assert.equal(skipped.sufficiencyStatus, 'skipped');
});

void test('Repair Category E: Fallback labeling, actual executed plan, separated accounting, cache provenance, and unavailable freshness', async () => {
  // All skipped/failed => freshness is 'unavailable' (never 'live')
  const unavailableSnap = buildFourEngineSnapshot({
    youtubeQuery: 'q',
    youtubeVideos: [],
    youtubeSkippedReason: 'no key',
    radarQuery: 'q',
    radarAnalysis: null,
    radarSkippedReason: 'no key',
    pythonTopic: 'q',
    pythonResponse: null,
    pythonSkippedReason: 'not android',
    channelTargets: [],
    channelAnalyses: [],
    channelErrors: [],
    channelSkippedReason: 'no key',
    youtubeRuns: [{ query: 'q', videos: [], skippedReason: 'no key' }],
    radarRuns: [{ query: 'q', analysis: null, skippedReason: 'no key' }],
    pythonRuns: [{ topic: 'q', response: null, skippedReason: 'not android' }],
    channelRuns: [{ targets: [], analyses: [], errors: [], skippedReason: 'no key' }],
  });
  assert.equal(unavailableSnap.freshness, 'unavailable');

  // Fallback path marks fallbackUsed=true, executionSource='fallback', and records actual executed options
  let ytCalls = 0;
  const fallbackRes = await runGeminiOrchestratedResearch(
    {
      topic: 'Europa Clipper',
      geminiApiKey: 'TEST_KEY',
      youtubeApiKey: 'TEST_YT',
      mode: 'short',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '30-45s',
      audienceDepth: 'broad',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: false,
      searchLanguage: 'en',
      searchDays: 30,
      isAndroid: false,
    },
    {
      enableFunctionCalling: false,
      deps: {
        callGemini: async () => ({
          text: JSON.stringify({
            acceptedVideos: [],
            acceptedChannels: [],
            rejectedItems: [],
            webFindings: [],
            qualityPassed: true,
          }),
          model: 'gemini-2.5-flash',
          grounded: false,
          groundedSources: [],
          searchQueries: [],
          fallbackHistory: [],
        }),
        runYouTubeSearch: async () => {
          ytCalls += 1;
          return [];
        },
        runRadarSearch: async () =>
          analyzeOpportunityVideos([], Date.now(), { query: 'Europa Clipper' }),
      },
    },
  );
  assert.equal(ytCalls, 1);
  assert.equal(fallbackRes.fallbackUsed, true);
  assert.equal(fallbackRes.lastPlan.executionSource, 'fallback');
  assert.equal(fallbackRes.lastPlan.youtubeSearch.count, 30);
  assert.equal(fallbackRes.lastPlan.youtubeSearch.duration, 'short');
  assert.equal(fallbackRes.budgetSummary?.geminiApiCalls, 1);
  // Mock callGemini did not perform real HTTP transport
  assert.equal(fallbackRes.budgetSummary?.httpAttemptsUsed, 0);
  // 1 YouTube + 1 Radar executed on Web/iOS (Python skipped, 0 channels discovered)
  assert.ok((fallbackRes.budgetSummary?.localToolExecutions ?? 0) >= 2);
  assert.ok(fallbackRes.toolExecutionLog?.every((e) => e.executionSource === 'fallback' || e.status === 'skipped'));
});

void test('Repair Category F: Prompt Studio hard constraints enforced at tool execution boundary', async () => {
  let receivedOpts: { duration?: string; days?: number; language?: string; regionCode?: string } | undefined;
  const ctx: GeminiToolExecutionContext = {
    topic: 'Mars dust storms',
    youtubeApiKey: 'TEST_YT',
    isAndroid: false,
    hardConstraints: {
      duration: 'short',
      maxDays: 30,
      language: 'en',
      regionCode: 'US',
    },
    snapshot: createEmptyToolSnapshotCollector(),
    budget: createGeminiToolBudget(),
    runYouTubeSearch: async (_q, opts) => {
      receivedOpts = opts;
      return [];
    },
    runYouTubeSearchWithMeta: async (_q, opts) => {
      receivedOpts = opts;
      return { data: [], fromCache: true, retrievedAt: '2026-01-01T00:00:00.000Z' };
    },
    runRadarSearch: async () => analyzeOpportunityVideos([], Date.now(), { query: 'mars' }),
    runChannelAudit: async () => {
      throw new Error('unused');
    },
    runPythonScout: async () => {
      throw new Error('unused');
    },
    fetchVideoIntel: async () => {
      throw new Error('unused');
    },
  };

  const out = await executeGeminiToolCall(
    {
      name: 'search_youtube_videos',
      args: { query: 'Mars dust storms', duration: 'long', days: 365, language: '', region: 'GB' },
    },
    ctx,
    { executionSource: 'gemini' },
  );
  assert.equal(receivedOpts?.duration, 'short');
  assert.equal(receivedOpts?.days, 30);
  assert.equal(receivedOpts?.language, 'en');
  assert.equal(receivedOpts?.regionCode, 'US');
  assert.equal(out.logEntry.status, 'cached');
  assert.equal(out.logEntry.fromCache, true);
  assert.equal(out.logEntry.retrievedAt, '2026-01-01T00:00:00.000Z');
  assert.equal(out.logEntry.executionSource, 'gemini');
});

void test('Repair Category G: Strengthened validateTwoFileNarrationConsistency catches exact wording, casing, number, punctuation, and order mismatches while allowing approved CosyVoice markup', () => {
  const fullInstrA = COSYVOICE_INSTRUCTIONS.find((i) => i.code === 'A')?.enInstruction ?? '';
  const makeCosy = (text: string) =>
    [
      '[00:00–00:20] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
      `Instruction: ${fullInstrA}`,
      `Text to synthesize: ${text}`,
    ].join('\n');

  // Approved CosyVoice markup ([breath], [laughter], <strong>) passes exact match
  const withApprovedMarkup = validateTwoFileNarrationConsistency(
    makeCosy('Cassini measured <strong>125</strong> plumes. [breath] That changed everything!'),
    'Cassini measured 125 plumes. That changed everything!',
  );
  assert.equal(withApprovedMarkup.ok, true);
  assert.equal(withApprovedMarkup.exactOrderedMatch, true);

  // Changed word fails
  const changedWord = validateTwoFileNarrationConsistency(
    makeCosy('Cassini measured 125 plumes. That changed everything.'),
    'Cassini measured 125 plumes. That altered everything.',
  );
  assert.equal(changedWord.ok, false);
  assert.equal(changedWord.exactOrderedMatch, false);
  assert.ok(changedWord.firstMismatch);
  assert.ok(changedWord.issues.some((i) => i.id === 'exact-text-mismatch'));

  // Changed number fails
  const changedNumber = validateTwoFileNarrationConsistency(
    makeCosy('Distance is 1.5 million kilometers.'),
    'Distance is 1.6 million kilometers.',
  );
  assert.equal(changedNumber.ok, false);
  assert.equal(changedNumber.exactOrderedMatch, false);

  // Changed punctuation fails
  const changedPunct = validateTwoFileNarrationConsistency(
    makeCosy('Wait, did you see that?'),
    'Wait did you see that!',
  );
  assert.equal(changedPunct.ok, false);
  assert.equal(changedPunct.exactOrderedMatch, false);

  // Changed casing fails
  const changedCase = validateTwoFileNarrationConsistency(
    makeCosy('NASA launched Webb.'),
    'nasa launched Webb.',
  );
  assert.equal(changedCase.ok, false);
  assert.equal(changedCase.exactOrderedMatch, false);

  // Reordered sentences fail
  const reordered = validateTwoFileNarrationConsistency(
    makeCosy('First sentence here. Second sentence here.'),
    'Second sentence here. First sentence here.',
  );
  assert.equal(reordered.ok, false);
  assert.equal(reordered.exactOrderedMatch, false);

  // Extra sentence fails
  const extra = validateTwoFileNarrationConsistency(
    makeCosy('Only one sentence here.'),
    'Only one sentence here. Sneaky extra line.',
  );
  assert.equal(extra.ok, false);
  assert.equal(extra.exactOrderedMatch, false);
});

function buildTypedTestChannelAnalysis(params: {
  channelId: string;
  title: string;
  subscriberCount: number;
  subscriberCountAvailable: boolean;
  medianViews: number;
  uploadsPerMonth: number;
  winningTitleWords?: ChannelAnalysis['winningTitleWords'];
  candidates?: ChannelAnalysis['candidates'];
}): ChannelAnalysis {
  const candidates = params.candidates ?? [];
  return {
    channelId: params.channelId,
    dataset: {
      channel: {
        id: params.channelId,
        title: params.title,
        description: 'Space science channel',
        publishedAt: '2020-01-01T00:00:00.000Z',
        subscriberCount: params.subscriberCount,
        subscriberCountAvailable: params.subscriberCountAvailable,
        totalViewCount: 1_000_000,
        videoCount: Math.max(10, candidates.length),
        uploadsPlaylistId: `UU${params.channelId.slice(2)}`,
        thumbnail: '',
      },
      videos: candidates.map((c) => c.row),
      summary: {
        videoCount: Math.max(10, candidates.length),
        totalViews: 1_000_000,
        medianViews: params.medianViews,
        meanViews: Math.round(params.medianViews * 1.2),
        avgUploadGapDays: 7,
        bestDayOfWeek: 'Thursday',
        bestHourUTC: 16,
        topPerformers: candidates.slice(0, 3).map((c) => c.row),
        bottomPerformers: [],
      },
      generatedAt: '2026-02-01T00:00:00.000Z',
    },
    windowDays: 365,
    candidates,
    viewsSkew: 1.2,
    consistencyCV: 0.4,
    uploadsPerMonth: params.uploadsPerMonth,
    durationSplit: {
      shorts: { count: 0, medianViews: 0, measurableCount: 0 },
      long: {
        count: Math.max(10, candidates.length),
        medianViews: params.medianViews,
        measurableCount: Math.max(10, candidates.length),
      },
    },
    distribution: [],
    uploadHeatmap: [],
    bestTimes: [],
    topTags: [],
    winningTitleWords: params.winningTitleWords ?? [],
    winningTitleWordsLong: [],
    winningTitleWordsShort: [],
    titlePatterns: [],
    titlePhrases: [],
    velocityLeaders: [],
    relatedTitlePairs: [],
    sampleConfidence: 'medium',
  };
}

void test('Final Pass 1: Function Calling capability rejection switches to next discovered model, preserves error taxonomy, and caches safely', async () => {
  // Capability rejection vs schema bug vs transient errors
  const capErr = classifyHttpError(
    400,
    { message: 'Function calling is not enabled for this model.', status: 'INVALID_ARGUMENT', reasons: '', quotaInfo: '' },
    'gemini-4-helium',
    'KEY',
    false,
    true,
  );
  assert.equal(capErr.kind, 'function_calling_unsupported');

  const schemaErr = classifyHttpError(
    400,
    { message: 'Invalid JSON schema at parameters.properties.count: missing type', status: 'INVALID_ARGUMENT', reasons: '', quotaInfo: '' },
    'gemini-4-helium',
    'KEY',
    false,
    true,
  );
  assert.equal(schemaErr.kind, 'function_calling_schema_error');

  const rateErr = classifyHttpError(
    429,
    { message: 'Quota exceeded for quota metric RequestsPerMinute', status: 'RESOURCE_EXHAUSTED', reasons: '', quotaInfo: '' },
    'gemini-4-helium',
    'KEY',
    false,
    true,
  );
  assert.equal(rateErr.kind, 'rate_limit');

  const quotaErr = classifyHttpError(
    429,
    { message: 'Quota exceeded for quota metric RequestsPerDay', status: 'RESOURCE_EXHAUSTED', reasons: '', quotaInfo: '' },
    'gemini-4-helium',
    'KEY',
    false,
    true,
  );
  assert.equal(quotaErr.kind, 'quota_daily');

  // Switch from first discovered model rejecting FC to second discovered model supporting FC
  const calledModels: string[] = [];
  const session = createGeminiSession({ maxHttpAttempts: 6 });
  const result = await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'Analyze topic',
    selectedModel: 'auto',
    discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash'],
    functionDeclarations: GEMINI_TOOL_DECLARATIONS,
    session,
    pacingMs: 0,
    rateLimitRetryMs: 0,
    useGlobalQuotaLedger: false,
    fetchImpl: async (input) => {
      const m = getModelFromUrl(getRequestUrl(input));
      calledModels.push(m);
      if (m === 'gemini-4-helium') {
        return makeJsonResponse(400, {
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'Function calling is not supported for this model.',
          },
        });
      }
      return makeJsonResponse(200, {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'search_youtube_videos', args: { query: 'Europa' } } }],
            },
          },
        ],
      });
    },
  });

  assert.deepEqual(calledModels, ['gemini-4-helium', 'gemini-3.5-flash']);
  assert.equal(result.model, 'gemini-3.5-flash');
  assert.equal(result.functionCallingStatus, 'model_switched');
  assert.equal(result.functionCalls?.[0]?.name, 'search_youtube_videos');
  assert.ok(session.functionCallingUnsupportedModels.has('gemini-4-helium'));
  assert.equal(result.fallbackHistory.length, 1);
  assert.equal(result.fallbackHistory[0].fromModel, 'gemini-4-helium');
  assert.equal(result.fallbackHistory[0].toModel, 'gemini-3.5-flash');

  // Schema error must NOT retry across other discovered models
  const schemaCalls: string[] = [];
  await assert.rejects(
    generateWithGemini({
      apiKey: 'TEST_KEY',
      prompt: 'Analyze topic',
      selectedModel: 'auto',
      discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash'],
      functionDeclarations: GEMINI_TOOL_DECLARATIONS,
      pacingMs: 0,
      useGlobalQuotaLedger: false,
      fetchImpl: async (input) => {
        schemaCalls.push(getModelFromUrl(getRequestUrl(input)));
        return makeJsonResponse(400, {
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: 'Invalid JSON schema in functionDeclarations[0].parameters.count',
          },
        });
      },
    }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'function_calling_schema_error',
  );
  assert.deepEqual(schemaCalls, ['gemini-4-helium']);

  // Capability cache respects TTL and exact model ID (never conflates gemini-4-helium with gemini-helium)
  const ledger = new GeminiQuotaLedger(1_000_000);
  ledger.setFunctionCallingCapability('gemini-4-helium', 'unsupported', 1_000_000, 60_000);
  assert.equal(ledger.getFunctionCallingCapability('gemini-4-helium', 1_005_000), 'unsupported');
  assert.equal(ledger.getFunctionCallingCapability('gemini-helium', 1_005_000), undefined);
  assert.equal(ledger.getFunctionCallingCapability('gemini-4-helium', 1_070_000), undefined);
});

void test('Final Pass 2: Exhausted FC models produce honest no_fc_model fallback; initial dispatch enforces ANY + allowedFunctionNames and follow-up turns restore AUTO', async () => {
  // All discovered models reject FC -> honest no_fc_model fallback (NOT disguised as Gemini-directed)
  let fallbackYtCalled = 0;
  let noFcCallIdx = 0;
  const noFcRes = await runGeminiOrchestratedResearch(
    {
      topic: 'Enceladus plumes',
      geminiApiKey: 'TEST_KEY',
      youtubeApiKey: 'TEST_YT',
      discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash'],
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: false,
      isAndroid: false,
    },
    {
      deps: {
        callGemini: async (opts) => {
          noFcCallIdx += 1;
          if (noFcCallIdx === 1 || (opts.functionDeclarations && opts.functionDeclarations.length > 0)) {
            throw new GeminiApiError(
              'No models support function calling',
              'function_calling_unsupported',
            );
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              qualityPassed: true,
            }),
            model: 'gemini-3.5-flash',
            grounded: false,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => {
          fallbackYtCalled += 1;
          return [];
        },
        runRadarSearch: async () => analyzeOpportunityVideos([], Date.now(), { query: 'Enceladus' }),
      },
    },
  );
  assert.equal(fallbackYtCalled, 1);
  assert.equal(noFcRes.stopReason, 'no_fc_model');
  assert.equal(noFcRes.functionCallingOutcome, 'no_fc_model');
  assert.equal(noFcRes.fallbackUsed, true);

  // Stateless 6-stage planning dispatches both YT & Radar engines and completes synthesis as gemini_directed
  let ytCalled = 0;
  let radarCalled = 0;
  let turnIdx = 0;
  const fcRes = await runGeminiOrchestratedResearch(
    {
      topic: 'Europa Ocean',
      geminiApiKey: 'TEST_KEY',
      youtubeApiKey: 'TEST_YT',
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: false,
      maxRounds: 0,
      isAndroid: false,
    },
    {
      maxHttpAttempts: 6,
      deps: {
        callGemini: async () => {
          turnIdx += 1;
          if (turnIdx === 1) {
            return {
              text: JSON.stringify({
                youtubeSearch: { query: 'Europa ocean' },
                opportunityRadar: { query: 'Europa ocean' },
              }),
              model: 'gemini-3.5-flash',
              grounded: false,
              groundedSources: [],
              searchQueries: [],
              fallbackHistory: [],
            };
          }
          return {
            text: JSON.stringify({
              acceptedVideos: [],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              qualityPassed: true,
            }),
            model: 'gemini-3.5-flash',
            grounded: false,
            groundedSources: [],
            searchQueries: [],
            fallbackHistory: [],
          };
        },
        runYouTubeSearch: async () => {
          ytCalled += 1;
          return [];
        },
        runRadarSearch: async () => {
          radarCalled += 1;
          return analyzeOpportunityVideos([], Date.now(), { query: 'Europa ocean' });
        },
      },
    },
  );
  assert.equal(fcRes.functionCallingOutcome, 'gemini_directed');
  assert.equal(ytCalled, 1);
  assert.equal(radarCalled, 1);
});

void test('Final Pass 3: Grounding-only Billing recovers same model without Search; project-wide Billing hard-stops honestly; mandatory web verification blocks false sufficiency', async () => {
  const session = createGeminiSession({ maxHttpAttempts: 5 });
  const requestBodies: Array<{ model: string; hasSearch: boolean; hasFunctions: boolean }> = [];
  const recovered = await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'Research Mars',
    selectedModel: 'gemini-3.5-flash',
    discoveredModels: ['gemini-3.5-flash', 'gemini-2.5-flash'],
    enableGoogleSearch: true,
    functionDeclarations: GEMINI_TOOL_DECLARATIONS,
    session,
    pacingMs: 0,
    useGlobalQuotaLedger: false,
    fetchImpl: async (input, init) => {
      const m = getModelFromUrl(getRequestUrl(input));
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      const hasSearch = bodyStr.includes('google_search');
      const hasFunctions = bodyStr.includes('functionDeclarations');
      requestBodies.push({ model: m, hasSearch, hasFunctions });
      if (hasSearch) {
        return makeJsonResponse(402, {
          error: {
            code: 402,
            status: 'FAILED_PRECONDITION',
            message: 'Billing must be enabled for Google Search grounding.',
          },
        });
      }
      return makeJsonResponse(200, {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ functionCall: { name: 'search_youtube_videos', args: { query: 'Mars' } } }],
            },
          },
        ],
      });
    },
  });

  // Same model retried once without google_search, preserving Function Calling!
  assert.equal(requestBodies.length, 2);
  assert.equal(requestBodies[0].model, 'gemini-3.5-flash');
  assert.equal(requestBodies[0].hasSearch, true);
  assert.equal(requestBodies[0].hasFunctions, true);
  assert.equal(requestBodies[1].model, 'gemini-3.5-flash');
  assert.equal(requestBodies[1].hasSearch, false);
  assert.equal(requestBodies[1].hasFunctions, true);
  assert.equal(session.groundingBlocked, true);
  assert.equal(session.groundingBillingBlocked, true);
  assert.equal(recovered.groundingBillingError, true);
  assert.equal(recovered.grounded, false);

  // Project-wide billing error (no google_search) hard-stops without cycling models
  const hardBillingModels: string[] = [];
  await assert.rejects(
    generateWithGemini({
      apiKey: 'TEST_KEY',
      prompt: 'Research Mars',
      selectedModel: 'auto',
      discoveredModels: ['gemini-3.5-flash', 'gemini-2.5-flash'],
      enableGoogleSearch: false,
      pacingMs: 0,
      useGlobalQuotaLedger: false,
      fetchImpl: async (input) => {
        hardBillingModels.push(getModelFromUrl(getRequestUrl(input)));
        return makeJsonResponse(402, {
          error: { code: 402, status: 'FAILED_PRECONDITION', message: 'Billing disabled on project' },
        });
      },
    }),
    (err: unknown) => err instanceof GeminiApiError && err.kind === 'billing_restriction',
  );
  assert.deepEqual(hardBillingModels, ['gemini-3.5-flash']);

  // Orchestrator preserves internal records and reports billing_restricted honestly on project billing failure
  const billingRun = await runGeminiOrchestratedResearch(
    {
      topic: 'JWST billing test',
      geminiApiKey: 'TEST_KEY',
      youtubeApiKey: 'TEST_YT',
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'cosmic_mysteries',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      isAndroid: false,
    },
    {
      deps: {
        callGemini: async () => {
          throw new GeminiApiError('Billing disabled on project', 'billing_restriction', {
            status: 402,
          });
        },
      },
    },
  );
  assert.equal(billingRun.projectBillingBlocked, true);
  assert.equal(billingRun.stopReason, 'billing_restricted');
  assert.equal(billingRun.partialResult, true);
});

void test('Final Pass 4: Sufficiency deduplicates video IDs across engines without deleting records and blocks sufficient when mandatory web verification fails', () => {
  const sharedVideos = Array.from({ length: 4 }, (_, i) => ({
    id: `dupVid_000${i}`,
    title: `Shared Video ${i}`,
    description: '',
    channel: 'Space Lab',
    date: '2026-01-10',
    stats: [{ label: 'views', count: '10000' }],
  }));
  const rawWithDupes = {
    youtubeVideos: sharedVideos, // 4 records
    radarAnalysis: analyzeOpportunityVideos(sharedVideos, Date.now(), { query: 'shared' }), // same 4 IDs -> only 4 unique total!
    channelAnalyses: [],
    channelErrors: [],
    pythonResponse: null,
    scienceResult: null,
  };

  // Even without web verification, 4 unique IDs across 2 engines MUST NOT count as 8 records!
  const dedupeEval = evaluateResearchSufficiency({
    snapshot: rawWithDupes,
    youtubeStatus: 'ok',
    radarStatus: 'ok',
    pythonStatus: 'skipped',
    channelStatus: 'empty',
    hasParsedSynthesis: true,
    hasYouTubeKey: true,
    isAndroid: false,
    requireWebVerification: false,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: false,
    stopReason: 'completed',
  });
  assert.equal(dedupeEval.sufficiencyMet, false);
  assert.equal(dedupeEval.sufficiencyStatus, 'partially_sufficient');
  assert.ok(dedupeEval.sufficiencyReason.includes('4 unique videos'));

  // 2 engines with 6 UNIQUE videos CANNOT bypass mandatory Web Verification
  const sixUniqueYt = Array.from({ length: 3 }, (_, i) => ({
    id: `ytUniq_000${i}`,
    title: `YT ${i}`,
    description: '',
    channel: 'Space Lab',
    date: '2026-01-10',
    stats: [{ label: 'views', count: '10000' }],
  }));
  const sixUniqueRad = Array.from({ length: 3 }, (_, i) => ({
    id: `radUniq_00${i}`,
    title: `Rad ${i}`,
    description: '',
    channel: 'Space Lab',
    date: '2026-01-10',
    stats: [{ label: 'views', count: '20000' }],
  }));
  const webBlocked = evaluateResearchSufficiency({
    snapshot: {
      youtubeVideos: sixUniqueYt,
      radarAnalysis: analyzeOpportunityVideos(sixUniqueRad, Date.now(), { query: 'q' }),
      channelAnalyses: [],
      channelErrors: [],
      pythonResponse: null,
      scienceResult: null,
    },
    youtubeStatus: 'ok',
    radarStatus: 'ok',
    pythonStatus: 'skipped',
    channelStatus: 'empty',
    hasParsedSynthesis: true,
    hasYouTubeKey: true,
    isAndroid: false,
    requireWebVerification: true,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: false,
    stopReason: 'completed',
  });
  assert.equal(webBlocked.sufficiencyMet, false);
  assert.equal(webBlocked.sufficiencyStatus, 'partially_sufficient');
  assert.ok(webBlocked.sufficiencyReason.includes('mandatory web grounding'));

  // Same 6 unique videos pass as 'sufficient' when requireWebVerification is false
  const webOptional = evaluateResearchSufficiency({
    snapshot: {
      youtubeVideos: sixUniqueYt,
      radarAnalysis: analyzeOpportunityVideos(sixUniqueRad, Date.now(), { query: 'q' }),
      channelAnalyses: [],
      channelErrors: [],
      pythonResponse: null,
      scienceResult: null,
    },
    youtubeStatus: 'ok',
    radarStatus: 'ok',
    pythonStatus: 'skipped',
    channelStatus: 'empty',
    hasParsedSynthesis: true,
    hasYouTubeKey: true,
    isAndroid: false,
    requireWebVerification: false,
    grounded: false,
    groundedSourcesCount: 0,
    partialResult: false,
    stopReason: 'completed',
  });
  assert.equal(webOptional.sufficiencyMet, true);
  assert.equal(webOptional.sufficiencyStatus, 'sufficient');
});

function makeTestChannelOutliers(prefix: string): ChannelAnalysis['candidates'] {
  return Array.from({ length: 32 }, (_, i) => ({
    row: {
      videoId: `${prefix}_${String(i).padStart(2, '0')}x`,
      title: `${prefix} Outlier Video ${i}`,
      publishedAt: '2026-01-10T00:00:00.000Z',
      viewCount: 50000 - i * 1000,
      likeCount: 2500 - i * 20,
      commentCount: 200 - i,
      durationSeconds: 720,
      definition: 'hd',
      caption: true,
      tags: ['jwst', 'exoplanet'],
      categoryId: '28',
      thumbnail: '',
      viewsAvailable: true,
      likesAvailable: true,
      commentsAvailable: true,
      ageDays: 30,
      viewsPerDay: Math.round((50000 - i * 1000) / 30),
      engagementRate: 0.05,
      likeRatio: 0.04,
      outlierScore: Number((4.5 - i * 0.05).toFixed(2)),
      peerOutlierScore: Number((3.8 - i * 0.04).toFixed(2)),
      peerBaselineKind: 'long',
    },
    momentumScore: 95 - i,
    band: i < 5 ? 'fire' : i < 15 ? 'hot' : 'warm',
    contentType: 'long',
    baselineKind: 'long',
    titleFormat: 'statement',
  }));
}

void test('Final Pass 5: Arbitrary 5,000-channel cutoff removed from policy; 30 real Channel Analyzer outlier records survive snapshot, formatter, and final compiled prompt', () => {
  const policy = buildGeminiQualityPolicy();
  assert.equal(/REJECT\s+weak\/off-topic\s+channels/i.test(policy), false);
  assert.ok(policy.includes('NEVER reject a channel solely because it has fewer than 5,000'));

  // Small relevant space-science channel (1,200 subs) with 32 real outlier videos
  const smallRelevantChannel = buildTypedTestChannelAnalysis({
    channelId: 'UCSmallSpace0000000001',
    title: 'Small Space Lab',
    subscriberCount: 1200,
    subscriberCountAvailable: true,
    medianViews: 850,
    uploadsPerMonth: 2,
    winningTitleWords: [{ word: 'europa', count: 6 }],
    candidates: makeTestChannelOutliers('smCh'),
  });

  const snap = buildFourEngineSnapshot({
    youtubeQuery: 'Europa ocean',
    youtubeVideos: [],
    radarQuery: 'Europa ocean',
    radarAnalysis: null,
    pythonTopic: 'Europa ocean',
    pythonResponse: null,
    channelTargets: ['UCSmallSpace0000000001'],
    channelAnalyses: [smallRelevantChannel],
    channelErrors: [],
  });

  assert.equal(snap.channelAnalyzer.channels.length, 1);
  assert.equal(snap.channelAnalyzer.channels[0].subscriberCount, 1200);
  assert.equal(snap.channelAnalyzer.channels[0].topOutliers.length, 30);
  assert.equal(snap.channelAnalyzer.channels[0].topOutliers[29].videoId, 'smCh_29x');

  const geminiText = formatFourEngineSnapshotForGemini(snap);
  assert.ok(geminiText.includes('smCh_00x'));
  assert.ok(geminiText.includes('smCh_29x'));

  const promptText = formatFourEngineSnapshotForPrompt(snap).join('\n');
  assert.ok(promptText.includes('smCh_00x'));
  assert.ok(promptText.includes('smCh_29x'));
  assert.ok(promptText.includes('Small Space Lab'));

  const fakeResult: GeminiResearchResult = {
    topic: 'Europa ocean',
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar: 'worlds_beyond_earth',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['A', 'B'],
    roundsCompleted: 1,
    modelUsed: 'gemini-3.5-flash',
    grounded: false,
    liveResearchStatus: 'ungrounded',
    fallbackHistory: [],
    lastPlan: {
      rationaleFa: 'test',
      youtubeSearch: {
        query: 'Europa ocean',
        order: 'relevance',
        duration: 'long',
        days: 365,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'Europa ocean',
        order: 'viewCount',
        duration: 'long',
        days: 180,
        count: 30,
        language: 'en',
      },
      channelAnalyzerTargets: ['UCSmallSpace0000000001'],
      channelAnalyzerSources: [{ target: 'UCSmallSpace0000000001', executionSource: 'gemini' }],
      pythonScout: {
        enabled: false,
        topic: 'Europa ocean',
        since: 'year',
        length: 'long',
        sort: 'breakout',
        maxResults: 30,
      },
    },
    audit: {
      acceptedVideos: [],
      featuredVideoIds: [],
      acceptedChannels: [],
      acceptedNews: [],
      acceptedYouTubeUpdates: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: true,
      completenessNoteFa: '',
      refinementNeeded: false,
    },
    researchSnapshot: snap,
    groundedSources: [],
    searchQueries: [],
    counts: {
      youtubeRaw: 0,
      youtubeAccepted: 0,
      radarRaw: 0,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 1,
      channelsAccepted: 1,
      spaceNewsRaw: 0,
      spaceNewsAccepted: 0,
      youtubeNewsRaw: 0,
      youtubeNewsAccepted: 0,
      rejectedTotal: 0,
      webFindingsCount: 0,
      groundedSourcesCount: 0,
    },
    warnings: [],
    completedAt: Date.now(),
  };

  const compiled = buildProjectPrompt({
    project: { id: 'p1', name: 'Europa ocean', storyIds: [], videoIds: [], createdAt: 1, updatedAt: 2 },
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    geminiResearch: fakeResult,
    mode: 'long',
    workflow: 'single',
    tone: 'cinematic',
    audienceDepth: 'deep',
    targetLength: '12-15m',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    pillar: 'worlds_beyond_earth',
    narrativeMode: 'investigation',
    productionLevel: 'standard',
  });
  assert.ok(compiled.prompt.includes('smCh_00x'));
  assert.ok(compiled.prompt.includes('smCh_29x'));
});

void test('Final Pass 6: ProjectPromptStudio renders all actual executed filters and execution sources without reconstructed defaults', () => {
  const studioSource = fs.readFileSync(
    path.join(process.cwd(), 'components/scout/ProjectPromptStudio.tsx'),
    'utf8',
  );
  // YouTube Search filters
  assert.ok(studioSource.includes('order=${r.order}, duration=${r.duration}, days=${r.days}, count=${r.count}, lang=${r.language || \'any\'}, region=${r.region || \'global\'}, src=${r.executionSource'));
  // Opportunity Radar filters
  assert.ok(studioSource.includes('order=${r.order}, duration=${r.duration}, days=${r.days}, count=${r.count}, lang=${r.language || \'any\'}, src=${r.executionSource'));
  // Python Scout filters
  assert.ok(studioSource.includes('since=${r.since}, length=${r.length}, sort=${r.sort}, maxResults=${r.maxResults}, src=${r.executionSource'));
  // Channel Analyzer sources
  assert.ok(studioSource.includes('channelAnalyzerSources'));
  // Distinct FC/Billing badges
  assert.ok(studioSource.includes('Function Calling (Model Switched)'));
  assert.ok(studioSource.includes('No FC Model → Fallback'));
  assert.ok(studioSource.includes('Project Billing Blocked'));
  assert.ok(studioSource.includes('Grounding Billing Blocked'));
});

function isTestRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function getTestRecordProp(obj: unknown, key: string): Record<string, unknown> {
  assert.ok(isTestRecord(obj), `Expected object when reading "${key}"`);
  const val = obj[key];
  assert.ok(isTestRecord(val), `Expected "${key}" to be an object`);
  return val;
}

void test('Schema Bug Fix 1: normalizeGeminiSchema strips empty/whitespace/null/undefined/invalid enums without fabricating defaults and preserves valid constraints', () => {
  const rawInput: Record<string, unknown> = {
    type: 'OBJECT',
    required: ['query'],
    properties: {
      query: { type: 'STRING', description: 'Search query' },
      language: { type: 'STRING', enum: ['en', ''], description: 'Language code', default: 'en' },
      region: { type: 'STRING', enum: ['', 'US'], description: 'Region code' },
      whitespaceOnly: { type: 'STRING', enum: ['en', '   ', '\t', '\n', ' en '] },
      nullAndInvalid: {
        type: 'STRING',
        enum: [null, undefined, 'US', Number.NaN, Number.POSITIVE_INFINITY, { bad: true }, 'GB'],
      },
      becomesEmpty: { type: 'STRING', enum: ['', '   ', null, undefined], description: 'Optional filter' },
      nested: {
        type: 'ARRAY',
        items: { type: 'STRING', enum: ['', 'valid', '   '] },
      },
    },
  };
  const snapshotBefore = JSON.stringify(rawInput);
  const normalized = normalizeGeminiSchema(rawInput);
  // Input must not be mutated
  assert.equal(JSON.stringify(rawInput), snapshotBefore);

  assert.equal(normalized.type, 'OBJECT');
  assert.deepEqual(normalized.required, ['query']);

  const props = getTestRecordProp(normalized, 'properties');
  assert.deepEqual(props.query, { type: 'STRING', description: 'Search query' });
  assert.deepEqual(props.language, {
    type: 'STRING',
    enum: ['en'],
    description: 'Language code',
    default: 'en',
  });
  assert.deepEqual(props.region, {
    type: 'STRING',
    enum: ['US'],
    description: 'Region code',
  });
  assert.deepEqual(getTestRecordProp(props, 'whitespaceOnly').enum, ['en']);
  assert.deepEqual(getTestRecordProp(props, 'nullAndInvalid').enum, ['US', 'GB']);
  // Empty enum after normalization must be omitted entirely (never enum: [], no fake default)
  const becomesEmpty = getTestRecordProp(props, 'becomesEmpty');
  assert.equal('enum' in becomesEmpty, false);
  assert.equal('default' in becomesEmpty, false);
  assert.equal(becomesEmpty.type, 'STRING');
  assert.equal(becomesEmpty.description, 'Optional filter');
  const nestedItems = getTestRecordProp(getTestRecordProp(props, 'nested'), 'items');
  assert.deepEqual(nestedItems.enum, ['valid']);

  // Multiple declarations with the same invalid values are all normalized
  const rawDeclarations = [
    {
      name: 'tool_a',
      description: 'First tool',
      parameters: {
        type: 'OBJECT',
        required: ['query'],
        properties: {
          query: { type: 'STRING' },
          language: { type: 'STRING', enum: ['en', ''] },
          region: { type: 'STRING', enum: ['', 'US'] },
        },
      },
    },
    {
      name: 'tool_b',
      description: 'Second tool',
      parameters: {
        type: 'OBJECT',
        properties: {
          language: { type: 'STRING', enum: ['en', '   ', null] },
          region: { type: 'STRING', enum: ['', '  '] },
        },
      },
    },
  ];
  assert.ok(findInvalidGeminiSchemaEnums(rawDeclarations).length >= 4);
  const normalizedDecls = normalizeGeminiFunctionDeclarations(rawDeclarations);
  assert.deepEqual(findInvalidGeminiSchemaEnums(normalizedDecls), []);
  const declAProps = getTestRecordProp(normalizedDecls[0].parameters, 'properties');
  const declBProps = getTestRecordProp(normalizedDecls[1].parameters, 'properties');
  assert.deepEqual(getTestRecordProp(declAProps, 'language').enum, ['en']);
  assert.deepEqual(getTestRecordProp(declAProps, 'region').enum, ['US']);
  assert.deepEqual(getTestRecordProp(declBProps, 'language').enum, ['en']);
  assert.equal('enum' in getTestRecordProp(declBProps, 'region'), false);
});

void test('Schema Bug Fix 2: exported GEMINI_TOOL_DECLARATIONS contain zero empty/invalid enums and preserve legitimate options', () => {
  assert.deepEqual(findInvalidGeminiSchemaEnums(GEMINI_TOOL_DECLARATIONS), []);

  const byName = new Map(GEMINI_TOOL_DECLARATIONS.map((d) => [d.name, d]));
  const ytDecl = byName.get('search_youtube_videos');
  assert.ok(ytDecl?.parameters);
  const ytProps = getTestRecordProp(ytDecl.parameters, 'properties');
  assert.deepEqual(getTestRecordProp(ytProps, 'language').enum, ['en', 'fa']);
  assert.deepEqual(getTestRecordProp(ytProps, 'region').enum, ['US', 'GB', 'DE', 'JP', 'IR']);
  assert.deepEqual(getTestRecordProp(ytProps, 'order').enum, ['relevance', 'date', 'viewCount', 'rating']);
  assert.deepEqual(getTestRecordProp(ytProps, 'duration').enum, ['any', 'short', 'medium', 'long']);
  assert.deepEqual(ytDecl.parameters.required, ['query']);

  const radarDecl = byName.get('run_opportunity_radar');
  assert.ok(radarDecl?.parameters);
  const radarProps = getTestRecordProp(radarDecl.parameters, 'properties');
  assert.deepEqual(getTestRecordProp(radarProps, 'language').enum, ['en', 'fa']);
  assert.deepEqual(getTestRecordProp(radarProps, 'region').enum, ['US', 'GB', 'DE', 'JP', 'IR']);
  assert.deepEqual(getTestRecordProp(radarProps, 'order').enum, ['relevance', 'date', 'viewCount']);
  assert.deepEqual(getTestRecordProp(radarProps, 'duration').enum, ['any', 'short', 'medium', 'long']);
  assert.deepEqual(radarDecl.parameters.required, ['query']);

  const pyDecl = byName.get('run_python_scout');
  assert.ok(pyDecl?.parameters);
  const pyProps = getTestRecordProp(pyDecl.parameters, 'properties');
  assert.deepEqual(getTestRecordProp(pyProps, 'since').enum, ['any', 'hour', 'today', 'week', 'month', 'year']);
  assert.deepEqual(getTestRecordProp(pyProps, 'length').enum, ['any', 'short', 'medium', 'long']);
  assert.deepEqual(getTestRecordProp(pyProps, 'sort').enum, ['breakout', 'momentum', 'views', 'engagement', 'likes', 'recent']);
});

void test('Schema Bug Fix 3: final serialized HTTP request body sent by generateWithGemini contains zero invalid enums even for malformed raw declarations', async () => {
  let capturedBody: Record<string, unknown> | undefined;
  const malformedDeclarations = [
    {
      name: 'search_youtube_videos',
      description: 'Search videos',
      parameters: {
        type: 'OBJECT',
        required: ['query'],
        properties: {
          query: { type: 'STRING', description: 'Query text' },
          language: { type: 'STRING', enum: ['en', ''], description: 'Optional lang' },
          region: { type: 'STRING', enum: ['', 'US', '   '], description: 'Optional region' },
          emptyOpt: { type: 'STRING', enum: ['', '  ', null], description: 'Empty optional enum' },
        },
      },
    },
    {
      name: 'run_opportunity_radar',
      description: 'Run radar',
      parameters: {
        type: 'OBJECT',
        required: ['query'],
        properties: {
          query: { type: 'STRING' },
          language: { type: 'STRING', enum: ['en', ''] },
        },
      },
    },
  ];

  await generateWithGemini({
    apiKey: 'TEST_KEY',
    prompt: 'Analyze Europa ocean',
    selectedModel: 'auto',
    discoveredModels: ['gemini-3.5-flash'],
    functionDeclarations: malformedDeclarations,
    enableGoogleSearch: true,
    pacingMs: 0,
    useGlobalQuotaLedger: false,
    fetchImpl: async (_input, init) => {
      const parsed: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
      assert.ok(isTestRecord(parsed));
      capturedBody = parsed;
      return makeJsonResponse(200, {
        candidates: [
          {
            content: {
              role: 'model',
              parts: [{ text: '{"ok":true}' }],
            },
          },
        ],
      });
    },
  });

  assert.ok(capturedBody);
  const rawTools = capturedBody.tools;
  assert.ok(Array.isArray(rawTools) && rawTools.length >= 1);
  const fnTool = rawTools.find(
    (t): t is Record<string, unknown> => isTestRecord(t) && Array.isArray(t.functionDeclarations),
  );
  assert.ok(fnTool);
  const serializedDecls = fnTool.functionDeclarations;
  assert.ok(Array.isArray(serializedDecls));
  assert.equal(serializedDecls.length, 2);

  // Recursively confirm no enum anywhere in the outgoing payload is empty or contains blank/null/undefined values
  const foundEnums: unknown[][] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    if (!isTestRecord(node)) return;
    if ('enum' in node) {
      assert.ok(Array.isArray(node.enum), 'enum must be an array when present');
      assert.ok(node.enum.length > 0, 'enum array must never be empty');
      for (const v of node.enum) {
        assert.notEqual(v, null);
        assert.notEqual(v, undefined);
        if (typeof v === 'string') {
          assert.ok(v.trim().length > 0, 'enum string must not be empty or whitespace-only');
        }
      }
      foundEnums.push(node.enum);
    }
    for (const val of Object.values(node)) walk(val);
  };
  walk(capturedBody);
  assert.equal(foundEnums.length, 3);

  const ytSerializedProps = getTestRecordProp(getTestRecordProp(serializedDecls[0], 'parameters'), 'properties');
  assert.deepEqual(getTestRecordProp(ytSerializedProps, 'language').enum, ['en']);
  assert.deepEqual(getTestRecordProp(ytSerializedProps, 'region').enum, ['US']);
  const emptyOpt = getTestRecordProp(ytSerializedProps, 'emptyOpt');
  assert.equal('enum' in emptyOpt, false);
  assert.equal(emptyOpt.description, 'Empty optional enum');

  const radarSerializedProps = getTestRecordProp(getTestRecordProp(serializedDecls[1], 'parameters'), 'properties');
  assert.deepEqual(getTestRecordProp(radarSerializedProps, 'language').enum, ['en']);
});

void test('Schema Bug Fix 4: exact reported enum error classifies as function_calling_schema_error, names tool/param, never blames Billing, and does not drop google_search or switch models', async () => {
  const exactLanguageMsg =
    'GenerateContentRequest.tools[0].function_declarations[0].parameters.properties[language].enum[1]: cannot be empty';
  const exactRegionMsg =
    'GenerateContentRequest.tools[0].function_declarations[0].parameters.properties[region].enum[0]: cannot be empty';

  const langClassified = classifyHttpError(
    400,
    { message: exactLanguageMsg, status: 'INVALID_ARGUMENT', reasons: '', quotaInfo: '' },
    'gemini-3.5-flash',
    'KEY',
    true,
    true,
    GEMINI_TOOL_DECLARATIONS,
  );
  assert.equal(langClassified.kind, 'function_calling_schema_error');
  assert.ok(langClassified.message.includes('search_youtube_videos.language'));
  assert.ok(!/billing/i.test(langClassified.message));

  const regionClassified = classifyHttpError(
    400,
    { message: exactRegionMsg, status: 'INVALID_ARGUMENT', reasons: '', quotaInfo: '' },
    'gemini-3.5-flash',
    'KEY',
    true,
    true,
    GEMINI_TOOL_DECLARATIONS,
  );
  assert.equal(regionClassified.kind, 'function_calling_schema_error');
  assert.ok(regionClassified.message.includes('search_youtube_videos.region'));

  const session = createGeminiSession({ maxHttpAttempts: 6 });
  const calls: Array<{ model: string; hasSearch: boolean }> = [];
  await assert.rejects(
    generateWithGemini({
      apiKey: 'TEST_KEY',
      prompt: 'Analyze Europa ocean',
      selectedModel: 'auto',
      discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash'],
      functionDeclarations: GEMINI_TOOL_DECLARATIONS,
      enableGoogleSearch: true,
      session,
      pacingMs: 0,
      useGlobalQuotaLedger: false,
      fetchImpl: async (input, init) => {
        const parsed: unknown = JSON.parse(typeof init?.body === 'string' ? init.body : '{}');
        const rawTools = isTestRecord(parsed) && Array.isArray(parsed.tools) ? parsed.tools : [];
        calls.push({
          model: getModelFromUrl(getRequestUrl(input)),
          hasSearch: rawTools.some((t) => isTestRecord(t) && 'google_search' in t),
        });
        return makeJsonResponse(400, {
          error: {
            code: 400,
            status: 'INVALID_ARGUMENT',
            message: exactLanguageMsg,
          },
        });
      },
    }),
    (err: unknown) =>
      err instanceof GeminiApiError &&
      err.kind === 'function_calling_schema_error' &&
      err.message.includes('search_youtube_videos.language'),
  );
  // Single HTTP attempt only: must NOT drop google_search and retry, and must NOT switch models
  assert.equal(calls.length, 1);
  assert.equal(calls[0].model, 'gemini-4-helium');
  assert.equal(calls[0].hasSearch, true);
  assert.equal(session.combinedToolsUnsupported, false);
  assert.equal(session.functionCallingUnsupportedModels.size, 0);
  assert.equal(session.groundingBlocked, false);
  assert.equal(session.groundingBillingBlocked, false);

  // Orchestrator surfaces function_calling_schema_error honestly (never Billing or no_fc_model)
  const orchRes = await runGeminiOrchestratedResearch(
    {
      topic: 'Europa ocean plumes',
      geminiApiKey: 'TEST_KEY',
      youtubeApiKey: 'TEST_YT',
      discoveredModels: ['gemini-4-helium', 'gemini-3.5-flash'],
      mode: 'long',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'deep',
      pillar: 'worlds_beyond_earth',
      narrativeMode: 'investigation',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: true,
      requireWebVerification: true,
      isAndroid: false,
    },
    {
      deps: {
        callGemini: async () => {
          throw new GeminiApiError(
            `خطای اسکیما در تعریف ابزار Function Calling (search_youtube_videos.language): ${exactLanguageMsg}`,
            'function_calling_schema_error',
            { status: 400, model: 'gemini-4-helium' },
          );
        },
        runYouTubeSearch: async () => {
          throw new Error('Must not run fallback search on schema bug');
        },
        runRadarSearch: async () => {
          throw new Error('Must not run fallback radar on schema bug');
        },
        runPythonScout: async () => {
          throw new Error('Must not run fallback python scout on schema bug');
        },
      },
    },
  );
  assert.equal(orchRes.partialResult, true);
  assert.equal(orchRes.liveResearchStatus, 'failed');
  assert.equal(orchRes.functionCallingOutcome, 'gemini_failed');
  assert.equal(orchRes.errorKind, 'function_calling_schema_error');
  assert.ok(orchRes.errorMessage?.includes('search_youtube_videos.language'));
  assert.ok(orchRes.warnings.some((w) => w.includes('اسکیما') && !w.includes('no_fc_model')));
  assert.notEqual(orchRes.stopReason, 'billing_restricted');
});

