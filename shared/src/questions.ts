import { COURSES } from './offers.js';
import type { ApplicantType } from './application.js';

/*
 * Declarative source of truth for the RP2 application form.
 *
 * The applicant form, autosave, and admin detail view all render from this
 * definition. Keys are STABLE — do not rename after answers exist. Changing
 * a `prompt` or option label is fine; changing `key` requires a data
 * migration.
 *
 * Sections mirror planning/Student Application.txt:
 *   1. Applicant information
 *   2. Parent / guardian information
 *   3. Mathematical background and course preferences
 *   4. Mathematical reflections
 *   5. Financial aid          (deferred to slice 3)
 *   6. Applicant + guardian signatures  (deferred to slice 3)
 */

export const SECTION_KEYS = [
  'student_info',
  'guardian',
  'math_background',
  'reflections',
  'financial_aid',
  'signatures',
] as const;
export type SectionKey = (typeof SECTION_KEYS)[number];

export const SECTIONS: readonly {
  key: SectionKey;
  index: number;
  title: string;
  slug: string;
}[] = [
  { key: 'student_info', index: 1, title: 'Applicant information', slug: 'applicant' },
  { key: 'guardian', index: 2, title: 'Parent or guardian', slug: 'guardian' },
  { key: 'math_background', index: 3, title: 'Mathematical background', slug: 'math' },
  { key: 'reflections', index: 4, title: 'Mathematical reflections', slug: 'reflections' },
  { key: 'financial_aid', index: 5, title: 'Financial aid', slug: 'aid' },
  { key: 'signatures', index: 6, title: 'Signatures', slug: 'sign' },
];

export function sectionBySlug(slug: string): (typeof SECTIONS)[number] | undefined {
  return SECTIONS.find((s) => s.slug === slug);
}

export type Option = { value: string; label: string };

type Base = {
  key: string;
  section: SectionKey;
  prompt: string;
  required: boolean;
  help?: string;
  /**
   * Which applicant paths see this question. Omitted means every path.
   * Rows predating classification (Fall 2026) have no type and see only the
   * questions with no `paths`.
   */
  paths?: readonly ApplicantType[];
  /**
   * An essay a returning applicant may keep from an earlier application
   * instead of rewriting. `promptVersion` MUST be bumped whenever `prompt`
   * changes: "keep" is only offered for an answer given to the same version,
   * and questions.test.ts pins each prompt's text to its version so an edit
   * without a bump fails. Fall 2026 answers are version 1.
   */
  reusable?: { promptVersion: number };
};

export type Question =
  | (Base & { type: 'short_text'; maxLength?: number; placeholder?: string })
  | (Base & { type: 'long_text'; placeholder?: string })
  | (Base & { type: 'email' })
  | (Base & { type: 'phone' })
  | (Base & { type: 'date' })
  | (Base & { type: 'timezone' })
  | (Base & { type: 'single_select'; options: readonly Option[] })
  | (Base & { type: 'multi_select'; options: readonly Option[] })
  | (Base & { type: 'ranked'; options: readonly Option[] })
  | (Base & { type: 'availability_grid' })
  | (Base & { type: 'file_upload'; kind: 'transcript' | 'aid_doc'; accept: readonly string[] })
  | (Base & { type: 'signature' })
  /** A checkbox that must be ticked: "I've checked the details above." */
  | (Base & { type: 'confirm' });

export type QuestionType = Question['type'];

/* -------- shared option sets -------- */

const YES_NO: readonly Option[] = [
  { value: 'yes', label: 'Yes' },
  { value: 'no', label: 'No' },
];

const GRADE_LEVELS: readonly Option[] = [
  { value: '8', label: '8th grade or below' },
  { value: '9', label: '9th grade' },
  { value: '10', label: '10th grade' },
  { value: '11', label: '11th grade' },
  { value: '12', label: '12th grade' },
  { value: 'gap', label: 'Gap year' },
  { value: 'other', label: 'Other' },
];

