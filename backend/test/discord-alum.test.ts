/*
 * The Alum role, with Winter 2027 in class and section channels reused from
 * fall (TOPOLOGY-1 is the same role in both terms).
 *
 *   - a fall-only student gets Alum and loses their fall section/group roles,
 *     so they do not sit in a channel now used by a different cohort;
 *   - a returning student gets Alum AND their winter roles;
 *   - country roles and hand-assigned roles are never touched;
 *   - nobody is removed from the guild.
 */
import { describe, it, expect, beforeAll, beforeEach, afterEach, vi } from 'vitest';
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

vi.mock('../src/integrations/email/ses.js', () => ({ sendEmail: vi.fn(async () => {}) }));

/** A fake guild: roles by id, and each member's role ids. */
const guild = {
  roles: [] as { id: string; name: string; position: number; managed: boolean }[],
  members: new Map<string, { nick: string | null; roleIds: string[] }>(),
  removedFromGuild: [] as string[],
};

vi.mock('../src/integrations/discord/index.js', () => ({
  discordEnabled: () => true,
  listGuildRoles: vi.fn(async () => guild.roles),
  createGuildRole: vi.fn(async (name: string) => {
    const role = { id: `role-${name}`, name, position: 1, managed: false };
    guild.roles.push(role);
    return { id: role.id };
  }),
  getMember: vi.fn(async (id: string) => {
    const m = guild.members.get(id);
    return m ? { discordUserId: id, nick: m.nick, roleIds: [...m.roleIds] } : null;
  }),
  addMemberRole: vi.fn(async (id: string, roleId: string) => {
    const m = guild.members.get(id)!;
    if (!m.roleIds.includes(roleId)) m.roleIds.push(roleId);
  }),
  removeMemberRole: vi.fn(async (id: string, roleId: string) => {
    const m = guild.members.get(id)!;
    m.roleIds = m.roleIds.filter((r) => r !== roleId);
  }),
  setMemberNickname: vi.fn(async (id: string, nick: string) => {
    guild.members.get(id)!.nick = nick;
  }),
  addGuildMember: vi.fn(async (input: { discordUserId: string; nick: string; roleIds: string[] }) => {
    guild.members.set(input.discordUserId, { nick: input.nick, roleIds: [...input.roleIds] });
    return 'added';
  }),
  removeGuildMember: vi.fn(async (id: string) => {
    guild.removedFromGuild.push(id);
  }),
  verifyInteraction: () => true,
  DiscordError: class DiscordError extends Error {},
}));

const { db } = await import('../src/db/client.js');
const schema = await import('../src/db/schema.js');
const { runMigrations } = await import('../src/db/migrate.js');
const { syncAlumni, syncMember, isAlum } = await import('../src/services/discord-sync.js');
const { agreementsFor } = await import('@rp2/shared');

const now = () => Math.floor(Date.now() / 1000);
const JAN_2 = new Date('2027-01-02T15:00:00Z');

/** Topology-1 and its group 1, as they exist in the guild from fall. */
const T1 = 'role-Topology-1';
const T1G1 = 'role-Topology-1-Group-1';
const T2 = 'role-Topology-2';
const T2G3 = 'role-Topology-2-Group-3';
const COUNTRY = 'role-country-ca';
const STAFF_GIVEN = 'role-hand-assigned';

function seedRoles() {
  for (const [id, name] of [
    [T1, 'Topology-1'],
    [T1G1, 'Topology-1-Group-1'],
    [T2, 'Topology-2'],
    [T2G3, 'Topology-2-Group-3'],
    [COUNTRY, '🇨🇦 Canada'],
    [STAFF_GIVEN, 'Helper'],
  ] as const) {
    guild.roles.push({ id, name, position: 1, managed: false });
  }
  db.insert(schema.discordRole)
    .values([
      { id: nanoid(), kind: 'section', key: 'TOPOLOGY-1', roleId: T1, name: 'Topology-1' },
      { id: nanoid(), kind: 'group', key: 'TOPOLOGY-1/1', roleId: T1G1, name: 'Topology-1-Group-1' },
      { id: nanoid(), kind: 'section', key: 'TOPOLOGY-2', roleId: T2, name: 'Topology-2' },
      { id: nanoid(), kind: 'group', key: 'TOPOLOGY-2/3', roleId: T2G3, name: 'Topology-2-Group-3' },
      { id: nanoid(), kind: 'country', key: 'CA', roleId: COUNTRY, name: '🇨🇦 Canada' },
    ])
    .run();
}

function enroll(
  studentId: string,
  term: 'fall-2026' | 'winter-2027',
  placement: { section: string; cohort: string },
  opts: { signed?: boolean } = {},
) {
  const appId = nanoid();
  db.insert(schema.application)
    .values({ id: appId, applicantUserId: studentId, status: 'enrolled', term })
    .run();
  db.insert(schema.offer)
    .values({
      id: nanoid(),
      applicationId: appId,
      courseKey: 'topology',
      section: placement.section,
      cohort: placement.cohort,
      amountDueCents: 0,
      response: 'accepted',
      notifiedAt: now(),
    })
    .run();
  db.insert(schema.applicationResponse)
    .values({ applicationId: appId, questionKey: 'student_legal_name', value: JSON.stringify('Ada Lovelace'), updatedAt: now() })
    .run();
  if (opts.signed !== false) {
    for (const doc of agreementsFor(term)) {
      for (const signerKind of doc.signers) {
        db.insert(schema.agreementSignature)
          .values({
            id: nanoid(),
            applicationId: appId,
            document: doc.key,
            signerKind,
            signerUserId: studentId,
            typedName: 'Ada Lovelace',
            documentVersion: doc.version,
            documentHash: 'x',
          })
          .run();
      }
    }
  }
  return appId;
}

