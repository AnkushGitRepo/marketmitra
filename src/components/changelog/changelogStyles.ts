import type { ChangelogType } from '@/lib/release/release';

export const CATEGORY_CLASS: Record<ChangelogType, string> = {
  Added: 'catAdded',
  Changed: 'catChanged',
  Deprecated: 'catDeprecated',
  Removed: 'catRemoved',
  Fixed: 'catFixed',
  Security: 'catSecurity',
};