const RELATIONSHIP: readonly Option[] = [
  { value: 'parent', label: 'Parent' },
  { value: 'guardian', label: 'Legal guardian' },
  { value: 'other', label: 'Other family member' },
];

const PROOF_EXPERIENCE: readonly Option[] = [
  { value: 'new', label: 'I am new to proof-based mathematics' },
  { value: 'some', label: 'I have written some proofs, but I still need practice' },
  { value: 'comfortable', label: 'I am comfortable writing proofs' },
  { value: 'advanced', label: 'I have experience with advanced proof-based mathematics' },
];

const PARTICIPATION_STYLE: readonly Option[] = [
  { value: 'speaks_up', label: 'I speak up easily in group discussions' },
  { value: 'when_called', label: 'I participate when I am called on' },
  { value: 'when_prepared', label: 'I participate when I feel prepared' },
  { value: 'warms_up', label: 'I am quiet at first, but I participate more once I know the group' },
  { value: 'written', label: 'I prefer written discussion, but I am willing to speak when needed' },
];

// Course keys are shared with the offer importer; COURSES in offers.ts is the
// source of truth so the two can never disagree.
const COURSE_OPTIONS: readonly Option[] = COURSES.map((c) => ({
  value: c.key,
  label: c.label,
}));

const AID_LEVEL: readonly Option[] = [
  { value: 'none', label: 'No aid requested' },
  { value: 'partial', label: 'Partial aid requested' },
  { value: 'full', label: 'Full aid requested' },
];

/* -------- questions -------- */

