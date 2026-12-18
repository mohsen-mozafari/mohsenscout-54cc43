import { Platform } from 'react-native';
import { create } from 'zustand';
import { createChannelFetchJson, loadChannelAnalysis } from './channel-analysis';
import { getKey, useConnection } from './connection';
import {
  isPythonScoutInvalidKey,
  runAndroidPythonScout,
  type AndroidPythonScoutResponse,
} from './python-scout';
import {
  currentQuotaDay,
  releaseQuotaReservation,
  tryReserveQuota,
  useResearch,
  type LastPythonScoutSession,
} from './research-store';
import { DAILY_YOUTUBE_QUOTA_LIMIT, quotaUsageToday } from './research-utils';
import type { CollectPhase } from './vendor/tubescope/lib/collect';
import { invalidKey } from './youtube';

export type ChannelProgressState = {
  fetched: number;
  total: number;
  phase: CollectPhase;
  ratio: number;
};

export type ChannelScanJobState = {
  active: boolean;
  target: string;
  progress: ChannelProgressState | null;
  error: string;
  keyRevision: number | null;
};

export type PythonScanJobState = {
  active: boolean;
  cancelling: boolean;
  topic: string;
  since: LastPythonScoutSession['since'];
  length: LastPythonScoutSession['length'];
  sort: LastPythonScoutSession['sort'];
  maxResults: number;
  error: string;
  lastRunFailed: boolean;
  keyRevision: number | null;
};

type ScanCoordinatorStore = {
  channel: ChannelScanJobState;
  python: PythonScanJobState;
  startChannelScan: (targetInput: string) => Promise<void>;
  cancelChannelScan: () => void;
  abortChannelOnKeyChange: (newRevision: number) => void;
  clearChannelError: () => void;
  startPythonScan: (params: {
    topic: string;
    since: LastPythonScoutSession['since'];
    length: LastPythonScoutSession['length'];
    sort: LastPythonScoutSession['sort'];
    maxResults: number;
  }) => Promise<void>;
  cancelPythonScan: () => void;
  abortPythonOnKeyChange: (newRevision: number) => void;
  clearPythonError: () => void;
};

const initialChannelState: ChannelScanJobState = {
  active: false,
  target: '',
  progress: null,
  error: '',
  keyRevision: null,
};

const initialPythonState: PythonScanJobState = {
  active: false,
  cancelling: false,
  topic: '',
  since: 'week',
  length: 'any',
  sort: 'breakout',
  maxResults: 50,
  error: '',
  lastRunFailed: false,
  keyRevision: null,
};

let channelRunSeq = 0;
let channelController: AbortController | null = null;
let channelStarting = false;
let channelStartingSeq = 0;

let pythonScanToken = 0;
let pythonController: AbortController | null = null;
let pythonStarting = false;
let pythonStartingSeq = 0;

