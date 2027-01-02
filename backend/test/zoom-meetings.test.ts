/*
 * Zoom meetings for Winter 2027 sections, against a fake Zoom account.
 *
 *   - a section with a licensed mentor gets two weekly meetings, at its New
 *     York wall-clock time, one occurrence per scheduled session;
 *   - a section without a mentor, or whose mentor would be double-booked, is
 *     reported, not created;
 *   - cleared students are registered, others are not, and re-running adds
 *     nothing;
 *   - a Zoom date we do not hold is deleted from Zoom;
 *   - the Join redirect only works for the student's own section, in its
 *     window, and logs the click.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { eq } from 'drizzle-orm';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

type Created = { id: string; input: Record<string, unknown>; occurrences: { occurrenceId: string; startsAt: number; status: string }[] };
const zoom = {
  users: new Map<string, { id: string; email: string; type: number; status?: string }>(),
  meetings: new Map<string, Created>(),
  registrants: [] as { meetingId: string; email: string; firstName: string }[],
  deleted: [] as string[],
  /** Extra Zoom dates to invent on create, as if Zoom ran one week long. */
  extraWeeks: 0,
};

vi.mock('../src/integrations/zoom/index.js', async () => {
  const { wallClockToInstant, addDays } = await import('@rp2/shared');
  return {
    zoomEnabled: () => true,
    getUserByEmail: vi.fn(async (email: string) => {
      const u = zoom.users.get(email);
      return u ? { firstName: '', lastName: '', createdAt: null, lastLoginAt: null, ...u, status: u.status ?? 'active' } : null;
    }),
    createMeeting: vi.fn(async (input: { start: string; count: number; timeZone: string }) => {
      const id = String(80000000000 + zoom.meetings.size);
      const [date, time] = input.start.split('T') as [string, string];
      const [h, m] = time.split(':').map(Number) as [number, number];
      const occurrences = [];
      for (let i = 0; i < input.count + zoom.extraWeeks; i += 1) {
        const startsAt = wallClockToInstant(addDays(date, 7 * i), h * 60 + m, input.timeZone);
        occurrences.push({ occurrenceId: String(startsAt * 1000), startsAt, status: 'available' });
      }
      zoom.meetings.set(id, { id, input, occurrences });
      return { id, joinUrl: `https://zoom.us/j/${id}`, hostId: 'h', occurrences };
    }),
    getMeeting: vi.fn(async (id: string) => {
      const m = zoom.meetings.get(id);
      return m ? { id, joinUrl: `https://zoom.us/j/${id}`, hostId: 'h', occurrences: m.occurrences } : null;
    }),
    deleteOccurrence: vi.fn(async (id: string, occurrenceId: string) => {
      zoom.deleted.push(occurrenceId);
      const m = zoom.meetings.get(id)!;
      // Like the real API: the date stays listed, with status 'deleted'.
      m.occurrences = m.occurrences.map((o) => (o.occurrenceId === occurrenceId ? { ...o, status: 'deleted' } : o));
    }),
    addRegistrant: vi.fn(async (meetingId: string, p: { email: string; firstName: string }) => {
      zoom.registrants.push({ meetingId, email: p.email, firstName: p.firstName });
      const rid = `reg-${zoom.registrants.length}`;
      return { registrantId: rid, joinUrl: `https://zoom.us/w/${meetingId}?tk=${rid}` };
    }),
  };
});

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { provisionZoom } = await import('../src/services/zoom-meetings.js');
const { agreementsFor, occurrencesFor } = await import('@rp2/shared');

type App = Awaited<ReturnType<typeof build>>;
let app: App;
const now = () => Math.floor(Date.now() / 1000);

/** A winter section with its ten Sunday/Saturday sessions, like backfill-sections writes. */
function section(label: string, problem: { weekday: number; minute: number }, office: { weekday: number; minute: number }) {
  const id = nanoid();
  db.insert(schema.section)
    .values({
      id,
      term: 'winter-2027',
      courseKey: 'topology',
      number: Number(label.split('-')[1]),
      label,
      problemWeekday: problem.weekday,
      problemMinute: problem.minute,
      officeWeekday: office.weekday,
      officeMinute: office.minute,
    })
    .run();
  for (const [kind, t] of [['problem_session', problem], ['office_hours', office]] as const) {
    for (const o of occurrencesFor(t.weekday, t.minute, { term: 'winter-2027' })) {
      db.insert(schema.sessionOccurrence)
        .values({ id: nanoid(), sectionId: id, kind, date: o.date, startsAt: o.startsAt })
        .run();
    }
  }
  return id;
}

function mentor(sectionId: string, email: string, zoomEmail?: string) {
  const id = nanoid();
  db.insert(schema.user).values({ id, email, createdAt: now() }).run();
  db.insert(schema.sectionStaff).values({ sectionId, userId: id, role: 'mentor' }).run();
  if (zoomEmail) db.insert(schema.zoomAccount).values({ userId: id, zoomEmail }).run();
  return id;
}

