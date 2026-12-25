import assert from 'node:assert/strict';
import test from 'node:test';

import {
  createAiRequestScheduler,
  parseDurationHeaderToMs,
} from '../lib/scout/ai-request-scheduler';
import {
  discoverTopChannelsFromSnapshot,
  runGeminiOrchestratedResearch,
} from '../lib/scout/gemini-orchestrator';
import type { GeminiResearchResult } from '../lib/scout/gemini-types';
import {
  GroqApiError,
  generateWithGroqStructured,
  isStrictJsonSchemaCompatible,
  runGroqBrowserSearch,
  validateGroqPreflightBudget,
} from '../lib/scout/groq-client';
import {
  buildRecoveryQueryVariants,
  extractChannelTargetFromPythonRow,
  extractVideoIdFromPythonRow,
  mergeProjectResearchResults,
  resolveTwoTrackYouTubeFilters,
  validateAndDisambiguateQuery,
} from '../lib/scout/research-quality-helpers';

void test('parseDurationHeaderToMs parses Groq compound durations and Retry-After seconds', () => {
  assert.equal(parseDurationHeaderToMs('12'), 12_000);
  assert.equal(parseDurationHeaderToMs('7.5s'), 7_500);
  assert.equal(parseDurationHeaderToMs('500ms'), 500);
  assert.equal(parseDurationHeaderToMs('1m2.5s'), 62_500);
  assert.equal(parseDurationHeaderToMs(''), undefined);
});

void test('provider-aware scheduler imposes NO universal 60s wait on Gemini and isolates providers', async () => {
  let fakeNow = 1000;
  const sleeps: number[] = [];
  const scheduler = createAiRequestScheduler({
    now: () => fakeNow,
    sleep: async (ms) => {
      sleeps.push(ms);
      fakeNow += ms;
    },
  });

  await scheduler.schedule({ provider: 'gemini', stage: 'planning_request' }, async () => 'p1');
  await scheduler.schedule({ provider: 'gemini', stage: 'web_research' }, async () => 'w1');
  await scheduler.schedule({ provider: 'gemini', stage: 'curation_synthesis' }, async () => 's1');
  assert.deepEqual(sleeps, [], 'Gemini must NOT wait 60s between normal sequential calls');

  // Record a real 429 cooldown for Groq only — Gemini must remain completely unblocked
  scheduler.recordRateLimit('groq', {
    limitTokens: 8000,
    remainingTokens: 200,
    resetTokens: '12s',
    retryAfterMs: 12_000,
    errorKind: 'tpm_exceeded',
  });
  assert.equal(scheduler.getRemainingWaitMs('gemini'), 0);
  assert.ok(scheduler.getRemainingWaitMs('groq') >= 11_000);

  // Back-to-back Gemini call executes with zero wait even while Groq is cooling down
  await scheduler.schedule({ provider: 'gemini', stage: 'sufficiency_gate' }, async () => 'g-ok');
  assert.equal(scheduler.getStats().waitMsByProvider?.gemini ?? 0, 0);

  // Groq waits for its real reset window
  await scheduler.schedule(
    { provider: 'groq', stage: 'planning_request', estimatedInputTokens: 2000, completionBudgetTokens: 800 },
    async () => 'q-ok',
  );
  assert.ok((scheduler.getStats().waitMsByProvider?.groq ?? 0) >= 11_000);
});

void test('provider-aware scheduler supports AbortSignal during Groq wait', async () => {
  const controller = new AbortController();
  const scheduler = createAiRequestScheduler({
    sleep: async (_ms, signal) => {
      controller.abort();
      if (signal?.aborted) {
        const err = new Error('aborted');
        err.name = 'AbortError';
        throw err;
      }
    },
  });
  scheduler.recordRateLimit('groq', { retryAfterMs: 10_000, errorKind: 'rate_limit' });
  await assert.rejects(
    () => scheduler.schedule({ provider: 'groq', stage: 'planning_request' }, async () => 'x', controller.signal),
    (err: unknown) => err instanceof Error && err.name === 'AbortError',
  );
});

void test('Groq preflight token budget guard rejects oversized requests for 8K TPM accounts', () => {
  const okRes = validateGroqPreflightBudget({
    estimatedInputTokens: 4500,
    requestedCompletionTokens: 1500,
    limitTokens: 8000,
  });
  assert.equal(okRes.ok, true);

  const oversized = validateGroqPreflightBudget({
    estimatedInputTokens: 2500,
    requestedCompletionTokens: 8192,
    limitTokens: 8000,
  });
  assert.equal(oversized.ok, false);
  assert.match(oversized.reason ?? '', /exceeds Groq TPM limit/);
});

