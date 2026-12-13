const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
const get = async (u) => (await (await fetch(u, { headers: H })).json());
for (const f of ['discount', 'limitedOffer', 'limited_offer', 'sale']) {
  const j = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products?flagCodes=${f}&limit=100&httpFailure=true`);
  const items = j?.result?.items || [];
  const promo = items.filter(i => i.prices?.promo && i.prices.promo.value < i.prices.base.value);
  console.log('FLAG', f, items.length, 'promo<base', promo.length, 'total', j?.result?.pagination?.total);
  for (const i of items.slice(0, 3)) console.log('  IT', JSON.stringify({ id: i.productId, n: i.name, p: i.prices, pt: i.promotionText, plds: i.plds }).slice(0, 900));
}
const j = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products?flagCodes=discount&limit=5&httpFailure=true`);
const one = j.result.items[0];
const d = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products/${one.productId}/price-groups/${one.priceGroup}/details?httpFailure=true`);
const s = JSON.stringify(d?.result || d);
console.log('DETAILKEYS', Object.keys(d?.result || {}).join(','));
for (const m of s.matchAll(/.{0,150}(期間|imited|まで|promo|flag).{0,250}/g)) console.log('DETAIL', m[0]);
