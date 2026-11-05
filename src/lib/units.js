/**
 * Conversions between raw token units (bigint, `unit = 10 ** decimals`) and the integer cents the
 * interface displays. Cents are always floored, so a displayed balance never overstates the chain.
 */
export function unitsToCents(units, unit) {
  return Number((BigInt(units) * 100n) / BigInt(unit));
}

export function centsToUnits(cents, unit) {
  if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("Cents must be a non-negative integer.");
  return (BigInt(cents) * BigInt(unit)) / 100n;
}

export const minBig = (a, b) => (a < b ? a : b);
