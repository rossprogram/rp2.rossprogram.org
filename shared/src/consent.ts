/*
 * Marketing email consent (GDPR).
 *
 * Separate from everything else on the application: optional, never
 * preticked, never bundled with the agreements, and never a condition of
 * applying. Application email (decisions, reminders, guardian requests) is
 * not marketing and needs none of this.
 *
 * What was agreed to is recorded as a wording VERSION. Change any text below
 * and you must add a new version rather than edit an old one: the record
 * says "they ticked student-v1", and student-v1 has to keep meaning the
 * words they saw. consent.test.ts pins each version's text.
 */

export const MARKETING_WORDING = {
  /** The student's own box, on the final page above Submit. */
  student: {
    version: 'student-v1',
    text: 'Yes, I’d like RP2 to email me about future programs, courses and events. I can unsubscribe at any time.',
  },
  /** Every guardian's own box, on the sign-off page, whatever the student's age. */
  guardian: {
    version: 'guardian-v1',
    text: 'Yes, I’d like RP2 to email me about future programs, courses and events for my child. I can unsubscribe at any time.',
  },
  /** Shown to the guardian only when an under-16 student ticked their box. */
  guardianAuthorizesStudent: {
    version: 'guardian-authorizes-student-v1',
    text: 'I also agree to RP2 emailing my child about future programs.',
  },
} as const;

export type MarketingWordingKey = keyof typeof MARKETING_WORDING;

/**
 * Under GDPR Article 8, a child's consent needs a parent's authorization
 * below an age each country sets between 13 and 16. Germany keeps 16, so 16
 * everywhere is the simplest safe rule.
 */
export const MARKETING_SELF_CONSENT_AGE = 16;

export type ConsentEventKind = 'opt_in' | 'guardian_authorized' | 'withdraw';

/** The fields of a stored event that decide the current state. */
export type ConsentEventLite = {
  kind: ConsentEventKind;
  /** Unix seconds. */
  at: number;
};

export type StudentMarketingState =
  /** Never opted in, or withdrew. */
  | 'not_subscribed'
  /** Opted in under 16; waiting on a guardian's authorization. */
  | 'awaiting_guardian'
  | 'subscribed';

/** Whole years old at unix time `at`, or null for an unreadable date. */
export function ageAt(dobIso: string, at: number): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dobIso);
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const now = new Date(at * 1000);
  let age = now.getUTCFullYear() - y;
  const cm = now.getUTCMonth() + 1;
  const cd = now.getUTCDate();
  if (cm < mo || (cm === mo && cd < d)) age--;
  return age;
}

function latestOf(events: readonly ConsentEventLite[], kinds: readonly ConsentEventKind[]) {
  let best: ConsentEventLite | null = null;
  for (const e of events) {
    if (kinds.includes(e.kind) && (best === null || e.at >= best.at)) best = e;
  }
  return best;
}

/**
 * A student's marketing state from their events (any order).
 *
 * The opt-in counts only if they were 16 or over when they gave it, or a
 * guardian authorized it afterwards. Turning 16 later does not make an
 * unauthorized opt-in valid: it was not valid consent when given. An unknown
 * date of birth is treated as under 16.
 */
export function studentMarketingState(
  events: readonly ConsentEventLite[],
  dob: string | null,
): StudentMarketingState {
  const last = latestOf(events, ['opt_in', 'withdraw']);
  if (!last || last.kind === 'withdraw') return 'not_subscribed';
  const age = dob ? ageAt(dob, last.at) : null;
  if (age !== null && age >= MARKETING_SELF_CONSENT_AGE) return 'subscribed';
  const authorized = events.some((e) => e.kind === 'guardian_authorized' && e.at >= last.at);
  return authorized ? 'subscribed' : 'awaiting_guardian';
}

/** A guardian's own marketing state: their latest opt-in or withdrawal. */
export function guardianMarketingSubscribed(events: readonly ConsentEventLite[]): boolean {
  return latestOf(events, ['opt_in', 'withdraw'])?.kind === 'opt_in';
}
