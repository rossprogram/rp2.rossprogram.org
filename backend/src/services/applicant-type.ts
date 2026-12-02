/*
 * Which of the three application paths someone is on.
 *
 * Decided here, from our records, when an application row is created —
 * never by the applicant. The spec's rules:
 *
 *   returning_student    enrolled in any earlier term, including a course
 *                        still in progress (fall students applying for winter)
 *   returning_applicant  submitted an earlier application that did not lead
 *                        to enrolling: rejected, waitlisted, declined, withdrew
 *   new                  everything else — never applied, or only unfinished
 *                        applications, including ones stuck awaiting a
 *                        guardian's signature
 */

import { eq, inArray } from 'drizzle-orm';
import { termIndex, type ApplicantType, type ApplicationStatus, type TermKey } from '@rp2/shared';
import { db } from '../db/client.js';
import { application, offer } from '../db/schema.js';

/** Statuses that never got past the applicant's own side of the form. */
const UNFINISHED = new Set<ApplicationStatus>(['draft', 'awaiting_guardian']);

export type PriorApplication = {
  id: string;
  term: string;
  status: ApplicationStatus;
  /** The offer's course, if there was one. */
  courseKey: string | null;
};

export type CompletedCourse = { courseKey: string; term: string };

export type ApplicantHistory = {
  applicantType: ApplicantType;
  /** Earlier SUBMITTED applications, oldest term first. */
  previousApplicationIds: string[];
  /** Courses from earlier enrolments, oldest term first. */
  previousCoursesCompleted: CompletedCourse[];
};

/** Pure: classify from a list of earlier applications. */
export function classifyApplicant(prior: readonly PriorApplication[]): ApplicantHistory {
  const sorted = [...prior].sort((a, b) => termIndex(a.term) - termIndex(b.term));
  const submitted = sorted.filter((a) => !UNFINISHED.has(a.status));
  const enrolled = submitted.filter((a) => a.status === 'enrolled');

  const applicantType: ApplicantType =
    enrolled.length > 0 ? 'returning_student' : submitted.length > 0 ? 'returning_applicant' : 'new';

  return {
    applicantType,
    previousApplicationIds: submitted.map((a) => a.id),
    previousCoursesCompleted: enrolled
      .filter((a): a is PriorApplication & { courseKey: string } => a.courseKey !== null)
      .map((a) => ({ courseKey: a.courseKey, term: a.term })),
  };
}

/** The user's applications from terms before `term`, with their offer's course. */
export function priorApplications(userId: string, term: TermKey): PriorApplication[] {
  const before = termIndex(term);
  const apps = db
    .select({ id: application.id, term: application.term, status: application.status })
    .from(application)
    .where(eq(application.applicantUserId, userId))
    .all()
    .filter((a) => termIndex(a.term) < before);
  if (apps.length === 0) return [];

  const courses = new Map(
    db
      .select({ applicationId: offer.applicationId, courseKey: offer.courseKey })
      .from(offer)
      .where(inArray(offer.applicationId, apps.map((a) => a.id)))
      .all()
      .map((o) => [o.applicationId, o.courseKey]),
  );
  return apps.map((a) => ({ ...a, courseKey: courses.get(a.id) ?? null }));
}

export function applicantHistory(userId: string, term: TermKey): ApplicantHistory {
  return classifyApplicant(priorApplications(userId, term));
}
