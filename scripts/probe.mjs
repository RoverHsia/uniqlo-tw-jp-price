const H = { 'User-Agent': 'Mozilla/5.0 Chrome/131', Accept: 'application/json' };
const get = async (u) => (await (await fetch(u, { headers: H })).json());
const a = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products?flagCodes=discount&limit=100&offset=100&httpFailure=true`);
console.log('OFFSET', a?.result?.items?.length, JSON.stringify(a?.result?.pagination));
const j = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products?flagCodes=limitedOffer&limit=3&httpFailure=true`);
for (const one of j.result.items.slice(0, 2)) {
  const d = await get(`https://www.uniqlo.com/jp/api/commerce/v5/ja/products/${one.productId}/price-groups/${one.priceGroup}/details?httpFailure=true`);
  const l2 = d?.result?.l2s?.[0];
  const s = JSON.stringify(d?.result);
  const m = [...s.matchAll(/"priceFlags":\[.*?\]/g)].map(x => x[0]);
  console.log('LTD', one.productId, [...new Set(m)].join(' || ').slice(0, 1500));
}
