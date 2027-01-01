import type {
  ApplicantType,
  EssayChoice,
  PreviousAnswer,
  SessionKind,
  StudentMarketingState,
  TermKey,
} from '@rp2/shared';

export class ApiError extends Error {
  status: number;
  body: unknown;
  constructor(status: number, body: unknown, message?: string) {
    super(message ?? `HTTP ${status}`);
    this.status = status;
    this.body = body;
  }
}

async function request<T>(
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
): Promise<T> {
  const init: RequestInit = { method, credentials: 'include' };
  if (body !== undefined) {
    init.headers = { 'Content-Type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const res = await fetch(path, init);
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = res.status === 204 ? null : isJson ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

export const api = {
  get: <T>(path: string) => request<T>('GET', path),
  post: <T>(path: string, body?: unknown) => request<T>('POST', path, body),
  patch: <T>(path: string, body?: unknown) => request<T>('PATCH', path, body),
  delete: <T>(path: string) => request<T>('DELETE', path),
};

export type Me = {
  id: string;
  email: string;
  roles: string[];
};

export async function fetchMe(): Promise<Me | null> {
  try {
    return await api.get<Me>('/api/auth/me');
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}

export type ApplicationStatus =
  | 'draft'
  | 'awaiting_guardian'
  | 'submitted'
  | 'under_review'
  | 'accepted'
  | 'awaiting_payment'
  | 'enrolled'
  | 'declined'
  | 'waitlisted'
  | 'rejected'
  | 'withdrawn';

export type GuardianStatus = {
  hasLink: boolean;
  guardianEmail: string | null;
  invitedAt: number | null;
  acceptedAt: number | null;
  taskComplete: boolean;
  /** The guardian has started on this application; the email can't change. */
  emailLocked: boolean;
};

export type ApplicationView = {
  id: string;
  status: ApplicationStatus;
  /** A TermKey; see shared/terms.ts. */
  term: string;
  /** Null for Fall 2026 rows, which predate classification. */
  applicantType: ApplicantType | null;
  previousCoursesCompleted: { courseKey: string; term: string }[];
  /** True when this is an earlier term's application and the round is open. */
  canStartApplication: boolean;
  applicationTerm: TermKey;
  /** Earlier essays this applicant may keep, by question key. */
  previousAnswers: Record<string, PreviousAnswer>;
  /** 'YYYY-MM-DD' from first sign-in; not editable on the form. */
  dob: string | null;
  /** The student's marketing-email state. */
  marketing: StudentMarketingState;
  submittedAt: number | null;
  updatedAt: number;
  responses: Record<string, unknown>;
  guardian: GuardianStatus;
};

export function fetchApplication(): Promise<ApplicationView> {
  return api.get<ApplicationView>('/api/application/me');
}

/** Keep the earlier answer to a reusable essay; the server copies it. */
export function keepEssay(key: string): Promise<{ choice: EssayChoice }> {
  return api.post(`/api/application/me/essays/${encodeURIComponent(key)}/keep`);
}

/** Begin (or reopen) the application for the open term. */
export function startApplication(): Promise<ApplicationView> {
  return api.post<ApplicationView>('/api/application/me/start');
}

export function patchResponses(
  responses: Record<string, unknown>,
): Promise<{ updatedAt: number }> {
  return api.patch('/api/application/me/responses', { responses });
}

export function submitApplication(): Promise<{
  id: string;
  status: 'submitted' | 'awaiting_guardian';
  submittedAt: number;
}> {
  return api.post('/api/application/me/submit');
}

export function resendGuardianInvite(): Promise<{ ok: true }> {
  return api.post('/api/application/me/resend-guardian-invite');
}

/* -------- guardian portal -------- */

export type GuardianApplicantSummary = {
  applicationId: string;
  term: string;
  applicantName: string;
  applicantEmail: string;
  status: ApplicationStatus;
  aidLevel: string | null;
  guardianSignature: string | null;
  aidDocCount: number;
  taskComplete: boolean;
  guardianSubmittedAt: number | null;
};

export function fetchMyLinkedApplicants(): Promise<{
  applicants: GuardianApplicantSummary[];
}> {
  return api.get('/api/parent/me');
}

/** Aid documents this guardian uploaded to another application, by source. */
export type ReusableAidDocs = {
  sourceApplicationId: string;
  term: string;
  files: { id: string; filename: string }[];
}[];

export type GuardianMarketingView = {
  guardianSubscribed: boolean;
  student: StudentMarketingState;
};

export function fetchGuardianApplicantView(appId: string): Promise<{
  applicant: GuardianApplicantSummary;
  files: ApplicationFile[];
  reusableAidDocs: ReusableAidDocs;
  marketing: GuardianMarketingView;
}> {
  return api.get(`/api/parent/applicant/${encodeURIComponent(appId)}`);
}

/** Attach earlier aid documents to this application instead of re-uploading. */
export function reuseAidDocs(
  appId: string,
  sourceApplicationId: string,
): Promise<{ attached: number }> {
  return api.post(`/api/parent/applicant/${encodeURIComponent(appId)}/aid-docs/reuse`, {
    sourceApplicationId,
  });
}

export function patchGuardianTasks(
  appId: string,
  input: { guardianSignature?: string; aidLevel?: 'none' | 'partial' | 'full' },
): Promise<{ ok: true }> {
  return api.patch(`/api/parent/applicant/${encodeURIComponent(appId)}`, input);
}

export function completeGuardianPart(
  appId: string,
): Promise<{ ok: true; status: ApplicationStatus }> {
  return api.post(`/api/parent/applicant/${encodeURIComponent(appId)}/complete`);
}

export function guardianSignUpload(
  appId: string,
  input: { filename: string; contentType: string; size: number },
): Promise<{
  ticket: { uploadUrl: string; storageKey: string; expiresAt: number };
}> {
  return api.post(
    `/api/parent/applicant/${encodeURIComponent(appId)}/uploads/sign`,
    input,
  );
}

export function guardianRegisterFile(
  appId: string,
  input: {
    storageKey: string;
    filename: string;
    contentType: string;
    size: number;
  },
): Promise<{ file: ApplicationFile }> {
  return api.post(
    `/api/parent/applicant/${encodeURIComponent(appId)}/files`,
    input,
  );
}

export function guardianDeleteFile(appId: string, fileId: string): Promise<void> {
  return api.delete(
    `/api/parent/applicant/${encodeURIComponent(appId)}/files/${encodeURIComponent(fileId)}`,
  );
}

export type SignInRole = 'applicant' | 'guardian';

export function requestSignInLink(input: {
  email: string;
  role: SignInRole;
}): Promise<void> {
  return api.post('/api/auth/request-link', input);
}

export function inviteApplicantFromParent(input: {
  applicantEmail: string;
  relationship: 'parent' | 'guardian' | 'other';
}): Promise<{ ok: true; alreadyLinked: boolean }> {
  return api.post('/api/parent/invite-applicant', input);
}

export type ApplicationFile = {
  id: string;
  kind: 'transcript' | 'aid_doc';
  filename: string;
  contentType: string;
  size: number;
  uploadedAt: number;
};

export function listFiles(): Promise<{ files: ApplicationFile[] }> {
  return api.get('/api/application/me/files');
}

export function signUpload(input: {
  kind: 'transcript' | 'aid_doc';
  filename: string;
  contentType: string;
  size: number;
}): Promise<{ uploadUrl: string; storageKey: string; expiresAt: number }> {
  return api.post('/api/uploads/sign', input);
}

export function registerFile(input: {
  kind: 'transcript' | 'aid_doc';
  storageKey: string;
  filename: string;
  contentType: string;
  size: number;
}): Promise<{ file: ApplicationFile }> {
  return api.post('/api/application/me/files', input);
}

export function deleteFile(id: string): Promise<void> {
  return api.delete(`/api/application/me/files/${encodeURIComponent(id)}`);
}

export function fileDownloadUrl(id: string): string {
  return `/api/application/me/files/${encodeURIComponent(id)}/download`;
}

/* -------- admin -------- */

export type AdminListRow = {
  id: string;
  term: string;
  applicantType: ApplicantType | null;
  applicantUserId: string;
  applicantEmail: string;
  legalName: string | null;
  preferredName: string | null;
  location: string | null;
  gradeLevel: string | null;
  status: ApplicationStatus;
  submittedAt: number | null;
  updatedAt: number;
  guardianEmail: string | null;
  guardianAccepted: boolean;
  coursePreferences: string[];
  fileCount: number;
};

export function fetchAdminApplications(
  includeDrafts = false,
  term: TermKey | 'all' = 'all',
): Promise<{ applications: AdminListRow[] }> {
  const params = new URLSearchParams();
  if (includeDrafts) params.set('includeDrafts', 'true');
  if (term !== 'all') params.set('term', term);
  const q = params.toString();
  return api.get(`/api/admin/applications${q ? `?${q}` : ''}`);
}

/** Every application, every status; columns in the frozen Fall 2026 order, new ones appended. */
export function applicationExportUrl(format: 'csv' | 'xlsx', term: TermKey | 'all'): string {
  return `/api/admin/export/applications?format=${format}${term === 'all' ? '' : `&term=${term}`}`;
}

/** Only people with active marketing consent. */
export function marketingExportUrl(format: 'csv' | 'xlsx'): string {
  return `/api/admin/export/marketing?format=${format}`;
}

export type AdminApplicationDetail = {
  id: string;
  term: string;
  /** Null for Fall 2026 rows, which predate classification. */
  applicantType: ApplicantType | null;
  applicantUserId: string;
  applicantEmail: string;
  status: ApplicationStatus;
  submittedAt: number | null;
  guardianSubmittedAt: number | null;
  updatedAt: number;
  createdAt: number;
  responses: Record<string, unknown>;
  availability: { weekday: number; startMin: number; endMin: number }[];
  coursePreferences: { courseKey: string; rank: number }[];
  files: ApplicationFile[];
  guardian: {
    email: string;
    acceptedAt: number | null;
    invitedAt: number | null;
    relationship: 'parent' | 'guardian' | 'other';
  } | null;
};

export function fetchAdminApplication(
  id: string,
): Promise<{ application: AdminApplicationDetail }> {
  return api.get(`/api/admin/applications/${encodeURIComponent(id)}`);
}

export function adminFileDownloadUrl(appId: string, fileId: string): string {
  return `/api/admin/applications/${encodeURIComponent(appId)}/files/${encodeURIComponent(fileId)}/download`;
}

export function uploadFileWithProgress(
  uploadUrl: string,
  file: File,
  onProgress: (fraction: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl);
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded / e.total);
    };
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`upload failed: ${xhr.status}`));
    };
    xhr.onerror = () => reject(new Error('upload failed'));
    xhr.send(file);
  });
}

