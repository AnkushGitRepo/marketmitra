import { describe, expect, it } from 'vitest';
import {
  aggregateComponentHistory,
  aggregateCronHistory,
  aggregateRecent24hHistory,
  barAt,
  dayIndexForDate,
  statusOf,
  swell,
  uptimeOf,
  utcDayKey,
  utcHalfHourSlot,
  type UptimeService,
} from './uptime';

describe('statusOf and uptimeOf', () => {
  it('returns null uptime instead of NaN or 100% when zero days are tracked', () => {
    const empty: UptimeService = { id: 'a', name: 'A', days: {} };
    expect(statusOf(empty, 0)).toBe('none');
    expect(uptimeOf(empty, 30)).toBeNull();
  });

  it('computes uptime over tracked days only (up = 1, degraded = 0.5, down = 0, ignoring none)', () => {
    const svc: UptimeService = {
      id: 'api',
      name: 'API',
      days: {
        26: 'up',
        27: 'up',
        28: 'degraded',
        29: 'down',
      },
      incidents: {
        28: { title: 'Slow', status: 'degraded', updates: [] },
        29: { title: 'Down', status: 'down', updates: [] },
      },
    };
    // (1 + 1 + 0.5 + 0) / 4 = 2.5 / 4 = 62.5%
    expect(uptimeOf(svc, 30)).toBeCloseTo(62.5, 2);
  });

  it('supports legacy missing offset mode when explicit days map is omitted', () => {
    const legacy: UptimeService = {
      id: 'db',
      name: 'Database',
      missing: 2,
      incidents: { 3: { title: 'Outage', status: 'down', updates: [] } },
    };
    expect(statusOf(legacy, 0)).toBe('none');
    expect(statusOf(legacy, 1)).toBe('none');
    expect(statusOf(legacy, 2)).toBe('up');
    expect(statusOf(legacy, 3)).toBe('down');
    expect(uptimeOf(legacy, 5)).toBeCloseTo((2 / 3) * 100, 2);
  });
});

describe('swell and barAt physics', () => {
  it('creates flat weights when focus is null and peaks at focus when active', () => {
    const weights = new Float64Array(30);
    swell(30, null, weights);
    expect(Array.from(weights).every((w) => w === 1)).toBe(true);

    swell(30, 15, weights);
    expect(weights[15]).toBeGreaterThan(weights[14]);
    expect(weights[14]).toBeGreaterThan(weights[10]);
    expect(barAt(weights, 0.5)).toBe(15);
    expect(barAt(weights, 0)).toBe(0);
    expect(barAt(weights, 1)).toBe(29);
  });
});

describe('utcDayKey and dayIndexForDate', () => {
  it('maps UTC timestamps cleanly into 0..days-1 window indices', () => {
    const endDate = '2026-12-08';
    expect(utcDayKey(new Date('2026-12-08T18:30:00Z'))).toBe('2026-12-08');
    expect(dayIndexForDate('2026-12-08', endDate, 30)).toBe(29);
    expect(dayIndexForDate('2026-11-09', endDate, 30)).toBe(0);
    expect(dayIndexForDate('2026-11-08', endDate, 30)).toBeNull();
    expect(dayIndexForDate('2026-12-09', endDate, 30)).toBeNull();
  });
});

describe('aggregateCronHistory', () => {
  it('aggregates 30 days of systemEvents per cron source and strips raw error text (#312)', () => {
    const result = aggregateCronHistory({
      sources: [
        { id: 'cron:evaluate-alerts', label: 'Alert evaluation' },
        { id: 'cron:index-corpus', label: 'Corpus indexing' },
      ],
      events: [
        {
          id: '1',
          ts: new Date('2026-12-07T09:15:00Z'),
          level: 'info',
          source: 'cron:evaluate-alerts',
          message: 'Alert evaluation completed',
          durationMs: 120,
        },
        {
          id: '2',
          ts: new Date('2026-12-08T04:05:00Z'),
          level: 'error',
          source: 'cron:evaluate-alerts',
          message: 'failed connecting to mongodb://secret-cluster.mongodb.net:27017',
          durationMs: 5001,
        },
        {
          id: '3',
          ts: new Date('2026-12-08T06:00:00Z'),
          level: 'warn',
          source: 'cron:index-corpus',
          message: 'partial timeout on internal-host:8420',
          durationMs: 800,
        },
      ],
      days: 30,
      endDate: '2026-12-08',
    });

    const alerts = result.find((s) => s.id === 'cron:evaluate-alerts')!;
    expect(statusOf(alerts, 27)).toBe('none');
    expect(statusOf(alerts, 28)).toBe('up');
    expect(statusOf(alerts, 29)).toBe('down');
    expect(alerts.incidents?.[29]?.title).toContain('1 failed run');
    expect(JSON.stringify(alerts)).not.toContain('secret-cluster');
    expect(JSON.stringify(alerts)).not.toContain('mongodb.net');

    const corpus = result.find((s) => s.id === 'cron:index-corpus')!;
    expect(statusOf(corpus, 29)).toBe('degraded');
    expect(JSON.stringify(corpus)).not.toContain('internal-host');
  });
});