export const QUESTIONS: readonly Question[] = [
  // §1 Applicant information
  {
    key: 'student_legal_name',
    section: 'student_info',
    type: 'short_text',
    prompt: 'Applicant full name',
    required: true,
    maxLength: 200,
  },
  {
    key: 'student_preferred_name',
    section: 'student_info',
    type: 'short_text',
    prompt: 'Preferred name',
    required: false,
    help: 'What you would like mentors and other people to call you.',
    maxLength: 100,
  },
  {
    key: 'student_email',
    section: 'student_info',
    type: 'email',
    prompt: 'Applicant email address',
    required: true,
  },
  {
    key: 'student_grade_level',
    section: 'student_info',
    type: 'single_select',
    prompt: 'Current grade level',
    required: true,
    options: GRADE_LEVELS,
  },
  {
    key: 'student_school',
    section: 'student_info',
    type: 'short_text',
    prompt: 'School name',
    required: true,
    maxLength: 200,
  },
  {
    key: 'student_location',
    section: 'student_info',
    type: 'short_text',
    prompt: 'City, state / province, country',
    required: true,
    maxLength: 200,
  },
  {
    key: 'student_timezone',
    section: 'student_info',
    type: 'timezone',
    prompt: 'Time zone',
    required: true,
    help: 'Start typing to search — any IANA time zone works. We use this to schedule your live sessions.',
  },
  {
    key: 'confirm_details',
    section: 'student_info',
    type: 'confirm',
    prompt: 'I have checked my details above and they are up to date.',
    help: 'We filled these in from your last application. Edit anything that has changed — your grade, school, location or time zone — then tick this box.',
    required: true,
    paths: ['returning_applicant', 'returning_student'],
  },
  {
    key: 'prior_ross_applied',
    section: 'student_info',
    type: 'single_select',
    prompt: 'Have you previously applied to the Ross Program?',
    required: true,
    options: YES_NO,
  },
  {
    key: 'prior_ross_attended',
    section: 'student_info',
    type: 'single_select',
    prompt: 'Have you previously attended the Ross Program?',
    required: true,
    options: YES_NO,
  },
  {
    key: 'about_yourself',
    section: 'student_info',
    type: 'long_text',
    prompt:
      'As a potential member of our community, we are interested in you holistically. Please tell us a bit about yourself outside of mathematics.',
    required: true,
    reusable: { promptVersion: 1 },
  },
  {
    key: 'transcript',
    section: 'student_info',
    type: 'file_upload',
    kind: 'transcript',
    prompt: 'Please upload a copy of your most recent school transcript',
    accept: ['application/pdf', 'image/png', 'image/jpeg'],
    required: true,
  },
  {
    key: 'availability',
    section: 'student_info',
    type: 'availability_grid',
    prompt:
      'Select the times when you would be able to participate in live problem-solving sessions',
    required: true,
    help: 'Times are shown in your local time zone.',
  },

  // §2 Parent / guardian information
  //
  // The applicant tells us who to invite. As soon as this email is saved we
  // email the parent a magic link to their own portal, where they'll sign
  // consent and (if applicable) upload financial-aid documents. Phone,
  // signature, and aid docs live on the guardian's side, not here.
  {
    key: 'guardian_name',
    section: 'guardian',
    type: 'short_text',
    prompt: 'Parent or guardian full name',
    required: true,
    maxLength: 200,
  },
  {
    key: 'guardian_email',
    section: 'guardian',
    type: 'email',
    prompt: 'Parent or guardian email address',
    required: true,
    help: 'We’ll email your parent or guardian a link to their own portal where they can sign consent and (if you’re requesting aid) upload documents.',
  },
  {
    key: 'guardian_relationship',
    section: 'guardian',
    type: 'single_select',
    prompt: 'Relationship to applicant',
    required: true,
    options: RELATIONSHIP,
  },
  {
    key: 'confirm_guardian',
    section: 'guardian',
    type: 'confirm',
    prompt: 'I have checked my parent or guardian’s details above and they are up to date.',
    help: 'We filled these in from your last application. You can name a different parent or guardian for this term; they will sign for this application only.',
    required: true,
    paths: ['returning_applicant', 'returning_student'],
  },

  // §3 Mathematical background and course preferences
  {
    key: 'course_preferences',
    section: 'math_background',
    type: 'ranked',
    prompt: 'Rank the courses you’d like to take',
    help: 'Rank every course you’d be happy to take, starting with your top choice. Ranking more than one gives us more ways to place you.',
    required: true,
    options: COURSE_OPTIONS,
  },
  {
    key: 'first_choice_reason',
    section: 'math_background',
    type: 'long_text',
    prompt: 'Briefly explain why you are interested in your first-choice course',
    required: true,
  },
  {
    key: 'proof_experience',
    section: 'math_background',
    type: 'single_select',
    prompt: 'Which best describes your proof-writing experience?',
    required: true,
    options: PROOF_EXPERIENCE,
  },
  {
    key: 'past_math_experiences',
    section: 'math_background',
    type: 'long_text',
    prompt:
      'Tell us about your past math experiences — school classes, competitions, summer programs, independent reading, online courses, or any other form of mathematical activity.',
    required: true,
  },

  // §4 Mathematical reflections
  //
  // Returning students answer these three first, then the standard essays
  // below (each of which they may keep from their earlier application).
  {
    key: 'reflection_1',
    section: 'reflections',
    type: 'long_text',
    prompt:
      'Describe one idea, problem or moment from your time at RP2 that stuck with you, and why.',
    required: true,
    paths: ['returning_student'],
  },
  {
    key: 'reflection_2',
    section: 'reflections',
    type: 'long_text',
    prompt: 'What do you want to get out of your next term at RP2?',
    required: true,
    paths: ['returning_student'],
  },
  {
    // Program feedback, not an admissions answer: stored under its own key
    // and hidden on the review screen by default.
    key: 'program_feedback',
    section: 'reflections',
    type: 'long_text',
    prompt:
      'Is there anything about your RP2 experience you’d like us to know, such as what worked well or what could be better?',
    help: 'This answer is not used in admission decisions.',
    required: false,
    paths: ['returning_student'],
  },
  {
    key: 'whats_changed',
    section: 'reflections',
    type: 'long_text',
    prompt: 'What has changed since you last applied?',
    help: 'New courses, competitions, projects, things you’ve been reading — anything you’d like reviewers to know about.',
    required: false,
    paths: ['returning_applicant'],
  },
  {
    key: 'math_stuck_story',
    section: 'reflections',
    type: 'long_text',
    prompt:
      'Describe a time when you were stuck on a math problem. What did you try? What was stopping you? If you eventually solved it, what changed?',
    required: true,
    reusable: { promptVersion: 1 },
  },
  {
    key: 'idea_shift',
    section: 'reflections',
    type: 'long_text',
    prompt:
      'Describe a mathematical idea that initially made you confused or uncomfortable, but which you now feel you understand. What allowed the change? What helped you see the idea differently?',
    required: true,
    reusable: { promptVersion: 1 },
  },
  {
    key: 'when_lost',
    section: 'reflections',
    type: 'long_text',
    prompt: 'What do you do when you do not understand a mathematical idea right away?',
    required: true,
    reusable: { promptVersion: 1 },
  },
  {
    key: 'collaboration',
    section: 'reflections',
    type: 'long_text',
    prompt:
      'Tell us about an experience, positive or negative, in which you did math with other people. What makes someone a good mathematical collaborator? What would help you participate actively in an online mathematical discussion? How do you make others feel welcome and encouraged?',
    required: true,
    reusable: { promptVersion: 1 },
  },
  {
    key: 'participation_style',
    section: 'reflections',
    type: 'single_select',
    prompt: 'Which best describes your participation style?',
    required: true,
    options: PARTICIPATION_STYLE,
  },
  {
    key: 'participation_style_explanation',
    section: 'reflections',
    type: 'long_text',
    prompt: 'Please briefly explain your answer, if you would like',
    required: false,
    reusable: { promptVersion: 1 },
  },

  // §5 Financial aid
  //
  // Applicants declare intent; supporting documentation is uploaded by the
  // parent from the guardian portal so tax records never touch the
  // applicant's account.
  {
    key: 'aid_level',
    section: 'financial_aid',
    type: 'single_select',
    prompt: 'Are you requesting financial aid?',
    help: 'The application is need-blind — this answer is not used when making admission decisions. If you request aid, your parent or guardian will upload supporting documentation from their portal.',
    required: true,
    options: AID_LEVEL,
  },

  // §6 Signatures
  //
  // The applicant signs here. The guardian signs from their own portal —
  // that consent has to actually come from them.
  {
    key: 'student_signature',
    section: 'signatures',
    type: 'signature',
    prompt: 'Applicant signature',
    required: true,
    help: 'Your parent or guardian will sign from their own portal after we email them.',
  },
];

/*
 * Slice 2 renders only text/date/select input types. The remaining types are
 * scaffolded here so `questions.ts` is the source of truth from day one; the
 * frontend shows a "coming soon" placeholder for anything it can't render yet.
 */
export const RENDERABLE_TYPES: readonly QuestionType[] = [
  'short_text',
  'long_text',
  'email',
  'phone',
  'date',
  'timezone',
  'single_select',
  'multi_select',
  'ranked',
  'availability_grid',
  'file_upload',
  'signature',
  'confirm',
];

export function isRenderable(q: Question): boolean {
  return RENDERABLE_TYPES.includes(q.type);
}

export function questionsInSection(
  section: SectionKey,
  applicantType: ApplicantType | null = null,
): readonly Question[] {
  return questionsFor(applicantType).filter((q) => q.section === section);
}

/** The questions an applicant on this path sees, in form order. */
export function questionsFor(applicantType: ApplicantType | null): readonly Question[] {
  return QUESTIONS.filter(
    (q) => !q.paths || (applicantType !== null && q.paths.includes(applicantType)),
  );
}

export function questionByKey(key: string): Question | undefined {
  return QUESTIONS.find((q) => q.key === key);
}