/* -------- offers -------- */

export type OfferView = {
  courseKey: string | null;
  courseLabel: string | null;
  section: string | null;
  cohort: string | null;
  problemSession: string | null;
  officeHours: string | null;
  /** The application's term (a TermKey). */
  term: string;
  tuitionCents: number;
  aidAmountCents: number;
  amountDueCents: number;
  enrollmentDeadline: string | null;
  notes: string | null;
  response: 'accepted' | 'declined' | null;
  respondedAt: number | null;
  respondedByKind: 'student' | 'guardian' | null;
  paidCents: number;
  pastDeadline: boolean;
  paymentsEnabled: boolean;
};

export type OfferEnvelope = {
  applicationId: string;
  status: ApplicationStatus;
  actorKind: 'student' | 'guardian';
  studentName: string | null;
  offer: OfferView | null;
};

export type OfferResponseResult = {
  status: ApplicationStatus;
  idempotent: boolean;
};

export function fetchOffer(appId: string): Promise<OfferEnvelope> {
  return api.get<OfferEnvelope>(`/api/offer/${encodeURIComponent(appId)}`);
}

export function respondToOffer(
  appId: string,
  response: 'accept' | 'decline',
): Promise<OfferResponseResult> {
  return api.post<OfferResponseResult>(
    `/api/offer/${encodeURIComponent(appId)}/${response}`,
  );
}

