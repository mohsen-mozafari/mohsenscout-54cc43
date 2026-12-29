import { create } from 'zustand';

import type {
  EngineId,
  ExternalResearchSession,
  ExternalScriptAuditResult,
  ResearchEngineProgress,
  ResearchImportDiffReport,
} from './research-types';
import type { PickTextFileCandidate } from './text-file-io';

export type ImportStage = 'discovery' | 'curation' | 'followup';

export interface DraftPlanEditState {
  syncKey: string;
  ytQuery?: string;
  ytCount?: string;
  radarQuery?: string;
  radarCount?: string;
  pythonTopic?: string;
  pythonEnabled?: boolean;
  pythonMaxResults?: string;
  channels?: string;
  channelMaxTargets?: string;
  channelMaxVideos?: string;
}

export interface PickedFileMeta {
  name: string;
  bytes: number;
}

export interface ScriptAuditPackageMeta {
  requestId: string;
  acceptedRequestIds: string[];
  fileName: string;
  fingerprint: string;
  scriptContentHash?: string;
  requestHashes?: Record<string, string>;
}

export interface ExternalScriptAuditState {
  result: ExternalScriptAuditResult | null;
  error: string;
  notice: string;
}

export interface PipelineProjectRuntime {
  busy: boolean;
  progress: ResearchEngineProgress | null;
  startedAt: number | null;
  lastCompletedAt: number | null;
  errorMsg: string;
  noticeMsg: string;
  manualStep: 1 | 2 | 3 | 4 | null;
  activeImportStage: ImportStage | null;
  importDrafts: Record<ImportStage, string>;
  lastPickedFiles: Partial<Record<ImportStage, PickedFileMeta>>;
  safCandidates: {
    stage: ImportStage;
    items: PickTextFileCandidate[];
  } | null;
  planOpen: boolean;
  auditOpen: boolean;
  overrideOpen: boolean;
  overrideReasonDraft: string;
  showAllSteps: boolean;
  draftPlanEdit: DraftPlanEditState | null;
  lastValidationErrors: Partial<Record<ImportStage, string>>;
  lastImportDiff: ResearchImportDiffReport | null;
  scriptCheckInput: string;
  cosyPairInput: string;
  showCosyPairInput: boolean;
  useRawAuditInput: boolean;
  scriptAuditPackageMeta: ScriptAuditPackageMeta | null;
  externalScriptAudit: ExternalScriptAuditState | null;
  scriptAuditImportOpen: boolean;
  scriptAuditImportDraft: string;
  phase1ImportOpen: boolean;
  phase1RawInput: string;
  phase1ImportNotice: string;
}

export const EMPTY_PIPELINE_RUNTIME: PipelineProjectRuntime = {
  busy: false,
  progress: null,
  startedAt: null,
  lastCompletedAt: null,
  errorMsg: '',
  noticeMsg: '',
  manualStep: null,
  activeImportStage: null,
  importDrafts: {
    discovery: '',
    curation: '',
    followup: '',
  },
  lastPickedFiles: {},
  safCandidates: null,
  planOpen: false,
  auditOpen: false,
  overrideOpen: false,
  overrideReasonDraft: '',
  showAllSteps: false,
  draftPlanEdit: null,
  lastValidationErrors: {},
  lastImportDiff: null,
  scriptCheckInput: '',
  cosyPairInput: '',
  showCosyPairInput: false,
  useRawAuditInput: false,
  scriptAuditPackageMeta: null,
  externalScriptAudit: null,
  scriptAuditImportOpen: false,
  scriptAuditImportDraft: '',
  phase1ImportOpen: false,
  phase1RawInput: '',
  phase1ImportNotice: '',
};

function cloneDefaultRuntime(): PipelineProjectRuntime {
  return {
    ...EMPTY_PIPELINE_RUNTIME,
    importDrafts: { discovery: '', curation: '', followup: '' },
    lastPickedFiles: {},
    lastValidationErrors: {},
    lastImportDiff: null,
    scriptAuditPackageMeta: null,
    externalScriptAudit: null,
    phase1ImportOpen: false,
    phase1RawInput: '',
    phase1ImportNotice: '',
  };
}

