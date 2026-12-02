/*
 * Starting a Winter 2027 application, with applications open.
 *
 * APPLICATIONS_OPEN is a constant (false until Phase 1 ships), so it is
 * mocked here: what is under test is what happens once it is true.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { eq } from 'drizzle-orm';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

const sentEmails: { to: string; subject: string }[] = [];
vi.mock('../src/integrations/email/ses.js', () => ({
  sendEmail: vi.fn(async (p: { to: string; subject: string }) => {
    sentEmails.push({ to: p.to, subject: p.subject });
  }),
}));
vi.mock('@rp2/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@rp2/shared')>()),
  APPLICATIONS_OPEN: true,
}));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { authorizeOfferActor } = await import('../src/services/offers.js');
const { inviteApplicant } = await import('../src/services/guardian.js');
const { startApplication } = await import('../src/services/applications.js');

type App = Awaited<ReturnType<typeof build>>;
let app: App;
const now = () => Math.floor(Date.now() / 1000);

function login(userId: string): string {
  const sid = nanoid();
  db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
  return app.signCookie(sid);
}

function call(userId: string, method: 'GET' | 'POST' | 'PATCH', url: string, payload?: unknown) {
  return app.inject({
    method,
    url,
    headers: { cookie: `rp2_sid=${login(userId)}` },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });
}

function answer(applicationId: string, key: string, value: unknown) {
  db.insert(schema.applicationResponse)
    .values({ applicationId, questionKey: key, value: JSON.stringify(value), updatedAt: now() })
    .run();
}

/** A student with a fall application in `status`, a fully answered form, and a linked guardian. */
function seed(status: 'enrolled' | 'rejected' | 'draft' | 'awaiting_guardian') {
  const studentId = nanoid();
  const guardianId = nanoid();
  const fallId = nanoid();
  db.insert(schema.user)
    .values([
      { id: studentId, email: 'student@example.com', dob: '2010-05-01', createdAt: now() },
      { id: guardianId, email: 'parent@example.com', createdAt: now() },
    ])
    .run();
  db.insert(schema.userRole)
    .values([
      { userId: studentId, role: 'applicant', grantedAt: now() },
      { userId: guardianId, role: 'guardian', grantedAt: now() },
    ])
    .run();
  db.insert(schema.guardianLink)
    .values({
      id: nanoid(),
      applicantUserId: studentId,
      guardianUserId: guardianId,
      relationship: 'parent',
      createdAt: now(),
      acceptedAt: now(),
    })
    .run();
  db.insert(schema.application)
    .values({
      id: fallId,
      applicantUserId: studentId, guardianUserId: guardianId,
      status,
      submittedAt: status === 'draft' ? null : now(),
    })
    .run();
  if (status === 'enrolled') {
    db.insert(schema.offer)
      .values({ id: nanoid(), applicationId: fallId, courseKey: 'cgt', section: 'CGT-2', response: 'accepted', notifiedAt: now() })
      .run();
  }
  answer(fallId, 'student_legal_name', 'Ada Lovelace');
  answer(fallId, 'student_grade_level', '10');
  answer(fallId, 'student_school', 'Analytical High');
  answer(fallId, 'student_timezone', 'Europe/London');
  answer(fallId, 'guardian_name', 'Anne Byron');
  answer(fallId, 'guardian_email', 'parent@example.com');
  answer(fallId, 'past_math_experiences', 'Notes on the Engine');
  answer(fallId, 'math_stuck_story', 'An essay');
  answer(fallId, 'course_preferences', ['cgt', 'topology']);
  answer(fallId, 'availability', [{ weekday: 0, startMin: 600, endMin: 720 }]);
  answer(fallId, 'aid_level', 'partial');
  return { studentId, guardianId, fallId };
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  sentEmails.length = 0;
  db.delete(schema.offer).run();
  db.delete(schema.applicationResponse).run();
  db.delete(schema.application).run();
  db.delete(schema.applicantProfile).run();
  db.delete(schema.guardianLink).run();
  db.delete(schema.magicLinkToken).run();
  db.delete(schema.session).run();
  db.delete(schema.userRole).run();
  db.delete(schema.user).run();
});

