import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MitraSkillView } from '@/lib/mitra-skills/skillFormat';

const getCurrentUserId = vi.fn<() => Promise<string | null>>();
const listMergedSkills = vi.fn();
const findMergedSkill = vi.fn();
const saveUserSkill = vi.fn();
const toggleSkillEnabled = vi.fn();
const deleteUserSkill = vi.fn();
const rollbackUserSkill = vi.fn();

vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
vi.mock('@/lib/mitra-skills/skillStore', () => ({
  listMergedSkills,
  findMergedSkill,
  saveUserSkill,
  toggleSkillEnabled,
  deleteUserSkill,
  rollbackUserSkill,
}));

const { GET, POST } = await import('./route');
const { PATCH, DELETE } = await import('./[name]/route');
const { POST: ROLLBACK } = await import('./[name]/rollback/route');

const sampleSkill: MitraSkillView = {
  name: 'margin-check',
  description: 'Checks quarterly operating margin trends neutrally.',
  slashCommand: '/margin-check',
  category: 'Research',
  isBuiltIn: false,
  version: 1,
  markdownBody: '# Steps\n1. Call get_company_fundamentals.',
  enabled: true,
  isCustomized: false,
  versions: [],
  updatedAt: '2026-12-09T10:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
  listMergedSkills.mockResolvedValue([sampleSkill]);
  findMergedSkill.mockResolvedValue(sampleSkill);
  saveUserSkill.mockResolvedValue(sampleSkill);
  toggleSkillEnabled.mockResolvedValue({ ...sampleSkill, enabled: false });
  deleteUserSkill.mockResolvedValue(true);
  rollbackUserSkill.mockResolvedValue(sampleSkill);
});

describe('/api/mitra/skills', () => {
  it('requires authentication on GET', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
  });

  it('lists merged skills on GET', async () => {
    const res = await GET();
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.data).toEqual([sampleSkill]);
  });

  it('imports valid SKILL.md markdown on POST', async () => {
    const markdown = `---
name: margin-check
description: Checks quarterly operating margin trends neutrally.
slashCommand: /margin-check
category: Research
---

# Steps
1. Call get_company_fundamentals.
`;
    const res = await POST(
      new Request('http://localhost/api/mitra/skills', {
        method: 'POST',
        body: JSON.stringify({ markdown }),
      })
    );
    expect(res.status).toBe(201);
    expect(saveUserSkill).toHaveBeenCalled();
  });

  it('rejects invalid SKILL.md with 422 on POST', async () => {
    const res = await POST(
      new Request('http://localhost/api/mitra/skills', {
        method: 'POST',
        body: JSON.stringify({ markdown: 'not valid frontmatter at all' }),
      })
    );
    expect(res.status).toBe(422);
  });

  it('toggles, deletes, and rolls back a skill', async () => {
    const ctx = { params: Promise.resolve({ name: 'margin-check' }) };

    const toggleRes = await PATCH(
      new Request('http://localhost/api/mitra/skills/margin-check', {
        method: 'PATCH',
        body: JSON.stringify({ enabled: false }),
      }),
      ctx
    );
    expect(toggleRes.status).toBe(200);
    expect(toggleSkillEnabled).toHaveBeenCalledWith('u1', 'margin-check', false);

    const rollRes = await ROLLBACK(
      new Request('http://localhost/api/mitra/skills/margin-check/rollback', {
        method: 'POST',
        body: JSON.stringify({}),
      }),
      ctx
    );
    expect(rollRes.status).toBe(200);
    expect(rollbackUserSkill).toHaveBeenCalledWith('u1', 'margin-check', undefined);

    const delRes = await DELETE(new Request('http://localhost/api/mitra/skills/margin-check', { method: 'DELETE' }), ctx);
    expect(delRes.status).toBe(200);
    expect(deleteUserSkill).toHaveBeenCalledWith('u1', 'margin-check');
  });
});
