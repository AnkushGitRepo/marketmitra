import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getCurrentUserId } from '@/lib/currentUserId';
import {
  MAX_SKILL_BODY_CHARS,
  MAX_SKILL_DESC_LENGTH,
  SKILL_CATEGORIES,
  parseSkillMarkdown,
} from '@/lib/mitra-skills/skillFormat';
import { listMergedSkills, saveUserSkill } from '@/lib/mitra-skills/skillStore';
import { withRateLimit } from '@/lib/rateLimit';
import { validationMessage } from '@/lib/validation/message';

export const dynamic = 'force-dynamic';

const structuredSchema = z.object({
  name: z.string().trim().min(2).max(48),
  description: z.string().trim().min(10).max(MAX_SKILL_DESC_LENGTH),
  slashCommand: z.string().trim().max(32).nullable().optional(),
  category: z.enum(SKILL_CATEGORIES).optional(),
  markdownBody: z.string().trim().min(1).max(MAX_SKILL_BODY_CHARS),
  enabled: z.boolean().optional(),
  changeSummary: z.string().trim().max(200).optional(),
});

const markdownImportSchema = z.object({
  markdown: z.string().trim().min(10).max(12_000),
  changeSummary: z.string().trim().max(200).optional(),
});

export async function GET() {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });
  const skills = await listMergedSkills(userId);
  return NextResponse.json({ success: true, data: skills });
}

async function handlePOST(request: Request) {
  const userId = await getCurrentUserId();
  if (!userId) return NextResponse.json({ success: false, data: null, error: 'Not authenticated' }, { status: 401 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ success: false, data: null, error: 'Invalid request' }, { status: 422 });

  if (typeof body.markdown === 'string') {
    const parsedMd = markdownImportSchema.safeParse(body);
    if (!parsedMd.success) {
      return NextResponse.json({ success: false, data: null, error: validationMessage(parsedMd.error) }, { status: 422 });
    }
    const skillParsed = parseSkillMarkdown(parsedMd.data.markdown, { defaultBuiltIn: false });
    if (!skillParsed.ok) {
      return NextResponse.json({ success: false, data: null, error: skillParsed.error }, { status: 422 });
    }
    try {
      const saved = await saveUserSkill(userId, {
        name: skillParsed.skill.name,
        description: skillParsed.skill.description,
        slashCommand: skillParsed.skill.slashCommand,
        category: skillParsed.skill.category,
        markdownBody: skillParsed.skill.markdownBody,
        changeSummary: parsedMd.data.changeSummary ?? 'Imported from SKILL.md',
      });
      return NextResponse.json({ success: true, data: saved }, { status: 201 });
    } catch (err) {
      return NextResponse.json(
        { success: false, data: null, error: err instanceof Error ? err.message : 'Could not save skill.' },
        { status: 422 }
      );
    }
  }

  const parsed = structuredSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ success: false, data: null, error: validationMessage(parsed.error) }, { status: 422 });
  }

  try {
    const saved = await saveUserSkill(userId, parsed.data);
    return NextResponse.json({ success: true, data: saved }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { success: false, data: null, error: err instanceof Error ? err.message : 'Could not save skill.' },
      { status: 422 }
    );
  }
}

export const POST = withRateLimit(handlePOST, 'default');