export function createCheckoutSession(appId: string): Promise<{ url: string }> {
  return api.post<{ url: string }>(
    `/api/offer/${encodeURIComponent(appId)}/checkout-session`,
  );
}

/* -------- admin: offer import -------- */

export type ImportIssue = {
  row: number;
  column: string | null;
  code: string;
  message: string;
};

export type ImportChange = {
  field: string;
  column: string;
  before: unknown;
  after: unknown;
};

export type ImportRow = {
  row: number;
  appId: string;
  studentName: string | null;
  studentEmail: string | null;
  currentStatus: ApplicationStatus | null;
  changes: ImportChange[];
  errors: ImportIssue[];
  warnings: ImportIssue[];
};

export type ImportPreview = {
  fileHash: string;
  filename: string;
  rowCount: number;
  appliedColumns: string[];
  absentColumns: string[];
  unknownColumns: string[];
  changedRows: ImportRow[];
  errorRows: ImportRow[];
  warningRows: ImportRow[];
  unchangedCount: number;
  errorCount: number;
  fatal: ImportIssue[];
};

export type PublishResult = {
  importId: string;
  applied: number;
  changedAppIds: string[];
  alreadyPublished: boolean;
};

export type NotifyResult = {
  sent: number;
  skipped: number;
  recipients: string[];
};

