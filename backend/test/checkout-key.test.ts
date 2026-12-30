/*
 * The Checkout idempotency key must differ between the student and the
 * guardian. Stripe rejects a reused key whose request parameters differ, and
 * customer_email is the payer's own address — so a shared key meant a parent
 * paying after the student's attempt got "Keys for idempotent requests can
 * only be used with the same parameters".
 */
import { describe, it, expect, vi } from 'vitest';
import { nanoid } from 'nanoid';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';

type Call = { idempotencyKey: string; customerEmail: string };
const calls: Call[] = [];

vi.mock('../src/integrations/stripe/index.js', async (orig) => ({
  ...(await orig<typeof import('../src/integrations/stripe/index.js')>()),
  paymentsEnabled: () => true,
  createCheckoutSession: vi.fn(async (input: Call) => {
    calls.push(input);
    return { sessionId: `cs_${nanoid()}`, url: 'https://checkout.example/x' };
  }),
}));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { startCheckout } = await import('../src/services/payments.js');

runMigrations();

const now = () => Math.floor(Date.now() / 1000);

describe('checkout idempotency key', () => {
  it('reuses a key for one payer but not across student and guardian', async () => {
    const studentId = nanoid();
    const guardianId = nanoid();
    const appId = nanoid();
    db.insert(schema.user)
      .values([
        { id: studentId, email: 'kid@example.com', createdAt: now() },
        { id: guardianId, email: 'mom@example.com', createdAt: now() },
      ])
      .run();
    db.insert(schema.application)
      .values({
        id: appId,
        applicantUserId: studentId,
        guardianUserId: guardianId,
        term: 'winter-2027',
        status: 'awaiting_payment',
        createdAt: now(),
        updatedAt: now(),
        submittedAt: now(),
      })
      .run();
    db.insert(schema.offer)
      .values({
        id: nanoid(),
        applicationId: appId,
        amountDueCents: 225000,
        enrollmentDeadline: '2099-01-01',
        response: 'accepted',
        respondedAt: now(),
        notifiedAt: now(),
      })
      .run();

    const student = {
      userId: studentId,
      kind: 'student' as const,
      email: 'kid@example.com',
      applicantUserId: studentId,
    };
    const guardian = {
      userId: guardianId,
      kind: 'guardian' as const,
      email: 'mom@example.com',
      applicantUserId: studentId,
    };

    await startCheckout(appId, student);
    await startCheckout(appId, student);
    await startCheckout(appId, guardian);

    expect(calls).toHaveLength(3);
    expect(calls[0]!.idempotencyKey).toBe(calls[1]!.idempotencyKey);
    expect(calls[2]!.idempotencyKey).not.toBe(calls[0]!.idempotencyKey);
    expect(calls[2]!.customerEmail).toBe('mom@example.com');
  });
});
