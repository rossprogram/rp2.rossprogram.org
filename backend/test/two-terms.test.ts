/*
 * A student enrolled in Fall 2026 who also applies for Winter 2027.
 *
 * Fall is still running when winter applications open, and current students
 * are explicitly allowed to apply. The moment one of them has a winter draft
 * they own two application rows, and every lookup that used to find "the"
 * application by user could pick the wrong one: Discord sync stripping a fall
 * role, the agreements page opening an empty draft, a mentor's roster losing
 * a student. These tests pin each of those lookups to the right row.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nanoid } from 'nanoid';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

/*
 * These fixtures are fall students in the term in class. What they test (how
 * sync, rosters and chase lists treat that term's students) does not depend
 * on which term it is, so the term in class is pinned to fall here rather
 * than every fixture being rewritten each term. Discord is open for fall.
 */
vi.mock('@rp2/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@rp2/shared')>()),
  CURRENT_TERM_KEY: 'fall-2026',
  TERM_KEY: 'fall-2026',
}));

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { applicationForDiscordUser } = await import('../src/services/discord-sync.js');
const { outstandingFamilies, suspectSignatures } = await import('../src/services/agreements.js');
const { surveyFamilies } = await import('../src/services/surveys.js');
const { mentorView } = await import('../src/services/mentor.js');
const { buildTemplate, loadCurrentRows } = await import('../src/services/offers.js');
const { resolveApplicantApplication, getOrCreateApplicationForTerm, isDraftFrozen } = await import(
  '../src/services/applications.js'
);
const { listApplications } = await import('../src/services/admin.js');

type App = Awaited<ReturnType<typeof build>>;
let app: App;

const now = () => Math.floor(Date.now() / 1000);

function login(userId: string): string {
  const sid = nanoid();
  db.insert(schema.session).values({ id: sid, userId, createdAt: now(), expiresAt: now() + 3600 }).run();
  return app.signCookie(sid);
}

async function get(userId: string, url: string) {
  return app.inject({ method: 'GET', url, headers: { cookie: `rp2_sid=${login(userId)}` } });
}

/**
 * A fall student, enrolled in TOPOLOGY-1, with a guardian and a linked
 * Discord account. `winter` adds a winter application in the given status.
 */
