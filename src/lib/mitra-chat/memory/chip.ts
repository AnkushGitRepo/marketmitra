// Which chip a finished memory tool call shows in the chat (#402, #753). Pure, so the client component can use it.

import { FORGET_TOOL, REMEMBER_TOOL } from './names';

export interface MemoryChipData {
  /** `updated` is a memory that already existed: its chip has no Undo, because Undo deletes. */
  readonly action: 'remembered' | 'updated' | 'forgot';
  readonly id: string;
  readonly text: string;
}

export interface MemoryToolPart {
  readonly type: string;
  readonly state?: string;
  readonly output?: unknown;
}

/** Null for a call that is still running, was refused, or changed nothing. */
export function memoryChipOf(part: MemoryToolPart): MemoryChipData | null {
  if (part.state !== 'output-available') return null;
  const out = part.output as { saved?: unknown; updated?: unknown; forgotten?: unknown; id?: unknown; text?: unknown } | undefined;
  if (!out || typeof out.id !== 'string' || typeof out.text !== 'string') return null;
  if (part.type === `tool-${REMEMBER_TOOL}` && out.saved === true) return { action: out.updated === true ? 'updated' : 'remembered', id: out.id, text: out.text };
  if (part.type === `tool-${FORGET_TOOL}` && out.forgotten === true) return { action: 'forgot', id: out.id, text: out.text };
  return null;
}
