/*
 * Creating section categories and channels by copying an existing section.
 *
 * The fake guild mirrors the real one: CGT-1 is a private category with
 * #general / #problem-discussion / #questions and #group-1..2, each group
 * channel also open to its group role. Winter adds CGT-3, with no groups yet.
 */
import { describe, it, expect, beforeAll, beforeEach, vi } from 'vitest';
import { nanoid } from 'nanoid';
import { eq } from 'drizzle-orm';

process.env.DATABASE_URL = ':memory:';
process.env.SESSION_SECRET = 'test-secret-that-is-long-enough-to-pass-zod';
process.env.EMAIL_TRANSPORT = 'console';
process.env.PAYMENTS_ENABLED = 'false';
process.env.DISCORD_ENABLED = 'true';
process.env.DISCORD_CLIENT_ID = 'client-id';
process.env.DISCORD_CLIENT_SECRET = 'client-secret';
process.env.DISCORD_BOT_TOKEN = 'bot-token';
process.env.DISCORD_GUILD_ID = 'guild-id';
process.env.DISCORD_PUBLIC_KEY = 'a'.repeat(64);

type Ow = { id: string; type: 0 | 1; allow: string; deny: string };
type Ch = { id: string; name: string; type: number; parentId: string | null; position: number; topic: string | null; overwrites: Ow[] };

const guild = {
  roles: [] as { id: string; name: string; position: number; managed: boolean }[],
  channels: [] as Ch[],
};

vi.mock('../src/integrations/discord/index.js', () => ({
  discordEnabled: () => true,
  listGuildRoles: vi.fn(async () => guild.roles),
  createGuildRole: vi.fn(async (name: string) => {
    const role = { id: `role-${name}`, name, position: 1, managed: false };
    guild.roles.push(role);
    return { id: role.id };
  }),
  listGuildChannels: vi.fn(async () => guild.channels.map((c) => ({ ...c }))),
  createGuildChannel: vi.fn(
    async (input: { name: string; type: number; parentId?: string | null; topic?: string | null; overwrites: Ow[] }) => {
      const id = `ch-${guild.channels.length + 1}`;
      guild.channels.push({
        id,
        name: input.name,
        type: input.type,
        parentId: input.parentId ?? null,
        position: guild.channels.length,
        topic: input.topic ?? null,
        overwrites: input.overwrites,
      });
      return { id };
    },
  ),
  verifyInteraction: () => true,
  DiscordError: class DiscordError extends Error {},
}));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { ensureRoles } = await import('../src/services/discord-sync.js');
const { ensureSectionChannels } = await import('../src/services/discord-channels.js');

const EVERYONE: Ow = { id: 'guild-id', type: 0, allow: '0', deny: '1024' };
const STAFF: Ow = { id: 'role-staff', type: 0, allow: '7336553613616192', deny: '0' };
const SECTION_WIDE = { allow: '563396630531136', deny: '8290964937388817' };
const IN_GROUP_CHANNEL = { allow: '563259191068736', deny: '1465110047491840' };

function seedFallCgt1() {
  guild.roles = [
    { id: 'role-cgt1', name: 'Combinatorial-Game-Theory-1', position: 5, managed: false },
    { id: 'role-cgt1-g1', name: 'CGT-1-Group-1', position: 4, managed: false },
    { id: 'role-cgt1-g2', name: 'CGT-1-Group-2', position: 3, managed: false },
  ];
  db.insert(schema.discordRole)
    .values([
      { id: nanoid(), kind: 'section', key: 'CGT-1', roleId: 'role-cgt1', name: 'Combinatorial-Game-Theory-1' },
      { id: nanoid(), kind: 'group', key: 'CGT-1/1', roleId: 'role-cgt1-g1', name: 'CGT-1-Group-1' },
      { id: nanoid(), kind: 'group', key: 'CGT-1/2', roleId: 'role-cgt1-g2', name: 'CGT-1-Group-2' },
    ])
    .run();
  const sec = (allow: string, deny: string): Ow => ({ id: 'role-cgt1', type: 0, allow, deny });
  guild.channels = [
    { id: 'social', name: 'Social', type: 4, parentId: null, position: 1, topic: null, overwrites: [] },
    { id: 'cat-cgt1', name: 'Combinatorial Game Theory-1', type: 4, parentId: null, position: 9, topic: null,
      overwrites: [sec('563259191069760', '1465110047490816'), EVERYONE, STAFF] },
    { id: 'c1', name: 'general', type: 0, parentId: 'cat-cgt1', position: 64, topic: 'chat', overwrites: [sec(SECTION_WIDE.allow, SECTION_WIDE.deny), EVERYONE, STAFF] },
    { id: 'c2', name: 'problem-discussion', type: 0, parentId: 'cat-cgt1', position: 65, topic: null, overwrites: [sec(SECTION_WIDE.allow, SECTION_WIDE.deny), EVERYONE, STAFF] },
    { id: 'c3', name: 'questions', type: 0, parentId: 'cat-cgt1', position: 66, topic: null, overwrites: [sec(SECTION_WIDE.allow, SECTION_WIDE.deny), EVERYONE, STAFF] },
    { id: 'c4', name: 'group-1', type: 0, parentId: 'cat-cgt1', position: 67, topic: null,
      overwrites: [{ id: 'role-cgt1-g1', type: 0, allow: '1024', deny: '0' }, STAFF, EVERYONE, sec(IN_GROUP_CHANNEL.allow, IN_GROUP_CHANNEL.deny)] },
    { id: 'c5', name: 'group-2', type: 0, parentId: 'cat-cgt1', position: 68, topic: null,
      overwrites: [{ id: 'role-cgt1-g2', type: 0, allow: '1024', deny: '0' }, STAFF, EVERYONE, sec(IN_GROUP_CHANNEL.allow, IN_GROUP_CHANNEL.deny)] },
  ];
}