function seed(opts: { winter?: 'draft' | 'enrolled' } = {}) {
  const studentId = nanoid();
  const guardianId = nanoid();
  const fallId = nanoid();
  const winterId = nanoid();

  db.insert(schema.user)
    .values([
      { id: studentId, email: 'student@example.com', createdAt: now() },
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

  // No `term`: the column default is what every pre-existing row got.
  db.insert(schema.application)
    .values({ id: fallId, applicantUserId: studentId, guardianUserId: guardianId, status: 'enrolled', submittedAt: now() })
    .run();
  db.insert(schema.offer)
    .values({
      id: nanoid(),
      applicationId: fallId,
      courseKey: 'topology',
      section: 'TOPOLOGY-1',
      amountDueCents: 0,
      aidAmountCents: 150_000,
      response: 'accepted',
      notifiedAt: now(),
    })
    .run();

  if (opts.winter) {
    db.insert(schema.application)
      .values({
        id: winterId,
        applicantUserId: studentId, guardianUserId: guardianId,
        status: opts.winter,
        term: 'winter-2027',
        submittedAt: opts.winter === 'draft' ? null : now(),
      })
      .run();
    if (opts.winter === 'enrolled') {
      // Same label as the fall section: labels are only unique within a term.
      db.insert(schema.offer)
        .values({
          id: nanoid(),
          applicationId: winterId,
          courseKey: 'topology',
          section: 'TOPOLOGY-1',
          amountDueCents: 0,
          aidAmountCents: 225_000,
          response: 'accepted',
          notifiedAt: now(),
        })
        .run();
    }
  }

  db.insert(schema.discordLink)
    .values({ userId: studentId, discordUserId: 'discord-1', linkedAt: now() })
    .run();

  return { studentId, guardianId, fallId, winterId };
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  db.delete(schema.sectionStaff).run();
  db.delete(schema.section).run();
  db.delete(schema.discordLink).run();
  db.delete(schema.offer).run();
  db.delete(schema.applicationResponse).run();
  db.delete(schema.application).run();
  db.delete(schema.applicantProfile).run();
  db.delete(schema.guardianLink).run();
  db.delete(schema.session).run();
  db.delete(schema.userRole).run();
  db.delete(schema.user).run();
});

describe('one application per user per term', () => {
  it('backfills existing rows as fall-2026', () => {
    const s = seed();
    const row = loadCurrentRows('fall-2026').get(s.fallId);
    expect(row).toBeDefined();
    expect(row!.tuitionCents).toBe(150_000);
  });

  it('allows a second application in a new term, but not a second in the same term', () => {
    const s = seed({ winter: 'draft' });
    expect(() =>
      db.insert(schema.application)
        .values({ id: nanoid(), applicantUserId: s.studentId, term: 'winter-2027' })
        .run(),
    ).toThrow(/UNIQUE/);
  });

  it('getOrCreateApplicationForTerm returns the existing row rather than making another', () => {
    const s = seed({ winter: 'draft' });
    expect(getOrCreateApplicationForTerm(s.studentId, 'winter-2027').id).toBe(s.winterId);
    expect(getOrCreateApplicationForTerm(s.studentId, 'fall-2026').id).toBe(s.fallId);
  });
});

describe("the student's own application pages", () => {
  it('show the fall enrollment until a winter application is started, and never start one on view', async () => {
    const s = seed();
    const res = await get(s.studentId, '/api/application/me');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ id: s.fallId, status: 'enrolled', term: 'fall-2026' });
    // Viewing did not create a winter row.
    expect(resolveApplicantApplication(s.studentId).id).toBe(s.fallId);
    expect(listApplications({ includeDrafts: true })).toHaveLength(1);
  });

  it('show the winter application once it exists', async () => {
    const s = seed({ winter: 'draft' });
    const res = await get(s.studentId, '/api/application/me');
    expect(res.json()).toMatchObject({ id: s.winterId, status: 'draft', term: 'winter-2027' });
  });

  it('start a brand-new applicant in the application term', () => {
    const id = nanoid();
    db.insert(schema.user).values({ id, email: 'new@example.com', createdAt: now() }).run();
    expect(resolveApplicantApplication(id).term).toBe('winter-2027');
  });

  it('never let an old-term draft be edited, open or not', () => {
    expect(isDraftFrozen({ status: 'draft', term: 'fall-2026' })).toBe(true);
    expect(isDraftFrozen({ status: 'awaiting_guardian', term: 'fall-2026' })).toBe(false);
  });
});

