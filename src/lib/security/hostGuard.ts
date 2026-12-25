// DNS rebinding guard for self-host mode (ADR 0117). There is no login there, and the CSRF check only compares
// Origin with Host, so a site that re-points its own domain at this machine would pass it. That attack needs a
// name the attacker controls, so only names that cannot be public domains are accepted, plus configured ones.

import { isIP } from 'node:net';

export type HostEnv = Readonly<Record<string, string | undefined>>;

/** The bare lower-case hostname of a `Host` value (`name` or `name:port`), or null when it is not one. */
function hostnameOf(value: string): string | null {
  // These would let the URL parser read a different host from the one written.
  if (/[\s/\\?#@]/.test(value)) return null;
  try {
    const { hostname } = new URL(`http://${value}`);
    return hostname.replace(/\.$/, '') || null;
  } catch {
    return null;
  }
}

/** A configured entry: a bare name, `name:port`, or a whole URL pasted from the address bar. */
function configuredName(entry: string): string | null {
  const value = entry.trim();
  if (!value.includes('://')) return hostnameOf(value);
  return URL.canParse(value) ? hostnameOf(new URL(value).host) : null;
}

function configuredNames(env: HostEnv): ReadonlySet<string> {
  const entries = [env.NEXT_PUBLIC_APP_URL ?? '', ...(env.SELF_HOST_ALLOWED_HOSTS?.split(',') ?? [])];
  return new Set(entries.map(configuredName).filter((name): name is string => name !== null));
}

/** True when a self-hosted install may answer a request carrying this `Host` header. */
export function isAllowedSelfHostName(host: string | null, env: HostEnv): boolean {
  const name = host ? hostnameOf(host) : null;
  if (name === null) return false;
  // An address typed as an address involves no DNS lookup, so there is nothing to rebind. LAN use keeps working.
  if (isIP(name.replace(/^\[|\]$/g, '')) !== 0) return true;
  if (name === 'localhost' || name.endsWith('.localhost') || name.endsWith('.local')) return true;
  return configuredNames(env).has(name);
}
