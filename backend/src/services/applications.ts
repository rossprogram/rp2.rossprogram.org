import { nanoid } from 'nanoid';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  application,
  applicantProfile,
  applicationResponse,
  applicationAvailability,
  applicationCoursePreference,
  applicationFile,
  agreementSignature,
  guardianLink,
  user,
  userRole,
} from '../db/schema.js';
import { guardianForApplication } from '../db/queries/guardians.js';
import {
  APPLICATION_TERM_KEY,
  applicationsOpen,
  normalizeTimeZone,
  ESSAY_CHOICES_KEY,
  missingRequired,
  type ApplicantType,
  type ApplicationStatus,
  type FormContext,
  type PreviousAnswer,
  type StudentMarketingState,
  type TermKey,
} from '@rp2/shared';
import {
  applicationForTerm,
  latestApplication,
  type ApplicationRow,
} from '../db/queries/applications.js';
import { requestGuardianInvite } from '../auth/magic-link.js';
import { applicantHistory, type CompletedCourse } from './applicant-type.js';
import { keepableAnswers, recordWrittenEssays } from './essays.js';
import { studentState } from './marketing.js';

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/*
 * A subset of applicant_profile columns is denormalized out of
 * application_response for admin filtering. `syncKeys` maps question_key ->
 * profile column so we keep the two in sync on every upsert.
 */
const PROFILE_KEYS = {
  student_legal_name: 'legalName',
  student_preferred_name: 'preferredName',
  student_grade_level: 'gradeLevel',
  student_school: 'school',
  student_location: 'location',
  student_timezone: 'timezone',
} as const satisfies Record<string, keyof typeof applicantProfile.$inferInsert>;

type ProfileUpdate = Partial<Record<(typeof PROFILE_KEYS)[keyof typeof PROFILE_KEYS], string>>;

/**
 * Tidy an answer on the way in, where tidying it is unambiguous.
 *
 * Only the timezone question needs this today. It is a free-text box with a
 * datalist of suggestions, and twelve of 705 stored answers were not real
 * zones: 'America/Los Angeles', 'Shanghai', 'America/Vancouver ', and an
 * 'Asia/SingaporeSingapore' that is what a datalist does when it appends to
 * what was already typed. Two of those belonged to enrolled students, where
 * an unusable zone means we cannot say what time their class is for them.
 *
 * Deliberately NOT a rejection. The field tells applicants "we'll follow up
 * if we can't find a match", and a fifteen-year-old should not be blocked
 * from their application by a text box they cannot satisfy. So an answer we
 * can repair is repaired and echoed back to them in canonical form; an answer
 * we cannot is stored as typed, flagged in the UI, and left for a person.
 */
function coerceAnswer(key: string, value: unknown): unknown {
  if (key !== 'student_timezone' || typeof value !== 'string') return value;
  return normalizeTimeZone(value) ?? value.trim();
}

export type ApplicantApplication = {
  id: string;
  status: ApplicationStatus;
  term: string;
  /** Null on rows predating classification (all of Fall 2026). */
  applicantType: ApplicantType | null;
  /** Courses from earlier terms, shown read-only and locked in the ranking. */
  previousCoursesCompleted: CompletedCourse[];
  submittedAt: number | null;
  updatedAt: number;
};

function toApplicantApplication(row: ApplicationRow): ApplicantApplication {
  return {
    id: row.id,
    status: row.status,
    term: row.term,
    applicantType: row.applicantType,
    previousCoursesCompleted: parseCompleted(row.previousCoursesCompleted),
    submittedAt: row.submittedAt,
    updatedAt: row.updatedAt,
  };
}

function parseCompleted(raw: string | null): CompletedCourse[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? (v as CompletedCourse[]) : [];
  } catch {
    return [];
  }
}

