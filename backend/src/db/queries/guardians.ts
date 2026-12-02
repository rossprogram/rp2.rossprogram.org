/*
 * Who is the guardian for an application?
 *
 * application.guardian_user_id, and nothing else. guardian_link only says
 * where a (student, guardian) pair's invitation stands; a student who named
 * a different guardian for a later term has two links, and asking the links
 * "who is this student's guardian?" no longer has one answer.
 *
 * Every guardian lookup goes through here, so the rule lives in one place:
 * a guardian sees, signs, and pays for exactly the applications that name
 * them.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../client.js';
import { application, guardianLink, user } from '../schema.js';

export type ApplicationGuardian = {
  applicationId: string;
  applicantUserId: string;
  guardianUserId: string;
  email: string;
  relationship: 'parent' | 'guardian' | 'other' | null;
  invitedAt: number | null;
  acceptedAt: number | null;
};

function select() {
  return db
    .select({
      applicationId: application.id,
      applicantUserId: application.applicantUserId,
      guardianUserId: user.id,
      email: user.email,
      relationship: guardianLink.relationship,
      invitedAt: guardianLink.invitedAt,
      acceptedAt: guardianLink.acceptedAt,
    })
    .from(application)
    .innerJoin(user, eq(user.id, application.guardianUserId))
    .leftJoin(
      guardianLink,
      and(
        eq(guardianLink.applicantUserId, application.applicantUserId),
        eq(guardianLink.guardianUserId, application.guardianUserId),
      ),
    );
}

export function guardianForApplication(applicationId: string): ApplicationGuardian | null {
  return select().where(eq(application.id, applicationId)).get() ?? null;
}

/** Batched: application id -> its guardian, for the ones that have one. */
export function guardiansForApplications(
  applicationIds: readonly string[],
): Map<string, ApplicationGuardian> {
  if (applicationIds.length === 0) return new Map();
  return new Map(
    select()
      .where(inArray(application.id, [...applicationIds]))
      .all()
      .map((g) => [g.applicationId, g]),
  );
}

/** True when this user is the guardian named on this application. */
export function isGuardianOf(guardianUserId: string, applicationId: string): boolean {
  const row = db
    .select({ id: application.id })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.guardianUserId, guardianUserId)))
    .get();
  return row !== undefined;
}

/** Every application naming this guardian. */
export function applicationIdsForGuardian(guardianUserId: string): string[] {
  return db
    .select({ id: application.id })
    .from(application)
    .where(eq(application.guardianUserId, guardianUserId))
    .all()
    .map((r) => r.id);
}
