/*
 * Marketing-email consent: the student's box (from their application) and
 * the guardian's two boxes (from the sign-off page). Thin: everything that
 * matters is in services/marketing.ts.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { requireAuth } from '../auth/session.js';
import { resolveApplicantApplication } from '../services/applications.js';
import {
  NotYourApplication,
  StaleWording,
  guardianAuthorizeStudent,
  guardianOptIn,
  guardianWithdraw,
  studentOptIn,
  studentWithdraw,
  type Evidence,
} from '../services/marketing.js';

const OptInBody = z.object({ wordingVersion: z.string().min(1).max(100) });

function evidence(req: FastifyRequest): Evidence {
  const ua = req.headers['user-agent'];
  return { ip: req.ip ?? null, userAgent: typeof ua === 'string' ? ua.slice(0, 500) : null };
}

function fail(reply: FastifyReply, err: unknown): FastifyReply {
  if (err instanceof StaleWording) {
    return reply.code(409).send({ error: 'stale_wording', expected: err.expected });
  }
  if (err instanceof NotYourApplication) return reply.code(404).send({ error: 'not_found' });
  throw err;
}

export async function registerMarketingRoutes(app: FastifyInstance): Promise<void> {
  /* -------- the student -------- */

  app.post('/api/marketing/me/opt-in', { preHandler: requireAuth('applicant') }, async (req, reply) => {
    const parsed = OptInBody.safeParse(req.body);
    if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
    const appRow = resolveApplicantApplication(req.currentUser!.id);
    try {
      return { state: studentOptIn(req.currentUser!.id, appRow.id, parsed.data.wordingVersion, evidence(req)) };
    } catch (err) {
      return fail(reply, err);
    }
  });

  app.post('/api/marketing/me/withdraw', { preHandler: requireAuth('applicant') }, async (req) => {
    const appRow = resolveApplicantApplication(req.currentUser!.id);
    return { state: studentWithdraw(req.currentUser!.id, appRow.id, evidence(req)) };
  });

  /* -------- the guardian -------- */

  const guardianRoute = (
    path: string,
    act: (guardianUserId: string, appId: string, body: unknown, ev: Evidence) => unknown,
  ) =>
    app.post(path, { preHandler: requireAuth('guardian') }, async (req, reply) => {
      const { appId } = req.params as { appId: string };
      try {
        return act(req.currentUser!.id, appId, req.body, evidence(req));
      } catch (err) {
        if (err instanceof z.ZodError) return reply.code(400).send({ error: 'invalid_body' });
        return fail(reply, err);
      }
    });

  guardianRoute('/api/parent/applicant/:appId/marketing/opt-in', (g, a, body, ev) =>
    guardianOptIn(g, a, OptInBody.parse(body).wordingVersion, ev),
  );
  guardianRoute('/api/parent/applicant/:appId/marketing/withdraw', (g, a, _body, ev) =>
    guardianWithdraw(g, a, ev),
  );
  guardianRoute('/api/parent/applicant/:appId/marketing/authorize-student', (g, a, body, ev) =>
    guardianAuthorizeStudent(g, a, OptInBody.parse(body).wordingVersion, ev),
  );
}