export type StudioAsyncTaskKind =
  | 'research_pipeline'
  | 'discovery_export'
  | 'curation_export'
  | 'followup_export'
  | 'file_import'
  | 'script_audit_export'
  | 'script_audit_import'
  | 'manual_translate';

export type SharedResourceKey = 'python_scout' | 'file_picker';

export interface ActivePipelineRunInfo {
  projectId: string;
  topic: string;
  startedAt: number;
  status: 'running' | 'queued' | 'cancelling';
  queuePosition?: number;
  completedCount: number;
  totalCount: number;
  engineId?: ResearchEngineProgress['engineId'];
  messageFa: string;
  targetEngines?: EngineId[];
}

export interface StudioAsyncTaskState {
  id: string;
  projectId: string;
  kind: StudioAsyncTaskKind;
  labelFa: string;
  detailFa?: string;
  status: 'running' | 'queued' | 'cancelling';
  queuePosition?: number;
  startedAt: number;
}

interface PipelineRuntimeStore {
  byProject: Record<string, PipelineProjectRuntime>;
  activeRunsByProject: Record<string, ActivePipelineRunInfo>;
  tasksByProject: Record<string, Record<string, StudioAsyncTaskState>>;
  patchProject: (
    projectId: string,
    patch:
      | Partial<PipelineProjectRuntime>
      | ((prev: PipelineProjectRuntime) => Partial<PipelineProjectRuntime>),
  ) => void;
  setActiveRun: (projectId: string, info: ActivePipelineRunInfo | null) => void;
  patchActiveRun: (projectId: string, patch: Partial<ActivePipelineRunInfo>) => void;
  setProjectTask: (projectId: string, task: StudioAsyncTaskState) => void;
  removeProjectTask: (projectId: string, taskId: string) => void;
  setImportDraft: (projectId: string, stage: ImportStage, value: string) => void;
  setLastPickedFile: (projectId: string, stage: ImportStage, meta: PickedFileMeta | null) => void;
  setLastValidationError: (projectId: string, stage: ImportStage, error: string | null) => void;
  clearProjectMessages: (projectId: string) => void;
  resetProjectRuntime: (projectId: string) => void;
}

// Module-level AbortControllers survive component unmounts & tab switches.
// Runs are ONLY aborted when the user explicitly triggers cancelPipelineRun(projectId).
const activeControllers = new Map<string, AbortController>();
const activeRunTokens = new Map<string, number>();
let runTokenCounter = 0;

// Concurrent sub-task dedupe & epoch tokens so resetProjectRuntime cleanly invalidates stale tasks.
const projectResetEpochs = new Map<string, number>();
const inFlightProjectTaskKeys = new Set<string>();
let taskIdCounter = 0;

// FIFO shared-resource concurrency queues (e.g. Android single-thread Chaquopy Python interpreter & SAF file picker).
interface ResourceQueueWaiter {
  resolve: (release: () => void) => void;
  reject: (err: Error) => void;
  signal?: AbortSignal;
  onQueueChange?: (position: number | null) => void;
  onAbort?: () => void;
  settled: boolean;
}

interface ResourceQueueState {
  busy: boolean;
  waiters: ResourceQueueWaiter[];
}

const sharedResourceQueues = new Map<SharedResourceKey, ResourceQueueState>();

function getResourceQueueState(resourceKey: SharedResourceKey): ResourceQueueState {
  let state = sharedResourceQueues.get(resourceKey);
  if (!state) {
    state = { busy: false, waiters: [] };
    sharedResourceQueues.set(resourceKey, state);
  }
  return state;
}

function notifyQueuePositions(state: ResourceQueueState): void {
  state.waiters.forEach((waiter, index) => {
    try {
      waiter.onQueueChange?.(index + 1);
    } catch {
      // ignore listener errors
    }
  });
}

