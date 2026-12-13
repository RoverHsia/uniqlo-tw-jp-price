const codes = (process.env.CODES || '').split(/\s+/).filter(Boolean);
const H = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36', Accept: 'application/json' };
const base = 'https://www.uniqlo.com/jp/api/commerce/v5/ja/products';
async function j(u) { const r = await fetch(u, { headers: H }); return [r.status, await r.json().catch(() => null)]; }
// 1) batch of all codes
let [s, b] = await j(`${base}?productIds=${codes.map(c => `E${c}-000`).join(',')}&limit=100&httpFailure=true`);
console.log('BATCH', s, b?.result?.items?.length, JSON.stringify(b?.result?.pagination), (b?.result?.items||[]).map(i=>i.productId).join(','));
for (const c of codes.slice(0, 12)) {
  const [s1, one] = await j(`${base}?productIds=E${c}-000&limit=10&httpFailure=true`);
  const [s2, q] = await j(`${base}?q=${c}&limit=10&httpFailure=true`);
  console.log(c, 'single', s1, (one?.result?.items || []).map(i => i.productId + ':' + i.prices?.base?.value).join(','), '| q', s2, (q?.result?.items || []).map(i => i.productId + ':' + i.name).join(','));
}