/*
 * Answers carried into a returning applicant's new application, to be
 * confirmed or edited. Deliberately short: course choices, availability,
 * essays, financial aid, the transcript and signatures always start blank.
 * Essays are offered for reuse question by question instead (step 3), which
 * is a choice the applicant makes, not a prefill.
 */
export const PREFILL_KEYS = [
  'student_legal_name',
  'student_preferred_name',
  'student_email',
  'student_grade_level', // same school year: fall and winter share it
  'student_school',
  'student_location',
  'student_timezone',
  'prior_ross_applied',
  'prior_ross_attended',
  'guardian_name',
  'guardian_email',
  'guardian_relationship',
  'past_math_experiences', // the spec's "activities, competitions, coursework"
] as const;

/**
 * The user's application for `term`, created as an empty draft if they have
 * none. Idempotent under concurrent tabs: the unique (applicant, term) index
 * makes a second insert a no-op, and both callers then read the same row.
 *
 * A new row is classified (applicant-type.ts) and, for returning applicants,
 * prefilled from their most recent submitted application — all in one
 * transaction, so no one ever sees a half-made row.
 */
export function getOrCreateApplicationForTerm(
  userId: string,
  term: TermKey,
): ApplicantApplication & { created: boolean } {
  const existing = applicationForTerm(userId, term);
  if (existing) return { ...toApplicantApplication(existing), created: false };

  const history = applicantHistory(userId, term);
  const source = history.previousApplicationIds.at(-1);
  // A returning applicant starts with the guardian from their last
  // application, the same as the guardian fields it prefills. They can name
  // someone else until that guardian starts on the new application.
  const sourceGuardian = source
    ? (db
        .select({ g: application.guardianUserId })
        .from(application)
        .where(eq(application.id, source))
        .get()?.g ?? null)
    : null;
  const id = nanoid();
  const now = nowSeconds();
  let created = false;

  db.transaction(() => {
    const inserted = db
      .insert(application)
      .values({
        id,
        applicantUserId: userId,
        status: 'draft',
        term,
        applicantType: history.applicantType,
        previousApplicationIds: JSON.stringify(history.previousApplicationIds),
        previousCoursesCompleted: JSON.stringify(history.previousCoursesCompleted),
        guardianUserId: sourceGuardian,
      })
      .onConflictDoNothing()
      .run();
    created = inserted.changes > 0;
    db.insert(applicantProfile).values({ userId }).onConflictDoNothing().run();

    if (created && source) {
      const rows = db
        .select({ questionKey: applicationResponse.questionKey, value: applicationResponse.value })
        .from(applicationResponse)
        .where(
          and(
            eq(applicationResponse.applicationId, source),
            inArray(applicationResponse.questionKey, [...PREFILL_KEYS]),
          ),
        )
        .all();
      if (rows.length > 0) {
        db.insert(applicationResponse)
          .values(rows.map((r) => ({ applicationId: id, questionKey: r.questionKey, value: r.value, updatedAt: now })))
          .run();
      }
    }
  });

  return { ...toApplicantApplication(applicationForTerm(userId, term)!), created };
}

/**
 * The student choosing to start an application for APPLICATION_TERM_KEY —
 * how anyone with an earlier application gets one, since viewing never makes
 * one (see resolveApplicantApplication).
 *
 * If a guardian is already linked from an earlier term, they are emailed now.
 * Otherwise they would never hear about it: their link is already accepted,
 * so saving the same guardian email again is a no-op that sends nothing, and
 * guardian sign-off is required again every term.
 */
export async function startApplication(userId: string): Promise<ApplicantApplication> {
  if (!applicationsOpen()) throw new ApplicationsClosed();
  const app = getOrCreateApplicationForTerm(userId, APPLICATION_TERM_KEY);
  if (app.created) await notifyExistingGuardian(userId, app.id);
  const { created: _created, ...rest } = app;
  return rest;
}

