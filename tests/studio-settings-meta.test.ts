import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  CHANNEL_PILLARS,
  NARRATIVE_MODES,
  PRODUCTION_LEVELS,
} from '../lib/scout/channel-blueprint';
import {
  AUDIENCE_DEPTH_OPTIONS,
  LONG_LENGTH_OPTIONS,
  PROMPT_MODES,
  PROMPT_TONES,
  SHORT_LENGTH_OPTIONS,
} from '../lib/scout/project-prompt';
import {
  AUDIENCE_DEPTH_EXPLANATIONS,
  computeStudioRequiredProgress,
  LENGTH_EXPLANATIONS,
  MODE_EXPLANATIONS,
  NARRATIVE_MODE_EXPLANATIONS,
  PERSIAN_STYLE_EXPLANATIONS,
  PILLAR_EXPLANATIONS,
  PRODUCTION_LEVEL_EXPLANATIONS,
  WORKFLOW_EXPLANATIONS,
} from '../lib/scout/studio-settings-meta';

const toEnDigits = (s: string) => s.replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0));

void test('Every Studio setting option has concise Persian explanations grounded in V2.1 & CosyVoice v4', () => {
  for (const wf of ['single', 'phase1', 'phase2'] as const) {
    assert.ok(WORKFLOW_EXPLANATIONS[wf].titleFa.trim().length > 4);
    assert.ok(WORKFLOW_EXPLANATIONS[wf].summaryFa.trim().length > 15);
  }
  for (const m of PROMPT_MODES) {
    assert.ok(MODE_EXPLANATIONS[m.id].titleFa.trim().length > 4);
    assert.ok(MODE_EXPLANATIONS[m.id].summaryFa.trim().length > 15);
  }
  for (const len of [...LONG_LENGTH_OPTIONS, ...SHORT_LENGTH_OPTIONS]) {
    assert.ok(LENGTH_EXPLANATIONS[len.id].titleFa.includes('کلمه'));
    assert.ok(LENGTH_EXPLANATIONS[len.id].summaryFa.trim().length > 10);
  }
  for (const tone of PROMPT_TONES) {
    assert.ok(tone.shortHint.trim().length > 10);
  }
  for (const depth of AUDIENCE_DEPTH_OPTIONS) {
    assert.ok(AUDIENCE_DEPTH_EXPLANATIONS[depth.id].titleFa.trim().length > 4);
    assert.ok(AUDIENCE_DEPTH_EXPLANATIONS[depth.id].summaryFa.trim().length > 15);
  }
  for (const pillar of CHANNEL_PILLARS) {
    assert.ok(
      toEnDigits(PILLAR_EXPLANATIONS[pillar.id].titleFa).includes(`${pillar.planningRatioPct}`),
    );
    assert.ok(PILLAR_EXPLANATIONS[pillar.id].summaryFa.includes('پرسش محوری'));
  }
  for (const nm of NARRATIVE_MODES) {
    assert.ok(NARRATIVE_MODE_EXPLANATIONS[nm.id].summaryFa.trim().length > 10);
  }
  assert.ok(NARRATIVE_MODE_EXPLANATIONS.mechanism_scale.titleFa.includes('مکانیزم و مقیاس'));
  assert.ok(NARRATIVE_MODE_EXPLANATIONS.mechanism_scale.summaryFa.includes('فرضیه رقیب ساختگی'));
  for (const lv of PRODUCTION_LEVELS) {
    assert.ok(PRODUCTION_LEVEL_EXPLANATIONS[lv.id].summaryFa.trim().length > 15);
  }
  for (const style of ['natural', 'faithful'] as const) {
    assert.ok(PERSIAN_STYLE_EXPLANATIONS[style].titleFa.trim().length > 4);
    assert.ok(PERSIAN_STYLE_EXPLANATIONS[style].summaryFa.trim().length > 15);
  }
});

void test('computeStudioRequiredProgress handles modes with and without duration length', () => {
  assert.deepEqual(
    computeStudioRequiredProgress({
      missingFields: [
        'workflow',
        'mode',
        'tone',
        'audienceDepth',
        'pillar',
        'narrativeMode',
        'productionLevel',
      ],
      mode: undefined,
    }),
    {
      completed: 0,
      total: 7,
      pct: 0,
      modeNeedsLength: false,
    },
  );
  assert.deepEqual(
    computeStudioRequiredProgress({
      missingFields: [
        'longLength',
        'tone',
        'audienceDepth',
        'pillar',
        'narrativeMode',
        'productionLevel',
      ],
      mode: 'long',
    }),
    {
      completed: 2,
      total: 8,
      pct: 25,
      modeNeedsLength: true,
    },
  );
  assert.deepEqual(computeStudioRequiredProgress({ missingFields: [], mode: 'short' }), {
    completed: 8,
    total: 8,
    pct: 100,
    modeNeedsLength: true,
  });
  assert.deepEqual(computeStudioRequiredProgress({ missingFields: ['topic'], mode: 'titles' }), {
    completed: 7,
    total: 7,
    pct: 100,
    modeNeedsLength: false,
  });
});

void test('Studio & Research tabs enforce empty defaults, locked prompt guard, no mobile nested ScrollView, and zero duplicate locked buttons', () => {
  const studioSrc = fs.readFileSync('components/scout/ProjectPromptStudio.tsx', 'utf8');
  const cardSrc = fs.readFileSync('components/scout/ManualResearchPipelineCard.tsx', 'utf8');

  assert.match(
    studioSrc,
    /const persianStyleChoice:\s*PersianOutputStyle \| undefined\s*=\s*storedPrefs\?\.persianStyle;/,
  );
  assert.match(studioSrc, /const shouldBuildPromptText\s*=\s*promptAuth\.authorized\s*&&/);
  assert.doesNotMatch(studioSrc, /styles\.lockStripBtnPrimary/);
  const disabledOnPressNoop = cardSrc.match(/disabled\s+onPress=\{\(\) => undefined\}/g) ?? [];
  assert.equal(
    disabledOnPressNoop.length,
    0,
    'Locked stage boxes must not render dead disabled duplicate buttons',
  );
  assert.match(cardSrc, /!\(showAllSteps \|\| activeStep === 1\)/);
});
