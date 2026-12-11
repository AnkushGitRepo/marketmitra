import { describe, expect, it } from 'vitest';
import type { MitraSkillView } from './skillFormat';
import {
  DEFAULT_PINNED_COMMANDS,
  buildSlashCommandItems,
  extractSlashQuery,
  filterSlashCommands,
  resolvePinnedSlashItems,
} from './slashPalette';

const makeSkill = (name: string, slashCommand: string | null, enabled = true): MitraSkillView => ({
  name,
  slashCommand,
  description: `Workflow for ${name}`,
  category: 'Research',
  isBuiltIn: true,
  version: 1,
  markdownBody: '# Steps\n1. Check data.',
  enabled,
  isCustomized: false,
  versions: [],
  updatedAt: null,
});

describe('extractSlashQuery', () => {
  it('returns query while typing a leading /command without spaces', () => {
    expect(extractSlashQuery('/')).toBe('');
    expect(extractSlashQuery('/ip')).toBe('ip');
    expect(extractSlashQuery('/portfolio-health')).toBe('portfolio-health');
  });

  it('returns null after space or for mid-sentence slashes', () => {
    expect(extractSlashQuery('/ipo Tata')).toBeNull();
    expect(extractSlashQuery('Check P/E ratio')).toBeNull();
    expect(extractSlashQuery('')).toBeNull();
  });
});

describe('buildSlashCommandItems & filterSlashCommands', () => {
  const skills = [
    makeSkill('ipo-rhp-analyzer', '/ipo', true),
    makeSkill('portfolio-forensic-audit', '/portfolio-health', true),
    makeSkill('disabled-skill', '/disabled', false),
  ];

  it('includes enabled skills with slashCommand plus /skills action', () => {
    const items = buildSlashCommandItems(skills);
    expect(items.map((i) => i.slashCommand)).toEqual(['/ipo', '/portfolio-health', '/skills']);
  });

  it('filters by command, name, or description', () => {
    const items = buildSlashCommandItems(skills);
    const filtered = filterSlashCommands(items, 'ipo');
    expect(filtered.flat.map((i) => i.slashCommand)).toEqual(['/ipo']);

    const vault = filterSlashCommands(items, 'vault');
    expect(vault.actions.map((i) => i.slashCommand)).toEqual(['/skills']);
  });
});

describe('resolvePinnedSlashItems', () => {
  it('picks up to 4 pinned skills and falls back to available skills', () => {
    const skills = [
      makeSkill('portfolio-forensic-audit', '/portfolio-health'),
      makeSkill('ipo-rhp-analyzer', '/ipo'),
      makeSkill('quarterly-result-decoder', '/earnings'),
      makeSkill('head-to-head-comparator', '/compare'),
      makeSkill('precious-metals-tracker', '/bullion'),
    ];
    const items = buildSlashCommandItems(skills);
    const pinned = resolvePinnedSlashItems(items, DEFAULT_PINNED_COMMANDS);
    expect(pinned.map((p) => p.slashCommand)).toEqual(['/portfolio-health', '/ipo', '/earnings', '/compare']);

    const customPinned = resolvePinnedSlashItems(items, ['/bullion']);
    expect(customPinned).toHaveLength(4);
    expect(customPinned[0].slashCommand).toBe('/bullion');
  });
});
