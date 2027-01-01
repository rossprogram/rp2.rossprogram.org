/*
 * zoom-provision: create the term's section meetings on the Ross Zoom
 * account, align their dates with our schedule, and register every cleared
 * student. Safe to re-run: it creates only what is missing, so run it again
 * after mentors are assigned or more students finish signing.
 *
 * A section without a mentor (section_staff, via grant-staff) is skipped and
 * reported; its meetings are created on a later run.
 *
 * Dry run by default.
 *
 * Usage:
 *   pnpm --filter @rp2/backend zoom-provision
 *   pnpm --filter @rp2/backend zoom-provision -- --apply
 */

import { zoomEnabled } from '../integrations/zoom/index.js';
import { provisionZoom } from '../services/zoom-meetings.js';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (!zoomEnabled()) {
    console.error('ZOOM_ENABLED is false — nothing to do.');
    process.exit(2);
  }
  const report = await provisionZoom({ dryRun: !apply });
  console.log(apply ? 'Applied:' : 'Dry run (pass --apply to write):');

  const registrations = report.actions.filter((a) => a.startsWith('register '));
  for (const a of report.actions.filter((x) => !x.startsWith('register '))) console.log(`  ${a}`);
  if (registrations.length > 0) console.log(`  register ${registrations.length} student-meeting pair(s)`);
  if (report.actions.length === 0) console.log('  Nothing to do.');
  if (report.problems.length > 0) {
    console.log('');
    for (const p of report.problems) console.log(`  ! ${p}`);
    process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
