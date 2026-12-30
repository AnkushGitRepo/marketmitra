// The last two periods of the headline P&L lines, for the stock insight and brief prompts.

const HEADLINE_LABELS = ['Sales', 'Net Profit', 'Operating Profit', 'EPS', 'Revenue', 'Profit before tax'];

interface PlRow {
  readonly label: string;
  readonly period_end: string;
  readonly period_type: string;
  readonly value: string | null;
}

export interface PlSummaryLine {
  label: string;
  latest: string | null;
  prior: string | null;
}

/** An `irregular` column (say 15 months) is left out: the prompt has no dates to show it is longer (#946). */
export function summariseProfitAndLoss(rows: readonly PlRow[]): PlSummaryLine[] {
  const comparable = rows.filter((r) => r.period_type !== 'irregular');
  return HEADLINE_LABELS.flatMap((label) => {
    const [latest, prior] = comparable.filter((r) => r.label === label).sort((a, b) => b.period_end.localeCompare(a.period_end));
    return latest ? [{ label, latest: latest.value ?? null, prior: prior?.value ?? null }] : [];
  });
}
