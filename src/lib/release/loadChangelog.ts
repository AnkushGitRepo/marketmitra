// Server-only loader that reads CHANGELOG.md from the workspace root and builds the view model.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { APP_VERSION } from '@/lib/version';
import { buildChangelogView, type ChangelogViewData } from './changelogView';

/** Reads and parses CHANGELOG.md from disk using the running package version. */
export function loadChangelogView(cwd: string = process.cwd()): ChangelogViewData {
  const markdown = readFileSync(join(cwd, 'CHANGELOG.md'), 'utf8');
  return buildChangelogView(markdown, APP_VERSION);
}
