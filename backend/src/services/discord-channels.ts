/*
 * Section categories and channels, created by copying ones a human set up.
 *
 * Every section in the guild is a category only its section role and staff
 * can see, holding #general, #problem-discussion, #questions and one
 * #group-N per group (also open to that group's role). Rather than encode
 * those permissions here, a new section copies the lowest-numbered existing
 * section of the same course, swapping its section and group roles for the
 * new ones. Staff and Director overwrites come along unchanged.
 *
 * Categories are recognised by permission, not by name: the category whose
 * overwrites mention a section role is that section's. A group channel is a
 * channel whose overwrites mention a group role. Names are display only, so a
 * renamed channel is still found.
 *
 * Never deletes, renames or re-permissions anything that exists. Sections
 * repeat term to term, so TOPOLOGY-1's category from fall is TOPOLOGY-1's in
 * winter.
 */

import { and, eq } from 'drizzle-orm';
import { CURRENT_TERM_KEY, sectionNumber, sectionRoleKey, groupRoleKey } from '@rp2/shared';
import { db } from '../db/client.js';
import { application, discordRole, offer } from '../db/schema.js';
import {
  createGuildChannel,
  listGuildChannels,
  type GuildChannel,
  type Overwrite,
} from '../integrations/discord/index.js';

const CATEGORY = 4;

export type ChannelReport = {
  actions: string[];
  /** Sections the bot could not lay out, with why. */
  problems: string[];
};

type SectionPlan = { section: string; courseKey: string; cohorts: string[] };

/** Every section placed in the term in class, with the groups assigned so far. */
function sectionsInClass(): SectionPlan[] {
  const rows = db
    .select({ section: offer.section, courseKey: offer.courseKey, cohort: offer.cohort })
    .from(offer)
    .innerJoin(application, eq(application.id, offer.applicationId))
    .where(and(eq(application.status, 'enrolled'), eq(application.term, CURRENT_TERM_KEY)))
    .all();

  const by = new Map<string, SectionPlan>();
  for (const r of rows) {
    if (!r.section || !r.courseKey) continue;
    const key = sectionRoleKey(r.section);
    const plan = by.get(key) ?? { section: key, courseKey: r.courseKey, cohorts: [] };
    const cohort = r.cohort?.trim();
    if (cohort && !plan.cohorts.includes(cohort)) plan.cohorts.push(cohort);
    by.set(key, plan);
  }
  for (const p of by.values()) p.cohorts.sort((a, b) => Number(a) - Number(b) || a.localeCompare(b));
  return [...by.values()].sort((a, b) => a.section.localeCompare(b.section, 'en', { numeric: true }));
}

function roleIdFor(kind: 'section' | 'group', key: string): string | null {
  return (
    db
      .select({ roleId: discordRole.roleId })
      .from(discordRole)
      .where(and(eq(discordRole.kind, kind), eq(discordRole.key, key)))
      .get()?.roleId ?? null
  );
}

/** Group role ids recorded for a section: 'CGT-1' -> ids of CGT-1/1, CGT-1/2, ... */
function groupRoleIdsOf(section: string): Set<string> {
  return new Set(
    db
      .select({ key: discordRole.key, roleId: discordRole.roleId })
      .from(discordRole)
      .where(eq(discordRole.kind, 'group'))
      .all()
      .filter((r) => r.key.startsWith(`${section}/`))
      .map((r) => r.roleId),
  );
}

function categoryOf(channels: GuildChannel[], sectionRoleId: string): GuildChannel | null {
  return channels.find((c) => c.type === CATEGORY && c.overwrites.some((o) => o.id === sectionRoleId)) ?? null;
}

function remap(overwrites: Overwrite[], map: Map<string, string>): Overwrite[] {
  return overwrites.map((o) => ({ ...o, id: map.get(o.id) ?? o.id }));
}

/** 'Combinatorial Game Theory-1' -> 'Combinatorial Game Theory-3'. */
function renumber(name: string, n: string): string {
  return /\d+$/.test(name) ? name.replace(/\d+$/, n) : `${name}-${n}`;
}

/**
 * Create whatever categories and channels the sections in class are missing.
 *
 * Run after ensureRoles has created the section and group roles: a section
 * or group whose role is not recorded yet is reported and skipped, since a
 * channel cannot be opened to a role that does not exist.
 */
