#!/usr/bin/env node
// Prints the live state of the project, so nobody has to write it into a document where it goes stale (#1024).
// Usage: `npm run state`.

import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const PRODUCTION_VERSION_URL = 'https://marketmitra-v2.vercel.app/api/version';
const UNKNOWN = 'could not be checked';

const listed = (items) => (items === null ? UNKNOWN : items.length ? items.map((i) => `\n  #${i.number} ${i.title}`).join('') : 'none');

export function renderState({ main, local, fetched = true, production, undeployed, prs, decisions }) {
  const behind = undeployed === null ? `, whether main is deployed ${UNKNOWN}` : undeployed ? `, ${undeployed} commits on main are not deployed` : '';
  return [
    `main: ${main ?? UNKNOWN}${local && main && local !== main ? ` (your checkout is at ${local})` : ''}${fetched ? '' : ' (fetch failed, main may be out of date)'}`,
    `production: ${production ? `${production.commit} (v${production.version})${behind}` : UNKNOWN}`,
    `open pull requests: ${listed(prs)}`,
    `waiting on the maintainer (label needs-decision): ${listed(decisions)}`,
  ].join('\n');
}

const attempt = (command, args) => {
  try {
    return execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 30_000 }).trim();
  } catch {
    return null;
  }
};
const json = (command, args) => {
  const out = attempt(command, args);
  return out === null ? null : JSON.parse(out);
};

async function productionVersion() {
  try {
    const response = await fetch(PRODUCTION_VERSION_URL, { signal: AbortSignal.timeout(15_000) });
    const body = await response.json();
    return typeof body?.data?.commit === 'string' ? body.data : null;
  } catch {
    return null;
  }
}

async function main() {
  const fetched = attempt('git', ['fetch', '-q', 'origin']) !== null;
  const production = await productionVersion();
  const count = production ? attempt('git', ['rev-list', '--count', `${production.commit}..origin/main`]) : null;
  console.log(
    renderState({
      main: attempt('git', ['rev-parse', '--short', 'origin/main']),
      local: attempt('git', ['rev-parse', '--short', 'HEAD']),
      fetched,
      production,
      undeployed: count === null ? null : Number(count),
      prs: json('gh', ['pr', 'list', '--json', 'number,title']),
      decisions: json('gh', ['issue', 'list', '--label', 'needs-decision', '--limit', '50', '--json', 'number,title']),
    }),
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
