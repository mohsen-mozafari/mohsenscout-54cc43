import type {
  CosyVoiceInstructionCode,
  ResolvedChannelPillarId,
  ResolvedNarrativeModeId,
} from './channel-blueprint';
import type {
  EngineExecutionPlan,
  EngineId,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ProjectStudioPrefs,
  ResearchImportRecord,
  ResearchPackageMetadata,
} from './research-types';

/**
 * Pure, centralized authorization & provenance guards for MOHSEN SCOUT's
 * Manual External-AI Research Pipeline.
 *
 * Fail-closed guarantees:
 * 0. Stage 1 stays strictly locked until the creator explicitly enters and
 *    confirms all required manual studio/research settings (`verifyStage1SettingsGate`).
 * 1. No local engine run, retry, or curation export is permitted without a
 *    validated Stage-1 (`discovery`) import matching `session.packages`,
 *    `session.imports`, `requestId`, `roundIndex`, `projectFingerprint`, and
 *    `plan.source === 'external_ai_validated'`.
 * 2. Changing any research-critical project setting invalidates the current
 *    fingerprint and immediately blocks execution as stale.
 * 3. Completeness Override can NEVER bypass missing Stage-1 authorization.
 * 4. Follow-up reruns require a valid imported Follow-up response and only
 *    authorize rerunning the exact engines updated by that Follow-up.
 * 5. Stepper completion is derived strictly from validated records and
 *    provenance — never from a workflow label or unlinked snapshot alone.
 */

export interface Stage1SettingsGateResult {
  unlocked: boolean;
  fieldsComplete: boolean;
  confirmed: boolean;
  missingFields: string[];
  missingFieldsFa: string[];
  reasonFa: string;
}

const VALID_WORKFLOWS = new Set(['single', 'phase1', 'phase2']);
const VALID_MODES = new Set(['long', 'short', 'titles', 'audit']);
const VALID_LONG_LENGTHS = new Set(['8-10m', '12-15m', '18-25m']);
const VALID_SHORT_LENGTHS = new Set(['30-45s', '45-60s']);
const VALID_TONES = new Set([
  'cinematic',
  'scientific',
  'storytelling',
  'casual',
  'news',
  'mindblowing',
  'calm',
  'debunk',
]);
const VALID_AUDIENCE_DEPTHS = new Set(['broad', 'deep', 'story']);
const VALID_PILLARS = new Set(['defies_expectations', 'worlds_beyond_earth', 'cosmic_mysteries']);
const VALID_NARRATIVE_MODES = new Set(['investigation', 'mechanism_scale']);
const VALID_PRODUCTION_LEVELS = new Set(['standard', 'signature', 'discovery_update']);

/**
 * Pure, fail-closed gate locking Stage 1 until the creator explicitly selects
 * and confirms every manual studio/research setting (NO offline auto defaults).
 */
