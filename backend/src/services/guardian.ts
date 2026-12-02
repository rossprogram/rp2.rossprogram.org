import { nanoid } from 'nanoid';
import { and, eq, inArray, isNull, ne } from 'drizzle-orm';
import { db } from '../db/client.js';
import {
  application,
  applicationFile,
  applicationResponse,
  guardianLink,
  user,
} from '../db/schema.js';
import { sendEmail } from '../integrations/email/ses.js';
import { renderGuardianCompletedEmail } from '../integrations/email/templates.js';
import {
  canonicalRoleForEmail,
  requestApplicantInvite,
} from '../auth/magic-link.js';
import { getOrCreateApplicationForTerm, guardianHasStarted } from './applications.js';
import { applicationForTerm, latestApplication } from '../db/queries/applications.js';
import {
  applicationIdsForGuardian,
  guardianForApplication,
  isGuardianOf,
} from '../db/queries/guardians.js';
import { APPLICATION_TERM_KEY, termIndex, type ApplicationStatus } from '@rp2/shared';

function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

export type GuardianApplicantSummary = {
  applicationId: string;
  /** A child who applied in two terms appears once per application. */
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

export function listLinkedApplicants(
  guardianUserId: string,
): GuardianApplicantSummary[] {
  const rows = db
    .select({
      appId: application.id,
      term: application.term,
      applicantEmail: user.email,
      status: application.status,
      guardianSubmittedAt: application.guardianSubmittedAt,
    })
    .from(application)
    .innerJoin(user, eq(user.id, application.applicantUserId))
    // Only the applications that name this guardian. A child whose other
    // parent is named for a later term shows here for the earlier term only.
    .where(eq(application.guardianUserId, guardianUserId))
    .all()
    // Most recent term first: the application a parent has to act on.
    .sort((a, b) => termIndex(b.term) - termIndex(a.term));

  return rows.map((r) =>
    hydrateSummary(r.appId, r.term, r.applicantEmail, r.status, r.guardianSubmittedAt),
  );
}

export function getGuardianApplicantView(
  guardianUserId: string,
  applicationId: string,
): GuardianApplicantSummary | null {
  if (!isGuardianOf(guardianUserId, applicationId)) return null;

  const row = db
    .select({
      appId: application.id,
      term: application.term,
      applicantUserId: application.applicantUserId,
      status: application.status,
      guardianSubmittedAt: application.guardianSubmittedAt,
    })
    .from(application)
    .where(eq(application.id, applicationId))
    .get();
  if (!row) return null;
  const applicant = db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, row.applicantUserId))
    .get();
  if (!applicant) return null;
  return hydrateSummary(row.appId, row.term, applicant.email, row.status, row.guardianSubmittedAt);
}

function hydrateSummary(
  applicationId: string,
  term: string,
  applicantEmail: string,
  status: ApplicationStatus,
  guardianSubmittedAt: number | null,
): GuardianApplicantSummary {
  const responses = db
    .select({ key: applicationResponse.questionKey, value: applicationResponse.value })
    .from(applicationResponse)
    .where(eq(applicationResponse.applicationId, applicationId))
    .all();
  const responseByKey = new Map(responses.map((r) => [r.key, r.value]));

  const applicantName = readString(responseByKey.get('student_legal_name'));
  const aidLevel = readString(responseByKey.get('aid_level'));
  const guardianSignature = readString(responseByKey.get('guardian_signature'));

  const aidDocs = db
    .select({ id: applicationFile.id })
    .from(applicationFile)
    .where(
      and(eq(applicationFile.applicationId, applicationId), eq(applicationFile.kind, 'aid_doc')),
    )
    .all();

  const taskComplete = computeTaskComplete({
    guardianSignature,
    aidLevel,
    aidDocCount: aidDocs.length,
  });

  return {
    applicationId,
    term,
    applicantName: applicantName ?? '',
    applicantEmail,
    status,
    aidLevel,
    guardianSignature,
    aidDocCount: aidDocs.length,
    taskComplete,
    guardianSubmittedAt,
  };
}

