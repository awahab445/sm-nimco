import {
  bestSavingVsSmaller,
  bestUpgradeSaving,
  formatPackSize,
  nextSizeUp,
  parsePackGrams,
  pricePerKg,
  toPacks,
  variantOptions,
} from '../weight-packs';

describe('parsePackGrams', () => {
  it.each([
    ['100g', 100],
    ['250 g', 250],
    ['500gm', 500],
    ['500 Grams', 500],
    ['1kg', 1000],
    ['1.5 KG', 1500],
    ['2 x 250g', 500],
    ['2×250g', 500],
    ['Daal Moth 250g Pouch', 250],
  ])('%s → %d', (label, grams) => {
    expect(parsePackGrams(label)).toBe(grams);
  });

  it.each(['Spicy', 'Large', '', null, undefined, '0g'])('%s → null', (label) => {
    expect(parsePackGrams(label)).toBeNull();
  });
});

const packs = toPacks([
  { id: 's250', price: 300, options: { weight: '250g', flavour: 'Spicy' } },
  { id: 's500', price: 560, options: { weight: '500g', flavour: 'Spicy' } },
  { id: 's1k', price: 960, options: { weight: '1kg', flavour: 'Spicy' } },
  { id: 'p250', price: 300, options: { weight: '250g', flavour: 'Plain' } },
  { id: 'p1k', price: 900, options: { weight: '1kg', flavour: 'Plain' }, inStock: false },
  { id: 'none', price: 100, options: { flavour: 'Spicy' } },
]);
const byId = (id: string) => packs.find((p) => p.id === id)!;

describe('toPacks', () => {
  it('drops variants without a pack size and keys by non-weight options', () => {
    expect(packs.map((p) => p.id)).not.toContain('none');
    expect(byId('s250').key).toBe('Spicy');
    expect(byId('s250').grams).toBe(250);
  });

  it('falls back to the variant name', () => {
    expect(toPacks([{ id: 'x', price: 10, options: {}, name: 'Nimco 1kg' }])[0].grams).toBe(1000);
  });
});

describe('ladder comparisons', () => {
  it('pricePerKg', () => {
    expect(pricePerKg(240, 250)).toBe(960);
  });

  it('larger pack saves vs whole multiples of the smaller one (same flavour only)', () => {
    expect(bestSavingVsSmaller(byId('s1k'), packs)).toEqual({
      pack: byId('s250'),
      count: 4,
      savings: 240,
    });
    expect(bestSavingVsSmaller(byId('s250'), packs)).toBeNull();
  });

  it('upgrade skips out-of-stock packs', () => {
    expect(bestUpgradeSaving(byId('s250'), packs)).toEqual({ pack: byId('s1k'), count: 4, savings: 240 });
    expect(bestUpgradeSaving(byId('p250'), packs)).toBeNull();
  });

  it('ignores non-whole multiples and non-savings', () => {
    const odd = toPacks([
      { id: 'a', price: 100, options: { w: '300g' } },
      { id: 'b', price: 300, options: { w: '500g' } },
      { id: 'c', price: 250, options: { w: '600g' } },
    ]);
    expect(bestSavingVsSmaller(odd[1], odd)).toBeNull();
    expect(bestSavingVsSmaller(odd[2], odd)).toBeNull(); // 2×100 = 200 < 250
  });

  it('nextSizeUp picks the smallest in-stock heavier sibling', () => {
    expect(nextSizeUp(byId('s250'), packs)?.id).toBe('s500');
    expect(nextSizeUp(byId('p250'), packs)).toBeNull();
    expect(nextSizeUp(byId('s1k'), packs)).toBeNull();
  });

  it('formatPackSize', () => {
    expect(formatPackSize(250)).toBe('250g');
    expect(formatPackSize(1000)).toBe('1kg');
  });
});

describe('variantOptions', () => {
  it('reads relational optionValues and legacy attributes', () => {
    expect(
      variantOptions({
        id: 'v',
        productId: 'p',
        sku: '',
        price: 1,
        optionValues: [
          { optionId: 'o', valueId: 'x', option: { id: 'o', name: 'Weight', code: 'weight' }, value: { id: 'x', value: '250g' } },
        ],
      }),
    ).toEqual({ weight: '250g' });
    expect(
      variantOptions({ id: 'v', productId: 'p', sku: '', price: 1, attributes: { optionValues: { size: ' 1kg ' } } }),
    ).toEqual({ size: '1kg' });
  });
});
