import * as Clipboard from 'expo-clipboard';
import { FastPressable } from '@/components/scout/FastPressable';
import {
  AlertCircle,
  AlertTriangle,
  Brain,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Copy,
  Download,
  FileUp,
  Lock,
  Play,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  I18nManager,
  Platform,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {
  BufferedTextInput,
  flushRegisteredInputs,
  useBufferedDraftValue,
} from '@/components/scout/BufferedTextInput';
import { Action, displayFaText, ErrorBanner } from '@/components/scout/DeskUI';
import {
  type CosyVoiceInstructionCode,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from '@/lib/scout/channel-blueprint';
import { getKey } from '@/lib/scout/connection';
import {
  hasValidEnglishSearchQuery,
  validateAndImportCurationResponse,
  validateAndImportDiscoveryResponse,
  validateAndImportFollowupResponse,
} from '@/lib/scout/external-research-import';
import {
  buildCurationRequestPackage,
  buildDiscoveryRequestPackage,
  buildFollowupRequestPackage,
  computeNextFollowupRoundIndex,
  computeResearchIdentityFingerprintFromPrefs,
  type CreatorSeedReference,
} from '@/lib/scout/external-research-package';
import {
  buildIsolatedTargetBaseSession,
  derivePipelineStepperState,
  fingerprintMatches,
  verifyFollowupRerunAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
  verifyStage1SettingsGate,
  verifyStage4Authorization,
} from '@/lib/scout/pipeline-guard';
import {
  assessWorkspaceBrainState,
  buildTopicSemanticProfile,
  type WorkspaceBrainAssessment,
} from '@/lib/scout/research-brain';
import {
  buildExternalAiRepairPrompt,
  evaluateEpistemicHealth,
} from '@/lib/scout/research-brain-agent';
import {
  buildClaimEvidenceMatrix,
  buildCrossEpisodeMemory,
  buildNegativeConstraintsFromAudit,
  clusterHookAndCommentGaps,
  computeResearchImportDiff,
} from '@/lib/scout/research-intelligence';
import {
  evaluateLocalCompletenessGate,
  runFourLocalEnginesFromPlan,
} from '@/lib/scout/research-coordinator';
import { useResearch } from '@/lib/scout/research-store';
import type {
  EngineExecutionPlan,
  EngineExecutionStatus,
  EngineId,
  EngineRunStatus,
  ExternalResearchSession,
  LocalCompletenessGateResult,
  ManualPipelineWorkflowState,
  ProjectStudioPrefs,
  ResearchImportRecord,
  ResearchPackageMetadata,
  ResearchSessionCounts,
} from '@/lib/scout/research-types';
import {
  canonicalizeWebUrl,
  mergeGapProgress,
  resolveTargetYouTubeDuration,
} from '@/lib/scout/research-quality-helpers';
import {
  cancelPipelineRun,
  EMPTY_PIPELINE_RUNTIME,
  runStudioConcurrentTask,
  startPipelineBackgroundTask,
  usePipelineRuntime,
  type ImportStage,
} from '@/lib/scout/pipeline-runtime-store';
import {
  exportUtf8TextFile,
  pickUtf8TextFile,
  readAndroidSafTextFile,
  type PickTextFileCandidate,
} from '@/lib/scout/text-file-io';
import { faFont, type ScoutPalette } from '@/lib/scout/theme';
import { createThemedStyles, useScoutPalette, useThemeMode } from '@/lib/scout/use-theme';

function pickLongerText(nextVal?: string, prevVal?: string): string | undefined {
  const nextClean = (nextVal ?? '').trim();
  const prevClean = (prevVal ?? '').trim();
  return nextClean.length > prevClean.length ? nextClean : prevClean || undefined;
}

export interface ManualResearchPipelineCardProps {
  projectId: string;
  projectName: string;
  projectDescription: string;
  prefs: ProjectStudioPrefs;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  selectedCosyCodes: CosyVoiceInstructionCode[];
  creatorSeedReferences?: readonly CreatorSeedReference[];
  session: ExternalResearchSession | null;
  brainAssessment?: WorkspaceBrainAssessment;
  completenessGate?: LocalCompletenessGateResult | null;
  onSaveSession: (session: ExternalResearchSession) => void;
  onOpenSettings?: () => void;
  onClearNotice?: () => void;
}

function clampInt(raw: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.max(min, Math.min(max, parsed));
}

function buildDefaultPlan(
  topic: string,
  prefs: ProjectStudioPrefs,
  _isAndroid: boolean,
): EngineExecutionPlan {
  const duration = resolveTargetYouTubeDuration(prefs.mode ?? 'long', prefs.longLength);
  // Keep semantic profile strictly for read-only coherence display — NEVER invent offline search queries!
  const semantic = buildTopicSemanticProfile(topic);
  return {
    source: 'local_default',
    rationaleFa:
      semantic.mappedConcepts.length > 0
        ? `بدون کوئری آفلاین — موتورها فقط با پاسخ معتبر مرحله ۱ (AI خارجی) اجرا می‌شوند. (برچسب معنایی پروژه: ${semantic.mappedConcepts.slice(0, 3).join('، ')})`
        : 'بدون کوئری آفلاین — موتورها فقط پس از Import پاسخ معتبر مرحله ۱ (AI خارجی) اجرا می‌شوند.',
    executionSource: 'local_default',
    youtubeSearch: {
      query: '',
      order: 'relevance',
      duration,
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: '',
      order: 'viewCount',
      duration,
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: false,
      topic: '',
      since: 'year',
      length: duration,
      sort: 'breakout',
      maxResults: 30,
    },
    channelAnalyzerTargets: [],
    videoIntelEnabled: true,
    videoIntelMaxVideos: 3,
    externalWebResearchQueries: [],
  };
}

function computeCounts(session: {
  snapshot?: ExternalResearchSession['researchSnapshot'];
  audit: ExternalResearchSession['audit'];
  externalSources: ExternalResearchSession['externalSources'];
  invalidRefsRejected?: number;
  executionLog?: ExternalResearchSession['executionLog'];
}): ResearchSessionCounts {
  const ytRaw = session.snapshot?.youtubeSearch.records.length ?? 0;
  const radRaw = session.snapshot?.opportunityRadar.records.length ?? 0;
  const pyRaw = session.snapshot?.pythonScout.records.length ?? 0;
  const chRaw = session.snapshot?.channelAnalyzer.channels.length ?? 0;

  const ytAcc = session.audit.acceptedVideos.filter((v) => v.tab === 'youtubeSearch').length;
  const radAcc = session.audit.acceptedVideos.filter((v) => v.tab === 'opportunityRadar').length;
  const pyAcc = session.audit.acceptedVideos.filter((v) => v.tab === 'pythonScout').length;
  const chAcc = session.audit.acceptedChannels.length;
  const logs = session.executionLog ?? [];
  const cachedRuns = logs.filter((l) => l.fromCache).length;
  const failedRuns = logs.filter((l) => l.status === 'failed').length;

  return {
    youtubeRaw: ytRaw,
    youtubeAccepted: ytAcc,
    radarRaw: radRaw,
    radarAccepted: radAcc,
    pythonRaw: pyRaw,
    pythonAccepted: pyAcc,
    channelsRaw: chRaw,
    channelsAccepted: chAcc,
    webSources: session.audit.webFindings.length,
    externalSourcesAccepted: session.externalSources.length,
    invalidRefsRejected: session.invalidRefsRejected ?? 0,
    localRuns: logs.length,
    cachedRuns,
    failedRuns,
  };
}

function findLatestPackage(
  session: ExternalResearchSession | null | undefined,
  stage: ResearchPackageMetadata['stage'],
): ResearchPackageMetadata | undefined {
  const list = session?.packages ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    if (list[i].stage === stage) return list[i];
  }
  return undefined;
}

function resolveReusableRequestId(
  session: ExternalResearchSession | null | undefined,
  stage: ResearchPackageMetadata['stage'],
  roundIndex: number,
  fingerprint: string,
): string | undefined {
  const list = session?.packages ?? [];
  const imports = session?.imports ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const pkg = list[i];
    if (pkg.stage !== stage || pkg.roundIndex !== roundIndex) continue;
    const pkgFp = pkg.researchFingerprint ?? pkg.projectFingerprint;
    if (pkgFp !== fingerprint) continue;
    const alreadyImported = imports.some((imp) => imp.valid && imp.requestId === pkg.requestId);
    if (!alreadyImported) return pkg.requestId;
  }
  return undefined;
}

function collectAcceptedRequestIds(
  session: ExternalResearchSession | null | undefined,
  stage: ResearchPackageMetadata['stage'],
  roundIndex: number,
  fingerprint: string,
): string[] {
  const ids: string[] = [];
  for (const pkg of session?.packages ?? []) {
    if (pkg.stage !== stage || pkg.roundIndex !== roundIndex) continue;
    const pkgFp = pkg.researchFingerprint ?? pkg.projectFingerprint;
    if (pkgFp !== fingerprint) continue;
    if (!ids.includes(pkg.requestId)) ids.push(pkg.requestId);
  }
  return ids;
}

function appendPackageIfNew(
  existing: ResearchPackageMetadata[] | undefined,
  meta: ResearchPackageMetadata,
): ResearchPackageMetadata[] {
  const list = existing ?? [];
  if (list.some((p) => p.requestId === meta.requestId)) return list;
  return [...list, meta];
}

function statusBadgeLabel(status: EngineExecutionStatus | EngineRunStatus | undefined): string {
  switch (status) {
    case 'ok':
    case 'complete':
      return 'OK';
    case 'empty':
      return 'خالی';
    case 'failed':
      return 'خطا';
    case 'unavailable':
      return 'ناموجود';
    case 'running':
      return 'در حال اجرا';
    case 'pending':
      return 'در انتظار';
    case 'skipped':
    default:
      return 'ردشده';
  }
}

function workflowLabelFa(state: ManualPipelineWorkflowState): string {
  switch (state) {
    case 'discovery_package_ready':
      return 'منتظر پاسخ مرحله ۱';
    case 'discovery_response_validated':
      return 'پلان آماده اجرا';
    case 'local_research_running':
      return 'در حال اجرای موتورها';
    case 'local_research_partial':
      return 'اجرای جزئی موتورها';
    case 'local_research_complete':
      return 'داده ۴ موتور آماده';
    case 'curation_package_ready':
      return 'منتظر پاسخ مرحله ۳ (Stage B)';
    case 'curation_response_validated':
      return 'ممیزی مرحله ۳ ثبت شد';
    case 'followup_package_ready':
      return 'منتظر پاسخ پیگیری';
    case 'ready_for_prompt':
      return 'پرامپت نهایی آماده';
    case 'idle':
    default:
      return 'آماده شروع';
  }
}

function isSnapshotQuotaLimited(snapData?: ExternalResearchSession['researchSnapshot']): boolean {
  if (!snapData) return false;
  const errText = [
    snapData.youtubeSearch.error,
    snapData.opportunityRadar.error,
    snapData.pythonScout.error,
    ...snapData.channelAnalyzer.errors,
  ]
    .filter(Boolean)
    .join(' ');
  return /quota|resource exhausted|limit exceeded|403/i.test(errText);
}

function patchRuntimeFor(
  targetProjectId: string,
  patch:
    | Partial<typeof EMPTY_PIPELINE_RUNTIME>
    | ((prev: typeof EMPTY_PIPELINE_RUNTIME) => Partial<typeof EMPTY_PIPELINE_RUNTIME>),
) {
  usePipelineRuntime.getState().patchProject(targetProjectId, patch);
}

function unionStringArrays(prevArr?: string[], nextArr?: string[]): string[] {
  return Array.from(new Set([...(prevArr ?? []), ...(nextArr ?? [])]));
}

