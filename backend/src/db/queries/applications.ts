/*
 * Finding "the" application for a user.
 *
 * There is no such thing any more. A student who took a Fall 2026 course and
 * applies for Winter 2027 has two application rows, and a lookup by
 * applicant_user_id alone that ends in .get() returns whichever one SQLite
 * happens to hand back. Every caller has to say which one it means, and the
 * functions here are the only sanctioned ways of saying it.
 */

import { and, eq } from 'drizzle-orm';
import { termIndex, type TermKey } from '@rp2/shared';
import { db } from '../client.js';
import { application } from '../schema.js';

export type ApplicationRow = typeof application.$inferSelect;

/** The user's application for one specific term, if they have one. */
export function applicationForTerm(userId: string, term: TermKey): ApplicationRow | undefined {
  return db
    .select()
    .from(application)
    .where(and(eq(application.applicantUserId, userId), eq(application.term, term)))
    .get();
}

/** Every application the user has, oldest term first. */
export function applicationsForUser(userId: string): ApplicationRow[] {
  return db
    .select()
    .from(application)
    .where(eq(application.applicantUserId, userId))
    .all()
    .sort((a, b) => termIndex(a.term) - termIndex(b.term));
}

/** The user's most recent application by term, if any. */
export function latestApplication(userId: string): ApplicationRow | undefined {
  return applicationsForUser(userId).at(-1);
}

/*
 * Statuses where the family holds an offer they have not turned down. These
 * are the applications that have agreements to sign and, once signed, a
 * Discord server to join.
 */
const HOLDS_OFFER = new Set<ApplicationRow['status']>(['accepted', 'awaiting_payment', 'enrolled']);

/**
 * The application whose offer the student is acting on: the most recent one
 * holding a live offer, falling back to the most recent application of any
 * kind so callers that check status themselves still get a row.
 *
 * Why "most recent offer" and not CURRENT_TERM_KEY: a winter family signs
 * agreements in late December, before the current term moves to winter, and
 * a fall student who was not offered a winter place must keep reaching their
 * fall agreements while fall is still running.
 */
export function offerApplication(userId: string): ApplicationRow | undefined {
  const all = applicationsForUser(userId);
  for (let i = all.length - 1; i >= 0; i--) {
    if (HOLDS_OFFER.has(all[i]!.status)) return all[i];
  }
  return all.at(-1);
}
