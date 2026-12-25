import * as Clipboard from 'expo-clipboard';
import { PressableFeedback } from 'heroui-native';
import {
  AlertCircle,
  AlertTriangle,
  Brain,
  CheckCircle2,
  ClipboardPaste,
  Copy,
  Download,
  FileUp,
  Lock,
  Play,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wrench,
  X,
} from 'lucide-react-native';
import { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  I18nManager,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Action, displayFaText, ErrorBanner } from '@/components/scout/DeskUI';
import {
  type CosyVoiceInstructionCode,
  type ResolvedChannelPillarId,
  type ResolvedNarrativeModeId,
} from '@/lib/scout/channel-blueprint';
import { getKey } from '@/lib/scout/connection';
import {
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
  derivePipelineStepperState,
  verifyFollowupRerunAuthorization,
  verifySnapshotLinkage,
  verifyStage1Authorization,
  verifyStage4Authorization,
} from '@/lib/scout/pipeline-guard';
import { assessWorkspaceBrainState, buildTopicSemanticProfile } from '@/lib/scout/research-brain';
import {
  buildExternalAiRepairPrompt,
  runOfflineBrainTurn,
  type BrainActionChip,
} from '@/lib/scout/research-brain-agent';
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
  ManualPipelineWorkflowState,
  ProjectStudioPrefs,
  ResearchImportRecord,
  ResearchPackageMetadata,
  ResearchSessionCounts,
} from '@/lib/scout/research-types';
import { resolveTargetYouTubeDuration } from '@/lib/scout/research-quality-helpers';
import {
  cancelPipelineRun,
  EMPTY_PIPELINE_RUNTIME,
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
  onSaveSession: (session: ExternalResearchSession) => void;
  onClearNotice?: () => void;
}

