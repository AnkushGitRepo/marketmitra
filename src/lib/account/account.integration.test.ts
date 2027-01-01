import { MongoClient, type Db } from 'mongodb';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Optional integration test against a REAL MongoDB (#535). It never runs by default and must never point at a shared
// or production database: set ACCOUNT_IT_MONGO_URI to a throwaway instance, for example
//   mongod --dbpath /tmp/acct-it --port 27099 &
//   ACCOUNT_IT_MONGO_URI=mongodb://127.0.0.1:27099 npx vitest run src/lib/account/account.integration.test.ts
// It creates and drops its own uniquely named database.

const URI = process.env.ACCOUNT_IT_MONGO_URI;
const DB_NAME = `account_it_${Date.now()}`;

describe.skipIf(!URI)('account lifecycle against a real MongoDB', () => {
  let client: MongoClient;
  let db: Db;
  // Loaded after the env is pointed at the throwaway database, because the app's db helper reads it at import time.
  let m: {
    erasure: typeof import('./erasure');
    service: typeof import('./service');
    store: typeof import('./lifecycleStore');
    alerts: typeof import('@/lib/alerts/store');
    analysts: typeof import('@/lib/analysts/store');
  };

  beforeAll(async () => {
    process.env.MONGODB_URI = URI!;
    process.env.MONGODB_DB = DB_NAME;
    process.env.NEXT_PUBLIC_DEPLOYMENT_MODE = 'hosted';
    vi.resetModules();
    client = new MongoClient(URI!);
    await client.connect();
    db = client.db(DB_NAME);
    m = {
      erasure: await import('./erasure'),
      service: await import('./service'),
      store: await import('./lifecycleStore'),
      alerts: await import('@/lib/alerts/store'),
      analysts: await import('@/lib/analysts/store'),
    };
  });

  afterAll(async () => {
    await db?.dropDatabase();
    await client?.close();
  });

  beforeEach(async () => {
    await db.dropDatabase();
  });

  async function seed(userId: string) {
    for (const name of m.erasure.ERASABLE_COLLECTIONS) await db.collection(name).insertOne({ userId, marker: `${name}:${userId}` });
  }

  it('erases exactly one user from every per-user collection and leaves other users and shared rows alone', async () => {
    await seed('user_a');
    await seed('user_b');
    await db.collection('insights').insertOne({ userId: null, shared: true });
    await db.collection('chunks').insertOne({ userId: null, shared: true });
    await db.collection('systemEvents').insertOne({ source: 'x', message: 'kept' });

    const report = await m.erasure.eraseUserData(db, 'user_a');
    expect(report.total).toBe(m.erasure.ERASABLE_COLLECTIONS.length);

    for (const name of m.erasure.ERASABLE_COLLECTIONS) {
      expect(await db.collection(name).countDocuments({ userId: 'user_a' }), `${name} still has user_a`).toBe(0);
      expect(await db.collection(name).countDocuments({ userId: 'user_b' }), `${name} lost user_b`).toBe(1);
    }
    expect(await db.collection('insights').countDocuments({ userId: null })).toBe(1);
    expect(await db.collection('chunks').countDocuments({ userId: null })).toBe(1);
    expect(await db.collection('systemEvents').countDocuments()).toBe(1);
  });

  it('refuses to erase anything without a real user id, even against real data', async () => {
    await seed('user_a');
    for (const bad of ['', '  ']) await expect(m.erasure.eraseUserData(db, bad)).rejects.toThrow();
    expect(await db.collection('holdings').countDocuments()).toBe(1);
  });

  it('keeps a deactivated user out of alert evaluation and analyst sweeps, and lets them back in on reactivation', async () => {
    const now = new Date();
    for (const userId of ['user_a', 'user_b']) {
      await db.collection('alerts').insertOne({
        userId, type: 'price_threshold', symbol: 'TCS', params: { direction: 'below', threshold: 100 }, note: null, status: 'active',
        rearm: false, cooldownMinutes: 60, armed: true, cooldownUntil: null, lastEvaluatedAt: null, triggeredAt: null,
        lastObservedValue: null, sentKeys: null, peakPrice: null, source: 'user', createdAt: now, updatedAt: now,
      });
      await db.collection('stockAnalysts').insertOne({ userId, symbol: 'TCS', status: 'active', createdAt: now, updatedAt: now });
    }
    expect((await m.alerts.listActiveAlerts()).map((a) => a.userId).sort()).toEqual(['user_a', 'user_b']);
    expect((await m.analysts.listUsersWithActiveAnalysts()).sort()).toEqual(['user_a', 'user_b']);

    await m.store.mongoLifecycleStore.set({ userId: 'user_a', status: 'deactivated', requestedAt: now, deleteAfter: null });
    expect(await m.store.isUserPaused('user_a')).toBe(true);
    expect(await m.store.isUserPaused('user_b')).toBe(false);
    expect((await m.alerts.listActiveAlerts()).map((a) => a.userId)).toEqual(['user_b']);
    expect(await m.analysts.listUsersWithActiveAnalysts()).toEqual(['user_b']);
    expect(await db.collection('alerts').countDocuments({ userId: 'user_a' })).toBe(1); // paused, not deleted

    await m.store.mongoLifecycleStore.clear('user_a');
    expect((await m.alerts.listActiveAlerts()).map((a) => a.userId).sort()).toEqual(['user_a', 'user_b']);
  });

  it('runs the whole lifecycle through the real store: schedule, not yet due, due, purge', async () => {
    await seed('user_a');
    await seed('user_b');
    let now = new Date('2026-12-12T10:00:00Z');
    const signIns: string[] = [];
    const deps = {
      hosted: true,
      store: m.store.mongoLifecycleStore,
      now: () => now,
      erase: (id: string) => m.erasure.eraseUserData(db, id),
      deleteSignIn: async (id: string) => void signIns.push(id),
      mail: { recipient: async () => null, send: async () => false },
      log: async () => undefined,
    };

    const scheduled = await m.service.applyAccountAction(deps, 'user_a', { action: 'schedule_deletion', confirm: 'DELETE' });
    expect(scheduled).toMatchObject({ ok: true, status: 'pending_deletion', daysUntilDeletion: 30 });
    expect(await db.collection('holdings').countDocuments({ userId: 'user_a' })).toBe(1); // nothing erased yet

    now = new Date('2027-01-05T10:00:00Z'); // 24 days later
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 0, purged: 0, failed: 0 });

    now = new Date('2027-01-12T10:00:01Z'); // past the 30 days
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(signIns).toEqual(['user_a']);
    expect(await db.collection('holdings').countDocuments({ userId: 'user_a' })).toBe(0);
    expect(await db.collection('holdings').countDocuments({ userId: 'user_b' })).toBe(1);
    // Hosted mode keeps a 1-hour forced tombstone after the first purge so a live Clerk session cannot recreate data.
    expect(await m.store.mongoLifecycleStore.get('user_a')).toMatchObject({
      userId: 'user_a',
      status: 'pending_deletion',
      forced: true,
      requestedAt: now,
      deleteAfter: new Date(now.getTime() + 60 * 60 * 1000),
    });

    now = new Date('2027-01-12T11:00:02Z'); // past the 1-hour tombstone
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(await m.store.mongoLifecycleStore.get('user_a')).toBeNull(); // the record goes last
  });

  it('delete now: data, then sign-in, then the record, and a sign-in failure keeps a due retry', async () => {
    await seed('user_a');
    const now = new Date('2026-12-12T10:00:00Z');
    let failSignIn = true;
    const deps = {
      hosted: true,
      store: m.store.mongoLifecycleStore,
      now: () => now,
      erase: (id: string) => m.erasure.eraseUserData(db, id),
      deleteSignIn: async () => {
        if (failSignIn) throw new Error('clerk down');
      },
      mail: { recipient: async () => null, send: async () => false },
      log: async () => undefined,
    };

    const first = await m.service.applyAccountAction(deps, 'user_a', { action: 'delete_now', confirm: 'DELETE' });
    expect(first).toMatchObject({ ok: false, httpStatus: 500 });
    expect(await db.collection('holdings').countDocuments({ userId: 'user_a' })).toBe(0); // the data is gone
    const queued = await m.store.mongoLifecycleStore.get('user_a');
    expect(queued?.status).toBe('pending_deletion'); // so the purge job finishes it

    failSignIn = false;
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(await m.store.mongoLifecycleStore.get('user_a')).toBeNull();
  });

  it('a session that outlives the deletion cannot leave data behind: the marker keeps it closed and the sweep erases what it wrote', async () => {
    await seed('user_a');
    let now = new Date('2026-12-12T10:00:00Z');
    const deps = {
      hosted: true,
      store: m.store.mongoLifecycleStore,
      now: () => now,
      erase: (id: string) => m.erasure.eraseUserData(db, id),
      deleteSignIn: async () => undefined,
      mail: { recipient: async () => null, send: async () => false },
      log: async () => undefined,
    };

    expect(await m.service.applyAccountAction(deps, 'user_a', { action: 'delete_now', confirm: 'DELETE' })).toMatchObject({ ok: true, status: 'deleted' });
    expect(await m.store.isUserPaused('user_a')).toBe(true); // the marker is there, so the app shows the "being deleted" page
    expect(await m.service.applyAccountAction(deps, 'user_a', { action: 'reactivate' })).toMatchObject({ ok: false, httpStatus: 409 });

    // What a still-valid session could have written in the first minute (the review's scenario).
    await db.collection('userPreferences').insertOne({ userId: 'user_a', orphan: true });
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 0, purged: 0, failed: 0 }); // not due yet

    now = new Date('2026-12-12T11:01:00Z');
    expect(await m.service.purgeDueAccounts(deps, 10)).toEqual({ due: 1, purged: 1, failed: 0 });
    expect(await db.collection('userPreferences').countDocuments({ userId: 'user_a' })).toBe(0);
    expect(await m.store.mongoLifecycleStore.get('user_a')).toBeNull();
  });

  it('filters paused users out of background job queries', async () => {
    const now = new Date();
    for (const userId of ['user_a', 'user_b']) await db.collection('alerts').insertOne({ userId });
    await m.store.mongoLifecycleStore.set({ userId: 'user_a', status: 'deactivated', requestedAt: now, deleteAfter: null });
    const rows = await db.collection('alerts').find(await m.store.pausedUsersExcluded()).toArray();
    expect(rows.map((r) => r.userId)).toEqual(['user_b']);
  });
});