export function verifyStage1SettingsGate(params: {
  topic?: string;
  prefs?: ProjectStudioPrefs | null;
}): Stage1SettingsGateResult {
  const topic = (params.topic ?? '').trim();
  const prefs = params.prefs ?? undefined;
  const missingFields: string[] = [];
  const missingFieldsFa: string[] = [];

  if (!topic) {
    missingFields.push('topic');
    missingFieldsFa.push('عنوان یا موضوع پروژه');
  }
  if (!prefs?.workflow || !VALID_WORKFLOWS.has(prefs.workflow)) {
    missingFields.push('workflow');
    missingFieldsFa.push('روش گرفتن خروجی');
  }
  if (!prefs?.mode || !VALID_MODES.has(prefs.mode)) {
    missingFields.push('mode');
    missingFieldsFa.push('قالب خروجی ویدئو');
  } else if (prefs.mode === 'long') {
    if (!prefs.longLength || !VALID_LONG_LENGTHS.has(prefs.longLength)) {
      missingFields.push('longLength');
      missingFieldsFa.push('مدت هدف ویدئوی بلند');
    }
  } else if (prefs.mode === 'short') {
    if (!prefs.shortLength || !VALID_SHORT_LENGTHS.has(prefs.shortLength)) {
      missingFields.push('shortLength');
      missingFieldsFa.push('مدت هدف شورتس');
    }
  }
  if (!prefs?.tone || !VALID_TONES.has(prefs.tone)) {
    missingFields.push('tone');
    missingFieldsFa.push('لحن انگلیسی یوتیوب');
  }
  if (!prefs?.audienceDepth || !VALID_AUDIENCE_DEPTHS.has(prefs.audienceDepth)) {
    missingFields.push('audienceDepth');
    missingFieldsFa.push('سطح مخاطب و عمق علمی');
  }
  if (!prefs?.pillar || !VALID_PILLARS.has(prefs.pillar)) {
    missingFields.push('pillar');
    missingFieldsFa.push('ستون محتوایی کانال');
  }
  if (!prefs?.narrativeMode || !VALID_NARRATIVE_MODES.has(prefs.narrativeMode)) {
    missingFields.push('narrativeMode');
    missingFieldsFa.push('حالت روایت');
  }
  if (!prefs?.productionLevel || !VALID_PRODUCTION_LEVELS.has(prefs.productionLevel)) {
    missingFields.push('productionLevel');
    missingFieldsFa.push('سطح پیچیدگی تولید (۲D)');
  }

  const fieldsComplete = missingFields.length === 0;
  const confirmed =
    typeof prefs?.settingsConfirmedAt === 'number' &&
    Number.isFinite(prefs.settingsConfirmedAt) &&
    prefs.settingsConfirmedAt > 0;
  const unlocked = fieldsComplete && confirmed;

  const isManualMode = prefs?.promptSourceMode === 'manual';
  let reasonFa: string;
  if (!fieldsComplete) {
    reasonFa = isManualMode
      ? `پرامپت خروجی در حالت دستی قفل است — ابتدا این تنظیمات را مشخص و ثبت کنید: ${missingFieldsFa.join('، ')}.`
      : `مرحله ۱ قفل است — ابتدا این تنظیمات دستی را مشخص و ثبت کنید: ${missingFieldsFa.join('، ')}.`;
  } else if (!confirmed) {
    reasonFa = isManualMode
      ? 'همه تنظیمات دستی انتخاب شده‌اند — برای باز شدن پرامپت خروجی، دکمه «ثبت تنظیمات و تولید پرامپت خروجی» را در بخش تنظیمات بزنید.'
      : 'تنظیمات دستی انتخاب شده‌اند — برای باز شدن مرحله ۱، دکمه «ثبت تنظیمات و باز کردن مرحله ۱» را در بخش تنظیمات بزنید.';
  } else {
    reasonFa = isManualMode
      ? 'تنظیمات دستی ثبت شده است؛ پرامپت خروجی آماده است.'
      : 'تنظیمات دستی ثبت شده است؛ مرحله ۱ آماده اجراست.';
  }

  return {
    unlocked,
    fieldsComplete,
    confirmed,
    missingFields,
    missingFieldsFa,
    reasonFa,
  };
}

export interface Stage1AuthorizationResult {
  authorized: boolean;
  stale: boolean;
  reasonCode:
    | 'ok'
    | 'no_session'
    | 'no_discovery_package'
    | 'no_discovery_import'
    | 'plan_not_ai_validated'
    | 'fingerprint_mismatch'
    | 'request_mismatch'
    | 'round_mismatch';
  reasonFa: string;
  packageMeta?: ResearchPackageMetadata;
  importRecord?: ResearchImportRecord;
}

export interface SnapshotLinkageResult {
  linked: boolean;
  stale: boolean;
  reasonFa: string;
}

export interface FollowupRerunAuthorizationResult {
  authorized: boolean;
  updatedEngines: EngineId[];
  reasonFa: string;
  importRecord?: ResearchImportRecord;
}

export interface Stage4AuthorizationResult {
  authorized: boolean;
  stale: boolean;
  blockedByStage: 1 | 2 | 3 | null;
  reasonFa: string;
}

export interface PromptGenerationAuthorizationResult {
  authorized: boolean;
  mode: 'research' | 'manual';
  missingStage: 1 | 2 | 3 | 4 | null;
  stale: boolean;
  reasonFa: string;
}

export interface DerivedPipelineStepperState {
  hasStep1Done: boolean;
  hasStep2Done: boolean;
  hasStep3Done: boolean;
  hasStep4Done: boolean;
  stage1Stale: boolean;
  stage1Auth: Stage1AuthorizationResult;
  snapshotLink: SnapshotLinkageResult;
  stage4Auth: Stage4AuthorizationResult;
}

export const STAGE1_MISSING_REASON_FA =
  'ابتدا پاسخ معتبر مرحله ۱ را از هوش مصنوعی دریافت و Import کنید؛ تا آن زمان هیچ موتوری اجرا نمی‌شود.';