describe('a fall student viewing their portal', () => {
  it('is offered a winter application rather than given one', async () => {
    const s = seed('enrolled');
    const res = await call(s.studentId, 'GET', '/api/application/me');
    expect(res.json()).toMatchObject({
      id: s.fallId,
      canStartApplication: true,
      applicationTerm: 'winter-2027',
    });
  });
});

describe('starting a winter application', () => {
  it('classifies a fall student as returning_student, with their course', async () => {
    const s = seed('enrolled');
    const res = await call(s.studentId, 'POST', '/api/application/me/start');
    expect(res.statusCode).toBe(200);
    const view = res.json();
    expect(view).toMatchObject({
      term: 'winter-2027',
      status: 'draft',
      applicantType: 'returning_student',
      previousCoursesCompleted: [{ courseKey: 'cgt', term: 'fall-2026' }],
      canStartApplication: false,
    });
    const row = db.select().from(schema.application).where(eq(schema.application.id, view.id)).get()!;
    expect(JSON.parse(row.previousApplicationIds!)).toEqual([s.fallId]);
  });

  it('classifies a rejected fall applicant as returning_applicant', async () => {
    const s = seed('rejected');
    const res = await call(s.studentId, 'POST', '/api/application/me/start');
    expect(res.json()).toMatchObject({ applicantType: 'returning_applicant', previousCoursesCompleted: [] });
  });

  it.each(['draft', 'awaiting_guardian'] as const)(
    'treats a fall applicant who never finished (%s) as new, with nothing prefilled',
    async (status) => {
      const s = seed(status);
      const res = await call(s.studentId, 'POST', '/api/application/me/start');
      expect(res.json().applicantType).toBe('new');
      // Not even the guardian: they name one afresh, like any new applicant.
      expect(res.json().responses).toEqual({});
      expect(res.json().guardian.hasLink).toBe(false);
    },
  );

  it('prefills details and activities, but not courses, availability, essays or aid', async () => {
    const s = seed('rejected');
    const { responses } = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    expect(responses).toMatchObject({
      student_legal_name: 'Ada Lovelace',
      student_grade_level: '10', // same school year: not bumped
      student_school: 'Analytical High',
      student_timezone: 'Europe/London',
      guardian_name: 'Anne Byron',
      guardian_email: 'parent@example.com',
      past_math_experiences: 'Notes on the Engine',
    });
    for (const key of ['course_preferences', 'availability', 'math_stuck_story', 'aid_level']) {
      expect(responses).not.toHaveProperty(key);
    }
  });

  it('does not touch the fall application', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    const fall = db.select().from(schema.application).where(eq(schema.application.id, s.fallId)).get()!;
    expect(fall.status).toBe('enrolled');
    expect(fall.term).toBe('fall-2026');
  });

  it('emails the already-linked guardian, since saving their email again would not', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    expect(sentEmails).toHaveLength(1);
    expect(sentEmails[0]).toMatchObject({ to: 'parent@example.com' });
    expect(sentEmails[0]!.subject).toContain('Ada Lovelace');
  });

  it('is idempotent: a second start returns the same application and sends nothing more', async () => {
    const s = seed('enrolled');
    const a = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    const b = (await call(s.studentId, 'POST', '/api/application/me/start')).json();
    expect(b.id).toBe(a.id);
    expect(sentEmails).toHaveLength(1);
    expect(db.select().from(schema.application).all()).toHaveLength(2);
  });

  it('lets the winter draft be edited while the fall application stays locked', async () => {
    const s = seed('enrolled');
    await call(s.studentId, 'POST', '/api/application/me/start');
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { student_school: 'New School' },
    });
    expect(res.statusCode).toBe(200);
    const fallSchool = db
      .select()
      .from(schema.applicationResponse)
      .where(eq(schema.applicationResponse.applicationId, s.fallId))
      .all()
      .find((r) => r.questionKey === 'student_school');
    expect(JSON.parse(fallSchool!.value)).toBe('Analytical High');
  });
});