void test('isStrictJsonSchemaCompatible verifies additionalProperties false and all properties required', () => {
  assert.equal(
    isStrictJsonSchemaCompatible({
      type: 'object',
      additionalProperties: false,
      properties: { a: { type: 'string' }, b: { type: 'integer' } },
      required: ['a', 'b'],
    }),
    true,
  );
  assert.equal(
    isStrictJsonSchemaCompatible({
      type: 'object',
      properties: { a: { type: 'string' } },
      required: ['a'],
    }),
    false,
  );
});

void test('runGroqBrowserSearch requires search tool, omits response_format, and NEVER trusts prose URLs', async () => {
  const captured: { body: Record<string, unknown> | null } = {
    body: null,
  };
  const fakeFetch: typeof fetch = async (_url, init) => {
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    const parsed: unknown = JSON.parse(rawBody);
    captured.body =
      parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? Object.fromEntries(Object.entries(parsed))
        : null;
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-120b',
        choices: [
          {
            message: {
              content:
                'Here is a prose link that must NOT be grounded: https://hallucinated.example/fake-paper',
              executed_tools: [
                {
                  arguments: JSON.stringify({ query: 'JWST TRAPPIST-1 spectrum NASA' }),
                  search_results: {
                    results: [
                      {
                        url: 'https://science.nasa.gov/mission/webb/trappist-1',
                        title: 'NASA Webb TRAPPIST-1',
                        content: 'Observed transmission spectrum constraints.',
                      },
                    ],
                  },
                },
              ],
            },
          },
        ],
        usage: { prompt_tokens: 180, completion_tokens: 90, total_tokens: 270 },
      }),
      {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-limit-tokens': '8000',
          'x-ratelimit-remaining-tokens': '7730',
        },
      },
    );
  };

  const res = await runGroqBrowserSearch({
    apiKey: 'gsk_test_key',
    prompt: 'Verify TRAPPIST-1 atmosphere results from JWST.',
    requireSearchTool: true,
    fetchImpl: fakeFetch,
  });

  assert.equal(captured.body?.tool_choice, 'required');
  assert.equal(captured.body?.response_format, undefined);
  assert.equal(res.hasRetrievalMetadata, true);
  assert.equal(res.verificationMetadataStatus, 'verified_retrieval_metadata');
  assert.deepEqual(
    res.groundedSources.map((s) => s.url),
    ['https://science.nasa.gov/mission/webb/trappist-1'],
    'Prose URLs from message.content must NEVER be treated as verified grounded sources',
  );
  assert.equal(res.groundedSources[0]?.domain, 'science.nasa.gov');
  assert.equal(res.groundedSources[0]?.sourceType, 'institutional');
});

