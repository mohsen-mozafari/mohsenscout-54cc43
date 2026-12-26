import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
} from '../lib/scout/external-research-package';
import { buildProjectPrompt, LARGE_PROMPT_CHAR_LIMIT } from '../lib/scout/project-prompt';
import type {
  ExternalResearchSession,
  FourEngineResearchSnapshot,
} from '../lib/scout/research-types';
import type { ResearchProject } from '../lib/scout/research-utils';

const NOW_ISO = '2026-12-26T10:00:00.000Z';
const NOW_MS = Date.parse(NOW_ISO);
const PERSIAN_RE = /[\u0600-\u06FF\uFB50-\uFDFF\uFE70-\uFEFF]/;

const BROAD_SEED_PROJECT: ResearchProject = {
  id: 'p-broad-black-holes',
  name: 'Black Holes',
  description: 'Broad seed topic — AI must pick the strongest viral sub-topic itself.',
  storyIds: [],
  videoIds: [],
  createdAt: NOW_MS,
  updatedAt: NOW_MS,
};

function makeEmptySnapshot(): FourEngineResearchSnapshot {
  return {
    collectedAt: NOW_ISO,
    freshness: 'live',
    youtubeSearch: {
      status: 'ok',
      query: 'black holes',
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    opportunityRadar: {
      status: 'ok',
      query: 'black hole anomaly',
      methodology: 'viewsPerSub/median',
      medianViews: null,
      medianViewsPerDay: null,
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      records: [],
    },
    pythonScout: {
      status: 'ok',
      topic: 'black holes',
      ok: true,
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      warnings: [],
      records: [],
    },
    channelAnalyzer: {
      status: 'ok',
      targetIds: [],
      retrievedAt: NOW_ISO,
      fromCache: false,
      totalAvailable: 0,
      includedCount: 0,
      omittedCount: 0,
      errors: [],
      channels: [],
    },
  };
}

function makeSession(snap: FourEngineResearchSnapshot): ExternalResearchSession {
  return {
    topic: BROAD_SEED_PROJECT.name,
    workflowState: 'curation_response_validated',
    resolvedPillar: 'defies_expectations',
    resolvedNarrativeMode: 'investigation',
    selectedCosyCodes: ['B', 'E', 'F', 'P'],
    roundsCompleted: 1,
    sufficiencyMet: false,
    sufficiencyStatus: 'partially_sufficient',
    sufficiencyReason: 'Need sharper breakout angle',
    projectFingerprint: 'fp_test_v2',
    activeRequestId: 'req_test_1',
    plan: {
      source: 'user_override',
      rationaleFa: '',
      youtubeSearch: {
        query: 'black holes',
        order: 'relevance',
        duration: 'any',
        days: 0,
        count: 30,
        language: 'en',
        region: '',
      },
      opportunityRadar: {
        query: 'black hole anomaly',
        order: 'viewCount',
        duration: 'any',
        days: 365,
        count: 30,
        language: 'en',
        region: '',
      },
      pythonScout: {
        enabled: false,
        topic: '',
        since: 'year',
        length: 'any',
        sort: 'breakout',
        maxResults: 30,
      },
      channelAnalyzerTargets: [],
    },
    audit: {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      crossEngineInsights: [],
      channelInsights: [],
      factClaims: [],
      candidateAngles: [],
      titleAndHookSignals: [],
      scienceGaps: [],
      productionResearchNeeds: [],
      unresolvedClaimRefsCount: 0,
      missingRequirements: [],
      webFindings: [],
      qualityPassed: false,
      completenessNoteFa: '',
      refinementNeeded: true,
    },
    researchSnapshot: snap,
    externalSources: [],
    searchQueries: ['black holes'],
    counts: {
      youtubeRaw: 0,
      youtubeAccepted: 0,
      radarRaw: 0,
      radarAccepted: 0,
      pythonRaw: 0,
      pythonAccepted: 0,
      channelsRaw: 0,
      channelsAccepted: 0,
      webSources: 0,
      externalSourcesAccepted: 0,
      invalidRefsRejected: 0,
      localRuns: 0,
      cachedRuns: 0,
      failedRuns: 0,
    },
    completedAt: NOW_ISO,
  };
}

void test('Compact Short, Titles, and Phase 1 keep core DNA & policy while shrinking significantly vs Long', () => {
  const longSingle = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  const shortSingle = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'short',
    workflow: 'single',
    tone: 'mindblowing',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  const titlesMode = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'titles',
    workflow: 'single',
    tone: 'storytelling',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  const phase1 = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  assert.ok(longSingle.prompt.length < LARGE_PROMPT_CHAR_LIMIT);
  assert.equal((longSingle.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
  assert.ok(longSingle.prompt.includes('V2.1 — FULL OPTIMIZED'));

  assert.ok(shortSingle.prompt.includes('V2.1 — COMPACT CORE'));
  assert.ok(shortSingle.prompt.includes('FOCUSED SET'));
  const shortCosyCount = (shortSingle.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length;
  assert.ok(
    shortCosyCount >= 3 && shortCosyCount <= 5,
    `expected 3-5 codes, got ${shortCosyCount}`,
  );
  assert.ok(
    shortSingle.prompt.length < longSingle.prompt.length - 10_000,
    `short (${shortSingle.prompt.length}) should be >10k chars leaner than long (${longSingle.prompt.length})`,
  );

  for (const [label, out] of [
    ['titles', titlesMode],
    ['phase1', phase1],
  ] as const) {
    assert.ok(out.prompt.includes('V2.1 — COMPACT CORE'), `${label} must use compact identity`);
    assert.ok(
      out.prompt.includes('COSYVOICE 3 OPENING-CODE QUICK MAP'),
      `${label} must include quick map`,
    );
    assert.equal(
      out.prompt.includes('MASTER REFERENCE 2 — COSYVOICE 3 VOICE-DELIVERY MASTER'),
      false,
      `${label} must omit full CosyVoice master`,
    );
    assert.ok(
      out.prompt.length < 24_000,
      `${label} should stay lean (<24k chars), got ${out.prompt.length}`,
    );
  }

  for (const [label, out] of [
    ['short', shortSingle],
    ['titles', titlesMode],
    ['phase1', phase1],
  ] as const) {
    assert.equal(PERSIAN_RE.test(out.prompt), false, `${label} must stay English-only`);
    assert.ok(out.prompt.includes('Show How We Know'), `${label} keeps Show How We Know`);
    assert.ok(out.prompt.includes('CC BY 4.0'), `${label} keeps ESA/Webb CC BY 4.0`);
    assert.ok(out.prompt.includes('Inauthentic Content'), `${label} keeps monetization policy`);
    assert.ok(out.prompt.includes('WP:AISIGNS'), `${label} keeps humanization rules`);
  }
});

void test('Phase 1 and Phase 2 connect seamlessly and Single includes internal 3-angle winner lock', () => {
  const phase1 = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase1',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  const phase2 = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'phase2',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  const single = buildProjectPrompt({
    project: BROAD_SEED_PROJECT,
    stories: [],
    videos: [],
    annotations: {},
    timestampNotes: {},
    mode: 'long',
    workflow: 'single',
    tone: 'scientific',
    includeChannelIdentity: true,
    includeCosyVoicePlan: true,
    capturedAt: NOW_MS,
  });

  assert.ok(phase1.prompt.includes('PART 1 OF 2 — CONNECTED PACKAGING PICKER ONLY'));
  assert.ok(phase1.prompt.includes('CONTINUITY CONTRACT (PART 1 -> PART 2 HANDOFF)'));
  assert.ok(phase1.prompt.includes('Primary SEO Keyword + 3 Seed Tags'));
  assert.ok(phase1.prompt.includes('Recommended CosyVoice Opening Code'));

  assert.ok(phase2.prompt.includes('PART 2 OF 2 — CONTINUE FROM PHASE 1 & WRITE PURE SCRIPT'));
  assert.ok(phase2.prompt.includes('PHASE 1 -> PHASE 2 CONTINUITY'));
  assert.equal((phase2.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
  assert.ok(phase2.prompt.length < LARGE_PROMPT_CHAR_LIMIT);

  assert.ok(single.prompt.includes('YOU OWN THE VIRAL SUB-TOPIC (NEVER BLAME A BROAD SEED)'));
  assert.ok(single.prompt.includes('Internal 3-Angle Winner Lock'));
  assert.equal((single.prompt.match(/\[COSYVOICE [A-Q] —/g) ?? []).length, 17);
});

void test('Stage A, B, and C packages embed broad-topic viral expansion and sub-topic tournament without Persian leaks', () => {
  const stageA = buildDiscoveryRequestPackage({
    projectId: BROAD_SEED_PROJECT.id,
    topic: BROAD_SEED_PROJECT.name,
    isAndroid: true,
    createdAt: NOW_ISO,
  });

  const snap = makeEmptySnapshot();
  const stageB = buildCurationRequestPackage({
    projectId: BROAD_SEED_PROJECT.id,
    topic: BROAD_SEED_PROJECT.name,
    snapshot: snap,
    createdAt: NOW_ISO,
  });

  const stageC = buildFollowupRequestPackage({
    projectId: BROAD_SEED_PROJECT.id,
    topic: BROAD_SEED_PROJECT.name,
    session: makeSession(snap),
    gaps: ['Need sharper breakout paradox angle and primary source paper.'],
    createdAt: NOW_ISO,
  });

  assert.ok(stageA.content.includes('Broad-Topic Viral Expansion & Breakout Hunting Protocol'));
  assert.ok(stageA.content.includes('4 viral curiosity lenses'));
  assert.equal(PERSIAN_RE.test(stageA.content), false);

  assert.ok(stageB.content.includes('Evidence-Scored Viral Sub-Topic Tournament'));
  assert.ok(stageB.content.includes('5 viral gates'));
  assert.equal(PERSIAN_RE.test(stageB.content), false);

  assert.ok(stageC.content.includes('Viral Breakout Pivot Rule'));
  assert.equal(PERSIAN_RE.test(stageC.content), false);
});

void test('AccordionCard removes Reanimated entering animations to prevent Android tab-switch crashes', () => {
  const accordionPath = path.resolve('components/scout/library/AccordionCard.tsx');
  const src = fs.readFileSync(accordionPath, 'utf8');
  assert.equal(src.includes('react-native-reanimated'), false);
  assert.equal(src.includes('entering={FadeIn'), false);
});