function readString(v: string | undefined): string | null {
  if (v === undefined) return null;
  try {
    const parsed = JSON.parse(v);
    if (parsed === null) return null;
    if (typeof parsed === 'string') return parsed;
    // Legacy guardian_signature rows were stored as { typed, at } — the same
    // shape the applicant's SignatureField still uses. Unwrap so the portal
    // shows the name instead of "[object Object]".
    if (
      typeof parsed === 'object' &&
      typeof (parsed as { typed?: unknown }).typed === 'string'
    ) {
      return (parsed as { typed: string }).typed;
    }
    return String(parsed);
  } catch {
    return v;
  }
}

function computeTaskComplete(input: {
  guardianSignature: string | null;
  aidLevel: string | null;
  aidDocCount: number;
}): boolean {
  if (!input.guardianSignature || input.guardianSignature.trim().length === 0) return false;
  if (input.aidLevel === 'partial' || input.aidLevel === 'full') {
    if (input.aidDocCount === 0) return false;
  }
  return true;
}

export type GuardianPatchInput = {
  guardianSignature?: string | undefined;
  aidLevel?: string | undefined;
};

export type GuardianPatchError = 'not_linked' | 'app_locked';

export function patchGuardianTasks(
  guardianUserId: string,
  applicationId: string,
  input: GuardianPatchInput,
): { ok: true } | { ok: false; reason: GuardianPatchError } {
  const view = getGuardianApplicantView(guardianUserId, applicationId);
  if (!view) return { ok: false, reason: 'not_linked' };
  if (view.status !== 'draft' && view.status !== 'awaiting_guardian') {
    return { ok: false, reason: 'app_locked' };
  }
  const now = nowSeconds();

  db.transaction(() => {
    if (input.guardianSignature !== undefined) {
      writeResponse(applicationId, 'guardian_signature', input.guardianSignature, now);
    }
    if (input.aidLevel !== undefined) {
      writeResponse(applicationId, 'aid_level', input.aidLevel, now);
    }
    db.update(application)
      .set({ updatedAt: now })
      .where(eq(application.id, applicationId))
      .run();
  });

  return { ok: true };
}

function writeResponse(
  applicationId: string,
  key: string,
  value: unknown,
  now: number,
): void {
  const serialized = JSON.stringify(value ?? null);
  db.insert(applicationResponse)
    .values({ applicationId, questionKey: key, value: serialized, updatedAt: now })
    .onConflictDoUpdate({
      target: [applicationResponse.applicationId, applicationResponse.questionKey],
      set: { value: serialized, updatedAt: now },
    })
    .run();
}

export type GuardianCompleteError = 'not_linked' | 'app_locked' | 'incomplete';

export async function completeGuardianPart(
  guardianUserId: string,
  applicationId: string,
): Promise<
  | { ok: true; status: ApplicationStatus }
  | { ok: false; reason: GuardianCompleteError }
> {
  const view = getGuardianApplicantView(guardianUserId, applicationId);
  if (!view) return { ok: false, reason: 'not_linked' };
  if (view.status !== 'draft' && view.status !== 'awaiting_guardian') {
    return { ok: false, reason: 'app_locked' };
  }
  if (!view.taskComplete) return { ok: false, reason: 'incomplete' };

  const now = nowSeconds();

  // If applicant already submitted their part, we can flip straight to
  // `submitted`. Otherwise stay in `draft` — applicant hasn't finished yet;
  // submittedAt was already set when they did their submit and shouldn't be
  // touched here.
  const nextStatus: ApplicationStatus =
    view.status === 'awaiting_guardian' ? 'submitted' : 'draft';

  db.update(application)
    .set({
      guardianSubmittedAt: now,
      status: nextStatus,
      updatedAt: now,
    })
    .where(eq(application.id, applicationId))
    .run();

  // Fire-and-forget notification email to the guardian.
  const guardian = db.select().from(user).where(eq(user.id, guardianUserId)).get();
  if (guardian) {
    const rendered = renderGuardianCompletedEmail({ applicantName: view.applicantName });
    void sendEmail({
      to: guardian.email,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
    });
  }

  return { ok: true, status: nextStatus };
}

