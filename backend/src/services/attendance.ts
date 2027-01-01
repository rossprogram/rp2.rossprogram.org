/*
 * Attendance, from Zoom's participant reports.
 *
 * After a session ends, its Zoom instance(s) are found among the meeting's
 * past instances by start time, and the participant report is stored against
 * our session_occurrence. Students are matched by their Zoom registrant id
 * (every student joins through their personal link), then by email; anyone
 * else is kept by the name they gave Zoom.
 *
 * Zoom's report settles over the first hours after a meeting, so an
 * occurrence is pulled again every couple of hours until it has been over
 * for half a day, then left alone. A session the host never started is recorded as pulled with no
 * instance: "not held", which is different from "everyone absent".
 *
 * Join clicks (zoom_join_click) are shown beside this. They are not
 * attendance, but "clicked Join, never appeared" is a family worth calling.
 */

import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { nanoid } from 'nanoid';
import { CURRENT_TERM_KEY, courseLabel, type SessionKind, type TermKey } from '@rp2/shared';
import { db } from '../db/client.js';
import {
  application,
  offer,
  section,
  sessionOccurrence,
  user,
  zoomAttendance,
  zoomJoinClick,
  zoomMeeting,
  zoomRegistrant,
} from '../db/schema.js';
import { listParticipants, listPastInstances, type PastInstance } from '../integrations/zoom/index.js';
import { isCleared } from './agreements.js';
import { studentNamesForMany } from './names.js';

const now = (): number => Math.floor(Date.now() / 1000);

/** Zoom's report is not ready the moment a meeting ends. */
const REPORT_DELAY_SECONDS = 30 * 60;
/** After this long past the end, a pulled occurrence is final. */
const SETTLED_SECONDS = 12 * 60 * 60;
/** Until then, pull it again at most this often (the timer runs more often). */
const REPULL_SECONDS = 2 * 60 * 60;
/** A host may start a little early or quite late; both count as that session. */
const EARLY_START_SECONDS = 60 * 60;

/** Present means in the room for at least half the scheduled time. */
export const PRESENT_FRACTION = 0.5;

export type PullReport = { pulled: number; notHeld: number; problems: string[] };

/**
 * Pull every occurrence that has ended and is not yet settled. Safe to run
 * as often as you like; each occurrence's rows are replaced, not appended.
 */
export async function pullAttendance(
  opts: { term?: TermKey | undefined; at?: number; force?: boolean } = {},
): Promise<PullReport> {
  const at = opts.at ?? now();
  const term = opts.term ?? CURRENT_TERM_KEY;
  const report: PullReport = { pulled: 0, notHeld: 0, problems: [] };

  const meetings = db
    .select({ m: zoomMeeting, label: section.label })
    .from(zoomMeeting)
    .innerJoin(section, eq(section.id, zoomMeeting.sectionId))
    .where(eq(section.term, term))
    .all();

  for (const { m, label } of meetings) {
    const due = db
      .select()
      .from(sessionOccurrence)
      .where(
        and(
          eq(sessionOccurrence.sectionId, m.sectionId),
          eq(sessionOccurrence.kind, m.kind),
          eq(sessionOccurrence.status, 'scheduled'),
          lte(sessionOccurrence.startsAt, at - m.durationMinutes * 60 - REPORT_DELAY_SECONDS),
        ),
      )
      .orderBy(asc(sessionOccurrence.startsAt))
      .all()
      .filter((o) => {
        const end = o.startsAt + m.durationMinutes * 60;
        if (o.attendancePulledAt === null) return true;
        if (o.attendancePulledAt >= end + SETTLED_SECONDS) return false;
        return opts.force === true || o.attendancePulledAt <= at - REPULL_SECONDS;
      });
    if (due.length === 0) continue;

    let instances: PastInstance[];
    try {
      instances = await listPastInstances(m.zoomMeetingId);
    } catch (err) {
      report.problems.push(`${label} ${m.kind}: listing past meetings failed: ${message(err)}`);
      continue;
    }

    const registrants = new Map(
      db
        .select({ registrantId: zoomRegistrant.registrantId, applicationId: zoomRegistrant.applicationId })
        .from(zoomRegistrant)
        .where(eq(zoomRegistrant.meetingId, m.id))
        .all()
        .map((r) => [r.registrantId, r.applicationId]),
    );
    const byEmail = new Map(studentsOf(term, label).map((s) => [s.email.toLowerCase(), s.applicationId]));

    // Each held instance belongs to at most one occurrence: the one it starts nearest.
    const claimed = new Set<string>();
    for (const o of due) {
      const end = o.startsAt + m.durationMinutes * 60;
      const mine = instances.filter(
        (i) => !claimed.has(i.uuid) && i.startedAt >= o.startsAt - EARLY_START_SECONDS && i.startedAt < end,
      );
      mine.forEach((i) => claimed.add(i.uuid));

      const rows: (typeof zoomAttendance.$inferInsert)[] = [];
      try {
        for (const inst of mine) {
          for (const p of await listParticipants(inst.uuid)) {
            const appId =
              (p.registrantId ? registrants.get(p.registrantId) : undefined) ??
              (p.email ? byEmail.get(p.email.toLowerCase()) : undefined) ??
              null;
            rows.push({
              id: nanoid(),
              occurrenceId: o.id,
              applicationId: appId,
              zoomInstanceUuid: inst.uuid,
              participantName: p.name.slice(0, 200),
              joinedAt: p.joinedAt,
              leftAt: p.leftAt,
              seconds: p.seconds,
            });
          }
        }
      } catch (err) {
        report.problems.push(`${label} ${m.kind} ${o.date}: participant report failed: ${message(err)}`);
        continue;
      }

      db.transaction((tx) => {
        tx.delete(zoomAttendance).where(eq(zoomAttendance.occurrenceId, o.id)).run();
        if (rows.length > 0) tx.insert(zoomAttendance).values(rows).run();
        tx.update(sessionOccurrence)
          .set({ attendancePulledAt: at, zoomMeetingUuid: mine[0]?.uuid ?? null })
          .where(eq(sessionOccurrence.id, o.id))
          .run();
      });
      report.pulled += 1;
      if (mine.length === 0) report.notHeld += 1;
    }
  }
  return report;
}