async function notifyExistingGuardian(applicantUserId: string, applicationId: string): Promise<void> {
  const g = guardianForApplication(applicationId);
  if (!g) return;
  await requestGuardianInvite(g.email, readStudentName(applicationId));
  db.update(guardianLink)
    .set({ invitedAt: nowSeconds() })
    .where(
      and(
        eq(guardianLink.applicantUserId, applicantUserId),
        eq(guardianLink.guardianUserId, g.guardianUserId),
      ),
    )
    .run();
}

function readStudentName(applicationId: string): string {
  const row = db
    .select({ value: applicationResponse.value })
    .from(applicationResponse)
    .where(
      and(
        eq(applicationResponse.applicationId, applicationId),
        eq(applicationResponse.questionKey, 'student_legal_name'),
      ),
    )
    .get();
  try {
    const v: unknown = row ? JSON.parse(row.value) : null;
    return typeof v === 'string' ? v : '';
  } catch {
    // Unparseable name: the template falls back to "A student".
    return '';
  }
}

/**
 * The application the student's own pages (/apply, /status, their files) are
 * about.
 *
 *   - Their APPLICATION_TERM_KEY application, if they have started one.
 *   - Otherwise, if they have never had an application at all, a fresh draft
 *     in APPLICATION_TERM_KEY — the same "first visit creates the draft"
 *     behaviour a brand-new applicant always had.
 *   - Otherwise their most recent earlier application, so a fall student
 *     still lands on their fall status and offer until they choose to start
 *     a winter application.
 *
 * Starting an application for a new term when an earlier one exists is an
 * explicit act (getOrCreateApplicationForTerm), never a side effect of
 * viewing a page.
 */
export function resolveApplicantApplication(userId: string): ApplicantApplication {
  const current = applicationForTerm(userId, APPLICATION_TERM_KEY);
  if (current) return toApplicantApplication(current);
  const latest = latestApplication(userId);
  if (latest) return toApplicantApplication(latest);
  const { created: _created, ...fresh } = getOrCreateApplicationForTerm(userId, APPLICATION_TERM_KEY);
  return fresh;
}

export function loadApplicationView(userId: string): ApplicantApplication & {
  responses: Record<string, unknown>;
  canStartApplication: boolean;
  applicationTerm: TermKey;
  previousAnswers: Record<string, PreviousAnswer>;
  /** 'YYYY-MM-DD', collected at first sign-in. Shown read-only for confirmation. */
  dob: string | null;
  /** The student's marketing-email state, for the box above Submit. */
  marketing: StudentMarketingState;
} {
  const app = resolveApplicantApplication(userId);
  const rows = db
    .select({
      questionKey: applicationResponse.questionKey,
      value: applicationResponse.value,
    })
    .from(applicationResponse)
    .where(eq(applicationResponse.applicationId, app.id))
    .all();
  const responses: Record<string, unknown> = {};
  for (const row of rows) {
    try {
      responses[row.questionKey] = JSON.parse(row.value);
    } catch {
      responses[row.questionKey] = row.value;
    }
  }

  // Parent-initiated flows: the guardian is named on the application before
  // the applicant ever touches §2. Show who's already tied to them.
  const g = guardianForApplication(app.id);
  if (g) {
    if (typeof responses['guardian_email'] !== 'string' || !responses['guardian_email']) {
      responses['guardian_email'] = g.email;
    }
    if (
      g.relationship &&
      (typeof responses['guardian_relationship'] !== 'string' || !responses['guardian_relationship'])
    ) {
      responses['guardian_relationship'] = g.relationship;
    }
  }

  return {
    ...app,
    responses,
    // Whether this person can begin an application for the open term: they
    // are looking at an earlier term's application and the round is open.
    canStartApplication: applicationsOpen() && app.term !== APPLICATION_TERM_KEY,
    applicationTerm: APPLICATION_TERM_KEY,
    // Earlier essays this applicant may keep. Only offered while editing.
    previousAnswers: app.status === 'draft' ? keepableAnswers(rowFor(app.id)) : {},
    dob: db.select({ dob: user.dob }).from(user).where(eq(user.id, userId)).get()?.dob ?? null,
    marketing: studentState(userId),
  };
}

