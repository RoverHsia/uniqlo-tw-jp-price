const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
const get = async (u) => (await (await fetch(u, { headers: H })).json());
let items = [];
for (let off = 0; off < 600; off += 100) { const j = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products?limit=100&offset=${off}&httpFailure=true`); items.push(...(j?.result?.items || [])); }
console.log('N', items.length);
const pt = items.filter(i => i.promotionText && JSON.stringify(i.promotionText) !== '""' && JSON.stringify(i.promotionText) !== 'null');
console.log('PT', pt.length, pt.slice(0, 6).map(i => JSON.stringify({ id: i.productId, pt: i.promotionText, p: [i.prices?.base?.value, i.prices?.promo?.value, i.prices?.isDualPrice] })).join('\n'));
const promo = items.filter(i => i.prices?.promo && i.prices.promo.value < i.prices.base.value);
console.log('PROMO', promo.length, promo.slice(0, 4).map(i => JSON.stringify({ id: i.productId, prices: i.prices, pt: i.promotionText })).join('\n'));
const one = promo[0] || pt[0] || items[0];
const d = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products/${one.productId}/price-groups/${one.priceGroup}/details?httpFailure=true`);
const dr = d?.result || {};
console.log('DETAILKEYS', Object.keys(dr).join(','));
const s = JSON.stringify(dr); for (const m of s.matchAll(/.{120}(期間|limit|Limit|まで|promo).{200}/g)) console.log('DETAIL', m[0]);
