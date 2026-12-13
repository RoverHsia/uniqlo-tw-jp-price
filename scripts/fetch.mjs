// 以台灣 UNIQLO 官網商品為準，抓取日本官網同款價格，輸出 docs/data.json
// Node 20+，不需要額外套件。執行：node scripts/fetch.mjs
import fs from 'node:fs';
import path from 'node:path';

const OUT = path.resolve('docs/data.json');
const HISTORY_DIR = path.resolve('docs/history');

const TW_CATEGORIES = [
  { code: 'all_men', label: '男裝' },
  { code: 'all_women', label: '女裝' },
  { code: 'all_kids', label: '童裝' },
  { code: 'all_baby', label: '嬰幼兒' },
];
const TW_PAGE_SIZE = 100;
const JP_BATCH = 30;

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, opts = {}, tries = 4) {
  let lastErr;
  for (let i = 1; i <= tries; i++) {
    try {
      const res = await fetch(url, {
        ...opts,
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(opts.headers || {}) },
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status}`);
      if (!res.ok) {
        const body = await res.text();
        throw Object.assign(new Error(`HTTP ${res.status}: ${body.slice(0, 200)}`), { fatal: true });
      }
      return await res.json();
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
      await sleep(i * 3000);
    }
  }
  throw lastErr;
}

// ---------- 台灣 ----------
async function crawlTwCategory({ code, label }) {
  const items = [];
  let totalPages = 1;
  let expected = 0;
  for (let page = 1; page <= totalPages; page++) {
    const json = await fetchJson('https://d.uniqlo.com/tw/p/search/products/by-category', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Referer: 'https://www.uniqlo.com/' },
      body: JSON.stringify({ categoryCode: code, pageInfo: { page, pageSize: TW_PAGE_SIZE } }),
    });
    if (!json.success || !json.resp?.length) throw new Error(`TW ${code} page ${page}: 回應為空`);
    const data = json.resp[0] || {};
    expected = data.productSum || expected;
    totalPages = Math.ceil(expected / TW_PAGE_SIZE) || 1;
    items.push(...(data.productList || []));
    console.log(`  TW ${label} page ${page}/${totalPages} (${items.length}/${expected})`);
    await sleep(800 + Math.random() * 700);
  }
  if (expected && items.length < expected * 0.95) {
    throw new Error(`TW ${label} 只抓到 ${items.length}/${expected}，資料不完整`);
  }
  return items.map((it) => ({ ...it, _group: label }));
}

const twImg = (p) => (!p ? '' : p.startsWith('http') ? p : `https://www.uniqlo.com/tw${p}`);
const cleanText = (s) => (s ? String(s).replace(/[​-‍﻿ ]/g, ' ').trim() : '');

function parseTw(it) {
  const code = String(it.code || '').trim();
  if (!/^\d{6}$/.test(code)) return null;
  const price = Number(it.minPrice);
  const origin = Number(it.originPrice) || price;
  if (!price) return null;
  const cats = [];
  for (const lvl of [it.levelOne, it.levelTwo]) {
    for (const c of lvl || []) if (c?.name && !cats.includes(c.name)) cats.push(c.name);
  }
  return {
    code,
    name: cleanText(it.name || it.productName),
    group: it._group,
    sex: cleanText(it.sex || it.gender),
    category: cats[0] || '',
    img: twImg(it.mainPic),
    twPrice: price,
    twOrigin: origin,
    twUrl: `https://www.uniqlo.com/tw/zh_TW/product-detail.html?productCode=${it.productCode}`,
  };
}

// ---------- 日本 ----------
function pickJpPrice(item) {
  const p = item.prices || {};
  const base = Number(p.base?.value) || null;
  const promo = Number(p.promo?.value) || null;
  return { jpPrice: promo || base, jpOrigin: base || promo };
}

async function fetchJpBatch(codes) {
  const ids = codes.map((c) => `E${c}-000`).join(',');
  const url =
    `https://www.uniqlo.com/jp/api/commerce/v5/ja/products?productIds=${ids}` +
    `&limit=100&httpFailure=true&imageRatio=3x4`;
  const json = await fetchJson(url, { headers: { Referer: 'https://www.uniqlo.com/jp/ja/' } });
  return json?.result?.items || [];
}

async function fetchJp(codes) {
  const map = new Map();
  for (let i = 0; i < codes.length; i += JP_BATCH) {
    const batch = codes.slice(i, i + JP_BATCH);
    let items = [];
    try {
      items = await fetchJpBatch(batch);
    } catch (e) {
      console.warn(`  JP batch ${i} 失敗: ${e.message}`);
    }
    if (i === 0 && items[0]) console.log('  JP 範例:', JSON.stringify({ id: items[0].productId, name: items[0].name, prices: items[0].prices }));
    for (const item of items) {
      const m = /^E(\d{6})-(\d{3})$/.exec(item.productId || '');
      if (!m) continue;
      const { jpPrice, jpOrigin } = pickJpPrice(item);
      if (!jpPrice) continue;
      const prev = map.get(m[1]);
      // 同款可能有多個 priceGroup，取最低價
      if (!prev || jpPrice < prev.jpPrice) {
        map.set(m[1], {
          jpPrice,
          jpOrigin,
          jpName: item.name || '',
          jpUrl: `https://www.uniqlo.com/jp/ja/products/${item.productId}/${item.priceGroup || '00'}`,
        });
      }
    }
    console.log(`  JP ${Math.min(i + JP_BATCH, codes.length)}/${codes.length}，已對到 ${map.size}`);
    await sleep(600 + Math.random() * 600);
  }
  return map;
}

// ---------- 匯率 ----------
async function fetchRate() {
  const sources = [
    async () => (await fetchJson('https://open.er-api.com/v6/latest/JPY')).rates.TWD,
    async () =>
      (await fetchJson('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/jpy.json')).jpy
        .twd,
  ];
  for (const s of sources) {
    try {
      const r = Number(await s());
      if (r > 0.1 && r < 0.5) return r;
    } catch (e) {
      console.warn(`  匯率來源失敗: ${e.message}`);
    }
  }
  throw new Error('取不到 JPY→TWD 匯率');
}

// ---------- 主流程 ----------
async function main() {
  console.log('抓取台灣商品…');
  const twMap = new Map();
  for (const cat of TW_CATEGORIES) {
    for (const raw of await crawlTwCategory(cat)) {
      const p = parseTw(raw);
      if (p && !twMap.has(p.code)) twMap.set(p.code, p);
    }
  }
  console.log(`台灣共 ${twMap.size} 款`);
  if (twMap.size < 200) throw new Error('台灣商品數量過少，可能抓取失敗，不更新資料');

  console.log('抓取日本價格…');
  const jpMap = await fetchJp([...twMap.keys()]);
  console.log(`日本對到 ${jpMap.size} 款`);
  if (jpMap.size < twMap.size * 0.1) throw new Error('日本對到的商品太少，可能 API 有變，不更新資料');

  const rate = await fetchRate();
  console.log(`匯率 1 JPY = ${rate} TWD`);

  const items = [...twMap.values()].map((p) => {
    const jp = jpMap.get(p.code);
    if (!jp) return { ...p, jpPrice: null };
    const jpTwd = Math.round(jp.jpPrice * rate);
    return { ...p, ...jp, jpTwd, diffPct: Math.round(((p.twPrice - jpTwd) / jpTwd) * 1000) / 10 };
  });

  const updatedAt = new Date().toISOString();
  const out = { updatedAt, rate, twCount: twMap.size, matched: jpMap.size, items };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));

  // 每週留一份精簡的價格紀錄
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  const slim = Object.fromEntries(items.map((i) => [i.code, [i.twPrice, i.jpPrice]]));
  fs.writeFileSync(path.join(HISTORY_DIR, `${day}.json`), JSON.stringify({ rate, prices: slim }));
  console.log(`完成：${items.length} 款，寫入 ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
