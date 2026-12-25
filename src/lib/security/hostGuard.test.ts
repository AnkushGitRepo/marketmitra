import { describe, expect, it } from 'vitest';
import { isAllowedSelfHostName } from './hostGuard';

const allowed = (host: string | null, env: Record<string, string | undefined> = {}) =>
  isAllowedSelfHostName(host, env);

describe('isAllowedSelfHostName', () => {
  it.each([
    'localhost',
    'localhost:3000',
    'LocalHost:3000',
    'localhost.:3000',
    'app.localhost:3000',
    'mybox.local',
    '127.0.0.1:3000',
    '192.168.1.20:3000',
    '[::1]:3000',
    '[fe80::1]',
  ])('allows %s', (host) => {
    expect(allowed(host)).toBe(true);
  });

  it.each([
    'evil.com',
    'evil.com:3000',
    '127.0.0.1.evil.com',
    'localhost.evil.com',
    'evillocalhost',
    'evil.local.com',
    'nas',
    'localhost@evil.com',
    'evil.com/localhost',
    'evil.com#.local',
    'evil.com?.local',
    'evil.com\\.local',
    'local host',
    '',
  ])('refuses %j', (host) => {
    expect(allowed(host)).toBe(false);
  });

  it('refuses a request with no Host header', () => {
    expect(allowed(null)).toBe(false);
  });

  it('allows the host of NEXT_PUBLIC_APP_URL, on any port', () => {
    const env = { NEXT_PUBLIC_APP_URL: 'https://money.example.com' };
    expect(allowed('money.example.com', env)).toBe(true);
    expect(allowed('money.example.com:8443', env)).toBe(true);
    expect(allowed('evil.money.example.com', env)).toBe(false);
  });

  it('allows names listed in SELF_HOST_ALLOWED_HOSTS', () => {
    const env = { SELF_HOST_ALLOWED_HOSTS: ' nas , box.tail1234.ts.net:3000,,' };
    expect(allowed('nas:3000', env)).toBe(true);
    expect(allowed('box.tail1234.ts.net', env)).toBe(true);
    expect(allowed('other.tail1234.ts.net', env)).toBe(false);
  });

  it('reads a configured value pasted as a URL, or written without a scheme', () => {
    expect(allowed('nas:3000', { SELF_HOST_ALLOWED_HOSTS: 'http://nas:3000/' })).toBe(true);
    expect(allowed('nas', { NEXT_PUBLIC_APP_URL: 'nas:3000' })).toBe(true);
  });

  it('ignores an unreadable configured value rather than failing', () => {
    const env = { NEXT_PUBLIC_APP_URL: 'not a url', SELF_HOST_ALLOWED_HOSTS: 'a b' };
    expect(allowed('localhost', env)).toBe(true);
    expect(allowed('evil.com', env)).toBe(false);
  });
});
