/*
 * Zoom meetings for sections, created through the Ross account.
 *
 * One weekly recurring meeting per section and kind, hosted by the section's
 * mentor (their licensed user on the Ross account). A host cannot run two
 * meetings at once, so a mentor with overlapping sections is reported rather
 * than double-booked.
 *
 * Registration is required. The portal registers each CLEARED student (the
 * same predicate that gates Discord: enrolled, with every agreement signed)
 * and hands out their personal link only behind a login, at /classes. So:
 *   - a forwarded link still carries its student's name;
 *   - attendance reports name students, not "iPad";
 *   - a stranger who finds the registration page is left pending.
 *
 * Our session_occurrence rows are the schedule. Zoom's occurrences are
 * matched to them by start instant; a Zoom date we do not hold (a break, a
 * cancelled week) is deleted from Zoom.
 *
 * Everything here is a diff and safe to re-run.
 */

import { and, asc, eq } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import {
  CURRENT_TERM_KEY,
  PROGRAM_TIMEZONE,
  SESSION_KINDS,
  courseLabel,
  instantToWallClock,
  termByKey,
  type SessionKind,
  type TermKey,
} from '@rp2/shared';
import { db } from '../db/client.js';
import {
  application,
  offer,
  section,
  sectionStaff,
  sessionOccurrence,
  user,
  zoomAccount,
  zoomJoinClick,
  zoomMeeting,
  zoomRegistrant,
} from '../db/schema.js';
import {
  addRegistrant,
  createMeeting,
  deleteOccurrence,
  getMeeting,
  getUserByEmail,
} from '../integrations/zoom/index.js';
import { isCleared } from './agreements.js';
import { studentNamesFor } from './names.js';

const now = (): number => Math.floor(Date.now() / 1000);

/** Students may click Join from this long before a session starts. */
export const JOIN_OPENS_MINUTES = 15;

/**
 * Winter waits in a waiting room until the host admits them. Registration
 * already keeps strangers out; the waiting room is the second lock, and
 * "Admit all" is one click for a mentor.
 */
const WAITING_ROOM = true;

/** Minutes each kind runs. Winter does not say how long office hours are. */
export function durationFor(term: TermKey, kind: SessionKind): number {
  const t = termByKey(term);
  return kind === 'problem_session' ? t.problemSessionMinutes : (t.officeHoursMinutes ?? 90);
}

const KIND_LABEL: Record<SessionKind, string> = {
  problem_session: 'Problem session',
  office_hours: 'Office hours',
};

export type ProvisionReport = {
  actions: string[];
  problems: string[];
};

type Host = { zoomUserId: string; email: string };

/** The section's mentor as a licensed Zoom user, or why there is none. */
async function hostFor(sectionId: string): Promise<Host | string> {
  const mentor = db
    .select({ userId: sectionStaff.userId, email: user.email })
    .from(sectionStaff)
    .innerJoin(user, eq(user.id, sectionStaff.userId))
    .where(and(eq(sectionStaff.sectionId, sectionId), eq(sectionStaff.role, 'mentor')))
    .get();
  if (!mentor) return 'no mentor assigned';

  const acct = db.select().from(zoomAccount).where(eq(zoomAccount.userId, mentor.userId)).get();
  const zoomEmail = acct?.zoomEmail ?? mentor.email;
  const zu = await getUserByEmail(zoomEmail);
  if (!zu) return `mentor's Zoom address ${zoomEmail} is not on the Ross Zoom account`;
  if (zu.status !== 'active') return `mentor ${zoomEmail} has not accepted the Ross Zoom invitation yet (${zu.status})`;
  if (zu.type !== 2) return `mentor's Zoom user ${zoomEmail} is not licensed`;

  if (acct && acct.zoomUserId !== zu.id) {
    db.update(zoomAccount)
      .set({ zoomUserId: zu.id, lastSyncAt: now(), lastSyncError: null })
      .where(eq(zoomAccount.userId, mentor.userId))
      .run();
  }
  return { zoomUserId: zu.id, email: zu.email };
}

