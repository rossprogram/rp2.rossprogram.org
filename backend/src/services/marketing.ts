/*
 * Recording marketing-email consent. See shared/src/consent.ts for the
 * wording and the rules that turn events into a state.
 *
 * Every act is a new marketing_consent_event row; nothing is ever updated or
 * deleted. Repeating an act that would not change the state (opting in while
 * already subscribed, withdrawing while not) records nothing, so the table
 * holds decisions, not clicks.
 */

import { nanoid } from 'nanoid';
import { and, asc, eq, sql } from 'drizzle-orm';
import {
  MARKETING_WORDING,
  guardianMarketingSubscribed,
  studentMarketingState,
  type ConsentEventLite,
  type MarketingWordingKey,
  type StudentMarketingState,
} from '@rp2/shared';
import { db } from '../db/client.js';
import { application, marketingConsentEvent, user } from '../db/schema.js';
import { isGuardianOf } from '../db/queries/guardians.js';

export type Evidence = { ip: string | null; userAgent: string | null };

export class StaleWording extends Error {
  constructor(public expected: string) {
    super(`consent wording changed; expected ${expected}`);
  }
}

export class NotYourApplication extends Error {
  constructor() {
    super('not linked to this application');
  }
}

function eventsFor(userId: string, subjectKind: 'student' | 'guardian'): ConsentEventLite[] {
  return db
    .select({ kind: marketingConsentEvent.kind, at: marketingConsentEvent.at })
    .from(marketingConsentEvent)
    .where(
      and(
        eq(marketingConsentEvent.subjectUserId, userId),
        eq(marketingConsentEvent.subjectKind, subjectKind),
      ),
    )
    // Insertion order breaks ties within a second: the later act wins.
    .orderBy(asc(marketingConsentEvent.at), asc(sql`rowid`))
    .all();
}

function dobOf(userId: string): string | null {
  return db.select({ dob: user.dob }).from(user).where(eq(user.id, userId)).get()?.dob ?? null;
}

export function studentState(studentUserId: string): StudentMarketingState {
  return studentMarketingState(eventsFor(studentUserId, 'student'), dobOf(studentUserId));
}

export function guardianSubscribed(guardianUserId: string): boolean {
  return guardianMarketingSubscribed(eventsFor(guardianUserId, 'guardian'));
}

function checkWording(key: MarketingWordingKey, shown: string): string {
  const current = MARKETING_WORDING[key].version;
  // The page was rendered with other words than we now hold: the consent
  // would record text they never saw. Make them look again.
  if (shown !== current) throw new StaleWording(current);
  return current;
}

function record(input: {
  subjectUserId: string;
  subjectKind: 'student' | 'guardian';
  kind: 'opt_in' | 'guardian_authorized' | 'withdraw';
  wordingVersion: string | null;
  givenByUserId: string;
  applicationId: string | null;
  evidence: Evidence;
}): void {
  db.insert(marketingConsentEvent)
    .values({
      id: nanoid(),
      subjectUserId: input.subjectUserId,
      subjectKind: input.subjectKind,
      kind: input.kind,
      wordingVersion: input.wordingVersion,
      givenByUserId: input.givenByUserId,
      applicationId: input.applicationId,
      ip: input.evidence.ip,
      userAgent: input.evidence.userAgent,
    })
    .run();
}

/* -------- the student -------- */

export function studentOptIn(
  studentUserId: string,
  applicationId: string,
  shownVersion: string,
  evidence: Evidence,
): StudentMarketingState {
  const version = checkWording('student', shownVersion);
  if (studentState(studentUserId) !== 'not_subscribed') return studentState(studentUserId);
  record({
    subjectUserId: studentUserId,
    subjectKind: 'student',
    kind: 'opt_in',
    wordingVersion: version,
    givenByUserId: studentUserId,
    applicationId,
    evidence,
  });
  return studentState(studentUserId);
}

export function studentWithdraw(
  studentUserId: string,
  applicationId: string | null,
  evidence: Evidence,
): StudentMarketingState {
  if (studentState(studentUserId) === 'not_subscribed') return 'not_subscribed';
  record({
    subjectUserId: studentUserId,
    subjectKind: 'student',
    kind: 'withdraw',
    wordingVersion: null,
    givenByUserId: studentUserId,
    applicationId,
    evidence,
  });
  return studentState(studentUserId);
}

/* -------- the guardian -------- */

export type GuardianMarketingView = {
  /** The guardian's own subscription. */
  guardianSubscribed: boolean;
  /** The student's, which decides whether the authorization box shows. */
  student: StudentMarketingState;
};

function studentOf(guardianUserId: string, applicationId: string): string {
  if (!isGuardianOf(guardianUserId, applicationId)) throw new NotYourApplication();
  return db
    .select({ s: application.applicantUserId })
    .from(application)
    .where(eq(application.id, applicationId))
    .get()!.s;
}

export function guardianMarketingView(guardianUserId: string, applicationId: string): GuardianMarketingView {
  const studentUserId = studentOf(guardianUserId, applicationId);
  return {
    guardianSubscribed: guardianSubscribed(guardianUserId),
    student: studentState(studentUserId),
  };
}

export function guardianOptIn(
  guardianUserId: string,
  applicationId: string,
  shownVersion: string,
  evidence: Evidence,
): GuardianMarketingView {
  studentOf(guardianUserId, applicationId);
  const version = checkWording('guardian', shownVersion);
  if (!guardianSubscribed(guardianUserId)) {
    record({
      subjectUserId: guardianUserId,
      subjectKind: 'guardian',
      kind: 'opt_in',
      wordingVersion: version,
      givenByUserId: guardianUserId,
      applicationId,
      evidence,
    });
  }
  return guardianMarketingView(guardianUserId, applicationId);
}

export function guardianWithdraw(
  guardianUserId: string,
  applicationId: string,
  evidence: Evidence,
): GuardianMarketingView {
  studentOf(guardianUserId, applicationId);
  if (guardianSubscribed(guardianUserId)) {
    record({
      subjectUserId: guardianUserId,
      subjectKind: 'guardian',
      kind: 'withdraw',
      wordingVersion: null,
      givenByUserId: guardianUserId,
      applicationId,
      evidence,
    });
  }
  return guardianMarketingView(guardianUserId, applicationId);
}

/**
 * The guardian of an under-16 student authorizing that student's opt-in.
 * Only meaningful while the student is awaiting it; otherwise a no-op.
 */
export function guardianAuthorizeStudent(
  guardianUserId: string,
  applicationId: string,
  shownVersion: string,
  evidence: Evidence,
): GuardianMarketingView {
  const studentUserId = studentOf(guardianUserId, applicationId);
  const version = checkWording('guardianAuthorizesStudent', shownVersion);
  if (studentState(studentUserId) === 'awaiting_guardian') {
    record({
      subjectUserId: studentUserId,
      subjectKind: 'student',
      kind: 'guardian_authorized',
      wordingVersion: version,
      givenByUserId: guardianUserId,
      applicationId,
      evidence,
    });
  }
  return guardianMarketingView(guardianUserId, applicationId);
}
