/** Dispatched on `window` by anything that wants the shortcut sheet open (the Settings "View all shortcuts" button, the header button). */
export const OPEN_SHORTCUTS_EVENT = 'mm:open-shortcuts';

export type ShortcutKind = 'goto' | 'action';
export type ShortcutGroup = 'Navigate' | 'Interface';

export interface ShortcutDef {
  /** Stable id, also the key of a user override in preferences (`goto.<page>` / `action.<name>`). */
  readonly id: string;
  readonly kind: ShortcutKind;
  readonly group: ShortcutGroup;
  readonly label: string;
  /** Lower-case single key: the second key of a "G then <key>" chord for `goto`, a bare key for `action`. */
  readonly defaultKey: string;
  /** Where a `goto` shortcut leads. */
  readonly href?: string;
  /** Only offered when this local feature is switched on. */
  readonly requires?: 'advisor';
}

/**
 * Every shortcut the app has. Go-to chords follow the Gmail/GitHub/Linear convention ("G then a letter") and use a
 * mnemonic letter; the five that existed first keep their keys so nobody's muscle memory breaks.
 * Fixed and not editable: Ctrl/⌘ K (search), ? (this reference) and G (the chord leader).
 */
export const SHORTCUT_DEFS: readonly ShortcutDef[] = [
  { id: 'goto.dashboard', kind: 'goto', group: 'Navigate', label: 'Dashboard', defaultKey: 'd', href: '/dashboard' },
  { id: 'goto.portfolio', kind: 'goto', group: 'Navigate', label: 'Portfolio', defaultKey: 'p', href: '/portfolio' },
  { id: 'goto.markets', kind: 'goto', group: 'Navigate', label: 'Markets', defaultKey: 'm', href: '/markets' },
  { id: 'goto.screener', kind: 'goto', group: 'Navigate', label: 'Screener', defaultKey: 'e', href: '/screener' },
  { id: 'goto.funds', kind: 'goto', group: 'Navigate', label: 'Funds', defaultKey: 'f', href: '/funds' },
  { id: 'goto.ipos', kind: 'goto', group: 'Navigate', label: 'IPOs', defaultKey: 'i', href: '/ipos' },
  { id: 'goto.research', kind: 'goto', group: 'Navigate', label: 'Research', defaultKey: 'r', href: '/research' },
  { id: 'goto.news', kind: 'goto', group: 'Navigate', label: 'News', defaultKey: 'n', href: '/news' },
  { id: 'goto.mitra', kind: 'goto', group: 'Navigate', label: 'Mitra chat', defaultKey: 'c', href: '/mitra' },
  { id: 'goto.agents', kind: 'goto', group: 'Navigate', label: 'Agents', defaultKey: 't', href: '/agents' },
  { id: 'goto.advisor', kind: 'goto', group: 'Navigate', label: 'Advisor', defaultKey: 'v', href: '/advisor', requires: 'advisor' },
  { id: 'goto.alerts', kind: 'goto', group: 'Navigate', label: 'Alerts', defaultKey: 'a', href: '/alerts' },
  { id: 'goto.notes', kind: 'goto', group: 'Navigate', label: 'Notes', defaultKey: 'o', href: '/notes' },
  { id: 'goto.settings', kind: 'goto', group: 'Navigate', label: 'Settings', defaultKey: 's', href: '/settings' },
  { id: 'goto.api', kind: 'goto', group: 'Navigate', label: 'API reference', defaultKey: 'x', href: '/api-docs' },
  { id: 'action.search', kind: 'action', group: 'Interface', label: 'Focus search', defaultKey: '/' },
  { id: 'action.sidebar', kind: 'action', group: 'Interface', label: 'Collapse or expand the sidebar', defaultKey: '[' },
  { id: 'action.values', kind: 'action', group: 'Interface', label: 'Hide or show values', defaultKey: 'h' },
];

/** User overrides as stored in preferences: shortcut id -> the key chosen instead of the default. */
export type Bindings = Readonly<Record<string, string>>;

export interface ResolvedShortcut extends ShortcutDef {
  /** The key in force: the user's override when it is valid and free, otherwise the default. Empty if neither is free. */
  readonly key: string;
  readonly isDefault: boolean;
}

/** How long the second key of a chord may lag the first. */
export const CHORD_TIMEOUT_MS = 1200;

