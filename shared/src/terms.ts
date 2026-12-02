/*
 * Terms: the one place that knows there is more than one.
 *
 * Until Winter 2027 the system had a single term, and a great deal assumed it:
 * one application per user, one tuition figure, one set of dates. Every
 * application row now carries a `term`, and anything that asks "which
 * application?" or "which students?" has to say which term it means.
 *
 * Two different questions, so two different constants:
 *
 *   CURRENT_TERM_KEY      the term in class. Discord roles, mentor rosters,
 *                         surveys, agreement chase lists and Zoom all work on
 *                         this one. Fall students stay enrolled in fall-2026
 *                         forever, so "status = 'enrolled'" alone now means
 *                         "enrolled in some term" and must always be paired
 *                         with a term.
 *
 *   APPLICATION_TERM_KEY  the term families are applying to. New applications
 *                         are created in it, and the offer spreadsheet
 *                         defaults to it.
 *
 * They differ while one term is running and the next is recruiting. Moving
 * CURRENT_TERM_KEY forward is a deliberate act, not a date check: it is the
 * moment Discord sync starts treating the old term's students as former
 * students, and that should happen when someone decides it should.
 */

export const TERM_KEYS = ['fall-2026', 'winter-2027'] as const;
export type TermKey = (typeof TERM_KEYS)[number];

export type Term = {
  key: TermKey;
  /** 'Fall 2026' */
  label: string;
  /** First and last day of classes, 'YYYY-MM-DD' in PROGRAM_TIMEZONE. */
  start: string;
  end: string;
  /** Weeks with no sessions. Inclusive plain dates. */
  breaks: readonly { from: string; to: string; reason: string }[];
  /** Full tuition before aid, integer cents. */
  tuitionCents: number;
  /** Last day applications are accepted, 'YYYY-MM-DD' in PROGRAM_TIMEZONE. */
  applicationsClose: string | null;
  /** Weekly meeting lengths, for copy. Null when not yet decided. */
  problemSessionMinutes: number;
  officeHoursMinutes: number | null;
  /** Every-other-week group oral quiz, if the term has one. */
  oralQuiz: { minutes: number; count: number } | null;
};

export const TERMS: readonly Term[] = [
  {
    key: 'fall-2026',
    label: 'Fall 2026',
    start: '2026-09-27', // Sunday
    end: '2026-12-12', // Saturday
    breaks: [{ from: '2026-11-23', to: '2026-11-29', reason: 'US Thanksgiving' }],
    tuitionCents: 150_000,
    applicationsClose: null,
    problemSessionMinutes: 90,
    officeHoursMinutes: 90,
    oralQuiz: null,
  },
  {
    key: 'winter-2027',
    label: 'Winter 2027',
    start: '2027-01-03', // Sunday
    end: '2027-03-13', // Saturday
    breaks: [],
    tuitionCents: 225_000,
    applicationsClose: '2026-12-14',
    problemSessionMinutes: 120,
    // The spec says "one office hours session" and gives no length.
    officeHoursMinutes: null,
    oralQuiz: { minutes: 30, count: 5 },
  },
];

/** The term in class. See the comment at the top before changing it. */
export const CURRENT_TERM_KEY: TermKey = 'fall-2026';

/** The term new applications are for. */
export const APPLICATION_TERM_KEY: TermKey = 'winter-2027';

export function isTermKey(v: unknown): v is TermKey {
  return typeof v === 'string' && (TERM_KEYS as readonly string[]).includes(v);
}

export function termByKey(key: TermKey): Term {
  const t = TERMS.find((x) => x.key === key);
  // Unreachable while TermKey and TERMS agree; a test guards that they do.
  if (!t) throw new Error(`unknown term ${key}`);
  return t;
}

/**
 * Tuition for a term. A term key read from the database is a plain string,
 * so this accepts one and falls back to the first term's figure — which is
 * what every row predating the `term` column was charged.
 */
export function tuitionCentsFor(key: string): number {
  return (TERMS.find((t) => t.key === key) ?? TERMS[0]!).tuitionCents;
}

/** Chronological position, for "most recent application" ordering. */
export function termIndex(key: string): number {
  const i = TERMS.findIndex((t) => t.key === key);
  return i === -1 ? -1 : i;
}

export function termLabel(key: string): string {
  return TERMS.find((t) => t.key === key)?.label ?? key;
}
