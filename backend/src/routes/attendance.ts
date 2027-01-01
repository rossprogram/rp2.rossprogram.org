import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { TERM_KEYS } from '@rp2/shared';
import { requireAuth } from '../auth/session.js';
import { zoomEnabled } from '../integrations/zoom/index.js';
import { attendanceView, pullAttendance } from '../services/attendance.js';

/*
 * Admin attendance: who was in each section's Zoom sessions.
 *
 * The data is pulled from Zoom on a timer (see server.ts) and on demand from
 * the Refresh button here; reading the page never calls Zoom.
 */
const TermQuery = z.object({ term: z.enum(TERM_KEYS).optional() });

export async function registerAttendanceRoutes(app: FastifyInstance): Promise<void> {
  app.get('/api/admin/attendance', { preHandler: requireAuth('admin') }, async (req) => {
    const { term } = TermQuery.parse(req.query);
    return { ...attendanceView({ term }), zoomEnabled: zoomEnabled() };
  });

  app.post('/api/admin/attendance/pull', { preHandler: requireAuth('admin') }, async (req, reply) => {
    if (!zoomEnabled()) return reply.code(409).send({ error: 'zoom_disabled' });
    const { term } = TermQuery.parse(req.body ?? {});
    return pullAttendance({ term, force: true });
  });
}