describe('a fall student with a winter draft', () => {
  it('keeps the agreements page on the fall application', async () => {
    const s = seed({ winter: 'draft' });
    const res = await get(s.studentId, '/api/agreements');
    expect(res.statusCode).toBe(200);
    expect(res.json().applicationId).toBe(s.fallId);
    expect(res.json().enrolled).toBe(true);
  });

  it('keeps the survey on the fall application', async () => {
    const s = seed({ winter: 'draft' });
    const res = await get(s.studentId, '/api/survey');
    expect(res.statusCode).toBe(200);
    expect(res.json().applicationId).toBe(s.fallId);
    expect(res.json().section).toBe('TOPOLOGY-1');
  });

  it('keeps Discord /whois on the fall application', () => {
    const s = seed({ winter: 'draft' });
    expect(applicationForDiscordUser('discord-1')?.applicationId).toBe(s.fallId);
  });

  it('appears once in the agreement, signature and survey chase lists', () => {
    const s = seed({ winter: 'draft' });
    expect(outstandingFamilies().map((f) => f.applicationId)).toEqual([s.fallId]);
    expect(surveyFamilies().map((f) => f.applicationId)).toEqual([s.fallId]);
    expect(suspectSignatures().every((x) => x.applicationId === s.fallId)).toBe(true);
  });

  it('shows the parent both applications, newest term first', async () => {
    const s = seed({ winter: 'draft' });
    const res = await get(s.guardianId, '/api/parent/me');
    expect(res.statusCode).toBe(200);
    expect(res.json().applicants.map((a: { applicationId: string; term: string }) => [a.applicationId, a.term]))
      .toEqual([
        [s.winterId, 'winter-2027'],
        [s.fallId, 'fall-2026'],
      ]);
  });

  it('keeps the guardian status panel on the application being shown', async () => {
    const s = seed({ winter: 'draft' });
    db.update(schema.application)
      .set({ guardianSubmittedAt: now() })
      .where((await import('drizzle-orm')).eq(schema.application.id, s.fallId))
      .run();
    const res = await get(s.studentId, '/api/application/me');
    // The fall guardian sign-off must not count for the winter application.
    expect(res.json().id).toBe(s.winterId);
    expect(res.json().guardian.taskComplete).toBe(false);
  });
});

describe('a student enrolled in both terms', () => {
  it("lists only the current term's student on the mentor roster, despite the shared label", () => {
    const s = seed({ winter: 'enrolled' });
    db.insert(schema.section)
      .values({ id: nanoid(), term: 'fall-2026', courseKey: 'topology', number: 1, label: 'TOPOLOGY-1' })
      .run();
    const [sec] = mentorView('nobody', true, now());
    expect(sec!.students.map((x) => x.applicationId)).toEqual([s.fallId]);
  });

  it('sends agreements to the newest offer, which is the one still to sign', async () => {
    const s = seed({ winter: 'enrolled' });
    const res = await get(s.studentId, '/api/agreements');
    expect(res.json().applicationId).toBe(s.winterId);
  });

  it('appears once, for the term in class, in the agreement and survey chase lists', () => {
    const s = seed({ winter: 'enrolled' });
    expect(outstandingFamilies().map((f) => f.applicationId)).toEqual([s.fallId]);
    expect(surveyFamilies().map((f) => f.applicationId)).toEqual([s.fallId]);
  });

  it('keeps Discord /whois on the term in class', () => {
    const s = seed({ winter: 'enrolled' });
    expect(applicationForDiscordUser('discord-1')?.applicationId).toBe(s.fallId);
  });
});

describe('the offer spreadsheet', () => {
  it('only carries applications from the chosen term', () => {
    const s = seed({ winter: 'enrolled' });
    const fall = buildTemplate('csv', 'fall-2026').toString('utf8');
    const winter = buildTemplate('csv', 'winter-2027').toString('utf8');
    expect(fall).toContain(s.fallId);
    expect(fall).not.toContain(s.winterId);
    expect(winter).toContain(s.winterId);
    expect(winter).not.toContain(s.fallId);
  });

  it("checks each row against its own term's tuition", () => {
    const s = seed({ winter: 'enrolled' });
    expect(loadCurrentRows('fall-2026').get(s.fallId)!.tuitionCents).toBe(150_000);
    expect(loadCurrentRows('winter-2027').get(s.winterId)!.tuitionCents).toBe(225_000);
  });

  it('defaults the admin template to the application term', async () => {
    const s = seed({ winter: 'enrolled' });
    const adminId = nanoid();
    db.insert(schema.user).values({ id: adminId, email: 'admin@example.com', createdAt: now() }).run();
    db.insert(schema.userRole).values({ userId: adminId, role: 'admin', grantedAt: now() }).run();
    const res = await get(adminId, '/api/admin/offers/template');
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain(s.winterId);
    expect(res.body).not.toContain(s.fallId);
  });
});
