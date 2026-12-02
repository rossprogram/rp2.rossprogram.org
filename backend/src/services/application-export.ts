/*
 * The applications export: one row per application, every status.
 *
 * Shared by the admin panel's "Export all applications" button and the
 * export-applications CLI, so the two can never disagree.
 *
 * COLUMN ORDER IS A CONTRACT. The review and placement spreadsheets are built
 * on the Fall 2026 layout, so FALL_2026_COLUMNS is frozen exactly as that
 * export produced it, and every later column is appended after it. Before,
 * the question columns were generated from QUESTIONS in declaration order,
 * so adding a question anywhere in the form would have shifted every column
 * after it. application-export.test.ts pins the prefix.
 *
 * Every cell goes through csvGuard: names and essays are typed by
 * applicants, and a cell starting with = is a live formula in Excel.
 */

import { and, eq, inArray } from 'drizzle-orm';
import { utils, write } from 'xlsx';
import {
  ESSAY_CHOICES_KEY,
  QUESTIONS,
  availabilityHours,
  csvGuard,
  instantToWallClock,
  isValidTimeZone,
  questionByKey,
  readEssayChoices,
  termByKey,
  wallClockToInstant,
  addDays,
  isTermKey,
  termIndex,
  type Question,
  type TermKey,
} from '@rp2/shared';
import { db } from '../db/client.js';
import {
  application,
  applicationAvailability,
  applicationCoursePreference,
  applicationFile,
  applicationResponse,
  marketingConsentEvent,
  user,
} from '../db/schema.js';
import { guardiansForApplications } from '../db/queries/guardians.js';
import { guardianSubscribed, studentState } from './marketing.js';

/** The question keys of the Fall 2026 form, in the order its export used. */
const FALL_2026_QUESTION_KEYS = [
  'student_legal_name',
  'student_preferred_name',
  'student_email',
  'student_grade_level',
  'student_school',
  'student_location',
  'student_timezone',
  'prior_ross_applied',
  'prior_ross_attended',
  'about_yourself',
  'transcript',
  'availability',
  'guardian_name',
  'guardian_email',
  'guardian_relationship',
  'course_preferences',
  'first_choice_reason',
  'proof_experience',
  'past_math_experiences',
  'math_stuck_story',
  'idea_shift',
  'when_lost',
  'collaboration',
  'participation_style',
  'participation_style_explanation',
  'aid_level',
  'student_signature',
] as const;

export const FALL_2026_COLUMNS: readonly string[] = [
  'app_id',
  'status',
  'submitted_at_utc',
  'guardian_submitted_at_utc',
  'updated_at_utc',
  'applicant_email',
  'guardian_link_email',
  'guardian_link_accepted',
  ...FALL_2026_QUESTION_KEYS,
  'availability_pretty',
  'course_preferences_pretty',
  'files',
  'file_storage_keys',
];

/** Questions added since Fall 2026, in form order. New questions land here automatically. */
const NEW_QUESTIONS: readonly Question[] = QUESTIONS.filter(
  (q) => !(FALL_2026_QUESTION_KEYS as readonly string[]).includes(q.key),
);
const REUSABLE_KEYS = QUESTIONS.filter((q) => q.reusable).map((q) => q.key);

/** Appended after FALL_2026_COLUMNS. Add new columns at the END of this list. */
export const APPENDED_COLUMNS: readonly string[] = [
  'term',
  'applicant_type',
  'previous_application_ids',
  'previous_courses_completed',
  ...NEW_QUESTIONS.map((q) => q.key),
  ...REUSABLE_KEYS.flatMap((k) => [`${k}_reused`, `${k}_source_application_id`]),
  'availability_hours_total',
  'availability_utc',
  'marketing_consent',
  'marketing_consent_at_utc',
  'marketing_consent_wording_version',
  'marketing_consent_given_by',
  'guardian_authorized_student_consent',
  'guardian_marketing_consent',
  'guardian_marketing_consent_at_utc',
  'guardian_marketing_consent_wording_version',
  'financial_aid_documents_reused',
  'financial_aid_documents_reused_from',
];

