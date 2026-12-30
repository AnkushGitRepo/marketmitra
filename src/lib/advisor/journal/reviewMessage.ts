interface Outcome {
  evaluated: number;
  fired: ReadonlyArray<{ symbol: string; description: string }>;
}

/** The result line of "Check theses now": silence is only reported for criteria that were judged. */
export function reviewHeadline({ evaluated, fired }: Outcome): string {
  if (fired.length > 0) return `Fired: ${fired.map((f) => `${f.symbol} — ${f.description}`).join('; ')}.`;
  return evaluated === 0 ? 'No kill criterion was evaluated this time.' : `${evaluated} evaluated; none has fired.`;
}
