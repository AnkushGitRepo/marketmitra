// Rupee and number formatting with Indian digit grouping. Pure. Each name states its rounding, because
// screens differ on purpose: pick the one that matches, do not change one to suit a new caller.

/** Whole rupees: ₹12,34,568. */
export const formatInrRounded = (n: number): string => `₹${Math.round(n).toLocaleString('en-IN')}`;

/** Rupees with at most two decimals: ₹1,23,456.79. */
export const formatInrUpTo2 = (n: number): string => `₹${formatUpTo2(n)}`;

/** Rupees as stored, to the locale default of three decimals. For already-rounded figures and prompt text. */
export const formatInrExact = (n: number): string => `₹${n.toLocaleString('en-IN')}`;

/** A plain number with at most two decimals, no currency sign. */
export const formatUpTo2 = (n: number): string => n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