function student(label: string, opts: { signed?: boolean } = {}) {
  const userId = nanoid();
  const appId = nanoid();
  db.insert(schema.user).values({ id: userId, email: `${userId}@example.com`, createdAt: now() }).run();
  db.insert(schema.application).values({ id: appId, applicantUserId: userId, status: 'enrolled', term: 'winter-2027' }).run();
  db.insert(schema.offer)
    .values({ id: nanoid(), applicationId: appId, courseKey: 'topology', section: label, response: 'accepted', notifiedAt: now() })
    .run();
  db.insert(schema.applicationResponse)
    .values({ applicationId: appId, questionKey: 'student_legal_name', value: JSON.stringify('Ada King Lovelace'), updatedAt: now() })
    .run();
  if (opts.signed !== false) {
    for (const doc of agreementsFor('winter-2027')) {
      for (const signerKind of doc.signers) {
        db.insert(schema.agreementSignature)
          .values({ id: nanoid(), applicationId: appId, document: doc.key, signerKind, signerUserId: userId, typedName: 'Ada King Lovelace', documentVersion: doc.version, documentHash: 'x' })
          .run();
      }
    }
  }
  return { userId, appId };
}

async function get(userId: string, url: string) {
  const sid = nanoid();
  db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
  return app.inject({ method: 'GET', url, headers: { cookie: `rp2_sid=${app.signCookie(sid)}` } });
}

const SUN_NOON = { weekday: 0, minute: 12 * 60 };
const SAT_1330 = { weekday: 6, minute: 13 * 60 + 30 };

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-01T15:00:00Z'));
  for (const t of [
    schema.zoomJoinClick,
    schema.zoomRegistrant,
    schema.zoomMeeting,
    schema.sessionOccurrence,
    schema.sectionStaff,
    schema.zoomAccount,
    schema.section,
    schema.agreementSignature,
    schema.offer,
    schema.applicationResponse,
    schema.application,
    schema.session,
    schema.user,
  ]) {
    db.delete(t).run();
  }
  zoom.users = new Map([['okonogi@rossprogram.org', { id: 'zu-blaze', email: 'okonogi@rossprogram.org', type: 2 }]]);
  zoom.meetings = new Map();
  zoom.registrants = [];
  zoom.deleted = [];
  zoom.extraWeeks = 0;
});

afterEach(() => vi.useRealTimers());

describe('provisioning', () => {
  it('creates both weekly meetings at the section time, hosted by the mentor', async () => {
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');

    const report = await provisionZoom();
    expect(report.problems).toEqual([]);

    const inputs = [...zoom.meetings.values()].map((m) => m.input);
    expect(inputs).toHaveLength(2);
    const ps = inputs.find((i) => String(i.topic).includes('Problem session'))!;
    expect(ps).toMatchObject({
      hostUserId: 'zu-blaze',
      start: '2027-01-03T12:00:00',
      timeZone: 'America/New_York',
      durationMinutes: 120,
      zoomWeekday: 1,
      count: 10,
      waitingRoom: true,
    });
    const oh = inputs.find((i) => String(i.topic).includes('Office hours'))!;
    expect(oh).toMatchObject({ start: '2027-01-09T13:30:00', zoomWeekday: 7, durationMinutes: 120 });

    // Every one of our sessions now knows its Zoom occurrence.
    const occ = db.select().from(schema.sessionOccurrence).where(eq(schema.sessionOccurrence.sectionId, s)).all();
    expect(occ.every((o) => o.zoomOccurrenceId !== null)).toBe(true);
  });

  it('skips a section with no mentor, or a mentor not on the account', async () => {
    section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    const s2 = section('TOPOLOGY-2', { weekday: 2, minute: 7 * 60 }, { weekday: 0, minute: 6 * 60 });
    mentor(s2, 'nobody@example.com');

    const report = await provisionZoom();
    expect(zoom.meetings.size).toBe(0);
    expect(report.problems.join('\n')).toContain('TOPOLOGY-1 problem session: no mentor assigned');
    expect(report.problems.join('\n')).toContain('nobody@example.com is not on the Ross Zoom account');
  });

  it('refuses to double-book a mentor', async () => {
    const a = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    const b = section('TOPOLOGY-3', { weekday: 0, minute: 13 * 60 }, { weekday: 1, minute: 20 * 60 });
    const m = mentor(a, 'blaze@gmail.com', 'okonogi@rossprogram.org');
    db.insert(schema.sectionStaff).values({ sectionId: b, userId: m, role: 'mentor' }).run();

    const report = await provisionZoom();
    expect(report.problems.join('\n')).toMatch(/TOPOLOGY-3 problem session: okonogi@rossprogram.org already hosts TOPOLOGY-1/);
    // Its office hours do not clash, so those are still made.
    expect(zoom.meetings.size).toBe(3);
  });

  it('changes nothing on a dry run, and nothing on a second real run', async () => {
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');
    student('TOPOLOGY-1');

    const dry = await provisionZoom({ dryRun: true });
    expect(dry.actions.filter((a) => a.startsWith('create'))).toHaveLength(2);
    expect(zoom.meetings.size).toBe(0);

    await provisionZoom();
    const meetings = zoom.meetings.size;
    const regs = zoom.registrants.length;
    const again = await provisionZoom();
    expect(again.actions).toEqual([]);
    expect(zoom.meetings.size).toBe(meetings);
    expect(zoom.registrants.length).toBe(regs);
  });

  it('deletes a Zoom date that is not on our schedule', async () => {
    zoom.extraWeeks = 1;
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');

    const report = await provisionZoom();
    expect(zoom.deleted).toHaveLength(2); // one per meeting
    expect(report.actions.some((a) => a.includes('not on our schedule'))).toBe(true);

    // Zoom keeps listing a deleted date. A re-run must not delete it again.
    const again = await provisionZoom();
    expect(zoom.deleted).toHaveLength(2);
    expect(again.problems).toEqual([]);
  });

  it('does not host on a user who has not accepted the Zoom invitation', async () => {
    zoom.users.set('new@x.edu', { id: 'zu-new', email: 'new@x.edu', type: 2, status: 'pending' });
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'new@x.edu');

    const report = await provisionZoom();
    expect(zoom.meetings.size).toBe(0);
    expect(report.problems.some((p) => p.includes('has not accepted'))).toBe(true);
  });

  it('reports one of our dates that was deleted in Zoom', async () => {
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');
    await provisionZoom();
    const m = [...zoom.meetings.values()][0]!;
    m.occurrences[1] = { ...m.occurrences[1]!, status: 'deleted' };

    const report = await provisionZoom();
    expect(report.problems.some((p) => p.includes('not in the Zoom meeting'))).toBe(true);
  });

  it('registers cleared students only, by preferred-or-first name', async () => {
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');
    const ok = student('TOPOLOGY-1');
    student('TOPOLOGY-1', { signed: false });
    student('TOPOLOGY-2');

    await provisionZoom();
    const emails = new Set(zoom.registrants.map((r) => r.email));
    expect([...emails]).toEqual([`${ok.userId}@example.com`]);
    expect(zoom.registrants).toHaveLength(2); // both meetings
    expect(zoom.registrants[0]!.firstName).toBe('Ada');
  });
});