export const CHORD_LEADER = 'g';
export const HELP_KEY = '?';

const GOTO_KEY = /^[a-z0-9]$/;
const ACTION_KEY = /^[a-z0-9[\]\\/,.;'\-=]$/;

const defById = new Map(SHORTCUT_DEFS.map((d) => [d.id, d]));

function keyPatternFor(kind: ShortcutKind): RegExp {
  return kind === 'goto' ? GOTO_KEY : ACTION_KEY;
}

function normalizeKey(raw: string): string {
  return raw.length === 1 ? raw.toLowerCase() : raw;
}

function reservedReason(key: string): string | null {
  if (key === CHORD_LEADER) return 'G starts the go-to shortcuts, so it cannot be used here.';
  if (key === HELP_KEY) return '? always opens this reference, so it cannot be used here.';
  return null;
}

/** Why `rawKey` cannot be a binding for this kind of shortcut, or null when it is a well-formed, unreserved key. */
function shapeProblem(kind: ShortcutKind, rawKey: string): string | null {
  const key = normalizeKey(rawKey);
  if (key.length !== 1) return 'Press a single key.';
  const reserved = reservedReason(key);
  if (reserved) return reserved;
  if (!keyPatternFor(kind).test(key)) {
    return kind === 'goto' ? 'Use a letter or a number.' : 'Use a letter, a number or one of [ ] \\ / , . ; \' - =.';
  }
  return null;
}

/** Applies overrides to the defaults. An override that is invalid or collides with an earlier shortcut falls back to the default. */
export function resolveBindings(overrides: Bindings = {}, options: { advisorEnabled?: boolean } = {}): readonly ResolvedShortcut[] {
  const taken: Record<ShortcutKind, Set<string>> = { goto: new Set(), action: new Set() };
  const out: ResolvedShortcut[] = [];
  for (const def of SHORTCUT_DEFS) {
    if (def.requires === 'advisor' && !options.advisorEnabled) continue;
    const wanted = overrides[def.id];
    const candidate = typeof wanted === 'string' ? normalizeKey(wanted) : null;
    const useOverride = candidate !== null && shapeProblem(def.kind, candidate) === null && !taken[def.kind].has(candidate);
    const key = useOverride ? candidate : taken[def.kind].has(def.defaultKey) ? '' : def.defaultKey;
    if (key) taken[def.kind].add(key);
    out.push({ ...def, key, isDefault: key === def.defaultKey });
  }
  return out;
}

export const DEFAULT_BINDINGS: readonly ResolvedShortcut[] = resolveBindings({}, { advisorEnabled: true });

export type BindingCheck = { readonly ok: true; readonly key: string } | { readonly ok: false; readonly reason: string };

/** Checks one proposed change before it is saved, against the overrides already in place. */
export function validateBinding(id: string, rawKey: string, overrides: Bindings): BindingCheck {
  const def = defById.get(id);
  if (!def) return { ok: false, reason: 'Unknown shortcut.' };
  const problem = shapeProblem(def.kind, rawKey);
  if (problem) return { ok: false, reason: problem };
  const key = normalizeKey(rawKey);
  const clash = resolveBindings(overrides, { advisorEnabled: true }).find((s) => s.kind === def.kind && s.id !== id && s.key === key);
  if (clash) return { ok: false, reason: `${key.toUpperCase()} is already used for ${clash.label}. Change that one first.` };
  return { ok: true, key };
}

/** Keeps only well-formed overrides of known shortcuts that differ from the default, so what is stored stays minimal. */
export function sanitizeOverrides(raw: unknown): Bindings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [id, value] of Object.entries(raw as Record<string, unknown>)) {
    const def = defById.get(id);
    if (!def || typeof value !== 'string') continue;
    if (shapeProblem(def.kind, value) !== null) continue;
    const key = normalizeKey(value);
    if (key !== def.defaultKey) out[id] = key;
  }
  return out;
}