const now = () => Math.floor(Date.now() / 1000);

function enrollWinter(section: string, cohort: string) {
  const userId = nanoid();
  const appId = nanoid();
  db.insert(schema.user).values({ id: userId, email: `${userId}@example.com`, createdAt: now() }).run();
  db.insert(schema.application).values({ id: appId, applicantUserId: userId, status: 'enrolled', term: 'winter-2027' }).run();
  db.insert(schema.offer)
    .values({ id: nanoid(), applicationId: appId, courseKey: 'cgt', section, cohort, response: 'accepted', notifiedAt: now() })
    .run();
  db.insert(schema.applicationResponse)
    .values({ applicationId: appId, questionKey: 'student_legal_name', value: JSON.stringify('Ada Lovelace'), updatedAt: now() })
    .run();
  return appId;
}

beforeAll(() => runMigrations());

beforeEach(() => {
  for (const t of [schema.offer, schema.applicationResponse, schema.application, schema.discordRole, schema.user]) {
    db.delete(t).run();
  }
  seedFallCgt1();
});

const childrenOf = (catId: string) => guild.channels.filter((c) => c.parentId === catId);

describe('new section channels', () => {
  it('copies CGT-1 into a new CGT-3 category, swapping the section role', async () => {
    enrollWinter('CGT-1', '');
    enrollWinter('CGT-3', '');

    await ensureRoles({ allowCreate: true });
    const report = await ensureSectionChannels();
    expect(report.problems).toEqual([]);

    const cat = guild.channels.find((c) => c.type === 4 && c.name === 'Combinatorial Game Theory-3')!;
    expect(cat).toBeTruthy();
    expect(cat.overwrites.map((o) => o.id).sort()).toEqual(
      ['role-Combinatorial-Game-Theory-3', 'guild-id', 'role-staff'].sort(),
    );
    // No group channels until groups exist; never a CGT-1 role in CGT-3.
    expect(childrenOf(cat.id).map((c) => c.name)).toEqual(['general', 'problem-discussion', 'questions']);
    for (const c of childrenOf(cat.id)) {
      expect(c.overwrites.some((o) => o.id.startsWith('role-cgt1'))).toBe(false);
      expect(c.overwrites.find((o) => o.id === 'role-Combinatorial-Game-Theory-3')).toMatchObject(SECTION_WIDE);
    }
    expect(childrenOf(cat.id)[0]!.topic).toBe('chat');
  });

  it('adds group channels once groups are assigned, and is a no-op when re-run', async () => {
    enrollWinter('CGT-1', '');
    const a = enrollWinter('CGT-3', '');
    await ensureRoles({ allowCreate: true });
    await ensureSectionChannels();

    db.update(schema.offer).set({ cohort: '1' }).where(eq(schema.offer.applicationId, a)).run();
    enrollWinter('CGT-3', '2');
    await ensureRoles({ allowCreate: true });
    await ensureSectionChannels();

    const cat = guild.channels.find((c) => c.name === 'Combinatorial Game Theory-3')!;
    const g1 = childrenOf(cat.id).find((c) => c.name === 'group-1')!;
    expect(g1.overwrites.find((o) => o.id === 'role-CGT-3-Group-1')).toMatchObject({ allow: '1024' });
    expect(g1.overwrites.find((o) => o.id === 'role-Combinatorial-Game-Theory-3')).toMatchObject(IN_GROUP_CHANNEL);
    expect(childrenOf(cat.id).map((c) => c.name)).toContain('group-2');

    const before = guild.channels.length;
    const again = await ensureSectionChannels();
    expect(again.actions).toEqual([]);
    expect(guild.channels.length).toBe(before);
  });

  it('leaves existing sections alone, and only fills in missing group channels', async () => {
    enrollWinter('CGT-1', '1');
    enrollWinter('CGT-1', '2');
    const before = guild.channels.length;
    await ensureRoles({ allowCreate: true });
    const report = await ensureSectionChannels();
    expect(report.actions).toEqual([]);
    expect(guild.channels.length).toBe(before);
  });

  it('writes nothing on a dry run', async () => {
    enrollWinter('CGT-1', '');
    enrollWinter('CGT-3', '');
    await ensureRoles({ allowCreate: true });
    const before = guild.channels.length;
    const report = await ensureSectionChannels({ dryRun: true });
    expect(report.actions[0]).toContain('create category "Combinatorial Game Theory-3"');
    expect(guild.channels.length).toBe(before);
  });
});
