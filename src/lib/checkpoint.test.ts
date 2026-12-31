import { describe, expect, it } from 'vitest';
import {
  findSecret,
  newCheckpoint,
  parseCheckpoint,
  renderCheckpoint,
  replay,
  statusFrom,
  trustedComment,
  update,
} from '../../scripts/checkpoint.mjs';

const at = (time: string) => ({ now: `2026-12-31T${time}:00Z`, agent: 'Codex', branch: 'feat/7-x' });
const fresh = () => newCheckpoint(7, at('10:00'));

describe('agent checkpoints (#1019)', () => {
  it('starts with the usual phases, all still to do', () => {
    const c = fresh();
    expect(c.steps.map((s) => s.name)).toEqual(['understand', 'plan', 'test', 'build', 'docs', 'review', 'ship', 'deploy-check']);
    expect(c.steps.every((s) => s.status === 'todo')).toBe(true);
  });

  it('reads back exactly what it wrote, whichever agent wrote it', () => {
    let c = update(fresh(), { type: 'step', name: 'understand', status: 'done', note: 'read the route — 2 callers' }, at('10:01'));
    c = update(c, { type: 'step', name: 'build', status: 'doing' }, at('10:02'));
    c = update(c, { type: 'step', name: 'migration', status: 'skip', note: 'not needed' }, at('10:03'));
    c = update(c, { type: 'next', text: 'add the Zod check\nin route.ts' }, at('10:04'));
    c = update(c, { type: 'note', kind: 'decision', text: 'maintainer: refuse, do not warn' }, at('10:05'));
    c = update(c, { type: 'note', kind: 'gotcha', text: 'mocking fetch hid the timeout' }, at('10:06'));
    expect(parseCheckpoint(renderCheckpoint(c))).toEqual(c);
    expect(c.next).toBe('add the Zod check in route.ts');
    expect(c.updated).toBe('2026-12-31T10:06:00Z');
  });

  it('does not change the checkpoint it was given', () => {
    const c = fresh();
    update(c, { type: 'step', name: 'plan', status: 'done' }, at('10:01'));
    expect(c.steps[1].status).toBe('todo');
  });

  it('keeps a note when a status changes without one', () => {
    const c = update(update(fresh(), { type: 'step', name: 'test', status: 'doing', note: 'route tests' }, at('10:01')), { type: 'step', name: 'test', status: 'done' }, at('10:02'));
    expect(c.steps.find((s: { name: string }) => s.name === 'test')).toEqual({ name: 'test', status: 'done', note: 'route tests' });
  });

  it('does not notify anyone named in a note, and keeps step names readable back', () => {
    let c = update(fresh(), { type: 'note', kind: 'question', text: 'ask @someone, cc:@other about `npm i @types/node` and a stray ` @third' }, at('10:01'));
    c = update(c, { type: 'step', name: 'Prod: DB check', status: 'todo' }, at('10:02'));
    expect(c.notes.question).toEqual(["ask `@someone`, cc:`@other` about `npm i @types/node` and a stray ' `@third`"]);
    expect(c.steps.at(-1)?.name).toBe('prod-db-check');
    expect(parseCheckpoint(renderCheckpoint(c))).toEqual(c);
  });

  it('ignores text that is not a checkpoint', () => {
    expect(parseCheckpoint('Looks good to me')).toBeNull();
  });

  it('takes a checkpoint only from the owner or a collaborator, since anyone can comment on a public issue', () => {
    const body = renderCheckpoint(fresh());
    const comment = (id: number, author_association: string) => ({ id, author_association, body });
    expect(trustedComment([comment(1, 'NONE'), comment(2, 'CONTRIBUTOR')])).toBeNull();
    expect(trustedComment([comment(1, 'NONE'), comment(2, 'OWNER')])?.id).toBe(2);
  });

  it('replays changes made offline onto the shared copy, so nothing on it is lost', () => {
    const shared = update(fresh(), { type: 'note', kind: 'decision', text: 'keep the old route' }, at('10:30'));
    const offline = [{ change: { type: 'step', name: 'build', status: 'doing' }, by: at('10:10') }];
    const result = replay(shared, offline, 7, at('11:00'));
    expect(result.notes.decision).toEqual(['keep the old route']);
    expect(result.steps.find((s: { name: string }) => s.name === 'build')?.status).toBe('doing');
    expect(replay(null, offline, 7, at('11:00')).issue).toBe(7);
  });

  it('keeps what someone added by hand', () => {
    const edited = renderCheckpoint(fresh()).replace('- [ ] understand', '- [X] understand\n  - read two files') + '\n\n### My own heading\nfree text';
    const c = parseCheckpoint(edited)!;
    expect(c.steps[0].status).toBe('done');
    const saved = renderCheckpoint(update(c, { type: 'next', text: 'go on' }, at('10:05')));
    for (const kept of ['  - read two files', '### My own heading', 'free text']) expect(saved).toContain(kept);
    expect(renderCheckpoint(parseCheckpoint(saved)!)).toBe(saved);
  });

  it('takes a status by its word or by the mark shown in the comment', () => {
    expect(['todo', 'doing', 'done', 'skip'].map(statusFrom)).toEqual(['todo', 'doing', 'done', 'skip']);
    expect(['>', 'x', 'X', '-'].map(statusFrom)).toEqual(['doing', 'done', 'done', 'skip']);
    expect(statusFrom('finished')).toBeNull();
    expect(statusFrom(undefined)).toBeNull();
  });

  it('refuses text that looks like a secret', () => {
    const samples = [`ghp_${'a1'.repeat(18)}`, `sk-${'b2'.repeat(20)}`, `mongodb+srv://user:${'pw'.repeat(4)}@host/db`, `Authorization: Bearer ${'c3'.repeat(15)}`, `sk_live_${'d4'.repeat(12)}`, `re_${'e5'.repeat(12)}`, `redis://:${'pw'.repeat(4)}@host`];
    for (const sample of samples) expect(findSecret(`used ${sample} here`)).not.toBeNull();
    expect(findSecret('fix/5-mask-api-keys-in-logs-view and task-scheduler-cron-handler.ts')).toBeNull();
    expect(findSecret('set MONGODB_URI in .env.local and run tests for feat/1019')).toBeNull();
  });
});
