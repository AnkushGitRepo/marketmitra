import type { StopCondition, ToolSet } from 'ai';
import { z } from 'zod';
import {
  MAX_SKILL_BODY_CHARS,
  MAX_SKILL_DESC_LENGTH,
  SKILL_CATEGORIES,
  normalizeSkillCategory,
  normalizeSkillName,
  normalizeSlashCommand,
  serializeSkillMarkdown,
  validateSkillSafety,
  type MitraSkillView,
  type SkillCategory,
} from './skillFormat';

export const LOAD_SKILL_TOOL = 'load_skill';
export const LIST_SKILLS_TOOL = 'list_skills';
export const SKILL_CREATE_TOOL = 'create_skill';
export const SKILL_UPDATE_TOOL = 'update_skill';

export const skillProposalInputSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .transform(normalizeSkillName)
    .refine((n) => n.length >= 2, 'Skill name must be kebab-case (e.g. quarterly-margin-check).'),
  slashCommand: z
    .string()
    .trim()
    .max(32)
    .optional()
    .nullable(),
  description: z.string().trim().min(10).max(MAX_SKILL_DESC_LENGTH),
  category: z.enum(SKILL_CATEGORIES).optional(),
  instructions: z.string().trim().min(10).max(MAX_SKILL_BODY_CHARS),
  changeSummary: z.string().trim().max(200).optional(),
});

export type SkillProposalInput = z.infer<typeof skillProposalInputSchema>;

export interface StagedSkillDraft {
  readonly name: string;
  readonly slashCommand: string | null;
  readonly description: string;
  readonly category: SkillCategory;
  readonly markdownBody: string;
  readonly markdownPreview: string;
  readonly changeSummary: string | null;
}

export type SkillProposalOutput =
  | {
      readonly status: 'awaiting_confirmation';
      readonly mode: 'create' | 'update';
      readonly existingVersion: number | null;
      readonly draft: StagedSkillDraft;
    }
  | { readonly status: 'rejected'; readonly reason: string };

/** Pure validation and staging for `create_skill` and `update_skill` confirmation cards. */
export function stageSkillProposal(
  mode: 'create' | 'update',
  input: SkillProposalInput,
  existingSkills: readonly MitraSkillView[]
): SkillProposalOutput {
  const existing = existingSkills.find((s) => s.name === input.name) ?? null;
  if (mode === 'create' && existing) {
    return {
      status: 'rejected',
      reason: `A skill named "${input.name}" already exists (v${existing.version}). Call update_skill to refine it instead.`,
    };
  }
  if (mode === 'update' && !existing) {
    return {
      status: 'rejected',
      reason: `No skill named "${input.name}" exists yet. Call create_skill to create a new skill.`,
    };
  }

  const slashCommand =
    input.slashCommand !== undefined && input.slashCommand !== null && input.slashCommand.trim() !== ''
      ? normalizeSlashCommand(input.slashCommand)
      : mode === 'update'
        ? (existing?.slashCommand ?? null)
        : null;

  if (input.slashCommand && input.slashCommand.trim() !== '' && !slashCommand) {
    return {
      status: 'rejected',
      reason: 'slashCommand must start with / followed by lowercase letters, digits, or hyphens.',
    };
  }

  if (slashCommand) {
    const conflict = existingSkills.find(
      (s) => s.slashCommand?.toLowerCase() === slashCommand && s.name !== input.name
    );
    if (conflict) {
      return {
        status: 'rejected',
        reason: `Slash command ${slashCommand} is already used by "${conflict.name}". Choose a different /command.`,
      };
    }
  }

  const safety = validateSkillSafety({
    name: input.name,
    description: input.description,
    markdownBody: input.instructions,
  });
  if (!safety.safe) {
    return { status: 'rejected', reason: safety.reason };
  }

  const category = normalizeSkillCategory(input.category ?? existing?.category);
  const nextVersion = existing ? existing.version + 1 : 1;
  const markdownPreview = serializeSkillMarkdown({
    name: input.name,
    description: input.description,
    slashCommand,
    category,
    isBuiltIn: existing?.isBuiltIn ?? false,
    version: nextVersion,
    markdownBody: input.instructions,
  });

  return {
    status: 'awaiting_confirmation',
    mode,
    existingVersion: existing?.version ?? null,
    draft: {
      name: input.name,
      slashCommand,
      description: input.description,
      category,
      markdownBody: input.instructions,
      markdownPreview,
      changeSummary: input.changeSummary?.trim() || null,
    },
  };
}

/** Parses a `tool-create_skill` or `tool-update_skill` part for `SkillProposalCard`. */
export function parseSkillProposalPart(part: {
  readonly type: string;
  readonly output?: unknown;
}): Extract<SkillProposalOutput, { status: 'awaiting_confirmation' }> | null {
  if (part.type !== `tool-${SKILL_CREATE_TOOL}` && part.type !== `tool-${SKILL_UPDATE_TOOL}`) {
    return null;
  }
  const out = part.output as Partial<SkillProposalOutput> | undefined;
  if (out?.status !== 'awaiting_confirmation' || !out.draft || typeof out.draft.name !== 'string') {
    return null;
  }
  return out as Extract<SkillProposalOutput, { status: 'awaiting_confirmation' }>;
}

/** Confirmation message posted back to the chat thread after the user saves or cancels. */
export function skillProposalOutcomeText(
  mode: 'create' | 'update',
  name: string,
  slashCommand: string | null,
  outcome: 'saved' | 'cancelled'
): string {
  const label = slashCommand ? `${name} (${slashCommand})` : name;
  if (outcome === 'cancelled') {
    return `Cancelled: I did not save changes to skill ${label}.`;
  }
  return mode === 'create'
    ? `Saved new skill ${label}. You can invoke it anytime with ${slashCommand || name}.`
    : `Updated skill ${label} and saved the previous version to history.`;
}

/** Stops the multi-step tool loop once a skill preview card is waiting for user confirmation. */
export const stopWhenSkillProposed: StopCondition<ToolSet> = ({ steps }) =>
  steps.some((step) =>
    step.toolResults?.some(
      (r) =>
        (r.toolName === SKILL_CREATE_TOOL || r.toolName === SKILL_UPDATE_TOOL) &&
        (r.output as { status?: unknown } | undefined)?.status === 'awaiting_confirmation'
    )
  );
