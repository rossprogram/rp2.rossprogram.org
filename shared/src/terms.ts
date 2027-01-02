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
  /**
   * First day ('YYYY-MM-DD', PROGRAM_TIMEZONE) that this term's students can
   * join Discord or be given its roles. Null means no wait. Holding it back
   * lets offers go out and tuition be paid without anyone being roled into a
   * section before its channels are ready.
   */
  discordOpens: string | null;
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
    discordOpens: null,
  },
  {
    key: 'winter-2027',
    label: 'Winter 2027',
    start: '2027-01-03', // Sunday
    end: '2027-03-13', // Saturday
    breaks: [],
    tuitionCents: 225_000,
    // Originally Dec 14; reopened on Dec 24 and extended to Dec 27.
    applicationsClose: '2026-12-27',
    problemSessionMinutes: 120,
    // The spec gave no length; the published section schedule (Jan 1 2027)
    // has every office hour at two hours.
    officeHoursMinutes: 120,
    oralQuiz: { minutes: 30, count: 5 },
    discordOpens: '2027-01-01', // Moved to Jan 2 and back to Jan 1 on Dec 31, once roles and channels were ready.
  },
];

/** The term in class. See the comment at the top before changing it. */
export const CURRENT_TERM_KEY: TermKey = 'winter-2027';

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

/* ==================== the application window ==================== */

/**
 * Flipped to true by hand when the Winter 2027 application goes live. Until
 * then the site describes the round as opening soon. Closing is automatic:
 * see applicationWindow().
 */
export const APPLICATIONS_LAUNCHED = true;

export type ApplicationWindow = 'not_yet_open' | 'open' | 'closed';

/** Today as 'YYYY-MM-DD' in the program's time zone (America/New_York). */
export function todayInProgramTimeZone(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/New_York',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/**
 * Whether APPLICATION_TERM_KEY is taking applications right now.
 *
 * A function, not a constant, so a server that has been up for a week still
 * closes the round at the end of the deadline day, New York time. The
 * deadline is a calendar day, compared as a string, as offer deadlines are.
 */
export function applicationWindow(now: Date = new Date()): ApplicationWindow {
  const close = termByKey(APPLICATION_TERM_KEY).applicationsClose;
  if (close !== null && todayInProgramTimeZone(now) > close) return 'closed';
  return APPLICATIONS_LAUNCHED ? 'open' : 'not_yet_open';
}

export function applicationsOpen(now: Date = new Date()): boolean {
  return applicationWindow(now) === 'open';
}

/* ==================== copy ==================== */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** 'YYYY-MM-DD' as "January 3, 2027". */
export function formatLongDate(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  return `${MONTHS[(m ?? 1) - 1]} ${d}, ${y}`;
}

/** "January 3 – March 13, 2027", or with both years when they differ. */
export function formatTermDates(key: string): string {
  const t = TERMS.find((x) => x.key === key) ?? TERMS[0]!;
  const [sy, sm, sd] = t.start.split('-').map(Number);
  const [ey] = t.end.split('-').map(Number);
  const start = sy === ey ? `${MONTHS[(sm ?? 1) - 1]} ${sd}` : formatLongDate(t.start);
  return `${start} – ${formatLongDate(t.end)}`;
}

/**
 * The weekly commitment in one sentence, e.g. "Each week has one 2-hour
 * problem session and one office hours session. Every other week there's
 * also a 30-minute group oral quiz (5 in total)."
 */
export function termFormatSentence(key: string): string {
  const t = TERMS.find((x) => x.key === key) ?? TERMS[0]!;
  const hours = t.problemSessionMinutes / 60;
  const length = Number.isInteger(hours) ? `${hours}-hour` : `${t.problemSessionMinutes}-minute`;
  const officeHours = t.officeHoursMinutes ? t.officeHoursMinutes / 60 : null;
  const office = !t.officeHoursMinutes
    ? 'one office hours session'
    : Number.isInteger(officeHours)
      ? `one ${officeHours}-hour office hours session`
      : `one ${t.officeHoursMinutes}-minute office hours session`;
  const base = `Each week has one ${length} problem session and ${office}.`;
  return t.oralQuiz
    ? `${base} Every other week there’s also a ${t.oralQuiz.minutes}-minute group oral quiz (${t.oralQuiz.count} in total).`
    : base;
}

/** "Fall 2026 ran ten weeks…"-style length: whole weeks from start to end. */
export function termWeeks(key: string): number {
  const t = TERMS.find((x) => x.key === key) ?? TERMS[0]!;
  const days = (Date.parse(`${t.end}T00:00:00Z`) - Date.parse(`${t.start}T00:00:00Z`)) / 86_400_000;
  return Math.round((days + 1) / 7) - t.breaks.length;
}

/**
 * Whether students of `term` may join Discord and be given roles yet. Read
 * per call, like applicationWindow(), so it opens on the day without a
 * deploy.
 */
export function discordOpenFor(term: string, now: Date = new Date()): boolean {
  const opens = TERMS.find((t) => t.key === term)?.discordOpens ?? null;
  return opens === null || todayInProgramTimeZone(now) >= opens;
}

/** The day `term`'s Discord opens, if that is still in the future. */
export function discordOpensOn(term: string, now: Date = new Date()): string | null {
  const opens = TERMS.find((t) => t.key === term)?.discordOpens ?? null;
  return opens !== null && todayInProgramTimeZone(now) < opens ? opens : null;
}
