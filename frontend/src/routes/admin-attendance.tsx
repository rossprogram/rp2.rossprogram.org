import { useState } from 'react';
import { createRoute, Link, redirect } from '@tanstack/react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { SessionKind } from '@rp2/shared';
import { rootRoute } from './root';
import {
  fetchAttendance,
  fetchMe,
  pullAttendanceNow,
  type AttendancePullReport,
  type AttendanceSection,
  type AttendanceSession,
  type AttendanceStudent,
} from '../api/client';

/*
 * Attendance, from Zoom's participant reports.
 *
 * The server pulls reports itself after each session; the Refresh button is
 * for "the session ended twenty minutes ago and I want to see it now". Each
 * cell is minutes in the room. A student counts as present for at least half
 * the scheduled time, which is a rule of thumb for spotting absences, not a
 * grade.
 */

async function ensureAdmin() {
  const me = await fetchMe();
  if (!me) throw redirect({ to: '/auth/request' });
  if (!me.roles.includes('admin')) throw redirect({ to: '/' });
}

const KIND_LABEL: Record<SessionKind, string> = {
  problem_session: 'Problem sessions',
  office_hours: 'Office hours',
};

function shortDate(date: string): string {
  const [, m, d] = date.split('-').map(Number) as [number, number, number];
  return `${m}/${d}`;
}