export const STAGE1_STALE_REASON_FA =
  'تنظیمات یا موضوع پروژه پس از مرحله ۱ تغییر کرده است؛ برای اجرای دوباره، یک بسته مرحله ۱ جدید بسازید و پاسخ آن را Import کنید.';

function findPackageByRequestId(
  session: ExternalResearchSession,
  stage: ResearchPackageMetadata['stage'],
  requestId: string,
): ResearchPackageMetadata | undefined {
  return (session.packages ?? []).find((p) => p.stage === stage && p.requestId === requestId);
}

function findLatestValidImport(
  session: ExternalResearchSession,
  stage: ResearchImportRecord['stage'],
): ResearchImportRecord | undefined {
  const list = session.imports ?? [];
  for (let i = list.length - 1; i >= 0; i -= 1) {
    const rec = list[i];
    if (rec.stage === stage && rec.valid) return rec;
  }
  return undefined;
}

export function fingerprintMatches(
  currentFingerprint: string,
  storedProjectFp?: string,
  storedResearchFp?: string,
): boolean {
  if (!currentFingerprint) return false;
  if (!storedProjectFp && !storedResearchFp) return false;
  if (currentFingerprint.startsWith('fp_r1_')) {
    if (storedResearchFp) return storedResearchFp === currentFingerprint;
    return storedProjectFp === currentFingerprint;
  }
  return storedProjectFp === currentFingerprint || storedResearchFp === currentFingerprint;
}

export function verifyStage1Authorization(params: {
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
}): Stage1AuthorizationResult {
  const { session, currentFingerprint } = params;
  if (!session) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'no_session',
      reasonFa: STAGE1_MISSING_REASON_FA,
    };
  }

  const discoveryPackages = (session.packages ?? []).filter((p) => p.stage === 'discovery');
  if (discoveryPackages.length === 0) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'no_discovery_package',
      reasonFa: STAGE1_MISSING_REASON_FA,
    };
  }

  const latestImport = findLatestValidImport(session, 'discovery');
  if (!latestImport) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'no_discovery_import',
      reasonFa: STAGE1_MISSING_REASON_FA,
    };
  }

  const matchedPkg = findPackageByRequestId(session, 'discovery', latestImport.requestId);
  if (!matchedPkg) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'request_mismatch',
      reasonFa:
        'سابقه بسته مرحله ۱ متناظر با پاسخ Import‌شده پیدا نشد؛ لطفاً بسته مرحله ۱ جدید بسازید و پاسخ را Import کنید.',
    };
  }

  const plan = session.plan;
  if (!plan || plan.source !== 'external_ai_validated') {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'plan_not_ai_validated',
      reasonFa: STAGE1_MISSING_REASON_FA,
    };
  }

  // Plan must explicitly bind to the exact validated Stage-1 request (or legacy approvedRequestId missing fails closed)
  if (!plan.approvedRequestId || plan.approvedRequestId !== latestImport.requestId) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'request_mismatch',
      reasonFa:
        'پلان فعلی به پاسخ معتبر مرحله ۱ متصل نیست؛ لطفاً پاسخ مرحله ۱ جدید را دوباره Import کنید.',
    };
  }

  if (
    !matchedPkg.roundIndex ||
    !latestImport.roundIndex ||
    latestImport.roundIndex !== matchedPkg.roundIndex ||
    (plan.approvedRoundIndex !== undefined && plan.approvedRoundIndex !== matchedPkg.roundIndex)
  ) {
    return {
      authorized: false,
      stale: false,
      reasonCode: 'round_mismatch',
      reasonFa:
        'شماره راند پاسخ مرحله ۱ با بسته صادرشده مطابقت ندارد؛ لطفاً بسته مرحله ۱ جدید بسازید.',
    };
  }

  if (
    !fingerprintMatches(
      currentFingerprint,
      matchedPkg.projectFingerprint,
      matchedPkg.researchFingerprint,
    ) ||
    !fingerprintMatches(
      currentFingerprint,
      session.projectFingerprint,
      session.researchFingerprint,
    ) ||
    (latestImport.projectFingerprint || latestImport.researchFingerprint
      ? !fingerprintMatches(
          currentFingerprint,
          latestImport.projectFingerprint,
          latestImport.researchFingerprint,
        )
      : false) ||
    !(plan.approvedResearchFingerprint
      ? fingerprintMatches(
          currentFingerprint,
          plan.approvedFingerprint,
          plan.approvedResearchFingerprint,
        )
      : fingerprintMatches(currentFingerprint, plan.approvedFingerprint, undefined) ||
        (Boolean(plan.approvedFingerprint) &&
          plan.approvedFingerprint === session.projectFingerprint &&
          session.researchFingerprint === currentFingerprint &&
          matchedPkg.researchFingerprint === currentFingerprint))
  ) {
    return {
      authorized: false,
      stale: true,
      reasonCode: 'fingerprint_mismatch',
      reasonFa: STAGE1_STALE_REASON_FA,
      packageMeta: matchedPkg,
      importRecord: latestImport,
    };
  }

  // If a newer discovery package was exported AFTER the latest valid import (including same-ms / clock-skew),
  // require its response before running again.
  const latestPkg = discoveryPackages[discoveryPackages.length - 1];
  if (latestPkg && latestPkg.requestId !== latestImport.requestId) {
    const matchedPkgIdx = discoveryPackages.findIndex(
      (p) => p.requestId === latestImport.requestId,
    );
    const newerPkgTime = Date.parse(latestPkg.createdAt);
    const importTime = Date.parse(latestImport.importedAt);
    const exportedAfterByOrder = matchedPkgIdx >= 0 && discoveryPackages.length - 1 > matchedPkgIdx;
    const exportedAfterByTime =
      Number.isFinite(newerPkgTime) && Number.isFinite(importTime) && newerPkgTime >= importTime;
    if (exportedAfterByOrder || exportedAfterByTime) {
      return {
        authorized: false,
        stale: true,
        reasonCode: 'request_mismatch',
        reasonFa:
          'بسته مرحله ۱ جدیدتری ساخته شده اما هنوز پاسخ آن Import نشده است؛ ابتدا پاسخ بسته جدید را وارد کنید.',
        packageMeta: latestPkg,
        importRecord: latestImport,
      };
    }
  }

  return {
    authorized: true,
    stale: false,
    reasonCode: 'ok',
    reasonFa: '',
    packageMeta: matchedPkg,
    importRecord: latestImport,
  };
}

