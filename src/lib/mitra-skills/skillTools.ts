import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { formatActivatedSkillPrompt } from './skillFormat';
import {
  LIST_SKILLS_TOOL,
  LOAD_SKILL_TOOL,
  SKILL_CREATE_TOOL,
  SKILL_UPDATE_TOOL,
  skillProposalInputSchema,
  stageSkillProposal,
} from './skillProposal';
import { findMergedSkill, listMergedSkills } from './skillStore';

export interface BuildSkillToolsOptions {
  readonly userId: string;
  readonly allowWriteProposals: boolean;
}

/**
 * Progressive-disclosure and conversational skill-authoring tools for Mitra Chat:
 * - `load_skill` & `list_skills`: read-only workflow loading
 * - `create_skill` & `update_skill`: stage a `[ Save Skill ]` confirmation card (never write directly)
 */
export function buildSkillTools({ userId, allowWriteProposals }: BuildSkillToolsOptions): ToolSet {
  const tools: ToolSet = {
    [LOAD_SKILL_TOOL]: tool({
      description:
        'Load full SKILL.md workflow instructions for an enabled skill by name or /slashCommand before executing a multi-step workflow.',
      inputSchema: z.object({
        name: z.string().trim().min(1).max(60).describe('Skill name (e.g. ipo-rhp-analyzer) or /command (e.g. /ipo).'),
      }),
      execute: async ({ name }) => {
        const skill = await findMergedSkill(userId, name).catch(() => null);
        if (!skill || !skill.enabled) {
          return { found: false, error: `No enabled skill found matching "${name}".` };
        }
        return {
          found: true,
          name: skill.name,
          slashCommand: skill.slashCommand,
          category: skill.category,
          version: skill.version,
          instructions: formatActivatedSkillPrompt(skill),
        };
      },
    }),
    [LIST_SKILLS_TOOL]: tool({
      description: 'List all available Mitra financial skills (built-in and user-created) with their /slashCommand and descriptions.',
      inputSchema: z.object({}),
      execute: async () => {
        const skills = await listMergedSkills(userId).catch(() => []);
        return {
          skills: skills.map((s) => ({
            name: s.name,
            slashCommand: s.slashCommand,
            category: s.category,
            description: s.description,
            isBuiltIn: s.isBuiltIn,
            enabled: s.enabled,
            version: s.version,
          })),
        };
      },
    }),
  };

  if (allowWriteProposals) {
    tools[SKILL_CREATE_TOOL] = tool({
      description:
        'Stage a new custom SKILL.md workflow for the user to review and confirm with a [ Save Skill ] card. Never claims it is saved until confirmed.',
      inputSchema: skillProposalInputSchema,
      execute: async (input) => {
        const existing = await listMergedSkills(userId).catch(() => []);
        return stageSkillProposal('create', input, existing);
      },
    });

    tools[SKILL_UPDATE_TOOL] = tool({
      description:
        'Stage an update to an existing SKILL.md workflow (preserving previous version history for rollback) for the user to confirm with a [ Save Skill ] card.',
      inputSchema: skillProposalInputSchema,
      execute: async (input) => {
        const existing = await listMergedSkills(userId).catch(() => []);
        return stageSkillProposal('update', input, existing);
      },
    });
  }

  return tools;
}