describe('the Join button', () => {
  async function ready() {
    const s = section('TOPOLOGY-1', SUN_NOON, SAT_1330);
    mentor(s, 'blaze@gmail.com', 'okonogi@rossprogram.org');
    await provisionZoom();
    const first = db
      .select()
      .from(schema.sessionOccurrence)
      .where(eq(schema.sessionOccurrence.date, '2027-01-03'))
      .get()!;
    return { s, first };
  }

  it('sends the student to their personal link in the window, and logs it', async () => {
    const { first } = await ready();
    const st = student('TOPOLOGY-1'); // after provisioning: registered on demand

    vi.setSystemTime(new Date('2027-01-03T16:50:00Z')); // 11:50 New York
    const res = await get(st.userId, `/api/classes/join/${first.id}`);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toMatch(/^https:\/\/zoom\.us\/w\/\d+\?tk=reg-/);
    expect(db.select().from(schema.zoomJoinClick).all()).toHaveLength(1);

    const view = (await get(st.userId, '/api/classes')).json();
    expect(view.section).toBe('TOPOLOGY-1');
    expect(view.sessions).toHaveLength(20);
    expect(view.sessions.find((x: { id: string }) => x.id === first.id).joinable).toBe(true);
  });

  it('is closed before the window opens', async () => {
    const { first } = await ready();
    const st = student('TOPOLOGY-1');
    vi.setSystemTime(new Date('2027-01-03T16:40:00Z')); // 11:40, 20 minutes early
    const res = await get(st.userId, `/api/classes/join/${first.id}`);
    expect(res.headers.location).toMatch(/\/classes\?join=not_open$/);
    expect(db.select().from(schema.zoomJoinClick).all()).toHaveLength(0);
  });

  it("refuses another section's session and an unsigned student", async () => {
    const { first } = await ready();
    vi.setSystemTime(new Date('2027-01-03T16:50:00Z'));

    // TOPOLOGY-2 really exists, so only the own-section check can refuse.
    section('TOPOLOGY-2', { weekday: 2, minute: 7 * 60 }, { weekday: 0, minute: 6 * 60 });
    const other = student('TOPOLOGY-2');
    expect((await get(other.userId, `/api/classes/join/${first.id}`)).headers.location).toMatch(/join=not_yours$/);

    const unsigned = student('TOPOLOGY-1', { signed: false });
    expect((await get(unsigned.userId, `/api/classes/join/${first.id}`)).headers.location).toMatch(/join=not_cleared$/);
    expect(zoom.registrants.some((r) => r.email.startsWith(unsigned.userId))).toBe(false);
  });
});
