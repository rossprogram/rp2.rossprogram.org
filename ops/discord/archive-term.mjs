// Used on 2026-12-31 to archive Fall 2026. For a new term, update TERM, CUTOFF
// (any time after the last real post and before this run) and FIX, then run on
// the server as the rp2 user:
//   sudo -u rp2 node --env-file=/opt/rp2/backend/.env archive-term.mjs [--apply]
//
// Archive the old section channels for a new term, and recreate them empty.
//
// For each section category (Topology-1, Quadratic Forms-2, ...):
//   - every TEXT channel created before CUTOFF is "old":
//       * unless it is fall-specific (name ends -old, or s<N>p<N>...), a fresh
//         copy is created in the same category first (same name, type, topic,
//         slowmode, overwrites), unless a fresh one with that name exists;
//       * then the old one moves to "Archive — <TERM> <Course>", renamed
//         <section>-<name>, staff-only and read-only.
//   - voice channels are left alone.
// Idempotent: channels created after CUTOFF are never touched.
//
// node archive-term.mjs            # dry run
// node archive-term.mjs --apply
const { DISCORD_BOT_TOKEN: t, DISCORD_GUILD_ID: g } = process.env;
const APPLY = process.argv.includes('--apply');
const TERM = 'Fall 2026';
const CUTOFF = Date.parse('2026-12-31T00:00:00Z');
const SECTION_CAT = /^(Topology|Quadratic Forms|Geometric Group Theory|Combinatorial Game Theory)-(\d+)$/;
const ARCHIVE_ONLY = (name) => /-old$/.test(name) || /^s\d+p\d+/.test(name);
const VIEW = 1n << 10n, SEND = 1n << 11n, HISTORY = 1n << 16n, SEND_THREADS = 1n << 38n, CREATE_PUB = 1n << 35n, CREATE_PRIV = 1n << 36n, REACT = 1n << 6n;

async function call(method, path, body) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const r = await fetch(`https://discord.com/api/v10${path}`, {
      method,
      headers: { authorization: `Bot ${t}`, 'content-type': 'application/json', 'x-audit-log-reason': `Archive ${TERM} section channels` },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (r.status === 429) { const j = await r.json(); await new Promise((s) => setTimeout(s, Math.ceil((j.retry_after ?? 1) * 1000) + 100)); continue; }
    if (!r.ok) throw new Error(`${method} ${path}: ${r.status} ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }
  throw new Error(`${method} ${path}: rate limited 5 times`);
}
const createdAt = (id) => Number((BigInt(id) >> 22n) + 1420070400000n);

const roles = await call('GET', `/guilds/${g}/roles`);
const roleId = (n) => roles.find((r) => r.name === n)?.id;
const STAFF = roleId('Staff'), DIRECTOR = roleId('Director');
if (!STAFF) throw new Error('no Staff role');

const archiveOverwrites = [
  { id: g, type: 0, allow: '0', deny: String(VIEW) },
  { id: STAFF, type: 0, allow: String(VIEW | HISTORY), deny: String(SEND | SEND_THREADS | CREATE_PUB | CREATE_PRIV | REACT) },
  ...(DIRECTOR ? [{ id: DIRECTOR, type: 0, allow: String(VIEW | HISTORY), deny: '0' }] : []),
];

let channels = await call('GET', `/guilds/${g}/channels`);
const cats = channels.filter((c) => c.type === 4 && SECTION_CAT.test(c.name)).sort((a, b) => a.position - b.position);
const archives = new Map(); // course -> category id
let created = 0, moved = 0, archivedOnly = 0;

console.log(APPLY ? 'APPLYING' : 'DRY RUN (pass --apply)');
for (const cat of cats) {
  const [, course] = SECTION_CAT.exec(cat.name);
  const slug = cat.name.toLowerCase().replace(/\s+/g, '-');
  const kids = channels.filter((c) => c.parent_id === cat.id).sort((a, b) => a.position - b.position);
  const old = kids.filter((c) => c.type === 0 && createdAt(c.id) < CUTOFF);
  const FIX = { 'problem-dicussion': 'problem-discussion' };
  const freshName = (n) => FIX[n] ?? n;
  const fresh = new Set(kids.filter((c) => createdAt(c.id) >= CUTOFF).map((c) => c.name));
  if (old.length === 0) { console.log(`${cat.name}: nothing old left`); continue; }
  console.log(`${cat.name}:`);

  const archiveName = `Archive — ${TERM} ${course}`;
  let archiveId = archives.get(course) ?? channels.find((c) => c.type === 4 && c.name === archiveName)?.id;
  if (!archiveId) {
    console.log(`  + category "${archiveName}" (staff-only, read-only)`);
    if (APPLY) archiveId = (await call('POST', `/guilds/${g}/channels`, { name: archiveName, type: 4, permission_overwrites: archiveOverwrites })).id;
    else archiveId = `(new ${archiveName})`;
  }
  archives.set(course, archiveId);

  for (const c of old) {
    if (ARCHIVE_ONLY(c.name)) {
      archivedOnly += 1;
    } else if (!fresh.has(freshName(c.name))) {
      console.log(`  + fresh #${freshName(c.name)}`);
      created += 1;
      if (APPLY) {
        await call('POST', `/guilds/${g}/channels`, {
          name: freshName(c.name), type: c.type, parent_id: cat.id,
          ...(c.topic ? { topic: c.topic } : {}),
          ...(c.rate_limit_per_user ? { rate_limit_per_user: c.rate_limit_per_user } : {}),
          nsfw: c.nsfw ?? false,
          permission_overwrites: c.permission_overwrites,
        });
      }
    }
    const newName = `${slug}-${c.name}`.slice(0, 100);
    console.log(`  > archive #${c.name} as #${newName}${ARCHIVE_ONLY(c.name) ? ' (not recreated)' : ''}`);
    moved += 1;
    if (APPLY) await call('PATCH', `/channels/${c.id}`, { name: newName, parent_id: archiveId, permission_overwrites: archiveOverwrites });
  }
}
console.log(`\nfresh channels: ${created}, archived: ${moved} (${archivedOnly} not recreated), archive categories: ${archives.size}`);
