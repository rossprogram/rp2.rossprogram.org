/*
 * Attendance from Zoom's participant reports, against a fake Zoom.
 *
 *   - a held session's participants are matched to students by registrant id,
 *     then by email; everyone else is kept by name;
 *   - rejoins add up, and half the scheduled time counts as present;
 *   - a session the host never started is "not held", not "all absent";
 *   - a host who starts late still lands on the right session, and next
 *     week's meeting does not;
 *   - re-pulling replaces rather than duplicates, nothing is pulled before
 *     Zoom's report is ready, and a settled session is left alone;
 *   - the page is admin-only.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { nanoid } from 'nanoid';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

type Seg = { name: string; email: string | null; registrantId: string | null; joinedAt: number; leftAt: number; seconds: number };
const zoom = {
  instances: new Map<string, { uuid: string; startedAt: number }[]>(),
  participants: new Map<string, Seg[]>(),
  reportCalls: [] as string[],
};

vi.mock('../src/integrations/zoom/index.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/integrations/zoom/index.js')>();
  return {
    ...real,
    zoomEnabled: () => true,
    listPastInstances: vi.fn(async (meetingId: string) => zoom.instances.get(meetingId) ?? []),
    listParticipants: vi.fn(async (uuid: string) => {
      zoom.reportCalls.push(uuid);
      return zoom.participants.get(uuid) ?? [];
    }),
  };
});

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { pullAttendance, attendanceView } = await import('../src/services/attendance.js');
const { agreementsFor, occurrencesFor } = await import('@rp2/shared');

type App = Awaited<ReturnType<typeof build>>;
let app: App;
const now = () => Math.floor(Date.now() / 1000);

// Sundays at noon New York (17:00Z in January), 120 minutes; Saturdays 13:30, 90.
const SUN_NOON = { weekday: 0, minute: 12 * 60 };
const SAT_1330 = { weekday: 6, minute: 13 * 60 + 30 };
const JAN3_NOON = Date.UTC(2027, 0, 3, 17) / 1000;
const JAN10_NOON = Date.UTC(2027, 0, 10, 17) / 1000;

function setup() {
  const sectionId = nanoid();
  db.insert(schema.section)
    .values({ id: sectionId, term: 'winter-2027', courseKey: 'topology', number: 1, label: 'TOPOLOGY-1', problemWeekday: 0, problemMinute: SUN_NOON.minute, officeWeekday: 6, officeMinute: SAT_1330.minute })
    .run();
  const occ = new Map<string, string>();
  for (const [kind, t] of [['problem_session', SUN_NOON], ['office_hours', SAT_1330]] as const) {
    for (const o of occurrencesFor(t.weekday, t.minute, { term: 'winter-2027' })) {
      const id = nanoid();
      occ.set(`${kind}:${o.date}`, id);
      db.insert(schema.sessionOccurrence).values({ id, sectionId, kind, date: o.date, startsAt: o.startsAt }).run();
    }
  }
  const ps = nanoid();
  const oh = nanoid();
  db.insert(schema.zoomMeeting)
    .values([
      { id: ps, sectionId, kind: 'problem_session', zoomMeetingId: 'ZPS', hostZoomUserId: 'h', hostEmail: 'h@x', joinUrl: 'u', durationMinutes: 120 },
      { id: oh, sectionId, kind: 'office_hours', zoomMeetingId: 'ZOH', hostZoomUserId: 'h', hostEmail: 'h@x', joinUrl: 'u', durationMinutes: 90 },
    ])
    .run();
  return { sectionId, occ, ps, oh };
}

function student(name: string, meetingId?: string, registrantId?: string) {
  const userId = nanoid();
  const appId = nanoid();
  const email = `${name.toLowerCase()}@example.com`;
  db.insert(schema.user).values({ id: userId, email, createdAt: now() }).run();
  db.insert(schema.application).values({ id: appId, applicantUserId: userId, status: 'enrolled', term: 'winter-2027' }).run();
  db.insert(schema.offer)
    .values({ id: nanoid(), applicationId: appId, courseKey: 'topology', section: 'TOPOLOGY-1', response: 'accepted', notifiedAt: now() })
    .run();
  db.insert(schema.applicationResponse)
    .values({ applicationId: appId, questionKey: 'student_legal_name', value: JSON.stringify(name), updatedAt: now() })
    .run();
  for (const doc of agreementsFor('winter-2027')) {
    for (const signerKind of doc.signers) {
      db.insert(schema.agreementSignature)
        .values({ id: nanoid(), applicationId: appId, document: doc.key, signerKind, signerUserId: userId, typedName: name, documentVersion: doc.version, documentHash: 'x' })
        .run();
    }
  }
  if (meetingId && registrantId) {
    db.insert(schema.zoomRegistrant).values({ id: nanoid(), meetingId, applicationId: appId, registrantId, joinUrl: 'u' }).run();
  }
  return { userId, appId, email };
}

const seg = (name: string, from: number, minutes: number, who: { email?: string; reg?: string } = {}): Seg => ({
  name,
  email: who.email ?? null,
  registrantId: who.reg ?? null,
  joinedAt: from,
  leftAt: from + minutes * 60,
  seconds: minutes * 60,
});

async function asUser(userId: string, method: 'GET' | 'POST', url: string) {
  const sid = nanoid();
  db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
  return app.inject({ method, url, headers: { cookie: `rp2_sid=${app.signCookie(sid)}` }, ...(method === 'POST' ? { payload: {} } : {}) });
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-01-05T12:00:00Z'));
  for (const t of [
    schema.zoomAttendance,
    schema.zoomJoinClick,
    schema.zoomRegistrant,
    schema.zoomMeeting,
    schema.sessionOccurrence,
    schema.section,
    schema.agreementSignature,
    schema.offer,
    schema.applicationResponse,
    schema.application,
    schema.session,
    schema.userRole,
    schema.user,
  ]) {
    db.delete(t).run();
  }
  zoom.instances = new Map();
  zoom.participants = new Map();
  zoom.reportCalls = [];
});

afterEach(() => vi.useRealTimers());

describe('pulling attendance', () => {
  it('matches students by registrant id, then email, adds up rejoins, and keeps everyone else by name', async () => {
    const { ps, occ } = setup();
    const ada = student('Ada', ps, 'reg-ada');
    const emmy = student('Emmy');
    const sofia = student('Sofia', ps, 'reg-sofia');
    const kurt = student('Kurt', ps, 'reg-kurt');
    const jan3 = occ.get('problem_session:2027-01-03')!;
    db.insert(schema.zoomJoinClick).values({ id: nanoid(), applicationId: kurt.appId, occurrenceId: jan3, clickedAt: JAN3_NOON }).run();

    zoom.instances.set('ZPS', [{ uuid: 'u-jan3', startedAt: JAN3_NOON - 120 }]);
    zoom.participants.set('u-jan3', [
      seg('Blaze (host)', JAN3_NOON - 120, 125),
      seg('Ada L', JAN3_NOON, 40, { reg: 'reg-ada' }),
      seg('Ada L', JAN3_NOON + 50 * 60, 30, { reg: 'reg-ada' }),
      seg('Emmy N', JAN3_NOON, 110, { email: emmy.email.toUpperCase() }),
      seg('Sofia K', JAN3_NOON + 100 * 60, 20, { reg: 'reg-sofia' }),
      seg('iPad', JAN3_NOON, 90),
    ]);

    const report = await pullAttendance();
    expect(report.problems).toEqual([]);

    const view = attendanceView();
    const sec = view.sections[0]!;
    const by = (id: string) => sec.students.find((s) => s.applicationId === id)!;
    expect(by(ada.appId).cells[jan3]).toEqual({ minutes: 70, clicked: false });
    expect(by(emmy.appId).cells[jan3]).toEqual({ minutes: 110, clicked: false });
    expect(by(sofia.appId).cells[jan3]).toEqual({ minutes: 20, clicked: false });
    expect(by(kurt.appId).cells[jan3]).toEqual({ minutes: 0, clicked: true });

    // 70 of 120 is present; 20 is not.
    expect(by(ada.appId).present.problem_session).toEqual({ present: 1, held: 1 });
    expect(by(sofia.appId).present.problem_session).toEqual({ present: 0, held: 1 });
    expect(by(kurt.appId).present.problem_session).toEqual({ present: 0, held: 1 });

    const session = sec.sessions.find((s) => s.id === jan3)!;
    expect(session.state).toBe('held');
    expect(session.others.map((o) => o.name)).toEqual(['Blaze (host)', 'iPad']);
  });

  it('records a session the host never started as not held, not as everyone absent', async () => {
    const { occ } = setup();
    const ada = student('Ada');
    await pullAttendance();

    const sec = attendanceView().sections[0]!;
    const jan3 = occ.get('problem_session:2027-01-03')!;
    expect(sec.sessions.find((s) => s.id === jan3)!.state).toBe('not_held');
    expect(sec.students.find((s) => s.applicationId === ada.appId)!.present.problem_session).toEqual({ present: 0, held: 0 });
  });

  it('files a late start under its own session and leaves next week alone', async () => {
    vi.setSystemTime(new Date('2027-01-12T12:00:00Z'));
    const { ps, occ } = setup();
    const ada = student('Ada', ps, 'reg-ada');
    zoom.instances.set('ZPS', [
      { uuid: 'u-jan3', startedAt: JAN3_NOON + 25 * 60 },
      { uuid: 'u-jan10', startedAt: JAN10_NOON - 5 * 60 },
    ]);
    zoom.participants.set('u-jan3', [seg('Ada', JAN3_NOON + 25 * 60, 90, { reg: 'reg-ada' })]);
    zoom.participants.set('u-jan10', [seg('Ada', JAN10_NOON, 15, { reg: 'reg-ada' })]);

    await pullAttendance();
    const st = attendanceView().sections[0]!.students.find((s) => s.applicationId === ada.appId)!;
    expect(st.cells[occ.get('problem_session:2027-01-03')!]?.minutes).toBe(90);
    expect(st.cells[occ.get('problem_session:2027-01-10')!]?.minutes).toBe(15);
  });

  it('waits for the report, replaces rather than duplicates, and stops once settled', async () => {
    const { ps, occ } = setup();
    student('Ada', ps, 'reg-ada');
    const jan3 = occ.get('problem_session:2027-01-03')!;
    zoom.instances.set('ZPS', [{ uuid: 'u-jan3', startedAt: JAN3_NOON }]);
    zoom.participants.set('u-jan3', [seg('Ada', JAN3_NOON, 60, { reg: 'reg-ada' })]);

    // Ten minutes after the end: too soon.
    vi.setSystemTime(new Date((JAN3_NOON + 130 * 60) * 1000));
    await pullAttendance();
    expect(zoom.reportCalls).toEqual([]);

    // Forty minutes after: pulled.
    vi.setSystemTime(new Date((JAN3_NOON + 160 * 60) * 1000));
    await pullAttendance();
    expect(zoom.reportCalls).toEqual(['u-jan3']);

    // The timer again, an hour later: not yet due for a repeat. Refresh forces it.
    vi.setSystemTime(new Date((JAN3_NOON + 220 * 60) * 1000));
    await pullAttendance();
    expect(zoom.reportCalls).toHaveLength(1);
    zoom.participants.set('u-jan3', [seg('Ada', JAN3_NOON, 75, { reg: 'reg-ada' })]);
    await pullAttendance({ force: true });
    expect(zoom.reportCalls).toHaveLength(2);
    const rows = db.select().from(schema.zoomAttendance).all().filter((r) => r.occurrenceId === jan3);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.seconds).toBe(75 * 60);

    // A day later it is settled once pulled, and then left alone.
    vi.setSystemTime(new Date((JAN3_NOON + 26 * 3600) * 1000));
    await pullAttendance();
    const calls = zoom.reportCalls.filter((u) => u === 'u-jan3').length;
    await pullAttendance({ force: true });
    expect(zoom.reportCalls.filter((u) => u === 'u-jan3').length).toBe(calls);
  });
});

describe('the admin page', () => {
  it('is admin-only', async () => {
    setup();
    const ada = student('Ada');
    const adminId = nanoid();
    db.insert(schema.user).values({ id: adminId, email: 'admin@example.com', createdAt: now() }).run();
    db.insert(schema.userRole).values({ userId: adminId, role: 'admin' }).run();

    expect((await asUser(ada.userId, 'GET', '/api/admin/attendance')).statusCode).toBe(403);
    expect((await asUser(ada.userId, 'POST', '/api/admin/attendance/pull')).statusCode).toBe(403);

    const res = await asUser(adminId, 'GET', '/api/admin/attendance');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.sections[0].label).toBe('TOPOLOGY-1');
    expect(body.sections[0].students).toHaveLength(1);
    // Only sessions that have started are listed.
    expect(body.sections[0].sessions.every((s: { startsAt: number }) => s.startsAt <= now())).toBe(true);
  });
});