export type ImportRecord = {
  id: string;
  filename: string;
  rowCount: number;
  changedCount: number;
  createdAt: number;
  notifiedAt: number | null;
  notifiedCount: number | null;
};

/**
 * POST a file as raw bytes. The backend already parses octet-stream into a
 * Buffer for the presigned-PUT flow, so this needs no multipart handling.
 */
async function postBinary<T>(
  path: string,
  file: File,
  headers: Record<string, string> = {},
): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/octet-stream', ...headers },
    body: file,
  });
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const data = isJson ? await res.json() : await res.text();
  if (!res.ok) throw new ApiError(res.status, data);
  return data as T;
}

export function offerTemplateUrl(format: 'csv' | 'xlsx', term: TermKey): string {
  return `/api/admin/offers/template?format=${format}&term=${term}`;
}

export async function previewOfferImport(file: File, term: TermKey): Promise<ImportPreview> {
  const res = await postBinary<{ preview: ImportPreview }>(
    `/api/admin/offers/preview?filename=${encodeURIComponent(file.name)}&term=${term}`,
    file,
  );
  return res.preview;
}

export function publishOfferImport(
  file: File,
  importId: string,
  fileHash: string,
  term: TermKey,
): Promise<PublishResult> {
  return postBinary<PublishResult>(
    `/api/admin/offers/publish?filename=${encodeURIComponent(file.name)}&term=${term}`,
    file,
    { 'x-import-id': importId, 'x-file-hash': fileHash },
  );
}

export function notifyImport(importId: string): Promise<NotifyResult> {
  return api.post<NotifyResult>(
    `/api/admin/offers/imports/${encodeURIComponent(importId)}/notify`,
  );
}

export async function fetchImports(): Promise<ImportRecord[]> {
  const res = await api.get<{ imports: ImportRecord[] }>('/api/admin/offers/imports');
  return res.imports;
}

/* ==================== agreements ==================== */

export type AgreementBlock =
  | { kind: 'p'; text: string }
  | { kind: 'list'; items: string[] };

export type AgreementDoc = {
  key: string;
  version: string;
  title: string;
  signers: ('student' | 'guardian')[];
  signatureLabel: Record<'student' | 'guardian', string>;
  collectsGuardianContact: boolean;
  sections: { heading: string | null; blocks: AgreementBlock[] }[];
};

export type SignatureRecord = {
  document: string;
  signerKind: 'student' | 'guardian';
  typedName: string;
  signedAt: number;
  documentVersion: string;
  stale: boolean;
};

export type Outstanding = { document: string; signerKind: 'student' | 'guardian' };

export type AgreementEnvelope = {
  /** The application's term (a TermKey); its documents are that term's. */
  term: string;
  applicationId: string;
  documents: AgreementDoc[];
  signatures: SignatureRecord[];
  outstanding: Outstanding[];
  fullySigned: boolean;
  guardianContact: { email: string; phone: string; altPhone: string | null } | null;
  enrolled: boolean;
  studentName: string | null;
  studentLegalName: string | null;
  /** The parent or guardian named on the application. */
  guardianName: string | null;
  viewer: 'student' | 'guardian';
  /** What the viewer still owes. */
  mine: Outstanding[];
  /** What the other party still owes — drives the nudge. */
  theirs: Outstanding[];
  discord?: {
    enabled: boolean;
    /** 'YYYY-MM-DD' while this term's Discord has not opened yet. */
    opensOn?: string | null;
    linked: boolean;
    username: string | null;
    joined: boolean;
  };
};

export type SignPayload = {
  typedName: string;
  contact?: { email: string; phone: string; altPhone: string | null };
};

export type ClassSession = {
  id: string;
  kind: 'problem_session' | 'office_hours';
  date: string;
  startsAt: number;
  durationMinutes: number;
  status: 'scheduled' | 'cancelled';
  joinable: boolean;
  hasZoom: boolean;
};

export type ClassesView = {
  term: string;
  section: string | null;
  courseLabel: string | null;
  cleared: boolean;
  sessions: ClassSession[];
};

/** Null when the signed-in student is not enrolled this term. */
export async function fetchClasses(): Promise<ClassesView | null> {
  try {
    return await api.get<ClassesView>('/api/classes');
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    throw err;
  }
}

