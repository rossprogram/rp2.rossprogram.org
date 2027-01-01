import { useEffect, useState } from 'react';
import { Link, createRoute, redirect, useSearch } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { termLabel } from '@rp2/shared';
import { rootRoute } from './root';
import { Prose } from '../components/Layout';
import { fetchClasses, fetchMe, type ClassSession } from '../api/client';

/*
 * A student's class sessions, in their own timezone, with a Join button that
 * goes live shortly before each one. The button is a link through the server,
 * which checks it is this student's session and sends them to their personal
 * Zoom link.
 */

const Search = z.object({
  join: z
    .enum(['not_yours', 'not_cleared', 'not_open', 'no_zoom', 'cancelled', 'error'])
    .optional(),
});

const JOIN_MESSAGES: Record<string, string> = {
  not_yours: 'That session is not one of yours.',
  not_cleared: 'Both agreements need to be signed, by you and a parent or guardian, before you can join class.',
  not_open: 'That session is not open yet. The Join button goes live 15 minutes before it starts.',
  no_zoom: 'The Zoom meeting for that session is not ready yet. Please tell your mentor.',
  cancelled: 'That session was cancelled.',
  error: 'Something went wrong reaching Zoom. Please try again, and tell your mentor if it keeps failing.',
};

const KIND: Record<ClassSession['kind'], string> = {
  problem_session: 'Problem session',
  office_hours: 'Office hours',
};

async function ensureAuth() {
  const me = await fetchMe();
  if (!me) throw redirect({ to: '/auth/request' });
  return { me };
}

/** Re-render every 30 seconds so a Join button appears on time. */
function useNow(): number {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  useEffect(() => {
    const t = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000);
    return () => clearInterval(t);
  }, []);
  return now;
}

function when(s: ClassSession): string {
  const start = new Date(s.startsAt * 1000);
  const end = new Date((s.startsAt + s.durationMinutes * 60) * 1000);
  const day = start.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  const t = (d: Date) => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return `${day}, ${t(start)} – ${t(end)}`;
}

function ClassesPage() {
  const search = useSearch({ from: classesRoute.id });
  const q = useQuery({ queryKey: ['classes'], queryFn: fetchClasses, refetchInterval: 60_000 });
  const now = useNow();

  if (q.isLoading) return <Prose><p className="text-muted">Loading…</p></Prose>;
  const v = q.data;
  if (!v) {
    return (
      <Prose>
        <h1 className="mb-4">Your classes</h1>
        <p className="text-muted">Class sessions appear here once you are enrolled.</p>
      </Prose>
    );
  }

  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const upcoming = v.sessions.filter((s) => s.startsAt + s.durationMinutes * 60 > now);
  const past = v.sessions.length - upcoming.length;
  const notice = search.join ? JOIN_MESSAGES[search.join] : null;

  return (
    <Prose>
      <p className="smallcaps text-accent mb-6">{termLabel(v.term)}</p>
      <h1 className="mb-2">Your classes</h1>
      <p className="text-muted mb-8">
        {v.courseLabel ?? 'Your course'}
        {v.section ? `, section ${v.section}` : ''}. Times are shown in your timezone ({tz}).
      </p>

      {notice ? <p className="mb-6 text-sm text-accent">{notice}</p> : null}

      {!v.cleared ? (
        <p className="mb-8">
          Before you can join class, you and a parent or guardian both need to sign the{' '}
          <Link to="/agreements">program agreements</Link>.
        </p>
      ) : null}

      {v.sessions.length === 0 ? (
        <p className="text-muted">Your schedule is not posted yet.</p>
      ) : (
        <ul className="list-none p-0 m-0">
          {upcoming.map((s) => {
            // Computed from the live clock, not the server's snapshot, so the
            // button appears on time between refetches.
            const live =
              v.cleared &&
              s.hasZoom &&
              s.status === 'scheduled' &&
              now >= s.startsAt - 15 * 60 &&
              now < s.startsAt + s.durationMinutes * 60;
            return (
              <li key={s.id} className="border-b border-rule py-4 flex flex-wrap items-baseline justify-between gap-3">
                <div>
                  <div className={s.status === 'cancelled' ? 'line-through text-muted' : 'text-ink'}>
                    {KIND[s.kind]}
                  </div>
                  <div className="text-sm text-muted">
                    {when(s)}
                    {s.status === 'cancelled' ? ' — cancelled' : ''}
                  </div>
                </div>
                {s.status === 'cancelled' ? null : live ? (
                  <a href={`/api/classes/join/${s.id}`} className="btn btn-primary no-underline">
                    Join on Zoom
                  </a>
                ) : (
                  <span className="text-sm text-muted">
                    {!s.hasZoom ? 'Zoom link coming soon' : 'Join opens 15 minutes before'}
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {past > 0 ? <p className="mt-6 text-sm text-muted">{past} earlier session{past === 1 ? '' : 's'} not shown.</p> : null}
    </Prose>
  );
}

export const classesRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/classes',
  validateSearch: Search,
  beforeLoad: ensureAuth,
  component: ClassesPage,
});