/** Assistants who can be alternative hosts: licensed users on the account. */
async function alternativeHostsFor(sectionId: string): Promise<{ emails: string[]; skipped: string[] }> {
  const rows = db
    .select({ userId: sectionStaff.userId, email: user.email })
    .from(sectionStaff)
    .innerJoin(user, eq(user.id, sectionStaff.userId))
    .where(and(eq(sectionStaff.sectionId, sectionId), eq(sectionStaff.role, 'assistant')))
    .all();
  const emails: string[] = [];
  const skipped: string[] = [];
  for (const r of rows) {
    const acct = db.select().from(zoomAccount).where(eq(zoomAccount.userId, r.userId)).get();
    const zoomEmail = acct?.zoomEmail ?? r.email;
    const zu = await getUserByEmail(zoomEmail);
    if (zu && zu.type === 2 && zu.status === 'active') emails.push(zu.email);
    else skipped.push(zoomEmail);
  }
  return { emails, skipped };
}

function scheduledOccurrences(sectionId: string, kind: SessionKind) {
  return db
    .select()
    .from(sessionOccurrence)
    .where(and(eq(sessionOccurrence.sectionId, sectionId), eq(sessionOccurrence.kind, kind)))
    .orderBy(asc(sessionOccurrence.startsAt))
    .all();
}

/** Whole weeks from the first date to the last, inclusive. */
function weeksSpanned(firstDate: string, lastDate: string): number {
  const days = (Date.parse(`${lastDate}T00:00:00Z`) - Date.parse(`${firstDate}T00:00:00Z`)) / 86_400_000;
  return Math.round(days / 7) + 1;
}

function hhmm(minuteOfDay: number): string {
  return `${String(Math.floor(minuteOfDay / 60)).padStart(2, '0')}:${String(minuteOfDay % 60).padStart(2, '0')}`;
}

/**
 * Create the meetings the term's sections are missing, align every meeting's
 * dates with our schedule, and register every cleared student.
 */
