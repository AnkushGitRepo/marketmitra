import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parseSkillMarkdown, type SkillDefinition } from './skillFormat';

let cachedBuiltIns: readonly SkillDefinition[] | null = null;

/** Reads and caches all built-in `skills/<name>/SKILL.md` files from the repository root. */
export function loadBuiltInSkills(): readonly SkillDefinition[] {
  if (cachedBuiltIns) return cachedBuiltIns;

  const dir = join(process.cwd(), 'skills');
  if (!existsSync(dir)) return [];

  const loaded: SkillDefinition[] = [];
  const entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const skillPath = join(dir, entry.name, 'SKILL.md');
    if (!existsSync(skillPath)) continue;
    try {
      const raw = readFileSync(skillPath, 'utf8');
      const parsed = parseSkillMarkdown(raw, { defaultBuiltIn: true });
      if (parsed.ok) {
        loaded.push({ ...parsed.skill, isBuiltIn: true });
      }
    } catch {
      // Skip unreadable file cleanly rather than breaking chat startup.
    }
  }

  cachedBuiltIns = loaded;
  return loaded;
}

/** Clears the cached built-in list (used in tests). */
export function clearBuiltInSkillsCache(): void {
  cachedBuiltIns = null;
}