export function fetchAgreements() {
  return api.get<AgreementEnvelope>('/api/agreements');
}

export function signAgreement(document: string, payload: SignPayload) {
  return api.post<AgreementEnvelope & { created: boolean }>(
    `/api/agreements/${document}/sign`,
    payload,
  );
}

export function fetchGuardianAgreements(appId: string) {
  return api.get<AgreementEnvelope>(`/api/parent/applicant/${appId}/agreements`);
}

export function signGuardianAgreement(appId: string, document: string, payload: SignPayload) {
  return api.post<AgreementEnvelope & { created: boolean }>(
    `/api/parent/applicant/${appId}/agreements/${document}/sign`,
    payload,
  );
}

/* ==================== admin: onboarding ==================== */

export type OnboardingFamily = {
  applicationId: string;
  studentName: string | null;
  studentEmail: string;
  guardianEmail: string | null;
  guardianAccepted: boolean;
  outstanding: Outstanding[];
};

/** A signature that looks like the wrong party typed it. */
export type SuspectSignature = {
  applicationId: string;
  studentName: string | null;
  studentEmail: string;
  guardianName: string | null;
  document: string;
  signerKind: 'student' | 'guardian';
  typedName: string;
  signedAt: number;
  signedFromEmail: string | null;
  /** Why it is on the list — the two rules catch different families. */
  reason: 'other_partys_name' | 'duplicate_of_other_slot';
};

export type VoidRecord = {
  applicationId: string;
  studentName: string | null;
  document: string;
  signerKind: 'student' | 'guardian';
  typedName: string;
  signedAt: number;
  voidedAt: number;
  voidedByEmail: string | null;
  reason: string;
};

export type OnboardingList = {
  documents: { key: string; title: string; version: string }[];
  outstandingCount: number;
  /** Families whose guardian has never accepted their portal invite. */
  neverLoggedIn: number;
  families: OnboardingFamily[];
  suspect: SuspectSignature[];
  voids: VoidRecord[];
};

export type RemindPlanned = {
  to: string;
  kind: 'student' | 'guardian' | 'guardian_invite';
};

export type RemindResult =
  | { dryRun: true; families: number; planned: RemindPlanned[] }
  | {
      dryRun: false;
      families: number;
      sent: number;
      skipped: number;
      recipients: string[];
    };

export type ReconcileResult = {
  dryRun: boolean;
  cleared: number;
  linked: number;
  rolesCreated: string[];
  rolesAdopted: string[];
  rolesMissing: string[];
  results: { applicationId: string; outcome: Record<string, unknown> }[];
  alumni?: {
    role: string;
    alumni: number;
    returning: number;
    results: { userId: string; outcome: { status: string } & Record<string, unknown> }[];
  };
};

export function fetchOnboarding() {
  return api.get<OnboardingList>('/api/admin/agreements');
}

export function sendReminders(body: { applicationIds?: string[]; dryRun: boolean }) {
  return api.post<RemindResult>('/api/admin/agreements/remind', body);
}

export function voidSignature(
  applicationId: string,
  body: { document: string; signerKind: 'student' | 'guardian'; reason: string },
) {
  return api.post<{ voided: true; outstanding: Outstanding[]; fullySigned: boolean }>(
    `/api/admin/agreements/${applicationId}/void`,
    body,
  );
}

export function reconcileDiscord(body: { dryRun: boolean; allowCreate?: boolean }) {
  return api.post<ReconcileResult>('/api/admin/discord/reconcile', body);
}

/* ==================== mentor portal ==================== */

export type MentorStudent = {
  applicationId: string;
  preferredName: string | null;
  legalName: string | null;
  email: string;
  guardianEmail: string | null;
  cohort: string | null;
  timezone: string | null;
  fullySigned: boolean;
  outstandingSignatures: number;
  discord: 'joined' | 'linked' | 'none';
};

export type MentorSection = {
  id: string;
  label: string;
  courseKey: string;
  courseLabel: string | null;
  myRole: 'mentor' | 'assistant' | 'admin';
  schedule: { kind: string; when: string | null }[];
  nextSession: { kind: string; date: string; startsAt: number } | null;
  zoom?: { kind: string; joinUrl: string; hostEmail: string }[];
  students: MentorStudent[];
};

export type MentorView = {
  viewingAs: 'admin' | 'mentor' | 'assistant';
  sections: MentorSection[];
};