void test('generateWithGroqStructured does NOT blindly re-send full prompt on invalid JSON text', async () => {
  let calls = 0;
  const fakeFetch: typeof fetch = async () => {
    calls += 1;
    return new Response(
      JSON.stringify({
        model: 'openai/gpt-oss-120b',
        choices: [{ message: { content: 'not valid json at all' } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
  };

  await assert.rejects(
    () =>
      generateWithGroqStructured({
        apiKey: 'gsk_test_key',
        prompt: 'Return JSON.',
        schemaName: 'test_schema',
        jsonSchema: {
          type: 'object',
          additionalProperties: false,
          properties: { ok: { type: 'boolean' } },
          required: ['ok'],
        },
        fetchImpl: fakeFetch,
      }),
    (err: unknown) => err instanceof GroqApiError && err.kind === 'schema_error',
  );
  assert.equal(calls, 1, 'Must NOT silently double-send full prompt after unparseable JSON');
});

void test('two-track duration and date filters map 12-15m to medium and 18-25m to any', () => {
  const m12 = resolveTwoTrackYouTubeFilters({
    mode: 'long',
    longLength: '12-15m',
    topic: 'Neutron star glitches explained',
  });
  assert.equal(m12.duration, 'medium');
  assert.equal(m12.ytDays, 0, 'Evergreen YouTube benchmark default must allow all-time videos');
  assert.equal(m12.radarDays, 365);

  const m20 = resolveTwoTrackYouTubeFilters({
    mode: 'long',
    longLength: '18-25m',
    topic: 'Complete history of Voyager',
  });
  assert.equal(m20.duration, 'any', '18-25m spans YouTube medium and long buckets');

  const sh = resolveTwoTrackYouTubeFilters({
    mode: 'short',
    topic: 'Solar flare speed',
  });
  assert.equal(sh.duration, 'short');
});

void test('query validation anchors generic single words and resolves year-vs-days contradictions', () => {
  const sun = validateAndDisambiguateQuery({ query: 'Sun', topic: 'Sun' });
  assert.equal(sun.adjusted, true);
  assert.match(sun.query, /astronomy|astrophysics|NASA/i);

  const yr = validateAndDisambiguateQuery({
    query: 'JWST first image 2022',
    topic: 'JWST first image 2022',
    days: 180,
    currentYear: 2026,
  });
  assert.equal(yr.yearContradictionFixed, true);
  assert.equal(yr.suggestedDays, 0);

  const variants = buildRecoveryQueryVariants('Dark matter halos', [
    'Dark matter halos documentary explained',
  ]);
  assert.ok(variants.length >= 2);
  assert.ok(!variants.some((v) => v.toLowerCase() === 'dark matter halos documentary explained'));
});

void test('Python Scout channel extraction parses Channel URL and Handle without using display names', () => {
  const byUrl = extractChannelTargetFromPythonRow({
    Creator: 'Cool Space Channel',
    'Channel URL': 'https://www.youtube.com/channel/UC1234567890123456789012',
  });
  assert.deepEqual(byUrl, {
    target: 'UC1234567890123456789012',
    kind: 'channel_id',
    sourceField: 'Channel URL',
  });

  const byHandle = extractChannelTargetFromPythonRow({
    Creator: 'Cool Space Channel',
    Handle: '@CoolSpaceSci',
    'Channel URL': 'https://www.youtube.com/@CoolSpaceSci',
  });
  assert.deepEqual(byHandle, {
    target: '@CoolSpaceSci',
    kind: 'handle',
    sourceField: 'Channel URL',
  });

  const nameOnly = extractChannelTargetFromPythonRow({
    Creator: 'Display Name Only',
  });
  assert.equal(nameOnly, null, 'Display name must NEVER be confused with a channel ID');

  assert.equal(extractVideoIdFromPythonRow({ 'Video ID': 'abc123DEF45' }), 'abc123DEF45');
  assert.equal(extractVideoIdFromPythonRow({ 'Video ID': 'short' }), null);

  const discovered = discoverTopChannelsFromSnapshot(
    {
      youtubeVideos: [],
      radarAnalysis: null,
      channelAnalyses: [],
      channelErrors: [],
      pythonResponse: {
        ok: true,
        topic: 'magnetar',
        workbookFileName: null,
        quota: { searchCalls: 1, generalUnits: 2 },
        warnings: [],
        error: null,
        rows: [
          {
            'Video ID': 'abc123DEF45',
            Title: 'Magnetar Starquakes Explained',
            Creator: 'Astro Deep Dive',
            Handle: '@AstroDeepDive',
            'Channel URL': 'https://www.youtube.com/@AstroDeepDive',
            Views: '250000',
            Subscribers: '40000',
            'Views/Sub': '6.25',
          },
        ],
      },
      scienceResult: null,
    },
    3,
    { allowSmallChannels: true },
  );
  assert.equal(discovered.length, 1);
  assert.equal(discovered[0]?.channelId, '@AstroDeepDive');
  assert.deepEqual(discovered[0]?.sources, ['Python']);
});

function makeBaseResult(overrides: Partial<GeminiResearchResult>): GeminiResearchResult {
  return {
    topic: 'Magnetars',
    englishPrompt: '',
    persianAuditPrompt: '',
    resolvedPillar: 'cosmic_mysteries',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: [],
    roundsCompleted: 1,
    providerUsed: 'gemini',
    modelUsed: 'gemini-2.5-flash',
    grounded: true,
    fallbackHistory: [],
    lastPlan: {
      rationaleFa: 'plan',
      youtubeSearch: { query: 'magnetar', order: 'relevance', duration: 'medium', days: 0, count: 30, language: 'en', region: '' },
      opportunityRadar: { query: 'magnetar', order: 'viewCount', duration: 'medium', days: 365, count: 30, language: 'en', region: '' },
      channelAnalyzerTargets: [],
      pythonScout: { enabled: false, topic: 'magnetar', since: 'year', length: 'medium', sort: 'breakout', maxResults: 30 },
    },
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      acceptedNews: [],
      acceptedYouTubeUpdates: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: true,
      completenessNoteFa: 'ok',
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
    completedAt: 1000,
    ...overrides,
  };
}

void test('mergeProjectResearchResults accumulates Gemini + Groq runs and never wipes prior data on empty/failed run', () => {
  const run1 = makeBaseResult({
    providerUsed: 'gemini',
    modelUsed: 'gemini-2.5-flash',
    completedAt: 1000,
    groundedSources: [{ title: 'NASA', url: 'https://science.nasa.gov/magnetar?utm_source=x' }],
    researchSnapshot: {
      collectedAt: '2026-01-01T00:00:00.000Z',
      freshness: 'live',
      youtubeSearch: {
        status: 'ok',
        query: 'magnetar',
        retrievedAt: '2026-01-01T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 1,
        includedCount: 1,
        omittedCount: 0,
        records: [
          {
            videoId: 'vidAAAAAAAA',
            title: 'Magnetar Explained',
            url: 'https://www.youtube.com/watch?v=vidAAAAAAAA',
            channel: 'Space Lab',
            channelId: 'UC1111111111111111111111',
            views: 100_000,
            subscribers: 25_000,
            viewsPerDay: 500,
            publishedAt: '2025-05-01',
            duration: 'PT12M30S',
            relevanceRank: 1,
            query: 'magnetar',
            retrievedAt: '2026-01-01T00:00:00.000Z',
          },
        ],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'magnetar breakout',
        methodology: 'm1',
        medianViews: 50_000,
        medianViewsPerDay: 200,
        retrievedAt: '2026-01-01T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
        runs: [
          {
            runIndex: 1,
            status: 'ok',
            query: 'magnetar breakout',
            methodology: 'm1',
            medianViews: 50_000,
            medianViewsPerDay: 200,
            retrievedAt: '2026-01-01T00:00:00.000Z',
            fromCache: false,
            totalAvailable: 0,
            includedCount: 0,
            omittedCount: 0,
            records: [],
          },
        ],
      },
      pythonScout: {
        status: 'skipped',
        topic: 'magnetar',
        ok: false,
        retrievedAt: '2026-01-01T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        warnings: [],
        records: [],
      },
      channelAnalyzer: {
        status: 'empty',
        targetIds: [],
        retrievedAt: '2026-01-01T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        errors: [],
        channels: [],
      },
    },
  });

  const run2 = makeBaseResult({
    providerUsed: 'groq',
    modelUsed: 'openai/gpt-oss-120b',
    completedAt: 2000,
    partialResult: true,
    groundedSources: [
      { title: 'NASA Canonical', url: 'https://science.nasa.gov/magnetar', verificationStatus: 'verified_retrieval_metadata' },
      { title: 'ESA', url: 'https://www.esa.int/Science_Exploration/magnetar' },
    ],
    researchSnapshot: {
      collectedAt: '2026-01-02T00:00:00.000Z',
      freshness: 'live',
      youtubeSearch: {
        status: 'empty',
        query: 'magnetar 2',
        retrievedAt: '2026-01-02T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
      },
      opportunityRadar: {
        status: 'ok',
        query: 'magnetar flare',
        methodology: 'm1',
        medianViews: 80_000,
        medianViewsPerDay: 350,
        retrievedAt: '2026-01-02T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        records: [],
        runs: [
          {
            runIndex: 1,
            status: 'ok',
            query: 'magnetar flare',
            methodology: 'm1',
            medianViews: 80_000,
            medianViewsPerDay: 350,
            retrievedAt: '2026-01-02T00:00:00.000Z',
            fromCache: false,
            totalAvailable: 0,
            includedCount: 0,
            omittedCount: 0,
            records: [],
          },
        ],
      },
      pythonScout: {
        status: 'skipped',
        topic: 'magnetar',
        ok: false,
        retrievedAt: '2026-01-02T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        warnings: [],
        records: [],
      },
      channelAnalyzer: {
        status: 'empty',
        targetIds: [],
        retrievedAt: '2026-01-02T00:00:00.000Z',
        fromCache: false,
        totalAvailable: 0,
        includedCount: 0,
        omittedCount: 0,
        errors: [],
        channels: [],
      },
    },
  });

  const merged = mergeProjectResearchResults(run1, run2);
  assert.equal(merged.providerUsed, 'mixed');
  assert.equal(merged.researchSnapshot?.youtubeSearch.includedCount, 1, 'Empty run must NOT wipe prior YT videos');
  assert.equal(merged.researchSnapshot?.opportunityRadar.runs?.length, 2, 'Separate Radar baselines must be preserved');
  assert.equal(merged.groundedSources.length, 2, 'Canonical URL dedupe should merge utm_source duplicate');
  assert.equal(merged.accumulationMeta?.accumulatedRunsCount, 2);
  assert.equal(merged.accumulationMeta?.preservedPriorDataOnLatestRun, true);
  assert.deepEqual(merged.accumulationMeta?.providersContributed, ['gemini', 'groq']);
});

void test('orchestrator decouples recoverable planning failure so engines, web search, and synthesis still run', async () => {
  let ytCalled = false;
  let webCalled = false;
  let synthCalled = false;
  let fakeNow = Date.now();
  const result = await runGeminiOrchestratedResearch(
    {
      topic: 'Rogue planets',
      geminiApiKey: '',
      groqApiKey: 'gsk_test_key',
      aiProviderMode: 'groq',
      youtubeApiKey: 'yt_test_key',
      mode: 'long',
      targetLength: '12-15m',
      workflow: 'single',
      tone: 'cinematic',
      lengthLabel: '12-15m',
      audienceDepth: 'broad',
      pillar: 'auto',
      narrativeMode: 'auto',
      productionLevel: 'standard',
      includeChannelIdentity: true,
      includeCosyVoicePlan: false,
      requireWebVerification: true,
      maxFollowUpCycles: 0,
    },
    {
      scheduler: {
        now: () => fakeNow,
        sleep: async (ms) => {
          fakeNow += ms;
        },
      },
      deps: {
        runGroqStructured: async (opts) => {
          if (opts.schemaName === 'stage2_research_plan') {
            throw new GroqApiError('bad json', 'schema_error', { model: 'openai/gpt-oss-120b' });
          }
          synthCalled = true;
          return {
            text: '{}',
            parsedJson: {
              acceptedVideos: [],
              acceptedChannels: [],
              rejectedItems: [],
              webFindings: [],
              episodeBrief: { unfairAdvantageAngle: 'Rogue planets ejections' },
              qualityPassed: true,
              completenessNoteFa: 'done',
            },
            model: 'openai/gpt-oss-120b',
            usedJsonSchemaMode: true,
            strictSchemaUsed: false,
            httpAttempts: 1,
            estimatedPromptTokens: 200,
          };
        },
        runGroqBrowserSearch: async () => {
          webCalled = true;
          return {
            text: 'Verified NASA release on free-floating planets.',
            model: 'openai/gpt-oss-120b',
            groundedSources: [
              {
                title: 'NASA Exoplanets',
                url: 'https://science.nasa.gov/exoplanets/rogue',
                domain: 'science.nasa.gov',
                verificationStatus: 'verified_retrieval_metadata',
                provider: 'groq',
              },
            ],
            searchQueries: ['rogue planets NASA Roman'],
            hasRetrievalMetadata: true,
            verificationMetadataStatus: 'verified_retrieval_metadata',
            httpAttempts: 1,
            estimatedPromptTokens: 200,
          };
        },
        runYouTubeSearch: async (_q, opts) => {
          ytCalled = true;
          assert.equal(opts.duration, 'medium', '12-15m long mode must query YouTube medium bucket');
          return [];
        },
        runRadarSearch: async () => ({
          candidates: [],
          medianViews: 0,
          medianViewsPerDay: 0,
          avgEngagementPct: 0,
          titleFormats: {
            'number-led': 0,
            question: 0,
            'how-to': 0,
            'personal-story': 0,
            statement: 0,
          },
          bandCounts: { fire: 0, hot: 0, warm: 0, unscored: 0 },
          lengthSplit: { shortCount: 0, longCount: 0, shortMedianViews: null, longMedianViews: null },
          topPatterns: [],
          topPhrases: [],
          topChannels: [],
          similarPairs: [],
          analyzedVideos: 0,
          scoredVideos: 0,
          sampleConfidence: 'low',
          sampleNote: 'empty',
          marketSignal: { kind: 'early', label: 'Low', rationale: 'test' },
          subscribersLoaded: false,
          shortDurationIsEstimate: true,
        }),
      },
    },
  );

  assert.equal(ytCalled, true);
  assert.equal(webCalled, true);
  assert.equal(synthCalled, true);
  assert.ok(result.failureDomains?.includes('planning'));
  assert.equal(result.grounded, true);
  assert.equal(result.verifiedWebDomainsCount, 1);
});