function createAbortError(message = 'Aborted'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

function createReleaseFn(resourceKey: SharedResourceKey): () => void {
  let released = false;
  return () => {
    if (released) return;
    released = true;
    const state = getResourceQueueState(resourceKey);
    while (state.waiters.length > 0) {
      const next = state.waiters.shift();
      if (!next || next.settled) continue;
      if (next.signal?.aborted) {
        next.settled = true;
        if (next.onAbort && next.signal) {
          next.signal.removeEventListener('abort', next.onAbort);
        }
        next.reject(createAbortError('عملیات در صف لغو شد.'));
        continue;
      }
      next.settled = true;
      if (next.onAbort && next.signal) {
        next.signal.removeEventListener('abort', next.onAbort);
      }
      notifyQueuePositions(state);
      try {
        next.onQueueChange?.(null);
      } catch {
        // ignore listener errors
      }
      next.resolve(createReleaseFn(resourceKey));
      return;
    }
    state.busy = false;
    notifyQueuePositions(state);
  };
}

/**
 * Serializes access to a single-concurrency shared resource (like Android's Chaquopy Python
 * runtime or the native file picker) using a strict FIFO queue. Pure JS/network operations
 * continue running in parallel across projects.
 */
export function acquireSharedResourceSlot(
  resourceKey: SharedResourceKey,
  signal?: AbortSignal,
  onQueueChange?: (position: number | null) => void,
): Promise<() => void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError('عملیات لغو شد.'));
  }
  const state = getResourceQueueState(resourceKey);
  if (!state.busy) {
    state.busy = true;
    try {
      onQueueChange?.(null);
    } catch {
      // ignore listener errors
    }
    return Promise.resolve(createReleaseFn(resourceKey));
  }

  return new Promise<() => void>((resolve, reject) => {
    const waiter: ResourceQueueWaiter = {
      resolve,
      reject,
      signal,
      onQueueChange,
      settled: false,
    };
    if (signal) {
      waiter.onAbort = () => {
        if (waiter.settled) return;
        waiter.settled = true;
        const idx = state.waiters.indexOf(waiter);
        if (idx >= 0) {
          state.waiters.splice(idx, 1);
          notifyQueuePositions(state);
        }
        try {
          waiter.onQueueChange?.(null);
        } catch {
          // ignore listener errors
        }
        reject(createAbortError('عملیات در صف لغو شد.'));
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    }
    state.waiters.push(waiter);
    notifyQueuePositions(state);
  });
}