/** A linked student already in the guild holding the given role ids. */
function student(discordUserId: string, roleIds: string[]) {
  const id = nanoid();
  db.insert(schema.user).values({ id, email: `${id}@example.com`, createdAt: now() }).run();
  db.insert(schema.discordLink).values({ userId: id, discordUserId, discordUsername: 'x', linkedAt: now() }).run();
  guild.members.set(discordUserId, { nick: 'Ada Lovelace', roleIds });
  return id;
}

beforeAll(() => {
  runMigrations();
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(JAN_2);
  for (const t of [
    schema.agreementSignature,
    schema.offer,
    schema.applicationResponse,
    schema.application,
    schema.discordLink,
    schema.discordRole,
    schema.user,
  ]) {
    db.delete(t).run();
  }
  guild.roles = [];
  guild.members = new Map();
  guild.removedFromGuild = [];
  seedRoles();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('the Alum role', () => {
  it('gives a fall-only student Alum and takes back only their section roles', async () => {
    const id = student('d-fall', [T1, T1G1, COUNTRY, STAFF_GIVEN]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-1', cohort: '1' });

    const report = await syncAlumni();

    expect(report.role).toBe('created');
    const alum = guild.roles.find((r) => r.name === 'Alum')!;
    expect(guild.members.get('d-fall')!.roleIds.sort()).toEqual(
      [COUNTRY, STAFF_GIVEN, alum.id].sort(),
    );
    expect(guild.removedFromGuild).toEqual([]);
  });

  it('gives a returning student Alum alongside their winter roles', async () => {
    // Fall in Topology-2 group 3; winter in Topology-1 group 1.
    const id = student('d-back', [T2, T2G3]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-2', cohort: '3' });
    const winter = enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '1' });

    await syncAlumni();
    const alum = guild.roles.find((r) => r.name === 'Alum')!;
    // The sweep leaves a placed student's section roles to syncMember.
    expect(guild.members.get('d-back')!.roleIds.sort()).toEqual([T2, T2G3, alum.id].sort());

    await syncMember(winter);
    expect(guild.members.get('d-back')!.roleIds.sort()).toEqual([T1, T1G1, alum.id].sort());
  });

  it('joins a returning student who left the server with Alum already on', async () => {
    // Someone else's sweep has created the Alum role by now.
    const other = student('d-other', []);
    enroll(other, 'fall-2026', { section: 'TOPOLOGY-2', cohort: '3' });
    await syncAlumni();
    const alum = guild.roles.find((r) => r.name === 'Alum')!;

    const id = student('d-rejoin', []);
    guild.members.delete('d-rejoin');
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-2', cohort: '3' });
    const winter = enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '1' });

    expect(await syncMember(winter, { accessToken: 'tok' })).toEqual({ status: 'joined' });
    expect(guild.members.get('d-rejoin')!.roleIds.sort()).toEqual([T1, T1G1, alum.id].sort());
  });

  it('strips a returning student who has not finished signing for winter', async () => {
    const id = student('d-unsigned', [T2, T2G3]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-2', cohort: '3' });
    enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '1' }, { signed: false });

    await syncAlumni();
    const alum = guild.roles.find((r) => r.name === 'Alum')!;
    expect(guild.members.get('d-unsigned')!.roleIds).toEqual([alum.id]);
  });

  it('leaves a winter-only student out of it', async () => {
    const id = student('d-new', []);
    const winter = enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '1' });
    expect(isAlum(id)).toBe(false);

    await syncAlumni();
    await syncMember(winter);
    expect(guild.members.get('d-new')!.roleIds.sort()).toEqual([T1, T1G1].sort());
  });

  it('adopts an existing Alum role instead of making a second one', async () => {
    guild.roles.push({ id: 'role-made-by-hand', name: 'alum', position: 1, managed: false });
    const id = student('d-fall2', [T1]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-1', cohort: '1' });

    const report = await syncAlumni();
    expect(report.role).toBe('adopted');
    expect(guild.roles.filter((r) => r.name.toLowerCase() === 'alum')).toHaveLength(1);
    expect(guild.members.get('d-fall2')!.roleIds).toEqual(['role-made-by-hand']);
  });

  it('changes nothing on a dry run', async () => {
    const id = student('d-dry', [T1, T1G1]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-1', cohort: '1' });

    const report = await syncAlumni({ dryRun: true });
    expect(report.role).toBe('would_create');
    expect(report.results[0]!.outcome.status).toBe('updated');
    expect(guild.roles.some((r) => r.name === 'Alum')).toBe(false);
    expect(guild.members.get('d-dry')!.roleIds).toEqual([T1, T1G1]);
  });
});

describe('groups assigned after sections', () => {
  it('syncs the section role alone, then adds the group once it is set', async () => {
    const id = student('d-nogroup', []);
    const winter = enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '' });

    expect(await syncMember(winter)).toEqual({ status: 'updated', changes: [`+role ${T1}`] });
    expect(guild.members.get('d-nogroup')!.roleIds).toEqual([T1]);

    db.update(schema.offer).set({ cohort: '1' }).where(eq(schema.offer.applicationId, winter)).run();
    await syncMember(winter);
    expect(guild.members.get('d-nogroup')!.roleIds.sort()).toEqual([T1, T1G1].sort());
  });

  it('takes away a fall group role from a returning student until a winter group is set', async () => {
    const id = student('d-old-group', [T1, T1G1]);
    enroll(id, 'fall-2026', { section: 'TOPOLOGY-1', cohort: '1' });
    const winter = enroll(id, 'winter-2027', { section: 'TOPOLOGY-1', cohort: '' });

    await syncMember(winter);
    expect(guild.members.get('d-old-group')!.roleIds).toEqual([T1]);
  });
});
