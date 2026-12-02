import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { APPLICATIONS_OPEN } from '@rp2/shared';
import { requireAuth } from '../auth/session.js';
import {
  completeGuardianPart,
  getGuardianApplicantView,
  inviteApplicant,
  listLinkedApplicants,
  patchGuardianTasks,
  reusableAidDocs,
  reuseAidDocs,
} from '../services/guardian.js';
import { guardianMarketingView } from '../services/marketing.js';
import {
  deleteFile,
  getFile,
  listFiles,
  registerFile,
  requestSignedUpload,
} from '../services/uploads.js';
import { db } from '../db/client.js';
import { application } from '../db/schema.js';
import { and, eq } from 'drizzle-orm';
import { getObject } from '../integrations/storage/index.js';

const PatchBody = z.object({
  guardianSignature: z.string().max(500).optional(),
  aidLevel: z.enum(['none', 'partial', 'full']).optional(),
});

const RegisterFileBody = z.object({
  storageKey: z.string().min(1),
  filename: z.string().min(1).max(256),
  contentType: z.string().min(1).max(200),
  size: z.number().int().positive(),
});

const SignBody = z.object({
  filename: z.string().min(1).max(256),
  contentType: z.string().min(1).max(200),
  size: z.number().int().positive(),
});

const ReuseBody = z.object({ sourceApplicationId: z.string().min(1).max(64) });

const InviteApplicantBody = z.object({
  applicantEmail: z.string().email().max(320),
  relationship: z.enum(['parent', 'guardian', 'other']).default('parent'),
});

function requireLinkedGuardian(
  guardianUserId: string,
  applicationId: string,
): { ok: true; applicantUserId: string } | { ok: false } {
  // The guardian named on this application, not any guardian the student
  // has ever had: see db/queries/guardians.ts.
  const row = db
    .select({ applicantUserId: application.applicantUserId })
    .from(application)
    .where(and(eq(application.id, applicationId), eq(application.guardianUserId, guardianUserId)))
    .get();
  if (!row) return { ok: false };
  return { ok: true, applicantUserId: row.applicantUserId };
}

