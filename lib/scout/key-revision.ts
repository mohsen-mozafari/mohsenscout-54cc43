/**
 * Deterministic request-ownership coordinator keyed by API-key revision.
 *
 * Ensures that:
 * - Requests belonging to an older API-key revision are aborted when the key changes or is cleared.
 * - A fresh request started immediately after saving a new key (already tagged with the new revision)
 *   is NOT cancelled when React runs the keyRevision effect on the next render.
 * - Stale responses from superseded or aborted requests are never committed.
 */
export type ActiveRequestToken = {
  readonly gen: number;
  readonly keyRevision: number;
  readonly controller: AbortController;
  readonly signal: AbortSignal;
};

export type KeyRevisionController = {
  begin: (keyRevision: number) => ActiveRequestToken;
  onKeyRevisionChanged: (currentKeyRevision: number) => boolean;
  cancelAll: () => void;
  isCurrent: (token: ActiveRequestToken, liveKeyRevision: number) => boolean;
  finish: (token: ActiveRequestToken) => boolean;
};

export function createKeyRevisionController(): KeyRevisionController {
  let gen = 0;
  let active: ActiveRequestToken | null = null;

  const abortActive = () => {
    if (active) {
      active.controller.abort();
      active = null;
    }
  };

  return {
    begin(keyRevision) {
      abortActive();
      const controller = new AbortController();
      const token: ActiveRequestToken = {
        gen: ++gen,
        keyRevision,
        controller,
        signal: controller.signal,
      };
      active = token;
      return token;
    },

    onKeyRevisionChanged(currentKeyRevision) {
      // Only abort if the in-flight request belongs to a DIFFERENT (older) key revision.
      if (!active || active.keyRevision === currentKeyRevision) {
        return false;
      }
      abortActive();
      gen += 1;
      return true;
    },

    cancelAll() {
      abortActive();
      gen += 1;
    },

    isCurrent(token, liveKeyRevision) {
      return (
        !token.signal.aborted &&
        token.gen === gen &&
        token.keyRevision === liveKeyRevision
      );
    },

    finish(token) {
      if (active?.gen === token.gen) {
        active = null;
      }
      return token.gen === gen;
    },
  };
}
