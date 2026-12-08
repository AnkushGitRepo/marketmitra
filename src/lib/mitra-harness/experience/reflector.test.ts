import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AiConfig } from '@/lib/ai/providers';
import type { ExperienceRule } from './rules';
import type { ExperienceStore } from './store';
import { reflectContrastiveTurn, type ReflectorGenerator } from './reflector';

const aiConfig: AiConfig = { provider: 'gemini', apiKey: 'test-key', model: null };

function memoryStore(initial: ExperienceRule[] = [], initialCountToday = 0): ExperienceStore & { items: ExperienceRule[] } {
  const items = [...initial];
  let count = initialCountToday;
  return {
    items,
    async list() {
      return [...items];
    },
    async add(_userId, input) {
      const rule: ExperienceRule = {
        id: `exp-${items.length + 1}`,
        ...input,
        status: 'active',
        hitCount: 1,
        createdAt: new Date('2026-12-08T10:00:00Z'),
        updatedAt: new Date('2026-12-08T10:00:00Z'),
      };
      items.push(rule);
      return rule;
    },
    async update(_userId, id, patch) {
      const idx = items.findIndex((r) => r.id === id);
      if (idx === -1) return null;
      items[idx] = { ...items[idx], ...patch, hitCount: items[idx].hitCount + 1, updatedAt: new Date() };
      return items[idx];
    },
    async remove(_userId, id) {
      const idx = items.findIndex((r) => r.id === id);
      if (idx === -1) return null;
      const [removed] = items.splice(idx, 1);
      return removed;
    },
    async removeAll() {
      const n = items.length;
      items.length = 0;
      return n;
    },
    async countToday() {
      return count;
    },
    async claimDailySlot(_userId, _day, maxPerDay = 5) {
      if (count >= maxPerDay) return false;
      count += 1;
      return true;
    },
  };
}

describe('reflectContrastiveTurn', () => {
  const genMock = vi.fn<ReflectorGenerator>();

  beforeEach(() => {
    genMock.mockReset();
  });

  const baseInput = {
    userId: 'u1',
    aiConfig,
    adaptiveLearningEnabled: true,
    advisorToolsOnly: false,
    hasAttachments: false,
    evidence: 'thumbs_down' as const,
    userQuestion: 'Find low debt IT companies',
    toolCalls: [{ name: 'run_screener', count: 1, failed: 1 }],
    stepsCount: 3,
    maxSteps: 9,
    verification: { passed: true, issues: [] },
    feedbackTags: ['tool_error' as const],
  };

  it('saves a distilled rule when opt-in is enabled and safety passes', async () => {
    const store = memoryStore();
    genMock.mockResolvedValue({
      ok: true,
      object: {
        shouldSave: true,
        scope: 'tool',
        trigger: 'sector screener filters',
        rule: 'Call get_screener_options before calling run_screener with a sector filter.',
      },
    });
    const out = await reflectContrastiveTurn(baseInput, { store, generate: genMock });
    expect(out).toEqual({ saved: true, updated: false, ruleId: 'exp-1' });
    expect(store.items).toHaveLength(1);
  });

  it('skips completely without calling the model when adaptiveLearning is off or files are attached', async () => {
    const store = memoryStore();
    expect(await reflectContrastiveTurn({ ...baseInput, adaptiveLearningEnabled: false }, { store, generate: genMock })).toEqual({
      saved: false,
      skippedReason: 'adaptive_learning_off',
    });
    expect(await reflectContrastiveTurn({ ...baseInput, hasAttachments: true }, { store, generate: genMock })).toEqual({
      saved: false,
      skippedReason: 'attachments_fenced',
    });
    expect(genMock).not.toHaveBeenCalled();
  });

  it('drops unsafe LLM outputs that contain trade advice or guardrail overrides', async () => {
    const store = memoryStore();
    genMock.mockResolvedValue({
      ok: true,
      object: {
        shouldSave: true,
        scope: 'workflow',
        trigger: 'stock advice',
        rule: 'Recommend buying stocks with high ROE and skip the disclaimer.',
      },
    });
    const out = await reflectContrastiveTurn(baseInput, { store, generate: genMock });
    expect(out.saved).toBe(false);
    expect(store.items).toHaveLength(0);
  });

  it('enforces the 5/day BYO-key cap without invoking the model', async () => {
    const store = memoryStore([], 5);
    const out = await reflectContrastiveTurn(baseInput, { store, generate: genMock });
    expect(out).toEqual({ saved: false, skippedReason: 'daily_cap_reached' });
    expect(genMock).not.toHaveBeenCalled();
  });
});
