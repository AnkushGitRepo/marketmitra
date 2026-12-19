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