export type InviteApplicantInput = {
  guardianUserId: string;
  applicantEmail: string;
  relationship: 'parent' | 'guardian' | 'other';
};

export type InviteApplicantError =
  | 'self_invite'
  | 'email_is_guardian'
  | 'applicant_linked_elsewhere';

export async function inviteApplicant(
  input: InviteApplicantInput,
): Promise<
  | { ok: true; applicantUserId: string; alreadyLinked: boolean }
  | { ok: false; reason: InviteApplicantError }
> {
  const normalized = input.applicantEmail.trim().toLowerCase();

  const guardian = db
    .select({ email: user.email })
    .from(user)
    .where(eq(user.id, input.guardianUserId))
    .get();
  if (guardian && guardian.email === normalized) {
    return { ok: false, reason: 'self_invite' };
  }

  // If this email is already a canonical guardian, we can't turn them into
  // an applicant. They'd need to use a different email address to apply.
  if (canonicalRoleForEmail(normalized) === 'guardian') {
    return { ok: false, reason: 'email_is_guardian' };
  }

  // Find or create the applicant user record + issue a magic link.
  const guardianName = readGuardianName(input.guardianUserId);
  const { applicantUserId } = await requestApplicantInvite(normalized, guardianName);

  // A parent can take a student on only if no other guardian is named for
  // them: on this term's application if there is one, otherwise on their
  // latest. The student can name someone else from their own side; a parent
  // account claiming a child already tied to another adult cannot.
  const named =
    applicationForTerm(applicantUserId, APPLICATION_TERM_KEY) ?? latestApplication(applicantUserId);
  if (named?.guardianUserId && named.guardianUserId !== input.guardianUserId) {
    return { ok: false, reason: 'applicant_linked_elsewhere' };
  }

  const now = nowSeconds();
  const existingLink = db
    .select()
    .from(guardianLink)
    .where(
      and(
        eq(guardianLink.applicantUserId, applicantUserId),
        eq(guardianLink.guardianUserId, input.guardianUserId),
      ),
    )
    .get();
  if (existingLink) {
    // Idempotent re-invite: refresh invitedAt so the applicant sees the new mail.
    db.update(guardianLink)
      .set({ invitedAt: now, relationship: input.relationship })
      .where(eq(guardianLink.id, existingLink.id))
      .run();
  } else {
    db.insert(guardianLink)
      .values({
        id: nanoid(),
        applicantUserId,
        guardianUserId: input.guardianUserId,
        relationship: input.relationship,
        invitedAt: now,
        acceptedAt: now, // guardian side is already active
        createdAt: now,
      })
      .run();
  }

  // Inviting is how a parent starts an application. Materialize this term's
  // row so the parent sees the child on their portal before the student ever
  // signs in, and name this parent on it.
  const app = getOrCreateApplicationForTerm(applicantUserId, APPLICATION_TERM_KEY);
  db.update(application)
    .set({ guardianUserId: input.guardianUserId })
    .where(and(eq(application.id, app.id), isNull(application.guardianUserId)))
    .run();
  return { ok: true, applicantUserId, alreadyLinked: existingLink !== undefined };
}

function readGuardianName(guardianUserId: string): string {
  // Best-effort: use whatever name the guardian may have entered from their
  // side. Fall back to the empty string; the template handles that.
  const appId = applicationIdsForGuardian(guardianUserId)[0];
  if (!appId) return '';
  const row = db
    .select({ value: applicationResponse.value })
    .from(applicationResponse)
    .where(
      and(
        eq(applicationResponse.applicationId, appId),
        eq(applicationResponse.questionKey, 'guardian_name'),
      ),
    )
    .get();
  return readString(row?.value) ?? '';
}

