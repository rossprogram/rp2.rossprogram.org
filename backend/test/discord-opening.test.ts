/*
 * Winter 2027 as the term in class, with its Discord held until January 2.
 *
 * Offers go out and tuition is paid in late December, but nobody may join
 * the server, or be given a winter section role, before the term's
 * discordOpens date. The gate sits in syncMember, so it covers every path in:
 * the Join button, the admin reconcile, and the re-sync after a publish.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
import { nanoid } from 'nanoid';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { build } = await import('../src/server.js');
const { syncMember } = await import('../src/services/discord-sync.js');
const { CURRENT_TERM_KEY, agreementsFor, discordOpenFor, discordOpensOn } = await import('@rp2/shared');

type App = Awaited<ReturnType<typeof build>>;
let app: App;

const DEC_24 = new Date('2026-12-24T17:00:00Z');
// 00:30 on January 2 in New York.
const JAN_2 = new Date('2027-01-02T05:30:00Z');
// 23:30 on January 1 in New York, already January 2 in UTC.
const NEW_YEARS_NIGHT = new Date('2027-01-02T04:30:00Z');

const now = () => Math.floor(Date.now() / 1000);

/** A winter student who has accepted, owes nothing, and signed everything. */
function clearedWinterStudent() {
  const studentId = nanoid();
  const appId = nanoid();
  db.insert(schema.user).values({ id: studentId, email: `${studentId}@example.com`, createdAt: now() }).run();
  db.insert(schema.userRole).values({ userId: studentId, role: 'applicant', grantedAt: now() }).run();
  db.insert(schema.application)
    .values({ id: appId, applicantUserId: studentId, status: 'enrolled', term: 'winter-2027' })
    .run();
  db.insert(schema.offer)
    .values({
      id: nanoid(),
      applicationId: appId,
      courseKey: 'topology',
      section: 'TOPOLOGY-1',
      cohort: '1',
      amountDueCents: 0,
      aidAmountCents: 225_000,
      response: 'accepted',
      notifiedAt: now(),
    })
    .run();
  db.insert(schema.applicationResponse)
    .values({ applicationId: appId, questionKey: 'student_legal_name', value: JSON.stringify('Ada Lovelace'), updatedAt: now() })
    .run();
  for (const doc of agreementsFor('winter-2027')) {
    for (const signerKind of doc.signers) {
      db.insert(schema.agreementSignature)
        .values({
          id: nanoid(),
          applicationId: appId,
          document: doc.key,
          signerKind,
          signerUserId: studentId,
          typedName: 'Ada Lovelace',
          documentVersion: doc.version,
          documentHash: 'x',
        })
        .run();
    }
  }
  return { studentId, appId };
}

beforeAll(async () => {
  runMigrations();
  app = await build();
  await app.ready();
});

beforeEach(() => {
  // Only Date: fake timers would stall the server's own async work.
  vi.useFakeTimers({ toFake: ['Date'] });
  db.delete(schema.agreementSignature).run();
  db.delete(schema.offer).run();
  db.delete(schema.applicationResponse).run();
  db.delete(schema.application).run();
  db.delete(schema.session).run();
  db.delete(schema.userRole).run();
  db.delete(schema.user).run();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Winter 2027 in class', () => {
  it('is the term in class now', () => {
    expect(CURRENT_TERM_KEY).toBe('winter-2027');
  });
});

describe("the term's Discord opening date", () => {
  it('holds winter until January 2 in New York, and never held fall', () => {
    expect(discordOpenFor('winter-2027', DEC_24)).toBe(false);
    expect(discordOpenFor('winter-2027', NEW_YEARS_NIGHT)).toBe(false);
    expect(discordOpenFor('winter-2027', JAN_2)).toBe(true);
    expect(discordOpenFor('fall-2026', DEC_24)).toBe(true);
    expect(discordOpensOn('winter-2027', DEC_24)).toBe('2027-01-02');
    expect(discordOpensOn('winter-2027', JAN_2)).toBeNull();
  });
});

describe('syncing a cleared winter student', () => {
  it('does nothing before January 2, whatever triggered it', async () => {
    vi.setSystemTime(DEC_24);
    const s = clearedWinterStudent();
    expect(await syncMember(s.appId)).toEqual({ status: 'skipped', reason: 'discord_not_open' });
  });

  it('goes ahead from January 2', async () => {
    vi.setSystemTime(JAN_2);
    const s = clearedWinterStudent();
    // Past the gate: it now stops only because this student never linked.
    expect(await syncMember(s.appId)).toEqual({ status: 'skipped', reason: 'no_discord_link' });
  });
});

describe('the agreements page', () => {
  async function discordBlock(studentId: string) {
    const sid = nanoid();
    db.insert(schema.session).values({ id: sid, userId: studentId, createdAt: now(), expiresAt: now() + 3600 }).run();
    const res = await app.inject({
      method: 'GET',
      url: '/api/agreements',
      headers: { cookie: `rp2_sid=${app.signCookie(sid)}` },
    });
    return res.json().discord;
  }

  it('says when Discord opens, until it does', async () => {
    vi.setSystemTime(DEC_24);
    const s = clearedWinterStudent();
    expect((await discordBlock(s.studentId)).opensOn).toBe('2027-01-02');
    vi.setSystemTime(JAN_2);
    expect((await discordBlock(s.studentId)).opensOn).toBeNull();
  });
});