export const ManualResearchPipelineCard = memo(function ManualResearchPipelineCard({
  projectId,
  projectName,
  projectDescription,
  prefs,
  resolvedPillar,
  resolvedNarrativeMode,
  selectedCosyCodes,
  creatorSeedReferences,
  session,
  brainAssessment: brainAssessmentProp,
  completenessGate: completenessGateProp,
  onSaveSession,
  onOpenSettings,
  onClearNotice,
}: ManualResearchPipelineCardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const isAndroid = Platform.OS === 'android';

  const topic = projectName.trim();
  const brief = projectDescription.trim();
  const fingerprint = useMemo(
    () =>
      computeResearchIdentityFingerprintFromPrefs({
        projectId,
        topic,
        brief,
        prefs,
      }),
    [projectId, topic, brief, prefs],
  );

  const [hasYtKey, setHasYtKey] = useState(true);
  const [brainDetailsOpen, setBrainDetailsOpen] = useState(false);
  const [secondaryAnalyticsReady, setSecondaryAnalyticsReady] = useState(false);
  const inputFlushRegistryRef = useRef(new Set<() => void>());

  useEffect(() => {
    const timer = setTimeout(() => {
      setSecondaryAnalyticsReady(true);
    }, 120);
    return () => clearTimeout(timer);
  }, []);

  const otherSessionsSignature = useResearch((s) =>
    Object.entries(s.researchSessionsByProject)
      .filter(([pid, sess]) => pid !== projectId && Boolean(sess?.topic?.trim()))
      .map(([pid, sess]) => {
        const titles = (sess?.audit?.episodeBrief?.recommendedTitles ?? [])
          .slice(0, 3)
          .join('\u0002');
        const angle = sess?.audit?.episodeBrief?.unfairAdvantageAngle ?? '';
        const channels = (sess?.audit?.acceptedChannels ?? [])
          .map((ch) => ch.title?.trim() || ch.channelId?.trim() || '')
          .filter(Boolean)
          .join('\u0002');
        const urls = (sess?.externalSources ?? [])
          .map((src) => src.url?.trim() || '')
          .filter(Boolean)
          .join('\u0002');
        return `${pid}\u0001${sess?.topic ?? ''}\u0001${titles}\u0001${angle}\u0001${channels}\u0001${urls}`;
      })
      .join('\u0003'),
  );
  const computeCrossEpisodeMemory = useCallback(() => {
    const reconstructed: Record<string, ExternalResearchSession> = {};
    if (otherSessionsSignature) {
      for (const entry of otherSessionsSignature.split('\u0003')) {
        const [pid, epTopic = '', titlesRaw = '', angle = '', channelsRaw = '', urlsRaw = ''] =
          entry.split('\u0001');
        if (!pid || !epTopic) continue;
        reconstructed[pid] = {
          topic: epTopic,
          workflowState: 'idle',
          resolvedPillar,
          resolvedNarrativeMode,
          selectedCosyCodes,
          roundsCompleted: 0,
          sufficiencyMet: false,
          sufficiencyStatus: 'incomplete',
          sufficiencyReason: '',
          projectFingerprint: '',
          plan: {
            source: 'external_ai_validated',
            rationaleFa: '',
            youtubeSearch: {
              query: '',
              order: 'relevance',
              duration: 'any',
              days: 30,
              count: 10,
              language: 'en',
              region: '',
            },
            opportunityRadar: {
              query: '',
              order: 'relevance',
              duration: 'any',
              days: 30,
              count: 10,
              language: 'en',
              region: '',
            },
            pythonScout: {
              enabled: false,
              topic: '',
              since: 'any',
              length: 'any',
              sort: 'breakout',
              maxResults: 10,
            },
            channelAnalyzerTargets: [],
          },
          audit: {
            acceptedVideos: [],
            acceptedChannels: channelsRaw
              ? channelsRaw.split('\u0002').map((ch) => ({
                  input: ch,
                  channelId: ch,
                  title: ch,
                  subscribers: null,
                  medianViews: null,
                  uploadsPerMonth: null,
                  topOutliers: [],
                  winningTitleWords: [],
                  reason: '',
                }))
              : [],
            rejectedItems: [],
            webFindings: [],
            qualityPassed: false,
            refinementNeeded: false,
            completenessNoteFa: '',
            episodeBrief: {
              unfairAdvantageAngle: angle,
              keyPhysicalMechanisms: [],
              commonMisconceptions: [],
              openQuestions: [],
              recommendedTitles: titlesRaw ? titlesRaw.split('\u0002') : [],
              recommendedHooks: [],
              seoPrimaryKeywords: [],
              disambiguatedSearchQueries: [],
              persianSummaryFa: '',
            },
          },
          externalSources: urlsRaw
            ? urlsRaw.split('\u0002').map((url) => ({
                title: url,
                url,
                sourceType: 'other',
              }))
            : [],
          searchQueries: [],
          counts: {
            youtubeRaw: 0,
            youtubeAccepted: 0,
            radarRaw: 0,
            radarAccepted: 0,
            pythonRaw: 0,
            pythonAccepted: 0,
            channelsRaw: 0,
            channelsAccepted: 0,
            webSources: 0,
            externalSourcesAccepted: 0,
            invalidRefsRejected: 0,
            localRuns: 0,
            cachedRuns: 0,
            failedRuns: 0,
          },
          warnings: [],
          completedAt: '',
        };
      }
    }
    return buildCrossEpisodeMemory({
      currentProjectId: projectId,
      currentTopic: topic,
      allSessions: reconstructed,
    });
  }, [
    projectId,
    topic,
    otherSessionsSignature,
    resolvedPillar,
    resolvedNarrativeMode,
    selectedCosyCodes,
  ]);
  const shouldComputeSecondaryAnalytics =
    secondaryAnalyticsReady || brainDetailsOpen || Boolean(brainAssessmentProp?.topicDriftDetected);
  const crossEpisodeMemory = useMemo(
    () => (shouldComputeSecondaryAnalytics ? computeCrossEpisodeMemory() : null),
    [shouldComputeSecondaryAnalytics, computeCrossEpisodeMemory],
  );
  const claimMatrix = useMemo(
    () => (shouldComputeSecondaryAnalytics ? buildClaimEvidenceMatrix(session) : null),
    [shouldComputeSecondaryAnalytics, session],
  );
  const hookCommentClusters = useMemo(
    () =>
      shouldComputeSecondaryAnalytics ? clusterHookAndCommentGaps(session?.researchSnapshot) : null,
    [shouldComputeSecondaryAnalytics, session?.researchSnapshot],
  );
  const epistemicHealth = useMemo(
    () => (shouldComputeSecondaryAnalytics ? evaluateEpistemicHealth(session) : null),
    [shouldComputeSecondaryAnalytics, session],
  );

  const runtime = usePipelineRuntime((s) => s.byProject[projectId] ?? EMPTY_PIPELINE_RUNTIME);
  const otherActiveRunCount = usePipelineRuntime((s) => {
    let count = 0;
    for (const id of Object.keys(s.activeRunsByProject)) {
      if (id !== projectId) count += 1;
    }
    return count;
  });
  const {
    busy,
    progress,
    errorMsg,
    noticeMsg,
    activeImportStage,
    importDrafts,
    lastPickedFiles,
    safCandidates,
    planOpen,
    auditOpen,
    overrideOpen,
    overrideReasonDraft,
    manualStep,
    showAllSteps,
    draftPlanEdit,
    lastValidationErrors,
    lastImportDiff,
  } = runtime;

  const patchRuntime = (
    patch:
      | Partial<typeof EMPTY_PIPELINE_RUNTIME>
      | ((prev: typeof EMPTY_PIPELINE_RUNTIME) => Partial<typeof EMPTY_PIPELINE_RUNTIME>),
  ) => patchRuntimeFor(projectId, patch);
  const setErrorMsg = (val: string) => patchRuntime({ errorMsg: val });
  const setNoticeMsg = (val: string) => patchRuntime({ noticeMsg: val });
  const setActiveImportStage = (stage: ImportStage | null) =>
    patchRuntime({ activeImportStage: stage });
  const setImportDraftForStage = (stage: ImportStage, val: string) =>
    usePipelineRuntime.getState().setImportDraft(projectId, stage, val);
  const setLastPickedFileForStage = (
    stage: ImportStage,
    meta: { name: string; bytes: number } | null,
  ) => usePipelineRuntime.getState().setLastPickedFile(projectId, stage, meta);
  const setPlanOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    patchRuntime((prev) => ({ planOpen: typeof val === 'function' ? val(prev.planOpen) : val }));
  const setAuditOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    patchRuntime((prev) => ({ auditOpen: typeof val === 'function' ? val(prev.auditOpen) : val }));
  const setOverrideOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    patchRuntime((prev) => ({
      overrideOpen: typeof val === 'function' ? val(prev.overrideOpen) : val,
    }));
  const setOverrideReasonDraft = (val: string) => patchRuntime({ overrideReasonDraft: val });
  const setManualStep = (val: 1 | 2 | 3 | 4 | null) => patchRuntime({ manualStep: val });
  const setShowAllSteps = (val: boolean | ((prev: boolean) => boolean)) =>
    patchRuntime((prev) => ({
      showAllSteps: typeof val === 'function' ? val(prev.showAllSteps) : val,
    }));

  const mountedRef = useRef(true);
  const latestProjectIdRef = useRef(projectId);
  const exportInFlightRef = useRef(false);
  const filePickInFlightRef = useRef(false);
  const importInFlightRef = useRef(false);
  useEffect(() => {
    latestProjectIdRef.current = projectId;
  }, [projectId]);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    void getKey().then((k) => {
      if (active) setHasYtKey(Boolean(k));
    });
    return () => {
      active = false;
    };
  }, []);

  const hasBrainProp = Boolean(brainAssessmentProp);
  const lastSearch = useResearch((s) => (hasBrainProp ? null : s.lastSearch));
  const lastRadarSearch = useResearch((s) => (hasBrainProp ? null : s.lastRadarSearch));
  const lastPythonScout = useResearch((s) => (hasBrainProp ? null : s.lastPythonScout));
  const lastChannelAnalysis = useResearch((s) => (hasBrainProp ? null : s.lastChannelAnalysis));

  const stage1SettingsGate = useMemo(
    () => verifyStage1SettingsGate({ topic, prefs }),
    [topic, prefs],
  );
  const stage1Auth = useMemo(
    () => verifyStage1Authorization({ session, currentFingerprint: fingerprint }),
    [session, fingerprint],
  );
  const snapshotLink = useMemo(
    () =>
      verifySnapshotLinkage({
        session,
        snapshot: session?.researchSnapshot,
        currentFingerprint: fingerprint,
        stage1Auth,
      }),
    [session, fingerprint, stage1Auth],
  );
  const followupAuth = useMemo(
    () =>
      verifyFollowupRerunAuthorization({
        session,
        currentFingerprint: fingerprint,
      }),
    [session, fingerprint],
  );
  const gate = useMemo(
    () =>
      completenessGateProp !== undefined
        ? completenessGateProp
        : session
          ? evaluateLocalCompletenessGate({
              snapshot: session.researchSnapshot,
              session,
              isAndroid,
              hasYouTubeApiKey: hasYtKey,
              quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
              userOverride: session.completenessOverride,
              currentFingerprint: fingerprint,
            })
          : null,
    [completenessGateProp, session, isAndroid, hasYtKey, fingerprint],
  );
  const stepper = useMemo(
    () =>
      derivePipelineStepperState({
        session,
        currentFingerprint: fingerprint,
        gateSufficiencyMet: Boolean(gate?.sufficiencyMet),
      }),
    [session, fingerprint, gate?.sufficiencyMet],
  );
  const stage4Auth = useMemo(
    () =>
      stepper.stage4Auth ??
      verifyStage4Authorization({
        session,
        currentFingerprint: fingerprint,
        stage1Auth,
        snapshotLink,
        hasStep3Done: stepper.hasStep3Done,
      }),
    [stepper.stage4Auth, stepper.hasStep3Done, session, fingerprint, stage1Auth, snapshotLink],
  );
  const hasStep1Done = stepper.hasStep1Done;
  const hasStep2Done = stepper.hasStep2Done;
  const hasStep3Done = stepper.hasStep3Done;
  const hasStep4Done = stepper.hasStep4Done;

  const autoStep: 1 | 2 | 3 | 4 = !hasStep1Done ? 1 : !hasStep2Done ? 2 : !hasStep3Done ? 3 : 4;
  const activeStep: 1 | 2 | 3 | 4 = manualStep ?? autoStep;

  const brainAssessment = useMemo(
    () =>
      brainAssessmentProp ??
      assessWorkspaceBrainState({
        project: {
          id: projectId,
          name: projectName,
          description: projectDescription,
          storyIds: [],
          videoIds: [],
        },
        prefs,
        session,
        currentFingerprint: fingerprint,
        isAndroid,
        hasYtKey,
        tabCaches: {
          lastSearch,
          lastRadar: lastRadarSearch,
          lastPython: lastPythonScout,
          lastChannel: lastChannelAnalysis,
        },
      }),
    [
      brainAssessmentProp,
      projectId,
      projectName,
      projectDescription,
      prefs,
      session,
      fingerprint,
      isAndroid,
      hasYtKey,
      lastSearch,
      lastRadarSearch,
      lastPythonScout,
      lastChannelAnalysis,
    ],
  );

  const activePlan = useMemo(
    () => session?.plan ?? buildDefaultPlan(topic, prefs, isAndroid),
    [session?.plan, topic, prefs, isAndroid],
  );
  const planSyncKey = `${projectId}|${fingerprint}|${activePlan.approvedRequestId ?? 'none'}|${activePlan.youtubeSearch.query}|${activePlan.youtubeSearch.count}|${activePlan.opportunityRadar.query}|${activePlan.opportunityRadar.count}|${activePlan.pythonScout.topic}|${String(activePlan.pythonScout.enabled)}|${activePlan.pythonScout.maxResults}|${activePlan.channelAnalyzerTargets.join(',')}|${String(activePlan.channelAnalyzerMaxTargets ?? '')}|${String(activePlan.channelAnalyzerMaxVideosPerChannel ?? 200)}`;

  const activeDraft = draftPlanEdit?.syncKey === planSyncKey ? draftPlanEdit : null;
  const draftYtQuery = activeDraft?.ytQuery ?? activePlan.youtubeSearch.query;
  const draftYtCount = activeDraft?.ytCount ?? String(activePlan.youtubeSearch.count ?? 30);
  const draftRadarQuery = activeDraft?.radarQuery ?? activePlan.opportunityRadar.query;
  const draftRadarCount =
    activeDraft?.radarCount ?? String(activePlan.opportunityRadar.count ?? 30);
  const draftPythonTopic = activeDraft?.pythonTopic ?? activePlan.pythonScout.topic;
  const draftPythonEnabled = activeDraft?.pythonEnabled ?? activePlan.pythonScout.enabled;
  const draftPythonMaxResults =
    activeDraft?.pythonMaxResults ?? String(activePlan.pythonScout.maxResults ?? 30);
  const draftChannels = activeDraft?.channels ?? activePlan.channelAnalyzerTargets.join(', ');
  const draftChannelMaxTargets =
    activeDraft?.channelMaxTargets ??
    (activePlan.channelAnalyzerMaxTargets !== undefined
      ? String(activePlan.channelAnalyzerMaxTargets)
      : '');
  const draftChannelMaxVideos =
    activeDraft?.channelMaxVideos ?? String(activePlan.channelAnalyzerMaxVideosPerChannel ?? 200);

  const updateDraftPlan = (patch: {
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
  }) => {
    patchRuntime((prev) => ({
      draftPlanEdit: {
        ...(prev.draftPlanEdit?.syncKey === planSyncKey
          ? prev.draftPlanEdit
          : { syncKey: planSyncKey }),
        syncKey: planSyncKey,
        ...patch,
      },
    }));
  };

  // NOTE: Background 4-engine runs live in `usePipelineRuntime` and MUST NOT abort on unmount,
  // so leaving the Projects tab or switching screens keeps research running safely.

  const ensureBaseSession = (
    patch: Partial<ExternalResearchSession>,
    options?: { resetOnFingerprintChange?: boolean },
  ): ExternalResearchSession => {
    const resetOnChange = options?.resetOnFingerprintChange ?? true;
    const isFingerprintStale = Boolean(
      session &&
      resetOnChange &&
      !fingerprintMatches(fingerprint, session.projectFingerprint, session.researchFingerprint),
    );
    const activeSession = isFingerprintStale ? null : session;
    const basePlan = activeSession?.plan ?? buildDefaultPlan(topic, prefs, isAndroid);
    const base: ExternalResearchSession = activeSession ?? {
      topic,
      workflowState: 'idle',
      resolvedPillar,
      resolvedNarrativeMode,
      selectedCosyCodes,
      roundsCompleted: 0,
      sufficiencyMet: false,
      sufficiencyStatus: 'incomplete',
      sufficiencyReason: 'هنوز داده‌ای گردآوری نشده است.',
      projectFingerprint: fingerprint,
      researchFingerprint: fingerprint,
      plan: basePlan,
      audit: {
        acceptedVideos: [],
        acceptedChannels: [],
        rejectedItems: [],
        webFindings: [],
        qualityPassed: false,
        refinementNeeded: false,
        completenessNoteFa: '',
      },
      externalSources: [],
      searchQueries: [],
      counts: {
        youtubeRaw: 0,
        youtubeAccepted: 0,
        radarRaw: 0,
        radarAccepted: 0,
        pythonRaw: 0,
        pythonAccepted: 0,
        channelsRaw: 0,
        channelsAccepted: 0,
        webSources: 0,
        externalSourcesAccepted: 0,
        invalidRefsRejected: 0,
        localRuns: 0,
        cachedRuns: 0,
        failedRuns: 0,
      },
      warnings: [],
      completedAt: new Date().toISOString(),
    };
    return {
      ...base,
      ...patch,
      topic,
      projectFingerprint: fingerprint,
      researchFingerprint: fingerprint,
      resolvedPillar,
      resolvedNarrativeMode,
      selectedCosyCodes,
      completedAt: new Date().toISOString(),
    };
  };

  const buildEditedPlanFromInputs = (): EngineExecutionPlan => {
    const base = session?.plan ?? buildDefaultPlan(topic, prefs, isAndroid);
    const liveEdit = usePipelineRuntime.getState().byProject[projectId]?.draftPlanEdit;
    const effectiveDraft = liveEdit?.syncKey === planSyncKey ? liveEdit : activeDraft;
    const curYtQuery = effectiveDraft?.ytQuery ?? activePlan.youtubeSearch.query;
    const curYtCount = effectiveDraft?.ytCount ?? String(activePlan.youtubeSearch.count ?? 30);
    const curRadarQuery = effectiveDraft?.radarQuery ?? activePlan.opportunityRadar.query;
    const curRadarCount =
      effectiveDraft?.radarCount ?? String(activePlan.opportunityRadar.count ?? 30);
    const curPythonTopic = effectiveDraft?.pythonTopic ?? activePlan.pythonScout.topic;
    const curPythonEnabled = effectiveDraft?.pythonEnabled ?? activePlan.pythonScout.enabled;
    const curPythonMaxResults =
      effectiveDraft?.pythonMaxResults ?? String(activePlan.pythonScout.maxResults ?? 30);
    const curChannels = effectiveDraft?.channels ?? activePlan.channelAnalyzerTargets.join(', ');
    const curChannelMaxTargets =
      effectiveDraft?.channelMaxTargets ??
      (activePlan.channelAnalyzerMaxTargets !== undefined
        ? String(activePlan.channelAnalyzerMaxTargets)
        : '');
    const curChannelMaxVideos =
      effectiveDraft?.channelMaxVideos ??
      String(activePlan.channelAnalyzerMaxVideosPerChannel ?? 200);

    const parsedTargets = curChannels
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const nextYtQuery = curYtQuery.trim();
    const nextYtCount = clampInt(curYtCount, 5, 50, base.youtubeSearch.count ?? 30);
    const nextRadarQuery = curRadarQuery.trim();
    const nextRadarCount = clampInt(curRadarCount, 5, 50, base.opportunityRadar.count ?? 30);
    const nextPythonEnabled = isAndroid && curPythonEnabled;
    const nextPythonTopic = curPythonTopic.trim();
    const nextPythonMaxResults = clampInt(
      curPythonMaxResults,
      5,
      50,
      base.pythonScout.maxResults ?? 30,
    );
    const trimmedMaxTargets = curChannelMaxTargets.trim();
    const nextChannelMaxTargets = trimmedMaxTargets
      ? clampInt(trimmedMaxTargets, 1, 10, base.channelAnalyzerMaxTargets ?? 3)
      : undefined;
    const nextChannelMaxVideos = clampInt(
      curChannelMaxVideos,
      20,
      200,
      base.channelAnalyzerMaxVideosPerChannel ?? 200,
    );
    const changedFields: string[] = [];
    if (nextYtQuery !== base.youtubeSearch.query) changedFields.push('youtubeSearch.query');
    if (nextYtCount !== base.youtubeSearch.count) changedFields.push('youtubeSearch.count');
    if (nextRadarQuery !== base.opportunityRadar.query) {
      changedFields.push('opportunityRadar.query');
    }
    if (nextRadarCount !== base.opportunityRadar.count) {
      changedFields.push('opportunityRadar.count');
    }
    if (nextPythonEnabled !== base.pythonScout.enabled) changedFields.push('pythonScout.enabled');
    if (nextPythonTopic !== base.pythonScout.topic) changedFields.push('pythonScout.topic');
    if (nextPythonMaxResults !== base.pythonScout.maxResults) {
      changedFields.push('pythonScout.maxResults');
    }
    if (parsedTargets.join('|') !== base.channelAnalyzerTargets.join('|')) {
      changedFields.push('channelAnalyzerTargets');
    }
    if (nextChannelMaxTargets !== base.channelAnalyzerMaxTargets) {
      changedFields.push('channelAnalyzerMaxTargets');
    }
    if (nextChannelMaxVideos !== (base.channelAnalyzerMaxVideosPerChannel ?? 200)) {
      changedFields.push('channelAnalyzerMaxVideosPerChannel');
    }
    return {
      ...base,
      youtubeSearch: {
        ...base.youtubeSearch,
        query: nextYtQuery,
        count: nextYtCount,
      },
      opportunityRadar: {
        ...base.opportunityRadar,
        query: nextRadarQuery,
        count: nextRadarCount,
      },
      pythonScout: {
        ...base.pythonScout,
        enabled: nextPythonEnabled,
        topic: nextPythonTopic,
        maxResults: nextPythonMaxResults,
      },
      channelAnalyzerTargets: parsedTargets,
      ...(nextChannelMaxTargets !== undefined
        ? { channelAnalyzerMaxTargets: nextChannelMaxTargets }
        : { channelAnalyzerMaxTargets: undefined }),
      channelAnalyzerMaxVideosPerChannel: nextChannelMaxVideos,
      ...(changedFields.length > 0
        ? {
            userAdjustedFields: Array.from(
              new Set([...(base.userAdjustedFields ?? []), ...changedFields]),
            ),
          }
        : {}),
    };
  };

  const flashNotice = (msg: string) => {
    setErrorMsg('');
    setNoticeMsg(msg);
    onClearNotice?.();
  };

  const deliverPackage = async (fileName: string, content: string, copyOnly = false) => {
    try {
      if (copyOnly) {
        await Clipboard.setStringAsync(content);
        flashNotice(`بسته «${fileName}» در کلیپ‌بورد کپی شد.`);
        return;
      }
      const res = await exportUtf8TextFile(fileName, content, 'text/markdown;charset=utf-8');
      if (res.ok) {
        flashNotice(
          res.method === 'web-download'
            ? `فایل «${fileName}» دانلود شد؛ آن را به هوش مصنوعی دلخواه خود بدهید.`
            : res.method === 'android-downloads'
              ? `فایل کامل «${fileName}» مستقیم در پوشه Downloads ذخیره شد (${res.bytesWritten ?? content.length} بایت).`
              : res.method === 'android-saf'
                ? `فایل کامل «${fileName}» در پوشه انتخابی اندروید ذخیره شد (${res.bytesWritten ?? content.length} بایت).`
                : `فایل کامل «${fileName}» برای ارسال/ذخیره آماده شد.`,
        );
      } else {
        await Clipboard.setStringAsync(content).catch(() => undefined);
        setErrorMsg(res.error ?? 'دانلود فایل انجام نشد؛ متن بسته در کلیپ‌بورد کپی شد.');
      }
    } catch (err: unknown) {
      await Clipboard.setStringAsync(content).catch(() => undefined);
      setErrorMsg(
        err instanceof Error
          ? `خطا در خروجی فایل (${err.message}) — متن بسته در کلیپ‌بورد کپی شد.`
          : 'خطا در خروجی فایل؛ متن بسته در کلیپ‌بورد کپی شد.',
      );
    }
  };

  const handleExportDiscovery = async (copyOnly = false) => {
    if (exportInFlightRef.current) return;
    if (!topic) {
      setErrorMsg('ابتدا عنوان یا موضوع پروژه را مشخص کنید.');
      return;
    }
    if (!stage1SettingsGate.unlocked) {
      setErrorMsg(stage1SettingsGate.reasonFa);
      return;
    }
    exportInFlightRef.current = true;
    try {
      await runStudioConcurrentTask({
        projectId,
        kind: 'discovery_export',
        labelFa: 'ساخت بسته مرحله ۱',
        execute: async () => {
          const ytKey = await getKey().catch(() => '');
          const roundIndex = (session?.roundsCompleted ?? 0) + 1;
          const reuseId = resolveReusableRequestId(session, 'discovery', roundIndex, fingerprint);
          const pkg = buildDiscoveryRequestPackage({
            projectId,
            topic,
            brief,
            prefs,
            roundIndex,
            isAndroid,
            hasYouTubeApiKey: Boolean(ytKey),
            creatorSeedReferences,
            previousEpisodes: crossEpisodeMemory ?? computeCrossEpisodeMemory(),
            useResearchIdentityFingerprint: true,
            requestId: reuseId,
          });
          const next = ensureBaseSession({
            workflowState: 'discovery_package_ready',
            activeRequestId: pkg.metadata.requestId,
            packages: appendPackageIfNew(session?.packages, pkg.metadata),
          });
          onSaveSession(next);
          setActiveImportStage('discovery');
          await deliverPackage(pkg.fileName, pkg.content, copyOnly);
        },
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'ساخت بسته مرحله ۱ با خطا مواجه شد.');
    } finally {
      exportInFlightRef.current = false;
    }
  };

  const handleExportCuration = async (copyOnly = false) => {
    if (exportInFlightRef.current) return;
    if (!session?.researchSnapshot || !snapshotLink.linked) {
      setErrorMsg(
        snapshotLink.reasonFa ||
          'ابتدا مرحله ۱ را تأیید و چهار موتور داخلی را اجرا کنید تا Snapshot معتبر ساخته شود.',
      );
      return;
    }
    const snapshot = session.researchSnapshot;
    exportInFlightRef.current = true;
    try {
      await runStudioConcurrentTask({
        projectId,
        kind: 'curation_export',
        labelFa: 'ساخت بسته مرحله ۳',
        execute: async () => {
          const roundIndex =
            (session.imports?.filter(
              (imp) =>
                imp.stage === 'curation' &&
                imp.valid &&
                fingerprintMatches(fingerprint, imp.projectFingerprint, imp.researchFingerprint),
            ).length ?? 0) + 1;
          const reuseId = resolveReusableRequestId(session, 'curation', roundIndex, fingerprint);
          const pkg = buildCurationRequestPackage({
            projectId,
            topic,
            brief,
            prefs,
            plan: session.plan,
            snapshot,
            roundIndex,
            parentRequestId: findLatestPackage(session, 'discovery')?.requestId,
            negativeConstraints: session.negativeConstraints,
            previousEpisodes: crossEpisodeMemory ?? computeCrossEpisodeMemory(),
            claimMatrix: claimMatrix ?? buildClaimEvidenceMatrix(session),
            hookCommentClusters: hookCommentClusters ?? clusterHookAndCommentGaps(snapshot),
            useResearchIdentityFingerprint: true,
            requestId: reuseId,
          });
          const stampedMeta: ResearchPackageMetadata = {
            ...pkg.metadata,
            snapshotCapturedAt: snapshot.collectedAt,
            snapshotPlanRequestId: snapshot.planRequestId,
          };
          const next = ensureBaseSession({
            workflowState: 'curation_package_ready',
            activeRequestId: stampedMeta.requestId,
            packages: appendPackageIfNew(session?.packages, stampedMeta),
          });
          onSaveSession(next);
          setActiveImportStage('curation');
          await deliverPackage(pkg.fileName, pkg.content, copyOnly);
        },
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'ساخت بسته ممیزی مرحله ۳ با خطا مواجه شد.');
    } finally {
      exportInFlightRef.current = false;
    }
  };

  const handleExportFollowup = async (copyOnly = false) => {
    if (exportInFlightRef.current) return;
    if (!session || !stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ پژوهش را کامل کنید.');
      return;
    }
    exportInFlightRef.current = true;
    try {
      await runStudioConcurrentTask({
        projectId,
        kind: 'followup_export',
        labelFa: 'ساخت بسته پیگیری',
        execute: async () => {
          const localGate = evaluateLocalCompletenessGate({
            snapshot: session.researchSnapshot,
            session,
            isAndroid,
            hasYouTubeApiKey: hasYtKey,
            quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
            userOverride: session.completenessOverride,
            currentFingerprint: fingerprint,
          });
          const gaps =
            localGate.structuredGaps && localGate.structuredGaps.length > 0
              ? localGate.structuredGaps
              : localGate.gaps.length > 0
                ? localGate.gaps
                : [
                    'Find newer primary scientific sources and stronger differentiated viral angles.',
                  ];
          const roundIndex = computeNextFollowupRoundIndex(session.roundsCompleted);
          const reuseId = resolveReusableRequestId(session, 'followup', roundIndex, fingerprint);
          const pkg = buildFollowupRequestPackage({
            projectId,
            topic,
            brief,
            prefs,
            session,
            gaps,
            negativeConstraints: session.negativeConstraints,
            previousEpisodes: crossEpisodeMemory ?? computeCrossEpisodeMemory(),
            claimMatrix: claimMatrix ?? buildClaimEvidenceMatrix(session),
            hookCommentClusters:
              hookCommentClusters ?? clusterHookAndCommentGaps(session.researchSnapshot),
            useResearchIdentityFingerprint: true,
            requestId: reuseId,
          });
          const next = ensureBaseSession({
            workflowState: 'followup_package_ready',
            activeRequestId: pkg.metadata.requestId,
            packages: appendPackageIfNew(session?.packages, pkg.metadata),
          });
          onSaveSession(next);
          setActiveImportStage('followup');
          await deliverPackage(pkg.fileName, pkg.content, copyOnly);
        },
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'ساخت بسته پیگیری با خطا مواجه شد.');
    } finally {
      exportInFlightRef.current = false;
    }
  };

  const applyImportedText = async (
    stage: 'discovery' | 'curation' | 'followup',
    rawText: string,
    targetProjectIdOverride?: string,
  ) => {
    if (importInFlightRef.current) return;
    importInFlightRef.current = true;
    const targetProjectId = targetProjectIdOverride ?? projectId;
    try {
      const isTargetCurrent = () =>
        mountedRef.current && latestProjectIdRef.current === targetProjectId;
      const targetSession =
        targetProjectId === projectId
          ? session
          : useResearch.getState().researchSessionsByProject[targetProjectId];
      const targetRuntimeStore = usePipelineRuntime.getState();
      const setTargetError = (val: string) => patchRuntimeFor(targetProjectId, { errorMsg: val });
      const setTargetValidationError = (s: ImportStage, err: string | null) =>
        targetRuntimeStore.setLastValidationError(targetProjectId, s, err);
      const setTargetDraft = (s: ImportStage, val: string) =>
        targetRuntimeStore.setImportDraft(targetProjectId, s, val);
      const setTargetPickedFile = (s: ImportStage, meta: { name: string; bytes: number } | null) =>
        targetRuntimeStore.setLastPickedFile(targetProjectId, s, meta);
      const saveTargetSession = (next: ExternalResearchSession) => {
        if (targetProjectId === projectId) {
          onSaveSession(next);
        } else {
          useResearch.getState().setProjectResearchSession(targetProjectId, next);
        }
      };
      const targetProjectRecord =
        targetProjectId === projectId
          ? undefined
          : useResearch.getState().projects.find((p) => p.id === targetProjectId);
      const targetTopic =
        targetProjectId === projectId
          ? topic
          : targetProjectRecord?.name?.trim() || targetSession?.topic || '';
      const targetBrief =
        targetProjectId === projectId ? brief : (targetProjectRecord?.description?.trim() ?? '');
      const targetPrefsForFp =
        targetProjectId === projectId
          ? prefs
          : useResearch.getState().projectStudioPrefsByProject[targetProjectId];
      const targetFingerprint =
        targetProjectId === projectId
          ? fingerprint
          : computeResearchIdentityFingerprintFromPrefs({
              projectId: targetProjectId,
              topic: targetTopic,
              brief: targetBrief,
              prefs: targetPrefsForFp,
            });
      const rawTargetPillar = targetPrefsForFp?.pillar;
      const targetPillar: ResolvedChannelPillarId =
        rawTargetPillar === 'defies_expectations' ||
        rawTargetPillar === 'worlds_beyond_earth' ||
        rawTargetPillar === 'cosmic_mysteries'
          ? rawTargetPillar
          : (targetSession?.resolvedPillar ?? 'defies_expectations');
      const rawTargetNarrative = targetPrefsForFp?.narrativeMode;
      const targetNarrative: ResolvedNarrativeModeId =
        rawTargetNarrative === 'investigation' || rawTargetNarrative === 'mechanism_scale'
          ? rawTargetNarrative
          : (targetSession?.resolvedNarrativeMode ?? 'investigation');
      const targetCosyCodes: CosyVoiceInstructionCode[] = targetSession?.selectedCosyCodes ?? [];
      const buildTargetSession = (
        patch: Partial<ExternalResearchSession>,
        options?: { resetOnFingerprintChange?: boolean },
      ): ExternalResearchSession => {
        if (targetProjectId === projectId) {
          return ensureBaseSession(patch, options);
        }
        return buildIsolatedTargetBaseSession({
          existingSession: targetSession,
          targetTopic,
          targetFingerprint,
          resolvedPillar: targetPillar,
          resolvedNarrativeMode: targetNarrative,
          selectedCosyCodes: targetCosyCodes,
          defaultPlan: buildDefaultPlan(targetTopic, targetPrefsForFp ?? {}, isAndroid),
          patch,
          resetOnFingerprintChange: options?.resetOnFingerprintChange,
        });
      };
      const flashTargetNotice = (msg: string) => {
        patchRuntimeFor(targetProjectId, { errorMsg: '', noticeMsg: msg });
        if (isTargetCurrent()) onClearNotice?.();
      };

      const trimmed = rawText.trim();
      if (!trimmed) {
        setTargetError('متن پاسخ AI خالی است.');
        return;
      }
      if (stage === 'discovery') {
        const targetPrefs = targetPrefsForFp;
        const gateCheck = verifyStage1SettingsGate({ topic: targetTopic, prefs: targetPrefs });
        if (!gateCheck.unlocked) {
          setTargetError(gateCheck.reasonFa);
          return;
        }
        const discPkg = findLatestPackage(targetSession, 'discovery');
        const expectedId = discPkg?.requestId ?? targetSession?.activeRequestId;
        if (!expectedId) {
          setTargetError('ابتدا بسته مرحله ۱ را بسازید تا requestId ثبت شود.');
          return;
        }
        const expectedRound =
          discPkg?.roundIndex ?? Math.max(1, (targetSession?.roundsCompleted ?? 0) + 1);
        const acceptedRequestIds = collectAcceptedRequestIds(
          targetSession,
          'discovery',
          expectedRound,
          targetFingerprint,
        );
        const res = validateAndImportDiscoveryResponse({
          rawText: trimmed,
          topic: targetTopic,
          expectedRequestId: expectedId,
          acceptedRequestIds,
          expectedProjectFingerprint: targetFingerprint,
          expectedRoundIndex: expectedRound,
        });
        if (!res.ok || !res.plan) {
          const joinedErr = res.errors.join(' | ');
          setTargetValidationError('discovery', joinedErr);
          setTargetError(`پاسخ مرحله ۱ رد شد: ${joinedErr}`);
          return;
        }
        setTargetValidationError('discovery', null);
        const boundId = res.matchedRequestId ?? expectedId;
        const boundPlan: EngineExecutionPlan = {
          ...res.plan,
          source: 'external_ai_validated',
          executionSource: 'external_ai_validated',
          approvedRequestId: boundId,
          approvedRoundIndex: expectedRound,
          approvedFingerprint: targetFingerprint,
          approvedResearchFingerprint: targetFingerprint,
          userAdjustedFields: [],
          followupUpdatedEngines: undefined,
        };
        const importRec: ResearchImportRecord = {
          id: `disc_${boundId}`,
          requestId: boundId,
          stage: 'discovery',
          roundIndex: expectedRound,
          projectFingerprint: targetFingerprint,
          researchFingerprint: targetFingerprint,
          importedAt: new Date().toISOString(),
          valid: true,
          errors: [],
          warnings: res.warnings,
        };
        const nextDraft = buildTargetSession({
          workflowState: 'discovery_response_validated',
          plan: boundPlan,
          warnings: [...(targetSession?.warnings ?? []), ...res.warnings],
          imports: [...(targetSession?.imports ?? []), importRec],
        });
        const discDiff = computeResearchImportDiff({
          stage: 'discovery',
          prevSession: targetSession,
          nextSession: nextDraft,
          invalidRefsRejected: 0,
        });
        const next: ExternalResearchSession = { ...nextDraft, lastImportDiff: discDiff };
        saveTargetSession(next);
        patchRuntimeFor(targetProjectId, {
          lastImportDiff: discDiff,
          activeImportStage: null,
          manualStep: null,
          planOpen: false,
        });
        setTargetDraft('discovery', '');
        setTargetPickedFile('discovery', null);
        flashTargetNotice(
          'پلان مرحله ۱ با موفقیت اعتبارسنجی و بارگذاری شد. اکنون «اجرای ۴ موتور» را بزنید.',
        );
        return;
      }

      if (stage === 'curation') {
        const targetSnapshotLink = verifySnapshotLinkage({
          session: targetSession,
          currentFingerprint: targetFingerprint,
        });
        if (!targetSnapshotLink.linked) {
          setTargetError(
            targetSnapshotLink.reasonFa ||
              'ابتدا مرحله ۱ و مرحله ۲ را کامل کنید تا Snapshot واقعی ساخته شود.',
          );
          return;
        }
        const expectedId =
          findLatestPackage(targetSession, 'curation')?.requestId ?? targetSession?.activeRequestId;
        if (!expectedId || !targetSession?.researchSnapshot) {
          setTargetError('ابتدا بسته مرحله ۳ (Stage B) را بر پایه Snapshot واقعی بسازید.');
          return;
        }
        const curationRound =
          (targetSession.imports?.filter(
            (imp) =>
              imp.stage === 'curation' &&
              imp.valid &&
              fingerprintMatches(
                targetFingerprint,
                imp.projectFingerprint,
                imp.researchFingerprint,
              ),
          ).length ?? 0) + 1;
        const acceptedRequestIds = collectAcceptedRequestIds(
          targetSession,
          'curation',
          curationRound,
          targetFingerprint,
        );
        const res = validateAndImportCurationResponse({
          rawText: trimmed,
          expectedRequestId: expectedId,
          acceptedRequestIds,
          expectedProjectFingerprint: targetFingerprint,
          expectedRoundIndex: curationRound,
          snapshot: targetSession.researchSnapshot,
        });
        if (!res.ok || !res.audit) {
          const joinedErr = res.errors.join(' | ');
          setTargetValidationError('curation', joinedErr);
          setTargetError(`پاسخ مرحله ۳ (Stage B) رد شد: ${joinedErr}`);
          return;
        }
        setTargetValidationError('curation', null);
        const boundId = res.matchedRequestId ?? expectedId;
        const isRecuration = Boolean(targetSession.pendingRecuration);
        const seenCanonicalExternal = new Set<string>();
        const mergedExternal = [
          ...(isRecuration ? targetSession.externalSources : []),
          ...res.externalSources,
        ].filter((src) => {
          const key = src.canonicalUrl ?? canonicalizeWebUrl(src.url);
          if (seenCanonicalExternal.has(key)) return false;
          seenCanonicalExternal.add(key);
          return true;
        });
        const rejectedKeysOnRecuration = new Set<string>();
        for (const r of res.audit.rejectedItems) {
          if (r.idOrHandle?.trim()) rejectedKeysOnRecuration.add(r.idOrHandle.trim().toLowerCase());
          if (r.label?.trim()) rejectedKeysOnRecuration.add(r.label.trim().toLowerCase());
        }
        const prevAcceptedVideosMap = new Map<
          string,
          ExternalResearchSession['audit']['acceptedVideos'][number]
        >();
        if (isRecuration) {
          for (const v of targetSession.audit.acceptedVideos) {
            if (rejectedKeysOnRecuration.has(v.videoId.toLowerCase())) continue;
            prevAcceptedVideosMap.set(v.videoId, v);
          }
        }
        for (const v of res.audit.acceptedVideos) {
          prevAcceptedVideosMap.set(v.videoId, v);
        }
        const prevAcceptedChannelsMap = new Map<
          string,
          ExternalResearchSession['audit']['acceptedChannels'][number]
        >();
        if (isRecuration) {
          for (const c of targetSession.audit.acceptedChannels) {
            if (rejectedKeysOnRecuration.has(c.channelId.toLowerCase())) continue;
            prevAcceptedChannelsMap.set(c.channelId, c);
          }
        }
        for (const c of res.audit.acceptedChannels) {
          prevAcceptedChannelsMap.set(c.channelId, c);
        }
        const prevWebFindingsMap = new Map<
          string,
          ExternalResearchSession['audit']['webFindings'][number]
        >();
        if (isRecuration) {
          for (const w of targetSession.audit.webFindings) {
            const canon = canonicalizeWebUrl(w.url).toLowerCase();
            if (
              rejectedKeysOnRecuration.has(canon) ||
              rejectedKeysOnRecuration.has(w.url.toLowerCase())
            )
              continue;
            prevWebFindingsMap.set(canon, w);
          }
        }
        for (const w of res.audit.webFindings) {
          const canon = canonicalizeWebUrl(w.url).toLowerCase();
          prevWebFindingsMap.set(canon, w);
        }
        const prevRejectedMap = new Map<
          string,
          ExternalResearchSession['audit']['rejectedItems'][number]
        >();
        if (isRecuration) {
          for (const r of targetSession.audit.rejectedItems) {
            const rk = (r.idOrHandle || r.label).trim().toLowerCase();
            if (rk) prevRejectedMap.set(rk, r);
          }
        }
        for (const r of res.audit.rejectedItems) {
          const rk = (r.idOrHandle || r.label).trim().toLowerCase();
          if (rk) prevRejectedMap.set(rk, r);
        }
        const isRefRejectedOnRecuration = (rawRef: string): boolean => {
          const trimmedRef = rawRef.trim();
          if (!trimmedRef) return false;
          const lowerRef = trimmedRef.toLowerCase();
          if (rejectedKeysOnRecuration.has(lowerRef)) return true;
          if (/^https?:\/\//i.test(trimmedRef)) {
            const canonRef = canonicalizeWebUrl(trimmedRef).toLowerCase();
            if (rejectedKeysOnRecuration.has(canonRef)) return true;
          }
          return false;
        };
        const mergedFactClaimsOnRecuration = (() => {
          const mergedMap = new Map<
            string,
            NonNullable<ExternalResearchSession['audit']['factClaims']>[number]
          >();
          if (isRecuration) {
            for (const fc of targetSession.audit.factClaims ?? []) {
              const key = fc.claim.trim().toLowerCase();
              if (!key) continue;
              const survivingRefs = fc.evidenceRefs.filter(
                (ref) => !isRefRejectedOnRecuration(ref),
              );
              // Prune claims whose ONLY evidence references were invalidated in this re-curation round.
              if (fc.evidenceRefs.length > 0 && survivingRefs.length === 0) continue;
              mergedMap.set(
                key,
                survivingRefs.length === fc.evidenceRefs.length
                  ? fc
                  : {
                      ...fc,
                      evidenceRefs: survivingRefs,
                      unresolvedEvidenceRefs: fc.unresolvedEvidenceRefs?.filter(
                        (ref) => !isRefRejectedOnRecuration(ref),
                      ),
                    },
              );
            }
          }
          for (const fc of res.audit.factClaims ?? []) {
            const key = fc.claim.trim().toLowerCase();
            if (!key) continue;
            mergedMap.set(key, fc);
          }
          return [...mergedMap.values()];
        })();
        const mergedAnglesOnRecuration = (() => {
          const seen = new Set<string>();
          const combined: NonNullable<ExternalResearchSession['audit']['candidateAngles']> = [];
          for (const angle of [
            ...(res.audit.candidateAngles ?? []),
            ...(targetSession.audit.candidateAngles ?? []),
          ]) {
            const key = angle.title.trim().toLowerCase();
            if (!key || seen.has(key)) continue;
            seen.add(key);
            combined.push(angle);
          }
          return combined.length > 0 ? combined : undefined;
        })();
        const mergedAudit = isRecuration
          ? {
              ...res.audit,
              acceptedVideos: [...prevAcceptedVideosMap.values()],
              acceptedChannels: [...prevAcceptedChannelsMap.values()],
              webFindings: [...prevWebFindingsMap.values()],
              rejectedItems: [...prevRejectedMap.values()],
              factClaims: mergedFactClaimsOnRecuration,
              crossEngineInsights: unionStringArrays(
                targetSession.audit.crossEngineInsights,
                res.audit.crossEngineInsights,
              ),
              channelInsights: unionStringArrays(
                targetSession.audit.channelInsights,
                res.audit.channelInsights,
              ),
              titleAndHookSignals: unionStringArrays(
                targetSession.audit.titleAndHookSignals,
                res.audit.titleAndHookSignals,
              ),
              scienceGaps: unionStringArrays(
                targetSession.audit.scienceGaps,
                res.audit.scienceGaps,
              ),
              productionResearchNeeds: unionStringArrays(
                targetSession.audit.productionResearchNeeds,
                res.audit.productionResearchNeeds,
              ),
              missingRequirements: unionStringArrays(
                targetSession.audit.missingRequirements,
                res.audit.missingRequirements,
              ),
              candidateAngles: mergedAnglesOnRecuration,
              gapProgress: mergeGapProgress(targetSession.audit.gapProgress, res.audit.gapProgress),
              episodeBrief: res.audit.episodeBrief ?? targetSession.audit.episodeBrief,
            }
          : res.audit;
        const curationGate = evaluateLocalCompletenessGate({
          snapshot: targetSession.researchSnapshot,
          session: {
            ...targetSession,
            audit: mergedAudit,
            externalSources: mergedExternal,
          },
          isAndroid,
          hasYouTubeApiKey: hasYtKey,
          quotaLimited: isSnapshotQuotaLimited(targetSession.researchSnapshot),
          userOverride: targetSession.completenessOverride,
          currentFingerprint: targetFingerprint,
        });
        const counts = computeCounts({
          snapshot: targetSession.researchSnapshot,
          audit: mergedAudit,
          externalSources: mergedExternal,
          invalidRefsRejected: res.invalidRefsRejected,
          executionLog: targetSession.executionLog,
        });
        const importRec: ResearchImportRecord = {
          id: `cur_${boundId}`,
          requestId: boundId,
          stage: 'curation',
          roundIndex: curationRound,
          projectFingerprint: targetFingerprint,
          researchFingerprint: targetFingerprint,
          snapshotCapturedAt: targetSession.researchSnapshot.collectedAt,
          snapshotPlanRequestId: targetSession.researchSnapshot.planRequestId,
          importedAt: new Date().toISOString(),
          valid: true,
          errors: [],
          warnings: res.warnings,
          invalidRefsRejected: res.invalidRefsRejected,
        };
        const selectedCount =
          mergedAudit.acceptedVideos.length + mergedAudit.acceptedChannels.length;
        const prevNegCount = targetSession.negativeConstraints?.length ?? 0;
        const nextNegativeConstraints = buildNegativeConstraintsFromAudit(
          mergedAudit,
          targetSession.negativeConstraints ?? [],
        );
        const addedNegCount = Math.max(0, nextNegativeConstraints.length - prevNegCount);
        const nextDraft = buildTargetSession({
          workflowState: curationGate.sufficiencyMet
            ? 'ready_for_prompt'
            : 'curation_response_validated',
          roundsCompleted: Math.max(targetSession.roundsCompleted ?? 0, curationRound),
          audit: mergedAudit,
          externalSources: mergedExternal,
          negativeConstraints: nextNegativeConstraints,
          counts,
          sufficiencyMet: curationGate.sufficiencyMet,
          sufficiencyStatus: curationGate.status,
          sufficiencyReason: curationGate.summaryFa,
          completenessGate: curationGate,
          pendingRecuration: false,
          pendingRecurationReasonFa: undefined,
          warnings: Array.from(new Set([...(targetSession.warnings ?? []), ...res.warnings])),
          imports: [...(targetSession.imports ?? []), importRec],
        });
        const curationDiff = computeResearchImportDiff({
          stage: 'curation',
          prevSession: targetSession,
          nextSession: nextDraft,
          invalidRefsRejected: res.invalidRefsRejected,
          negativeConstraintsAdded: addedNegCount,
        });
        const next: ExternalResearchSession = { ...nextDraft, lastImportDiff: curationDiff };
        saveTargetSession(next);
        patchRuntimeFor(targetProjectId, {
          lastImportDiff: curationDiff,
          activeImportStage: null,
          manualStep: null,
          auditOpen: true,
        });
        setTargetDraft('curation', '');
        setTargetPickedFile('curation', null);
        flashTargetNotice(
          `پاسخ مرحله ۳ (Stage B) ثبت شد (${selectedCount} ارجاع معتبر، ${mergedExternal.length} منبع وب، ${res.invalidRefsRejected} ارجاع جعلی ردشده).`,
        );
        return;
      }

      // followup stage (strictly guarded by Stage 4 authorization)
      const targetStage4Auth = verifyStage4Authorization({
        session: targetSession,
        currentFingerprint: targetFingerprint,
      });
      if (!targetSession || !targetStage4Auth.authorized) {
        setTargetError(
          targetStage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ پژوهش را کامل کنید.',
        );
        return;
      }
      const expectedId =
        findLatestPackage(targetSession, 'followup')?.requestId ?? targetSession?.activeRequestId;
      if (!expectedId) {
        setTargetError('ابتدا بسته پیگیری را بسازید.');
        return;
      }
      const nextRound = computeNextFollowupRoundIndex(targetSession.roundsCompleted);
      const acceptedRequestIds = collectAcceptedRequestIds(
        targetSession,
        'followup',
        nextRound,
        targetFingerprint,
      );
      const res = validateAndImportFollowupResponse({
        rawText: trimmed,
        expectedRequestId: expectedId,
        acceptedRequestIds,
        expectedProjectFingerprint: targetFingerprint,
        expectedRoundIndex: nextRound,
        snapshot: targetSession.researchSnapshot,
        existingExternalSources: targetSession.externalSources,
      });
      if (!res.ok || !res.data) {
        const joinedErr = res.errors.join(' | ');
        setTargetValidationError('followup', joinedErr);
        setTargetError(`پاسخ پیگیری رد شد: ${joinedErr}`);
        return;
      }
      setTargetValidationError('followup', null);
      const boundId = res.matchedRequestId ?? expectedId;
      const prevSession = targetSession;
      const externalByKey = new Map(
        prevSession.externalSources.map((s) => [s.canonicalUrl ?? canonicalizeWebUrl(s.url), s]),
      );
      const addedExternal: typeof res.externalSources = [];
      let updatedExternalCount = 0;
      for (const s of res.externalSources) {
        const key = s.canonicalUrl ?? canonicalizeWebUrl(s.url);
        const existing = externalByKey.get(key);
        if (!existing) {
          externalByKey.set(key, s);
          addedExternal.push(s);
        } else {
          const upgraded = {
            ...existing,
            title: pickLongerText(s.title, existing.title) ?? existing.title,
            publisher: pickLongerText(s.publisher, existing.publisher),
            publishedAt: existing.publishedAt ?? s.publishedAt,
            eventDate: existing.eventDate ?? s.eventDate,
            doi: existing.doi ?? s.doi,
            arxivId: existing.arxivId ?? s.arxivId,
            snippet: pickLongerText(s.snippet, existing.snippet),
            supportsClaim: pickLongerText(s.supportsClaim, existing.supportsClaim),
            caveats: pickLongerText(s.caveats, existing.caveats),
          };
          if (
            upgraded.doi !== existing.doi ||
            upgraded.arxivId !== existing.arxivId ||
            upgraded.caveats !== existing.caveats ||
            upgraded.snippet !== existing.snippet ||
            upgraded.supportsClaim !== existing.supportsClaim
          ) {
            updatedExternalCount += 1;
            externalByKey.set(key, upgraded);
          }
        }
      }
      const mergedExternal = Array.from(externalByKey.values());
      const followupUpdatedEngines: EngineId[] = [];
      const hasYtFanOut = (res.data.queryFanOut?.youtubeSearch?.length ?? 0) > 0;
      const hasRadarFanOut = (res.data.queryFanOut?.opportunityRadar?.length ?? 0) > 0;
      const hasPyFanOut = (res.data.queryFanOut?.pythonScout?.length ?? 0) > 0;
      if (res.data.youtubeSearch?.query.trim() || hasYtFanOut) {
        followupUpdatedEngines.push('youtubeSearch');
      }
      if (res.data.opportunityRadar?.query.trim() || hasRadarFanOut) {
        followupUpdatedEngines.push('opportunityRadar');
      }
      if ((res.data.pythonScout?.enabled && res.data.pythonScout.topic.trim()) || hasPyFanOut) {
        followupUpdatedEngines.push('pythonScout');
      }
      if (
        (res.data.channelAnalyzerTargets?.length ?? 0) > 0 ||
        res.data.channelAnalyzerMaxTargets !== undefined ||
        res.data.channelAnalyzerMaxVideosPerChannel !== undefined
      ) {
        followupUpdatedEngines.push('channelAnalyzer');
      }
      const hasEngineUpdates = followupUpdatedEngines.length > 0;
      const mergedFanOut =
        hasYtFanOut || hasRadarFanOut || hasPyFanOut || prevSession.plan.queryFanOut
          ? {
              youtubeSearch: hasYtFanOut
                ? res.data.queryFanOut?.youtubeSearch
                : prevSession.plan.queryFanOut?.youtubeSearch,
              opportunityRadar: hasRadarFanOut
                ? res.data.queryFanOut?.opportunityRadar
                : prevSession.plan.queryFanOut?.opportunityRadar,
              pythonScout: hasPyFanOut
                ? res.data.queryFanOut?.pythonScout
                : prevSession.plan.queryFanOut?.pythonScout,
            }
          : undefined;
      const lockedDuration = resolveTargetYouTubeDuration(
        prefs.mode,
        prefs.longLength,
        prefs.shortLength,
      );
      const mergedPlan: EngineExecutionPlan = {
        ...prevSession.plan,
        approvedRequestId: prevSession.plan.approvedRequestId,
        approvedRoundIndex: prevSession.plan.approvedRoundIndex,
        approvedFingerprint: prevSession.plan.approvedFingerprint,
        approvedResearchFingerprint: prevSession.plan.approvedResearchFingerprint,
        followupUpdatedEngines: hasEngineUpdates ? followupUpdatedEngines : undefined,
        youtubeSearch: res.data.youtubeSearch?.query.trim()
          ? {
              ...prevSession.plan.youtubeSearch,
              ...res.data.youtubeSearch,
              duration: lockedDuration,
              days: Math.min(
                res.data.youtubeSearch.days ?? prevSession.plan.youtubeSearch.days,
                prevSession.plan.youtubeSearch.days,
              ),
              language: prevSession.plan.youtubeSearch.language || 'en',
              region: prevSession.plan.youtubeSearch.region,
            }
          : prevSession.plan.youtubeSearch,
        opportunityRadar: res.data.opportunityRadar?.query.trim()
          ? {
              ...prevSession.plan.opportunityRadar,
              ...res.data.opportunityRadar,
              duration: lockedDuration,
              days: Math.min(
                res.data.opportunityRadar.days ?? prevSession.plan.opportunityRadar.days,
                prevSession.plan.opportunityRadar.days,
              ),
              language: prevSession.plan.opportunityRadar.language || 'en',
              region: prevSession.plan.opportunityRadar.region,
            }
          : prevSession.plan.opportunityRadar,
        pythonScout: res.data.pythonScout?.topic.trim()
          ? { ...prevSession.plan.pythonScout, ...res.data.pythonScout }
          : prevSession.plan.pythonScout,
        ...(mergedFanOut ? { queryFanOut: mergedFanOut } : {}),
        channelAnalyzerTargets: Array.from(
          new Set([
            ...prevSession.plan.channelAnalyzerTargets,
            ...(res.data.channelAnalyzerTargets ?? []).map((t) =>
              typeof t === 'string' ? t : t.target,
            ),
          ]),
        ),
        ...(res.data.channelAnalyzerMaxTargets !== undefined
          ? { channelAnalyzerMaxTargets: res.data.channelAnalyzerMaxTargets }
          : {}),
        ...(res.data.channelAnalyzerMaxVideosPerChannel !== undefined
          ? { channelAnalyzerMaxVideosPerChannel: res.data.channelAnalyzerMaxVideosPerChannel }
          : {}),
      };
      const existingClaimKeys = new Set(
        (prevSession.audit.factClaims ?? []).map((fc) => fc.claim.trim().toLowerCase()),
      );
      const addedFactClaims = (res.validatedFactClaims ?? res.data.factClaims ?? []).filter(
        (fc) => !existingClaimKeys.has(fc.claim.trim().toLowerCase()),
      );
      const existingRejectedKeys = new Set(
        prevSession.audit.rejectedItems.map((r) => `${r.tab}:${r.idOrHandle.toLowerCase()}`),
      );
      const incomingRejected =
        res.validatedRejectedRecords ??
        (res.data.rejectedRecords ?? []).map((r) => ({
          tab: r.engineId,
          idOrHandle: r.recordId,
          label: r.label ?? r.recordId,
          reason: r.reason,
        }));
      const addedRejectedItems = incomingRejected.filter(
        (r) => !existingRejectedKeys.has(`${r.tab}:${r.idOrHandle.toLowerCase()}`),
      );
      const mergedEpisodeBrief = res.data.episodeBrief
        ? {
            unfairAdvantageAngle:
              res.data.episodeBrief.unfairAdvantageAngle ||
              prevSession.audit.episodeBrief?.unfairAdvantageAngle ||
              '',
            keyPhysicalMechanisms: res.data.episodeBrief.keyPhysicalMechanisms?.length
              ? res.data.episodeBrief.keyPhysicalMechanisms
              : (prevSession.audit.episodeBrief?.keyPhysicalMechanisms ?? []),
            commonMisconceptions: res.data.episodeBrief.commonMisconceptions?.length
              ? res.data.episodeBrief.commonMisconceptions
              : (prevSession.audit.episodeBrief?.commonMisconceptions ?? []),
            openQuestions: res.data.episodeBrief.openQuestions?.length
              ? res.data.episodeBrief.openQuestions
              : (prevSession.audit.episodeBrief?.openQuestions ?? []),
            recommendedTitles: res.data.episodeBrief.recommendedTitles?.length
              ? res.data.episodeBrief.recommendedTitles
              : (prevSession.audit.episodeBrief?.recommendedTitles ?? []),
            recommendedHooks: res.data.episodeBrief.recommendedHooks?.length
              ? res.data.episodeBrief.recommendedHooks
              : (prevSession.audit.episodeBrief?.recommendedHooks ?? []),
            seoPrimaryKeywords: res.data.episodeBrief.seoPrimaryKeywords?.length
              ? res.data.episodeBrief.seoPrimaryKeywords
              : (prevSession.audit.episodeBrief?.seoPrimaryKeywords ?? []),
            disambiguatedSearchQueries: res.data.episodeBrief.disambiguatedSearchQueries?.length
              ? res.data.episodeBrief.disambiguatedSearchQueries
              : (prevSession.audit.episodeBrief?.disambiguatedSearchQueries ?? []),
            persianSummaryFa:
              res.data.episodeBrief.persianSummaryFa ||
              prevSession.audit.episodeBrief?.persianSummaryFa ||
              '',
            executiveSummary:
              res.data.episodeBrief.executiveSummary ||
              prevSession.audit.episodeBrief?.executiveSummary ||
              '',
          }
        : prevSession.audit.episodeBrief;
      const toWebFinding = (s: (typeof res.externalSources)[number]) => ({
        title: s.title,
        url: s.url,
        canonicalUrl: s.canonicalUrl,
        domain: s.domain,
        sourceName: s.publisher ?? s.domain ?? 'External Web',
        sourceType: s.sourceType,
        publishedOrYear: s.publishedAt ?? s.eventDate ?? 'n/a',
        publishedAt: s.publishedAt,
        eventDate: s.eventDate,
        retrievedAt: s.retrievedAt,
        doi: s.doi,
        arxivId: s.arxivId,
        keyFact: s.snippet ?? s.supportsClaim ?? s.title,
        caveats: s.caveats,
        epistemicStatus: s.epistemicStatus ?? 'news',
        isPreprint: s.isPreprint,
        peerReviewed: s.peerReviewed,
        verificationStatus: 'ai_reported_unverified' as const,
      });
      const webFindingByKey = new Map<string, (typeof prevSession.audit.webFindings)[number]>();
      for (const wf of prevSession.audit.webFindings) {
        const key = wf.canonicalUrl ?? canonicalizeWebUrl(wf.url);
        webFindingByKey.set(key, wf);
      }
      for (const s of res.externalSources) {
        const key = s.canonicalUrl ?? canonicalizeWebUrl(s.url);
        const existing = webFindingByKey.get(key);
        const incoming = toWebFinding(s);
        if (!existing) {
          webFindingByKey.set(key, incoming);
        } else {
          webFindingByKey.set(key, {
            ...existing,
            title: pickLongerText(incoming.title, existing.title) ?? existing.title,
            sourceName: existing.sourceName || incoming.sourceName,
            publishedAt: existing.publishedAt ?? incoming.publishedAt,
            eventDate: existing.eventDate ?? incoming.eventDate,
            publishedOrYear:
              existing.publishedOrYear !== 'n/a'
                ? existing.publishedOrYear
                : incoming.publishedOrYear,
            doi: existing.doi ?? incoming.doi,
            arxivId: existing.arxivId ?? incoming.arxivId,
            keyFact: pickLongerText(incoming.keyFact, existing.keyFact) ?? existing.keyFact,
            caveats: pickLongerText(incoming.caveats, existing.caveats),
          });
        }
      }
      const mergedFollowupAngles = (() => {
        if (!res.data.candidateAngles?.length) return prevSession.audit.candidateAngles;
        const seen = new Set<string>();
        const combined: NonNullable<ExternalResearchSession['audit']['candidateAngles']> = [];
        for (const angle of [
          ...res.data.candidateAngles,
          ...(prevSession.audit.candidateAngles ?? []),
        ]) {
          const key = angle.title.trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          combined.push(angle);
        }
        return combined.length > 0 ? combined : prevSession.audit.candidateAngles;
      })();
      const nextAudit = {
        ...prevSession.audit,
        factClaims: [...(prevSession.audit.factClaims ?? []), ...addedFactClaims],
        rejectedItems: [...prevSession.audit.rejectedItems, ...addedRejectedItems],
        channelInsights: unionStringArrays(
          prevSession.audit.channelInsights,
          res.data.channelInsights,
        ),
        titleAndHookSignals: unionStringArrays(
          prevSession.audit.titleAndHookSignals,
          res.data.titleAndHookSignals,
        ),
        productionResearchNeeds: unionStringArrays(
          prevSession.audit.productionResearchNeeds,
          res.data.productionResearchNeeds,
        ),
        ...(mergedFollowupAngles ? { candidateAngles: mergedFollowupAngles } : {}),
        ...(mergedEpisodeBrief ? { episodeBrief: mergedEpisodeBrief } : {}),
        gapProgress: mergeGapProgress(prevSession.audit.gapProgress, res.data.gapProgress),
        unresolvedClaimRefsCount:
          (prevSession.audit.unresolvedClaimRefsCount ?? 0) + (res.unresolvedClaimRefsCount ?? 0),
        completenessNoteFa:
          res.data.completenessNoteFa ||
          res.data.completenessNote ||
          prevSession.audit.completenessNoteFa,
        webFindings: Array.from(webFindingByKey.values()),
      };
      const prevNegCount = prevSession.negativeConstraints?.length ?? 0;
      const nextNegativeConstraints = buildNegativeConstraintsFromAudit(
        nextAudit,
        prevSession.negativeConstraints ?? [],
      );
      const addedNegCount = Math.max(0, nextNegativeConstraints.length - prevNegCount);
      const counts = computeCounts({
        snapshot: prevSession.researchSnapshot,
        audit: nextAudit,
        externalSources: mergedExternal,
        invalidRefsRejected: prevSession.counts.invalidRefsRejected,
        executionLog: prevSession.executionLog,
      });
      const followupGate = evaluateLocalCompletenessGate({
        snapshot: prevSession.researchSnapshot,
        session: {
          ...prevSession,
          plan: mergedPlan,
          audit: nextAudit,
          externalSources: mergedExternal,
        },
        isAndroid,
        hasYouTubeApiKey: hasYtKey,
        quotaLimited: isSnapshotQuotaLimited(prevSession.researchSnapshot),
        userOverride: prevSession.completenessOverride,
        currentFingerprint: targetFingerprint,
      });
      const importRec: ResearchImportRecord = {
        id: `fup_${boundId}`,
        requestId: boundId,
        stage: 'followup',
        roundIndex: nextRound,
        projectFingerprint: targetFingerprint,
        researchFingerprint: targetFingerprint,
        importedAt: new Date().toISOString(),
        valid: true,
        errors: [],
        warnings: res.warnings,
      };
      const nextDraft = buildTargetSession({
        workflowState: hasEngineUpdates
          ? 'discovery_response_validated'
          : followupGate.sufficiencyMet
            ? 'ready_for_prompt'
            : 'curation_response_validated',
        roundsCompleted: nextRound,
        plan: mergedPlan,
        audit: nextAudit,
        externalSources: mergedExternal,
        negativeConstraints: nextNegativeConstraints,
        counts,
        sufficiencyMet: followupGate.sufficiencyMet,
        sufficiencyStatus: followupGate.status,
        sufficiencyReason: followupGate.summaryFa,
        completenessGate: followupGate,
        warnings: Array.from(new Set([...(prevSession.warnings ?? []), ...res.warnings])),
        imports: [...(prevSession.imports ?? []), importRec],
      });
      const followupDiff = computeResearchImportDiff({
        stage: 'followup',
        prevSession,
        nextSession: nextDraft,
        invalidRefsRejected: 0,
        negativeConstraintsAdded: addedNegCount,
      });
      const next: ExternalResearchSession = { ...nextDraft, lastImportDiff: followupDiff };
      saveTargetSession(next);
      patchRuntimeFor(targetProjectId, {
        lastImportDiff: followupDiff,
        activeImportStage: null,
        manualStep: null,
        ...(hasEngineUpdates ? { planOpen: true } : { auditOpen: true }),
      });
      setTargetDraft('followup', '');
      setTargetPickedFile('followup', null);
      const updatedSuffix =
        updatedExternalCount > 0 ? `، ${updatedExternalCount} منبع تکمیل شد` : '';
      flashTargetNotice(
        hasEngineUpdates
          ? `پاسخ پیگیری انباشت شد (+${addedExternal.length} منبع وب جدید${updatedSuffix} و کوئری‌های تکمیلی آماده اجرا).`
          : `پاسخ پیگیری انباشت شد (+${addedExternal.length} منبع وب جدید${updatedSuffix} بدون حذف نتایج قبلی).`,
      );
    } catch (err: unknown) {
      patchRuntimeFor(targetProjectId, {
        errorMsg:
          err instanceof Error ? err.message : 'پردازش و ثبت پاسخ هوش مصنوعی با خطا مواجه شد.',
      });
    } finally {
      importInFlightRef.current = false;
    }
  };

  const handlePickFileForStage = async (stage: ImportStage) => {
    if (filePickInFlightRef.current) return;
    const targetProjectId = projectId;
    const isTargetCurrent = () =>
      mountedRef.current && latestProjectIdRef.current === targetProjectId;
    if (stage === 'discovery' && !stage1SettingsGate.unlocked) {
      setErrorMsg(stage1SettingsGate.reasonFa);
      return;
    }
    if (stage === 'curation' && !snapshotLink.linked) {
      setErrorMsg(snapshotLink.reasonFa || 'مرحله ۳ قفل است: ابتدا مراحل ۱ و ۲ را تکمیل کنید.');
      return;
    }
    if (stage === 'followup' && !stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ را کامل کنید.');
      return;
    }
    filePickInFlightRef.current = true;
    patchRuntimeFor(targetProjectId, { activeImportStage: stage, errorMsg: '' });
    let pendingContent: string | null = null;
    try {
      await runStudioConcurrentTask({
        projectId: targetProjectId,
        kind: 'file_import',
        labelFa: 'خواندن فایل پاسخ AI',
        resourceKey: 'file_picker',
        execute: async () => {
          const picked = await pickUtf8TextFile();
          if (picked.cancelled) return;
          if (picked.candidates && picked.candidates.length > 0) {
            patchRuntimeFor(targetProjectId, {
              safCandidates: { stage, items: picked.candidates },
              noticeMsg: 'چند فایل پیدا شد — روی نام فایل پاسخ موردنظر بزنید.',
            });
            return;
          }
          if (!picked.ok || !picked.content) {
            patchRuntimeFor(targetProjectId, {
              safCandidates: null,
              errorMsg: picked.error ?? 'فایل خوانده نشد. می‌توانید متن JSON را Paste کنید.',
            });
            return;
          }
          pendingContent = picked.content;
          patchRuntimeFor(targetProjectId, {
            safCandidates: null,
            noticeMsg: `فایل «${picked.fileName || 'response.json'}» بارگذاری شد (${picked.content.length.toLocaleString()} کاراکتر). در حال اعتبارسنجی…`,
          });
          const rt = usePipelineRuntime.getState();
          rt.setImportDraft(targetProjectId, stage, picked.content);
          rt.setLastPickedFile(targetProjectId, stage, {
            name: picked.fileName || 'response.json',
            bytes: picked.content.length,
          });
        },
      });
    } catch (err: unknown) {
      patchRuntimeFor(targetProjectId, {
        safCandidates: null,
        errorMsg:
          err instanceof Error
            ? err.message
            : 'انتخاب یا خواندن فایل با خطا مواجه شد؛ متن JSON را Paste کنید.',
      });
    } finally {
      filePickInFlightRef.current = false;
    }
    if (pendingContent) {
      await applyImportedText(
        stage,
        pendingContent,
        isTargetCurrent() ? undefined : targetProjectId,
      );
    }
  };

  const handleSelectSafCandidate = async (candidate: PickTextFileCandidate) => {
    if (filePickInFlightRef.current) return;
    const targetProjectId = projectId;
    const targetSaf =
      usePipelineRuntime.getState().byProject[targetProjectId]?.safCandidates ?? safCandidates;
    if (!targetSaf) return;
    const targetStage = targetSaf.stage;
    filePickInFlightRef.current = true;
    let loadedContent: string | null = null;
    try {
      await runStudioConcurrentTask({
        projectId: targetProjectId,
        kind: 'file_import',
        labelFa: 'خواندن فایل انتخاب‌شده',
        resourceKey: 'file_picker',
        execute: async () => {
          const loaded = await readAndroidSafTextFile(candidate.uri);
          if (!loaded.ok || !loaded.content) {
            patchRuntimeFor(targetProjectId, {
              errorMsg: loaded.error ?? 'خواندن فایل انتخاب‌شده ناموفق بود.',
            });
            return;
          }
          loadedContent = loaded.content;
          patchRuntimeFor(targetProjectId, { safCandidates: null });
          const rt = usePipelineRuntime.getState();
          rt.setImportDraft(targetProjectId, targetStage, loaded.content);
          rt.setLastPickedFile(targetProjectId, targetStage, {
            name: loaded.fileName || candidate.name,
            bytes: loaded.content.length,
          });
        },
      });
    } catch (err: unknown) {
      patchRuntimeFor(targetProjectId, {
        errorMsg: err instanceof Error ? err.message : 'خواندن فایل انتخاب‌شده با خطا مواجه شد.',
      });
    } finally {
      filePickInFlightRef.current = false;
    }
    if (loadedContent) {
      await applyImportedText(targetStage, loadedContent, targetProjectId);
    }
  };

  const handlePasteFromClipboard = async (stageOverride?: ImportStage) => {
    const targetProjectId = projectId;
    const targetStage = stageOverride ?? activeImportStage ?? 'discovery';
    patchRuntimeFor(targetProjectId, { activeImportStage: targetStage });
    try {
      const text = await Clipboard.getStringAsync();
      if (!text.trim()) {
        patchRuntimeFor(targetProjectId, { errorMsg: 'کلیپ‌بورد خالی است.' });
        return;
      }
      const rt = usePipelineRuntime.getState();
      rt.setImportDraft(targetProjectId, targetStage, text);
      rt.setLastPickedFile(targetProjectId, targetStage, null);
      patchRuntimeFor(targetProjectId, {
        errorMsg: '',
        noticeMsg: `متن از کلیپ‌بورد چسبانده شد (${text.length.toLocaleString()} کاراکتر). روی «اعتبارسنجی و Import» بزنید.`,
      });
    } catch {
      patchRuntimeFor(targetProjectId, {
        errorMsg: 'خواندن کلیپ‌بورد مجاز نیست؛ متن را داخل کادر بچسبانید.',
      });
    }
  };

  const handleRunEngines = async (onlyEngines?: EngineId[], fromFollowup = false) => {
    if (busy) return;
    flushRegisteredInputs(inputFlushRegistryRef);
    if (!stage1Auth.authorized) {
      setErrorMsg(stage1Auth.reasonFa);
      return;
    }
    if (fromFollowup && (!followupAuth.authorized || followupAuth.updatedEngines.length === 0)) {
      setErrorMsg(followupAuth.reasonFa);
      return;
    }
    const targetEngines = fromFollowup ? followupAuth.updatedEngines : onlyEngines;
    const ytKey = await getKey();
    setHasYtKey(Boolean(ytKey));
    if (!ytKey) {
      setErrorMsg(
        'کلید YouTube Data API تنظیم نشده است. از بخش Library → Data Connections کلید را ذخیره کنید.',
      );
      return;
    }
    const plan = buildEditedPlanFromInputs();
    const needsYoutubeQuery = !targetEngines || targetEngines.includes('youtubeSearch');
    const needsRadarQuery = !targetEngines || targetEngines.includes('opportunityRadar');
    const needsPythonTopic = isAndroid && (!targetEngines || targetEngines.includes('pythonScout'));
    if (needsYoutubeQuery && !hasValidEnglishSearchQuery(plan.youtubeSearch.query)) {
      setErrorMsg('کوئری YouTube Search باید دارای عبارت انگلیسی معتبر باشد.');
      return;
    }
    if (
      needsRadarQuery &&
      plan.opportunityRadar.query.trim() &&
      !hasValidEnglishSearchQuery(plan.opportunityRadar.query)
    ) {
      setErrorMsg('کوئری Opportunity Radar باید دارای عبارت انگلیسی معتبر باشد.');
      return;
    }
    if (
      needsPythonTopic &&
      plan.pythonScout.enabled &&
      plan.pythonScout.topic.trim() &&
      !hasValidEnglishSearchQuery(plan.pythonScout.topic)
    ) {
      setErrorMsg('موضوع Python Scout باید دارای عبارت انگلیسی معتبر باشد.');
      return;
    }
    const boundRequestId = fromFollowup
      ? followupAuth.importRecord?.requestId
      : plan.approvedRequestId;
    const runningSession = ensureBaseSession({
      workflowState: 'local_research_running',
      plan,
    });
    const saveDirectlyToStore = (next: ExternalResearchSession) => {
      // Save directly into Zustand store by projectId so leaving this screen NEVER drops results.
      useResearch.getState().setProjectResearchSession(projectId, next);
    };
    const baseSnapshotAtStart = session?.researchSnapshot;
    const baseAuditAtStart = session?.audit ?? {
      acceptedVideos: [],
      acceptedChannels: [],
      rejectedItems: [],
      webFindings: [],
      qualityPassed: false,
      refinementNeeded: false,
      completenessNoteFa: '',
    };
    const baseExternalAtStart = session?.externalSources ?? [];
    const baseInvalidRefsAtStart = session?.counts.invalidRefsRejected;
    const baseWarningsAtStart = session?.warnings ?? [];
    const baseOverrideAtStart = session?.completenessOverride;
    const basePendingReasonAtStart = session?.pendingRecurationReasonFa;
    const basePendingFlagAtStart = session?.pendingRecuration;

    await startPipelineBackgroundTask({
      projectId,
      topic,
      targetEngines,
      initialProgress: {
        engineId: 'youtubeSearch',
        status: 'running',
        messageFa: 'شروع اجرای چهار موتور محلی در پس‌زمینه…',
        completedCount: 0,
        totalCount: targetEngines?.length ?? (isAndroid ? 4 : 3),
      },
      runningSession,
      onSaveSession: saveDirectlyToStore,
      execute: async ({ signal, onProgress }) => {
        const res = await runFourLocalEnginesFromPlan({
          topic,
          plan,
          youtubeApiKey: ytKey,
          isAndroid,
          existingSnapshot: targetEngines ? baseSnapshotAtStart : undefined,
          onlyEngines: targetEngines,
          planRequestId: boundRequestId,
          planFingerprint: fingerprint,
          enableEmptyQueryRecovery: false,
          preserveExternalAiQueries: true,
          signal,
          onProgress,
        });
        // Red-Team #12: Read the latest session state right before committing so concurrent user edits are preserved.
        const latestSession =
          useResearch.getState().researchSessionsByProject[projectId] ?? runningSession;
        const latestAudit = latestSession.audit ?? baseAuditAtStart;
        const latestExternal = latestSession.externalSources ?? baseExternalAtStart;
        const latestInvalidRefs =
          latestSession.counts?.invalidRefsRejected ?? baseInvalidRefsAtStart;
        const latestWarnings = latestSession.warnings ?? baseWarningsAtStart;
        const latestOverride = latestSession.completenessOverride ?? baseOverrideAtStart;
        const latestPendingFlag = latestSession.pendingRecuration ?? basePendingFlagAtStart;
        const latestPendingReason =
          latestSession.pendingRecurationReasonFa ?? basePendingReasonAtStart;
        const coreOkCount = [
          res.statuses.youtubeSearch,
          res.statuses.opportunityRadar,
          res.statuses.channelAnalyzer,
          ...(isAndroid ? [res.statuses.pythonScout] : []),
        ].filter((s) => s === 'complete').length;
        const anyFailed = Object.values(res.statuses).some((s) => s === 'failed');
        const counts = computeCounts({
          snapshot: res.snapshot,
          audit: latestAudit,
          externalSources: latestExternal,
          invalidRefsRejected: latestInvalidRefs,
          executionLog: res.executionLog,
        });
        const freshYtKey = await getKey().catch(() => ytKey);
        const gateAfterRun = evaluateLocalCompletenessGate({
          snapshot: res.snapshot,
          session: {
            ...latestSession,
            researchSnapshot: res.snapshot,
            audit: latestAudit,
          },
          isAndroid,
          hasYouTubeApiKey: Boolean(freshYtKey),
          quotaLimited: isSnapshotQuotaLimited(res.snapshot),
          userOverride: latestOverride,
          currentFingerprint: fingerprint,
        });
        const hadPreviousCuration =
          latestAudit.acceptedVideos.length > 0 ||
          latestAudit.acceptedChannels.length > 0 ||
          latestExternal.length > 0 ||
          latestAudit.webFindings.length > 0;
        const nextSession: ExternalResearchSession = {
          ...latestSession,
          workflowState:
            coreOkCount === 0 || anyFailed ? 'local_research_partial' : 'local_research_complete',
          plan,
          researchSnapshot: res.snapshot,
          executionLog: res.executionLog,
          counts,
          sufficiencyMet: gateAfterRun.sufficiencyMet,
          sufficiencyStatus: gateAfterRun.status,
          sufficiencyReason: gateAfterRun.summaryFa,
          completenessGate: gateAfterRun,
          pendingRecuration: hadPreviousCuration ? true : latestPendingFlag,
          pendingRecurationReasonFa: hadPreviousCuration
            ? 'داده‌های ۴ موتور پس از ممیزی Stage B به‌روزرسانی شدند؛ برای پوشش موارد جدید، بسته Stage B را دوباره خروجی بگیرید و Import کنید.'
            : latestPendingReason,
          warnings: Array.from(new Set([...latestWarnings, ...res.warnings])),
          channelExtractionNote: res.channelExtractionNote,
          completedAt: new Date().toISOString(),
        };
        return {
          nextSession,
          noticeMsg: `اجرای موتورها انجام شد: YT=${res.snapshot.youtubeSearch.records.length} · Radar=${res.snapshot.opportunityRadar.records.length} · Python=${res.snapshot.pythonScout.records.length} · Channels=${res.snapshot.channelAnalyzer.channels.length}.`,
        };
      },
      onAbortSession: () => {
        const cur = useResearch.getState().researchSessionsByProject[projectId] ?? runningSession;
        const curAudit = cur.audit;
        const hadCuratedData =
          (curAudit?.acceptedVideos.length ?? 0) > 0 ||
          (curAudit?.acceptedChannels.length ?? 0) > 0 ||
          (cur.externalSources?.length ?? 0) > 0 ||
          (curAudit?.webFindings.length ?? 0) > 0;
        const workflowState: ExternalResearchSession['workflowState'] = hadCuratedData
          ? cur.sufficiencyMet
            ? 'ready_for_prompt'
            : 'curation_response_validated'
          : cur.researchSnapshot || baseSnapshotAtStart
            ? 'local_research_partial'
            : 'discovery_response_validated';
        return {
          ...cur,
          workflowState,
          completedAt: new Date().toISOString(),
        };
      },
      onFailureSession: () => {
        const cur = useResearch.getState().researchSessionsByProject[projectId] ?? runningSession;
        const curAudit = cur.audit;
        const hadCuratedData =
          (curAudit?.acceptedVideos.length ?? 0) > 0 ||
          (curAudit?.acceptedChannels.length ?? 0) > 0 ||
          (cur.externalSources?.length ?? 0) > 0 ||
          (curAudit?.webFindings.length ?? 0) > 0;
        const workflowState: ExternalResearchSession['workflowState'] = hadCuratedData
          ? cur.sufficiencyMet
            ? 'ready_for_prompt'
            : 'curation_response_validated'
          : 'local_research_partial';
        return {
          ...cur,
          workflowState,
          completedAt: new Date().toISOString(),
        };
      },
    });
  };

  const snap = session?.researchSnapshot;
  const failedOrEmptyEngines: EngineId[] = snap
    ? (
        ['youtubeSearch', 'opportunityRadar', 'pythonScout', 'channelAnalyzer'] as EngineId[]
      ).filter((id) => {
        const st = snap[id].status;
        if (id === 'pythonScout' && !isAndroid) return false;
        return st === 'failed' || st === 'empty';
      })
    : [];

  const handleApplyCompletenessOverride = () => {
    if (!session || !gate) return;
    flushRegisteredInputs(inputFlushRegistryRef);
    if (!stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa);
      return;
    }
    const latestReason =
      usePipelineRuntime.getState().byProject[projectId]?.overrideReasonDraft ??
      overrideReasonDraft;
    const reason = latestReason.trim();
    if (reason.length < 8) {
      setErrorMsg('برای عبور استثنایی از دروازه تکمیل، دلیل شفاف (حداقل ۸ کاراکتر) بنویسید.');
      return;
    }
    const overrideInfo = {
      enabled: true,
      reason,
      overriddenAt: new Date().toISOString(),
      overriddenGaps: gate.gaps,
    };
    const nextGate = evaluateLocalCompletenessGate({
      snapshot: session.researchSnapshot,
      session,
      isAndroid,
      hasYouTubeApiKey: hasYtKey,
      quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
      userOverride: overrideInfo,
      currentFingerprint: fingerprint,
    });
    if (!nextGate.sufficiencyMet) {
      setErrorMsg(
        'عبور دستی (Override) نمی‌تواند نبود پاسخ مرحله ۱، ناسازگاری پوشش Stage B، انتخاب خالی یا ارجاع‌های حل‌نشده را دور بزند.',
      );
      return;
    }
    onSaveSession(
      ensureBaseSession({
        completenessOverride: overrideInfo,
        completenessGate: nextGate,
        sufficiencyMet: nextGate.sufficiencyMet,
        sufficiencyStatus: nextGate.status,
        sufficiencyReason: nextGate.summaryFa,
        workflowState: nextGate.sufficiencyMet ? 'ready_for_prompt' : session.workflowState,
      }),
    );
    setOverrideOpen(false);
    flashNotice('تایید استثنایی کاربر ثبت شد و پرامپت نهایی با ذکر شفاف کمبودها آماده است.');
  };

  const handleClearCompletenessOverride = () => {
    if (!session) return;
    const nextGate = evaluateLocalCompletenessGate({
      snapshot: session.researchSnapshot,
      session,
      isAndroid,
      hasYouTubeApiKey: hasYtKey,
      quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
      currentFingerprint: fingerprint,
    });
    onSaveSession(
      ensureBaseSession({
        completenessOverride: undefined,
        completenessGate: nextGate,
        sufficiencyMet: nextGate.sufficiencyMet,
        sufficiencyStatus: nextGate.status,
        sufficiencyReason: nextGate.summaryFa,
        workflowState: nextGate.sufficiencyMet ? 'ready_for_prompt' : 'curation_response_validated',
      }),
    );
    flashNotice('تایید استثنایی حذف شد؛ دروازه تکمیل دوباره سخت‌گیرانه اعمال می‌شود.');
  };

  const activeExternalImportDraft = activeImportStage
    ? (importDrafts[activeImportStage] ?? '')
    : '';
  const commitActiveImportDraft = useCallback(
    (nextVal: string) => {
      if (!activeImportStage) return;
      usePipelineRuntime.getState().setImportDraft(projectId, activeImportStage, nextVal);
    },
    [activeImportStage, projectId],
  );
  const {
    value: bufferedStageDraft,
    handleChangeText: handleChangeStageDraft,
    flushNow: flushStageDraftNow,
  } = useBufferedDraftValue({
    externalValue: activeExternalImportDraft,
    onCommit: commitActiveImportDraft,
    delayMs: 180,
    flushRegistryRef: inputFlushRegistryRef,
  });

  const renderInlineImportDrawer = (stage: ImportStage) => {
    if (activeImportStage !== stage) return null;
    const stageDraft = bufferedStageDraft;
    const pickedMeta = lastPickedFiles[stage];
    return (
      <View style={styles.importBox}>
        <View style={styles.headerRow}>
          <Text style={[styles.stepTitle, styles.faRtl]}>
            {stage === 'discovery'
              ? 'وارد کردن پاسخ JSON مرحله ۱ (پلان)'
              : stage === 'curation'
                ? 'وارد کردن پاسخ JSON مرحله ۳ (Stage B — ممیزی و منابع وب)'
                : 'وارد کردن پاسخ JSON پیگیری (Follow-up)'}
          </Text>
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel="بستن کادر وارد کردن پاسخ"
            onPress={() => {
              flushStageDraftNow();
              setActiveImportStage(null);
            }}
            hitSlop={8}
          >
            <X size={16} color={palette.quiet} />
          </FastPressable>
        </View>
        {/* Validation action stays at top above the scrollable JSON box; Paste & Upload live exclusively in the stage header bar above. */}
        <View style={styles.btnRow}>
          <Action
            title="اعتبارسنجی و Import"
            primary
            disabled={!stageDraft.trim()}
            onPress={() => {
              flushStageDraftNow();
              void applyImportedText(stage, stageDraft);
            }}
            icon={<ShieldCheck size={14} color={palette.black} strokeWidth={2} />}
          />
          {stageDraft.length > 0 && (
            <Action
              title="پاک کردن"
              onPress={() => {
                handleChangeStageDraft('');
                setImportDraftForStage(stage, '');
                setLastPickedFileForStage(stage, null);
                setErrorMsg('');
              }}
              icon={<X size={13} color={palette.quiet} strokeWidth={2} />}
            />
          )}
        </View>
        {(stageDraft.length > 0 || pickedMeta) && (
          <Text style={[styles.inputLabel, styles.faRtl]}>
            {displayFaText(
              `${pickedMeta ? `فایل: ${pickedMeta.name} · ` : ''}${stageDraft.length.toLocaleString()} کاراکتر آماده اعتبارسنجی`,
            )}
          </Text>
        )}
        {!!errorMsg && <ErrorBanner>{errorMsg}</ErrorBanner>}
        {!!lastValidationErrors[stage] && (
          <View style={styles.btnRow}>
            <Action
              title="کپی پرامپت اصلاح برای AI خارجی"
              onPress={() => {
                const pkg = findLatestPackage(session, stage);
                const repair = buildExternalAiRepairPrompt({
                  stage,
                  rawError: lastValidationErrors[stage] ?? '',
                  requestId: pkg?.requestId ?? session?.activeRequestId,
                  projectFingerprint: fingerprint,
                  roundIndex: pkg?.roundIndex ?? 1,
                });
                void Clipboard.setStringAsync(repair).then(() => {
                  flashNotice('پرامپت دقیق اصلاح JSON کپی شد؛ به هوش مصنوعی خارجی بده تا اصلاح کند.');
                });
              }}
              icon={<Wrench size={13} color={palette.amber} strokeWidth={2} />}
            />
          </View>
        )}
        {!!noticeMsg && (
          <View style={styles.noticeBox}>
            <CheckCircle2 size={14} color={palette.live} strokeWidth={2} />
            <Text style={[styles.noticeText, styles.faRtl]}>{displayFaText(noticeMsg)}</Text>
          </View>
        )}
        {safCandidates && safCandidates.stage === stage && safCandidates.items.length > 0 && (
          <View style={styles.auditDetails}>
            <Text style={[styles.inputLabel, styles.faRtl]}>
              چند فایل در پوشه پیدا شد — فایل پاسخ موردنظر را انتخاب کنید:
            </Text>
            <View style={styles.btnRow}>
              {safCandidates.items.slice(0, 8).map((cand) => (
                <FastPressable
                  key={cand.uri}
                  onPress={() => void handleSelectSafCandidate(cand)}
                  style={styles.miniChip}
                >
                  <Text style={[styles.miniChipText, styles.enLtr]}>{cand.name}</Text>
                </FastPressable>
              ))}
            </View>
          </View>
        )}
        <TextInput
          value={stageDraft}
          onChangeText={handleChangeStageDraft}
          onBlur={flushStageDraftNow}
          placeholder="پاسخ JSON یا خروجی ```json ... ``` را اینجا بچسبانید..."
          placeholderTextColor={palette.quiet}
          multiline
          scrollEnabled
          textAlignVertical="top"
          style={[styles.input, styles.multilineInput, styles.enLtr]}
        />
      </View>
    );
  };

  return (
    <View style={styles.card}>
      {/* Compact Header */}
      <View style={styles.headerRow}>
        <View style={styles.titleGroup}>
          <Sparkles size={15} color={palette.accent} strokeWidth={2} />
          <Text style={[styles.cardTitle, styles.faRtl]}>تحقیق ۴ موتوره با هوش مصنوعی خارجی</Text>
        </View>
        <FastPressable
          accessibilityRole="button"
          onPress={() => setShowAllSteps((prev) => !prev)}
          style={styles.viewToggleChip}
        >
          <Text style={[styles.miniLinkText, styles.faRtl]}>
            {showAllSteps ? 'نمای مرحله‌ای' : 'نمایش همه'}
          </Text>
        </FastPressable>
      </View>

      <Text style={[styles.subtext, styles.faRtl]}>
        {session ? `وضعیت فعلی: ${workflowLabelFa(session.workflowState)} · ` : ''}
        بسته را به هر AI بدهید و خروجی JSON را برگردانید (موتورهای اپ روی دستگاه اجرا می‌شوند).
      </Text>

      {/* Clean Tabular 4-Engine Metric Row */}
      <View style={styles.engineStrip}>
        {(
          [
            {
              id: 'youtubeSearch' as const,
              label: 'یوتیوب',
              count: snap?.youtubeSearch.records.length ?? 0,
            },
            {
              id: 'opportunityRadar' as const,
              label: 'رادار',
              count: snap?.opportunityRadar.records.length ?? 0,
            },
            {
              id: 'pythonScout' as const,
              label: 'پایتون',
              count: snap?.pythonScout.records.length ?? 0,
            },
            {
              id: 'channelAnalyzer' as const,
              label: 'کانال',
              count: snap?.channelAnalyzer.channels.length ?? 0,
            },
          ] as const
        ).map((item, idx) => {
          const st = snap?.[item.id].status;
          const color =
            st === 'ok'
              ? palette.live
              : st === 'failed'
                ? palette.danger
                : st === 'empty'
                  ? palette.amber
                  : palette.quiet;
          return (
            <View key={item.id} style={styles.engineStripWrap}>
              {idx > 0 && <View style={styles.engineDivider} />}
              <View style={styles.engineCell}>
                <View style={styles.engineValRow}>
                  {Boolean(snap) && (
                    <View style={[styles.statusDotSm, { backgroundColor: color }]} />
                  )}
                  <Text style={styles.engineVal}>{item.count}</Text>
                </View>
                <Text style={[styles.engineKey, styles.faRtl]}>{item.label}</Text>
                {Boolean(snap) && (
                  <Text style={[styles.engineStatus, { color }]}>{statusBadgeLabel(st)}</Text>
                )}
              </View>
            </View>
          );
        })}
      </View>

      {/* Silent Diagnostic & AI-File Orchestrator Brain (NO Chat / NO Autonomous Queries) */}
      <View
        style={[
          styles.brainBox,
          brainAssessment.topicDriftDetected && {
            borderColor: palette.amberBorder,
            backgroundColor: palette.amberSoft,
          },
        ]}
      >
        <View style={styles.headerRow}>
          <View style={styles.titleGroup}>
            <Brain
              size={14}
              color={brainAssessment.topicDriftDetected ? palette.amber : palette.accent}
              strokeWidth={2}
            />
            <Text style={[styles.brainTitle, styles.faRtl]}>
              مغز داخلی · آمادگی {brainAssessment.readinessScore}٪ (
              {brainAssessment.readinessLabelFa})
            </Text>
          </View>
        </View>
        <View style={styles.brainProgressTrack}>
          <View
            style={[
              styles.brainProgressFill,
              {
                width: `${Math.max(0, Math.min(100, brainAssessment.readinessScore))}%`,
                backgroundColor: brainAssessment.topicDriftDetected
                  ? palette.amber
                  : brainAssessment.readinessScore >= 80
                    ? palette.live
                    : palette.accent,
              },
            ]}
          />
        </View>
        <Text style={[styles.brainActionLine, styles.faRtl]} numberOfLines={3}>
          {displayFaText(
            `گام بعدی: ${brainAssessment.nextAction.labelFa} — ${brainAssessment.nextAction.detailFa}`,
          )}
        </Text>
        <Text style={[styles.brainSubLine, styles.faRtl]} numberOfLines={2}>
          {displayFaText(
            brainAssessment.topicDriftDetected && brainAssessment.topicDriftDetailFa
              ? brainAssessment.topicDriftDetailFa
              : brainAssessment.disambiguation.isAmbiguous &&
                  brainAssessment.disambiguation.disambiguationHintFa
                ? `${brainAssessment.channelIdentity.pillarLabelFa} · ${brainAssessment.disambiguation.disambiguationHintFa}`
                : brainAssessment.channelIdentity.crossTabSynthesisFa,
          )}
        </Text>

        {!stage1SettingsGate.unlocked && onOpenSettings && !(showAllSteps || activeStep === 1) && (
          <View style={styles.brainSmartRow}>
            <Text style={[styles.brainSmartHint, styles.faRtl]} numberOfLines={2}>
              {displayFaText(
                stage1SettingsGate.missingFieldsFa.length > 0
                  ? `فیلدهای باقی‌مانده: ${stage1SettingsGate.missingFieldsFa.join('، ')}`
                  : 'تنظیمات انتخاب شده و منتظر تأیید نهایی است.',
              )}
            </Text>
            <FastPressable
              accessibilityRole="button"
              onPress={onOpenSettings}
              style={styles.miniChip}
            >
              <Text style={[styles.miniChipText, styles.faRtl, { color: palette.accent }]}>
                تنظیمات دستی
              </Text>
            </FastPressable>
          </View>
        )}

        <FastPressable
          accessibilityRole="button"
          accessibilityState={{
            expanded: brainDetailsOpen || brainAssessment.topicDriftDetected,
          }}
          onPress={() => setBrainDetailsOpen((prev) => !prev)}
          style={styles.brainDetailsToggle}
        >
          <Text style={[styles.brainToggleLabel, styles.faRtl]}>
            {displayFaText(
              brainDetailsOpen || brainAssessment.topicDriftDetected
                ? 'بستن جزئیات و پیام‌های مغز داخلی'
                : (() => {
                    const warningCount =
                      brainAssessment.diagnosticsFa.slice(0, 3).length +
                      (epistemicHealth?.issuesFa.slice(0, 2).length ?? 0) +
                      (crossEpisodeMemory?.overlapWarningsFa.slice(0, 2).length ?? 0);
                    const detailsCount =
                      warningCount +
                      brainAssessment.insightsFa.slice(0, 4).length +
                      ((claimMatrix?.totalClaims ?? 0) > 0 ? 1 : 0) +
                      ((hookCommentClusters?.analyzedVideosCount ?? 0) > 0 ? 1 : 0) +
                      ((session?.negativeConstraints?.length ?? 0) > 0 ? 1 : 0) +
                      ((lastImportDiff ?? session?.lastImportDiff) ? 1 : 0);
                    return `جزئیات و پیام‌های مغز داخلی (${detailsCount})${warningCount > 0 ? ` · ${warningCount} هشدار` : ''}`;
                  })(),
            )}
          </Text>
          {brainDetailsOpen || brainAssessment.topicDriftDetected ? (
            <ChevronUp size={13.5} color={palette.secondary} strokeWidth={2} />
          ) : (
            <ChevronDown size={13.5} color={palette.secondary} strokeWidth={2} />
          )}
        </FastPressable>

        {(brainDetailsOpen || brainAssessment.topicDriftDetected) && (
          <View style={styles.brainDetailsBody}>
            <Text style={[styles.brainInsightLine, styles.faRtl]}>
              {displayFaText(
                'فقط با کوئری‌ها و فایل‌های تأییدشده هوش مصنوعی خارجی اجرا می‌شود؛ فیلتر نویز، ارزیابی کیفیت علمی و تست نهایی سناریو ۱۰۰٪ بر عهده هوش مصنوعی خارجی است.',
              )}
            </Text>
            <Text style={[styles.brainInsightLine, styles.faRtl]}>
              {displayFaText(`• تحلیل مرحله: ${brainAssessment.channelIdentity.stageVerdictFa}`)}
            </Text>
            {brainAssessment.diagnosticsFa.slice(0, 3).map((diag) => (
              <Text key={diag} style={[styles.warnLine, styles.faRtl]}>
                {displayFaText(`• ${diag}`)}
              </Text>
            ))}
            {brainAssessment.insightsFa.slice(0, 4).map((ins) => (
              <Text key={ins} style={[styles.brainInsightLine, styles.faRtl]}>
                {displayFaText(`• ${ins}`)}
              </Text>
            ))}
            {(epistemicHealth?.issuesFa ?? []).slice(0, 2).map((iss) => (
              <Text key={iss} style={[styles.warnLine, styles.faRtl]}>
                {displayFaText(`• ${iss}`)}
              </Text>
            ))}
            {claimMatrix && claimMatrix.totalClaims > 0 && (
              <Text style={[styles.brainInsightLine, styles.faRtl]}>
                {displayFaText(`• ${claimMatrix.summaryFa}`)}
              </Text>
            )}
            {hookCommentClusters && hookCommentClusters.analyzedVideosCount > 0 && (
              <Text style={[styles.brainInsightLine, styles.faRtl]}>
                {displayFaText(`• ${hookCommentClusters.summaryFa}`)}
              </Text>
            )}
            {(session?.negativeConstraints?.length ?? 0) > 0 && (
              <Text style={[styles.brainInsightLine, styles.faRtl]}>
                {displayFaText(
                  `• محدودیت‌های منفی ثبت‌شده برای دور بعد: ${session?.negativeConstraints?.length ?? 0} مورد`,
                )}
              </Text>
            )}
            {(crossEpisodeMemory?.overlapWarningsFa ?? []).slice(0, 2).map((warn) => (
              <Text key={warn} style={[styles.warnLine, styles.faRtl]}>
                {displayFaText(`• ${warn}`)}
              </Text>
            ))}
            {(lastImportDiff ?? session?.lastImportDiff) && (
              <Text style={[styles.brainInsightLine, styles.faRtl]}>
                {displayFaText(
                  `• آخرین Import: ${(lastImportDiff ?? session?.lastImportDiff)?.summaryFa ?? ''}`,
                )}
              </Text>
            )}
          </View>
        )}
      </View>

      {/* 4-Step Visual Stepper Rail */}
      {!showAllSteps && (
        <View style={styles.stepperRail}>
          {(
            [
              {
                step: 1 as const,
                label: '۱. پلان AI',
                done: hasStep1Done,
                locked: !stage1SettingsGate.unlocked,
              },
              {
                step: 2 as const,
                label: '۲. موتورها',
                done: hasStep2Done,
                locked: !stage1SettingsGate.unlocked || !hasStep1Done,
              },
              {
                step: 3 as const,
                label: '۳. ممیزی',
                done: hasStep3Done,
                locked: !stage1SettingsGate.unlocked || !hasStep2Done,
              },
              {
                step: 4 as const,
                label: '۴. تکمیل',
                done: hasStep4Done,
                locked: !stage1SettingsGate.unlocked || !stage4Auth.authorized,
              },
            ] as const
          ).map((item) => {
            const selected = activeStep === item.step;
            return (
              <FastPressable
                key={item.step}
                accessibilityRole="tab"
                accessibilityState={{ selected }}
                onPress={() => {
                  setManualStep(item.step);
                  setErrorMsg('');
                }}
                style={[
                  styles.stepperNode,
                  selected && styles.stepperNodeActive,
                  !selected && item.done && styles.stepperNodeDone,
                  !selected && item.locked && styles.stepperNodeLocked,
                ]}
              >
                <View style={styles.stepperNodeInner}>
                  {item.done && !selected ? (
                    <CheckCircle2 size={11} color={palette.live} strokeWidth={2.2} />
                  ) : item.locked ? (
                    <Lock size={10} color={palette.quiet} strokeWidth={2} />
                  ) : null}
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.stepperLabel,
                      styles.faRtl,
                      selected && styles.stepperLabelActive,
                      !selected && item.done && styles.stepperLabelDone,
                    ]}
                  >
                    {item.label}
                  </Text>
                </View>
              </FastPressable>
            );
          })}
        </View>
      )}

      {session?.pendingRecuration && (
        <View style={styles.pendingBanner}>
          <AlertCircle size={15} color={palette.amber} strokeWidth={2} />
          <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
            {displayFaText(
              session.pendingRecurationReasonFa ||
                'داده‌های ۴ موتور پس از ممیزی Stage B تغییر کرده‌اند؛ برای به‌روزرسانی ارجاعات معتبر، Stage B را دوباره خروجی بگیرید و Import کنید.',
            )}
          </Text>
        </View>
      )}

      {/* Stage 1: Discovery Package & AI Query Plan (Locked until manual settings confirmed) */}
      {(showAllSteps || activeStep === 1) && (
        <View key="stage-1" style={styles.stepSection}>
          <View style={styles.headerRow}>
            <Text style={[styles.stepTitle, styles.faRtl]}>
              مرحله ۱ — دریافت پلان جست‌وجو از هوش مصنوعی
            </Text>
          </View>
          {!stage1SettingsGate.unlocked ? (
            <View style={styles.lockedStageBox}>
              <View style={styles.gapRow}>
                <Lock size={15} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
                  {displayFaText(stage1SettingsGate.reasonFa)}
                </Text>
              </View>
              {!stage1SettingsGate.fieldsComplete &&
                stage1SettingsGate.missingFieldsFa.length > 0 && (
                  <Text style={[styles.stepDesc, styles.faRtl]}>
                    {displayFaText(
                      `موارد انتخاب‌نشده: ${stage1SettingsGate.missingFieldsFa.join('، ')}`,
                    )}
                  </Text>
                )}
              {onOpenSettings && (
                <Action
                  title={
                    stage1SettingsGate.fieldsComplete
                      ? 'تأیید تنظیمات و باز کردن مرحله ۱'
                      : 'تکمیل و ثبت تنظیمات دستی'
                  }
                  primary
                  onPress={onOpenSettings}
                  icon={<SlidersHorizontal size={14} color={palette.black} strokeWidth={2} />}
                />
              )}
            </View>
          ) : (
            <>
              <Text style={[styles.stepDesc, styles.faRtl]}>
                بسته مرحله ۱ را بسازید و به AI بدهید تا کوئری‌های بهینه ۴ موتور را برگرداند، سپس پاسخ
                را Import کنید.
              </Text>
              {Boolean(topic) && !/[A-Za-z]/.test(topic) && (
                <Text style={[styles.warnLine, styles.faRtl]}>
                  {displayFaText(
                    'عنوان پروژه بدون حروف انگلیسی است؛ برای دقیق‌ترین کوئری‌های یوتیوب و خروجی کاملاً انگلیسی، ترجیحاً موضوع را انگلیسی وارد کنید.',
                  )}
                </Text>
              )}
              <View style={styles.pairedGroup}>
                <Text style={[styles.pairedLabel, styles.faRtl]}>ارسال بسته پلان به AI</Text>
                <View style={styles.btnGridRow}>
                  <View style={styles.btnCell}>
                    <Action
                      title="دریافت"
                      primary={autoStep === 1}
                      onPress={() => void handleExportDiscovery(false)}
                      icon={
                        <Download
                          size={14}
                          color={autoStep === 1 ? palette.black : palette.text}
                          strokeWidth={2}
                        />
                      }
                    />
                  </View>
                  <View style={styles.btnCell}>
                    <Action
                      title="کپی"
                      onPress={() => void handleExportDiscovery(true)}
                      icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
                    />
                  </View>
                </View>
              </View>
              <View style={styles.pairedGroup}>
                <Text style={[styles.pairedLabel, styles.faRtl]}>وارد کردن پاسخ AI</Text>
                <View style={styles.btnGridRow}>
                  <View style={styles.btnCell}>
                    <Action
                      title="چسباندن"
                      onPress={() => {
                        setActiveImportStage('discovery');
                        setErrorMsg('');
                        void handlePasteFromClipboard('discovery');
                      }}
                      icon={
                        <ClipboardPaste size={13} color={palette.secondary} strokeWidth={1.9} />
                      }
                    />
                  </View>
                  <View style={styles.btnCell}>
                    <Action
                      title="آپلود"
                      onPress={() => void handlePickFileForStage('discovery')}
                      icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
                    />
                  </View>
                </View>
              </View>
              {renderInlineImportDrawer('discovery')}
            </>
          )}
        </View>
      )}

      {/* Stage 2: Editable Plan + Run 4 Engines */}
      {(showAllSteps || activeStep === 2) && (
        <View key="stage-2" style={styles.stepSection}>
          <View style={styles.stage2HeaderRow}>
            <Text style={[styles.stepTitle, styles.stepTitleFlex, styles.faRtl]}>
              مرحله ۲ — اجرای چهار موتور داخلی روی دستگاه
            </Text>
            {stage1Auth.authorized && (
              <FastPressable
                accessibilityRole="button"
                onPress={() => setPlanOpen((v) => !v)}
                style={styles.miniChip}
              >
                <Text style={[styles.miniChipText, styles.faRtl]}>
                  {planOpen ? 'بستن ویرایش کوئری' : 'ویرایش کوئری‌ها'}
                </Text>
              </FastPressable>
            )}
          </View>

          {!stage1Auth.authorized ? (
            <View style={styles.lockedStageBox}>
              <View style={styles.gapRow}>
                <Lock size={15} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
                  {displayFaText(stage1Auth.reasonFa)}
                </Text>
              </View>
              {stage1Auth.reasonCode === 'request_mismatch' && (
                <Action
                  title="انصراف از بسته جدید و بازگشت به پلان قبلی"
                  onPress={() => {
                    useResearch.getState().discardPendingResearchPackage(projectId, 'discovery');
                    flashNotice('بسته جدید لغو شد و پلان معتبر قبلی بازیابی گردید.');
                  }}
                />
              )}
              {!showAllSteps && (
                <Action
                  title="بازگشت به مرحله 1"
                  onPress={() => {
                    setManualStep(1);
                    setErrorMsg('');
                  }}
                />
              )}
            </View>
          ) : (
            <>
              {!planOpen && (
                <Text numberOfLines={3} style={[styles.stepDesc, styles.enLtr]}>
                  YT: {draftYtQuery || '—'} ({draftYtCount || '30'}) · Radar:{' '}
                  {draftRadarQuery || '—'} ({draftRadarCount || '30'})
                  {isAndroid
                    ? ` · Py: ${draftPythonEnabled ? `${draftPythonTopic || '—'} (${draftPythonMaxResults || '30'})` : 'off'}`
                    : ''}
                  {draftChannels
                    ? ` · Channels: ${draftChannels} (max ${draftChannelMaxTargets || 'auto'}, ${draftChannelMaxVideos || '200'} vid/ch)`
                    : ''}
                </Text>
              )}

              {planOpen && (
                <View style={styles.planInputs}>
                  <Text style={[styles.inputLabel, styles.faRtl]}>
                    کوئری و تعداد نتایج YouTube Search (۵–۵۰)
                  </Text>
                  <View style={styles.planFieldRow}>
                    <BufferedTextInput
                      value={draftYtQuery}
                      onChangeText={(val) => updateDraftPlan({ ytQuery: val })}
                      flushRegistryRef={inputFlushRegistryRef}
                      placeholder="e.g. Webb telescope dark matter explained"
                      placeholderTextColor={palette.quiet}
                      style={[styles.input, styles.enLtr, styles.planQueryInput]}
                    />
                    <BufferedTextInput
                      value={draftYtCount}
                      onChangeText={(val) =>
                        updateDraftPlan({ ytCount: val.replace(/[^0-9]/g, '') })
                      }
                      flushRegistryRef={inputFlushRegistryRef}
                      keyboardType="number-pad"
                      placeholder="30"
                      placeholderTextColor={palette.quiet}
                      style={[styles.input, styles.enLtr, styles.planCountInput]}
                    />
                  </View>
                  <Text style={[styles.inputLabel, styles.faRtl]}>
                    کوئری و تعداد نتایج Opportunity Radar (۵–۵۰)
                  </Text>
                  <View style={styles.planFieldRow}>
                    <BufferedTextInput
                      value={draftRadarQuery}
                      onChangeText={(val) => updateDraftPlan({ radarQuery: val })}
                      flushRegistryRef={inputFlushRegistryRef}
                      placeholder="e.g. black hole breakthrough"
                      placeholderTextColor={palette.quiet}
                      style={[styles.input, styles.enLtr, styles.planQueryInput]}
                    />
                    <BufferedTextInput
                      value={draftRadarCount}
                      onChangeText={(val) =>
                        updateDraftPlan({ radarCount: val.replace(/[^0-9]/g, '') })
                      }
                      flushRegistryRef={inputFlushRegistryRef}
                      keyboardType="number-pad"
                      placeholder="30"
                      placeholderTextColor={palette.quiet}
                      style={[styles.input, styles.enLtr, styles.planCountInput]}
                    />
                  </View>
                  {isAndroid && (
                    <>
                      <View style={styles.headerRow}>
                        <Text style={[styles.inputLabel, styles.faRtl]}>
                          موضوع و سقف نتایج Python Scout (۵–۵۰، Android)
                        </Text>
                        <FastPressable
                          onPress={() => updateDraftPlan({ pythonEnabled: !draftPythonEnabled })}
                          style={[styles.miniChip, draftPythonEnabled && styles.miniChipActive]}
                        >
                          <Text style={[styles.miniChipText, styles.faRtl]}>
                            {draftPythonEnabled ? 'فعال' : 'خاموش'}
                          </Text>
                        </FastPressable>
                      </View>
                      <View style={styles.planFieldRow}>
                        <BufferedTextInput
                          value={draftPythonTopic}
                          onChangeText={(val) => updateDraftPlan({ pythonTopic: val })}
                          flushRegistryRef={inputFlushRegistryRef}
                          placeholder="Python Scout breakout topic"
                          placeholderTextColor={palette.quiet}
                          style={[styles.input, styles.enLtr, styles.planQueryInput]}
                        />
                        <BufferedTextInput
                          value={draftPythonMaxResults}
                          onChangeText={(val) =>
                            updateDraftPlan({ pythonMaxResults: val.replace(/[^0-9]/g, '') })
                          }
                          flushRegistryRef={inputFlushRegistryRef}
                          keyboardType="number-pad"
                          placeholder="30"
                          placeholderTextColor={palette.quiet}
                          style={[styles.input, styles.enLtr, styles.planCountInput]}
                        />
                      </View>
                    </>
                  )}
                  <Text style={[styles.inputLabel, styles.faRtl]}>
                    کانال‌های مرجع Channel Analyzer (با کاما جدا کنید)
                  </Text>
                  <BufferedTextInput
                    value={draftChannels}
                    onChangeText={(val) => updateDraftPlan({ channels: val })}
                    flushRegistryRef={inputFlushRegistryRef}
                    placeholder="@pbsspacetime, @astrumspace"
                    placeholderTextColor={palette.quiet}
                    style={[styles.input, styles.enLtr]}
                  />
                  <View style={styles.planFieldRow}>
                    <View style={styles.flex1}>
                      <Text style={[styles.inputLabel, styles.faRtl]}>سقف کانال (۱–۱۰)</Text>
                      <BufferedTextInput
                        value={draftChannelMaxTargets}
                        onChangeText={(val) =>
                          updateDraftPlan({ channelMaxTargets: val.replace(/[^0-9]/g, '') })
                        }
                        flushRegistryRef={inputFlushRegistryRef}
                        keyboardType="number-pad"
                        placeholder="auto (3)"
                        placeholderTextColor={palette.quiet}
                        style={[styles.input, styles.enLtr]}
                      />
                    </View>
                    <View style={styles.flex1}>
                      <Text style={[styles.inputLabel, styles.faRtl]}>ویدئو/کانال (۲۰–۲۰۰)</Text>
                      <BufferedTextInput
                        value={draftChannelMaxVideos}
                        onChangeText={(val) =>
                          updateDraftPlan({ channelMaxVideos: val.replace(/[^0-9]/g, '') })
                        }
                        flushRegistryRef={inputFlushRegistryRef}
                        keyboardType="number-pad"
                        placeholder="200"
                        placeholderTextColor={palette.quiet}
                        style={[styles.input, styles.enLtr]}
                      />
                    </View>
                  </View>
                </View>
              )}

              <View style={styles.btnRow}>
                {busy ? (
                  <Action
                    title="لغو اجرا"
                    onPress={() => cancelPipelineRun(projectId)}
                    icon={<X size={14} color={palette.danger} strokeWidth={2} />}
                  />
                ) : (
                  <Action
                    title="اجرای ۴ موتور"
                    primary={autoStep === 2}
                    onPress={() => void handleRunEngines()}
                    icon={
                      <Play
                        size={14}
                        color={autoStep === 2 ? palette.black : palette.text}
                        strokeWidth={2}
                      />
                    }
                  />
                )}
                {!busy && followupAuth.authorized && (
                  <Action
                    title={`اجرای هدفمند پیگیری (${followupAuth.updatedEngines.length})`}
                    onPress={() => void handleRunEngines(followupAuth.updatedEngines, true)}
                    icon={<RefreshCw size={13} color={palette.accent} strokeWidth={2} />}
                  />
                )}
                {!busy && failedOrEmptyEngines.length > 0 && (
                  <Action
                    title={`تلاش مجدد (${failedOrEmptyEngines.length})`}
                    onPress={() => void handleRunEngines(failedOrEmptyEngines)}
                    icon={<RefreshCw size={13} color={palette.amber} strokeWidth={2} />}
                  />
                )}
              </View>

              {!busy &&
                snap &&
                failedOrEmptyEngines.some((eid) => snap[eid].status === 'empty') && (
                  <View style={styles.gapRow}>
                    <AlertTriangle size={14} color={palette.amber} strokeWidth={2} />
                    <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
                      {displayFaText(
                        'یک یا چند موتور بدون نتیجه (0 رکورد) برگشتند؛ کوئری را در «ویرایش کوئری‌ها» یا مرحله پیگیری اصلاح و دوباره اجرا کنید.',
                      )}
                    </Text>
                  </View>
                )}

              {busy && progress && (
                <View style={styles.progressBox}>
                  <ActivityIndicator size="small" color={palette.accent} />
                  <Text style={[styles.progressText, styles.faRtl]}>
                    {displayFaText(progress.messageFa)} ({progress.completedCount}/
                    {progress.totalCount})
                    {otherActiveRunCount > 0
                      ? ` · ${otherActiveRunCount} پروژه دیگر هم همزمان در حال اجراست`
                      : ''}
                  </Text>
                </View>
              )}
            </>
          )}
        </View>
      )}

      {/* Stage 3: Stage B Evidence Curation & Web Research */}
      {(showAllSteps || activeStep === 3) && (
        <View key="stage-3" style={styles.stepSection}>
          <Text style={[styles.stepTitle, styles.faRtl]}>
            مرحله ۳ — ممیزی داده‌ها و تحقیق وب علمی
          </Text>
          {!snapshotLink.linked ? (
            <View style={styles.lockedStageBox}>
              <View style={styles.gapRow}>
                <Lock size={15} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
                  {displayFaText(
                    snapshotLink.reasonFa ||
                      'ابتدا مرحله ۱ و مرحله ۲ (اجرای ۴ موتور) را کامل کنید تا Snapshot واقعی ساخته شود.',
                  )}
                </Text>
              </View>
              {!showAllSteps && (
                <Action
                  title={`بازگشت به مرحله ${stage1Auth.authorized ? 2 : 1}`}
                  onPress={() => {
                    setManualStep(stage1Auth.authorized ? 2 : 1);
                    setErrorMsg('');
                  }}
                />
              )}
            </View>
          ) : (
            <>
              <Text style={[styles.stepDesc, styles.faRtl]}>
                Snapshot واقعی آماده است؛ بسته مرحله ۳ (Stage B) را به AI بدهید تا نویزها حذف و
                منابع علمی اضافه شوند.
              </Text>
              <View style={styles.pairedGroup}>
                <Text style={[styles.pairedLabel, styles.faRtl]}>ارسال بسته ممیزی به AI</Text>
                <View style={styles.btnGridRow}>
                  <View style={styles.btnCell}>
                    <Action
                      title="دریافت"
                      primary={autoStep === 3}
                      onPress={() => void handleExportCuration(false)}
                      icon={
                        <Download
                          size={14}
                          color={autoStep === 3 ? palette.black : palette.text}
                          strokeWidth={2}
                        />
                      }
                    />
                  </View>
                  <View style={styles.btnCell}>
                    <Action
                      title="کپی"
                      onPress={() => void handleExportCuration(true)}
                      icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
                    />
                  </View>
                </View>
              </View>
              <View style={styles.pairedGroup}>
                <Text style={[styles.pairedLabel, styles.faRtl]}>وارد کردن پاسخ ممیزی</Text>
                <View style={styles.btnGridRow}>
                  <View style={styles.btnCell}>
                    <Action
                      title="چسباندن"
                      onPress={() => {
                        setActiveImportStage('curation');
                        setErrorMsg('');
                        void handlePasteFromClipboard('curation');
                      }}
                      icon={
                        <ClipboardPaste size={13} color={palette.secondary} strokeWidth={1.9} />
                      }
                    />
                  </View>
                  <View style={styles.btnCell}>
                    <Action
                      title="آپلود"
                      onPress={() => void handlePickFileForStage('curation')}
                      icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
                    />
                  </View>
                </View>
              </View>
              {renderInlineImportDrawer('curation')}
            </>
          )}
        </View>
      )}

      {/* Stage 4: Completeness Gate, Follow-up & Audit Report (Strictly Locked until Steps 1–3 Complete) */}
      {(showAllSteps || activeStep === 4) && (
        <View key="stage-4" style={styles.stepSection}>
          <Text style={[styles.stepTitle, styles.faRtl]}>مرحله ۴ — دروازه تکمیل و گزارش ممیزی</Text>
          {!stage4Auth.authorized ? (
            <View style={styles.lockedStageBox}>
              <View style={styles.gapRow}>
                <Lock size={15} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.warnLine, styles.faRtl, styles.flex1]}>
                  {displayFaText(stage4Auth.reasonFa)}
                </Text>
              </View>
              {!showAllSteps && stage4Auth.blockedByStage && (
                <Action
                  title={`بازگشت به مرحله ${stage4Auth.blockedByStage}`}
                  onPress={() => {
                    setManualStep(stage4Auth.blockedByStage);
                    setErrorMsg('');
                  }}
                />
              )}
            </View>
          ) : session && gate ? (
            <View style={styles.gateContainer}>
              <View style={styles.headerRow}>
                <View style={styles.gateStatusRow}>
                  {gate.sufficiencyMet ? (
                    <CheckCircle2 size={15} color={palette.live} strokeWidth={2} />
                  ) : (
                    <AlertTriangle size={15} color={palette.amber} strokeWidth={2} />
                  )}
                  <Text style={[styles.gateText, styles.faRtl]}>
                    {displayFaText(gate.summaryFa)}
                  </Text>
                </View>
                <FastPressable onPress={() => setAuditOpen((v) => !v)} style={styles.miniChip}>
                  <Text style={[styles.miniChipText, styles.faRtl]}>
                    {auditOpen ? 'بستن گزارش' : 'گزارش ممیزی'}
                  </Text>
                </FastPressable>
              </View>

              {!gate.sufficiencyMet && (
                <>
                  <View style={styles.btnGridRow}>
                    <View style={styles.btnCell}>
                      <Action
                        title="دریافت"
                        primary={!session.completenessOverride?.enabled}
                        onPress={() => void handleExportFollowup(false)}
                        icon={
                          <Download
                            size={13}
                            color={
                              !session.completenessOverride?.enabled ? palette.black : palette.amber
                            }
                            strokeWidth={2}
                          />
                        }
                      />
                    </View>
                    <View style={styles.btnCell}>
                      <Action
                        title="کپی"
                        onPress={() => void handleExportFollowup(true)}
                        icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
                      />
                    </View>
                  </View>
                  <View style={styles.btnGridRow}>
                    <View style={styles.btnCell}>
                      <Action
                        title="چسباندن"
                        onPress={() => {
                          setActiveImportStage('followup');
                          setErrorMsg('');
                          void handlePasteFromClipboard('followup');
                        }}
                        icon={
                          <ClipboardPaste size={13} color={palette.secondary} strokeWidth={1.9} />
                        }
                      />
                    </View>
                    <View style={styles.btnCell}>
                      <Action
                        title="آپلود"
                        onPress={() => void handlePickFileForStage('followup')}
                        icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
                      />
                    </View>
                  </View>
                  <View style={styles.btnRow}>
                    <FastPressable
                      onPress={() => setOverrideOpen((v) => !v)}
                      style={styles.miniChip}
                    >
                      <Text style={[styles.miniChipText, styles.faRtl]}>
                        {overrideOpen ? 'بستن عبور استثنایی' : 'تایید دستی (Override)'}
                      </Text>
                    </FastPressable>
                  </View>
                </>
              )}

              {renderInlineImportDrawer('followup')}

              {session.completenessOverride?.enabled && (
                <View style={styles.btnRow}>
                  <Text style={[styles.warnLine, styles.faRtl, { flex: 1 }]}>
                    {displayFaText(`تایید استثنایی فعال: ${session.completenessOverride.reason}`)}
                  </Text>
                  <FastPressable onPress={handleClearCompletenessOverride} style={styles.miniChip}>
                    <Text style={[styles.miniChipText, styles.faRtl]}>لغو تایید</Text>
                  </FastPressable>
                </View>
              )}

              {overrideOpen && !gate.sufficiencyMet && (
                <View style={styles.planInputs}>
                  <Text style={[styles.inputLabel, styles.faRtl]}>
                    دلیل علمی یا اجرایی برای ساخت پرامپت بدون رفع کامل شکاف‌ها (داخل پرامپت درج
                    می‌شود):
                  </Text>
                  <BufferedTextInput
                    value={overrideReasonDraft}
                    onChangeText={setOverrideReasonDraft}
                    flushRegistryRef={inputFlushRegistryRef}
                    placeholder="مثلاً: کلید YouTube سهمیه ندارد / داده‌های موجود کافی است..."
                    placeholderTextColor={palette.quiet}
                    style={[styles.input, styles.faRtl]}
                  />
                  <Action
                    title="ثبت تایید استثنایی و آماده‌سازی پرامپت"
                    onPress={() => {
                      flushRegisteredInputs(inputFlushRegistryRef);
                      handleApplyCompletenessOverride();
                    }}
                    icon={<ShieldCheck size={13} color={palette.amber} strokeWidth={2} />}
                  />
                </View>
              )}

              {auditOpen && (
                <View style={styles.auditDetails}>
                  <Text style={[styles.auditLine, styles.faRtl]}>
                    {displayFaText(
                      `ارجاع‌های معتبر: ${session.audit.acceptedVideos.length + session.audit.acceptedChannels.length} · ردشده (نویز): ${session.audit.rejectedItems.length} · جعلی ردشده: ${session.counts.invalidRefsRejected} · منابع وب (AI-reported / تأییدنشده توسط اپ): ${session.externalSources.length}`,
                    )}
                  </Text>
                  {gate.gaps.map((g) => (
                    <View key={g} style={styles.gapRow}>
                      <AlertCircle size={13} color={palette.amber} strokeWidth={2} />
                      <Text style={[styles.auditLine, styles.faRtl]}>{displayFaText(g)}</Text>
                    </View>
                  ))}
                  {session.externalSources.slice(0, 6).map((src) => (
                    <Text key={src.url} style={[styles.auditUrlLine, styles.enLtr]}>
                      • [
                      {src.isPreprint
                        ? 'PREPRINT'
                        : src.peerReviewed
                          ? 'Peer-reviewed'
                          : 'AI-reported / unverified'}
                      ] {src.title} — {src.url}
                    </Text>
                  ))}
                  {(session.warnings ?? []).slice(0, 6).map((w) => (
                    <Text key={w} style={[styles.warnLine, styles.faRtl]}>
                      {displayFaText(`• ${w}`)}
                    </Text>
                  ))}
                </View>
              )}
            </View>
          ) : (
            <Text style={[styles.stepDesc, styles.faRtl]}>
              پس از تکمیل مراحل ۱ تا ۳، وضعیت کفایت داده‌ها و گزارش منابع وب اینجا نمایش داده می‌شود.
            </Text>
          )}
        </View>
      )}

      {!activeImportStage && !!noticeMsg && (
        <View style={styles.noticeBox}>
          <CheckCircle2 size={14} color={palette.live} strokeWidth={2} />
          <Text style={[styles.noticeText, styles.faRtl]}>{displayFaText(noticeMsg)}</Text>
        </View>
      )}
      {!activeImportStage && !!errorMsg && <ErrorBanner>{errorMsg}</ErrorBanner>}
    </View>
  );
});

