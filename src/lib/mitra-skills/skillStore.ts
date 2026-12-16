import { getDb } from '@/lib/mongodb';
import { loadBuiltInSkills } from './builtInSkills';
import {
  MAX_SKILL_BODY_CHARS,
  MAX_SKILL_DESC_LENGTH,
  MAX_SKILL_VERSIONS,
  MAX_USER_SKILLS,
  mergeBuiltInAndUserSkills,
  normalizeSkillCategory,
  normalizeSkillName,
  normalizeSlashCommand,
  validateSkillSafety,
  type AgentSkillDoc,
  type MitraSkillView,
  type SkillCategory,
  type SkillVersionSnapshot,
} from './skillFormat';

export { mergeBuiltInAndUserSkills, type AgentSkillDoc };

export interface SaveSkillInput {
  readonly name: string;
  readonly description: string;
  readonly slashCommand?: string | null;
  readonly category?: SkillCategory;
  readonly markdownBody: string;
  readonly enabled?: boolean;
  readonly changeSummary?: string | null;
}

let indexPromise: Promise<unknown> | null = null;

async function collection() {
  const db = await getDb();
  const col = db.collection<AgentSkillDoc>('agentSkills');
  indexPromise ??= col.createIndex({ userId: 1, name: 1 }, { unique: true }).catch(() => {
    indexPromise = null;
  });
  await indexPromise;
  return col;
}

/** Lists all built-in + user-created skills for `userId`. */
export async function listMergedSkills(userId: string): Promise<MitraSkillView[]> {
  const builtIns = loadBuiltInSkills();
  const col = await collection();
  const userDocs = await col.find({ userId }).toArray();
  return mergeBuiltInAndUserSkills(builtIns, userDocs);
}

/** Finds a single merged skill by `name` or `slashCommand`. */
export async function findMergedSkill(
  userId: string,
  nameOrCommand: string
): Promise<MitraSkillView | null> {
  const skills = await listMergedSkills(userId);
  const q = nameOrCommand.trim().toLowerCase();
  return (
    skills.find((s) => s.name === q || (s.slashCommand && s.slashCommand.toLowerCase() === q)) ??
    null
  );
}

/** Creates or updates a user skill (or built-in override) with version history & safety validation. */
export async function saveUserSkill(
  userId: string,
  input: SaveSkillInput,
  now: Date = new Date()
): Promise<MitraSkillView> {
  const name = normalizeSkillName(input.name);
  if (name.length < 2) {
    throw new Error('Skill name must be at least 2 characters (lowercase letters, digits, hyphens).');
  }
  const description = input.description.replace(/\s+/g, ' ').trim().slice(0, MAX_SKILL_DESC_LENGTH);
  if (description.length < 10) {
    throw new Error('Skill description must be at least 10 characters.');
  }
  const markdownBody = input.markdownBody.trim();
  if (!markdownBody || markdownBody.length > MAX_SKILL_BODY_CHARS) {
    throw new Error(`Skill instructions must be 1–${MAX_SKILL_BODY_CHARS} characters.`);
  }

  const slashCommand = input.slashCommand ? normalizeSlashCommand(input.slashCommand) : null;
  if (input.slashCommand && input.slashCommand.trim() && !slashCommand) {
    throw new Error('Slash command must start with / followed by lowercase letters, digits, or hyphens.');
  }

  const safety = validateSkillSafety({ name, description, markdownBody });
  if (!safety.safe) {
    throw new Error(safety.reason);
  }

  const builtIns = loadBuiltInSkills();
  const builtIn = builtIns.find((b) => b.name === name) ?? null;

  const col = await collection();
  const existing = await col.findOne({ userId, name });

  if (!existing && !builtIn) {
    const customCount = await col.countDocuments({ userId, isBuiltIn: false });
    if (customCount >= MAX_USER_SKILLS) {
      throw new Error(`You can save at most ${MAX_USER_SKILLS} custom skills.`);
    }
  }

  const category = normalizeSkillCategory(input.category ?? existing?.category ?? builtIn?.category);
  const enabled = input.enabled ?? existing?.enabled ?? true;

  let versions: SkillVersionSnapshot[] = existing ? [...existing.versions] : [];
  let nextVersion = 1;

  if (existing) {
    versions.unshift({
      version: existing.version,
      description: existing.description,
      slashCommand: existing.slashCommand,
      category: existing.category,
      markdownBody: existing.markdownBody,
      changeSummary: input.changeSummary?.trim() || null,
      savedAt: now.toISOString(),
    });
    versions = versions.slice(0, MAX_SKILL_VERSIONS);
    nextVersion = existing.version + 1;
  } else if (builtIn) {
    versions = [
      {
        version: builtIn.version,
        description: builtIn.description,
        slashCommand: builtIn.slashCommand,
        category: builtIn.category,
        markdownBody: builtIn.markdownBody,
        changeSummary: input.changeSummary?.trim() || 'Customized built-in skill',
        savedAt: now.toISOString(),
      },
    ];
    nextVersion = builtIn.version + 1;
  }

  await col.updateOne(
    { userId, name },
    {
      $set: {
        description,
        slashCommand,
        category,
        markdownBody,
        isBuiltIn: Boolean(builtIn),
        enabled,
        version: nextVersion,
        versions,
        updatedAt: now,
      },
      $setOnInsert: {
        userId,
        name,
        createdAt: now,
      },
    },
    { upsert: true }
  );

  const merged = await findMergedSkill(userId, name);
  if (!merged) throw new Error('Could not load saved skill.');
  return merged;
}

