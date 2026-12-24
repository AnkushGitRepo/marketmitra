import { describe, expect, it } from 'vitest';
import { hostedBuildProblem } from './deploymentGuard';

describe('hostedBuildProblem', () => {
  it('passes a Vercel build that is in hosted mode', () => {
    expect(hostedBuildProblem({ VERCEL: '1', NEXT_PUBLIC_DEPLOYMENT_MODE: 'hosted' })).toBeNull();
  });

  it('refuses a Vercel build with the mode unset, because every visitor would become the local admin', () => {
    expect(hostedBuildProblem({ VERCEL: '1' })).toMatch(/NEXT_PUBLIC_DEPLOYMENT_MODE/);
  });

  it('refuses a mistyped mode such as "Hosted"', () => {
    expect(hostedBuildProblem({ VERCEL: '1', NEXT_PUBLIC_DEPLOYMENT_MODE: 'Hosted' })).not.toBeNull();
  });

  it('leaves local and CI builds alone', () => {
    expect(hostedBuildProblem({})).toBeNull();
    expect(hostedBuildProblem({ CI: 'true' })).toBeNull();
  });

  it('allows self-host on Vercel only with the explicit override', () => {
    expect(hostedBuildProblem({ VERCEL: '1', ALLOW_SELFHOST_ON_VERCEL: '1' })).toBeNull();
  });
});
