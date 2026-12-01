/**
 * Weight-pack ladder: parse pack sizes from customer-facing option / variant labels
 * (never admin shippingWeight) and compare price-per-kg between packs of the same flavour.
 */

import type { ProductVariant } from './api-client';

export type PackVariant = {
  id: string;
  price: number;
  /** Option code → value label, e.g. { weight: '250g', flavour: 'Spicy' }. */
  options: Record<string, string>;
  name?: string;
  /** Undefined = unknown (treated as in stock). */
  inStock?: boolean;
};

export type Pack = PackVariant & {
  grams: number;
  /** Non-weight option values; packs with the same key are the same flavour/options. */
  key: string;
};

export type PackSaving = { pack: Pack; count: number; savings: number };

const PACK_RE = /(?:(\d+)\s*[x×*]\s*)?(\d+(?:\.\d+)?)\s*(kgs?|kilo(?:grams?)?|g|gms?|grams?)\b/i;

/** Grams in a pack label: "250g" → 250, "1kg" → 1000, "2 x 250g" → 500. Null if none. */
export function parsePackGrams(label: string | null | undefined): number | null {
  const m = label ? PACK_RE.exec(label) : null;
  if (!m) return null;
  const count = m[1] ? Number(m[1]) : 1;
  const unit = m[3].toLowerCase();
  const grams = Number(m[2]) * (unit.startsWith('k') ? 1000 : 1) * count;
  return grams > 0 ? Math.round(grams) : null;
}

export function pricePerKg(price: number, grams: number): number {
  return (price / grams) * 1000;
}

/** Option map from a variant (relational optionValues, else legacy attributes.optionValues). */
export function variantOptions(variant: ProductVariant): Record<string, string> {
  const map: Record<string, string> = {};
  if (variant.optionValues && variant.optionValues.length > 0) {
    for (const ov of variant.optionValues) map[ov.option.code] = ov.value.value;
    return map;
  }
  const legacy = (variant.attributes?.optionValues as Record<string, unknown> | undefined) ?? {};
  for (const [key, val] of Object.entries(legacy)) {
    if (typeof val === 'string' && val.trim()) map[key] = val.trim();
  }
  return map;
}

/** Variants that carry a parsable pack size; others are dropped. */
export function toPacks(variants: PackVariant[]): Pack[] {
  const packs: Pack[] = [];
  for (const v of variants) {
    const values = Object.values(v.options);
    const grams =
      values.map(parsePackGrams).find((g) => g != null) ?? parsePackGrams(v.name) ?? null;
    if (grams == null || !(v.price > 0)) continue;
    const key = values
      .filter((x) => parsePackGrams(x) == null)
      .sort()
      .join('|');
    packs.push({ ...v, grams, key });
  }
  return packs;
}

/** Savings of one `large` vs N × `small` when large is a whole multiple of small. */
export function packSavings(small: Pack, large: Pack): PackSaving | null {
  if (small.key !== large.key || large.grams <= small.grams) return null;
  if (large.grams % small.grams !== 0) return null;
  const count = large.grams / small.grams;
  const savings = Math.round(small.price * count - large.price);
  return savings > 0 ? { pack: small, count, savings } : null;
}

/** Selected pack is large: biggest saving vs whole multiples of a smaller sibling. */
export function bestSavingVsSmaller(current: Pack, packs: Pack[]): PackSaving | null {
  let best: PackSaving | null = null;
  for (const p of packs) {
    const s = packSavings(p, current);
    if (s && (!best || s.savings > best.savings)) best = s;
  }
  return best;
}

/** Selected pack is small: the in-stock larger sibling with the biggest saving (pack = larger one). */
export function bestUpgradeSaving(current: Pack, packs: Pack[]): PackSaving | null {
  let best: PackSaving | null = null;
  for (const p of packs) {
    if (p.inStock === false) continue;
    const s = packSavings(current, p);
    if (s && (!best || s.savings > best.savings)) best = { pack: p, count: s.count, savings: s.savings };
  }
  return best;
}

/** Smallest in-stock same-flavour pack heavier than `current`. */
export function nextSizeUp(current: Pack, packs: Pack[]): Pack | null {
  let next: Pack | null = null;
  for (const p of packs) {
    if (p.key !== current.key || p.grams <= current.grams || p.inStock === false) continue;
    if (!next || p.grams < next.grams) next = p;
  }
  return next;
}

/** "250g", "1kg", "1.5kg" */
export function formatPackSize(grams: number): string {
  return grams >= 1000 ? `${grams / 1000}kg` : `${grams}g`;
}
