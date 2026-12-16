import { PLAYBOOK_CATALOG } from './catalog';
import type { PlaybookContext, SelectedPlaybooks } from './types';

/** Deterministically selects modular H0 playbooks relevant to this turn. */
export function selectPlaybooks(ctx: PlaybookContext): SelectedPlaybooks {
  const modules = PLAYBOOK_CATALOG.filter((m) => m.shouldInclude(ctx));
  const matchedIds = modules.map((m) => `${m.id}@${m.version}`);
  const sections = modules.map((m) => m.build(ctx).trim()).filter(Boolean);
  return { modules, matchedIds, sections };
}
