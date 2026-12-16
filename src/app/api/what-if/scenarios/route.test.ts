import { beforeEach, describe, expect, it, vi } from 'vitest';

const getCurrentUserId = vi.fn(async (): Promise<string | null> => 'u1');
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId }));
const saved = { id: 's1', name: 'Less IT', legs: [] };
const listScenarios = vi.fn(async () => [saved]);
const saveScenario = vi.fn(async (): Promise<typeof saved | null> => saved);
const deleteScenario = vi.fn(async () => true);
vi.mock('@/lib/portfolio/scenarioStore', () => ({ listScenarios, saveScenario, deleteScenario }));

const { GET, PUT } = await import('./route');
const { DELETE } = await import('./[id]/route');

const body = { name: 'Less IT', legs: [{ kind: 'trim', symbol: 'tcs', shares: 1 }] };
const put = (value: unknown) => PUT(new Request('http://x', { method: 'PUT', body: JSON.stringify(value) }));
const del = (id: string) => DELETE(new Request('http://x', { method: 'DELETE' }), { params: Promise.resolve({ id }) });

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentUserId.mockResolvedValue('u1');
});

describe('/api/what-if/scenarios', () => {
  it('requires sign-in on every method', async () => {
    getCurrentUserId.mockResolvedValue(null);
    expect((await GET()).status).toBe(401);
    expect((await put(body)).status).toBe(401);
    expect((await del('s1')).status).toBe(401);
    expect(saveScenario).not.toHaveBeenCalled();
  });
  it('lists and saves for this user', async () => {
    expect(await (await GET()).json()).toMatchObject({ success: true, data: [saved] });
    expect((await put(body)).status).toBe(200);
    expect(saveScenario).toHaveBeenCalledWith('u1', expect.objectContaining({ name: 'Less IT' }));
  });
  it('answers 422 for bad input and 409 when full', async () => {
    expect((await put({ name: 'x', legs: [] })).status).toBe(422);
    saveScenario.mockResolvedValueOnce(null);
    expect((await put(body)).status).toBe(409);
  });
  it('deletes, or answers 404', async () => {
    expect((await del('s1')).status).toBe(200);
    deleteScenario.mockResolvedValueOnce(false);
    expect((await del('nope')).status).toBe(404);
  });
});
