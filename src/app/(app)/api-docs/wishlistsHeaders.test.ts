import { describe, expect, it } from 'vitest';
import nextConfig from '../../../../next.config';

describe('deprecated /api/wishlists aliases', () => {
  it('are announced as deprecated, with their successor, in the response headers', async () => {
    const rules = (await nextConfig.headers?.()) ?? [];
    const rule = rules.find((r) => r.source === '/api/wishlists/:path*');
    expect(rule?.headers).toEqual([
      { key: 'Deprecation', value: `@${Date.UTC(2026, 10, 11) / 1000}` },
      { key: 'Link', value: '</api/watchlists>; rel="successor-version"' },
    ]);
  });
});
