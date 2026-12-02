import { z } from 'zod';

export const ApplicationStatus = z.enum([
  'draft',
  'awaiting_guardian',
  'submitted',
  'under_review',
  'accepted',
  'awaiting_payment',
  'enrolled',
  'declined',
  'waitlisted',
  'rejected',
  'withdrawn',
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatus>;

/*
 * Which form an applicant sees, decided by the server from their history:
 *   new                  never submitted an application (an unfinished one,
 *                        including one left awaiting a guardian, doesn't count)
 *   returning_applicant  submitted before but never enrolled
 *   returning_student    enrolled in an earlier term, including one in progress
 */
export const ApplicantType = z.enum(['new', 'returning_applicant', 'returning_student']);
export type ApplicantType = z.infer<typeof ApplicantType>;

export const Role = z.enum([
  'applicant',
  'admin',
  'mentor',
  'assistant',
  'guardian',
  'participant',
]);
export type Role = z.infer<typeof Role>;

/*
 * Response values are JSON — arbitrary shape per question type. Server stores
 * them as text; the client is responsible for shaping to match questions.ts.
 */
export const ResponseValue: z.ZodType<unknown> = z.unknown();

export const UpsertResponsesBody = z.object({
  responses: z.record(z.string().min(1).max(100), ResponseValue),
});
export type UpsertResponsesBody = z.infer<typeof UpsertResponsesBody>;

export const ApplicationView = z.object({
  id: z.string(),
  status: ApplicationStatus,
  submittedAt: z.number().nullable(),
  updatedAt: z.number(),
  responses: z.record(z.string(), ResponseValue),
});
export type ApplicationView = z.infer<typeof ApplicationView>;
