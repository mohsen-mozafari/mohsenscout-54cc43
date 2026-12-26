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
  radarQuery?: string;
  pythonTopic?: string;
  pythonEnabled?: boolean;
  channels?: string;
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
  };
}

interface PipelineRuntimeStore {
  byProject: Record<string, PipelineProjectRuntime>;
  patchProject: (
    projectId: string,
    patch:
      | Partial<PipelineProjectRuntime>
      | ((prev: PipelineProjectRuntime) => Partial<PipelineProjectRuntime>),
  ) => void;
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

export const usePipelineRuntime = create<PipelineRuntimeStore>((set) => ({
  byProject: {},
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
    // Invalidate token BEFORE aborting so async AbortError handlers never save ghost sessions after deleteProject.
    activeRunTokens.delete(projectId);
    const controller = activeControllers.get(projectId);
    activeControllers.delete(projectId);
    controller?.abort();
    set((state) => {
      if (!(projectId in state.byProject)) return state;
      const next = { ...state.byProject };
      delete next[projectId];
      return { byProject: next };
    });
  },
}));

export function getPipelineRuntime(projectId: string): PipelineProjectRuntime {
  return usePipelineRuntime.getState().byProject[projectId] ?? EMPTY_PIPELINE_RUNTIME;
}

export function isPipelineRunActive(projectId: string): boolean {
  return activeControllers.has(projectId);
}

export function cancelPipelineRun(projectId: string): boolean {
  const controller = activeControllers.get(projectId);
  if (!controller) return false;
  controller.abort();
  return true;
}

/**
 * Starts a background 4-engine research run tied to `projectId` (NOT to component mount lifecycle).
 * Switching tabs, pushing/popping routes, or switching between projects will NEVER abort or lose progress.
 */
export async function startPipelineBackgroundTask(params: {
  projectId: string;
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
  activeControllers.set(projectId, controller);
  activeRunTokens.set(projectId, runToken);

  const patch = usePipelineRuntime.getState().patchProject;
  patch(projectId, {
    busy: true,
    startedAt: Date.now(),
    progress: params.initialProgress,
    errorMsg: '',
    noticeMsg: '',
  });
  params.onSaveSession(params.runningSession);

  try {
    const result = await params.execute({
      signal: controller.signal,
      onProgress: (p) => {
        if (activeRunTokens.get(projectId) !== runToken || controller.signal.aborted) return;
        patch(projectId, { progress: p });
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
