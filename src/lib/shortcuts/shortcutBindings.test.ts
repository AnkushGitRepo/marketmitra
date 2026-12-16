import { describe, expect, it } from 'vitest';
import { buildNavSections } from '@/components/appshell/navItems';
import {
  IDLE_STATE,
  SHORTCUT_DEFS,
  resolveBindings,
  resolveKey,
  sanitizeOverrides,
  validateBinding,
  validateOverrides,
  type KeyInput,
} from './shortcuts';

const key = (k: string, over: Partial<KeyInput> = {}): KeyInput => ({
  key: k,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  editable: false,
  dialogOpen: false,
  helpOpen: false,
  isMac: false,
  ...over,
});

const all = resolveBindings({}, { advisorEnabled: true });

describe('defaults', () => {
  it('every sidebar page has a go-to shortcut', () => {
    const hrefs = buildNavSections(true).flatMap((s) => s.items.map((i) => i.href));
    const bound = new Set(SHORTCUT_DEFS.map((d) => d.href).filter(Boolean));
    expect(hrefs.filter((h) => !bound.has(h))).toEqual([]);
  });

  it('keeps the five original go-to keys', () => {
    const k = (id: string) => all.find((s) => s.id === id)?.key;
    expect([k('goto.dashboard'), k('goto.portfolio'), k('goto.markets'), k('goto.mitra'), k('goto.settings')]).toEqual(['d', 'p', 'm', 'c', 's']);
  });

  it('has no two shortcuts of the same kind on one key, and none on a reserved key', () => {
    for (const kind of ['goto', 'action'] as const) {
      const keys = all.filter((s) => s.kind === kind).map((s) => s.key);
      expect(new Set(keys).size).toBe(keys.length);
    }
    expect(all.some((s) => s.key === 'g' || s.key === '?')).toBe(false);
  });

  it('leaves the Advisor page out unless it is enabled', () => {
    expect(resolveBindings({}, { advisorEnabled: false }).some((s) => s.href === '/advisor')).toBe(false);
    expect(all.some((s) => s.href === '/advisor')).toBe(true);
  });
});

describe('resolveKey — every go-to default navigates', () => {
  it.each(SHORTCUT_DEFS.filter((d) => d.kind === 'goto').map((d) => [d.defaultKey, d.href] as const))('G then %s goes to %s', (second, href) => {
    const armed = resolveKey(IDLE_STATE, key('g'), 0);
    expect(resolveKey(armed.state, key(second), 50, all).action).toEqual({ type: 'navigate', href });
  });
});

describe('resolveKey — single-key actions', () => {
  it('/ focuses search, [ toggles the sidebar, h toggles values', () => {
    expect(resolveKey(IDLE_STATE, key('/'), 0, all).action.type).toBe('focus-search');
    expect(resolveKey(IDLE_STATE, key('['), 0, all).action.type).toBe('toggle-sidebar');
    expect(resolveKey(IDLE_STATE, key('h'), 0, all).action.type).toBe('toggle-values');
  });

  it('does nothing while typing, with a modifier, or with a dialog open', () => {
    for (const over of [{ editable: true }, { ctrlKey: true }, { metaKey: true }, { altKey: true }, { dialogOpen: true }]) {
      expect(resolveKey(IDLE_STATE, key('h', over), 0, all).action.type).toBe('none');
    }
  });

  it('a go-to key after G wins over an action on the same letter', () => {
    const custom = resolveBindings({ 'action.values': 'p' }, { advisorEnabled: true });
    const armed = resolveKey(IDLE_STATE, key('g'), 0);
    expect(resolveKey(armed.state, key('p'), 10, custom).action).toEqual({ type: 'navigate', href: '/portfolio' });
    expect(resolveKey(IDLE_STATE, key('p'), 0, custom).action.type).toBe('toggle-values');
  });

  it('a key with nothing bound does nothing', () => {
    expect(resolveKey(IDLE_STATE, key('z'), 0, all).action.type).toBe('none');
  });
});