function rowFor(applicationId: string): ApplicationRow {
  return db.select().from(application).where(eq(application.id, applicationId)).get()!;
}

/** Everything missingRequired() needs to judge this application. */
export function formContextFor(applicationId: string): FormContext {
  const row = rowFor(applicationId);
  const fileKinds = new Set(
    db
      .select({ kind: applicationFile.kind })
      .from(applicationFile)
      .where(eq(applicationFile.applicationId, applicationId))
      .all()
      .map((f) => f.kind),
  );
  return {
    applicantType: row.applicantType,
    completedCourses: parseCompleted(row.previousCoursesCompleted).map((c) => c.courseKey),
    previousAnswers: keepableAnswers(row),
    fileKinds,
  };
}

/**
 * Editable after submit, until the guardian completes their part. The name
 * and relationship travel with the email: a corrected address under the old
 * guardian's name would leave a record that matches nobody, and the
 * agreements' wrong-signer check compares signatures against that name.
 */
export const GUARDIAN_IDENTITY_KEYS = ['guardian_email', 'guardian_name', 'guardian_relationship'] as const;

export async function upsertResponses(
  userId: string,
  incoming: Record<string, unknown>,
): Promise<{ updatedAt: number }> {
  const app = resolveApplicantApplication(userId);
  // Submitting locks the application. The one exception, while it waits on
  // the guardian: who that guardian is. A mistyped address is otherwise a
  // dead end, since the invite goes nowhere and nobody can sign.
  if (app.status === 'awaiting_guardian') {
    const other = Object.keys(incoming).filter(
      (k) => !(GUARDIAN_IDENTITY_KEYS as readonly string[]).includes(k),
    );
    if (other.length > 0) throw new ApplicationLocked(app.status);
  } else if (app.status !== 'draft') {
    throw new ApplicationLocked(app.status);
  }
  assertAcceptingDraft(app);
  const now = nowSeconds();

  if (ESSAY_CHOICES_KEY in incoming) {
    // Keep/new choices are the server's record, written by keepEssay() and
    // by saving an essay; a client cannot claim one.
    throw new InvalidResponse(ESSAY_CHOICES_KEY, 'reserved');
  }
  if ('course_preferences' in incoming) {
    const completed = app.previousCoursesCompleted.map((c) => c.courseKey);
    const ranked = Array.isArray(incoming.course_preferences) ? incoming.course_preferences : [];
    if (ranked.some((k) => typeof k === 'string' && completed.includes(k))) {
      throw new InvalidResponse('course_preferences', 'course_completed');
    }
  }

  const guardianAction = decideGuardianAction(userId, app.id, incoming);
  if (guardianAction.kind === 'reject') {
    throw new GuardianEmailLocked(guardianAction.reason);
  }

  const profileUpdate: ProfileUpdate = {};

  db.transaction(() => {
    for (const [key, rawValue] of Object.entries(incoming)) {
      const value = coerceAnswer(key, rawValue);
      const serialized = JSON.stringify(value ?? null);
      db.insert(applicationResponse)
        .values({
          applicationId: app.id,
          questionKey: key,
          value: serialized,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: [applicationResponse.applicationId, applicationResponse.questionKey],
          set: { value: serialized, updatedAt: now },
        })
        .run();

      const profileCol = PROFILE_KEYS[key as keyof typeof PROFILE_KEYS];
      if (profileCol && (typeof value === 'string' || value === null)) {
        profileUpdate[profileCol] = value ?? '';
      }
    }

    if (Object.keys(profileUpdate).length > 0) {
      db.update(applicantProfile)
        .set({ ...profileUpdate, updatedAt: now })
        .where(eq(applicantProfile.userId, userId))
        .run();
    }

    if ('availability' in incoming) {
      syncAvailability(app.id, incoming.availability);
    }
    recordWrittenEssays(app.id, Object.keys(incoming), now);
    if ('course_preferences' in incoming) {
      syncCoursePreferences(app.id, incoming.course_preferences);
    }

    db.update(application)
      .set({ updatedAt: now })
      .where(eq(application.id, app.id))
      .run();
  });

  if (guardianAction.kind === 'invite') {
    // Fire outside the DB transaction — sending email is async and slow.
    await maybeSendGuardianInvite(userId, app.id, guardianAction);
  }

  return { updatedAt: now };
}