export const usePipelineRuntime = create<PipelineRuntimeStore>((set) => ({
  byProject: {},
  activeRunsByProject: {},
  tasksByProject: {},
  patchProject: (projectId, patch) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? cloneDefaultRuntime();
      const nextPatch = typeof patch === 'function' ? patch(prev) : patch;
      return {
        byProject: {
          ...state.byProject,
          [projectId]: {
            ...prev,
            ...nextPatch,
          },
        },
      };
    });
  },
  setActiveRun: (projectId, info) => {
    set((state) => {
      if (!info) {
        if (!(projectId in state.activeRunsByProject)) return state;
        const next = { ...state.activeRunsByProject };
        delete next[projectId];
        return { activeRunsByProject: next };
      }
      return {
        activeRunsByProject: {
          ...state.activeRunsByProject,
          [projectId]: info,
        },
      };
    });
  },
  patchActiveRun: (projectId, patch) => {
    set((state) => {
      const prev = state.activeRunsByProject[projectId];
      if (!prev) return state;
      return {
        activeRunsByProject: {
          ...state.activeRunsByProject,
          [projectId]: {
            ...prev,
            ...patch,
          },
        },
      };
    });
  },
  setProjectTask: (projectId, task) => {
    set((state) => {
      const prevGroup = state.tasksByProject[projectId] ?? {};
      return {
        tasksByProject: {
          ...state.tasksByProject,
          [projectId]: {
            ...prevGroup,
            [task.id]: task,
          },
        },
      };
    });
  },
  removeProjectTask: (projectId, taskId) => {
    set((state) => {
      const prevGroup = state.tasksByProject[projectId];
      if (!prevGroup || !(taskId in prevGroup)) return state;
      const nextGroup = { ...prevGroup };
      delete nextGroup[taskId];
      const nextAll = { ...state.tasksByProject };
      if (Object.keys(nextGroup).length === 0) {
        delete nextAll[projectId];
      } else {
        nextAll[projectId] = nextGroup;
      }
      return { tasksByProject: nextAll };
    });
  },
  setImportDraft: (projectId, stage, value) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? cloneDefaultRuntime();
      return {
        byProject: {
          ...state.byProject,
          [projectId]: {
            ...prev,
            importDrafts: {
              ...prev.importDrafts,
              [stage]: value,
            },
          },
        },
      };
    });
  },
  setLastPickedFile: (projectId, stage, meta) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? cloneDefaultRuntime();
      const nextFiles = { ...prev.lastPickedFiles };
      if (meta) {
        nextFiles[stage] = meta;
      } else {
        delete nextFiles[stage];
      }
      return {
        byProject: {
          ...state.byProject,
          [projectId]: {
            ...prev,
            lastPickedFiles: nextFiles,
          },
        },
      };
    });
  },
  setLastValidationError: (projectId, stage, error) => {
    set((state) => {
      const prev = state.byProject[projectId] ?? cloneDefaultRuntime();
      const nextErrors = { ...prev.lastValidationErrors };
      if (error && error.trim()) {
        nextErrors[stage] = error.trim();
      } else {
        delete nextErrors[stage];
      }
      return {
        byProject: {
          ...state.byProject,
          [projectId]: {
            ...prev,
            lastValidationErrors: nextErrors,
          },
        },
      };
    });
  },
  clearProjectMessages: (projectId) => {
    set((state) => {
      const prev = state.byProject[projectId];
      if (!prev) return state;
      if (!prev.errorMsg && !prev.noticeMsg) return state;
      return {
        byProject: {
          ...state.byProject,
          [projectId]: {
            ...prev,
            errorMsg: '',
            noticeMsg: '',
          },
        },
      };
    });
  },
  resetProjectRuntime: (projectId) => {
    // Bump epoch & invalidate token BEFORE aborting so async handlers never save ghost state after deleteProject.
    projectResetEpochs.set(projectId, (projectResetEpochs.get(projectId) ?? 0) + 1);
    activeRunTokens.delete(projectId);
    const controller = activeControllers.get(projectId);
    activeControllers.delete(projectId);
    controller?.abort();
    const taskPrefix = `${projectId}::`;
    for (const key of Array.from(inFlightProjectTaskKeys)) {
      if (key.startsWith(taskPrefix)) {
        inFlightProjectTaskKeys.delete(key);
      }
    }
    set((state) => {
      const hasRuntime = projectId in state.byProject;
      const hasActive = projectId in state.activeRunsByProject;
      const hasTasks = projectId in state.tasksByProject;
      if (!hasRuntime && !hasActive && !hasTasks) return state;
      const nextByProject = hasRuntime ? { ...state.byProject } : state.byProject;
      const nextActive = hasActive ? { ...state.activeRunsByProject } : state.activeRunsByProject;
      const nextTasks = hasTasks ? { ...state.tasksByProject } : state.tasksByProject;
      if (hasRuntime) delete nextByProject[projectId];
      if (hasActive) delete nextActive[projectId];
      if (hasTasks) delete nextTasks[projectId];
      return {
        byProject: nextByProject,
        activeRunsByProject: nextActive,
        tasksByProject: nextTasks,
      };
    });
  },
}));

export const EMPTY_PROJECT_TASKS: Record<string, StudioAsyncTaskState> = {};

export function getPipelineRuntime(projectId: string): PipelineProjectRuntime {
  return usePipelineRuntime.getState().byProject[projectId] ?? EMPTY_PIPELINE_RUNTIME;
}

export function isPipelineRunActive(projectId: string): boolean {
  return activeControllers.has(projectId);
}

export function getActivePipelineRunIds(): string[] {
  return Array.from(activeControllers.keys());
}

