// The names a holding's stored sector can go by. It may be a Yahoo sector ("Technology"), an NSE sector
// ("Information Technology") or, since Screener's public pages dropped the sector level (#570), an NSE broad
// industry ("IT - Software"). Each list holds only names that sit wholly inside the sector it is filed under (#954).

const INDUSTRIALS = [
  'Capital Goods',
  'Industrial Products',
  'Industrial Manufacturing',
  'Electrical Equipment',
  'Aerospace & Defense',
  'Agricultural, Commercial & Construction Vehicles',
  'Construction',
] as const;

const OTHER_NAMES: Readonly<Record<string, readonly string[]>> = {
  'Financial Services': ['Finance', 'Banks', 'Insurance', 'Capital Markets', 'Financial Technology (Fintech)'],
  Healthcare: ['Pharmaceuticals & Biotechnology', 'Healthcare Services', 'Healthcare Equipment & Supplies'],
  Technology: ['Information Technology', 'IT - Software', 'IT - Services', 'IT - Hardware'],
  Energy: ['Oil, Gas & Consumable Fuels', 'Petroleum Products', 'Oil', 'Gas', 'Consumable Fuels'],
  'Basic Materials': [
    'Chemicals',
    'Chemicals & Petrochemicals',
    'Fertilizers & Agrochemicals',
    'Construction Materials',
    'Cement & Cement Products',
    'Other Construction Materials',
    'Metals & Mining',
    'Ferrous Metals',
    'Non - Ferrous Metals',
    'Minerals & Mining',
    'Metals & Minerals Trading',
    'Diversified Metals',
    'Forest Materials',
    'Paper, Forest & Jute Products',
  ],
  'Consumer Defensive': [
    'Fast Moving Consumer Goods',
    'Agricultural Food & other Products',
    'Food Products',
    'Beverages',
    'Personal Products',
    'Household Products',
    'Cigarettes & Tobacco Products',
    'Diversified FMCG',
  ],
  'Consumer Cyclical': [
    'Automobile and Auto Components',
    'Automobiles',
    'Auto Components',
    'Consumer Durables',
    'Textiles',
    'Textiles & Apparels',
    'Consumer Services',
    'Leisure Services',
    'Retailing',
    'Other Consumer Services',
  ],
  Industrials: INDUSTRIALS,
  Utilities: ['Power', 'Other Utilities'],
  'Real Estate': ['Realty'],
};

/** Each sector followed by the other names holdings may carry for it, all lower-cased for matching. */
export function storedSectorNames(sectors: readonly string[]): ReadonlySet<string> {
  return new Set(sectors.flatMap((sector) => [sector, ...(OTHER_NAMES[sector] ?? [])]).map((name) => name.toLowerCase()));
}

// Narrower than the lists above, which answer "is this holding inside that sector". These are the names that are a
// sector of their own under another provider's label, or one of its industries, so concentration may add them up
// (#964). A wider roll-up such as Consumer Cyclical or Basic Materials is deliberately left apart.
const SAME_SECTOR: Readonly<Record<string, readonly string[]>> = {
  'Financial Services': OTHER_NAMES['Financial Services'],
  Healthcare: OTHER_NAMES.Healthcare,
  Technology: OTHER_NAMES.Technology,
  Energy: OTHER_NAMES.Energy,
  'Consumer Defensive': OTHER_NAMES['Consumer Defensive'],
  Utilities: OTHER_NAMES.Utilities,
  'Real Estate': OTHER_NAMES['Real Estate'],
  'Automobile and Auto Components': ['Automobiles', 'Auto Components'],
  'Metals & Mining': ['Ferrous Metals', 'Non - Ferrous Metals', 'Minerals & Mining', 'Metals & Minerals Trading', 'Diversified Metals'],
  'Construction Materials': ['Cement & Cement Products', 'Other Construction Materials'],
  Chemicals: ['Chemicals & Petrochemicals'],
  Textiles: ['Textiles & Apparels'],
};

const CANONICAL: ReadonlyMap<string, string> = new Map(
  Object.entries(SAME_SECTOR).flatMap(([sector, names]) => [sector, ...names].map((name) => [name.toLowerCase(), sector] as const))
);

/** The one name a stored sector is counted under; a name with no known equivalent is returned unchanged. */
export function canonicalSector(stored: string): string {
  return CANONICAL.get(stored.trim().toLowerCase()) ?? stored;
}

// Sector-level names that mean the same sector, so excluding either one excludes what is filed under both (#971).
const SYNONYMS: readonly (readonly string[])[] = [
  ['Technology', 'Information Technology'],
  ['Consumer Defensive', 'Fast Moving Consumer Goods'],
  ['Energy', 'Oil, Gas & Consumable Fuels'],
  ['Real Estate', 'Realty'],
];

// Sector names that themselves contain a comma, which a comma-separated list would otherwise cut in two (#989).
const COMMA_NAMES = [
  'Oil, Gas & Consumable Fuels',
  'Agricultural, Commercial & Construction Vehicles',
  'Paper, Forest & Jute Products',
  'Media, Entertainment & Publication',
] as const;