export function verifySnapshotLinkage(params: {
  session?: ExternalResearchSession | null;
  snapshot?: FourEngineResearchSnapshot | null;
  currentFingerprint: string;
  stage1Auth?: Stage1AuthorizationResult;
}): SnapshotLinkageResult {
  const { session, snapshot, currentFingerprint } = params;
  if (!session || !snapshot) {
    return {
      linked: false,
      stale: false,
      reasonFa: 'هنوز Snapshot واقعی مرتبط با پلان مرحله ۱ ساخته نشده است.',
    };
  }

  const stage1 = params.stage1Auth ?? verifyStage1Authorization({ session, currentFingerprint });
  if (!stage1.authorized) {
    return {
      linked: false,
      stale: stage1.stale,
      reasonFa: stage1.reasonFa,
    };
  }

  if (
    snapshot.planFingerprint &&
    !fingerprintMatches(currentFingerprint, snapshot.planFingerprint, session.researchFingerprint)
  ) {
    return {
      linked: false,
      stale: true,
      reasonFa: STAGE1_STALE_REASON_FA,
    };
  }

  const approvedStage1Id = session.plan?.approvedRequestId;
  if (!snapshot.planRequestId) {
    return {
      linked: false,
      stale: true,
      reasonFa:
        'این Snapshot فاقد پیوند معتبر به پاسخ مرحله ۱ است (داده قدیمی/تاریخچه)؛ مرحله ۲ را با پلان تأییدشده اجرا کنید.',
    };
  }

  // Linked to the current Stage-1 plan or a validated Follow-up package for the current fingerprint
  if (snapshot.planRequestId === approvedStage1Id) {
    return { linked: true, stale: false, reasonFa: '' };
  }

  const matchingFollowupImport = (session.imports ?? []).find(
    (imp) =>
      imp.stage === 'followup' &&
      imp.valid &&
      imp.requestId === snapshot.planRequestId &&
      fingerprintMatches(currentFingerprint, imp.projectFingerprint, imp.researchFingerprint) &&
      Boolean(findPackageByRequestId(session, 'followup', imp.requestId)),
  );
  if (matchingFollowupImport) {
    return { linked: true, stale: false, reasonFa: '' };
  }

  return {
    linked: false,
    stale: true,
    reasonFa:
      'این Snapshot به پلان فعلی پروژه متصل نیست؛ مرحله ۲ را پس از تأیید مرحله ۱ دوباره اجرا کنید.',
  };
}