export async function provisionZoom(opts: { dryRun?: boolean; term?: TermKey } = {}): Promise<ProvisionReport> {
  const dry = opts.dryRun === true;
  const term = opts.term ?? CURRENT_TERM_KEY;
  const actions: string[] = [];
  const problems: string[] = [];

  const sections = db
    .select()
    .from(section)
    .where(eq(section.term, term))
    .all()
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  if (sections.length === 0) problems.push(`no ${term} sections in the database yet (run backfill-sections)`);

  // Host -> weekly busy slots in program wall clock, to refuse double-booking.
  const busy = new Map<string, { label: string; weekday: number; from: number; to: number }[]>();
  for (const m of db.select().from(zoomMeeting).all()) {
    const s = sections.find((x) => x.id === m.sectionId);
    if (!s) continue;
    const slot = slotOf(s, m.kind);
    if (slot) pushBusy(busy, m.hostZoomUserId, { label: `${s.label} ${m.kind}`, ...slot, to: slot.from + m.durationMinutes });
  }

  for (const s of sections) {
    let host: Host | string | null = null;

    for (const kind of SESSION_KINDS) {
      const slot = slotOf(s, kind);
      const label = `${s.label} ${KIND_LABEL[kind].toLowerCase()}`;
      if (!slot) {
        problems.push(`${label}: no meeting time on the section`);
        continue;
      }

      let meeting = db
        .select()
        .from(zoomMeeting)
        .where(and(eq(zoomMeeting.sectionId, s.id), eq(zoomMeeting.kind, kind)))
        .get();

      if (!meeting) {
        const occ = scheduledOccurrences(s.id, kind).filter((o) => o.status === 'scheduled');
        if (occ.length === 0) {
          problems.push(`${label}: no scheduled sessions`);
          continue;
        }
        host ??= await hostFor(s.id);
        if (typeof host === 'string') {
          problems.push(`${label}: ${host}`);
          continue;
        }
        const duration = durationFor(term, kind);
        const clash = (busy.get(host.zoomUserId) ?? []).find(
          (b) => b.weekday === slot.weekday && b.from < slot.from + duration && slot.from < b.to,
        );
        if (clash) {
          problems.push(`${label}: ${host.email} already hosts ${clash.label} at that time`);
          continue;
        }

        const alt = await alternativeHostsFor(s.id);
        for (const e of alt.skipped) problems.push(`${label}: assistant ${e} is not a licensed Zoom user, so cannot be an alternative host`);

        const first = occ[0]!;
        const last = occ[occ.length - 1]!;
        const topic = `ℝℙ² ${courseLabel(s.courseKey) ?? s.courseKey} ${s.number} — ${KIND_LABEL[kind]}`;
        actions.push(
          `create "${topic}" hosted by ${host.email}: ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][slot.weekday]} ${hhmm(slot.from)} ${PROGRAM_TIMEZONE}, ${duration} min, ${first.date} to ${last.date}`,
        );
        pushBusy(busy, host.zoomUserId, { label, weekday: slot.weekday, from: slot.from, to: slot.from + duration });
        if (dry) continue;

        const created = await createMeeting({
          hostUserId: host.zoomUserId,
          topic,
          start: `${first.date}T${hhmm(slot.from)}:00`,
          timeZone: PROGRAM_TIMEZONE,
          durationMinutes: duration,
          zoomWeekday: slot.weekday + 1,
          count: weeksSpanned(first.date, last.date),
          alternativeHosts: alt.emails,
          waitingRoom: WAITING_ROOM,
        });
        const id = nanoid();
        db.insert(zoomMeeting)
          .values({
            id,
            sectionId: s.id,
            kind,
            zoomMeetingId: created.id,
            hostZoomUserId: host.zoomUserId,
            hostEmail: host.email,
            joinUrl: created.joinUrl,
            durationMinutes: duration,
          })
          .run();
        meeting = db.select().from(zoomMeeting).where(eq(zoomMeeting.id, id)).get()!;
      }

      if (dry) continue;
      const align = await alignOccurrences(meeting);
      actions.push(...align.actions.map((a) => `${label}: ${a}`));
      problems.push(...align.problems.map((p) => `${label}: ${p}`));
    }

    // Registration, once per meeting of this section.
    const meetings = db.select().from(zoomMeeting).where(eq(zoomMeeting.sectionId, s.id)).all();
    if (meetings.length === 0) continue;
    for (const appId of clearedStudentsIn(s.label, term)) {
      for (const m of meetings) {
        if (registrantFor(m.id, appId)) continue;
        actions.push(`register ${appId} for ${s.label} ${m.kind}`);
        if (dry) continue;
        try {
          await register(m, appId);
        } catch (err) {
          problems.push(`${s.label} ${m.kind}: registering ${appId} failed: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
  }

  return { actions, problems };
}

function slotOf(s: typeof section.$inferSelect, kind: SessionKind): { weekday: number; from: number } | null {
  const weekday = kind === 'problem_session' ? s.problemWeekday : s.officeWeekday;
  const minute = kind === 'problem_session' ? s.problemMinute : s.officeMinute;
  return weekday === null || minute === null ? null : { weekday, from: minute };
}

function pushBusy(
  busy: Map<string, { label: string; weekday: number; from: number; to: number }[]>,
  host: string,
  slot: { label: string; weekday: number; from: number; to: number },
): void {
  const list = busy.get(host) ?? [];
  list.push(slot);
  busy.set(host, list);
}

/**
 * Match Zoom's occurrences to ours by start instant, record the ids, and
 * delete any Zoom date we do not hold as scheduled (a break, a cancellation).
 */
export async function alignOccurrences(
  meeting: typeof zoomMeeting.$inferSelect,
): Promise<ProvisionReport> {
  const actions: string[] = [];
  const problems: string[] = [];
  const info = await getMeeting(meeting.zoomMeetingId);
  if (!info) {
    problems.push(`Zoom meeting ${meeting.zoomMeetingId} no longer exists`);
    return { actions, problems };
  }
  const ours = scheduledOccurrences(meeting.sectionId, meeting.kind as SessionKind);
  const byStart = new Map(ours.map((o) => [o.startsAt, o]));
  // Zoom keeps listing a deleted date, with status 'deleted'.
  const live = info.occurrences.filter((z) => z.status !== 'deleted');

  for (const z of live) {
    const mine = byStart.get(z.startsAt);
    if (mine && mine.status === 'scheduled') {
      if (mine.zoomOccurrenceId !== z.occurrenceId) {
        db.update(sessionOccurrence)
          .set({ zoomOccurrenceId: z.occurrenceId })
          .where(eq(sessionOccurrence.id, mine.id))
          .run();
      }
      continue;
    }
    const when = instantToWallClock(z.startsAt, PROGRAM_TIMEZONE).date;
    actions.push(`delete Zoom date ${when} (${mine ? 'cancelled' : 'not on our schedule'})`);
    await deleteOccurrence(meeting.zoomMeetingId, z.occurrenceId);
  }

  const zoomStarts = new Set(live.map((z) => z.startsAt));
  for (const o of ours) {
    if (o.status === 'scheduled' && !zoomStarts.has(o.startsAt)) {
      problems.push(`${o.date} is on our schedule but not in the Zoom meeting`);
    }
  }
  return { actions, problems };
}

/* ==================== registration ==================== */

/** Enrolled, fully-signed students placed in a section this term. */
function clearedStudentsIn(label: string, term: TermKey): string[] {
  return db
    .select({ id: application.id })
    .from(application)
    .innerJoin(offer, eq(offer.applicationId, application.id))
    .where(and(eq(application.term, term), eq(application.status, 'enrolled'), eq(offer.section, label)))
    .all()
    .map((r) => r.id)
    .filter((id) => isCleared(id));
}

function registrantFor(meetingId: string, applicationId: string) {
  return db
    .select()
    .from(zoomRegistrant)
    .where(and(eq(zoomRegistrant.meetingId, meetingId), eq(zoomRegistrant.applicationId, applicationId)))
    .get();
}

/** Register one student for one meeting and keep their personal link. */
async function register(
  meeting: typeof zoomMeeting.$inferSelect,
  applicationId: string,
): Promise<typeof zoomRegistrant.$inferSelect> {
  const existing = registrantFor(meeting.id, applicationId);
  if (existing) return existing;

  const student = db
    .select({ email: user.email })
    .from(application)
    .innerJoin(user, eq(user.id, application.applicantUserId))
    .where(eq(application.id, applicationId))
    .get();
  if (!student) throw new Error('no such application');

  const names = studentNamesFor(applicationId);
  const legal = (names.legal ?? '').trim().split(/\s+/);
  const firstName = names.preferred?.trim() || legal[0] || 'Student';
  const lastName = legal.length > 1 ? legal.slice(1).join(' ') : '';

  const r = await addRegistrant(meeting.zoomMeetingId, { email: student.email, firstName, lastName });
  db.insert(zoomRegistrant)
    .values({
      id: nanoid(),
      meetingId: meeting.id,
      applicationId,
      registrantId: r.registrantId,
      joinUrl: r.joinUrl,
      approvedAt: now(),
    })
    .onConflictDoNothing()
    .run();
  return registrantFor(meeting.id, applicationId)!;
}

/* ==================== the student's side ==================== */

export type ClassSession = {
  id: string;
  kind: SessionKind;
  date: string;
  startsAt: number;
  durationMinutes: number;
  status: 'scheduled' | 'cancelled';
  /** True when the Join button should be live now. */
  joinable: boolean;
  /** False until this kind's Zoom meeting exists. */
  hasZoom: boolean;
};

export type ClassesView = {
  term: TermKey;
  section: string | null;
  courseLabel: string | null;
  cleared: boolean;
  sessions: ClassSession[];
};

function placementOf(applicationId: string) {
  return db
    .select({ term: application.term, status: application.status, section: offer.section, courseKey: offer.courseKey })
    .from(application)
    .innerJoin(offer, eq(offer.applicationId, application.id))
    .where(eq(application.id, applicationId))
    .get();
}

function sectionRowFor(term: string, label: string | null) {
  if (!label) return null;
  return db.select().from(section).where(and(eq(section.term, term), eq(section.label, label))).get() ?? null;
}

export function joinWindow(startsAt: number, durationMinutes: number, at: number): boolean {
  return at >= startsAt - JOIN_OPENS_MINUTES * 60 && at < startsAt + durationMinutes * 60;
}

/** The sessions a student has this term, and which are joinable now. */
export function classesFor(applicationId: string, at: number = now()): ClassesView | null {
  const p = placementOf(applicationId);
  if (!p || p.status !== 'enrolled') return null;
  const term = p.term as TermKey;
  const s = sectionRowFor(term, p.section);
  const cleared = isCleared(applicationId);
  if (!s) {
    return { term, section: p.section, courseLabel: courseLabel(p.courseKey), cleared, sessions: [] };
  }
  const meetings = new Map(
    db.select().from(zoomMeeting).where(eq(zoomMeeting.sectionId, s.id)).all().map((m) => [m.kind, m]),
  );
  const sessions = db
    .select()
    .from(sessionOccurrence)
    .where(eq(sessionOccurrence.sectionId, s.id))
    .orderBy(asc(sessionOccurrence.startsAt))
    .all()
    .map((o): ClassSession => {
      const kind = o.kind as SessionKind;
      const m = meetings.get(kind);
      const duration = m?.durationMinutes ?? durationFor(term, kind);
      return {
        id: o.id,
        kind,
        date: o.date,
        startsAt: o.startsAt,
        durationMinutes: duration,
        status: o.status,
        hasZoom: Boolean(m),
        joinable: Boolean(m) && cleared && o.status === 'scheduled' && joinWindow(o.startsAt, duration, at),
      };
    });
  return { term, section: s.label, courseLabel: courseLabel(s.courseKey), cleared, sessions };
}

export class JoinError extends Error {
  constructor(public code: 'not_yours' | 'not_cleared' | 'not_open' | 'no_zoom' | 'cancelled') {
    super(code);
  }
}

/**
 * Where a student's Join click should go, after checking it is their
 * section's session and open now. Registers them on the spot if a reconcile
 * has not yet, and logs the click.
 */
export async function joinUrlFor(applicationId: string, occurrenceId: string, at: number = now()): Promise<string> {
  const p = placementOf(applicationId);
  const occ = db.select().from(sessionOccurrence).where(eq(sessionOccurrence.id, occurrenceId)).get();
  const s = p ? sectionRowFor(p.term, p.section) : null;
  if (!p || p.status !== 'enrolled' || !occ || !s || occ.sectionId !== s.id) throw new JoinError('not_yours');
  if (!isCleared(applicationId)) throw new JoinError('not_cleared');
  if (occ.status !== 'scheduled') throw new JoinError('cancelled');

  const meeting = db
    .select()
    .from(zoomMeeting)
    .where(and(eq(zoomMeeting.sectionId, s.id), eq(zoomMeeting.kind, occ.kind)))
    .get();
  if (!meeting) throw new JoinError('no_zoom');
  if (!joinWindow(occ.startsAt, meeting.durationMinutes, at)) throw new JoinError('not_open');

  const reg = await register(meeting, applicationId);
  db.insert(zoomJoinClick).values({ id: nanoid(), applicationId, occurrenceId, clickedAt: at }).run();
  return reg.joinUrl;
}

/** Staff-facing links for a section's meetings. */
export function meetingsForSection(sectionId: string): { kind: SessionKind; joinUrl: string; hostEmail: string }[] {
  return db
    .select()
    .from(zoomMeeting)
    .where(eq(zoomMeeting.sectionId, sectionId))
    .all()
    .map((m) => ({ kind: m.kind as SessionKind, joinUrl: m.joinUrl, hostEmail: m.hostEmail }));
}
