import { describe, expect, it, vi } from 'vitest';
import type { NotificationPayload } from './types';

const logEvent = vi.fn(async () => {});
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));
vi.mock('@/emails/emails', () => ({
  normaliseAppUrl: (url: string) => url,
  buildAlertEmail: () => null,
  buildMorningBriefEmail: () => {
    throw new Error('brief template broke');
  },
  buildNoticeEmail: () => {
    throw new Error('notice template broke');
  },
}));

const { renderDesignedAlert } = await import('./alertEmail');

const brief = { dateLabel: 'Monday', summary: '', attention: [], catalysts: [], quiet: [] };

describe('renderDesignedAlert failures (#661)', () => {
  it('records both template failures in the event log and returns null for the plain email', () => {
    const payload: NotificationPayload = { kind: 'system', title: 't', body: 'b', meta: { morningBrief: brief } };

    expect(renderDesignedAlert(payload, 'https://app.example', undefined)).toBeNull();
    expect(logEvent).toHaveBeenCalledWith({ level: 'error', source: 'alerts:email', message: 'could not render the morning brief email: brief template broke' });
    expect(logEvent).toHaveBeenCalledWith({ level: 'error', source: 'alerts:email', message: 'could not render the notification email: notice template broke' });
  });
});