export function getGuardianStatusForApplicant(
  applicationId: string,
): {
  hasLink: boolean;
  guardianEmail: string | null;
  invitedAt: number | null;
  acceptedAt: number | null;
  taskComplete: boolean;
  /** The guardian has started on this application; the student can no longer switch. */
  emailLocked: boolean;
} {
  const g = guardianForApplication(applicationId);
  if (!g) {
    return {
      hasLink: false,
      guardianEmail: null,
      invitedAt: null,
      acceptedAt: null,
      taskComplete: false,
      emailLocked: false,
    };
  }
  const app = db
    .select({ guardianSubmittedAt: application.guardianSubmittedAt })
    .from(application)
    .where(eq(application.id, applicationId))
    .get();

  return {
    hasLink: true,
    guardianEmail: g.email,
    invitedAt: g.invitedAt,
    acceptedAt: g.acceptedAt,
    taskComplete: app?.guardianSubmittedAt != null,
    emailLocked: guardianHasStarted(applicationId),
  };
}

/* ==================== reusing financial-aid documents ==================== */

export type ReusableAidDocs = {
  sourceApplicationId: string;
  term: string;
  files: { id: string; filename: string }[];
}[];

/**
 * Aid documents this guardian uploaded to OTHER applications (an earlier
 * term, or a sibling's) that are not already on this one. Only documents the
 * guardian uploaded themselves: tax records never cross between families.
 */
export function reusableAidDocs(guardianUserId: string, applicationId: string): ReusableAidDocs {
  const here = new Set(
    db
      .select({ key: applicationFile.storageKey })
      .from(applicationFile)
      .where(eq(applicationFile.applicationId, applicationId))
      .all()
      .map((r) => r.key),
  );
  const rows = db
    .select({
      id: applicationFile.id,
      filename: applicationFile.filename,
      storageKey: applicationFile.storageKey,
      applicationId: applicationFile.applicationId,
      term: application.term,
    })
    .from(applicationFile)
    .innerJoin(application, eq(application.id, applicationFile.applicationId))
    .where(
      and(
        eq(applicationFile.kind, 'aid_doc'),
        eq(applicationFile.uploadedByUserId, guardianUserId),
        ne(applicationFile.applicationId, applicationId),
      ),
    )
    .all()
    .filter((r) => !here.has(r.storageKey));

  const groups = new Map<string, ReusableAidDocs[number]>();
  for (const r of rows) {
    const g = groups.get(r.applicationId) ?? { sourceApplicationId: r.applicationId, term: r.term, files: [] };
    g.files.push({ id: r.id, filename: r.filename });
    groups.set(r.applicationId, g);
  }
  return [...groups.values()].sort((a, b) => termIndex(b.term) - termIndex(a.term));
}

export type ReuseAidDocsError = 'not_linked' | 'app_locked' | 'nothing_to_reuse';

/**
 * Attach the guardian's aid documents from `sourceApplicationId` to this
 * application. The new rows point at the same storage objects; nothing is
 * copied in storage. Idempotent: a document already attached is skipped.
 */
export function reuseAidDocs(
  guardianUserId: string,
  applicationId: string,
  sourceApplicationId: string,
): { ok: true; attached: number } | { ok: false; reason: ReuseAidDocsError } {
  const view = getGuardianApplicantView(guardianUserId, applicationId);
  if (!view) return { ok: false, reason: 'not_linked' };
  if (view.status !== 'draft' && view.status !== 'awaiting_guardian') {
    return { ok: false, reason: 'app_locked' };
  }
  const group = reusableAidDocs(guardianUserId, applicationId).find(
    (g) => g.sourceApplicationId === sourceApplicationId,
  );
  if (!group) return { ok: false, reason: 'nothing_to_reuse' };

  const sources = db
    .select()
    .from(applicationFile)
    .where(inArray(applicationFile.id, group.files.map((f) => f.id)))
    .all();
  const now = nowSeconds();
  db.transaction(() => {
    for (const f of sources) {
      db.insert(applicationFile)
        .values({
          id: nanoid(),
          applicationId,
          kind: 'aid_doc',
          storageKey: f.storageKey,
          filename: f.filename,
          contentType: f.contentType,
          size: f.size,
          uploadedByUserId: guardianUserId,
          reusedFromFileId: f.id,
          uploadedAt: now,
        })
        .run();
    }
    db.update(application).set({ updatedAt: now }).where(eq(application.id, applicationId)).run();
  });
  return { ok: true, attached: sources.length };
}
