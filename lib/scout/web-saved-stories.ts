import type { DbReadResult, SavedStoryEntry } from './db-types';

export const SAVED_ROWS_KEY = 'scout:db:saved_stories';
export const SAVED_QUARANTINE_KEY = 'scout:db:quarantine:saved_stories';
const SAVED_QUARANTINE_PREFIX = `${SAVED_QUARANTINE_KEY}:`;
const MAX_QUARANTINE_RECORDS = 25;
const MAX_QUARANTINE_BYTES = 4 * 1024 * 1024;

let quarantineSequence = 0;
let quarantineWriteTail: Promise<void> = Promise.resolve();

function withQuarantineLock<T>(task: () => Promise<T>): Promise<T> {
  const result = quarantineWriteTail.then(task, task);
  quarantineWriteTail = result.then(() => undefined, () => undefined);
  return result;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < value.length) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function quarantineRecordKey(existing: Set<string>): string {
  for (;;) {
    quarantineSequence += 1;
    const random = Math.random().toString(36).slice(2, 12);
    const key = `${SAVED_QUARANTINE_PREFIX}${Date.now().toString(36)}-${quarantineSequence.toString(36)}-${random}`;
    if (!existing.has(key)) return key;
  }
}

export type KeyValueStorageAdapter = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  getAllKeys?: () => Promise<readonly string[]>;
};


export function createAppendOnlyQuarantineStore(
  storage: KeyValueStorageAdapter,
  baseKey: string,
  limits: { maxRecords?: number; maxBytes?: number } = {},
) {
  const prefix = `${baseKey}:`;
  const maxRecords = limits.maxRecords ?? MAX_QUARANTINE_RECORDS;
  const maxBytes = limits.maxBytes ?? MAX_QUARANTINE_BYTES;

  async function preserveRaw(
    raw: string,
  ): Promise<{ ok: true; key: string } | { ok: false; error: string }> {
    return withQuarantineLock(async () => {
      try {
        const existingKeys = storage.getAllKeys ? await storage.getAllKeys() : [];
        const quarantineKeys = existingKeys.filter(
          (key) => key === baseKey || key.startsWith(prefix),
        );
        if (!storage.getAllKeys) {
          const legacy = await storage.getItem(baseKey);
          if (legacy === raw) return { ok: true, key: baseKey };
          if (legacy !== null) {
            return {
              ok: false,
              error: 'Cannot safely append quarantine data because storage key enumeration is unavailable.',
            };
          }
        }

        let retainedBytes = 0;
        for (const key of quarantineKeys) {
          const retained = await storage.getItem(key);
          if (retained === null) {
            return {
              ok: false,
              error: `Could not verify existing quarantine record ${key}; recovery was aborted.`,
            };
          }
          if (retained === raw) return { ok: true, key };
          retainedBytes += utf8ByteLength(retained);
        }
        if (quarantineKeys.length >= maxRecords) {
          return {
            ok: false,
            error: `Quarantine retention limit reached (${maxRecords} records); old payloads were retained and recovery was aborted.`,
          };
        }

        const incomingBytes = utf8ByteLength(raw);
        if (retainedBytes + incomingBytes > maxBytes) {
          return {
            ok: false,
            error: `Quarantine storage limit reached (${maxBytes} bytes); old payloads were retained and recovery was aborted.`,
          };
        }

        const targetKey =
          quarantineKeys.length === 0
            ? baseKey
            : `${prefix}${Date.now().toString(36)}-${(++quarantineSequence).toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
        if (existingKeys.includes(targetKey)) {
          return { ok: false, error: 'Could not allocate a unique quarantine key; recovery was aborted.' };
        }
        await storage.setItem(targetKey, raw);
        return { ok: true, key: targetKey };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Could not write quarantine backup.',
        };
      }
    });
  }

  return { preserveRaw };
}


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
  const quarantineStore = createAppendOnlyQuarantineStore(storage, SAVED_QUARANTINE_KEY);
  const preserveRawToQuarantine = quarantineStore.preserveRaw;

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
          ? `Saved stories payload is malformed JSON. Raw payload preserved under ${q.key}.`
          : `Saved stories payload is malformed JSON and quarantine preservation failed (${q.error}).`,
      };
    }

    if (!Array.isArray(parsed)) {
      const q = await preserveRawToQuarantine(raw);
      return {
        ok: false,
        error: q.ok
          ? `Saved stories payload is corrupted (expected array). Raw payload preserved under ${q.key}.`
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
          quarantinedKey: q.key,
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
    return enqueue(async () => {
      const current = await readEntriesStrict();
      if (!current.ok) {
        throw new Error(`Aborted saved story replacement: ${current.error}`);
      }
      await storage.setItem(SAVED_ROWS_KEY, JSON.stringify(entries));
    });
  }

  return {
    readEntriesStrict,
    readSavedStoriesStrict,
    upsertSavedStory,
    deleteSavedStory,
    replaceSavedStories,
    preserveRawPayload: preserveRawToQuarantine,
  };
}
