# 0117 — A self-hosted install only answers to hostnames it knows

**Status:** accepted and built (2026-12-25, issue #667)

## Context
Self-host mode has no login (ADR 0010), and the CSRF check only compares `Origin` with `Host`. A page on an attacker's domain can
re-point that domain at `127.0.0.1` (DNS rebinding); its requests then carry a matching `Origin` and `Host`, so the browser lets it
read `/api/settings/export` and every other route of the local install. People also open a self-host from another machine, so a
loopback-only rule would break real setups.

## Decision
`src/proxy.ts` refuses a request with 403 unless its `Host` is one of the following (`src/lib/security/hostGuard.ts`):
- `localhost`, `*.localhost` or `*.local`;
- any IP address. Rebinding needs a domain name the attacker controls, and an address typed as an address involves no DNS lookup, so
  LAN access by IP keeps working with no configuration (this is wider than #667 proposed, which listed only the loopback addresses);
- the host of `NEXT_PUBLIC_APP_URL`;
- a name in the new `SELF_HOST_ALLOWED_HOSTS` (comma separated, exact names, ports ignored).

A missing `Host` is refused. Hosted mode is not checked (Clerk guards it), and neither is anything on Vercel, which routes by domain.

## Consequences
- **Breaking for one setup:** a self-host opened under another name (a NAS or Tailscale name, a reverse-proxy domain) answers 403 until
  the name is listed. The message says which variable to set.
- A single-label name such as `nas` is not accepted by default.
- The check covers the proxy matcher: every API route and app page. The public pages outside it hold no user data.
