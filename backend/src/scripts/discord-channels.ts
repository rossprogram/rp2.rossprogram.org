/*
 * discord-channels: create the roles, categories and channels that the
 * sections in class are missing, by copying an existing section of the same
 * course. Never changes or deletes anything that exists.
 *
 * Run it once sections are published, and again after groups are assigned:
 * the second run adds a #group-N channel (and group role) per new group.
 *
 * Dry run by default.
 *
 * Usage:
 *   pnpm --filter @rp2/backend discord-channels            # report only
 *   pnpm --filter @rp2/backend discord-channels -- --apply
 */

import { discordEnabled } from '../integrations/discord/index.js';
import { ensureRoles } from '../services/discord-sync.js';
import { ensureSectionChannels } from '../services/discord-channels.js';

async function main(): Promise<void> {
  const apply = process.argv.includes('--apply');
  if (!discordEnabled()) {
    console.error('DISCORD_ENABLED is false — nothing to do.');
    process.exit(2);
  }

  console.log(apply ? 'Applying:' : 'Dry run (pass --apply to write):');
  const roles = await ensureRoles({ dryRun: !apply, allowCreate: true });
  for (const name of roles.adopted.sort()) console.log(`  = role ${name} (matched by name)`);
  for (const name of roles.created.sort()) console.log(`  + role ${name}`);

  const report = await ensureSectionChannels({ dryRun: !apply });
  for (const line of report.actions) console.log(`  ${line}`);
  if (report.actions.length === 0 && roles.created.length === 0) console.log('  Nothing missing.');
  if (report.problems.length > 0) {
    console.log('');
    for (const p of report.problems) console.log(`  ! ${p}`);
    if (!apply) console.log('  (On a dry run, roles that would be created are not recorded yet, so their channels show here.)');
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