/** Enables or disables a skill (works for both built-in and custom skills). */
export async function toggleSkillEnabled(
  userId: string,
  name: string,
  enabled: boolean,
  now: Date = new Date()
): Promise<MitraSkillView | null> {
  const normalized = normalizeSkillName(name);
  const builtIns = loadBuiltInSkills();
  const builtIn = builtIns.find((b) => b.name === normalized) ?? null;

  const col = await collection();
  const existing = await col.findOne({ userId, name: normalized });
  if (!existing && !builtIn) return null;

  if (existing) {
    await col.updateOne({ userId, name: normalized }, { $set: { enabled, updatedAt: now } });
  } else if (builtIn) {
    await col.insertOne({
      userId,
      name: builtIn.name,
      description: builtIn.description,
      slashCommand: builtIn.slashCommand,
      category: builtIn.category,
      markdownBody: builtIn.markdownBody,
      isBuiltIn: true,
      enabled,
      version: builtIn.version,
      versions: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  return findMergedSkill(userId, normalized);
}

/** Rolls a customized or updated skill back to a previous version snapshot. */
export async function rollbackUserSkill(
  userId: string,
  name: string,
  targetVersion?: number,
  now: Date = new Date()
): Promise<MitraSkillView | null> {
  const normalized = normalizeSkillName(name);
  const col = await collection();
  const existing = await col.findOne({ userId, name: normalized });
  if (!existing || existing.versions.length === 0) return null;

  const target =
    targetVersion !== undefined
      ? existing.versions.find((v) => v.version === targetVersion)
      : existing.versions[0];
  if (!target) return null;

  const builtIn = loadBuiltInSkills().find((b) => b.name === normalized);
  if (builtIn && target.version === builtIn.version && target.markdownBody === builtIn.markdownBody) {
    await col.deleteOne({ userId, name: normalized });
    return findMergedSkill(userId, normalized);
  }

  const archiveCurrent: SkillVersionSnapshot = {
    version: existing.version,
    description: existing.description,
    slashCommand: existing.slashCommand,
    category: existing.category,
    markdownBody: existing.markdownBody,
    changeSummary: `Rolled back to v${target.version}`,
    savedAt: now.toISOString(),
  };

  const nextVersions = [
    archiveCurrent,
    ...existing.versions.filter((v) => v.version !== target.version),
  ].slice(0, MAX_SKILL_VERSIONS);

  await col.updateOne(
    { userId, name: normalized },
    {
      $set: {
        description: target.description,
        slashCommand: target.slashCommand,
        category: target.category,
        markdownBody: target.markdownBody,
        version: existing.version + 1,
        versions: nextVersions,
        updatedAt: now,
      },
    }
  );

  return findMergedSkill(userId, normalized);
}

/** Deletes a custom skill or removes a built-in override (restoring the built-in default). */
export async function deleteUserSkill(userId: string, name: string): Promise<boolean> {
  const normalized = normalizeSkillName(name);
  const col = await collection();
  const res = await col.deleteOne({ userId, name: normalized });
  return res.deletedCount > 0;
}
