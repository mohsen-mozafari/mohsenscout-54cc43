import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ageDays, engagementPct, parseIsoDuration, rankVideos, videoFormat, viewsPerDay } from '../lib/scout/vendor/youtube-scout-metrics';

void test('youtube-scout ISO duration, engagement and age helpers preserve source formulas', () => {
  assert.equal(parseIsoDuration('P1DT2H'), 93600);
  assert.equal(parseIsoDuration('PT4M20S'), 260);
  assert.equal(parseIsoDuration('garbage'), null);
  assert.equal(engagementPct(1000, 100, 50), 15);
  assert.equal(engagementPct(0, 10, 10), 0);
  const now = Date.parse('2026-09-11T12:00:00Z');
  assert.equal(ageDays('2026-09-01T12:00:00Z', now), 10);
  assert.equal(ageDays('2026-09-11T12:00:00Z', now), 0.25);
  assert.equal(viewsPerDay(1000, '2026-09-01T12:00:00Z', now), 100);
});
void test('youtube-scout format and ranking helpers preserve supported sort modes', () => {
  assert.equal(videoFormat(31, false), 'Short');
  assert.equal(videoFormat(31, false, 'no'), 'Video');
  assert.equal(videoFormat(181, false), 'Video');
  assert.equal(videoFormat(30, true), 'Live');
  const rows = [
    { views: 100, engagementRatePct: 1, likes: 10, viewsPerDay: 5, publishedAt: '2026-01-01' },
    { views: 50, engagementRatePct: 4, likes: 20, viewsPerDay: 10, publishedAt: '2026-02-01' },
  ];
  assert.equal(rankVideos(rows, 'momentum')[0]?.views, 50);
  assert.equal(rankVideos(rows, 'engagement')[0]?.views, 50);
  assert.equal(rankVideos(rows, 'views')[0]?.views, 100);
});