describe('aggregateComponentHistory', () => {
  it('combines persisted daily snapshots with today live component checks and keeps not_configured as none', () => {
    const result = aggregateComponentHistory({
      componentDefs: [
        { id: 'mongodb', label: 'MongoDB Atlas' },
        { id: 'fundamentals-api', label: 'Fundamentals API' },
        { id: 'rate-limit', label: 'Rate limiting (Upstash)' },
      ],
      snapshots: [
        {
          day: '2026-12-07',
          componentId: 'fundamentals-api',
          worstStatus: 'degraded',
          checksCount: 4,
          issueCount: 1,
          updates: [{ time: '11:20 UTC', label: 'Degraded', note: 'HTTP 503' }],
        },
      ],
      liveComponents: [
        { id: 'mongodb', label: 'MongoDB Atlas', status: 'operational', latencyMs: 12 },
        { id: 'fundamentals-api', label: 'Fundamentals API', status: 'operational', latencyMs: 42 },
        {
          id: 'rate-limit',
          label: 'Rate limiting (Upstash)',
          status: 'not_configured',
          detail: 'Self-host mode',
        },
      ],
      days: 30,
      endDate: '2026-12-08',
      now: new Date('2026-12-08T10:00:00Z'),
    });

    const mongo = result.find((s) => s.id === 'mongodb')!;
    expect(statusOf(mongo, 28)).toBe('none');
    expect(statusOf(mongo, 29)).toBe('up');
    expect(uptimeOf(mongo, 30)).toBe(100);

    const api = result.find((s) => s.id === 'fundamentals-api')!;
    expect(statusOf(api, 28)).toBe('degraded');
    expect(api.incidents?.[28]?.updates[0]?.note).toBe('HTTP 503');
    expect(statusOf(api, 29)).toBe('up');
    expect(uptimeOf(api, 30)).toBe(93.75);

    const rateLimit = result.find((s) => s.id === 'rate-limit')!;
    expect(statusOf(rateLimit, 29)).toBe('none');
    expect(uptimeOf(rateLimit, 30)).toBeNull();
  });

  it('weights a single failed 30-min check out of 48 proportionally (~97.92% day availability)', () => {
    const svc: UptimeService = {
      id: 'fundamentals-api',
      name: 'Fundamentals API',
      days: { 29: 'down' },
      dayStats: {
        29: { checksCount: 48, okCount: 47, degradedCount: 0, downCount: 1 },
      },
    };
    expect(uptimeOf(svc, 30)).toBeCloseTo((47 / 48) * 100, 4);
  });

  it('backfills legacy checksCount when per-status counters start mid-day', () => {
    const res = aggregateComponentHistory({
      componentDefs: [{ id: 'mongodb', label: 'MongoDB Atlas' }],
      snapshots: [
        {
          day: '2026-12-08',
          componentId: 'mongodb',
          worstStatus: 'up',
          checksCount: 27,
          okCount: 6,
          degradedCount: 0,
          downCount: 0,
          issueCount: 0,
          updates: [],
        },
      ],
      liveComponents: [{ id: 'mongodb', label: 'MongoDB Atlas', status: 'operational' }],
      days: 30,
      endDate: '2026-12-08',
      todayAlreadyPersisted: true,
    });
    expect(res[0].dayStats?.[29]).toMatchObject({
      checksCount: 27,
      okCount: 27,
      degradedCount: 0,
      downCount: 0,
    });
  });

  it('avoids duplicating already-persisted today snapshots and never fabricates incident updates after recovery', () => {
    const recoveredAndPersisted = aggregateComponentHistory({
      componentDefs: [
        { id: 'mongodb', label: 'MongoDB Atlas' },
        { id: 'fundamentals-api', label: 'Fundamentals API' },
      ],
      snapshots: [
        {
          day: '2026-12-08',
          componentId: 'mongodb',
          worstStatus: 'down',
          checksCount: 2,
          issueCount: 1,
          updates: [{ time: '08:00 UTC', label: 'Outage', note: 'Not responding' }],
        },
        {
          day: '2026-12-08',
          componentId: 'fundamentals-api',
          worstStatus: 'down',
          checksCount: 2,
          issueCount: 2,
          updates: [
            { time: '08:00 UTC', label: 'Outage', note: 'Not responding' },
            { time: '10:00 UTC', label: 'Outage', note: 'Not responding' },
          ],
        },
      ],
      liveComponents: [
        { id: 'mongodb', label: 'MongoDB Atlas', status: 'operational', latencyMs: 14 },
        { id: 'fundamentals-api', label: 'Fundamentals API', status: 'down', detail: 'Not responding' },
      ],
      days: 30,
      endDate: '2026-12-08',
      now: new Date('2026-12-08T10:00:00Z'),
      todayAlreadyPersisted: true,
    });

    const mongo = recoveredAndPersisted.find((s) => s.id === 'mongodb')!;
    expect(statusOf(mongo, 29)).toBe('down');
    expect(mongo.incidents?.[29]?.updates).toEqual([
      { time: '08:00 UTC', label: 'Outage', note: 'Not responding' },
    ]);

    const api = recoveredAndPersisted.find((s) => s.id === 'fundamentals-api')!;
    expect(api.incidents?.[29]?.updates).toHaveLength(2);
  });

  it('handles days <= 0 without negative day keys', () => {
    const empty = aggregateComponentHistory({
      componentDefs: [{ id: 'mongodb', label: 'MongoDB Atlas' }],
      snapshots: [],
      liveComponents: [{ id: 'mongodb', label: 'MongoDB Atlas', status: 'down' }],
      days: 0,
      endDate: '2026-12-08',
    });
    expect(empty[0]).toEqual({
      id: 'mongodb',
      name: 'MongoDB Atlas',
      days: {},
      dayStats: {},
      incidents: {},
    });
  });
});

