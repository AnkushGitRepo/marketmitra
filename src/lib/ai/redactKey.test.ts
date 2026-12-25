import { describe, expect, it, vi } from 'vitest';

const generateText = vi.hoisted(() => vi.fn());
vi.mock('ai', async (original) => ({ ...(await original<typeof import('ai')>()), generateText }));

import { validateAiKey } from './generate';

describe('provider errors never echo the submitted key', () => {
  it('removes the key from the message, even where the message is cut short', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const apiKey = 'sk-test-0123456789abcdefghij';
    generateText.mockRejectedValue(new Error(`Incorrect key ${apiKey}. ${'x'.repeat(455)} ${apiKey}`));
    const result = await validateAiKey({ provider: 'openai', apiKey, model: null });
    expect(result).toMatchObject({ ok: false });
    expect(JSON.stringify(result)).not.toContain('sk-test');
  });
});
