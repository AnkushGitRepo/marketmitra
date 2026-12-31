import { describe, expect, it } from 'vitest';
import { buildAccountNoticeEmail, type AccountNotice } from './notices';

const context = { appUrl: 'https://app.example.com', sentAt: '10:00 AM IST' };
const DATE = new Date('2026-01-14T20:00:00.000Z'); // 15 January in India.
const all: AccountNotice[] = [
  { kind: 'deletion_scheduled', deleteAfter: DATE },
  { kind: 'deletion_reminder', deleteAfter: DATE },
  { kind: 'deletion_cancelled' },
  { kind: 'deleted' },
];

describe('buildAccountNoticeEmail', () => {
  it.each(all)('renders $kind completely', (notice) => {
    const mail = buildAccountNoticeEmail(notice, context);
    expect(mail.subject).toMatch(/account/i);
    expect(mail.html).not.toContain('{{');
    expect(mail.text.length).toBeGreaterThan(50);
  });

  it('gives the deletion date in India time and says how to cancel', () => {
    for (const kind of ['deletion_scheduled', 'deletion_reminder'] as const) {
      const { text } = buildAccountNoticeEmail({ kind, deleteAfter: DATE }, context);
      expect(text).toContain('15 January 2026');
      expect(text).toContain('Reactivate');
    }
  });

  it('warns that alerts stop while deletion is pending', () => {
    expect(buildAccountNoticeEmail({ kind: 'deletion_scheduled', deleteAfter: DATE }, context).text).toMatch(/alerts.*paused/i);
  });
});
