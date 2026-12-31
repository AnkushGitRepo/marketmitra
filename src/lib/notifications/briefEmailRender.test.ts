import { describe, expect, it, vi } from 'vitest';
import { renderDesignedAlert } from './alertEmail';

// The renderer records failures in the event log, which needs a database.
vi.mock('@/lib/system/eventLog', () => ({ logEvent: vi.fn(async () => {}) }));

const brief = { dateLabel: '21 Dec 2026', summary: 'One needs a look.', attention: [{ symbol: 'PNB', kind: 'Price move', headline: 'Drops 4.5% to ₹142', narrative: 'Closed at ₹142.', weight: '10.1% of your portfolio', position: 'average cost ₹120.5, 17.8% above it', question: 'Was it news?', sourceUrl: 'https://example.com/a' }], catalysts: [], quiet: ['IGL', 'JPL'] };

describe('the morning brief as a designed email', () => {
  it('renders from meta.morningBrief with the date, the counts, the card and the quiet list', () => {
    const mail = renderDesignedAlert({ kind: 'insight', title: 'x', body: 'x', href: '/agents', meta: { morningBrief: brief } }, 'https://app.test', undefined);
    expect(mail?.subject).toBe('Morning brief · 21 Dec 2026');
    expect(mail?.html).toContain('1 attention');
    expect(mail?.html).toContain('Drops 4.5% to ₹142');
    expect(mail?.html).toContain('href="https://example.com/a"');
    expect(mail?.html).toContain('IGL, JPL');
    expect(mail?.text).toContain('Drops 4.5% to ₹142');
  });
  it('drops a source link that is not http(s)', () => {
    const bad = { ...brief, attention: [{ ...brief.attention[0], sourceUrl: 'javascript:alert(1)' }] };
    const mail = renderDesignedAlert({ kind: 'insight', title: 'x', body: 'x', meta: { morningBrief: bad } }, 'https://app.test', undefined);
    expect(mail?.html).not.toContain('javascript:');
  });
  it('falls back to the designed notice, not the plain email, when the brief data does not parse', () => {
    const mail = renderDesignedAlert({ kind: 'insight', title: 'Your morning brief', body: 'Two analysts need attention.', meta: { morningBrief: { nope: true } } }, 'https://app.test', undefined);
    expect(mail?.html).toContain('mm-card');
    expect(mail?.subject).toContain('Your morning brief');
  });
});
