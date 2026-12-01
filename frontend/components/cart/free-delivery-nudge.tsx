'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  inventoryApi,
  productApi,
  type CartBundleRow,
  type CartItem,
  type Product,
} from '@/lib/api-client';
import { useCartStore } from '@/lib/cart.store';
import { formatPrice } from '@/lib/currency';
import { showStorefrontToast } from '@/lib/storefront-toast';
import { formatPackSize, nextSizeUp, toPacks, variantOptions, type Pack } from '@/lib/weight-packs';

type Props = {
  items: CartItem[];
  bundles: CartBundleRow[];
  subtotal: number;
  currency: string;
  freeDeliveryThreshold: number;
  /** A free-shipping coupon is applied — nudge is pointless. */
  freeShippingCoupon?: boolean;
};

type Upgrade = { line: CartItem; from: Pack; to: Pack; extra: number };

const productCache = new Map<string, Promise<Product | null>>();
function loadProduct(id: string): Promise<Product | null> {
  if (!productCache.has(id)) {
    productCache.set(id, productApi.getProductById(id).catch(() => null));
  }
  return productCache.get(id)!;
}

// shortcut: bundles have no free-delivery flag yet, so we match the title; switch to a field when one exists.
const FREE_DELIVERY_BUNDLE_RE = /free\s*(delivery|shipping)/i;

/**
 * Free-delivery progress + one-click "upgrade to the next pack size" suggestion
 * that would push the cart over the threshold.
 */
export function FreeDeliveryNudge({
  items,
  bundles,
  subtotal,
  currency,
  freeDeliveryThreshold,
  freeShippingCoupon = false,
}: Props) {
  const addToCart = useCartStore((s) => s.addToCart);
  const removeItem = useCartStore((s) => s.removeItem);
  const [products, setProducts] = useState<Record<string, Product>>({});
  const [availability, setAvailability] = useState<Record<string, number>>({});
  const [busy, setBusy] = useState(false);

  const hidden =
    !(freeDeliveryThreshold > 0) ||
    items.length + bundles.length === 0 ||
    freeShippingCoupon ||
    bundles.some((b) => FREE_DELIVERY_BUNDLE_RE.test(b.title));
  const remaining = Math.max(0, freeDeliveryThreshold - subtotal);

  // Never suggest upgrades for lines that belong to a bundle.
  const looseLines = items.filter((i) => !i.bundleGroupId && !i.isBundleComponent);
  const productIdsKey = hidden || remaining === 0
    ? ''
    : Array.from(new Set(looseLines.map((i) => i.productId))).sort().join(',');

  useEffect(() => {
    if (!productIdsKey) return;
    let cancelled = false;
    Promise.all(productIdsKey.split(',').map(loadProduct)).then(async (list) => {
      const loaded = list.filter((p): p is Product => p != null);
      const variantIds = loaded.flatMap((p) => (p.variants ?? []).map((v) => v.id));
      const stock = await inventoryApi.getAvailability(variantIds).catch(() => ({ data: {} }));
      if (cancelled) return;
      setProducts(Object.fromEntries(loaded.map((p) => [p.id, p])));
      setAvailability(stock.data);
    });
    return () => {
      cancelled = true;
    };
  }, [productIdsKey]);

  const upgrade = useMemo<Upgrade | null>(() => {
    if (!productIdsKey) return null;
    let best: Upgrade | null = null;
    for (const line of looseLines) {
      const product = products[line.productId];
      if (!product?.variants?.length) continue;
      const packs = toPacks(
        product.variants.map((v) => ({
          id: v.id,
          price: Number(v.price),
          options: variantOptions(v),
          name: v.name,
          inStock: availability[v.id] === undefined ? undefined : availability[v.id] >= line.quantity,
        })),
      );
      const from = packs.find((p) => p.id === line.variantId);
      const to = from ? nextSizeUp(from, packs) : null;
      if (!from || !to) continue;
      // Use the cart's line price (may differ from list price) for the delta.
      const extra = Math.round((to.price - line.price) * line.quantity);
      if (extra <= 0 || extra < remaining) continue;
      if (!best || extra < best.extra) best = { line, from, to, extra };
    }
    return best;
    // looseLines is derived from items; productIdsKey + products + availability cover changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productIdsKey, products, availability, items, remaining]);

  if (hidden) return null;

  const pct = Math.min(100, Math.round((subtotal / freeDeliveryThreshold) * 100));

  const handleUpgrade = async () => {
    if (!upgrade || busy) return;
    setBusy(true);
    const { line, to } = upgrade;
    try {
      // Add first: if this fails the original line is untouched.
      await addToCart(line.productId, to.id, line.quantity);
    } catch (err) {
      showStorefrontToast(err instanceof Error ? err.message : 'Could not upgrade this item.');
      setBusy(false);
      return;
    }
    try {
      await removeItem(line.variantId);
    } catch {
      showStorefrontToast('Larger pack added — please remove the smaller pack from your cart.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="rounded-sm border border-[color-mix(in_srgb,var(--brand-gold-primary,#d4af37)_30%,transparent)] bg-[color-mix(in_srgb,var(--brand-purple-dark,#1e1035)_4%,transparent)] px-3 py-2.5"
      aria-live="polite"
    >
      <p className="text-xs font-medium text-foreground">
        {remaining > 0
          ? `Add ${formatPrice(remaining, currency)} more for free delivery`
          : 'You have unlocked free delivery!'}
      </p>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-[color-mix(in_srgb,var(--brand-purple-dark,#1e1035)_12%,transparent)]"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={freeDeliveryThreshold}
        aria-valuenow={Math.min(subtotal, freeDeliveryThreshold)}
        aria-label="Free delivery progress"
      >
        <div
          className="h-full rounded-full bg-[var(--brand-gold-primary,#d4af37)] transition-[width] duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>
      {upgrade ? (
        <div className="mt-2.5 flex items-center justify-between gap-3">
          <p className="text-xs text-muted-foreground">
            Upgrade {upgrade.line.productName ?? 'item'} {formatPackSize(upgrade.from.grams)} →{' '}
            {formatPackSize(upgrade.to.grams)} for +{formatPrice(upgrade.extra, currency)} and get free
            delivery
          </p>
          <button
            type="button"
            onClick={handleUpgrade}
            disabled={busy}
            className="shrink-0 rounded-full border border-foreground px-3 py-1 text-xs font-semibold text-foreground transition-colors hover:bg-foreground hover:text-background disabled:opacity-50"
          >
            {busy ? 'Upgrading…' : 'Upgrade'}
          </button>
        </div>
      ) : null}
    </div>
  );
}
