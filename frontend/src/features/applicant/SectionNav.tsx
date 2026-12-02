import { Link } from '@tanstack/react-router';
import type { FormContext, SectionKey } from '@rp2/shared';
import { SECTIONS, isAnswered, isRenderable, missingRequired, questionsInSection } from '@rp2/shared';

type Props = {
  responses: Record<string, unknown>;
  ctx: FormContext;
  currentSection?: SectionKey;
};

export function SectionNav({ responses, ctx, currentSection }: Props) {
  return (
    <nav aria-label="Application sections" className="text-sm">
      <ol className="space-y-1">
        {SECTIONS.map((s) => {
          const progress = sectionProgress(s.key, responses, ctx);
          const active = s.key === currentSection;
          return (
            <li key={s.key}>
              <Link
                to="/apply/$section"
                params={{ section: s.slug }}
                className={
                  'block no-underline hover:no-underline rounded-sm px-3 py-2 -mx-3 transition-colors ' +
                  (active
                    ? 'bg-accent-soft text-ink'
                    : 'text-ink hover:bg-accent-soft/60')
                }
              >
                <div className="flex items-baseline gap-3">
                  <span className="text-accent font-serif italic tabular-nums w-6">
                    §{s.index}
                  </span>
                  <span className="flex-1">{s.title}</span>
                  <ProgressDot state={progress} />
                </div>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

type Progress = 'empty' | 'partial' | 'complete';

export function sectionProgress(
  section: SectionKey,
  responses: Record<string, unknown>,
  ctx: FormContext,
): Progress {
  const renderable = questionsInSection(section, ctx.applicantType).filter(isRenderable);
  if (renderable.length === 0) return 'empty';
  const requiredRenderable = renderable.filter((q) => q.required);
  const filledRequired = requiredRenderable.filter((q) => isAnswered(q, responses, ctx));
  const anyFilled = renderable.some((q) => isAnswered(q, responses, ctx));

  if (
    requiredRenderable.length > 0 &&
    filledRequired.length === requiredRenderable.length
  ) {
    return 'complete';
  }
  if (anyFilled) return 'partial';
  return 'empty';
}

function ProgressDot({ state }: { state: Progress }) {
  const label =
    state === 'complete' ? 'complete' : state === 'partial' ? 'in progress' : 'not started';
  return (
    <span
      aria-label={label}
      title={label}
      className={
        'inline-block w-2.5 h-2.5 rounded-full border ' +
        (state === 'complete'
          ? 'bg-accent border-accent'
          : state === 'partial'
            ? 'border-accent bg-[linear-gradient(90deg,#14532D_50%,transparent_50%)]'
            : 'bg-transparent border-muted/60')
      }
    />
  );
}

export function nextSectionSlug(current: SectionKey): string | null {
  const idx = SECTIONS.findIndex((s) => s.key === current);
  const next = SECTIONS[idx + 1];
  return next ? next.slug : null;
}

export function firstIncompleteSlug(
  responses: Record<string, unknown>,
  ctx: FormContext,
): string {
  for (const s of SECTIONS) {
    if (sectionProgress(s.key, responses, ctx) !== 'complete') return s.slug;
  }
  return SECTIONS[0]!.slug;
}

/** The same rule the server applies at submit. */
export function allRenderableRequiredComplete(
  responses: Record<string, unknown>,
  ctx: FormContext,
): boolean {
  return missingRequired(responses, ctx).length === 0;
}