export const EXPORT_COLUMNS: readonly string[] = [...FALL_2026_COLUMNS, ...APPENDED_COLUMNS];

/* -------- formatting -------- */

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function isoUtc(unix: number | null | undefined): string {
  return unix ? new Date(unix * 1000).toISOString() : '';
}

function hhmm(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

type Slot = { weekday: number; startMin: number; endMin: number };

function formatAvailability(rows: readonly Slot[]): string {
  return [...rows]
    .sort((a, b) => a.weekday - b.weekday || a.startMin - b.startMin)
    .map((r) => `${WEEKDAYS[r.weekday]} ${hhmm(r.startMin)}-${hhmm(r.endMin)}`)
    .join('; ');
}

/**
 * Availability converted to UTC, for placement across time zones. Stored
 * times stay in the applicant's local wall clock (decided Dec 1); this
 * resolves them against the first week of the application's term, which is
 * exact for Winter 2027 since no clock change falls inside it.
 */
export function availabilityUtc(rows: readonly Slot[], timeZone: string | null, term: string): string {
  if (rows.length === 0) return '';
  if (!timeZone || !isValidTimeZone(timeZone)) return 'unknown time zone';
  const sunday = termByKey(isTermKey(term) ? term : 'fall-2026').start;
  return [...rows]
    .sort((a, b) => a.weekday - b.weekday || a.startMin - b.startMin)
    .map((r) => {
      const date = addDays(sunday, r.weekday);
      const start = wallClockToInstant(date, r.startMin, timeZone);
      const end = start + (r.endMin - r.startMin) * 60;
      const s = instantToWallClock(start, 'UTC');
      const e = instantToWallClock(end, 'UTC');
      // Same UTC day: "Mon 18:00-20:00". Ending exactly at midnight: "-24:00".
      // Running into the next day: "Sun 23:00-Mon 01:00".
      const endLabel =
        e.weekday === s.weekday
          ? hhmm(e.minuteOfDay)
          : e.minuteOfDay === 0 && e.weekday === (s.weekday + 1) % 7
            ? '24:00'
            : `${WEEKDAYS[e.weekday]} ${hhmm(e.minuteOfDay)}`;
      return `${WEEKDAYS[s.weekday]} ${hhmm(s.minuteOfDay)}-${endLabel}`;
    })
    .join('; ');
}

function stringifyAnswer(q: Question | undefined, raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  if (typeof raw === 'string') {
    if (q && 'options' in q && raw) {
      const opt = q.options.find((o) => o.value === raw);
      if (opt) return `${raw} (${opt.label})`;
    }
    return raw;
  }
  if (typeof raw === 'number' || typeof raw === 'boolean') return String(raw);
  if (Array.isArray(raw) && (q?.type === 'ranked' || q?.type === 'multi_select')) {
    return raw.filter((v) => typeof v === 'string').join(', ');
  }
  return JSON.stringify(raw);
}

function parse(v: string): unknown {
  try {
    return JSON.parse(v);
  } catch {
    return v;
  }
}

function jsonList(raw: string | null): unknown[] {
  if (!raw) return [];
  const v = parse(raw);
  return Array.isArray(v) ? v : [];
}

/* -------- rows -------- */

export type ExportOptions = { term?: TermKey | undefined };

export function applicationExportRows(opts: ExportOptions = {}): Record<string, string>[] {
  const apps = db
    .select({
      id: application.id,
      term: application.term,
      applicantType: application.applicantType,
      previousApplicationIds: application.previousApplicationIds,
      previousCoursesCompleted: application.previousCoursesCompleted,
      applicantUserId: application.applicantUserId,
      status: application.status,
      updatedAt: application.updatedAt,
      submittedAt: application.submittedAt,
      guardianSubmittedAt: application.guardianSubmittedAt,
      applicantEmail: user.email,
    })
    .from(application)
    .innerJoin(user, eq(user.id, application.applicantUserId))
    // Every status, drafts and awaiting_guardian included. Leaving
    // awaiting_guardian out is how last term's export lost 8 rows.
    .where(opts.term ? eq(application.term, opts.term) : undefined)
    .all()
        // Submitted first, oldest first; unsubmitted drafts last.
    .sort((a, b) => (a.submittedAt ?? Number.MAX_SAFE_INTEGER) - (b.submittedAt ?? Number.MAX_SAFE_INTEGER));
  if (apps.length === 0) return [];

  const ids = apps.map((a) => a.id);
  const responses = new Map<string, Record<string, unknown>>();
  for (const r of db
    .select()
    .from(applicationResponse)
    .where(inArray(applicationResponse.applicationId, ids))
    .all()) {
    const m = responses.get(r.applicationId) ?? {};
    m[r.questionKey] = parse(r.value);
    responses.set(r.applicationId, m);
  }
  const group = <T extends { applicationId: string }>(rows: T[]) => {
    const m = new Map<string, T[]>();
    for (const r of rows) m.set(r.applicationId, [...(m.get(r.applicationId) ?? []), r]);
    return m;
  };
  const availability = group(
    db.select().from(applicationAvailability).where(inArray(applicationAvailability.applicationId, ids)).all(),
  );
  const prefs = group(
    db
      .select()
      .from(applicationCoursePreference)
      .where(inArray(applicationCoursePreference.applicationId, ids))
      .all(),
  );
  const files = group(
    db.select().from(applicationFile).where(inArray(applicationFile.applicationId, ids)).all(),
  );
  const guardians = guardiansForApplications(ids);

  return apps.map((app) => {
    const resp = responses.get(app.id) ?? {};
    const slots = availability.get(app.id) ?? [];
    const appFiles = files.get(app.id) ?? [];
    const g = guardians.get(app.id);
    const row: Record<string, string> = {
      app_id: app.id,
      status: app.status,
      submitted_at_utc: isoUtc(app.submittedAt),
      guardian_submitted_at_utc: isoUtc(app.guardianSubmittedAt),
      updated_at_utc: isoUtc(app.updatedAt),
      applicant_email: app.applicantEmail,
      guardian_link_email: g?.email ?? '',
      guardian_link_accepted: g?.acceptedAt ? 'yes' : 'no',
    };
    for (const key of FALL_2026_QUESTION_KEYS) row[key] = stringifyAnswer(questionByKey(key), resp[key]);
    row.availability_pretty = formatAvailability(slots);
    row.course_preferences_pretty = [...(prefs.get(app.id) ?? [])]
      .sort((a, b) => a.rank - b.rank)
      .map((p) => p.courseKey)
      .join(', ');
    row.files = appFiles.map((f) => `${f.kind}:${f.filename} (${f.size}B)`).join('; ');
    row.file_storage_keys = appFiles.map((f) => `${f.kind}:${f.storageKey}`).join(' | ');

    // ---- appended ----
    row.term = app.term;
    row.applicant_type = app.applicantType ?? '';
    row.previous_application_ids = jsonList(app.previousApplicationIds).join('; ');
    row.previous_courses_completed = jsonList(app.previousCoursesCompleted)
      .map((c) => {
        const cc = c as { courseKey?: string; term?: string };
        return `${cc.courseKey ?? ''} (${cc.term ?? ''})`;
      })
      .join('; ');
    for (const q of NEW_QUESTIONS) row[q.key] = stringifyAnswer(q, resp[q.key]);
    const choices = readEssayChoices({ [ESSAY_CHOICES_KEY]: resp[ESSAY_CHOICES_KEY] });
    for (const k of REUSABLE_KEYS) {
      const c = choices[k];
      row[`${k}_reused`] = c ? (c.mode === 'keep' ? 'yes' : 'no') : '';
      row[`${k}_source_application_id`] = c?.sourceApplicationId ?? '';
    }
    row.availability_hours_total = String(availabilityHours(slots));
    row.availability_utc = availabilityUtc(
      slots,
      typeof resp.student_timezone === 'string' ? resp.student_timezone : null,
      app.term,
    );
    Object.assign(row, consentColumns(app.applicantUserId, g?.guardianUserId ?? null));
    const reused = appFiles.filter((f) => f.kind === 'aid_doc' && f.reusedFromFileId);
    row.financial_aid_documents_reused = reused.length > 0 ? 'yes' : 'no';
    row.financial_aid_documents_reused_from = reused.map((f) => f.reusedFromFileId).join('; ');

    for (const k of Object.keys(row)) row[k] = csvGuard(row[k]!);
    return row;
  });
}

/** Marketing consent as it stands now, for the student and this application's guardian. */
function consentColumns(studentUserId: string, guardianUserId: string | null): Record<string, string> {
  const latest = (subject: string, kind: 'student' | 'guardian') =>
    db
      .select({
        at: marketingConsentEvent.at,
        version: marketingConsentEvent.wordingVersion,
        givenBy: user.email,
      })
      .from(marketingConsentEvent)
      .innerJoin(user, eq(user.id, marketingConsentEvent.givenByUserId))
      .where(
        and(
          eq(marketingConsentEvent.subjectUserId, subject),
          eq(marketingConsentEvent.subjectKind, kind),
          eq(marketingConsentEvent.kind, 'opt_in'),
        ),
      )
      .all()
      .at(-1);

  const state = studentState(studentUserId);
  const optIn = state === 'not_subscribed' ? undefined : latest(studentUserId, 'student');
  const gSubscribed = guardianUserId ? guardianSubscribed(guardianUserId) : false;
  const gOptIn = gSubscribed && guardianUserId ? latest(guardianUserId, 'guardian') : undefined;
  // yes: a guardian authorized this opt-in (under 16). no: still waiting on
  // one. not needed: they were 16 or over when they opted in.
  const authorized =
    state === 'awaiting_guardian'
      ? 'no'
      : state === 'subscribed' && optIn
        ? authorizedAfter(studentUserId, optIn.at)
          ? 'yes'
          : 'not needed'
        : '';
  return {
    // subscribed | awaiting_guardian | not_subscribed
    marketing_consent: state,
    marketing_consent_at_utc: isoUtc(optIn?.at),
    marketing_consent_wording_version: optIn?.version ?? '',
    marketing_consent_given_by: optIn?.givenBy ?? '',
    guardian_authorized_student_consent: authorized,
    guardian_marketing_consent: gSubscribed ? 'yes' : 'no',
    guardian_marketing_consent_at_utc: isoUtc(gOptIn?.at),
    guardian_marketing_consent_wording_version: gOptIn?.version ?? '',
  };
}

/** Whether a guardian authorized the student's opt-in given at `optInAt`. */
function authorizedAfter(studentUserId: string, optInAt: number): boolean {
  return db
    .select({ at: marketingConsentEvent.at })
    .from(marketingConsentEvent)
    .where(
      and(
        eq(marketingConsentEvent.subjectUserId, studentUserId),
        eq(marketingConsentEvent.kind, 'guardian_authorized'),
      ),
    )
    .all()
    .some((e) => e.at >= optInAt);
}

export function buildApplicationExport(format: 'csv' | 'xlsx', opts: ExportOptions = {}): Buffer {
  const sheet = utils.json_to_sheet(applicationExportRows(opts), { header: [...EXPORT_COLUMNS] });
  sheet['!cols'] = EXPORT_COLUMNS.map((h) => ({ wch: Math.min(60, Math.max(12, h.length + 2)) }));
  const wb = utils.book_new();
  utils.book_append_sheet(wb, sheet, 'Applications');
  return Buffer.from(write(wb, { type: 'buffer', bookType: format }) as Uint8Array);
}

/* ==================== the marketing list ==================== */

export const MARKETING_COLUMNS = [
  'kind',
  'email',
  'name',
  'opted_in_at_utc',
  'wording_version',
  'guardian_authorized',
] as const;

/**
 * Everyone it is lawful to send marketing email to right now: students whose
 * consent is active (for an under-16, only once a guardian authorized it) and
 * guardians who opted in. `kind` says which. Nobody awaiting a guardian, and
 * nobody who withdrew, is on it.
 */
export function marketingListRows(): Record<(typeof MARKETING_COLUMNS)[number], string>[] {
  const subjects = db
    .selectDistinct({
      userId: marketingConsentEvent.subjectUserId,
      kind: marketingConsentEvent.subjectKind,
    })
    .from(marketingConsentEvent)
    .all();

  const lastOptIn = (userId: string, kind: 'student' | 'guardian') =>
    db
      .select({ at: marketingConsentEvent.at, version: marketingConsentEvent.wordingVersion })
      .from(marketingConsentEvent)
      .where(
        and(
          eq(marketingConsentEvent.subjectUserId, userId),
          eq(marketingConsentEvent.subjectKind, kind),
          eq(marketingConsentEvent.kind, 'opt_in'),
        ),
      )
      .all()
      .at(-1);

  /** The name on the person's most recent application, as student or as guardian. */
  const nameFor = (userId: string, kind: 'student' | 'guardian'): string => {
    const key = kind === 'student' ? 'student_legal_name' : 'guardian_name';
    const apps = db
      .select({ id: application.id, term: application.term })
      .from(application)
      .where(kind === 'student' ? eq(application.applicantUserId, userId) : eq(application.guardianUserId, userId))
      .all();
    for (const a of apps.sort((x, y) => termIndex(y.term) - termIndex(x.term))) {
      const r = db
        .select({ value: applicationResponse.value })
        .from(applicationResponse)
        .where(and(eq(applicationResponse.applicationId, a.id), eq(applicationResponse.questionKey, key)))
        .get();
      const v = r ? parse(r.value) : null;
      if (typeof v === 'string' && v.trim()) return v;
    }
    return '';
  };

  const rows: Record<(typeof MARKETING_COLUMNS)[number], string>[] = [];
  for (const s of subjects) {
    const active =
      s.kind === 'student' ? studentState(s.userId) === 'subscribed' : guardianSubscribed(s.userId);
    if (!active) continue;
    const email = db.select({ email: user.email }).from(user).where(eq(user.id, s.userId)).get()?.email;
    if (!email) continue;
    const opt = lastOptIn(s.userId, s.kind);
    rows.push({
      kind: s.kind,
      email,
      name: nameFor(s.userId, s.kind),
      opted_in_at_utc: isoUtc(opt?.at),
      wording_version: opt?.version ?? '',
      guardian_authorized:
        s.kind === 'student' ? (opt && authorizedAfter(s.userId, opt.at) ? 'yes' : 'not needed') : '',
    });
  }
  rows.sort((a, b) => a.kind.localeCompare(b.kind) || a.email.localeCompare(b.email));
  return rows.map((r) => {
    const out = { ...r };
    for (const k of MARKETING_COLUMNS) out[k] = csvGuard(out[k]);
    return out;
  });
}

export function buildMarketingExport(format: 'csv' | 'xlsx'): Buffer {
  const sheet = utils.json_to_sheet(marketingListRows(), { header: [...MARKETING_COLUMNS] });
  const wb = utils.book_new();
  utils.book_append_sheet(wb, sheet, 'Marketing list');
  return Buffer.from(write(wb, { type: 'buffer', bookType: format }) as Uint8Array);
}
