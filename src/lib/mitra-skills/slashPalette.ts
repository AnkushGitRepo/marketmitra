import type { MitraSkillView, SkillCategory } from './skillFormat';

export const MAX_PINNED_COMMANDS = 4;

export const DEFAULT_PINNED_COMMANDS: readonly string[] = [
  '/portfolio-health',
  '/ipo',
  '/earnings',
  '/compare',
];

export interface SlashCommandItem {
  readonly id: string;
  readonly slashCommand: string;
  readonly name: string;
  readonly description: string;
  readonly category: SkillCategory | 'System';
  readonly kind: 'action' | 'skill';
  readonly isBuiltIn: boolean;
}

const BUILTIN_QUICK_ACTIONS: readonly SlashCommandItem[] = [
  {
    id: 'action:skills',
    slashCommand: '/skills',
    name: 'skill-vault-drawer',
    description: 'Open the Skill Vault drawer to inspect, edit, toggle, import/export, or create SKILL.md workflows.',
    category: 'System',
    kind: 'action',
    isBuiltIn: true,
  },
];

/** Builds ordered slash-command items from enabled skills plus Quick Actions. */
export function buildSlashCommandItems(skills: readonly MitraSkillView[]): SlashCommandItem[] {
  const skillItems: SlashCommandItem[] = skills
    .filter((s) => s.enabled && Boolean(s.slashCommand))
    .map((s) => ({
      id: `skill:${s.name}`,
      slashCommand: s.slashCommand!,
      name: s.name,
      description: s.description,
      category: s.category,
      kind: 'skill',
      isBuiltIn: s.isBuiltIn,
    }));

  return [...skillItems, ...BUILTIN_QUICK_ACTIONS];
}

/**
 * Extracts the active slash-command search query when the user is typing `/...` at the start
 * of the composer draft (with no space yet). Returns `null` when not in slash-autocomplete mode.
 */
export function extractSlashQuery(draft: string): string | null {
  const match = draft.match(/^\/([a-z0-9-]*)$/i);
  if (!match) return null;
  return match[1].toLowerCase();
}

/** Filters slash-command items by command, skill name, or description, grouped into Skills & Quick Actions. */
export function filterSlashCommands(
  items: readonly SlashCommandItem[],
  query: string
): {
  readonly skills: readonly SlashCommandItem[];
  readonly actions: readonly SlashCommandItem[];
  readonly flat: readonly SlashCommandItem[];
} {
  const q = query.trim().toLowerCase();
  const matched = q
    ? items.filter(
        (item) =>
          item.slashCommand.toLowerCase().includes(q) ||
          item.name.toLowerCase().includes(q) ||
          item.description.toLowerCase().includes(q)
      )
    : [...items];

  const skills = matched.filter((i) => i.kind === 'skill');
  const actions = matched.filter((i) => i.kind === 'action');
  return { skills, actions, flat: [...skills, ...actions] };
}

/** Resolves up to 4 pinned slash-command items from preferred commands + enabled skills. */
export function resolvePinnedSlashItems(
  items: readonly SlashCommandItem[],
  pinnedCommands: readonly string[] = DEFAULT_PINNED_COMMANDS
): SlashCommandItem[] {
  const byCmd = new Map(items.filter((i) => i.kind === 'skill').map((i) => [i.slashCommand.toLowerCase(), i]));
  const picked: SlashCommandItem[] = [];
  const seen = new Set<string>();

  for (const cmd of pinnedCommands) {
    const item = byCmd.get(cmd.toLowerCase());
    if (item && !seen.has(item.slashCommand)) {
      picked.push(item);
      seen.add(item.slashCommand);
      if (picked.length >= MAX_PINNED_COMMANDS) return picked;
    }
  }

  for (const item of items) {
    if (item.kind !== 'skill' || seen.has(item.slashCommand)) continue;
    picked.push(item);
    seen.add(item.slashCommand);
    if (picked.length >= MAX_PINNED_COMMANDS) break;
  }

  return picked;
}