describe('custom bindings', () => {
  it('G then the new key navigates, and the old key no longer does', () => {
    const custom = resolveBindings({ 'goto.news': 'w' }, { advisorEnabled: true });
    const armed = resolveKey(IDLE_STATE, key('g'), 0);
    expect(resolveKey(armed.state, key('w'), 10, custom).action).toEqual({ type: 'navigate', href: '/news' });
    expect(resolveKey(armed.state, key('n'), 10, custom).action.type).toBe('none');
  });

  it('a custom action key works', () => {
    const custom = resolveBindings({ 'action.sidebar': ']' }, { advisorEnabled: true });
    expect(resolveKey(IDLE_STATE, key(']'), 0, custom).action.type).toBe('toggle-sidebar');
    expect(resolveKey(IDLE_STATE, key('['), 0, custom).action.type).toBe('none');
  });

  it('ignores an override that collides with another shortcut or is invalid', () => {
    const custom = resolveBindings({ 'goto.news': 'd', 'goto.funds': 'GG', 'goto.nope': 'q' }, { advisorEnabled: true });
    expect(custom.find((s) => s.id === 'goto.news')?.key).toBe('n');
    expect(custom.find((s) => s.id === 'goto.dashboard')?.key).toBe('d');
    expect(custom.find((s) => s.id === 'goto.funds')?.key).toBe('f');
  });
});

describe('validateBinding', () => {
  it('accepts a free letter, digit or (for actions) symbol', () => {
    expect(validateBinding('goto.news', 'W', {})).toEqual({ ok: true, key: 'w' });
    expect(validateBinding('goto.news', '7', {})).toEqual({ ok: true, key: '7' });
    expect(validateBinding('action.sidebar', ']', {})).toEqual({ ok: true, key: ']' });
  });

  it('refuses a key already used by another shortcut of the same kind, naming it', () => {
    const r = validateBinding('goto.news', 'd', {});
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toContain('Dashboard');
  });

  it('allows keeping a shortcut on its own key', () => {
    expect(validateBinding('goto.news', 'n', {}).ok).toBe(true);
  });

  it('refuses reserved keys: G starts a chord and ? is the reference', () => {
    expect(validateBinding('goto.news', 'g', {}).ok).toBe(false);
    expect(validateBinding('action.values', 'g', {}).ok).toBe(false);
    expect(validateBinding('action.values', '?', {}).ok).toBe(false);
  });

  it('refuses symbols for go-to chords, multi-character input and unknown actions', () => {
    expect(validateBinding('goto.news', '[', {}).ok).toBe(false);
    expect(validateBinding('goto.news', 'ab', {}).ok).toBe(false);
    expect(validateBinding('goto.news', '', {}).ok).toBe(false);
    expect(validateBinding('goto.unknown', 'q', {}).ok).toBe(false);
  });

  it('checks against the overrides already in place', () => {
    const r = validateBinding('goto.funds', 'w', { 'goto.news': 'w' });
    expect(r.ok).toBe(false);
  });
});

describe('sanitizeOverrides and validateOverrides', () => {
  it('drops unknown ids, bad keys and values equal to the default', () => {
    expect(sanitizeOverrides({ 'goto.news': 'w', 'goto.funds': 'f', 'goto.nope': 'q', 'goto.ipos': 5, 'goto.alerts': 'gg' })).toEqual({ 'goto.news': 'w' });
  });

  it('returns an empty object for anything that is not an object', () => {
    expect(sanitizeOverrides(null)).toEqual({});
    expect(sanitizeOverrides('x')).toEqual({});
    expect(sanitizeOverrides([1])).toEqual({});
  });

  it('reports the first problem in a set of overrides, or null when clean', () => {
    expect(validateOverrides({ 'goto.news': 'w' })).toBeNull();
    expect(validateOverrides({ 'goto.news': 'd' })).toMatch(/Dashboard/);
    expect(validateOverrides({ 'goto.news': 'w', 'goto.funds': 'w' })).toMatch(/already used/i);
    expect(validateOverrides({ 'goto.nope': 'w' })).toMatch(/unknown/i);
  });
});
