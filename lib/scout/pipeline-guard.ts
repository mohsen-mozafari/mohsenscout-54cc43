import type {
  EngineId,
  ExternalResearchSession,
  FourEngineResearchSnapshot,
  ResearchImportRecord,
  ResearchPackageMetadata,
} from './research-types';

/**
 * Pure, centralized authorization & provenance guards for MOHSEN SCOUT's
 * Manual External-AI Research Pipeline.
 *
 * Fail-closed guarantees:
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

export interface DerivedPipelineStepperState {
  hasStep1Done: boolean;
  hasStep2Done: boolean;
  hasStep3Done: boolean;
  hasStep4Done: boolean;
  stage1Stale: boolean;
  stage1Auth: Stage1AuthorizationResult;
  snapshotLink: SnapshotLinkageResult;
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

function fingerprintMatches(
  currentFingerprint: string,
  storedProjectFp?: string,
  storedResearchFp?: string,
): boolean {
  if (!storedProjectFp && !storedResearchFp) return true;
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
  if (plan.source !== 'external_ai_validated') {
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
    (latestImport.projectFingerprint &&
      !fingerprintMatches(
        currentFingerprint,
        latestImport.projectFingerprint,
        latestImport.researchFingerprint,
      )) ||
    (plan.approvedFingerprint &&
      !fingerprintMatches(
        currentFingerprint,
        plan.approvedFingerprint,
        session.researchFingerprint,
      ))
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

  // If a newer discovery package was exported AFTER the latest valid import, require its response before running again
  const latestPkg = discoveryPackages[discoveryPackages.length - 1];
  if (latestPkg && latestPkg.requestId !== latestImport.requestId) {
    const newerPkgTime = Date.parse(latestPkg.createdAt);
    const importTime = Date.parse(latestImport.importedAt);
    if (Number.isFinite(newerPkgTime) && Number.isFinite(importTime) && newerPkgTime > importTime) {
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

  const approvedStage1Id = session.plan.approvedRequestId;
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

  const matchedFollowupImport = (session.imports ?? []).find(
    (rec) =>
      rec.stage === 'followup' &&
      rec.valid &&
      rec.requestId === snapshot.planRequestId &&
      fingerprintMatches(currentFingerprint, rec.projectFingerprint, rec.researchFingerprint),
  );
  if (matchedFollowupImport) {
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
  const updated = session.plan.followupUpdatedEngines ?? [];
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
  const hasValidCurationImport = Boolean(
    session &&
    snapshotLink.linked &&
    (session.imports ?? []).some((rec) => {
      if (rec.stage !== 'curation' || !rec.valid) return false;
      if (
        !fingerprintMatches(currentFingerprint, rec.projectFingerprint, rec.researchFingerprint)
      ) {
        return false;
      }
      return Boolean(findPackageByRequestId(session, 'curation', rec.requestId));
    }),
  );

  return {
    hasStep1Done: stage1Auth.authorized,
    hasStep2Done: snapshotLink.linked,
    hasStep3Done: hasValidCurationImport,
    hasStep4Done:
      stage1Auth.authorized && snapshotLink.linked && hasValidCurationImport && gateSufficiencyMet,
    stage1Stale: stage1Auth.stale,
    stage1Auth,
    snapshotLink,
  };
}
