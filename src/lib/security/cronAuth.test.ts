import { describe, expect, it } from 'vitest';
import { authorizeCron, authorizeCronOrSelfHost } from './cronAuth';

const req = (headers: Record<string, string> = {}) => new Request('http://x/api/cron/x', { method: 'POST', headers });

describe('authorizeCron', () => {
  it('accepts the right bearer secret', () => {
    expect(authorizeCron(req({ authorization: 'Bearer topsecret' }), 'topsecret')).toEqual({ ok: true });
  });
  it('rejects a missing, wrong or malformed secret', () => {
    expect(authorizeCron(req(), 'topsecret')).toMatchObject({ ok: false, status: 401 });
    expect(authorizeCron(req({ authorization: 'Bearer nope' }), 'topsecret')).toMatchObject({ ok: false, status: 401 });
    expect(authorizeCron(req({ authorization: 'topsecret' }), 'topsecret')).toMatchObject({ ok: false, status: 401 });
  });
  it('fails closed when no secret is configured, whatever the request claims', () => {
    expect(authorizeCron(req(), undefined)).toMatchObject({ ok: false, status: 503 });
    expect(authorizeCron(req({ host: 'localhost:3000' }), undefined)).toMatchObject({ ok: false, status: 503 });
    expect(authorizeCron(req({ host: '127.0.0.1', authorization: 'Bearer anything' }), '')).toMatchObject({ ok: false, status: 503 });
  });
  it('cannot be bypassed by spoofing the Host header', () => {
    expect(authorizeCron(req({ host: 'localhost' }), 'topsecret')).toMatchObject({ ok: false, status: 401 });
  });
});

describe('authorizeCronOrSelfHost', () => {
  const selfHost = { NODE_ENV: 'development' } as unknown as NodeJS.ProcessEnv;
  it('lets a self-host install without a secret run its own jobs', () => {
    expect(authorizeCronOrSelfHost(req(), undefined, selfHost)).toEqual({ ok: true });
  });
  it('never opens on a hosted deployment, whatever NODE_ENV says', () => {
    const env = { NEXT_PUBLIC_DEPLOYMENT_MODE: 'hosted', NODE_ENV: 'development' } as unknown as NodeJS.ProcessEnv;
    expect(authorizeCronOrSelfHost(req(), undefined, env)).toMatchObject({ ok: false, status: 503 });
  });
  it('never opens on Vercel, which includes preview deployments that look like self-host', () => {
    const env = { VERCEL: '1', NODE_ENV: 'development' } as unknown as NodeJS.ProcessEnv;
    expect(authorizeCronOrSelfHost(req(), undefined, env)).toMatchObject({ ok: false, status: 503 });
  });
  it('refuses a production build even on self-host, as before', () => {
    const env = { NODE_ENV: 'production' } as unknown as NodeJS.ProcessEnv;
    expect(authorizeCronOrSelfHost(req(), undefined, env)).toMatchObject({ ok: false, status: 503 });
  });
  it('with a secret set it is as strict as authorizeCron, even on self-host', () => {
    expect(authorizeCronOrSelfHost(req(), 's', selfHost)).toMatchObject({ ok: false, status: 401 });
    expect(authorizeCronOrSelfHost(req({ authorization: 'Bearer s' }), 's', selfHost)).toEqual({ ok: true });
  });
});