export async function registerParentRoutes(app: FastifyInstance): Promise<void> {
  app.get(
    '/api/parent/me',
    { preHandler: requireAuth('guardian') },
    async (req) => {
      return { applicants: listLinkedApplicants(req.currentUser!.id) };
    },
  );

  app.post(
    '/api/parent/invite-applicant',
    {
      preHandler: requireAuth('guardian'),
      config: { rateLimit: { max: 10, timeWindow: '1 hour' } },
    },
    async (req, reply) => {
      // Inviting a student is how a parent starts a new application.
      if (!APPLICATIONS_OPEN) return reply.code(409).send({ error: 'applications_closed' });
      const parsed = InviteApplicantBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
      const result = await inviteApplicant({
        guardianUserId: req.currentUser!.id,
        applicantEmail: parsed.data.applicantEmail,
        relationship: parsed.data.relationship,
      });
      if (!result.ok) {
        return reply.code(409).send({ error: result.reason });
      }
      return { ok: true, alreadyLinked: result.alreadyLinked };
    },
  );

  app.get(
    '/api/parent/applicant/:appId',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const { appId } = req.params as { appId: string };
      const view = getGuardianApplicantView(req.currentUser!.id, appId);
      if (!view) return reply.code(404).send({ error: 'not_found' });
      const files = listFiles(appId).filter((f) => f.kind === 'aid_doc');
      return {
        applicant: view,
        files,
        reusableAidDocs: reusableAidDocs(req.currentUser!.id, appId),
        marketing: guardianMarketingView(req.currentUser!.id, appId),
      };
    },
  );

  app.patch(
    '/api/parent/applicant/:appId',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const parsed = PatchBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
      const { appId } = req.params as { appId: string };
      const result = patchGuardianTasks(req.currentUser!.id, appId, parsed.data);
      if (!result.ok) {
        return reply.code(result.reason === 'not_linked' ? 404 : 409).send({ error: result.reason });
      }
      return { ok: true };
    },
  );

  app.post(
    '/api/parent/applicant/:appId/complete',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const { appId } = req.params as { appId: string };
      const result = await completeGuardianPart(req.currentUser!.id, appId);
      if (!result.ok) {
        const code = result.reason === 'not_linked' ? 404 : 409;
        return reply.code(code).send({ error: result.reason });
      }
      return { ok: true, status: result.status };
    },
  );

  app.post(
    '/api/parent/applicant/:appId/uploads/sign',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const parsed = SignBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
      const { appId } = req.params as { appId: string };
      const link = requireLinkedGuardian(req.currentUser!.id, appId);
      if (!link.ok) return reply.code(404).send({ error: 'not_found' });
      const result = await requestSignedUpload({
        userId: req.currentUser!.id,
        applicationId: appId,
        kind: 'aid_doc',
        filename: parsed.data.filename,
        contentType: parsed.data.contentType,
        size: parsed.data.size,
      });
      if (!result.ok) return reply.code(400).send({ error: result.reason });
      return {
        ticket: {
          uploadUrl: result.ticket.uploadUrl,
          storageKey: result.ticket.key,
          expiresAt: result.ticket.expiresAt,
        },
      };
    },
  );

  app.post(
    '/api/parent/applicant/:appId/files',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const parsed = RegisterFileBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
      const { appId } = req.params as { appId: string };
      const link = requireLinkedGuardian(req.currentUser!.id, appId);
      if (!link.ok) return reply.code(404).send({ error: 'not_found' });
      const row = await registerFile({
        applicationId: appId,
        kind: 'aid_doc',
        storageKey: parsed.data.storageKey,
        filename: parsed.data.filename,
        contentType: parsed.data.contentType,
        size: parsed.data.size,
        uploadedByUserId: req.currentUser!.id,
      });
      return { file: row };
    },
  );

  // Attach aid documents this guardian already uploaded for another
  // application, instead of uploading them again.
  app.post(
    '/api/parent/applicant/:appId/aid-docs/reuse',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const parsed = ReuseBody.safeParse(req.body);
      if (!parsed.success) return reply.code(400).send({ error: 'invalid_body' });
      const { appId } = req.params as { appId: string };
      const result = reuseAidDocs(req.currentUser!.id, appId, parsed.data.sourceApplicationId);
      if (!result.ok) {
        const code = result.reason === 'not_linked' || result.reason === 'nothing_to_reuse' ? 404 : 409;
        return reply.code(code).send({ error: result.reason });
      }
      return { attached: result.attached };
    },
  );

  app.delete(
    '/api/parent/applicant/:appId/files/:id',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const { appId, id } = req.params as { appId: string; id: string };
      const link = requireLinkedGuardian(req.currentUser!.id, appId);
      if (!link.ok) return reply.code(404).send({ error: 'not_found' });
      const ok = await deleteFile(appId, id);
      if (!ok) return reply.code(404).send({ error: 'not_found' });
      return reply.code(204).send();
    },
  );

  app.get(
    '/api/parent/applicant/:appId/files/:id/download',
    { preHandler: requireAuth('guardian') },
    async (req, reply) => {
      const { appId, id } = req.params as { appId: string; id: string };
      const link = requireLinkedGuardian(req.currentUser!.id, appId);
      if (!link.ok) return reply.code(404).send({ error: 'not_found' });
      const file = getFile(appId, id);
      if (!file) return reply.code(404).send({ error: 'not_found' });
      const body = await getObject(file.storageKey);
      reply.header('Content-Type', file.contentType);
      reply.header(
        'Content-Disposition',
        `inline; filename="${sanitizeFilename(file.filename)}"`,
      );
      return reply.send(body);
    },
  );
}

function sanitizeFilename(name: string): string {
  return name.replace(/[^\w.\- ]/g, '_').slice(0, 200);
}