function when(unix: number): string {
  return new Date(unix * 1000).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function pct(present: number, held: number): string {
  return held === 0 ? '—' : `${Math.round((100 * present) / held)}%`;
}

/** Present-over-held for a whole section, summed across students. */
function sectionRate(s: AttendanceSection, kind: SessionKind): { present: number; held: number } {
  let present = 0;
  let held = 0;
  for (const st of s.students) {
    present += st.present[kind].present;
    held += st.present[kind].held;
  }
  return { present, held };
}

/** Students absent from each of the last two held problem sessions. */
function missedLastTwo(s: AttendanceSection, fraction: number): AttendanceStudent[] {
  const held = s.sessions.filter((x) => x.kind === 'problem_session' && x.state === 'held');
  const lastTwo = held.slice(-2);
  if (lastTwo.length < 2) return [];
  return s.students.filter((st) =>
    lastTwo.every((sess) => (st.cells[sess.id]?.minutes ?? 0) < sess.durationMinutes * fraction),
  );
}

function Cell({
  session,
  student,
  fraction,
}: {
  session: AttendanceSession;
  student: AttendanceStudent;
  fraction: number;
}) {
  if (session.state === 'pending') return <td className="px-1 py-1 text-center text-muted">·</td>;
  if (session.state === 'not_held') return <td className="px-1 py-1 text-center text-muted">n/h</td>;
  const c = student.cells[session.id];
  const minutes = c?.minutes ?? 0;
  const present = minutes >= session.durationMinutes * fraction;
  const cls = present
    ? 'bg-accent-soft text-ink'
    : minutes > 0
      ? 'bg-amber-100 text-ink'
      : c?.clicked
        ? 'bg-red-50 text-error'
        : 'text-muted';
  const title = `${minutes} min${c?.clicked ? ', clicked Join' : ''}`;
  return (
    <td className={`px-1 py-1 text-center font-mono text-xs ${cls}`} title={title}>
      {minutes > 0 ? minutes : c?.clicked ? 'clk' : '—'}
    </td>
  );
}

function Grid({
  section,
  kind,
  fraction,
}: {
  section: AttendanceSection;
  kind: SessionKind;
  fraction: number;
}) {
  const sessions = section.sessions.filter((s) => s.kind === kind);
  return (
    <div className="mb-10">
      <h3 className="font-serif text-xl mb-3">{KIND_LABEL[kind]}</h3>
      {sessions.length === 0 ? (
        <p className="text-muted italic">No sessions yet.</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="text-sm border-collapse">
              <thead className="border-b border-rule">
                <tr className="smallcaps text-muted">
                  <th className="py-2 pr-4 text-left">Student</th>
                  <th className="py-2 pr-3 text-right">Present</th>
                  {sessions.map((s) => (
                    <th key={s.id} className="py-2 px-1 font-mono text-xs text-center" title={`${s.durationMinutes} min scheduled`}>
                      {shortDate(s.date)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {section.students.map((st) => (
                  <tr key={st.applicationId} className="border-b border-rule/60">
                    <td className="py-1 pr-4 whitespace-nowrap">
                      <Link
                        to="/admin/applications/$id"
                        params={{ id: st.applicationId }}
                        className="text-ink"
                      >
                        {st.name}
                      </Link>
                      {!st.cleared ? <span className="ml-2 text-xs text-error">not cleared</span> : null}
                    </td>
                    <td className="py-1 pr-3 text-right font-mono text-xs whitespace-nowrap">
                      {st.present[kind].held === 0 ? '—' : `${st.present[kind].present}/${st.present[kind].held}`}
                    </td>
                    {sessions.map((s) => (
                      <Cell key={s.id} session={s} student={st} fraction={fraction} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <Others sessions={sessions} />
        </>
      )}
    </div>
  );
}

/** Everyone else in the room: the mentor, assistants, and anyone unmatched. */
function Others({ sessions }: { sessions: AttendanceSession[] }) {
  const held = sessions.filter((s) => s.state === 'held');
  if (held.length === 0) return null;
  return (
    <details className="mt-3 text-sm">
      <summary className="cursor-pointer text-muted">Others in the room (staff, guests, unmatched)</summary>
      <ul className="mt-2 space-y-1">
        {held.map((s) => (
          <li key={s.id}>
            <span className="font-mono text-xs text-muted mr-2">{shortDate(s.date)}</span>
            {s.others.length === 0
              ? <span className="text-muted">nobody</span>
              : s.others.map((o) => `${o.name} (${o.minutes} min)`).join(' · ')}
          </li>
        ))}
      </ul>
    </details>
  );
}

function AdminAttendancePage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['admin', 'attendance'], queryFn: fetchAttendance });
  const [selected, setSelected] = useState<string | null>(null);
  const [pulled, setPulled] = useState<AttendancePullReport | null>(null);
  const pull = useMutation({
    mutationFn: pullAttendanceNow,
    onSuccess: (r) => {
      setPulled(r);
      void qc.invalidateQueries({ queryKey: ['admin', 'attendance'] });
    },
  });

  const view = q.data;
  const sec = view?.sections.find((s) => s.id === selected) ?? view?.sections[0] ?? null;
  const fraction = view?.presentFraction ?? 0.5;

  return (
    <div className="max-w-6xl mx-auto px-6 py-12">
      <p className="smallcaps text-accent mb-6">Admin</p>
      <h1 className="font-serif text-4xl mb-2">Attendance</h1>
      <p className="text-muted mb-8">
        From Zoom&rsquo;s participant reports, pulled automatically after each session.{' '}
        <Link to="/admin" className="text-ink">
          Applications
        </Link>
        {' · '}
        <Link to="/admin/onboarding" className="text-ink">
          Onboarding
        </Link>
      </p>

      {q.isPending ? <p className="text-muted italic">Loading…</p> : null}
      {q.isError ? <p className="text-error">Failed to load.</p> : null}

      {view ? (
        <>
          <div className="flex flex-wrap items-center gap-4 mb-8">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={!view.zoomEnabled || pull.isPending}
              onClick={() => pull.mutate()}
            >
              {pull.isPending ? 'Asking Zoom…' : 'Refresh from Zoom'}
            </button>
            <span className="text-sm text-muted">
              {!view.zoomEnabled
                ? 'Zoom is turned off on this server.'
                : view.lastPulledAt
                  ? `Last pulled ${when(view.lastPulledAt)}.`
                  : 'Nothing pulled yet.'}
            </span>
            {pulled ? (
              <span className="text-sm text-ink">
                Pulled {pulled.pulled} session{pulled.pulled === 1 ? '' : 's'}
                {pulled.notHeld > 0 ? `, ${pulled.notHeld} not held` : ''}.
              </span>
            ) : null}
            {pull.isError ? <span className="text-sm text-error">That did not work.</span> : null}
          </div>
          {pulled && pulled.problems.length > 0 ? (
            <ul className="text-sm text-error mb-8 space-y-1">
              {pulled.problems.map((p, i) => (
                <li key={i}>{p}</li>
              ))}
            </ul>
          ) : null}

          {view.sections.length === 0 ? (
            <p className="text-muted italic">No sections for this term yet.</p>
          ) : (
            <>
              <table className="w-full text-sm mb-12">
                <thead className="border-b border-rule">
                  <tr className="text-left smallcaps text-muted">
                    <th className="py-2 pr-4">Section</th>
                    <th className="py-2 pr-4 text-right">Students</th>
                    <th className="py-2 pr-4 text-right">Problem sessions</th>
                    <th className="py-2 pr-4 text-right">Office hours</th>
                    <th className="py-2 pr-4">Missed the last two problem sessions</th>
                  </tr>
                </thead>
                <tbody>
                  {view.sections.map((s) => {
                    const ps = sectionRate(s, 'problem_session');
                    const oh = sectionRate(s, 'office_hours');
                    const missing = missedLastTwo(s, fraction);
                    return (
                      <tr
                        key={s.id}
                        className={`border-b border-rule/60 cursor-pointer ${s.id === sec?.id ? 'bg-accent-soft/50' : ''}`}
                        onClick={() => setSelected(s.id)}
                      >
                        <td className="py-2 pr-4">
                          <span className="font-mono text-xs mr-2">{s.label}</span>
                          {!s.hasZoom ? <span className="text-xs text-muted">no Zoom yet</span> : null}
                        </td>
                        <td className="py-2 pr-4 text-right">{s.students.length}</td>
                        <td className="py-2 pr-4 text-right">{pct(ps.present, ps.held)}</td>
                        <td className="py-2 pr-4 text-right">{pct(oh.present, oh.held)}</td>
                        <td className="py-2 pr-4">
                          {missing.length === 0 ? (
                            <span className="text-muted">—</span>
                          ) : (
                            missing.map((m) => m.name).join(', ')
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {sec ? (
                <>
                  <h2 className="font-serif text-2xl mb-1">
                    {sec.label}
                    {sec.courseLabel ? <span className="text-muted"> · {sec.courseLabel}</span> : null}
                  </h2>
                  <p className="text-sm text-muted mb-6">
                    Minutes in the room.{' '}
                    <span className="bg-accent-soft px-1">present</span> is at least{' '}
                    {Math.round(fraction * 100)}% of the session;{' '}
                    <span className="bg-amber-100 px-1">partial</span> is less;{' '}
                    <span className="bg-red-50 text-error px-1">clk</span> clicked Join but never
                    appeared in Zoom; — absent; n/h the host never started it; · not pulled yet.
                  </p>
                  <Grid section={sec} kind="problem_session" fraction={fraction} />
                  <Grid section={sec} kind="office_hours" fraction={fraction} />
                </>
              ) : null}
            </>
          )}
        </>
      ) : null}
    </div>
  );
}

export const adminAttendanceRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin/attendance',
  beforeLoad: ensureAdmin,
  component: AdminAttendancePage,
});
