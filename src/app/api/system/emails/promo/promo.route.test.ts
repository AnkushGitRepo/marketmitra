import { beforeEach, describe, expect, it, vi } from 'vitest';

const { sendMailing, logEvent } = vi.hoisted(() => ({ sendMailing: vi.fn(), logEvent: vi.fn(async () => undefined) }));
vi.mock('@/lib/currentUserId', () => ({ getCurrentUserId: async () => 'admin-1' }));
vi.mock('@/lib/auth/admin', () => ({ isAdminUser: () => true }));
vi.mock('@/lib/deployment-mode', () => ({ isHosted: () => true }));
vi.mock('@/lib/mailings/job', () => ({ sendMailing, MailingNotConfigured: class extends Error {} }));
vi.mock('@/lib/mailings/audienceQuery', () => ({ mailingAudience: async () => [] }));
vi.mock('@/emails/emails', () => ({ buildPromoEmail: () => ({}) }));
vi.mock('@/lib/system/eventLog', () => ({ logEvent }));
vi.mock('@/lib/system/adminAudit', () => ({ recordAdminAction: async () => undefined }));

const { POST } = await import('./route');

const body = {
  campaign: 'open-source',
  eyebrow: 'News',
  headline: 'Hello',
  body: 'Text',
  ctaLabel: 'Open',
  ctaUrl: 'https://example.com',
  preheader: 'Preview',
  heroImageAlt: 'Chart',
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('EMAIL_CONTACT_LINE', 'Contact line');
  sendMailing.mockResolvedValue({ sent: 3, failed: 0, alreadySent: 1 });
});

describe('POST /api/system/emails/promo audit record (#733)', () => {
  it('names the operator who sent the announcement', async () => {
    const res = await POST(new Request('http://localhost/api/system/emails/promo', { method: 'POST', body: JSON.stringify(body) }));
    expect(res.status).toBe(200);
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ source: 'email:promo', meta: { by: 'admin-1', campaign: 'open-source' } }));
  });
});