/** The first problem in a whole set of overrides (unknown id, bad key, two shortcuts on one key), or null when clean. Used to reject a bad save. */
export function validateOverrides(overrides: Bindings): string | null {
  const used: Record<ShortcutKind, Map<string, string>> = { goto: new Map(), action: new Map() };
  for (const def of SHORTCUT_DEFS) {
    const raw = overrides[def.id];
    if (raw !== undefined) {
      const problem = shapeProblem(def.kind, raw);
      if (problem) return `${def.label}: ${problem}`;
    }
    const key = normalizeKey(raw ?? def.defaultKey);
    const other = used[def.kind].get(key);
    if (other) return `${key.toUpperCase()} is already used for ${other}.`;
    used[def.kind].set(key, def.label);
  }
  const unknown = Object.keys(overrides).find((id) => !defById.has(id));
  return unknown ? `Unknown shortcut "${unknown}".` : null;
}

export interface ChordState {
  /** Timestamp the leader key was pressed, or null when no chord is pending. */
  readonly armedAt: number | null;
}

export const IDLE_STATE: ChordState = { armedAt: null };

export interface KeyInput {
  readonly key: string;
  /** The physical key (`KeyboardEvent.code`); lets Shift + / open the reference on layouts that report another character. */
  readonly code?: string;
  readonly shiftKey?: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  /** The event target is a text-entry element. */
  readonly editable: boolean;
  /** Any modal dialog is open. */
  readonly dialogOpen: boolean;
  /** The shortcut-help dialog is the one that is open. */
  readonly helpOpen: boolean;
  readonly isMac: boolean;
}

export type KeyAction =
  | { readonly type: 'none' }
  | { readonly type: 'focus-search' }
  | { readonly type: 'toggle-help' }
  | { readonly type: 'toggle-sidebar' }
  | { readonly type: 'toggle-values' }
  | { readonly type: 'navigate'; readonly href: string };

export interface KeyResult {
  readonly state: ChordState;
  readonly action: KeyAction;
}

const NONE: KeyAction = { type: 'none' };

const ACTION_BY_ID: Readonly<Record<string, KeyAction>> = {
  'action.search': { type: 'focus-search' },
  'action.sidebar': { type: 'toggle-sidebar' },
  'action.values': { type: 'toggle-values' },
};

/** Pure keyboard-shortcut reducer: (chord state, key press, clock, bindings) -> (new state, action). */
export function resolveKey(
  state: ChordState,
  input: KeyInput,
  now: number,
  bindings: readonly ResolvedShortcut[] = DEFAULT_BINDINGS,
): KeyResult {
  const key = input.key.toLowerCase();
  const modKey = input.isMac ? input.metaKey : input.ctrlKey;

  if (modKey && !input.altKey && key === 'k') {
    return { state: IDLE_STATE, action: input.dialogOpen ? NONE : { type: 'focus-search' } };
  }

  if (input.editable || input.metaKey || input.ctrlKey || input.altKey) {
    return { state: IDLE_STATE, action: NONE };
  }

  if (input.key === HELP_KEY || (input.code === 'Slash' && input.shiftKey === true)) {
    const allowed = !input.dialogOpen || input.helpOpen;
    return { state: IDLE_STATE, action: allowed ? { type: 'toggle-help' } : NONE };
  }

  if (input.dialogOpen) return { state: IDLE_STATE, action: NONE };

  if (state.armedAt !== null && now - state.armedAt <= CHORD_TIMEOUT_MS) {
    const target = bindings.find((s) => s.kind === 'goto' && s.key === key);
    if (target?.href) return { state: IDLE_STATE, action: { type: 'navigate', href: target.href } };
  }

  if (key === CHORD_LEADER) return { state: { armedAt: now }, action: NONE };

  const act = bindings.find((s) => s.kind === 'action' && s.key === key);
  return { state: IDLE_STATE, action: (act && ACTION_BY_ID[act.id]) || NONE };
}

export function isEditableTarget(target: { tagName: string; isContentEditable?: boolean } | null): boolean {
  if (!target) return false;
  if (target.isContentEditable) return true;
  return ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName.toUpperCase());
}

/** "G then P" for routes that have a go-to chord in force, otherwise undefined. */
export function shortcutHintFor(href: string, bindings: readonly ResolvedShortcut[] = DEFAULT_BINDINGS): string | undefined {
  const match = bindings.find((s) => s.kind === 'goto' && s.href === href && s.key);
  return match ? `${CHORD_LEADER.toUpperCase()} then ${match.key.toUpperCase()}` : undefined;
}

export function detectMac(nav: { platform?: string; userAgent?: string }): boolean {
  return /mac|iphone|ipad/i.test(nav.platform || nav.userAgent || '');
}