export function verifyFollowupRerunAuthorization(params: {
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
}): FollowupRerunAuthorizationResult {
  const { session, currentFingerprint } = params;
  const stage1 = verifyStage1Authorization({ session, currentFingerprint });
  if (!stage1.authorized || !session) {
    return {
      authorized: false,
      updatedEngines: [],
      reasonFa: stage1.reasonFa,
    };
  }
  const latestFup = findLatestValidImport(session, 'followup');
  if (!latestFup) {
    return {
      authorized: false,
      updatedEngines: [],
      reasonFa: 'هیچ پاسخ معتبر پیگیری (Follow-up) برای اجرای هدفمند موتورها Import نشده است.',
    };
  }
  if (
    !fingerprintMatches(
      currentFingerprint,
      latestFup.projectFingerprint,
      latestFup.researchFingerprint,
    )
  ) {
    return {
      authorized: false,
      updatedEngines: [],
      reasonFa: STAGE1_STALE_REASON_FA,
    };
  }
  const updated = session.plan?.followupUpdatedEngines ?? [];
  if (updated.length === 0) {
    return {
      authorized: false,
      updatedEngines: [],
      reasonFa:
        'پاسخ پیگیری فقط منابع وب یا گزارش شکاف داشت و کوئری جدیدی برای اجرای موتور محلی اعلام نکرد.',
      importRecord: latestFup,
    };
  }
  return {
    authorized: true,
    updatedEngines: updated,
    reasonFa: '',
    importRecord: latestFup,
  };
}

export function verifyStage4Authorization(params: {
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
  stage1Auth?: Stage1AuthorizationResult;
  snapshotLink?: SnapshotLinkageResult;
  hasStep3Done?: boolean;
}): Stage4AuthorizationResult {
  const { session, currentFingerprint } = params;
  const stage1 = params.stage1Auth ?? verifyStage1Authorization({ session, currentFingerprint });
  if (!stage1.authorized || !session) {
    return {
      authorized: false,
      stale: stage1.stale,
      blockedByStage: 1,
      reasonFa:
        stage1.reasonFa || 'مرحله ۴ قفل است: ابتدا پاسخ معتبر مرحله ۱ را دریافت و Import کنید.',
    };
  }

  const snapLink =
    params.snapshotLink ??
    verifySnapshotLinkage({
      session,
      snapshot: session.researchSnapshot,
      currentFingerprint,
      stage1Auth: stage1,
    });
  if (!snapLink.linked) {
    return {
      authorized: false,
      stale: snapLink.stale,
      blockedByStage: 2,
      reasonFa:
        snapLink.reasonFa ||
        'مرحله ۴ قفل است: ابتدا مرحله ۲ (اجرای ۴ موتور و ساخت Snapshot واقعی) را کامل کنید.',
    };
  }

  const pendingRecuration = Boolean(session.pendingRecuration);

  const currentSnap = session.researchSnapshot;
  const curationMatchesSnapshot = (rec: ResearchImportRecord): boolean => {
    if (rec.stage !== 'curation' || !rec.valid) return false;
    if (!fingerprintMatches(currentFingerprint, rec.projectFingerprint, rec.researchFingerprint)) {
      return false;
    }
    const pkg = findPackageByRequestId(session, 'curation', rec.requestId);
    if (!pkg) return false;
    const boundSnapPlanId = rec.snapshotPlanRequestId ?? pkg.snapshotPlanRequestId;
    const boundSnapCapturedAt = rec.snapshotCapturedAt ?? pkg.snapshotCapturedAt;
    if (
      boundSnapPlanId &&
      currentSnap?.planRequestId &&
      boundSnapPlanId !== currentSnap.planRequestId
    ) {
      return false;
    }
    if (
      boundSnapCapturedAt &&
      currentSnap?.collectedAt &&
      boundSnapCapturedAt !== currentSnap.collectedAt
    ) {
      return false;
    }
    return true;
  };

  const hasValidCuration =
    params.hasStep3Done ??
    (!pendingRecuration && (session.imports ?? []).some(curationMatchesSnapshot));

  if (pendingRecuration || !hasValidCuration) {
    return {
      authorized: false,
      stale: pendingRecuration,
      blockedByStage: 3,
      reasonFa: pendingRecuration
        ? (session.pendingRecurationReasonFa ??
          'مرحله ۴ قفل است: داده‌های جدید پیگیری وارد Snapshot شده‌اند و باید دوباره در مرحله ۳ (Stage B) ممیزی شوند.')
        : 'مرحله ۴ قفل است: ابتدا در مرحله ۳ بسته ممیزی (Stage B) را دریافت و پاسخ معتبر آن را Import کنید.',
    };
  }

  return {
    authorized: true,
    stale: false,
    blockedByStage: null,
    reasonFa: '',
  };
}