export async function ensureSectionChannels(opts: { dryRun?: boolean } = {}): Promise<ChannelReport> {
  const dry = opts.dryRun === true;
  const actions: string[] = [];
  const problems: string[] = [];
  const channels = await listGuildChannels();
  const plans = sectionsInClass();

  for (const plan of plans) {
    const n = sectionNumber(plan.section);
    const roleId = roleIdFor('section', plan.section);
    if (!n || !roleId) {
      problems.push(`${plan.section}: no section role recorded yet (run reconcile with --create-missing first)`);
      continue;
    }

    // The template: the lowest-numbered sibling that already has a category.
    const prefix = plan.section.replace(/-\d+$/, '');
    const template = channels
      .filter((c) => c.type === CATEGORY)
      .map((c) => {
        for (let i = 1; i <= 20; i += 1) {
          const sibling = `${prefix}-${i}`;
          if (sibling === plan.section) continue;
          const id = roleIdFor('section', sibling);
          if (id && c.overwrites.some((o) => o.id === id)) return { category: c, section: sibling, roleId: id, i };
        }
        return null;
      })
      .filter((t): t is NonNullable<typeof t> => t !== null)
      .sort((a, b) => a.i - b.i)[0];

    let category = categoryOf(channels, roleId);
    let categoryId = category?.id ?? null;

    if (!category) {
      if (!template) {
        problems.push(`${plan.section}: no other ${prefix} section has a category to copy`);
        continue;
      }
      const map = new Map([[template.roleId, roleId]]);
      const name = renumber(template.category.name, n);
      actions.push(`create category "${name}" (copied from "${template.category.name}")`);
      if (!dry) {
        categoryId = (
          await createGuildChannel({
            name,
            type: CATEGORY,
            overwrites: remap(template.category.overwrites, map),
          })
        ).id;
      } else {
        categoryId = `(new ${name})`;
      }
      const templateGroups = groupRoleIdsOf(template.section);
      const sectionWide = channels
        .filter((c) => c.parentId === template.category.id)
        .filter((c) => !c.overwrites.some((o) => templateGroups.has(o.id)))
        .sort((a, b) => a.position - b.position);
      for (const c of sectionWide) {
        actions.push(`  create #${c.name} in "${name}"`);
        if (!dry) {
          await createGuildChannel({
            name: c.name,
            type: c.type,
            parentId: categoryId,
            topic: c.topic,
            overwrites: remap(c.overwrites, map),
          });
        }
      }
      category = { id: categoryId, name, type: CATEGORY, parentId: null, position: 0, topic: null, overwrites: [] };
    }

    // Group channels: one per assigned group that has a role but no channel.
    const ownGroups = groupRoleIdsOf(plan.section);
    for (const cohort of plan.cohorts) {
      const groupId = roleIdFor('group', groupRoleKey(plan.section, cohort));
      if (!groupId) {
        problems.push(`${plan.section} group ${cohort}: no group role recorded yet`);
        continue;
      }
      if (channels.some((c) => c.overwrites.some((o) => o.id === groupId && (BigInt(o.allow) & 1024n) !== 0n))) {
        continue;
      }

      // Copy a group channel: this section's own if it has one, else the template's.
      const pick = (sectionRole: string, groupIds: Set<string>, parent: string) => {
        const c = channels
          .filter((x) => x.parentId === parent)
          .find((x) => x.overwrites.some((o) => groupIds.has(o.id)));
        return c ? { channel: c, sectionRole, groupIds } : null;
      };
      const source =
        (category.id && !category.id.startsWith('(') ? pick(roleId, ownGroups, category.id) : null) ??
        (template ? pick(template.roleId, groupRoleIdsOf(template.section), template.category.id) : null);
      if (!source) {
        problems.push(`${plan.section} group ${cohort}: no group channel anywhere in ${prefix} to copy`);
        continue;
      }
      const map = new Map<string, string>([[source.sectionRole, roleId]]);
      for (const g of source.groupIds) map.set(g, groupId);
      // A merged channel (#group-1-and-4) names two groups; the copy is for one.
      const overwrites = remap(source.channel.overwrites, map).filter(
        (o, i, all) => all.findIndex((x) => x.id === o.id) === i,
      );
      const name = `group-${cohort}`;
      actions.push(`  create #${name} in "${category.name}"`);
      if (!dry) {
        await createGuildChannel({ name, type: source.channel.type, parentId: categoryId, overwrites });
      }
    }
  }

  return { actions, problems };
}
