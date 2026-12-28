import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { buildFollowupRequestPackage } from '../lib/scout/external-research-package';
import { validateTwoFileNarrationConsistency } from '../lib/scout/humanizer-audit';
import { verifyStage1Authorization } from '../lib/scout/pipeline-guard';
import { usePipelineRuntime } from '../lib/scout/pipeline-runtime-store';
import {
  buildProjectPrompt,
  LARGE_PROMPT_CHAR_LIMIT,
  parsePhase1PackagingResponse,
} from '../lib/scout/project-prompt';
import {
  buildClaimEvidenceMatrix,
  clusterHookAndCommentGaps,
} from '../lib/scout/research-intelligence';
import { classifyScientificWebSource } from '../lib/scout/research-quality-helpers';
import type { ExternalResearchSession } from '../lib/scout/research-types';

const BASE_PROJECT = {
  id: 'proj-k218b-v4',
  name: 'JWST K2-18b Biosignatures',
  description: 'Did JWST detect DMS on K2-18b? Compare spectrum data, noise limits, and caveats.',
  links: [],
  createdAt: '2026-12-01T00:00:00.000Z',
};

void test('V4 P0-1: verifyStage1Authorization, clusterHookAndCommentGaps, and buildFollowupRequestPackage handle missing nested fields without throwing', () => {
  const brokenSession: ExternalResearchSession = JSON.parse(
    JSON.stringify({
      projectId: 'p1',
      topic: 'JWST K2-18b',
      workflowState: 'discovery_imported',
      packages: [
        {
          id: 'pkg-disc-1',
          requestId: 'disc-1',
          stage: 'discovery',
          projectFingerprint: 'fp-1',
          createdAt: '2026-12-20T00:00:00Z',
        },
      ],
      imports: [
        {
          id: 'imp-disc-1',
          requestId: 'disc-1',
          stage: 'discovery',
          projectFingerprint: 'fp-1',
          importedAt: '2026-12-20T00:05:00Z',
        },
      ],
      plan: undefined,
      audit: undefined,
      researchSnapshot: undefined,
      externalSources: undefined,
      searchQueries: undefined,
      roundsCompleted: 0,
    }),
  );

  const auth = verifyStage1Authorization({
    session: brokenSession,
    currentFingerprint: 'fp-1',
  });
  assert.equal(auth.authorized, false);
  assert.equal(typeof auth.reasonFa, 'string');

  const partialSnapshot: Parameters<typeof clusterHookAndCommentGaps>[0] = JSON.parse(
    JSON.stringify({
      videoIntelligence: { records: [] },
    }),
  );
  const clusters = clusterHookAndCommentGaps(partialSnapshot);
  assert.ok(Array.isArray(clusters.hooks));

  const pkg = buildFollowupRequestPackage({
    projectId: 'p1',
    topic: 'JWST K2-18b',
    session: brokenSession,
    gaps: ['Verify DMS sigma significance from primary paper'],
    requestId: 'fup-v4-1',
    createdAt: '2026-12-27T00:00:00Z',
  });
  assert.ok(pkg.content.includes('Verify DMS sigma significance'));
});

void test('V4 P0-2: Phase 1 prompt requests Recommended CosyVoice Opening Code and parser extracts it', () => {
  const phase1Input: Parameters<typeof buildProjectPrompt>[0] = JSON.parse(
    JSON.stringify({
      project: BASE_PROJECT,
      stories: [],
      notes: [],
      videos: [],
      channels: [],
      radarVideos: [],
      researchSnapshot: null,
      mode: 'long',
      workflow: 'phase1',
      longLength: '8_10',
      shortLength: '45_60',
      tone: 'curious_documentary',
      audienceDepth: 'intermediate',
      pillar: 'space_mysteries',
      narrativeMode: 'evidence_first',
      productionLevel: 'standard_hybrid',
      persianStyle: 'natural',
      sourceMode: 'manual',
      manualTopic: BASE_PROJECT.name,
      manualBrief: BASE_PROJECT.description,
      researchSession: null,
    }),
  );
  const built = buildProjectPrompt(phase1Input);

  assert.match(built.prompt, /Recommended CosyVoice Opening Code/i);

  const samplePhase1Response = [
    'Option A',
    'Title: JWST K2-18b Signal May Not Mean Life',
    'Thumbnail Text: NOT SO FAST',
    'Thumbnail Visual: Split view of K2-18b hazy atmosphere against a flat noisy spectrum line',
    '0–5s Spoken Hook: One faint dip in infrared light triggered headlines about alien oceans. Then astronomers checked the noise floor.',
    'Recommended CosyVoice Opening Code: [COSYVOICE B]',
  ].join('\n');
  const parsed = parsePhase1PackagingResponse(samplePhase1Response);
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].openingCode, '[COSYVOICE B]');
});