export function getActivePipelineRunCount(): number {
  return activeControllers.size;
}

export function getProjectActiveTasks(projectId: string): StudioAsyncTaskState[] {
  const group = usePipelineRuntime.getState().tasksByProject[projectId];
  return group ? Object.values(group) : [];
}

export function cancelPipelineRun(projectId: string): boolean {
  const controller = activeControllers.get(projectId);
  if (!controller) return false;
  usePipelineRuntime.getState().patchActiveRun(projectId, {
    status: 'cancelling',
    queuePosition: undefined,
    messageFa: 'در حال لغو اجرای موتورها…',
  });
  controller.abort();
  return true;
}

export function cancelAllPipelineRuns(): number {
  let cancelled = 0;
  for (const projectId of Array.from(activeControllers.keys())) {
    if (cancelPipelineRun(projectId)) {
      cancelled += 1;
    }
  }
  return cancelled;
}

/**
 * Runs a concurrent async Studio/Research sub-task tied to `projectId` and `kind`.
 * Deduplicates identical `(projectId, kind)` calls while allowing different kinds
 * (and different projects) to execute simultaneously. Optionally serializes access
 * to shared native resources via `resourceKey`.
 */
export async function runStudioConcurrentTask<T>(params: {
  projectId: string;
  kind: StudioAsyncTaskKind;
  labelFa: string;
  detailFa?: string;
  resourceKey?: SharedResourceKey;
  signal?: AbortSignal;
  execute: () => Promise<T>;
}): Promise<{ ran: false; result: undefined } | { ran: true; result: T }> {
  const { projectId, kind, labelFa, detailFa, resourceKey, signal, execute } = params;
  const dedupeKey = `${projectId}::${kind}`;
  if (inFlightProjectTaskKeys.has(dedupeKey)) {
    return { ran: false, result: undefined };
  }

  const startEpoch = projectResetEpochs.get(projectId) ?? 0;
  inFlightProjectTaskKeys.add(dedupeKey);
  taskIdCounter += 1;
  const taskId = `${kind}-${taskIdCounter}`;
  const startedAt = Date.now();
  const store = usePipelineRuntime.getState();

  const isStale = () => (projectResetEpochs.get(projectId) ?? 0) !== startEpoch;

  store.setProjectTask(projectId, {
    id: taskId,
    projectId,
    kind,
    labelFa,
    detailFa,
    status: resourceKey ? 'queued' : 'running',
    startedAt,
  });

  let releaseSlot: (() => void) | null = null;
  try {
    if (resourceKey) {
      releaseSlot = await acquireSharedResourceSlot(resourceKey, signal, (position) => {
        if (isStale()) return;
        usePipelineRuntime.getState().setProjectTask(projectId, {
          id: taskId,
          projectId,
          kind,
          labelFa,
          detailFa,
          status: position === null ? 'running' : 'queued',
          queuePosition: position ?? undefined,
          startedAt,
        });
      });
    }
    if (isStale()) {
      return { ran: false, result: undefined };
    }
    const result = await execute();
    return { ran: true, result };
  } finally {
    releaseSlot?.();
    if (!isStale()) {
      inFlightProjectTaskKeys.delete(dedupeKey);
      usePipelineRuntime.getState().removeProjectTask(projectId, taskId);
    }
  }
}

/**
 * Starts a background 4-engine research run tied to `projectId` (NOT to component mount lifecycle).
 * Switching tabs, pushing/popping routes, or switching between projects will NEVER abort or lose progress.
 */