export const useScanCoordinator = create<ScanCoordinatorStore>((set, get) => ({
  channel: initialChannelState,
  python: initialPythonState,

  clearChannelError() {
    set((state) => ({
      channel: { ...state.channel, error: '' },
    }));
  },

  cancelChannelScan() {
    channelRunSeq += 1;
    channelController?.abort();
    channelController = null;
    channelStarting = false;
    channelStartingSeq = 0;
    set((state) => ({
      channel: {
        ...state.channel,
        active: false,
        progress: null,
        keyRevision: null,
      },
    }));
  },

  abortChannelOnKeyChange(newRevision) {
    const activeRev = get().channel.keyRevision;
    if (activeRev === null || activeRev === newRevision) return;
    if (!channelController && !channelStarting && !get().channel.active) return;
    channelRunSeq += 1;
    channelController?.abort();
    channelController = null;
    channelStarting = false;
    channelStartingSeq = 0;
    set((state) => ({
      channel: {
        ...state.channel,
        active: false,
        progress: null,
        keyRevision: null,
        error: 'The YouTube API key changed. Run the channel scan again.',
      },
    }));
  },

  async startChannelScan(targetInput) {
    const target = targetInput.trim();
    if (!target) {
      set((state) => ({
        channel: {
          ...state.channel,
          error: 'Enter a YouTube @handle, channel ID, or channel link.',
        },
      }));
      return;
    }
    if (channelStarting || get().channel.active) return;

    const myRunSeq = ++channelRunSeq;
    channelStarting = true;
    channelStartingSeq = myRunSeq;
    const scanKeyRevision = useConnection.getState().revision;

    const releaseStartLock = () => {
      if (channelStartingSeq === myRunSeq) {
        channelStarting = false;
        channelStartingSeq = 0;
      }
    };

    let key = '';
    try {
      key = (await getKey()).trim();
    } catch (err) {
      releaseStartLock();
      if (myRunSeq !== channelRunSeq) return;
      set((state) => ({
        channel: {
          ...state.channel,
          error:
            err instanceof Error
              ? err.message
              : 'Could not read the saved YouTube API key from secure storage.',
        },
      }));
      return;
    }

    if (myRunSeq !== channelRunSeq || useConnection.getState().revision !== scanKeyRevision) {
      releaseStartLock();
      return;
    }

    if (!key) {
      releaseStartLock();
      useConnection.getState().mark('Not configured');
      set((state) => ({
        channel: {
          ...state.channel,
          error: 'Add a YouTube Data API v3 key in YouTube Search first.',
        },
      }));
      return;
    }

    if (!useResearch.getState().ready) {
      await useResearch
        .getState()
        .load()
        .catch(() => undefined);
      if (myRunSeq !== channelRunSeq || useConnection.getState().revision !== scanKeyRevision) {
        releaseStartLock();
        return;
      }
    }
    const researchAfterLoad = useResearch.getState();
    if (!researchAfterLoad.ready || researchAfterLoad.storageError) {
      releaseStartLock();
      set((state) => ({
        channel: {
          ...state.channel,
          error:
            researchAfterLoad.storageError ||
            'Could not load research storage before checking today’s API budget.',
        },
      }));
      return;
    }

    const usage = quotaUsageToday(researchAfterLoad.quota);
    if (usage.generalUnits >= DAILY_YOUTUBE_QUOTA_LIMIT) {
      releaseStartLock();
      set((state) => ({
        channel: {
          ...state.channel,
          error:
            'Today’s local YouTube API unit budget is reached. Wait for the Pacific midnight reset.',
        },
      }));
      return;
    }

    channelController?.abort();
    const controller = new AbortController();
    channelController = controller;
    releaseStartLock();

    set({
      channel: {
        active: true,
        target,
        progress: null,
        error: '',
        keyRevision: scanKeyRevision,
      },
    });

    const fetchJson = createChannelFetchJson<string>(
      (units, buckets) => useResearch.getState().recordQuotaUsage(units, buckets),
      15_000,
      () => {
        if (useConnection.getState().revision !== scanKeyRevision) {
          throw new Error(
            'The YouTube API key changed during this channel scan. Run the scan again.',
          );
        }
        const reservedDay = currentQuotaDay();
        if (!tryReserveQuota('details')) {
          throw new Error('Daily YouTube API unit budget reached during channel collection.');
        }
        return reservedDay;
      },
      (reservedDay) => {
        if (reservedDay) releaseQuotaReservation('details', 1, reservedDay);
      },
    );

    try {
      const result = await loadChannelAnalysis(
        target,
        key,
        fetchJson,
        (fetched, total, phase = 'ids') => {
          if (myRunSeq !== channelRunSeq || controller.signal.aborted) return;
          const rawFraction = total > 0 ? Math.min(1, Math.max(0, fetched / total)) : 0;
          const phaseRatio =
            phase === 'details' ? 0.46 + 0.52 * rawFraction : 0.06 + 0.4 * rawFraction;
          set((state) => {
            if (!state.channel.active) return state;
            const prevRatio = state.channel.progress?.ratio ?? 0.06;
            return {
              channel: {
                ...state.channel,
                progress: {
                  fetched,
                  total,
                  phase,
                  ratio: Math.min(1, Math.max(prevRatio, phaseRatio)),
                },
              },
            };
          });
        },
        controller.signal,
      );

      if (
        myRunSeq !== channelRunSeq ||
        controller.signal.aborted ||
        useConnection.getState().revision !== scanKeyRevision
      ) {
        return;
      }

      const savedAt = Date.now();
      useConnection.getState().mark('Connected');
      useResearch.getState().setLastChannelAnalysis({
        input: target,
        channelId: result.channelId,
        dataset: result.dataset,
        savedAt,
      });
      set((state) => ({
        channel: {
          ...state.channel,
          active: false,
          progress: null,
          error: '',
          keyRevision: null,
        },
      }));
    } catch (err) {
      if (myRunSeq !== channelRunSeq || controller.signal.aborted) {
        return;
      }
      if (invalidKey(err)) useConnection.getState().mark('Invalid');
      const message =
        err instanceof Error ? err.message : 'Could not analyze this YouTube channel.';
      set((state) => ({
        channel: {
          ...state.channel,
          active: false,
          progress: null,
          error: message,
          keyRevision: null,
        },
      }));
    } finally {
      if (myRunSeq === channelRunSeq && channelController === controller) {
        channelController = null;
        set((state) =>
          state.channel.active
            ? {
                channel: {
                  ...state.channel,
                  active: false,
                  progress: null,
                  keyRevision: null,
                },
              }
            : state,
        );
      }
    }
  },

  clearPythonError() {
    set((state) => ({
      python: { ...state.python, error: '' },
    }));
  },

  cancelPythonScan() {
    if (!get().python.active || get().python.cancelling) return;
    pythonScanToken += 1;
    set((state) => ({
      python: { ...state.python, cancelling: true },
    }));
    pythonController?.abort();
  },

  abortPythonOnKeyChange(newRevision) {
    const activeRev = get().python.keyRevision;
    if (activeRev === null || activeRev === newRevision) return;
    if (!pythonController && !pythonStarting && !get().python.active) return;
    pythonScanToken += 1;
    set((state) => ({
      python: {
        ...state.python,
        cancelling: Boolean(pythonController),
        error: 'The YouTube API key changed during this scan. Run the scan again.',
      },
    }));
    pythonController?.abort();
  },

  async startPythonScan(params) {
    const stateNow = get().python;
    if (pythonStarting || stateNow.active || stateNow.cancelling) return;

    const target = params.topic.trim();
    if (!target) {
      set((state) => ({
        python: { ...state.python, error: 'Enter a topic to scan with Python Scout.' },
      }));
      return;
    }

    if (Platform.OS !== 'android') {
      set((state) => ({
        python: { ...state.python, error: 'Python Scout runs on Android devices only.' },
      }));
      return;
    }

    const startToken = ++pythonScanToken;
    pythonStarting = true;
    pythonStartingSeq = startToken;
    const keyRevision = useConnection.getState().revision;
    const releasePythonStartLock = () => {
      if (pythonStartingSeq === startToken) {
        pythonStarting = false;
        pythonStartingSeq = 0;
      }
    };

    let key = '';
    try {
      key = (await getKey()).trim();
    } catch (err) {
      releasePythonStartLock();
      if (startToken !== pythonScanToken) return;
      set((state) => ({
        python: {
          ...state.python,
          error:
            err instanceof Error
              ? err.message
              : 'Could not read the saved YouTube API key from secure storage.',
        },
      }));
      return;
    }

    if (startToken !== pythonScanToken || useConnection.getState().revision !== keyRevision) {
      releasePythonStartLock();
      return;
    }
    if (!key) {
      releasePythonStartLock();
      useConnection.getState().mark('Not configured');
      set((state) => ({
        python: {
          ...state.python,
          error: 'Add a YouTube Data API v3 key in YouTube Search first.',
        },
      }));
      return;
    }

    if (!useResearch.getState().ready) {
      await useResearch
        .getState()
        .load()
        .catch(() => undefined);
      if (startToken !== pythonScanToken || useConnection.getState().revision !== keyRevision) {
        releasePythonStartLock();
        return;
      }
    }
    const researchAfterLoad = useResearch.getState();
    if (!researchAfterLoad.ready || researchAfterLoad.storageError) {
      releasePythonStartLock();
      set((state) => ({
        python: {
          ...state.python,
          error:
            researchAfterLoad.storageError ||
            'Could not load research storage before checking today’s API budget.',
        },
      }));
      return;
    }

    const quotaDay = currentQuotaDay();
    if (!tryReserveQuota('search')) {
      releasePythonStartLock();
      set((state) => ({
        python: {
          ...state.python,
          error: 'Today’s YouTube search budget is reached. Wait for the Pacific midnight reset.',
        },
      }));
      return;
    }
    // Python Scout can invoke videos.list, channels.list, and videoCategories.list (up to 3 general units).
    const reservedGeneralUnits = 3;
    if (!tryReserveQuota('details', reservedGeneralUnits)) {
      releaseQuotaReservation('search', 1, quotaDay);
      releasePythonStartLock();
      set((state) => ({
        python: {
          ...state.python,
          error: 'Today’s YouTube API unit budget is reached. Wait for the Pacific midnight reset.',
        },
      }));
      return;
    }

    pythonController?.abort();
    const controller = new AbortController();
    pythonController = controller;
    const token = ++pythonScanToken;
    releasePythonStartLock();

    set({
      python: {
        active: true,
        cancelling: false,
        topic: target,
        since: params.since,
        length: params.length,
        sort: params.sort,
        maxResults: params.maxResults,
        error: '',
        lastRunFailed: false,
        keyRevision,
      },
    });

    try {
      const response: AndroidPythonScoutResponse = await runAndroidPythonScout(target, key, {
        maxResults: params.maxResults,
        since: params.since,
        length: params.length,
        sort: params.sort,
        signal: controller.signal,
      });
      // Native Python scans may have spent API quota before cancellation, so always record real quota spent.
      if (response.quota.searchCalls > 0 || response.quota.generalUnits > 0) {
        useResearch.getState().recordQuotaUsage(response.quota.generalUnits, {
          searchRequests: response.quota.searchCalls,
          detailRequests: response.quota.generalUnits,
        });
      }
      if (pythonScanToken !== token || controller.signal.aborted) {
        return;
      }
      if (useConnection.getState().revision !== keyRevision) {
        set((state) => ({
          python: {
            ...state.python,
            lastRunFailed: true,
            error: 'The YouTube API key changed during this scan. Run the scan again.',
          },
        }));
        return;
      }
      if (!response.ok) {
        if (isPythonScoutInvalidKey(response)) useConnection.getState().mark('Invalid');
        set((state) => ({
          python: {
            ...state.python,
            lastRunFailed: true,
            error: response.error ?? 'Python Scout could not complete this scan.',
          },
        }));
      } else {
        const savedAt = Date.now();
        useConnection.getState().mark('Connected');
        useResearch.getState().setLastPythonScout({
          topic: target,
          since: params.since,
          length: params.length,
          sort: params.sort,
          maxResults: params.maxResults,
          response,
          savedAt,
        });
        set((state) => ({
          python: {
            ...state.python,
            lastRunFailed: false,
            error: '',
          },
        }));
      }
    } catch (err) {
      if (pythonScanToken !== token || controller.signal.aborted) {
        return;
      }
      set((state) => ({
        python: {
          ...state.python,
          lastRunFailed: true,
          error: err instanceof Error ? err.message : 'Python Scout could not complete this scan.',
        },
      }));
    } finally {
      releaseQuotaReservation('search', 1, quotaDay);
      releaseQuotaReservation('details', reservedGeneralUnits, quotaDay);
      if (pythonController === controller) {
        pythonController = null;
      }
      if (pythonScanToken === token || pythonController === null) {
        set((state) => ({
          python: {
            ...state.python,
            active: false,
            cancelling: false,
            keyRevision: null,
          },
        }));
      }
    }
  },
}));