function message(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** Enrolled students placed in a section this term. */
function studentsOf(term: string, label: string): { applicationId: string; email: string }[] {
  return db
    .select({ applicationId: application.id, email: user.email })
    .from(application)
    .innerJoin(offer, eq(offer.applicationId, application.id))
    .innerJoin(user, eq(user.id, application.applicantUserId))
    .where(and(eq(application.term, term), eq(application.status, 'enrolled'), eq(offer.section, label)))
    .all();
}

/* ==================== the admin view ==================== */

export type AttendanceCell = {
  /** Whole minutes in the room, summed over rejoins. */
  minutes: number;
  clicked: boolean;
};

export type AttendanceSession = {
  id: string;
  kind: SessionKind;
  date: string;
  startsAt: number;
  durationMinutes: number;
  /**
   * pending: not pulled yet (or no Zoom meeting).
   * not_held: pulled, and the host never started it.
   * held: pulled, with a report.
   */
  state: 'pending' | 'not_held' | 'held';
  /** Everyone in the room who is not a matched student: staff, guests. */
  others: { name: string; minutes: number }[];
};

export type AttendanceStudent = {
  applicationId: string;
  name: string;
  email: string;
  cleared: boolean;
  /** Keyed by session id. Absent key = nothing recorded. */
  cells: Record<string, AttendanceCell>;
  /** Held sessions of each kind this student was present for, and out of how many. */
  present: Record<SessionKind, { present: number; held: number }>;
};

export type AttendanceSection = {
  id: string;
  label: string;
  courseLabel: string | null;
  hasZoom: boolean;
  sessions: AttendanceSession[];
  students: AttendanceStudent[];
};

export type AttendanceView = {
  term: TermKey;
  presentFraction: number;
  lastPulledAt: number | null;
  sections: AttendanceSection[];
};

export function isPresent(minutes: number, durationMinutes: number): boolean {
  return minutes >= durationMinutes * PRESENT_FRACTION;
}

/** Every section of the term, with each past session and who was there. */
export function attendanceView(opts: { term?: TermKey | undefined; at?: number } = {}): AttendanceView {
  const term = opts.term ?? CURRENT_TERM_KEY;
  const at = opts.at ?? now();

  const sections = db
    .select()
    .from(section)
    .where(eq(section.term, term))
    .all()
    .sort((a, b) => a.label.localeCompare(b.label, 'en', { numeric: true }));
  const sectionIds = sections.map((s) => s.id);
  if (sectionIds.length === 0) return { term, presentFraction: PRESENT_FRACTION, lastPulledAt: null, sections: [] };

  const meetings = db.select().from(zoomMeeting).where(inArray(zoomMeeting.sectionId, sectionIds)).all();
  const durationOf = (sectionId: string, kind: string) =>
    meetings.find((m) => m.sectionId === sectionId && m.kind === kind)?.durationMinutes ?? null;

  const occurrences = db
    .select()
    .from(sessionOccurrence)
    .where(and(inArray(sessionOccurrence.sectionId, sectionIds), lte(sessionOccurrence.startsAt, at)))
    .orderBy(asc(sessionOccurrence.startsAt))
    .all()
    .filter((o) => o.status === 'scheduled');
  const occIds = occurrences.map((o) => o.id);

  const segments = occIds.length
    ? db.select().from(zoomAttendance).where(inArray(zoomAttendance.occurrenceId, occIds)).all()
    : [];
  const clicks = occIds.length
    ? db
        .select({ applicationId: zoomJoinClick.applicationId, occurrenceId: zoomJoinClick.occurrenceId })
        .from(zoomJoinClick)
        .where(inArray(zoomJoinClick.occurrenceId, occIds))
        .all()
    : [];
  const clicked = new Set(clicks.map((c) => `${c.applicationId}:${c.occurrenceId}`));

  const secondsBy = new Map<string, number>();
  const othersBy = new Map<string, Map<string, number>>();
  for (const seg of segments) {
    if (seg.applicationId) {
      const k = `${seg.applicationId}:${seg.occurrenceId}`;
      secondsBy.set(k, (secondsBy.get(k) ?? 0) + seg.seconds);
    } else {
      const m = othersBy.get(seg.occurrenceId) ?? new Map<string, number>();
      const name = seg.participantName.trim() || '(no name)';
      m.set(name, (m.get(name) ?? 0) + seg.seconds);
      othersBy.set(seg.occurrenceId, m);
    }
  }

  let lastPulledAt: number | null = null;
  for (const o of occurrences) {
    if (o.attendancePulledAt !== null && (lastPulledAt === null || o.attendancePulledAt > lastPulledAt)) {
      lastPulledAt = o.attendancePulledAt;
    }
  }

  const out: AttendanceSection[] = sections.map((s) => {
    const sessions: AttendanceSession[] = occurrences
      .filter((o) => o.sectionId === s.id)
      .map((o) => {
        const duration = durationOf(s.id, o.kind) ?? 90;
        const others = [...(othersBy.get(o.id) ?? new Map<string, number>()).entries()]
          .map(([name, sec]) => ({ name, minutes: Math.round(sec / 60) }))
          .sort((a, b) => b.minutes - a.minutes);
        return {
          id: o.id,
          kind: o.kind as SessionKind,
          date: o.date,
          startsAt: o.startsAt,
          durationMinutes: duration,
          state: o.attendancePulledAt === null ? 'pending' : o.zoomMeetingUuid === null ? 'not_held' : 'held',
          others,
        };
      });

    const roster = studentsOf(term, s.label);
    const names = studentNamesForMany(roster.map((r) => r.applicationId));
    const students: AttendanceStudent[] = roster
      .map((r) => {
        const n = names.get(r.applicationId);
        const cells: Record<string, AttendanceCell> = {};
        const present = {
          problem_session: { present: 0, held: 0 },
          office_hours: { present: 0, held: 0 },
        } as Record<SessionKind, { present: number; held: number }>;
        for (const sess of sessions) {
          const k = `${r.applicationId}:${sess.id}`;
          const minutes = Math.round((secondsBy.get(k) ?? 0) / 60);
          const c = clicked.has(k);
          if (minutes > 0 || c) cells[sess.id] = { minutes, clicked: c };
          if (sess.state === 'held') {
            present[sess.kind].held += 1;
            if (isPresent(minutes, sess.durationMinutes)) present[sess.kind].present += 1;
          }
        }
        return {
          applicationId: r.applicationId,
          name: n?.preferred || n?.legal || r.email,
          email: r.email,
          cleared: isCleared(r.applicationId),
          cells,
          present,
        };
      })
      .sort((a, b) => a.name.localeCompare(b.name));

    return {
      id: s.id,
      label: s.label,
      courseLabel: courseLabel(s.courseKey),
      hasZoom: meetings.some((m) => m.sectionId === s.id),
      sessions,
      students,
    };
  });

  return { term, presentFraction: PRESENT_FRACTION, lastPulledAt, sections: out };
}