export async function startPipelineBackgroundTask(params: {
  projectId: string;
  topic?: string;
  targetEngines?: EngineId[];
  initialProgress: ResearchEngineProgress;
  runningSession: ExternalResearchSession;
  onSaveSession: (next: ExternalResearchSession) => void;
  execute: (args: {
    signal: AbortSignal;
    onProgress: (p: ResearchEngineProgress) => void;
  }) => Promise<{
    nextSession: ExternalResearchSession;
    noticeMsg: string;
  }>;
  onAbortSession: () => ExternalResearchSession;
  onFailureSession: () => ExternalResearchSession;
}): Promise<void> {
  const { projectId } = params;
  if (activeControllers.has(projectId)) return;

  const controller = new AbortController();
  runTokenCounter += 1;
  const runToken = runTokenCounter;
  const startedAt = Date.now();
  const topicLabel = params.topic?.trim() || params.runningSession.topic || 'پروژه تحقیقاتی';
  activeControllers.set(projectId, controller);
  activeRunTokens.set(projectId, runToken);

  const store = usePipelineRuntime.getState();
  const patch = store.patchProject;
  const pipelineTaskId = `research_pipeline-${runToken}`;

  patch(projectId, {
    busy: true,
    startedAt,
    progress: params.initialProgress,
    errorMsg: '',
    noticeMsg: '',
  });
  store.setActiveRun(projectId, {
    projectId,
    topic: topicLabel,
    startedAt,
    status: 'running',
    completedCount: params.initialProgress.completedCount,
    totalCount: params.initialProgress.totalCount,
    engineId: params.initialProgress.engineId,
    messageFa: params.initialProgress.messageFa,
    targetEngines: params.targetEngines,
  });
  store.setProjectTask(projectId, {
    id: pipelineTaskId,
    projectId,
    kind: 'research_pipeline',
    labelFa: 'اجرای موتورهای تحقیق',
    detailFa: params.initialProgress.messageFa,
    status: 'running',
    startedAt,
  });
  params.onSaveSession(params.runningSession);

  try {
    const result = await params.execute({
      signal: controller.signal,
      onProgress: (p) => {
        if (activeRunTokens.get(projectId) !== runToken || controller.signal.aborted) return;
        const isQueued = /در صف|منتظر/.test(p.messageFa);
        patch(projectId, { progress: p });
        usePipelineRuntime.getState().patchActiveRun(projectId, {
          status: isQueued ? 'queued' : 'running',
          completedCount: p.completedCount,
          totalCount: p.totalCount,
          engineId: p.engineId,
          messageFa: p.messageFa,
        });
        usePipelineRuntime.getState().setProjectTask(projectId, {
          id: pipelineTaskId,
          projectId,
          kind: 'research_pipeline',
          labelFa: 'اجرای موتورهای تحقیق',
          detailFa: p.messageFa,
          status: isQueued ? 'queued' : 'running',
          startedAt,
        });
      },
    });
    if (activeRunTokens.get(projectId) !== runToken || controller.signal.aborted) return;
    params.onSaveSession(result.nextSession);
    patch(projectId, {
      busy: false,
      progress: null,
      lastCompletedAt: Date.now(),
      manualStep: null,
      noticeMsg: result.noticeMsg,
      errorMsg: '',
    });
  } catch (err) {
    if (activeRunTokens.get(projectId) !== runToken) return;
    if (err instanceof Error && err.name === 'AbortError') {
      params.onSaveSession(params.onAbortSession());
      patch(projectId, {
        busy: false,
        progress: null,
        noticeMsg: 'اجرای موتورها لغو شد.',
        errorMsg: '',
      });
      return;
    }
    params.onSaveSession(params.onFailureSession());
    patch(projectId, {
      busy: false,
      progress: null,
      errorMsg: err instanceof Error ? err.message : 'اجرای موتورهای محلی ناموفق بود.',
    });
  } finally {
    if (activeRunTokens.get(projectId) === runToken) {
      activeControllers.delete(projectId);
      activeRunTokens.delete(projectId);
      const latest = usePipelineRuntime.getState();
      latest.setActiveRun(projectId, null);
      latest.removeProjectTask(projectId, pipelineTaskId);
    }
  }
}

export function formatEngineIdListFa(engines: readonly EngineId[]): string {
  const labels: Record<EngineId, string> = {
    youtubeSearch: 'YouTube Search',
    opportunityRadar: 'Opportunity Radar',
    pythonScout: 'Python Scout',
    channelAnalyzer: 'Channel Analyzer',
  };
  return engines.map((e) => labels[e] ?? e).join('، ');
}