type GuardianDecision =
  | { kind: 'noop' }
  | { kind: 'reject'; reason: 'guardian_started' | 'same_as_applicant' }
  | {
      kind: 'invite';
      guardianEmail: string;
      guardianName: string;
      relationship: 'parent' | 'guardian' | 'other';
    };

/**
 * What saving guardian fields on `applicationId` should do.
 *
 * The guardian is per application, so the student may name a different
 * guardian — for a new term, or to fix a typo — right up until the named
 * guardian has started on THIS application (see guardianHasStarted). After
 * that the email is locked: switching then would hand a half-signed consent
 * to someone else.
 */
function decideGuardianAction(
  applicantUserId: string,
  applicationId: string,
  incoming: Record<string, unknown>,
): GuardianDecision {
  if (
    !('guardian_email' in incoming) &&
    !('guardian_name' in incoming) &&
    !('guardian_relationship' in incoming)
  ) {
    return { kind: 'noop' };
  }

  const nextEmail = normalizeStr(incoming['guardian_email']);
  // Editing only the name or relationship: saved as a plain response, no invite.
  if (nextEmail === undefined) return { kind: 'noop' };
  const normalized = nextEmail.toLowerCase();
  // Clearing the box never un-names a guardian; it is just an empty answer.
  if (normalized === '') return { kind: 'noop' };

  const applicant = db.select().from(user).where(eq(user.id, applicantUserId)).get();
  if (normalized === (applicant?.email ?? '').toLowerCase()) {
    return { kind: 'reject', reason: 'same_as_applicant' };
  }

  const current = guardianForApplication(applicationId);
  if (current && current.email === normalized) {
    // Same guardian. Nudge them again only if they have never accepted;
    // maybeSendGuardianInvite rate-limits that.
    if (current.acceptedAt !== null) return { kind: 'noop' };
  } else if (current && guardianHasStarted(applicationId)) {
    return { kind: 'reject', reason: 'guardian_started' };
  }

  return {
    kind: 'invite',
    guardianEmail: normalized,
    guardianName: normalizeStr(incoming['guardian_name']) ?? '',
    relationship: normalizeRelationship(normalizeStr(incoming['guardian_relationship'])),
  };
}

/**
 * Whether the guardian named on this application has done anything on it:
 * signed, uploaded aid documents, completed their part, or signed an
 * agreement. Accepting an invite (perhaps for an earlier term) does not
 * count — that is what lets a returning family name someone new.
 */
export function guardianHasStarted(applicationId: string): boolean {
  const app = db
    .select({ g: application.guardianUserId, done: application.guardianSubmittedAt })
    .from(application)
    .where(eq(application.id, applicationId))
    .get();
  if (!app?.g) return false;
  if (app.done !== null) return true;

  const sig = db
    .select({ value: applicationResponse.value })
    .from(applicationResponse)
    .where(
      and(
        eq(applicationResponse.applicationId, applicationId),
        eq(applicationResponse.questionKey, 'guardian_signature'),
      ),
    )
    .get();
  if (sig) {
    try {
      const v: unknown = JSON.parse(sig.value);
      if (typeof v === 'string' ? v.trim() !== '' : v !== null) return true;
    } catch {
      if (sig.value.trim() !== '') return true;
    }
  }

  const aidDoc = db
    .select({ id: applicationFile.id })
    .from(applicationFile)
    .where(
      and(
        eq(applicationFile.applicationId, applicationId),
        eq(applicationFile.kind, 'aid_doc'),
        eq(applicationFile.uploadedByUserId, app.g),
      ),
    )
    .get();
  if (aidDoc) return true;

  const agreed = db
    .select({ id: agreementSignature.id })
    .from(agreementSignature)
    .where(
      and(
        eq(agreementSignature.applicationId, applicationId),
        eq(agreementSignature.signerKind, 'guardian'),
      ),
    )
    .get();
  return agreed !== undefined;
}