const getStyles = createThemedStyles((palette: ScoutPalette) =>
  StyleSheet.create({
    card: {
      borderRadius: 18,
      borderWidth: 1,
      borderColor: palette.line,
      borderTopColor: palette.specular,
      backgroundColor: palette.isObsidian ? palette.panel : 'rgba(10, 17, 30, 0.72)',
      padding: 15,
      gap: 12,
    },
    headerRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    titleGroup: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
    },
    cardTitle: {
      color: palette.text,
      fontSize: 13.5,
      fontWeight: '700',
    },
    miniLinkBtn: {
      paddingVertical: 4,
      paddingHorizontal: 6,
    },
    miniLinkText: {
      color: palette.accent,
      fontSize: 11.5,
      fontWeight: '700',
    },
    subtext: {
      color: palette.secondary,
      fontSize: 12,
      lineHeight: 18,
    },
    flex1: {
      flex: 1,
    },
    viewToggleChip: {
      borderRadius: 9,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.72)',
      paddingHorizontal: 10,
      paddingVertical: 5,
    },
    engineStrip: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.56)',
      paddingVertical: 10,
      paddingHorizontal: 4,
    },
    engineStripWrap: {
      flex: 1,
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
    },
    engineCell: {
      flex: 1,
      alignItems: 'center',
      gap: 3,
    },
    engineValRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 5,
    },
    engineVal: {
      color: palette.text,
      fontSize: 16,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    engineKey: {
      color: palette.secondary,
      fontSize: 10.5,
      fontWeight: '600',
    },
    statusDotSm: {
      width: 6,
      height: 6,
      borderRadius: 3,
    },
    engineStatus: {
      fontSize: 9.5,
      fontWeight: '700',
    },
    engineDivider: {
      width: 1,
      height: 28,
      backgroundColor: palette.line,
    },
    stepperRail: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      gap: 4,
      padding: 4,
      borderRadius: 13,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.68)',
    },
    stepperNode: {
      flex: 1,
      minHeight: 36,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 9,
      paddingHorizontal: 4,
    },
    stepperNodeInner: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 4,
    },
    stepperNodeActive: {
      backgroundColor: palette.accentSoft,
      borderWidth: 1,
      borderColor: palette.accentBorder,
    },
    stepperNodeDone: {
      backgroundColor: palette.liveSoft,
    },
    stepperNodeLocked: {
      opacity: 0.62,
    },
    brainBox: {
      borderRadius: 14,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(11, 24, 38, 0.72)',
      paddingHorizontal: 13,
      paddingVertical: 11,
      gap: 8,
    },
    brainProgressTrack: {
      height: 3,
      borderRadius: 999,
      backgroundColor: palette.isObsidian ? palette.panel : 'rgba(255,255,255,0.08)',
      overflow: 'hidden',
    },
    brainProgressFill: {
      height: '100%',
      borderRadius: 999,
    },
    brainTitle: {
      color: palette.text,
      fontSize: 12.5,
      fontWeight: '700',
    },
    brainActionLine: {
      color: palette.faText,
      fontSize: 12,
      lineHeight: 19,
      fontWeight: '600',
    },
    brainSubLine: {
      color: palette.secondary,
      fontSize: 11.5,
      lineHeight: 17,
    },
    brainSmartRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
      paddingTop: 4,
    },
    brainSmartHint: {
      flex: 1,
      color: palette.accent,
      fontSize: 11,
      fontWeight: '600',
    },
    brainDetailsToggle: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingTop: 7,
      borderTopWidth: 1,
      borderTopColor: palette.line,
      minHeight: 28,
    },
    brainToggleLabel: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    brainDetailsBody: {
      gap: 5,
      paddingTop: 2,
    },
    brainInsightLine: {
      color: palette.live,
      fontSize: 11,
      lineHeight: 17,
    },
    pendingBanner: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 8,
      padding: 10,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
    },
    lockedStageBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.amberBorder,
      backgroundColor: palette.amberSoft,
      padding: 12,
      gap: 9,
    },
    stepperLabel: {
      color: palette.quiet,
      fontSize: 11,
      fontWeight: '600',
    },
    stepperLabelActive: {
      color: palette.accent,
      fontWeight: '700',
    },
    stepperLabelDone: {
      color: palette.live,
      fontWeight: '700',
    },
    stepSection: {
      gap: 11,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    stepTitle: {
      color: palette.text,
      fontSize: 13.5,
      fontWeight: '700',
    },
    stepTitleFlex: {
      flex: 1,
      flexShrink: 1,
      minWidth: 0,
    },
    stage2HeaderRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    stepDesc: {
      color: palette.secondary,
      fontSize: 12,
      lineHeight: 19,
    },
    pairedGroup: {
      gap: 5,
    },
    pairedLabel: {
      color: palette.quiet,
      fontSize: 11,
      fontWeight: '600',
    },
    btnGridRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'stretch',
      gap: 8,
    },
    btnCell: {
      flex: 1,
      alignItems: 'stretch',
    },
    btnRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      flexWrap: 'wrap',
      gap: 7,
      alignItems: 'center',
    },
    miniChip: {
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      paddingHorizontal: 10,
      paddingVertical: 6,
      minHeight: 36,
      justifyContent: 'center',
      flexShrink: 0,
    },
    miniChipDisabled: {
      opacity: 0.45,
    },
    miniChipActive: {
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
    },
    miniChipText: {
      color: palette.secondary,
      fontSize: 11,
      fontWeight: '600',
    },
    planInputs: {
      gap: 6,
      paddingTop: 4,
    },
    planFieldRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    planQueryInput: {
      flex: 1,
      minWidth: 0,
    },
    planCountInput: {
      width: 68,
      textAlign: 'center',
    },
    inputLabel: {
      color: palette.quiet,
      fontSize: 11,
      fontWeight: '600',
    },
    input: {
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.lineStrong,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(6, 12, 24, 0.72)',
      color: palette.text,
      paddingHorizontal: 11,
      paddingVertical: 8,
      fontSize: 12.5,
    },
    multilineInput: {
      height: 156,
      maxHeight: 200,
    },
    progressBox: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 8,
      paddingTop: 4,
    },
    progressText: {
      color: palette.faText,
      fontSize: 11.5,
      flex: 1,
    },
    importBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      padding: 11,
      gap: 8,
      marginTop: 4,
    },
    gateContainer: {
      gap: 9,
    },
    gateStatusRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 6,
      flex: 1,
    },
    gateText: {
      color: palette.faText,
      fontSize: 12,
      lineHeight: 17,
      flex: 1,
    },
    auditDetails: {
      gap: 6,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    gapRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'flex-start',
      gap: 6,
    },
    auditLine: {
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 17,
      flex: 1,
    },
    auditUrlLine: {
      color: palette.secondary,
      fontSize: 10.5,
      lineHeight: 15,
    },
    warnLine: {
      color: palette.amber,
      fontSize: 11,
      lineHeight: 16,
    },
    noticeBox: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 7,
      borderRadius: 11,
      borderWidth: 1,
      borderColor: palette.liveBorder,
      backgroundColor: palette.liveSoft,
      paddingHorizontal: 10,
      paddingVertical: 8,
    },
    noticeText: {
      color: palette.live,
      fontSize: 11.5,
      lineHeight: 16,
      flex: 1,
    },
    faRtl: {
      fontFamily: faFont.regular,
      writingDirection: 'rtl',
      textAlign: 'right',
    },
    enLtr: {
      writingDirection: 'ltr',
      textAlign: 'left',
    },
  }),
);