export function fetchMentorView() {
  return api.get<MentorView>('/api/mentor/me');
}

/* ==================== term surveys ==================== */

export type SurveyEnvelope = {
  applicationId: string;
  survey: import('@rp2/shared').SurveyDefinition;
  enrolled: boolean;
  studentName: string | null;
  /** The section on the student's offer — prefills the student survey. */
  section: string | null;
  round: string;
  respondent: 'student' | 'guardian';
  answers: import('@rp2/shared').SurveyAnswers | null;
  submittedAt: number | null;
  updatedAt: number | null;
};

export function fetchSurvey() {
  return api.get<SurveyEnvelope>('/api/survey');
}

export function submitSurvey(answers: Record<string, unknown>) {
  return api.post<SurveyEnvelope>('/api/survey', { answers });
}

export function fetchGuardianSurvey(appId: string) {
  return api.get<SurveyEnvelope>(`/api/parent/applicant/${encodeURIComponent(appId)}/survey`);
}

export function submitGuardianSurvey(appId: string, answers: Record<string, unknown>) {
  return api.post<SurveyEnvelope>(
    `/api/parent/applicant/${encodeURIComponent(appId)}/survey`,
    { answers },
  );
}

/* -------- admin -------- */

export type SurveyFamily = {
  applicationId: string;
  studentName: string | null;
  studentEmail: string;
  section: string | null;
  guardianEmail: string | null;
  guardianAccepted: boolean;
  studentRespondedAt: number | null;
  guardianRespondedAt: number | null;
};

export type AdminSurveyList = {
  families: SurveyFamily[];
  enrolledCount: number;
  studentResponses: number;
  guardianResponses: number;
};

export type SurveyRequestResult =
  | {
      dryRun: true;
      planned: { to: string; kind: 'student' | 'guardian'; students: string[] }[];
    }
  | { dryRun: false; sent: number; skipped: number };

export function fetchAdminSurveys() {
  return api.get<AdminSurveyList>('/api/admin/surveys');
}

export function surveyExportUrl(format: 'csv' | 'xlsx', respondent: 'student' | 'guardian') {
  return `/api/admin/surveys/export?format=${format}&respondent=${respondent}`;
}

export function requestSurveys(body: { dryRun: boolean; includeResponded: boolean }) {
  return api.post<SurveyRequestResult>('/api/admin/surveys/request', body);
}

/* -------- marketing consent -------- */

export function studentMarketingOptIn(wordingVersion: string): Promise<{ state: StudentMarketingState }> {
  return api.post('/api/marketing/me/opt-in', { wordingVersion });
}

export function studentMarketingWithdraw(): Promise<{ state: StudentMarketingState }> {
  return api.post('/api/marketing/me/withdraw');
}

type GuardianMarketingAct = 'opt-in' | 'withdraw' | 'authorize-student';

export function guardianMarketing(
  appId: string,
  act: GuardianMarketingAct,
  wordingVersion?: string,
): Promise<GuardianMarketingView> {
  return api.post(
    `/api/parent/applicant/${encodeURIComponent(appId)}/marketing/${act}`,
    wordingVersion === undefined ? undefined : { wordingVersion },
  );
}

/* ==================== admin: attendance ==================== */

export type AttendanceCell = { minutes: number; clicked: boolean };

export type AttendanceSession = {
  id: string;
  kind: SessionKind;
  date: string;
  startsAt: number;
  durationMinutes: number;
  state: 'pending' | 'not_held' | 'held';
  others: { name: string; minutes: number }[];
};

export type AttendanceStudent = {
  applicationId: string;
  name: string;
  email: string;
  cleared: boolean;
  cells: Record<string, AttendanceCell>;
  present: Record<SessionKind, { present: number; held: number }>;
};

export type AttendanceSection = {
  id: string;
  label: string;
  courseLabel: string | null;
  hasZoom: boolean;
  sessions: AttendanceSession[];
  students: AttendanceStudent[];
};

export type AttendanceView = {
  term: string;
  presentFraction: number;
  lastPulledAt: number | null;
  zoomEnabled: boolean;
  sections: AttendanceSection[];
};

export type AttendancePullReport = { pulled: number; notHeld: number; problems: string[] };

export function fetchAttendance() {
  return api.get<AttendanceView>('/api/admin/attendance');
}

export function pullAttendanceNow() {
  return api.post<AttendancePullReport>('/api/admin/attendance/pull', {});
}