function buildDefaultPlan(
  topic: string,
  prefs: ProjectStudioPrefs,
  isAndroid: boolean,
): EngineExecutionPlan {
  const duration = resolveTargetYouTubeDuration(prefs.mode ?? 'long', prefs.longLength);
  const semantic = buildTopicSemanticProfile(topic);
  const enBase = semantic.englishTopicSeed || topic.trim() || 'deep space astrophysics';
  return {
    source: 'local_default',
    rationaleFa: 'پیش‌نمایش محلی و غیرمجاز برای اجرا — ابتدا پاسخ مرحله ۱ را Import کنید.',
    executionSource: 'local_default',
    youtubeSearch: {
      query: enBase,
      order: 'relevance',
      duration,
      days: 0,
      count: 30,
      language: 'en',
      region: '',
    },
    opportunityRadar: {
      query: `${enBase} astronomy explained`.trim(),
      order: 'viewCount',
      duration,
      days: 365,
      count: 30,
      language: 'en',
      region: '',
    },
    pythonScout: {
      enabled: isAndroid,
      topic: `${enBase} space science`.trim(),
      since: 'year',
      length: duration,
      sort: 'breakout',
      maxResults: 50,
    },
    channelAnalyzerTargets: [],
    videoIntelEnabled: true,
    videoIntelMaxVideos: 3,
    externalWebResearchQueries: [`${enBase} NASA ESA peer reviewed`],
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
      return 'منتظر پاسخ مرحله ۲';
    case 'curation_response_validated':
      return 'ممیزی مرحله ۲ ثبت شد';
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

export function ManualResearchPipelineCard({
  projectId,
  projectName,
  projectDescription,
  prefs,
  resolvedPillar,
  resolvedNarrativeMode,
  selectedCosyCodes,
  creatorSeedReferences,
  session,
  onSaveSession,
  onClearNotice,
}: ManualResearchPipelineCardProps) {
  const palette = useScoutPalette();
  const styles = getStyles(useThemeMode());
  const isAndroid = Platform.OS === 'android';

  const topic = (prefs.manualTopic?.trim() || projectName).trim();
  const brief = projectDescription.trim();
  const fingerprint = computeResearchIdentityFingerprintFromPrefs({
    projectId,
    topic,
    brief,
    prefs,
  });

  const [hasYtKey, setHasYtKey] = useState(true);
  const runtime = usePipelineRuntime((s) => s.byProject[projectId] ?? EMPTY_PIPELINE_RUNTIME);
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
    brainOpen,
    brainMessages,
    lastValidationErrors,
  } = runtime;
  const [brainInput, setBrainInput] = useState('');
  const [expandedTraceIds, setExpandedTraceIds] = useState<Record<string, boolean>>({});

  const patchRuntime = (
    patch:
      | Partial<typeof EMPTY_PIPELINE_RUNTIME>
      | ((prev: typeof EMPTY_PIPELINE_RUNTIME) => Partial<typeof EMPTY_PIPELINE_RUNTIME>),
  ) => usePipelineRuntime.getState().patchProject(projectId, patch);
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
  const setLastValidationErrorForStage = (stage: ImportStage, err: string | null) =>
    usePipelineRuntime.getState().setLastValidationError(projectId, stage, err);
  const setSafCandidates = (val: { stage: ImportStage; items: PickTextFileCandidate[] } | null) =>
    patchRuntime({ safCandidates: val });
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
  const setBrainOpen = (val: boolean | ((prev: boolean) => boolean)) =>
    patchRuntime((prev) => ({
      brainOpen: typeof val === 'function' ? val(prev.brainOpen) : val,
    }));

  useEffect(() => {
    let active = true;
    void getKey().then((k) => {
      if (active) setHasYtKey(Boolean(k));
    });
    return () => {
      active = false;
    };
  }, []);

  const lastSearch = useResearch((s) => s.lastSearch);
  const lastRadarSearch = useResearch((s) => s.lastRadarSearch);
  const lastPythonScout = useResearch((s) => s.lastPythonScout);
  const lastChannelAnalysis = useResearch((s) => s.lastChannelAnalysis);

  const stage1Auth = verifyStage1Authorization({ session, currentFingerprint: fingerprint });
  const snapshotLink = verifySnapshotLinkage({
    session,
    snapshot: session?.researchSnapshot,
    currentFingerprint: fingerprint,
    stage1Auth,
  });
  const followupAuth = verifyFollowupRerunAuthorization({
    session,
    currentFingerprint: fingerprint,
  });
  const gate = session
    ? evaluateLocalCompletenessGate({
        snapshot: session.researchSnapshot,
        session,
        isAndroid,
        hasYouTubeApiKey: hasYtKey,
        quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
        userOverride: session.completenessOverride,
        currentFingerprint: fingerprint,
      })
    : null;
  const stepper = derivePipelineStepperState({
    session,
    currentFingerprint: fingerprint,
    gateSufficiencyMet: Boolean(gate?.sufficiencyMet),
  });
  const stage4Auth =
    stepper.stage4Auth ??
    verifyStage4Authorization({
      session,
      currentFingerprint: fingerprint,
      stage1Auth,
      snapshotLink,
      hasStep3Done: stepper.hasStep3Done,
    });
  const hasStep1Done = stepper.hasStep1Done;
  const hasStep2Done = stepper.hasStep2Done;
  const hasStep3Done = stepper.hasStep3Done;
  const hasStep4Done = stepper.hasStep4Done;

  const autoStep: 1 | 2 | 3 | 4 = !hasStep1Done ? 1 : !hasStep2Done ? 2 : !hasStep3Done ? 3 : 4;
  const activeStep: 1 | 2 | 3 | 4 = manualStep ?? autoStep;

  const brainAssessment = assessWorkspaceBrainState({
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
  });

  const activePlan = session?.plan ?? buildDefaultPlan(topic, prefs, isAndroid);
  const planSyncKey = `${projectId}|${fingerprint}|${activePlan.approvedRequestId ?? 'none'}|${activePlan.youtubeSearch.query}|${activePlan.opportunityRadar.query}|${activePlan.pythonScout.topic}|${String(activePlan.pythonScout.enabled)}|${activePlan.channelAnalyzerTargets.join(',')}`;

  const activeDraft = draftPlanEdit?.syncKey === planSyncKey ? draftPlanEdit : null;
  const draftYtQuery = activeDraft?.ytQuery ?? activePlan.youtubeSearch.query;
  const draftRadarQuery = activeDraft?.radarQuery ?? activePlan.opportunityRadar.query;
  const draftPythonTopic = activeDraft?.pythonTopic ?? activePlan.pythonScout.topic;
  const draftPythonEnabled = activeDraft?.pythonEnabled ?? activePlan.pythonScout.enabled;
  const draftChannels = activeDraft?.channels ?? activePlan.channelAnalyzerTargets.join(', ');

  const updateDraftPlan = (patch: {
    ytQuery?: string;
    radarQuery?: string;
    pythonTopic?: string;
    pythonEnabled?: boolean;
    channels?: string;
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

  const ensureBaseSession = (patch: Partial<ExternalResearchSession>): ExternalResearchSession => {
    const basePlan = session?.plan ?? buildDefaultPlan(topic, prefs, isAndroid);
    const base: ExternalResearchSession = session ?? {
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
    const parsedTargets = draftChannels
      .split(/[\n,;]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const nextYtQuery = draftYtQuery.trim() || topic;
    const nextRadarQuery = draftRadarQuery.trim() || nextYtQuery;
    const nextPythonEnabled = isAndroid && draftPythonEnabled;
    const nextPythonTopic = draftPythonTopic.trim() || nextYtQuery;
    const changedFields: string[] = [];
    if (nextYtQuery !== base.youtubeSearch.query) changedFields.push('youtubeSearch.query');
    if (nextRadarQuery !== base.opportunityRadar.query) {
      changedFields.push('opportunityRadar.query');
    }
    if (nextPythonEnabled !== base.pythonScout.enabled) changedFields.push('pythonScout.enabled');
    if (nextPythonTopic !== base.pythonScout.topic) changedFields.push('pythonScout.topic');
    if (parsedTargets.join('|') !== base.channelAnalyzerTargets.join('|')) {
      changedFields.push('channelAnalyzerTargets');
    }
    return {
      ...base,
      youtubeSearch: {
        ...base.youtubeSearch,
        query: nextYtQuery,
      },
      opportunityRadar: {
        ...base.opportunityRadar,
        query: nextRadarQuery,
      },
      pythonScout: {
        ...base.pythonScout,
        enabled: nextPythonEnabled,
        topic: nextPythonTopic,
      },
      channelAnalyzerTargets: parsedTargets,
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
  };

  const handleExportDiscovery = async (copyOnly = false) => {
    if (!topic) {
      setErrorMsg('ابتدا عنوان یا موضوع پروژه را مشخص کنید.');
      return;
    }
    const ytKey = await getKey();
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
  };

  const handleExportCuration = async (copyOnly = false) => {
    if (!session?.researchSnapshot || !snapshotLink.linked) {
      setErrorMsg(
        snapshotLink.reasonFa ||
          'ابتدا مرحله ۱ را تأیید و چهار موتور داخلی را اجرا کنید تا Snapshot معتبر ساخته شود.',
      );
      return;
    }
    const roundIndex = Math.max(1, session.roundsCompleted || 1);
    const reuseId = resolveReusableRequestId(session, 'curation', roundIndex, fingerprint);
    const pkg = buildCurationRequestPackage({
      projectId,
      topic,
      brief,
      prefs,
      plan: session.plan,
      snapshot: session.researchSnapshot,
      roundIndex,
      parentRequestId: findLatestPackage(session, 'discovery')?.requestId,
      useResearchIdentityFingerprint: true,
      requestId: reuseId,
    });
    const next = ensureBaseSession({
      workflowState: 'curation_package_ready',
      activeRequestId: pkg.metadata.requestId,
      packages: appendPackageIfNew(session?.packages, pkg.metadata),
    });
    onSaveSession(next);
    setActiveImportStage('curation');
    await deliverPackage(pkg.fileName, pkg.content, copyOnly);
  };

  const handleExportFollowup = async (copyOnly = false) => {
    if (!session || !stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ پژوهش را کامل کنید.');
      return;
    }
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
          : ['Find newer primary scientific sources and stronger differentiated viral angles.'];
    const roundIndex = computeNextFollowupRoundIndex(session.roundsCompleted);
    const reuseId = resolveReusableRequestId(session, 'followup', roundIndex, fingerprint);
    const pkg = buildFollowupRequestPackage({
      projectId,
      topic,
      brief,
      prefs,
      session,
      gaps,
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
  };

  const applyImportedText = async (
    stage: 'discovery' | 'curation' | 'followup',
    rawText: string,
  ) => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setErrorMsg('متن پاسخ AI خالی است.');
      return;
    }
    if (stage === 'discovery') {
      const discPkg = findLatestPackage(session, 'discovery');
      const expectedId = discPkg?.requestId ?? session?.activeRequestId;
      if (!expectedId) {
        setErrorMsg('ابتدا بسته مرحله ۱ را بسازید تا requestId ثبت شود.');
        return;
      }
      const expectedRound = discPkg?.roundIndex ?? Math.max(1, (session?.roundsCompleted ?? 0) + 1);
      const acceptedRequestIds = collectAcceptedRequestIds(
        session,
        'discovery',
        expectedRound,
        fingerprint,
      );
      const res = validateAndImportDiscoveryResponse({
        rawText: trimmed,
        topic,
        expectedRequestId: expectedId,
        acceptedRequestIds,
        expectedProjectFingerprint: fingerprint,
        expectedRoundIndex: expectedRound,
      });
      if (!res.ok || !res.plan) {
        const joinedErr = res.errors.join(' | ');
        setLastValidationErrorForStage('discovery', joinedErr);
        setErrorMsg(`پاسخ مرحله ۱ رد شد: ${joinedErr}`);
        return;
      }
      setLastValidationErrorForStage('discovery', null);
      const boundId = res.matchedRequestId ?? expectedId;
      const boundPlan: EngineExecutionPlan = {
        ...res.plan,
        source: 'external_ai_validated',
        executionSource: 'external_ai_validated',
        approvedRequestId: boundId,
        approvedRoundIndex: expectedRound,
        approvedFingerprint: fingerprint,
        userAdjustedFields: [],
        followupUpdatedEngines: undefined,
      };
      const importRec: ResearchImportRecord = {
        id: `disc_${boundId}`,
        requestId: boundId,
        stage: 'discovery',
        roundIndex: expectedRound,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        importedAt: new Date().toISOString(),
        valid: true,
        errors: [],
        warnings: res.warnings,
      };
      const next = ensureBaseSession({
        workflowState: 'discovery_response_validated',
        plan: boundPlan,
        warnings: [...(session?.warnings ?? []), ...res.warnings],
        imports: [...(session?.imports ?? []), importRec],
      });
      onSaveSession(next);
      setImportDraftForStage('discovery', '');
      setLastPickedFileForStage('discovery', null);
      setActiveImportStage(null);
      setManualStep(null);
      setPlanOpen(false);
      flashNotice(
        'پلان مرحله ۱ با موفقیت اعتبارسنجی و بارگذاری شد. اکنون «اجرای ۴ موتور» را بزنید.',
      );
      return;
    }

    if (stage === 'curation') {
      if (!snapshotLink.linked) {
        setErrorMsg(
          snapshotLink.reasonFa ||
            'ابتدا مرحله ۱ و مرحله ۲ را کامل کنید تا Snapshot واقعی ساخته شود.',
        );
        return;
      }
      const expectedId =
        findLatestPackage(session, 'curation')?.requestId ?? session?.activeRequestId;
      if (!expectedId || !session?.researchSnapshot) {
        setErrorMsg('ابتدا بسته مرحله ۳ (Stage B) را بر پایه Snapshot واقعی بسازید.');
        return;
      }
      const curationRound = Math.max(1, session.roundsCompleted || 1);
      const acceptedRequestIds = collectAcceptedRequestIds(
        session,
        'curation',
        curationRound,
        fingerprint,
      );
      const res = validateAndImportCurationResponse({
        rawText: trimmed,
        expectedRequestId: expectedId,
        acceptedRequestIds,
        expectedProjectFingerprint: fingerprint,
        expectedRoundIndex: curationRound,
        snapshot: session.researchSnapshot,
      });
      if (!res.ok || !res.audit) {
        const joinedErr = res.errors.join(' | ');
        setLastValidationErrorForStage('curation', joinedErr);
        setErrorMsg(`پاسخ مرحله ۲ رد شد: ${joinedErr}`);
        return;
      }
      setLastValidationErrorForStage('curation', null);
      const boundId = res.matchedRequestId ?? expectedId;
      const mergedExternal = [...res.externalSources];
      const curationGate = evaluateLocalCompletenessGate({
        snapshot: session.researchSnapshot,
        session: {
          ...session,
          audit: res.audit,
          externalSources: mergedExternal,
        },
        isAndroid,
        hasYouTubeApiKey: hasYtKey,
        quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
        userOverride: session.completenessOverride,
        currentFingerprint: fingerprint,
      });
      const counts = computeCounts({
        snapshot: session.researchSnapshot,
        audit: res.audit,
        externalSources: mergedExternal,
        invalidRefsRejected: res.invalidRefsRejected,
        executionLog: session.executionLog,
      });
      const importRec: ResearchImportRecord = {
        id: `cur_${boundId}`,
        requestId: boundId,
        stage: 'curation',
        roundIndex: curationRound,
        projectFingerprint: fingerprint,
        researchFingerprint: fingerprint,
        importedAt: new Date().toISOString(),
        valid: true,
        errors: [],
        warnings: res.warnings,
        invalidRefsRejected: res.invalidRefsRejected,
      };
      const selectedCount = res.audit.acceptedVideos.length + res.audit.acceptedChannels.length;
      const next = ensureBaseSession({
        workflowState: curationGate.sufficiencyMet
          ? 'ready_for_prompt'
          : 'curation_response_validated',
        roundsCompleted: Math.max(1, (session.roundsCompleted ?? 0) + 1),
        audit: res.audit,
        externalSources: mergedExternal,
        counts,
        sufficiencyMet: curationGate.sufficiencyMet,
        sufficiencyStatus: curationGate.status,
        sufficiencyReason: curationGate.summaryFa,
        completenessGate: curationGate,
        pendingRecuration: false,
        pendingRecurationReasonFa: undefined,
        warnings: Array.from(new Set([...(session.warnings ?? []), ...res.warnings])),
        imports: [...(session.imports ?? []), importRec],
      });
      onSaveSession(next);
      setImportDraftForStage('curation', '');
      setLastPickedFileForStage('curation', null);
      setActiveImportStage(null);
      setManualStep(null);
      setAuditOpen(true);
      flashNotice(
        `پاسخ مرحله ۲ ثبت شد (${selectedCount} ارجاع معتبر، ${mergedExternal.length} منبع وب، ${res.invalidRefsRejected} ارجاع جعلی ردشده).`,
      );
      return;
    }

    // followup stage (strictly guarded by Stage 4 authorization)
    if (!session || !stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ پژوهش را کامل کنید.');
      return;
    }
    const expectedId =
      findLatestPackage(session, 'followup')?.requestId ?? session?.activeRequestId;
    if (!expectedId) {
      setErrorMsg('ابتدا بسته پیگیری را بسازید.');
      return;
    }
    const nextRound = computeNextFollowupRoundIndex(session.roundsCompleted);
    const acceptedRequestIds = collectAcceptedRequestIds(
      session,
      'followup',
      nextRound,
      fingerprint,
    );
    const res = validateAndImportFollowupResponse({
      rawText: trimmed,
      expectedRequestId: expectedId,
      acceptedRequestIds,
      expectedProjectFingerprint: fingerprint,
      expectedRoundIndex: nextRound,
    });
    if (!res.ok || !res.data) {
      const joinedErr = res.errors.join(' | ');
      setLastValidationErrorForStage('followup', joinedErr);
      setErrorMsg(`پاسخ پیگیری رد شد: ${joinedErr}`);
      return;
    }
    setLastValidationErrorForStage('followup', null);
    const boundId = res.matchedRequestId ?? expectedId;
    const existingUrls = new Set(session.externalSources.map((s) => s.url.toLowerCase()));
    const addedExternal = res.externalSources.filter((s) => !existingUrls.has(s.url.toLowerCase()));
    const mergedExternal = [...session.externalSources, ...addedExternal];
    const followupUpdatedEngines: EngineId[] = [];
    if (res.data.youtubeSearch?.query.trim()) followupUpdatedEngines.push('youtubeSearch');
    if (res.data.opportunityRadar?.query.trim()) followupUpdatedEngines.push('opportunityRadar');
    if (res.data.pythonScout?.enabled && res.data.pythonScout.topic.trim()) {
      followupUpdatedEngines.push('pythonScout');
    }
    if ((res.data.channelAnalyzerTargets?.length ?? 0) > 0) {
      followupUpdatedEngines.push('channelAnalyzer');
    }
    const hasEngineUpdates = followupUpdatedEngines.length > 0;
    const mergedPlan: EngineExecutionPlan = {
      ...session.plan,
      approvedRequestId: session.plan.approvedRequestId,
      approvedRoundIndex: session.plan.approvedRoundIndex,
      approvedFingerprint: session.plan.approvedFingerprint,
      followupUpdatedEngines: hasEngineUpdates ? followupUpdatedEngines : undefined,
      youtubeSearch: res.data.youtubeSearch?.query.trim()
        ? { ...session.plan.youtubeSearch, ...res.data.youtubeSearch }
        : session.plan.youtubeSearch,
      opportunityRadar: res.data.opportunityRadar?.query.trim()
        ? { ...session.plan.opportunityRadar, ...res.data.opportunityRadar }
        : session.plan.opportunityRadar,
      pythonScout: res.data.pythonScout?.topic.trim()
        ? { ...session.plan.pythonScout, ...res.data.pythonScout }
        : session.plan.pythonScout,
      channelAnalyzerTargets: Array.from(
        new Set([
          ...session.plan.channelAnalyzerTargets,
          ...(res.data.channelAnalyzerTargets ?? []).map((t) =>
            typeof t === 'string' ? t : t.target,
          ),
        ]),
      ),
    };
    const nextAudit = {
      ...session.audit,
      factClaims: [...(session.audit.factClaims ?? [])],
      gapProgress: [...(session.audit.gapProgress ?? []), ...(res.data.gapProgress ?? [])],
      completenessNoteFa: res.data.completenessNoteFa || session.audit.completenessNoteFa,
      webFindings: [
        ...session.audit.webFindings,
        ...addedExternal.map((s) => ({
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
        })),
      ],
    };
    const counts = computeCounts({
      snapshot: session.researchSnapshot,
      audit: nextAudit,
      externalSources: mergedExternal,
      invalidRefsRejected: session.counts.invalidRefsRejected,
      executionLog: session.executionLog,
    });
    const followupGate = evaluateLocalCompletenessGate({
      snapshot: session.researchSnapshot,
      session: {
        ...session,
        plan: mergedPlan,
        audit: nextAudit,
        externalSources: mergedExternal,
      },
      isAndroid,
      hasYouTubeApiKey: hasYtKey,
      quotaLimited: isSnapshotQuotaLimited(session.researchSnapshot),
      userOverride: session.completenessOverride,
      currentFingerprint: fingerprint,
    });
    const importRec: ResearchImportRecord = {
      id: `fup_${boundId}`,
      requestId: boundId,
      stage: 'followup',
      roundIndex: nextRound,
      projectFingerprint: fingerprint,
      researchFingerprint: fingerprint,
      importedAt: new Date().toISOString(),
      valid: true,
      errors: [],
      warnings: res.warnings,
    };
    const next = ensureBaseSession({
      workflowState: hasEngineUpdates
        ? 'discovery_response_validated'
        : followupGate.sufficiencyMet
          ? 'ready_for_prompt'
          : 'curation_response_validated',
      roundsCompleted: nextRound,
      plan: mergedPlan,
      audit: nextAudit,
      externalSources: mergedExternal,
      counts,
      sufficiencyMet: followupGate.sufficiencyMet,
      sufficiencyStatus: followupGate.status,
      sufficiencyReason: followupGate.summaryFa,
      completenessGate: followupGate,
      warnings: Array.from(new Set([...(session.warnings ?? []), ...res.warnings])),
      imports: [...(session.imports ?? []), importRec],
    });
    onSaveSession(next);
    setImportDraftForStage('followup', '');
    setLastPickedFileForStage('followup', null);
    setActiveImportStage(null);
    setManualStep(null);
    if (hasEngineUpdates) setPlanOpen(true);
    else setAuditOpen(true);
    flashNotice(
      hasEngineUpdates
        ? `پاسخ پیگیری انباشت شد (+${addedExternal.length} منبع وب و کوئری‌های تکمیلی آماده اجرا).`
        : `پاسخ پیگیری انباشت شد (+${addedExternal.length} منبع وب جدید بدون حذف نتایج قبلی).`,
    );
  };

  const handlePickFileForStage = async (stage: ImportStage) => {
    if (stage === 'curation' && !snapshotLink.linked) {
      setErrorMsg(snapshotLink.reasonFa || 'مرحله ۳ قفل است: ابتدا مراحل ۱ و ۲ را تکمیل کنید.');
      return;
    }
    if (stage === 'followup' && !stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa || 'مرحله ۴ قفل است: ابتدا مراحل ۱ تا ۳ را تکمیل کنید.');
      return;
    }
    setActiveImportStage(stage);
    setErrorMsg('');
    const picked = await pickUtf8TextFile();
    if (picked.cancelled) return;
    if (picked.candidates && picked.candidates.length > 0) {
      setSafCandidates({ stage, items: picked.candidates });
      setNoticeMsg('چند فایل پیدا شد — روی نام فایل پاسخ موردنظر بزنید.');
      return;
    }
    if (!picked.ok || !picked.content) {
      setSafCandidates(null);
      setErrorMsg(picked.error ?? 'فایل خوانده نشد. می‌توانید متن JSON را Paste کنید.');
      return;
    }
    setSafCandidates(null);
    setImportDraftForStage(stage, picked.content);
    setLastPickedFileForStage(stage, {
      name: picked.fileName || 'response.json',
      bytes: picked.content.length,
    });
    setNoticeMsg(
      `فایل «${picked.fileName || 'response.json'}» بارگذاری شد (${picked.content.length.toLocaleString()} کاراکتر). در حال اعتبارسنجی…`,
    );
    await applyImportedText(stage, picked.content);
  };

  const handleSelectSafCandidate = async (candidate: PickTextFileCandidate) => {
    if (!safCandidates) return;
    const loaded = await readAndroidSafTextFile(candidate.uri);
    if (!loaded.ok || !loaded.content) {
      setErrorMsg(loaded.error ?? 'خواندن فایل انتخاب‌شده ناموفق بود.');
      return;
    }
    const targetStage = safCandidates.stage;
    setSafCandidates(null);
    setImportDraftForStage(targetStage, loaded.content);
    setLastPickedFileForStage(targetStage, {
      name: loaded.fileName || candidate.name,
      bytes: loaded.content.length,
    });
    await applyImportedText(targetStage, loaded.content);
  };

  const handlePasteFromClipboard = async (stageOverride?: ImportStage) => {
    const targetStage = stageOverride ?? activeImportStage ?? 'discovery';
    setActiveImportStage(targetStage);
    try {
      const text = await Clipboard.getStringAsync();
      if (!text.trim()) {
        setErrorMsg('کلیپ‌بورد خالی است.');
        return;
      }
      setImportDraftForStage(targetStage, text);
      setLastPickedFileForStage(targetStage, null);
      setErrorMsg('');
      setNoticeMsg(
        `متن از کلیپ‌بورد چسبانده شد (${text.length.toLocaleString()} کاراکتر). روی «اعتبارسنجی و Import» بزنید.`,
      );
    } catch {
      setErrorMsg('خواندن کلیپ‌بورد مجاز نیست؛ متن را داخل کادر بچسبانید.');
    }
  };

  const handleRunEngines = async (onlyEngines?: EngineId[], fromFollowup = false) => {
    if (busy) return;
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
    if (!plan.youtubeSearch.query.trim()) {
      setErrorMsg('کوئری YouTube Search نمی‌تواند خالی باشد.');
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
          signal,
          onProgress,
        });
        const coreOkCount = [
          res.statuses.youtubeSearch,
          res.statuses.opportunityRadar,
          res.statuses.channelAnalyzer,
          ...(isAndroid ? [res.statuses.pythonScout] : []),
        ].filter((s) => s === 'complete').length;
        const anyFailed = Object.values(res.statuses).some((s) => s === 'failed');
        const counts = computeCounts({
          snapshot: res.snapshot,
          audit: baseAuditAtStart,
          externalSources: baseExternalAtStart,
          invalidRefsRejected: baseInvalidRefsAtStart,
          executionLog: res.executionLog,
        });
        const gateAfterRun = evaluateLocalCompletenessGate({
          snapshot: res.snapshot,
          session: {
            ...runningSession,
            researchSnapshot: res.snapshot,
            audit: baseAuditAtStart,
          },
          isAndroid,
          hasYouTubeApiKey: true,
          quotaLimited: isSnapshotQuotaLimited(res.snapshot),
          userOverride: baseOverrideAtStart,
          currentFingerprint: fingerprint,
        });
        const hadPreviousCuration =
          baseAuditAtStart.acceptedVideos.length > 0 ||
          baseAuditAtStart.acceptedChannels.length > 0 ||
          baseExternalAtStart.length > 0 ||
          baseAuditAtStart.webFindings.length > 0;
        const nextSession: ExternalResearchSession = {
          ...runningSession,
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
          pendingRecuration: hadPreviousCuration ? true : basePendingFlagAtStart,
          pendingRecurationReasonFa: hadPreviousCuration
            ? 'داده‌های ۴ موتور پس از ممیزی Stage B به‌روزرسانی شدند؛ برای پوشش موارد جدید، بسته Stage B را دوباره خروجی بگیرید و Import کنید.'
            : basePendingReasonAtStart,
          warnings: Array.from(new Set([...baseWarningsAtStart, ...res.warnings])),
          channelExtractionNote: res.channelExtractionNote,
          completedAt: new Date().toISOString(),
        };
        return {
          nextSession,
          noticeMsg: `اجرای موتورها انجام شد: YT=${res.snapshot.youtubeSearch.records.length} · Radar=${res.snapshot.opportunityRadar.records.length} · Python=${res.snapshot.pythonScout.records.length} · Channels=${res.snapshot.channelAnalyzer.channels.length}.`,
        };
      },
      onAbortSession: () => ({
        ...runningSession,
        workflowState: baseSnapshotAtStart
          ? 'local_research_partial'
          : 'discovery_response_validated',
        completedAt: new Date().toISOString(),
      }),
      onFailureSession: () => ({
        ...runningSession,
        workflowState: 'local_research_partial',
        completedAt: new Date().toISOString(),
      }),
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
    if (!stage4Auth.authorized) {
      setErrorMsg(stage4Auth.reasonFa);
      return;
    }
    const reason = overrideReasonDraft.trim();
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

  const renderInlineImportDrawer = (stage: ImportStage) => {
    if (activeImportStage !== stage) return null;
    const stageDraft = importDrafts[stage] ?? '';
    const pickedMeta = lastPickedFiles[stage];
    return (
      <View style={styles.importBox}>
        <View style={styles.headerRow}>
          <Text style={[styles.stepTitle, styles.faRtl]}>
            {stage === 'discovery'
              ? 'وارد کردن پاسخ JSON مرحله ۱ (پلان)'
              : stage === 'curation'
                ? 'وارد کردن پاسخ JSON مرحله ۲ (ممیزی و منابع وب)'
                : 'وارد کردن پاسخ JSON پیگیری (Follow-up)'}
          </Text>
          <PressableFeedback
            accessibilityRole="button"
            accessibilityLabel="بستن کادر وارد کردن پاسخ"
            onPress={() => setActiveImportStage(null)}
            hitSlop={8}
          >
            <X size={16} color={palette.quiet} />
          </PressableFeedback>
        </View>
        {/* Validation action stays at top above the scrollable JSON box; Paste & Upload live exclusively in the stage header bar above. */}
        <View style={styles.btnRow}>
          <Action
            title="اعتبارسنجی و Import"
            primary
            disabled={!stageDraft.trim()}
            onPress={() => void applyImportedText(stage, stageDraft)}
            icon={<ShieldCheck size={14} color={palette.black} strokeWidth={2} />}
          />
          {stageDraft.length > 0 && (
            <Action
              title="پاک کردن"
              onPress={() => {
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
                <PressableFeedback
                  key={cand.uri}
                  onPress={() => void handleSelectSafCandidate(cand)}
                  style={styles.miniChip}
                >
                  <Text style={[styles.miniChipText, styles.enLtr]}>{cand.name}</Text>
                </PressableFeedback>
              ))}
            </View>
          </View>
        )}
        <TextInput
          value={stageDraft}
          onChangeText={(val) => setImportDraftForStage(stage, val)}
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
          <Sparkles size={16} color={palette.accent} strokeWidth={2} />
          <Text style={[styles.cardTitle, styles.faRtl]}>تحقیق ۴ موتوره با هوش مصنوعی خارجی</Text>
        </View>
        <PressableFeedback
          accessibilityRole="button"
          onPress={() => setShowAllSteps((prev) => !prev)}
          style={styles.miniLinkBtn}
        >
          <Text style={[styles.miniLinkText, styles.faRtl]}>
            {showAllSteps ? 'نمای مرحله‌ای' : 'نمایش همه'}
          </Text>
        </PressableFeedback>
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
                <Text style={styles.engineVal}>{item.count}</Text>
                <Text style={[styles.engineKey, styles.faRtl]}>{item.label}</Text>
                <View style={styles.engineStatusRow}>
                  <View style={[styles.statusDotSm, { backgroundColor: color }]} />
                  <Text style={[styles.engineStatus, { color }]}>
                    {snap ? statusBadgeLabel(st) : '—'}
                  </Text>
                </View>
              </View>
            </View>
          );
        })}
      </View>

      {/* Offline Multi-Tool Internal Brain Console */}
      <View
        style={[
          styles.brainBox,
          brainAssessment.topicDriftDetected && {
            borderColor: palette.amber,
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
          <View style={styles.brainHeaderActions}>
            {brainAssessment.synthesis && (
              <Text style={[styles.brainScoreBadge, styles.faRtl]}>
                انطباق {brainAssessment.synthesis.overallCoherence}٪
              </Text>
            )}
            <PressableFeedback
              accessibilityRole="button"
              onPress={() => setBrainOpen((v) => !v)}
              style={[styles.miniChip, brainOpen && styles.miniChipActive]}
            >
              <Text style={[styles.miniChipText, styles.faRtl]}>
                {brainOpen ? 'بستن گفتگو' : 'گفتگو و ابزارها'}
              </Text>
            </PressableFeedback>
          </View>
        </View>
        <Text style={[styles.brainActionLine, styles.faRtl]}>
          {displayFaText(
            `گام بعدی: ${brainAssessment.nextAction.labelFa} — ${brainAssessment.nextAction.detailFa}`,
          )}
        </Text>
        {!brainOpen &&
          brainAssessment.diagnosticsFa.slice(0, 2).map((diag) => (
            <Text key={diag} style={[styles.warnLine, styles.faRtl]}>
              {displayFaText(`• ${diag}`)}
            </Text>
          ))}
        {!brainOpen &&
          brainAssessment.insightsFa.slice(0, 2).map((ins) => (
            <Text key={ins} style={[styles.brainInsightLine, styles.faRtl]}>
              {displayFaText(`• ${ins}`)}
            </Text>
          ))}

        {brainOpen && (
          <View style={styles.brainConsole}>
            <View style={styles.btnRow}>
              {(
                [
                  'تشخیص کامل وضعیت',
                  'پلان بساز',
                  'آنالیز داده‌ها',
                  'زاویه وایرال',
                  'سوال برای هوش مصنوعی خارجی',
                  'بررسی علمی منابع',
                  'بررسی خطای JSON',
                ] as const
              ).map((promptChip) => (
                <PressableFeedback
                  key={promptChip}
                  accessibilityRole="button"
                  onPress={() => {
                    const turn = runOfflineBrainTurn(promptChip, {
                      projectId,
                      topic,
                      brief,
                      prefs,
                      session,
                      fingerprint,
                      assessment: brainAssessment,
                      isAndroid,
                      hasYtKey,
                      draftInputs: importDrafts,
                      lastErrors: lastValidationErrors,
                    });
                    usePipelineRuntime
                      .getState()
                      .appendBrainMessages(projectId, [turn.userEntry, turn.brainEntry]);
                  }}
                  style={styles.miniChip}
                >
                  <Text style={[styles.miniChipText, styles.faRtl]}>{promptChip}</Text>
                </PressableFeedback>
              ))}
              {brainMessages.length > 0 && (
                <PressableFeedback
                  accessibilityRole="button"
                  onPress={() => usePipelineRuntime.getState().clearBrainMessages(projectId)}
                  style={styles.miniChip}
                >
                  <Text style={[styles.miniChipText, styles.faRtl]}>پاک کردن گفتگو</Text>
                </PressableFeedback>
              )}
            </View>

            {brainMessages.length > 0 && (
              <ScrollView
                style={styles.brainHistoryScroll}
                contentContainerStyle={styles.brainHistoryContent}
                nestedScrollEnabled
              >
                {brainMessages.map((msg) => {
                  const isUser = msg.role === 'user';
                  const traceOpen = expandedTraceIds[msg.id] ?? false;
                  return (
                    <View
                      key={msg.id}
                      style={[styles.brainBubble, isUser ? styles.brainBubbleUser : styles.brainBubbleBot]}
                    >
                      <Text style={[styles.brainBubbleText, styles.faRtl]}>
                        {displayFaText(msg.textFa)}
                      </Text>

                      {!isUser && (msg.toolCalls?.length ?? 0) > 0 && (
                        <PressableFeedback
                          accessibilityRole="button"
                          onPress={() =>
                            setExpandedTraceIds((prev) => ({ ...prev, [msg.id]: !traceOpen }))
                          }
                          style={styles.brainTraceToggle}
                        >
                          <Wrench size={11} color={palette.secondary} strokeWidth={2} />
                          <Text style={[styles.brainTraceLabel, styles.faRtl]}>
                            {displayFaText(
                              `${traceOpen ? 'مخفی کردن' : 'نمایش'} استدلال و ابزارها (${msg.toolCalls?.length ?? 0})`,
                            )}
                          </Text>
                        </PressableFeedback>
                      )}

                      {!isUser && traceOpen && (
                        <View style={styles.brainTraceBox}>
                          {(msg.reasoningStepsFa ?? []).map((stepLine) => (
                            <Text key={stepLine} style={[styles.brainTraceText, styles.faRtl]}>
                              {displayFaText(`→ ${stepLine}`)}
                            </Text>
                          ))}
                          {(msg.toolCalls ?? []).map((tc) => (
                            <Text key={`${msg.id}_${tc.toolId}`} style={[styles.brainTraceText, styles.faRtl]}>
                              {displayFaText(`• [${tc.status}] ${tc.labelFa}: ${tc.summaryFa}`)}
                            </Text>
                          ))}
                        </View>
                      )}

                      {!isUser && msg.followUpQuestionFa && (
                        <Text style={[styles.brainInsightLine, styles.faRtl]}>
                          {displayFaText(`سوال: ${msg.followUpQuestionFa}`)}
                        </Text>
                      )}

                      {!isUser && (msg.actions?.length ?? 0) > 0 && (
                        <View style={styles.btnRow}>
                          {(msg.actions ?? []).map((act: BrainActionChip) => (
                            <Action
                              key={`${msg.id}_${act.id}`}
                              title={act.labelFa}
                              primary={act.primary}
                              onPress={() => {
                                if (act.kind === 'run_engines') {
                                  void handleRunEngines(act.onlyEngines, false);
                                } else if (act.kind === 'run_followup_engines') {
                                  void handleRunEngines(followupAuth.updatedEngines, true);
                                } else if (act.kind === 'apply_smart_plan' && act.planPatch) {
                                  updateDraftPlan({
                                    ytQuery: act.planPatch.ytQuery,
                                    radarQuery: act.planPatch.radarQuery,
                                    pythonTopic: act.planPatch.pythonTopic,
                                    channels: act.planPatch.channels.join(', '),
                                  });
                                  setPlanOpen(true);
                                  setManualStep(2);
                                  flashNotice('کوئری‌های پیشنهادی مغز داخلی در ویرایشگر مرحله ۲ قرار گرفت.');
                                } else if (act.kind === 'export_stage1') {
                                  void handleExportDiscovery(false);
                                } else if (act.kind === 'export_stage3') {
                                  void handleExportCuration(false);
                                } else if (act.kind === 'export_stage4') {
                                  void handleExportFollowup(false);
                                } else if (act.kind === 'open_import' && act.stage) {
                                  setActiveImportStage(act.stage);
                                  if (act.step) setManualStep(act.step);
                                } else if (act.kind === 'go_to_step' && act.step) {
                                  setManualStep(act.step);
                                } else if (act.kind === 'copy_text' && act.copyText) {
                                  void Clipboard.setStringAsync(act.copyText).then(() => {
                                    flashNotice(act.copyNoticeFa ?? 'متن کپی شد.');
                                  });
                                }
                              }}
                            />
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })}
              </ScrollView>
            )}

            <View style={styles.brainInputRow}>
              <TextInput
                value={brainInput}
                onChangeText={setBrainInput}
                placeholder="هر سوال یا دستوری به فارسی/انگلیسی بنویس (مثلاً: روی @pbsspacetime تحلیل کن)"
                placeholderTextColor={palette.quiet}
                style={[styles.input, styles.faRtl, { flex: 1 }]}
                onSubmitEditing={() => {
                  const text = brainInput.trim();
                  if (!text) return;
                  const turn = runOfflineBrainTurn(text, {
                    projectId,
                    topic,
                    brief,
                    prefs,
                    session,
                    fingerprint,
                    assessment: brainAssessment,
                    isAndroid,
                    hasYtKey,
                    draftInputs: importDrafts,
                    lastErrors: lastValidationErrors,
                  });
                  usePipelineRuntime
                    .getState()
                    .appendBrainMessages(projectId, [turn.userEntry, turn.brainEntry]);
                  setBrainInput('');
                }}
              />
              <PressableFeedback
                accessibilityRole="button"
                accessibilityLabel="ارسال به مغز داخلی"
                onPress={() => {
                  const text = brainInput.trim();
                  if (!text) return;
                  const turn = runOfflineBrainTurn(text, {
                    projectId,
                    topic,
                    brief,
                    prefs,
                    session,
                    fingerprint,
                    assessment: brainAssessment,
                    isAndroid,
                    hasYtKey,
                    draftInputs: importDrafts,
                    lastErrors: lastValidationErrors,
                  });
                  usePipelineRuntime
                    .getState()
                    .appendBrainMessages(projectId, [turn.userEntry, turn.brainEntry]);
                  setBrainInput('');
                }}
                style={styles.brainSendBtn}
              >
                <Send size={15} color={palette.black} strokeWidth={2.2} />
              </PressableFeedback>
            </View>
          </View>
        )}
      </View>

      {/* 4-Step Visual Stepper Rail */}
      {!showAllSteps && (
        <View style={styles.stepperRail}>
          {(
            [
              { step: 1 as const, label: '۱. پلان AI', done: hasStep1Done, locked: false },
              {
                step: 2 as const,
                label: '۲. اجرای موتورها',
                done: hasStep2Done,
                locked: !hasStep1Done,
              },
              {
                step: 3 as const,
                label: '۳. ممیزی',
                done: hasStep3Done,
                locked: !hasStep2Done,
              },
              {
                step: 4 as const,
                label: '۴. تکمیل',
                done: hasStep4Done,
                locked: !stage4Auth.authorized,
              },
            ] as const
          ).map((item) => {
            const selected = activeStep === item.step;
            return (
              <PressableFeedback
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
                <Text
                  numberOfLines={1}
                  style={[
                    styles.stepperLabel,
                    styles.faRtl,
                    selected && styles.stepperLabelActive,
                    !selected && item.done && styles.stepperLabelDone,
                  ]}
                >
                  {item.done && !selected
                    ? `✓ ${item.label}`
                    : item.locked
                      ? `🔒 ${item.label}`
                      : item.label}
                </Text>
              </PressableFeedback>
            );
          })}
        </View>
      )}

      {session?.pendingRecuration && (
        <View
          style={{
            flexDirection: 'row-reverse',
            alignItems: 'center',
            gap: 8,
            padding: 10,
            borderRadius: 10,
            borderWidth: 1,
            borderColor: palette.amber,
            backgroundColor: palette.amberSoft,
          }}
        >
          <AlertCircle size={15} color={palette.amber} strokeWidth={2} />
          <Text style={[styles.warnLine, styles.faRtl, { flex: 1 }]}>
            {displayFaText(
              session.pendingRecurationReasonFa ||
                'داده‌های ۴ موتور پس از ممیزی Stage B تغییر کرده‌اند؛ برای به‌روزرسانی ارجاعات معتبر، Stage B را دوباره خروجی بگیرید و Import کنید.',
            )}
          </Text>
        </View>
      )}

      {/* Stage 1: Discovery Package & AI Query Plan */}
      {(showAllSteps || activeStep === 1) && (
        <View style={styles.stepSection}>
          <View style={styles.headerRow}>
            <Text style={[styles.stepTitle, styles.faRtl]}>
              مرحله ۱ — دریافت پلان جست‌وجو از هوش مصنوعی
            </Text>
          </View>
          <Text style={[styles.stepDesc, styles.faRtl]}>
            بسته مرحله ۱ را بسازید و به AI بدهید تا کوئری‌های بهینه ۴ موتور را برگرداند، سپس پاسخ را
            Import کنید.
          </Text>
          <View style={styles.btnRow}>
            <Action
              title="کپی"
              onPress={() => void handleExportDiscovery(true)}
              icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
            />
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
          <View style={styles.btnRow}>
            <Action
              title="چسباندن"
              onPress={() => {
                setActiveImportStage('discovery');
                setErrorMsg('');
                void handlePasteFromClipboard('discovery');
              }}
              icon={<ClipboardPaste size={13} color={palette.secondary} strokeWidth={1.9} />}
            />
            <Action
              title="آپلود"
              onPress={() => void handlePickFileForStage('discovery')}
              icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
            />
          </View>
          {renderInlineImportDrawer('discovery')}
        </View>
      )}

      {/* Stage 2: Editable Plan + Run 4 Engines */}
      {(showAllSteps || activeStep === 2) && (
        <View style={styles.stepSection}>
          <View style={styles.stage2HeaderRow}>
            <Text style={[styles.stepTitle, styles.stepTitleFlex, styles.faRtl]}>
              مرحله ۲ — اجرای چهار موتور داخلی روی دستگاه
            </Text>
            <PressableFeedback
              accessibilityRole="button"
              isDisabled={!stage1Auth.authorized}
              onPress={() => setPlanOpen((v) => !v)}
              style={[styles.miniChip, !stage1Auth.authorized && styles.miniChipDisabled]}
            >
              <Text style={[styles.miniChipText, styles.faRtl]}>
                {planOpen ? 'بستن ویرایش کوئری' : 'ویرایش کوئری‌ها'}
              </Text>
            </PressableFeedback>
          </View>

          {!stage1Auth.authorized && (
            <View style={styles.gapRow}>
              <AlertCircle size={14} color={palette.amber} strokeWidth={2} />
              <Text style={[styles.warnLine, styles.faRtl, { flex: 1 }]}>
                {displayFaText(stage1Auth.reasonFa)}
              </Text>
            </View>
          )}

          {!planOpen && (
            <Text numberOfLines={2} style={[styles.stepDesc, styles.enLtr]}>
              YT: {draftYtQuery || '—'} · Radar: {draftRadarQuery || '—'}
              {draftChannels ? ` · Channels: ${draftChannels}` : ''}
            </Text>
          )}

          {planOpen && (
            <View style={styles.planInputs}>
              <Text style={[styles.inputLabel, styles.faRtl]}>کوئری YouTube Search</Text>
              <TextInput
                value={draftYtQuery}
                onChangeText={(val) => updateDraftPlan({ ytQuery: val })}
                placeholder="e.g. Webb telescope dark matter explained"
                placeholderTextColor={palette.quiet}
                style={[styles.input, styles.enLtr]}
              />
              <Text style={[styles.inputLabel, styles.faRtl]}>کوئری Opportunity Radar</Text>
              <TextInput
                value={draftRadarQuery}
                onChangeText={(val) => updateDraftPlan({ radarQuery: val })}
                placeholder="e.g. black hole breakthrough"
                placeholderTextColor={palette.quiet}
                style={[styles.input, styles.enLtr]}
              />
              {isAndroid && (
                <>
                  <View style={styles.headerRow}>
                    <Text style={[styles.inputLabel, styles.faRtl]}>
                      موضوع Python Scout (Android)
                    </Text>
                    <PressableFeedback
                      onPress={() => updateDraftPlan({ pythonEnabled: !draftPythonEnabled })}
                      style={[styles.miniChip, draftPythonEnabled && styles.miniChipActive]}
                    >
                      <Text style={[styles.miniChipText, styles.faRtl]}>
                        {draftPythonEnabled ? 'فعال' : 'خاموش'}
                      </Text>
                    </PressableFeedback>
                  </View>
                  <TextInput
                    value={draftPythonTopic}
                    onChangeText={(val) => updateDraftPlan({ pythonTopic: val })}
                    placeholder="Python Scout breakout topic"
                    placeholderTextColor={palette.quiet}
                    style={[styles.input, styles.enLtr]}
                  />
                </>
              )}
              <Text style={[styles.inputLabel, styles.faRtl]}>
                کانال‌های Channel Analyzer (با کاما جدا کنید: @handle یا UC...)
              </Text>
              <TextInput
                value={draftChannels}
                onChangeText={(val) => updateDraftPlan({ channels: val })}
                placeholder="@pbsspacetime, @astrumspace"
                placeholderTextColor={palette.quiet}
                style={[styles.input, styles.enLtr]}
              />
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
                primary={autoStep === 2 && stage1Auth.authorized}
                disabled={!stage1Auth.authorized}
                onPress={() => void handleRunEngines()}
                icon={
                  <Play
                    size={14}
                    color={autoStep === 2 && stage1Auth.authorized ? palette.black : palette.text}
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
            {!busy && failedOrEmptyEngines.length > 0 && stage1Auth.authorized && (
              <Action
                title={`تلاش مجدد (${failedOrEmptyEngines.length})`}
                onPress={() => void handleRunEngines(failedOrEmptyEngines)}
                icon={<RefreshCw size={13} color={palette.amber} strokeWidth={2} />}
              />
            )}
          </View>

          {busy && progress && (
            <View style={styles.progressBox}>
              <ActivityIndicator size="small" color={palette.accent} />
              <Text style={[styles.progressText, styles.faRtl]}>
                {displayFaText(progress.messageFa)} ({progress.completedCount}/{progress.totalCount}
                )
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Stage 3: Stage B Evidence Curation & Web Research */}
      {(showAllSteps || activeStep === 3) && (
        <View style={styles.stepSection}>
          <Text style={[styles.stepTitle, styles.faRtl]}>
            مرحله ۳ — ممیزی داده‌ها و تحقیق وب علمی
          </Text>
          <Text style={[styles.stepDesc, styles.faRtl]}>
            {snapshotLink.linked
              ? 'Snapshot واقعی آماده است؛ بسته مرحله ۲ را به AI بدهید تا نویزها حذف و منابع علمی اضافه شوند.'
              : snapshotLink.reasonFa ||
                'ابتدا مرحله ۱ و مرحله ۲ (اجرای ۴ موتور) را کامل کنید تا داده‌های واقعی گردآوری شوند.'}
          </Text>
          <View style={styles.btnRow}>
            <Action
              title="کپی"
              disabled={!snapshotLink.linked}
              onPress={() => void handleExportCuration(true)}
              icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
            />
            <Action
              title="دریافت"
              primary={autoStep === 3 && snapshotLink.linked}
              disabled={!snapshotLink.linked}
              onPress={() => void handleExportCuration(false)}
              icon={
                <Download
                  size={14}
                  color={autoStep === 3 && snapshotLink.linked ? palette.black : palette.text}
                  strokeWidth={2}
                />
              }
            />
          </View>
          <View style={styles.btnRow}>
            <Action
              title="چسباندن"
              disabled={!snapshotLink.linked}
              onPress={() => {
                setActiveImportStage('curation');
                setErrorMsg('');
                void handlePasteFromClipboard('curation');
              }}
              icon={<ClipboardPaste size={13} color={palette.secondary} strokeWidth={1.9} />}
            />
            <Action
              title="آپلود"
              disabled={!snapshotLink.linked}
              onPress={() => void handlePickFileForStage('curation')}
              icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
            />
          </View>
          {renderInlineImportDrawer('curation')}
        </View>
      )}

      {/* Stage 4: Completeness Gate, Follow-up & Audit Report (Strictly Locked until Steps 1–3 Complete) */}
      {(showAllSteps || activeStep === 4) && (
        <View style={styles.stepSection}>
          <Text style={[styles.stepTitle, styles.faRtl]}>مرحله ۴ — دروازه تکمیل و گزارش ممیزی</Text>
          {!stage4Auth.authorized ? (
            <View style={styles.lockedStageBox}>
              <View style={styles.gapRow}>
                <Lock size={15} color={palette.amber} strokeWidth={2} />
                <Text style={[styles.warnLine, styles.faRtl, { flex: 1 }]}>
                  {displayFaText(stage4Auth.reasonFa)}
                </Text>
              </View>
              <View style={styles.btnRow}>
                <Action
                  title="کپی"
                  disabled
                  onPress={() => undefined}
                  icon={<Copy size={13} color={palette.quiet} strokeWidth={1.9} />}
                />
                <Action
                  title="دریافت"
                  disabled
                  onPress={() => undefined}
                  icon={<Download size={13} color={palette.quiet} strokeWidth={2} />}
                />
                <Action
                  title="چسباندن"
                  disabled
                  onPress={() => undefined}
                  icon={<ClipboardPaste size={13} color={palette.quiet} strokeWidth={1.9} />}
                />
                <Action
                  title="آپلود"
                  disabled
                  onPress={() => undefined}
                  icon={<FileUp size={13} color={palette.quiet} strokeWidth={1.9} />}
                />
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
                <PressableFeedback onPress={() => setAuditOpen((v) => !v)} style={styles.miniChip}>
                  <Text style={[styles.miniChipText, styles.faRtl]}>
                    {auditOpen ? 'بستن گزارش' : 'گزارش ممیزی'}
                  </Text>
                </PressableFeedback>
              </View>

              {!gate.sufficiencyMet && (
                <>
                  <View style={styles.btnRow}>
                    <Action
                      title="کپی"
                      onPress={() => void handleExportFollowup(true)}
                      icon={<Copy size={13} color={palette.secondary} strokeWidth={1.9} />}
                    />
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
                  <View style={styles.btnRow}>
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
                    <Action
                      title="آپلود"
                      onPress={() => void handlePickFileForStage('followup')}
                      icon={<FileUp size={13} color={palette.accent} strokeWidth={1.9} />}
                    />
                    <PressableFeedback
                      onPress={() => setOverrideOpen((v) => !v)}
                      style={styles.miniChip}
                    >
                      <Text style={[styles.miniChipText, styles.faRtl]}>
                        {overrideOpen ? 'بستن عبور استثنایی' : 'تایید دستی (Override)'}
                      </Text>
                    </PressableFeedback>
                  </View>
                </>
              )}

              {renderInlineImportDrawer('followup')}

              {session.completenessOverride?.enabled && (
                <View style={styles.btnRow}>
                  <Text style={[styles.warnLine, styles.faRtl, { flex: 1 }]}>
                    {displayFaText(`تایید استثنایی فعال: ${session.completenessOverride.reason}`)}
                  </Text>
                  <PressableFeedback
                    onPress={handleClearCompletenessOverride}
                    style={styles.miniChip}
                  >
                    <Text style={[styles.miniChipText, styles.faRtl]}>لغو تایید</Text>
                  </PressableFeedback>
                </View>
              )}

              {overrideOpen && !gate.sufficiencyMet && (
                <View style={styles.planInputs}>
                  <Text style={[styles.inputLabel, styles.faRtl]}>
                    دلیل علمی یا اجرایی برای ساخت پرامپت بدون رفع کامل شکاف‌ها (داخل پرامپت درج
                    می‌شود):
                  </Text>
                  <TextInput
                    value={overrideReasonDraft}
                    onChangeText={setOverrideReasonDraft}
                    placeholder="مثلاً: کلید YouTube سهمیه ندارد / داده‌های موجود کافی است..."
                    placeholderTextColor={palette.quiet}
                    style={[styles.input, styles.faRtl]}
                  />
                  <Action
                    title="ثبت تایید استثنایی و آماده‌سازی پرامپت"
                    onPress={handleApplyCompletenessOverride}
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
}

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
    engineStrip: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.65)',
      paddingVertical: 8,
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
      gap: 2,
    },
    engineVal: {
      color: palette.text,
      fontSize: 15,
      fontWeight: '800',
      fontVariant: ['tabular-nums'],
    },
    engineKey: {
      color: palette.quiet,
      fontSize: 10.5,
      fontWeight: '600',
    },
    engineStatusRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 4,
    },
    statusDotSm: {
      width: 5,
      height: 5,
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
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(16, 26, 46, 0.7)',
    },
    stepperNode: {
      flex: 1,
      minHeight: 34,
      alignItems: 'center',
      justifyContent: 'center',
      borderRadius: 8,
      paddingHorizontal: 4,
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
      opacity: 0.65,
    },
    brainBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      paddingHorizontal: 11,
      paddingVertical: 9,
      gap: 5,
    },
    brainTitle: {
      color: palette.text,
      fontSize: 12,
      fontWeight: '700',
    },
    brainScoreBadge: {
      color: palette.accent,
      fontSize: 11,
      fontWeight: '700',
    },
    brainActionLine: {
      color: palette.faText,
      fontSize: 11.5,
      lineHeight: 17,
      fontWeight: '600',
    },
    brainInsightLine: {
      color: palette.live,
      fontSize: 11,
      lineHeight: 16,
    },
    lockedStageBox: {
      borderRadius: 12,
      borderWidth: 1,
      borderColor: palette.amber,
      backgroundColor: palette.amberSoft,
      padding: 11,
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
      gap: 9,
      paddingTop: 10,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    stepTitle: {
      color: palette.text,
      fontSize: 13,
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
      lineHeight: 18,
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
    brainHeaderActions: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 6,
    },
    brainConsole: {
      gap: 8,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: palette.line,
    },
    brainHistoryScroll: {
      maxHeight: 290,
    },
    brainHistoryContent: {
      gap: 8,
      paddingVertical: 2,
    },
    brainBubble: {
      gap: 6,
      borderRadius: 12,
      borderWidth: 1,
      padding: 10,
    },
    brainBubbleUser: {
      borderColor: palette.accentBorder,
      backgroundColor: palette.accentSoft,
      alignSelf: 'flex-end',
      maxWidth: '92%',
    },
    brainBubbleBot: {
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.raised : 'rgba(12, 20, 36, 0.85)',
      alignSelf: 'stretch',
    },
    brainBubbleText: {
      color: palette.faText,
      fontSize: 12,
      lineHeight: 18,
    },
    brainTraceToggle: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 5,
      alignSelf: 'flex-start',
    },
    brainTraceLabel: {
      color: palette.secondary,
      fontSize: 10.5,
      fontWeight: '700',
    },
    brainTraceBox: {
      gap: 3,
      padding: 8,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: palette.line,
      backgroundColor: palette.isObsidian ? palette.panel : 'rgba(6, 12, 24, 0.72)',
    },
    brainTraceText: {
      color: palette.quiet,
      fontSize: 10.5,
      lineHeight: 15,
    },
    brainInputRow: {
      flexDirection: I18nManager.isRTL ? 'row' : 'row-reverse',
      alignItems: 'center',
      gap: 8,
    },
    brainSendBtn: {
      width: 40,
      height: 40,
      borderRadius: 11,
      backgroundColor: palette.accent,
      alignItems: 'center',
      justifyContent: 'center',
    },
  }),
);
