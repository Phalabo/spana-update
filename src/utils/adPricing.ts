export const AD_SCROLL_SLOT_MULTIPLIERS = [
  1.0,
  0.88,
  0.78,
  0.68,
  0.60,
  0.52,
  0.46,
  0.41,
  0.36,
  0.32,
] as const;

export function getAdScrollSlotMultiplier(slotPosition: number = 1): number {
  const pos = Math.max(1, Math.round(Number(slotPosition) || 1));
  if (pos <= AD_SCROLL_SLOT_MULTIPLIERS.length) {
    return AD_SCROLL_SLOT_MULTIPLIERS[pos - 1];
  }
  return Math.max(
    0.20,
    Number((0.32 - (pos - AD_SCROLL_SLOT_MULTIPLIERS.length) * 0.02).toFixed(2))
  );
}

export function computeScrollSlotPriceZar(
  basePriceZar: number,
  slotPosition: number = 1
): {
  priceZar: number;
  discountPercent: number;
  slotPosition: number;
} {
  const pos = Math.max(1, Math.round(Number(slotPosition) || 1));
  const mult = getAdScrollSlotMultiplier(pos);
  const priceZar = Math.max(10, Math.round(Math.max(10, basePriceZar) * mult));
  const discountPercent = Math.max(0, Math.round((1 - mult) * 100));
  return { priceZar, discountPercent, slotPosition: pos };
}
