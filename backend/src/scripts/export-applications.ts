/*
 * export-applications: writes every application, every status, to a
 * spreadsheet. The same export as the admin panel's "Export all
 * applications" button; see services/application-export.ts for the columns.
 *
 * Usage:
 *   pnpm --filter @rp2/backend export-applications -- <out.xlsx|out.csv>
 *   pnpm --filter @rp2/backend export-applications -- --term=winter-2027 <out.xlsx>
 *
 * Every status is included, drafts and awaiting_guardian too: the old
 * default left awaiting_guardian out, which is how last term's export lost
 * 8 rows. `--all` is still accepted and changes nothing.
 */

import { writeFileSync } from 'node:fs';
import { isTermKey, type TermKey } from '@rp2/shared';
import { applicationExportRows, buildApplicationExport } from '../services/application-export.js';

function usage(): never {
  console.error('usage: export-applications [--term=<term-key>] <out.xlsx|out.csv>');
  process.exit(2);
}

function main(): void {
  let out: string | undefined;
  let term: TermKey | undefined;
  for (const arg of process.argv.slice(2)) {
    if (arg === '--all') continue;
    if (arg.startsWith('--term=')) {
      const v = arg.slice('--term='.length);
      if (!isTermKey(v)) usage();
      term = v;
    } else if (arg.startsWith('-')) usage();
    else out = arg;
  }
  if (!out) usage();
  const format = out.endsWith('.csv') ? 'csv' : 'xlsx';
  writeFileSync(out, buildApplicationExport(format, { term }));
  console.log(`wrote ${applicationExportRows({ term }).length} application(s) to ${out}`);
}

main();
