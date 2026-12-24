// A build on Vercel that is not in hosted mode would serve every visitor as the single local user with admin rights
// (ADR 0010: self-host means no login). NEXT_PUBLIC_DEPLOYMENT_MODE is inlined at build time, so the only place to
// catch a missing or mistyped value before it goes live is the build itself.

export type BuildEnv = Readonly<Record<string, string | undefined>>;

/** A message when this build must not go ahead, or null when it is fine. */
export function hostedBuildProblem(env: BuildEnv): string | null {
  if (!env.VERCEL) return null;
  if (env.ALLOW_SELFHOST_ON_VERCEL === '1') return null;
  if (env.NEXT_PUBLIC_DEPLOYMENT_MODE === 'hosted') return null;
  return (
    'This Vercel build is not in hosted mode: NEXT_PUBLIC_DEPLOYMENT_MODE must be exactly "hosted" ' +
    `(it is ${env.NEXT_PUBLIC_DEPLOYMENT_MODE ? `"${env.NEXT_PUBLIC_DEPLOYMENT_MODE}"` : 'unset'}). ` +
    'Without it every visitor is treated as the local admin. Set it in the Vercel project, or set ALLOW_SELFHOST_ON_VERCEL=1 to build a self-host copy on purpose.'
  );
}
