/**
 * Pure migration helpers for SQLite schema upgrades (v1 -> v2 -> v3).
 * Separated from expo-sqlite so behavioral tests can run deterministically in Node.
 */

export type LegacyParsedStory = {
  id: string;
  date: number | null;
  json: string;
};

export type LegacyPayloadParseResult = {
  valid: LegacyParsedStory[];
  malformedJson: boolean;
  invalidCount: number;
  reason: string | null;
};

export function parseLegacyFeedPayload(payload: string): LegacyPayloadParseResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(payload);
  } catch {
    return {
      valid: [],
      malformedJson: true,
      invalidCount: 1,
      reason: 'malformed_json',
    };
  }
  if (!Array.isArray(parsed)) {
    return {
      valid: [],
      malformedJson: true,
      invalidCount: 1,
      reason: 'non_array_payload',
    };
  }
  const valid: LegacyParsedStory[] = [];
  let invalidCount = 0;
  for (const item of parsed) {
    if (
      !item ||
      typeof item !== 'object' ||
      !('id' in item) ||
      typeof item.id !== 'string' ||
      !item.id.trim()
    ) {
      invalidCount += 1;
      continue;
    }
    const rawDate = 'date' in item ? item.date : undefined;
    const date = typeof rawDate === 'number' && Number.isFinite(rawDate) ? rawDate : null;
    valid.push({ id: item.id, date, json: JSON.stringify(item) });
  }
  return {
    valid,
    malformedJson: false,
    invalidCount,
    reason: invalidCount > 0 ? `invalid_story_records:${invalidCount}` : null,
  };
}