export function derivePipelineStepperState(params: {
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
  gateSufficiencyMet: boolean;
}): DerivedPipelineStepperState {
  const { session, currentFingerprint, gateSufficiencyMet } = params;
  const stage1Auth = verifyStage1Authorization({ session, currentFingerprint });
  const snapshotLink = verifySnapshotLinkage({
    session,
    snapshot: session?.researchSnapshot,
    currentFingerprint,
    stage1Auth,
  });
  const pendingRecuration = Boolean(session?.pendingRecuration);
  const currentSnap = session?.researchSnapshot;
  const hasValidCurationImport = Boolean(
    session &&
    snapshotLink.linked &&
    !pendingRecuration &&
    (session.imports ?? []).some((rec) => {
      if (rec.stage !== 'curation' || !rec.valid) return false;
      if (
        !fingerprintMatches(currentFingerprint, rec.projectFingerprint, rec.researchFingerprint)
      ) {
        return false;
      }
      const pkg = findPackageByRequestId(session, 'curation', rec.requestId);
      if (!pkg) return false;
      const boundSnapPlanId = rec.snapshotPlanRequestId ?? pkg.snapshotPlanRequestId;
      const boundSnapCapturedAt = rec.snapshotCapturedAt ?? pkg.snapshotCapturedAt;
      if (
        boundSnapPlanId &&
        currentSnap?.planRequestId &&
        boundSnapPlanId !== currentSnap.planRequestId
      ) {
        return false;
      }
      if (
        boundSnapCapturedAt &&
        currentSnap?.collectedAt &&
        boundSnapCapturedAt !== currentSnap.collectedAt
      ) {
        return false;
      }
      return true;
    }),
  );
  const stage4Auth = verifyStage4Authorization({
    session,
    currentFingerprint,
    stage1Auth,
    snapshotLink,
    hasStep3Done: hasValidCurationImport,
  });

  return {
    hasStep1Done: stage1Auth.authorized,
    hasStep2Done: snapshotLink.linked,
    hasStep3Done: hasValidCurationImport,
    hasStep4Done:
      stage1Auth.authorized &&
      snapshotLink.linked &&
      hasValidCurationImport &&
      gateSufficiencyMet &&
      !pendingRecuration,
    stage1Stale: stage1Auth.stale,
    stage1Auth,
    snapshotLink,
    stage4Auth,
  };
}