const INVITE_RATE_LIMIT_SECONDS = 60 * 60 * 24; // 1 invite per 24h per guardian

/**
 * Name `action.guardianEmail` as this application's guardian and invite them.
 * Creates the (student, guardian) link if this is a guardian the student has
 * not named before; an earlier term's guardian keeps their own link, and
 * their own application.
 */
async function maybeSendGuardianInvite(
  applicantUserId: string,
  applicationId: string,
  action: Extract<GuardianDecision, { kind: 'invite' }>,
): Promise<void> {
  const now = nowSeconds();
  const current = guardianForApplication(applicationId);
  if (
    current &&
    current.email === action.guardianEmail &&
    current.invitedAt !== null &&
    now - current.invitedAt < INVITE_RATE_LIMIT_SECONDS
  ) {
    // Don't spam the parent with fresh magic links every keystroke.
    return;
  }

  // The template says "<student> is applying". This used to pass the
  // guardian's own name (or nothing, when the email was saved on its own).
  const { guardianUserId } = await requestGuardianInvite(
    action.guardianEmail,
    readStudentName(applicationId),
  );

  const existing = db
    .select()
    .from(guardianLink)
    .where(
      and(
        eq(guardianLink.applicantUserId, applicantUserId),
        eq(guardianLink.guardianUserId, guardianUserId),
      ),
    )
    .get();

  if (existing) {
    db.update(guardianLink)
      .set({ relationship: action.relationship, invitedAt: now })
      .where(eq(guardianLink.id, existing.id))
      .run();
  } else {
    // If this email is already an established guardian (for a sibling, say),
    // don't force them through the sign-in interstitial again.
    const alreadyGuardian = db
      .select({ userId: userRole.userId })
      .from(userRole)
      .where(and(eq(userRole.userId, guardianUserId), eq(userRole.role, 'guardian')))
      .get();
    db.insert(guardianLink)
      .values({
        id: nanoid(),
        applicantUserId,
        guardianUserId,
        relationship: action.relationship,
        invitedAt: now,
        acceptedAt: alreadyGuardian ? now : null,
        createdAt: now,
      })
      .run();
  }

  db.update(application)
    .set({ guardianUserId, updatedAt: now })
    .where(eq(application.id, applicationId))
    .run();
}

function normalizeStr(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  if (v === null) return '';
  if (typeof v === 'string') return v.trim();
  return '';
}

function normalizeRelationship(v: string | undefined): 'parent' | 'guardian' | 'other' {
  if (v === 'parent') return 'parent';
  if (v === 'guardian') return 'guardian';
  return 'other';
}

export class GuardianEmailLocked extends Error {
  constructor(public reason: 'guardian_started' | 'same_as_applicant') {
    super(`guardian_email rejected: ${reason}`);
  }
}

function syncAvailability(applicationId: string, value: unknown): void {
  db.delete(applicationAvailability)
    .where(eq(applicationAvailability.applicationId, applicationId))
    .run();
  if (!Array.isArray(value)) return;
  const rows = value
    .filter(
      (r): r is { weekday: number; startMin: number; endMin: number } =>
        !!r &&
        typeof r === 'object' &&
        Number.isInteger((r as { weekday?: unknown }).weekday) &&
        Number.isInteger((r as { startMin?: unknown }).startMin) &&
        Number.isInteger((r as { endMin?: unknown }).endMin) &&
        (r as { weekday: number }).weekday >= 0 &&
        (r as { weekday: number }).weekday <= 6 &&
        (r as { startMin: number }).startMin < (r as { endMin: number }).endMin,
    )
    .map((r) => ({
      applicationId,
      weekday: r.weekday,
      startMin: r.startMin,
      endMin: r.endMin,
    }));
  if (rows.length > 0) {
    db.insert(applicationAvailability).values(rows).run();
  }
}

