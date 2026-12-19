import type { ActivityStage } from '@/lib/mitra-chat/toolActivity';

/** Every pose the Mitra orb can take. Pages never invent their own: they pick
 * one of these through the mappers below so the mascot means the same thing
 * everywhere. */
export const MITRA_ORB_STATES = [
  'idle',
  'focus',
  'thinking',
  'writing',
  'searching',
  'listening',
  'working',
  'done',
  'sleeping',
  'alert',
] as const;

export type MitraOrbState = (typeof MITRA_ORB_STATES)[number];

const STAGE_TO_STATE: Record<ActivityStage, MitraOrbState> = {
  thinking: 'thinking',
  researching: 'searching',
  tool: 'working',
  writing: 'writing',
};

/** The pose for a chat reply's current activity stage. */
export function orbStateForStage(stage: ActivityStage): MitraOrbState {
  return STAGE_TO_STATE[stage];
}

/** The pose for a chat reply: resting unless it is streaming; thinking until a
 * stage is known. */
export function orbStateForChat(streaming: boolean, stage: ActivityStage | null): MitraOrbState {
  if (!streaming) return 'idle';
  return stage === null ? 'thinking' : orbStateForStage(stage);
}

export type InsightPhase = 'idle' | 'thinking' | 'writing' | 'done';

/** The pose for an AI insight card: its phase, or `alert` when the request failed. */
export function orbStateForInsight(phase: InsightPhase, failed: boolean): MitraOrbState {
  return failed ? 'alert' : phase;
}

/** Everything the mascot can know about right now. The caller supplies the facts; this decides the pose. */
export interface PresenceInput {
  /** What a reply in flight is doing, or null when nothing is being answered. */
  readonly stage: ActivityStage | null;
  /** The last request failed and has not been retried or cleared. */
  readonly failed: boolean;
  /** The microphone is on (dictation). */
  readonly listening: boolean;
  /** A reply finished a moment ago. */
  readonly justDone: boolean;
  /** The user is actively composing a message. */
  readonly focused: boolean;
  /** The user has been away for a while. */
  readonly asleep: boolean;
}

/** The one pose for a whole conversation, by priority: a failure outranks the mic, the mic outranks Mitra's own
 * work, work outranks the "done" moment after it, then the user's typing, then sleep, then rest. */
export function presenceState(i: PresenceInput): MitraOrbState {
  if (i.failed) return 'alert';
  if (i.listening) return 'listening';
  if (i.stage !== null) return orbStateForStage(i.stage);
  if (i.justDone) return 'done';
  if (i.focused) return 'focus';
  if (i.asleep) return 'sleeping';
  return 'idle';
}
