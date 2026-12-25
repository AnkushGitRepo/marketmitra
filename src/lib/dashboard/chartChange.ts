/**
 * "+₹50 (+10.0%)": how far a chart has moved since its first value. While values are hidden it says nothing about the
 * move, because a sign or a percentage gives away what the hidden amount would.
 */
export function formatRangeChange(change: number, pct: number | null, formatValue: (v: number) => string, masked: boolean): string {
  if (masked) return '••••';
  const sign = change >= 0 ? '+' : '-';
  const suffix = pct === null ? '' : ` (${sign}${Math.abs(pct).toFixed(1)}%)`;
  return `${sign}${formatValue(Math.abs(change))}${suffix}`;
}
