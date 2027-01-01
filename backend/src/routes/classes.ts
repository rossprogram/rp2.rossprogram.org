import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../env.js';
import { requireAuth } from '../auth/session.js';
import { applicationIdForApplicant } from '../services/agreements.js';
import { JoinError, classesFor, joinUrlFor } from '../services/zoom-meetings.js';

/*
 * A student's class sessions and their Join button.
 *
 * The Join link is a redirect through here rather than the Zoom link itself,
 * so a personal link never sits in a page anyone can copy ahead of time, the
 * click is checked against the student's own section and the clock, and
 * every click is logged.
 */
const Params = z.object({ occurrenceId: z.string().min(1).max(64) });

export async function registerClassRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/classes', { preHandler: requireAuth() }, async (req, reply) => {
    const appId = applicationIdForApplicant(req.currentUser!.id);
    const view = appId ? classesFor(appId) : null;
    if (!view) return reply.code(404).send({ error: 'not_enrolled' });
    return view;
  });

  app.get('/api/classes/join/:occurrenceId', { preHandler: requireAuth() }, async (req, reply) => {
    const parsed = Params.safeParse(req.params);
    const appId = applicationIdForApplicant(req.currentUser!.id);
    if (!parsed.success || !appId) return reply.redirect(`${env.APP_URL}/classes?join=not_yours`);
    try {
      const url = await joinUrlFor(appId, parsed.data.occurrenceId);
      return reply.redirect(url);
    } catch (err) {
      if (err instanceof JoinError) return reply.redirect(`${env.APP_URL}/classes?join=${err.code}`);
      req.log.error({ err }, 'zoom join failed');
      return reply.redirect(`${env.APP_URL}/classes?join=error`);
    }
  });
}