describe('aggregateRecent24hHistory', () => {
  it('maps trailing 48 half-hour UTC slots across yesterday and today without synthetic fill', () => {
    const now = new Date('2026-12-08T01:15:00Z'); // slot 2 on Dec 8 -> window covers Dec 7 slot 3 .. Dec 8 slot 2
    const window = aggregateRecent24hHistory({
      componentDefs: [{ id: 'mongodb', label: 'MongoDB Atlas' }],
      snapshots: [
        {
          day: '2026-12-07',
          componentId: 'mongodb',
          worstStatus: 'down',
          checksCount: 2,
          okCount: 1,
          degradedCount: 0,
          downCount: 1,
          issueCount: 1,
          slotStatuses: {
            [utcHalfHourSlot(new Date('2026-12-07T01:30:00Z'))]: 'down', // idx 0 in 24h window
            [utcHalfHourSlot(new Date('2026-12-07T23:00:00Z'))]: 'up', // idx 43
          },
          updates: [],
        },
        {
          day: '2026-12-08',
          componentId: 'mongodb',
          worstStatus: 'up',
          checksCount: 1,
          okCount: 1,
          degradedCount: 0,
          downCount: 0,
          issueCount: 0,
          slotStatuses: {
            [utcHalfHourSlot(new Date('2026-12-08T01:00:00Z'))]: 'up', // idx 47
          },
          updates: [],
        },
      ],
      liveComponents: [{ id: 'mongodb', label: 'MongoDB Atlas', status: 'operational' }],
      cronSources: [{ id: 'cron:status-check', label: 'Infrastructure probe' }],
      cronEvents: [
        {
          id: 'e1',
          ts: new Date('2026-12-08T00:32:00Z'), // idx 46
          level: 'error',
          source: 'cron:status-check',
          message: 'secret host failure',
          durationMs: 220,
        },
      ],
      now,
      todayAlreadyPersisted: true,
    });

    expect(window.slots).toBe(48);
    const mongo = window.components[0];
    expect(statusOf(mongo, 0)).toBe('down');
    expect(statusOf(mongo, 1)).toBe('none'); // unprobed remains none
    expect(statusOf(mongo, 43)).toBe('up');
    expect(statusOf(mongo, 47)).toBe('up');

    const probe = window.crons[0];
    expect(statusOf(probe, 46)).toBe('down');
    expect(statusOf(probe, 45)).toBe('none');
    expect(JSON.stringify(window)).not.toContain('secret host');
  });
});