function syncCoursePreferences(applicationId: string, value: unknown): void {
  db.delete(applicationCoursePreference)
    .where(eq(applicationCoursePreference.applicationId, applicationId))
    .run();
  if (!Array.isArray(value)) return;
  const rows = value
    .filter((v): v is string => typeof v === 'string' && v.length > 0)
    .map((courseKey, i) => ({ applicationId, courseKey, rank: i + 1 }));
  if (rows.length > 0) {
    db.insert(applicationCoursePreference).values(rows).run();
  }
}

/**
 * Whether a draft can still be worked on. With applications closed, a draft
 * is frozen: no answers, files, or submit. A draft for any term other than
 * APPLICATION_TERM_KEY is frozen for good — an unfinished Fall 2026 draft is
 * not a way into Winter 2027, which starts its own application.
 *
 * Anything already submitted — `awaiting_guardian` included — is past this
 * gate, so a family mid-signature can still finish.
 */
export function isDraftFrozen(app: { status: ApplicationStatus; term: string }): boolean {
  if (app.status !== 'draft') return false;
  return !applicationsOpen() || app.term !== APPLICATION_TERM_KEY;
}

function assertAcceptingDraft(app: { status: ApplicationStatus; term: string }): void {
  if (isDraftFrozen(app)) throw new ApplicationsClosed();
}

export class ApplicationsClosed extends Error {
  constructor() {
    super('applications are closed');
  }
}

export class ApplicationIncomplete extends Error {
  constructor(public missing: string[]) {
    super(`application incomplete: ${missing.join(', ')}`);
  }
}

export class InvalidResponse extends Error {
  constructor(
    public key: string,
    public reason: 'reserved' | 'course_completed',
  ) {
    super(`invalid response ${key}: ${reason}`);
  }
}

export class ApplicationLocked extends Error {
  constructor(public status: ApplicationStatus) {
    super(`application is ${status}, cannot modify`);
  }
}

export function submitApplication(userId: string): {
  id: string;
  status: ApplicationStatus;
  submittedAt: number;
} {
  const app = resolveApplicantApplication(userId);
  if (app.status !== 'draft') {
    throw new ApplicationLocked(app.status);
  }
  assertAcceptingDraft(app);
  const now = nowSeconds();

  // The same rule the form's Submit button follows (shared/form.ts), checked
  // again here so a stale tab or a hand-made request cannot skip a question.
  const missing = missingRequired(loadApplicationView(userId).responses, formContextFor(app.id));
  if (missing.length > 0) throw new ApplicationIncomplete(missing.map((q) => q.key));

  // If the guardian raced ahead of the applicant and already finished their
  // part, flip straight to `submitted`; otherwise park in `awaiting_guardian`
  // until the guardian completes.
  const row = db
    .select({ guardianSubmittedAt: application.guardianSubmittedAt })
    .from(application)
    .where(eq(application.id, app.id))
    .get();
  const guardianDone = row?.guardianSubmittedAt !== null && row?.guardianSubmittedAt !== undefined;
  const nextStatus: ApplicationStatus = guardianDone ? 'submitted' : 'awaiting_guardian';

  db.update(application)
    .set({ status: nextStatus, submittedAt: now, updatedAt: now })
    .where(and(eq(application.id, app.id), eq(application.status, 'draft')))
    .run();
  return { id: app.id, status: nextStatus, submittedAt: now };
}