void test('V4 P0-3: spoofed blog claiming sourceType institutional is downgraded and excluded from institutional count', () => {
  const spoofed = classifyScientificWebSource({
    url: 'https://aliens-revealed-blog.example.com/k2-18b-proof',
    title: 'Proof of Alien Oceans on K2-18b',
    domain: 'nasa.gov',
    sourceType: 'institutional',
    peerReviewed: true,
  });
  assert.equal(spoofed.isInstitutional, false);
  assert.equal(spoofed.normalizedSourceType, 'other');
  assert.equal(spoofed.peerReviewed, false);
  assert.ok(Boolean(spoofed.adjustedReasonEn));

  const realNasa = classifyScientificWebSource({
    url: 'https://science.nasa.gov/missions/webb/k2-18b/',
    title: 'Webb Discovers Methane, Carbon Dioxide in Atmosphere of K2-18 b',
    sourceType: 'institutional',
  });
  assert.equal(realNasa.isInstitutional, true);
  assert.equal(realNasa.normalizedSourceType, 'institutional');

  const spoofSession: Parameters<typeof buildClaimEvidenceMatrix>[0] = JSON.parse(
    JSON.stringify({
      projectId: 'p-spoof',
      topic: 'K2-18b',
      externalSources: [
        {
          id: 'src-spoof',
          title: 'Proof of Alien Oceans',
          url: 'https://aliens-revealed-blog.example.com/k2-18b-proof',
          domain: 'nasa.gov',
          sourceType: 'institutional',
          peerReviewed: true,
        },
      ],
      audit: {
        factClaims: [
          {
            id: 'c1',
            claim: 'K2-18b definitely hosts a thriving alien ocean today.',
            status: 'verified',
            sourceIds: ['src-spoof'],
          },
        ],
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        missingRequirements: [],
        candidateAngles: [],
      },
    }),
  );
  const matrix = buildClaimEvidenceMatrix(spoofSession);

  assert.equal(matrix.rows.length, 1);
  assert.equal(matrix.rows[0].institutionalCount, 0);
});

