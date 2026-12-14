import type { DbReadResult, SavedStoryEntry } from './db-types';

export const SAVED_ROWS_KEY = 'scout:db:saved_stories';
export const SAVED_QUARANTINE_KEY = 'scout:db:quarantine:saved_stories';

export type KeyValueStorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
};

export function isSavedStoryEntry(value: unknown): value is SavedStoryEntry {
  if (!value || typeof value !== 'object') return false;
  return (
    'id' in value &&
    typeof value.id === 'string' &&
    value.id.length > 0 &&
    'storyJson' in value &&
    typeof value.storyJson === 'string' &&
    'savedAt' in value &&
    typeof value.savedAt === 'number' &&
    Number.isFinite(value.savedAt)
  );
}

export function createWebSavedStoriesStore(
  storage: KeyValueStorageAdapter,
  enqueue: <T>(task: () => Promise<T>) => Promise<T> = (task) => task(),
) {
  async function preserveRawToQuarantine(
    raw: string,
  ): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const existing = await storage.getItem(SAVED_QUARANTINE_KEY).catch(() => null);
      if (existing && existing !== raw) {
        await storage.setItem(`${SAVED_QUARANTINE_KEY}:prev`, existing).catch(() => undefined);
      }
      await storage.setItem(SAVED_QUARANTINE_KEY, raw);
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not write quarantine backup.',
      };
    }
  }

  async function readEntriesStrict(): Promise<DbReadResult<SavedStoryEntry[]>> {
    let raw: string | null;
    try {
      raw = await storage.getItem(SAVED_ROWS_KEY);
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Could not read saved stories from storage.',
      };
    }

    // Distinguish an empty store (key absent) from unreadable/corrupt data.
    if (raw === null) {
      return { ok: true, data: [] };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      const q = await preserveRawToQuarantine(raw);
      return {
        ok: false,
        error: q.ok
          ? `Saved stories payload is malformed JSON. Raw payload preserved under ${SAVED_QUARANTINE_KEY}.`
          : `Saved stories payload is malformed JSON and quarantine preservation failed (${q.error}).`,
      };
    }

    if (!Array.isArray(parsed)) {
      const q = await preserveRawToQuarantine(raw);
      return {
        ok: false,
        error: q.ok
          ? `Saved stories payload is corrupted (expected array). Raw payload preserved under ${SAVED_QUARANTINE_KEY}.`
          : `Saved stories payload is corrupted (expected array) and quarantine preservation failed (${q.error}).`,
      };
    }

    const valid: SavedStoryEntry[] = [];
    let invalidCount = 0;
    for (const item of parsed) {
      if (isSavedStoryEntry(item)) valid.push(item);
      else invalidCount += 1;
    }
    valid.sort((a, b) => b.savedAt - a.savedAt);

    if (invalidCount > 0) {
      const q = await preserveRawToQuarantine(raw);
      if (!q.ok) {
        return {
          ok: false,
          error: `Saved stories contain ${invalidCount} malformed entry(ies), and raw quarantine preservation failed (${q.error}). Aborting to prevent data loss.`,
        };
      }
      return {
        ok: true,
        data: valid,
        partialCorruption: {
          invalidCount,
          quarantinedKey: SAVED_QUARANTINE_KEY,
        },
      };
    }

    return { ok: true, data: valid };
  }

  async function readSavedStoriesStrict(): Promise<DbReadResult<string[]>> {
    const res = await readEntriesStrict();
    if (!res.ok) return res;
    return {
      ok: true,
      data: res.data.map((entry) => entry.storyJson),
      ...(res.partialCorruption ? { partialCorruption: res.partialCorruption } : {}),
    };
  }

  function upsertSavedStory(id: string, storyJson: string, savedAt = Date.now()): Promise<void> {
    return enqueue(async () => {
      const existingRes = await readEntriesStrict();
      if (!existingRes.ok) {
        throw new Error(`Aborted saved story update: ${existingRes.error}`);
      }
      const next = [{ id, storyJson, savedAt }, ...existingRes.data.filter((e) => e.id !== id)];
      await storage.setItem(SAVED_ROWS_KEY, JSON.stringify(next));
    });
  }

  function deleteSavedStory(id: string): Promise<void> {
    return enqueue(async () => {
      const existingRes = await readEntriesStrict();
      if (!existingRes.ok) {
        throw new Error(`Aborted saved story deletion: ${existingRes.error}`);
      }
      const next = existingRes.data.filter((e) => e.id !== id);
      await storage.setItem(SAVED_ROWS_KEY, JSON.stringify(next));
    });
  }

  function replaceSavedStories(entries: SavedStoryEntry[]): Promise<void> {
    return enqueue(() => storage.setItem(SAVED_ROWS_KEY, JSON.stringify(entries)));
  }

  return {
    readEntriesStrict,
    readSavedStoriesStrict,
    upsertSavedStory,
    deleteSavedStory,
    replaceSavedStories,
  };
}
