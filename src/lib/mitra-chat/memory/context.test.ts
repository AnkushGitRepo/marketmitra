import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/mongodb', () => ({ getDb: vi.fn() }));
import { buildMemoryContext } from './context';
import type { MemoryStore } from './store';

const store = (list: MemoryStore['list']): MemoryStore => ({
  list,
  add: vi.fn(),
  update: vi.fn(),
  remove: vi.fn(),
  removeAll: vi.fn(),
});

describe('buildMemoryContext', () => {
  it('is empty when nothing is saved', async () => {
    expect(await buildMemoryContext('u1', store(async () => []))).toBe('');
  });

  it('says the memories could not be read, so Mitra does not claim none are saved (#753)', async () => {
    const out = await buildMemoryContext('u1', store(async () => Promise.reject(new Error('db down'))));
    expect(out).toContain('could not be read');
    expect(out).not.toContain('db down');
  });
});
