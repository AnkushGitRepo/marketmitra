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