export function verifyPromptGenerationAuthorization(params: {
  promptSourceMode: 'research' | 'manual';
  session?: ExternalResearchSession | null;
  currentFingerprint: string;
  gateSufficiencyMet: boolean;
  stage1SettingsUnlocked?: boolean;
  topic?: string;
  prefs?: ProjectStudioPrefs | null;
  settingsReasonFa?: string;
}): PromptGenerationAuthorizationResult {
  const settingsGate =
    params.topic !== undefined || params.prefs !== undefined
      ? verifyStage1SettingsGate({ topic: params.topic, prefs: params.prefs })
      : null;

  if (params.promptSourceMode === 'manual') {
    const manualUnlocked = settingsGate
      ? settingsGate.unlocked
      : params.stage1SettingsUnlocked === true;
    if (!manualUnlocked) {
      return {
        authorized: false,
        mode: 'manual',
        missingStage: 1,
        stale: false,
        reasonFa:
          settingsGate?.reasonFa ||
          params.settingsReasonFa ||
          'پرامپت خروجی در حالت «موضوع دستی» قفل است — ابتدا موضوع و تمام تنظیمات ضروری را در تب «۲. تنظیمات» انتخاب و ثبت کنید.',
      };
    }
    return {
      authorized: true,
      mode: 'manual',
      missingStage: null,
      stale: false,
      reasonFa: '',
    };
  }

  if (
    (settingsGate && !settingsGate.unlocked) ||
    (settingsGate === null && params.stage1SettingsUnlocked === false)
  ) {
    return {
      authorized: false,
      mode: 'research',
      missingStage: 1,
      stale: false,
      reasonFa:
        settingsGate?.reasonFa ||
        params.settingsReasonFa ||
        'در حالت «تحقیق کامل برنامه»، ابتدا تنظیمات دستی ضروری را در تب «۲. تنظیمات» تکمیل و ثبت کنید.',
    };
  }

  const stepper = derivePipelineStepperState({
    session: params.session,
    currentFingerprint: params.currentFingerprint,
    gateSufficiencyMet: params.gateSufficiencyMet,
  });

  if (!stepper.hasStep1Done) {
    return {
      authorized: false,
      mode: 'research',
      missingStage: 1,
      stale: stepper.stage1Stale,
      reasonFa:
        stepper.stage1Auth.reasonFa ||
        'در حالت «تحقیق کامل برنامه»، ابتدا باید مرحله ۱ (پلان معتبر هوش مصنوعی) را انجام دهید.',
    };
  }
  if (!stepper.hasStep2Done) {
    return {
      authorized: false,
      mode: 'research',
      missingStage: 2,
      stale: stepper.snapshotLink.stale,
      reasonFa:
        stepper.snapshotLink.reasonFa ||
        'ابتدا مرحله ۲ (اجرای ۴ موتور داخلی و ثبت Snapshot واقعی) را کامل کنید.',
    };
  }
  if (!stepper.hasStep3Done) {
    return {
      authorized: false,
      mode: 'research',
      missingStage: 3,
      stale: false,
      reasonFa: 'ابتدا مرحله ۳ (دریافت بسته ممیزی Stage B و Import پاسخ معتبر) را کامل کنید.',
    };
  }
  if (!stepper.hasStep4Done) {
    return {
      authorized: false,
      mode: 'research',
      missingStage: 4,
      stale: false,
      reasonFa:
        'دروازه تکمیل مرحله ۴ هنوز تایید نشده است؛ بسته پیگیری (Follow-up) را کامل کنید یا در مرحله ۴ تایید دستی (Override) ثبت کنید.',
    };
  }

  return {
    authorized: true,
    mode: 'research',
    missingStage: null,
    stale: false,
    reasonFa: '',
  };
}

/**
 * Builds an isolated `ExternalResearchSession` for a background/target project without
 * ever reading or inheriting foreground component `topic`, `plan`, or studio identity.
 */
export function buildIsolatedTargetBaseSession(params: {
  existingSession?: ExternalResearchSession | null;
  targetTopic: string;
  targetFingerprint: string;
  resolvedPillar: ResolvedChannelPillarId;
  resolvedNarrativeMode: ResolvedNarrativeModeId;
  selectedCosyCodes: CosyVoiceInstructionCode[];
  defaultPlan: EngineExecutionPlan;
  patch?: Partial<ExternalResearchSession>;
  resetOnFingerprintChange?: boolean;
}): ExternalResearchSession {
  const resetOnChange = params.resetOnFingerprintChange ?? true;
  const existing = params.existingSession;
  const isFingerprintStale = Boolean(
    existing &&
    resetOnChange &&
    !fingerprintMatches(
      params.targetFingerprint,
      existing.projectFingerprint,
      existing.researchFingerprint,
    ),
  );
  const activeSession = isFingerprintStale ? null : existing;
  const basePlan = activeSession?.plan ?? params.defaultPlan;
  const base: ExternalResearchSession = activeSession ?? {
    topic: params.targetTopic,
    workflowState: 'idle',
    resolvedPillar: params.resolvedPillar,
    resolvedNarrativeMode: params.resolvedNarrativeMode,
    selectedCosyCodes: params.selectedCosyCodes,
    roundsCompleted: 0,
    sufficiencyMet: false,
    sufficiencyStatus: 'incomplete',
    sufficiencyReason: 'هنوز داده‌ای گردآوری نشده است.',
    projectFingerprint: params.targetFingerprint,
    researchFingerprint: params.targetFingerprint,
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
    ...params.patch,
    topic: params.targetTopic,
    projectFingerprint: params.targetFingerprint,
    researchFingerprint: params.targetFingerprint,
    resolvedPillar: params.resolvedPillar,
    resolvedNarrativeMode: params.resolvedNarrativeMode,
    selectedCosyCodes: params.selectedCosyCodes,
    completedAt: new Date().toISOString(),
  };
}
