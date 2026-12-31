// What an analyst remembers about one stock (#612, ADR 0113). Pure and immutable: every function returns a new memory.
//
// The web is untrusted, so memory is written only by the analyst's own check, never from a chat, and only from a strict shape: each fact must
// name a page address that really came back from a search in that run (the caller passes the allowed set), and every string is clipped and
// stripped of markup and role prefixes. A fact the user edits becomes theirs and is never replaced by the analyst.

import { normalizeUrl } from '@/lib/mitra-chat/webTools';
import type { AnalystMemory, MemoryDelta, MemoryFact } from './types';

export const MAX_FACTS = 40;
export const MAX_QUESTIONS = 10;
export const MAX_DELTAS = 20;
const FACT_CHARS = 300;
const QUESTION_CHARS = 200;

export const emptyMemory = (): AnalystMemory => ({ facts: [], openQuestions: [], deltas: [], updatedAt: null });

/** One plain line: no tags, no line breaks, no leading role word, clipped. */
function clean(text: unknown, max: number): string {
  if (typeof text !== 'string') return '';
  return text
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^\s*(system|assistant|user|developer)\s*:\s*/i, '')
    .trim()
    .slice(0, max);
}

const idOf = (now: Date, n: number): string => `${now.getTime().toString(36)}${n.toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const key = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

export interface Findings {
  facts: Array<{ fact: string; source: string | null }>;
  delta: { was: string; now: string; source: string | null } | null;
  openQuestions: string[];
}

/** The model's reply as findings, or empty ones. Anything of the wrong shape is ignored, never repaired. */
export function parseFindings(text: string): Findings {
  const empty: Findings = { facts: [], delta: null, openQuestions: [] };
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return empty;
  let o: unknown;
  try {
    o = JSON.parse(text.slice(start, end + 1));
  } catch {
    return empty;
  }
  if (!o || typeof o !== 'object') return empty;
  const r = o as Record<string, unknown>;
  const facts = Array.isArray(r.facts)
    ? r.facts.flatMap((f) => {
        if (!f || typeof f !== 'object') return [];
        const x = f as Record<string, unknown>;
        return typeof x.fact === 'string' && x.fact.trim() ? [{ fact: x.fact, source: typeof x.source === 'string' ? x.source : null }] : [];
      })
    : [];
  const d = r.delta && typeof r.delta === 'object' ? (r.delta as Record<string, unknown>) : null;
  const delta = d && typeof d.was === 'string' && typeof d.now === 'string' ? { was: d.was, now: d.now, source: typeof d.source === 'string' ? d.source : null } : null;
  const openQuestions = Array.isArray(r.openQuestions) ? r.openQuestions.filter((q): q is string => typeof q === 'string') : [];
  return { facts, delta, openQuestions };
}

/** The source as the allowed address it matches, or null when it is not one a search returned. */
function verifiedSource(source: string | null, allowed: ReadonlySet<string>): string | null {
  const n = source ? normalizeUrl(source) : null;
  return n && allowed.has(n) ? n : null;
}

/** Applies one check's findings. `allowed` holds the normalised addresses the search returned. A fact without such a source is dropped. */
export function applyFindings(memory: AnalystMemory, findings: Findings, allowed: ReadonlySet<string>, now: Date): AnalystMemory {
  const stamp = now.toISOString();
  const known = new Set(memory.facts.map((f) => key(f.fact)));
  const added: MemoryFact[] = [];
  findings.facts.forEach((f, n) => {
    const fact = clean(f.fact, FACT_CHARS);
    const source = verifiedSource(f.source, allowed);
    if (!fact || !source || known.has(key(fact))) return;
    known.add(key(fact));
    added.push({ id: idOf(now, n), fact, source, updatedAt: stamp, origin: 'agent' });
  });
  const was = clean(findings.delta?.was, FACT_CHARS);
  const nowText = clean(findings.delta?.now, FACT_CHARS);
  // A change claims something about the world, so like a fact it needs a source that really came back from the search.
  const deltaSource = findings.delta ? verifiedSource(findings.delta.source, allowed) : null;
  const delta: MemoryDelta[] = findings.delta && was && nowText && deltaSource ? [{ id: idOf(now, 99), was, now: nowText, source: deltaSource, detectedAt: stamp }] : [];
  const questions = [...memory.openQuestions];
  for (const q of findings.openQuestions) {
    const c = clean(q, QUESTION_CHARS);
    if (c && !questions.some((x) => key(x) === key(c))) questions.push(c);
  }
  if (added.length === 0 && delta.length === 0 && questions.length === memory.openQuestions.length) return memory;
  // Over the cap, the oldest facts the analyst wrote go first; what the user wrote stays.
  const all = [...memory.facts, ...added];
  const overflow = Math.max(0, all.length - MAX_FACTS);
  const dropIds = new Set(all.filter((f) => f.origin === 'agent').sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).slice(0, overflow).map((f) => f.id));
  return {
    facts: all.filter((f) => !dropIds.has(f.id)),
    openQuestions: questions.slice(-MAX_QUESTIONS),
    deltas: [...delta, ...memory.deltas].slice(0, MAX_DELTAS),
    updatedAt: stamp,
  };
}

export function addUserFact(memory: AnalystMemory, text: string, now: Date): AnalystMemory {
  const fact = clean(text, FACT_CHARS);
  if (!fact || memory.facts.length >= MAX_FACTS) return memory;
  return { ...memory, facts: [...memory.facts, { id: idOf(now, 0), fact, source: null, updatedAt: now.toISOString(), origin: 'user' }], updatedAt: now.toISOString() };
}

export function editFact(memory: AnalystMemory, id: string, text: string, now: Date): AnalystMemory {
  const fact = clean(text, FACT_CHARS);
  if (!fact || !memory.facts.some((f) => f.id === id)) return memory;
  // Rewritten text is no longer what the cited page said, so the citation goes with the old words.
  const edit = (f: MemoryFact): MemoryFact => ({ ...f, fact, source: fact === f.fact ? f.source : null, origin: 'user', updatedAt: now.toISOString() });
  return { ...memory, facts: memory.facts.map((f) => (f.id === id ? edit(f) : f)), updatedAt: now.toISOString() };
}

export const removeFact = (memory: AnalystMemory, id: string): AnalystMemory => (memory.facts.some((f) => f.id === id) ? { ...memory, facts: memory.facts.filter((f) => f.id !== id) } : memory);
export const removeQuestion = (memory: AnalystMemory, index: number): AnalystMemory => (index >= 0 && index < memory.openQuestions.length ? { ...memory, openQuestions: memory.openQuestions.filter((_, i) => i !== index) } : memory);
export const removeDelta = (memory: AnalystMemory, id: string): AnalystMemory => (memory.deltas.some((d) => d.id === id) ? { ...memory, deltas: memory.deltas.filter((d) => d.id !== id) } : memory);

export type MemoryAction =
  | { action: 'add'; text: string }
  | { action: 'edit'; id: string; text: string }
  | { action: 'remove'; id: string }
  | { action: 'removeQuestion'; index: number }
  | { action: 'removeDelta'; id: string };

/** One user edit applied to a memory. Unknown ids and blank text change nothing. */
export function applyMemoryAction(memory: AnalystMemory, a: MemoryAction, now: Date): AnalystMemory {
  switch (a.action) {
    case 'add':
      return addUserFact(memory, a.text, now);
    case 'edit':
      return editFact(memory, a.id, a.text, now);
    case 'remove':
      return removeFact(memory, a.id);
    case 'removeQuestion':
      return removeQuestion(memory, a.index);
    case 'removeDelta':
      return removeDelta(memory, a.id);
  }
}