void test('V4 P0-4 & P0-5: CosyVoice dual-file validation catches speaker/speed/timestamp/WPM/chapter mismatches, leaked experimental tags, and keeps spoken UTC clock lines intact', () => {
  const spokenGood =
    'At 10:30 UTC on April 14, astronomers pointed Webb toward a faint red star roughly one hundred twenty light years away and waited for one thin slice of starlight to pass through the sky of K2-18b.';
  const validCosy = [
    '[00:00–00:18] | Section: Hook | Code: [COSYVOICE A] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Calm investigative documentary opener.',
    'Text to synthesize:',
    '',
    '10:30 UTC on April 14, astronomers pointed Webb toward a faint red star roughly one hundred twenty light years away and waited for one thin slice of starlight to pass through the sky of K2-18b.',
    '',
    'Chapters:',
    '00:00 Hook',
  ].join('\n');

  const utcCheck = validateTwoFileNarrationConsistency(
    validCosy,
    '10:30 UTC on April 14, astronomers pointed Webb toward a faint red star roughly one hundred twenty light years away and waited for one thin slice of starlight to pass through the sky of K2-18b.',
  );
  assert.equal(
    utcCheck.issues.some((i) => i.id.startsWith('text-mismatch')),
    false,
    'UTC clock line inside Text to synthesize must not truncate narration',
  );

  // Bad speaker, bad speed, reversed timestamps, extreme WPM, chapter mismatch, leaked [quick_breath]
  const badClean = `${spokenGood} [quick_breath] [sigh]`;
  const badCosy = [
    '[00:00–00:02] | Section: Hook | Code: [COSYVOICE A] | Speaker: Alex | Speed: 1.50x',
    'Instruction: Fast narrator.',
    `Text to synthesize: ${spokenGood}`,
    '',
    '[00:01–00:00] | Section: Twist | Code: [COSYVOICE B] | Speaker: Mohsen | Speed: 1.00x',
    'Instruction: Next beat.',
    'Text to synthesize: One brief follow-up line here.',
    '',
    'Chapters:',
    '00:00 Hook',
    '05:00 Ghost Chapter',
  ].join('\n');

  const badRes = validateTwoFileNarrationConsistency(badCosy, badClean);
  assert.equal(badRes.ok, false);
  const ids = badRes.issues.map((i) => i.id);
  assert.ok(
    ids.includes('cosy-speaker-mismatch'),
    `Expected speaker mismatch, got ${ids.join(',')}`,
  );
  assert.ok(ids.includes('cosy-speed-mismatch'), `Expected speed mismatch, got ${ids.join(',')}`);
  assert.ok(
    ids.includes('cosy-timestamp-order-invalid'),
    `Expected timestamp order error, got ${ids.join(',')}`,
  );
  assert.ok(
    ids.includes('cosy-wpm-drift-critical'),
    `Expected critical WPM drift, got ${ids.join(',')}`,
  );
  assert.ok(
    ids.includes('chapter-body-mismatch'),
    `Expected chapter mismatch, got ${ids.join(',')}`,
  );
  assert.ok(
    badRes.cleanMetadataLeaks.some((m) => /Experimental|CosyVoice|breath|sigh/i.test(m)),
    'Expected leaked [quick_breath]/[sigh] in clean script',
  );
});