describe('naming a different guardian for the new term', () => {
  /** A fall student whose winter application has been started (guardian A carried over). */
  async function started() {
    const s = seed('enrolled');
    // The service, not the route: the route's rate limit is shared across
    // this whole file's requests.
    const winter = await startApplication(s.studentId);
    sentEmails.length = 0;
    return { ...s, winterId: winter.id };
  }

  function guardianOf(appId: string) {
    return db.select().from(schema.application).where(eq(schema.application.id, appId)).get()!
      .guardianUserId;
  }

  function userByEmail(email: string) {
    return db.select().from(schema.user).where(eq(schema.user.email, email)).get()!;
  }

  it('carries the fall guardian onto the winter application', async () => {
    const s = await started();
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });

  it('lets the student switch, for the winter application only', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com', guardian_name: 'Other Parent' },
    });
    expect(res.statusCode).toBe(200);

    const other = userByEmail('other@example.com');
    expect(guardianOf(s.winterId)).toBe(other.id);
    expect(guardianOf(s.fallId)).toBe(s.guardianId);
    expect(sentEmails.map((e) => e.to)).toEqual(['other@example.com']);
  });

  it("shows each guardian only their own term's application", async () => {
    const s = await started();
    await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    const other = userByEmail('other@example.com');
    db.insert(schema.userRole).values({ userId: other.id, role: 'guardian', grantedAt: now() }).run();

    const ids = async (userId: string) =>
      (await call(userId, 'GET', '/api/parent/me')).json().applicants.map(
        (a: { applicationId: string }) => a.applicationId,
      );
    expect(await ids(s.guardianId)).toEqual([s.fallId]);
    expect(await ids(other.id)).toEqual([s.winterId]);

    // And neither can open, or act on an offer for, the other's.
    expect((await call(s.guardianId, 'GET', `/api/parent/applicant/${s.winterId}`)).statusCode).toBe(404);
    expect((await call(other.id, 'GET', `/api/parent/applicant/${s.fallId}`)).statusCode).toBe(404);
    expect(authorizeOfferActor(other.id, s.fallId)).toBeNull();
    expect(authorizeOfferActor(s.guardianId, s.fallId)?.kind).toBe('guardian');
  });

  it('does not re-invite the same, already-accepted guardian on every save', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'parent@example.com', guardian_name: 'Anne Byron' },
    });
    expect(res.statusCode).toBe(200);
    expect(sentEmails).toEqual([]);
  });

  it('locks the email once the named guardian has started on this application', async () => {
    const s = await started();
    let me = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(me.guardian.emailLocked).toBe(false);

    answer(s.winterId, 'guardian_signature', 'Anne Byron');
    me = (await call(s.studentId, 'GET', '/api/application/me')).json();
    expect(me.guardian.emailLocked).toBe(true);

    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: 'guardian_email_locked', reason: 'guardian_started' });
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });

  it('does not count having accepted an earlier invite as starting', async () => {
    const s = await started();
    // Guardian A accepted (in fall) and completed the fall application...
    db.update(schema.application)
      .set({ guardianSubmittedAt: now() })
      .where(eq(schema.application.id, s.fallId))
      .run();
    // ...which says nothing about winter.
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'other@example.com' },
    });
    expect(res.statusCode).toBe(200);
  });

  it('still refuses the student’s own address', async () => {
    const s = await started();
    const res = await call(s.studentId, 'PATCH', '/api/application/me/responses', {
      responses: { guardian_email: 'student@example.com' },
    });
    expect(res.json()).toEqual({ error: 'guardian_email_locked', reason: 'same_as_applicant' });
  });

  it('will not let a different parent account claim a student another guardian is named for', async () => {
    const s = await started();
    const strangerId = nanoid();
    db.insert(schema.user).values({ id: strangerId, email: 'stranger@example.com', createdAt: now() }).run();
    db.insert(schema.userRole).values({ userId: strangerId, role: 'guardian', grantedAt: now() }).run();
    const result = await inviteApplicant({
      guardianUserId: strangerId,
      applicantEmail: 'student@example.com',
      relationship: 'parent',
    });
    expect(result).toEqual({ ok: false, reason: 'applicant_linked_elsewhere' });
    expect(guardianOf(s.winterId)).toBe(s.guardianId);
  });
});