const key = (name: string): string => name.trim().toLowerCase();

/** A sector's own name and every name filed inside it, in either list above. */
function namesInside(sector: string): readonly string[] {
  const within = [OTHER_NAMES, SAME_SECTOR].flatMap((lists) =>
    Object.entries(lists).flatMap(([name, names]) => (key(name) === key(sector) ? names : []))
  );
  // The halves of a comma name were excluded on their own while the list was cut at the comma, so they stay covered.
  const halves = COMMA_NAMES.some((name) => key(name) === key(sector)) ? sector.split(',').map((part) => part.trim()) : [];
  return [sector, ...within, ...halves];
}

const COMMA_NAME_PARTS = COMMA_NAMES.map((name) => ({ name, parts: name.split(',').map(key) }));

/** The comma names that appear in a list as neighbouring entries, with where each starts. */
function splitNames(list: readonly string[]): readonly { name: string; start: number; length: number }[] {
  return list.flatMap((_, start) =>
    COMMA_NAME_PARTS.filter(({ parts }) => parts.every((part, i) => key(list[start + i] ?? '') === part)).map(
      ({ name, parts }) => ({ name, start, length: parts.length })
    )
  );
}

/** A typed comma-separated list of sectors, keeping names that contain a comma whole. */
export function parseSectorList(text: string): string[] {
  const list = text.split(',').map((part) => part.trim()).filter(Boolean);
  const found = splitNames(list);
  return list.flatMap((part, i) => {
    const whole = found.find((f) => f.start === i);
    if (whole) return [whole.name];
    return found.some((f) => i > f.start && i < f.start + f.length) ? [] : [part];
  });
}

// Sectors and industries holdings can be stored under that have no other name in the lists above.
const PLAIN_NAMES = [
  'Communication Services',
  'Telecommunication',
  'Telecom - Services',
  'Telecom - Equipment & Accessories',
  'Media, Entertainment & Publication',
  'Media',
  'Entertainment',
  'Printing & Publication',
  'Services',
  'Commercial Services & Supplies',
  'Engineering Services',
  'Transport Services',
  'Transport Infrastructure',
  'Diversified',
] as const;

const KNOWN_NAMES: ReadonlySet<string> = new Set(
  [
    ...[OTHER_NAMES, SAME_SECTOR].flatMap((lists) => Object.entries(lists).flatMap(([name, names]) => [name, ...names])),
    ...SYNONYMS.flat(),
    ...COMMA_NAMES,
    ...PLAIN_NAMES,
  ].map(key)
);

/** The entries that match no sector name the app knows, so excluding them may exclude nothing (#987). */
export function unrecognisedSectors(excluded: readonly string[]): string[] {
  const halves = new Set(splitNames(excluded).flatMap((f) => Array.from({ length: f.length }, (_, i) => f.start + i)));
  return excluded.filter((sector, i) => !halves.has(i) && !KNOWN_NAMES.has(key(sector)));
}

/** What to tell the user about each unrecognised name. */
export function sectorWarnings(excluded: readonly string[]): string[] {
  return unrecognisedSectors(excluded).map(
    (name) => `“${name}” is not a sector name the app recognises, so it may exclude nothing. Check the spelling, for example Financial Services, Healthcare or Banks.`
  );
}

/**
 * Whether a stored sector falls under one of the sectors the user excluded: the same name, a synonym of it, or a name
 * filed inside it. It works downwards only, so excluding Banks does not exclude Insurance or all Financial Services.
 */
export function isExcludedSector(stored: string, excluded: readonly string[]): boolean {
  // A policy saved before #989 holds a comma name as two entries. The whole name is added, never swapped in, so an
  // existing exclusion only ever covers more.
  return [...excluded, ...splitNames(excluded).map((f) => f.name)].some((sector) => {
    const synonyms = SYNONYMS.find((group) => group.some((name) => key(name) === key(sector))) ?? [sector];
    return synonyms.flatMap(namesInside).some((name) => key(name) === key(stored));
  });
}

const BROAD_FINANCIAL = 'Financial Services';

/**
 * The excluded sectors a company stored only as Financial Services may belong to, such as Banks (#987). For a warning,
 * never an exclusion. Empty when its industry is a known name that was not excluded.
 */
export function possibleExclusions(sector: string, industry: string | null, excluded: readonly string[]): string[] {
  if (key(sector) !== key(BROAD_FINANCIAL) || isExcludedSector(sector, excluded)) return [];
  const saysOtherwise =
    industry !== null && key(industry) !== key(BROAD_FINANCIAL) && KNOWN_NAMES.has(key(industry)) && !isExcludedSector(industry, excluded);
  if (saysOtherwise) return [];
  return excluded.filter((name) => OTHER_NAMES[BROAD_FINANCIAL].some((inside) => key(inside) === key(name)));
}