void test('V4 P1-1: single_long_8_10 and phase2_long prompts stay comfortably under LARGE_PROMPT_CHAR_LIMIT with K2-18b research session data', () => {
  const sampleSession: ExternalResearchSession = JSON.parse(
    JSON.stringify({
      projectId: BASE_PROJECT.id,
      topic: BASE_PROJECT.name,
      workflowState: 'curation_imported',
      researchSnapshot: {
        collectedAt: '2026-12-27T00:00:00Z',
        youtubeSearch: {
          status: 'complete',
          query: 'JWST K2-18b biosignature DMS',
          errors: [],
          warnings: [],
          includedCount: 6,
          totalAvailable: 6,
          fromCache: false,
          records: Array.from({ length: 6 }, (_, i) => ({
            videoId: `yt-${i}`,
            title: `JWST K2-18b Evidence Breakdown ${i + 1}`,
            channelTitle: 'Space Lab',
            views: 150000 + i * 25000,
            viewsPerDay: 4200,
            url: `https://youtube.com/watch?v=yt_${i}`,
          })),
        },
        opportunityRadar: {
          status: 'complete',
          errors: [],
          warnings: [],
          includedCount: 0,
          totalAvailable: 0,
          fromCache: false,
          records: [],
        },
        channelAnalyzer: {
          status: 'complete',
          errors: [],
          warnings: [],
          includedCount: 0,
          totalAvailable: 0,
          fromCache: false,
          channels: [],
        },
        pythonScout: {
          status: 'skipped',
          errors: [],
          warnings: [],
          includedCount: 0,
          totalAvailable: 0,
          fromCache: false,
          records: [],
        },
      },
      externalSources: [
        {
          id: 'src-nasa-1',
          title: 'NASA Webb K2-18b Release',
          url: 'https://science.nasa.gov/missions/webb/k2-18b/',
          sourceType: 'institutional',
        },
      ],
      audit: {
        acceptedVideos: [
          {
            id: 'yt-0',
            title: 'JWST K2-18b Evidence Breakdown 1',
            reason: 'Strong retention benchmark',
          },
        ],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [
          {
            title: 'DMS detection uncertainty',
            summary:
              'Follow-up analyses dispute high-confidence DMS claims due to model degeneracies.',
            url: 'https://arxiv.org/abs/2309.05566',
          },
        ],
        factClaims: [
          {
            id: 'fc-1',
            claim: 'JWST detected methane and carbon dioxide in K2-18b.',
            epistemicStatus: 'verified',
            evidenceRefs: ['src-nasa-1'],
          },
        ],
        missingRequirements: [],
        candidateAngles: [],
      },
    }),
  );

  for (const workflow of ['single', 'phase2'] as const) {
    const promptInput: Parameters<typeof buildProjectPrompt>[0] = JSON.parse(
      JSON.stringify({
        project: BASE_PROJECT,
        stories: [],
        notes: [],
        videos: [],
        channels: [],
        radarVideos: [],
        researchSnapshot: sampleSession.researchSnapshot,
        mode: 'long',
        workflow,
        longLength: '8_10',
        shortLength: '45_60',
        tone: 'curious_documentary',
        audienceDepth: 'intermediate',
        pillar: 'space_mysteries',
        narrativeMode: 'evidence_first',
        productionLevel: 'standard_hybrid',
        persianStyle: 'natural',
        sourceMode: 'project',
        manualTopic: BASE_PROJECT.name,
        manualBrief: BASE_PROJECT.description,
        researchSession: sampleSession,
      }),
    );
    const built = buildProjectPrompt(promptInput);

    assert.equal(
      built.isLarge,
      false,
      `Expected ${workflow} long 8_10 prompt (${built.charCount}) to stay below ${LARGE_PROMPT_CHAR_LIMIT}`,
    );
    assert.ok(built.prompt.includes('Show How We Know'));
    assert.ok(built.prompt.includes('CC BY-SA 3.0 IGO'));
    assert.ok(built.prompt.includes('CC BY 4.0'));
    assert.ok(built.prompt.includes('WP:AISIGNS'));
    assert.ok(built.prompt.includes('Wonder → Question → Evidence → Discovery/Explanation → Understanding'));
    assert.equal(built.prompt.includes('70 / 20 / 10'), false);
  }
});

void test('V4 P1-2: visual identity asset matches V2.1 with zero Kurzgesagt imitation or locked #101B3C palette', () => {
  const assetPath = path.resolve(
    process.cwd(),
    'public/assets/aistudio/space_channel_visual_identity_prompt_466d9062.txt',
  );
  const content = fs.readFileSync(assetPath, 'utf8');
  assert.doesNotMatch(content, /Kurzgesagt/i);
  assert.doesNotMatch(content, /#101B3C/i);
  assert.match(content, /Evidence Layer/i);
  assert.match(content, /CC BY-SA 3\.0 IGO/i);
  assert.match(content, /CC BY 4\.0/i);
});

void test('V4 P1-3: Phase 1 import state is isolated per project in pipeline-runtime-store', () => {
  const { patchProject } = usePipelineRuntime.getState();
  patchProject('proj-a', {
    phase1ImportOpen: true,
    phase1RawInput: 'Option A draft for project A',
    phase1ImportNotice: 'Notice A',
  });
  patchProject('proj-b', {
    phase1ImportOpen: false,
    phase1RawInput: 'Option B draft for project B',
    phase1ImportNotice: '',
  });
  const state = usePipelineRuntime.getState().byProject;
  assert.equal(state['proj-a']?.phase1ImportOpen, true);
  assert.equal(state['proj-a']?.phase1RawInput, 'Option A draft for project A');
  assert.equal(state['proj-a']?.phase1ImportNotice, 'Notice A');
  assert.equal(state['proj-b']?.phase1ImportOpen, false);
  assert.equal(state['proj-b']?.phase1RawInput, 'Option B draft for project B');
  assert.equal(state['proj-b']?.phase1ImportNotice, '');
});
