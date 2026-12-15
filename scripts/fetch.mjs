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
const CATALOG = {};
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
  return items.map((it) => ({ ...it, _group: label, _root: code }));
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
  for (const lvl of [it.levelTwo, it.levelOne]) {
    for (const c of lvl || []) if (c?.name && /^all_/.test(c.code || '') && !cats.includes(c.name)) cats.push(cleanText(c.name));
  }
  // 台灣官網分類代碼（all_ 開頭為商品分類），並記錄到分類表
  const roots = new Set([it._root]);
  for (const c of it.topCategories || []) if (/^all_/.test(c.code || '')) roots.add(c.code);
  const catCodes = new Set();
  const feats = new Set();
  for (const lvl of [it.levelOne, it.levelTwo]) {
    for (const c of lvl || []) {
      if (!c?.code) continue;
      if (/^all_/.test(c.code)) {
        catCodes.add(c.code);
        if (!CATALOG[c.code]) CATALOG[c.code] = { n: cleanText(c.name), p: c.parentCode || null };
      }
      if (/^feature-sale/.test(c.code)) feats.add('sale');
      if (/^feature-limited-offers/.test(c.code)) feats.add('limited');
      if (/^feature-new/.test(c.code)) feats.add('new');
    }
  }
  const ids = it.identity || [];
  if (ids.includes('concessional_rate')) feats.add('sale');
  if (ids.includes('time_doptimal') || (it.timeLimitedEnd && Date.now() <= it.timeLimitedEnd && Date.now() >= (it.timeLimitedBegin || 0))) feats.add('limited');
  if (ids.includes('new_product') || it.isNew === 'Y') feats.add('new');
  const rawName = cleanText(it.name || it.productName);
  const altCodes = [...new Set((rawName.match(/\b\d{6}\b/g) || []).filter((c) => c !== code))];
  const name = rawName.replace(/(\s*\/?\s*\b\d{6}\b)+\s*$/, '').trim();
  return {
    code,
    altCodes,
    name,
    group: it._group,
    sex: cleanText(it.sex || it.gender),
    category: cats[0] || '',
    tlEnd: feats.has('limited') && it.timeLimitedEnd && it.timeLimitedEnd > Date.now() ? it.timeLimitedEnd : null,
    roots: [...roots],
    cats: [...catCodes],
    feats: [...feats],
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

function toJp(item) {
  const { jpPrice, jpOrigin } = pickJpPrice(item);
  if (!jpPrice) return null;
  return {
    jpId: item.productId,
    jpPrice,
    jpOrigin,
    jpName: item.name || '',
    jpPg: item.priceGroup || '00',
    jpUrl: `https://www.uniqlo.com/jp/ja/products/${item.productId}/${item.priceGroup || '00'}`,
  };
}

// 以 6 碼編號批次查詢日本官網，回傳 Map<6碼, 日本資料>
async function lookupJpByIds(codes) {
  const map = new Map();
  for (let i = 0; i < codes.length; i += JP_BATCH) {
    const batch = codes.slice(i, i + JP_BATCH);
    let items = [];
    try {
      items = await fetchJpBatch(batch);
    } catch (e) {
      console.warn(`  JP batch ${i} 失敗: ${e.message}`);
    }
    for (const item of items) {
      const m = /^E(\d{6})-\d{3}$/.exec(item.productId || '');
      const jp = m && toJp(item);
      if (!jp) continue;
      const prev = map.get(m[1]);
      if (!prev || jp.jpPrice < prev.jpPrice) map.set(m[1], jp); // 多個 priceGroup 取最低價
    }
    console.log(`  JP ${Math.min(i + JP_BATCH, codes.length)}/${codes.length}，已對到 ${map.size}`);
    await sleep(500 + Math.random() * 500);
  }
  return map;
}

// 日本官網搜尋台灣編號：日本常用舊編號販售同款，搜尋會連到對應商品
async function searchJp(code) {
  const url = `https://www.uniqlo.com/jp/api/commerce/v5/ja/products?q=${code}&limit=10&httpFailure=true`;
  const json = await fetchJson(url, { headers: { Referer: 'https://www.uniqlo.com/jp/ja/' } });
  const items = (json?.result?.items || []).filter((x) => /^E\d{6}-\d{3}$/.test(x.productId || ''));
  const ids = new Set(items.map((x) => x.productId));
  if (ids.size !== 1) return null; // 只接受唯一結果，避免對錯
  const best = items.map(toJp).filter(Boolean).sort((a, b) => a.jpPrice - b.jpPrice)[0];
  return best || null;
}

async function fetchJp(products) {
  const result = new Map();
  // 1. 同編號
  const direct = await lookupJpByIds(products.map((p) => p.code));
  for (const p of products) if (direct.has(p.code)) result.set(p.code, { ...direct.get(p.code), jpMatch: 'same' });
  console.log(`同編號對到 ${result.size}`);

  // 2. 台灣品名裡列出的其他編號
  const pending = products.filter((p) => !result.has(p.code) && p.altCodes.length);
  const alt = await lookupJpByIds([...new Set(pending.flatMap((p) => p.altCodes))]);
  for (const p of pending) {
    const hit = p.altCodes.map((c) => alt.get(c)).filter(Boolean).sort((a, b) => a.jpPrice - b.jpPrice)[0];
    if (hit) result.set(p.code, { ...hit, jpMatch: 'alt' });
  }
  console.log(`加上其他編號後對到 ${result.size}`);

  // 3. 用編號搜尋日本官網
  const rest = products.filter((p) => !result.has(p.code));
  let n = 0;
  for (const p of rest) {
    try {
      const hit = await searchJp(p.code);
      if (hit) result.set(p.code, { ...hit, jpMatch: 'search' });
    } catch (e) {
      console.warn(`  搜尋 ${p.code} 失敗: ${e.message}`);
    }
    if (++n % 50 === 0) console.log(`  搜尋 ${n}/${rest.length}，目前對到 ${result.size}`);
    await sleep(300 + Math.random() * 300);
  }
  console.log(`加上搜尋後對到 ${result.size}`);
  return result;
}

// 日本期間限定（limitedOffer）與值下げ（discount）商品清單
async function fetchJpFlag(flag) {
  const ids = new Set();
  for (let offset = 0; offset < 5000; offset += 100) {
    const json = await fetchJson(
      `https://www.uniqlo.com/jp/api/commerce/v5/ja/products?flagCodes=${flag}&limit=100&offset=${offset}&httpFailure=true`,
      { headers: { Referer: 'https://www.uniqlo.com/jp/ja/' } },
    );
    const items = json?.result?.items || [];
    for (const i of items) ids.add(`${i.productId}/${i.priceGroup}`);
    const total = json?.result?.pagination?.total || 0;
    if (!items.length || offset + 100 >= total) break;
    await sleep(500);
  }
  console.log(`  日本 ${flag}: ${ids.size} 款`);
  return ids;
}

// 從日本商品詳細頁取期間限定截止時間（秒）
async function fetchJpLimitedEnd(productId, priceGroup) {
  const json = await fetchJson(
    `https://www.uniqlo.com/jp/api/commerce/v5/ja/products/${productId}/price-groups/${priceGroup}/details?httpFailure=true`,
    { headers: { Referer: 'https://www.uniqlo.com/jp/ja/' } },
  );
  const m = JSON.stringify(json?.result || {}).match(/"code":"limitedOffer"[^{}]*"effectiveTime":\{[^}]*"end":(\d+)/);
  return m ? Number(m[1]) * 1000 : null;
}

// ---------- 匯率 ----------
// 臺灣銀行牌告匯率（日圓 JPY「本行賣出・即期」），https://rate.bot.com.tw/xrt?Lang=zh-TW
let RATE_INFO = {};
async function fetchBotRate() {
  const res = await fetch('https://rate.bot.com.tw/xrt/flcsv/0/day', { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = (await res.text()).replace(/^﻿/, '');
  const rows = text.trim().split(/\r?\n/).map((l) => l.split(',').map((x) => x.trim()));
  const head = rows[0];
  const row = rows.find((r) => r[0] === 'JPY');
  if (!row) throw new Error('CSV 找不到 JPY');
  // 欄位：幣別, 匯率(本行買入), 現金, 即期, 遠期…, 匯率(本行賣出), 現金, 即期, 遠期…
  const sellIdx = head.findIndex((h, i) => i > 1 && h.includes('匯率'));
  const spotSellIdx = head.findIndex((h, i) => i > sellIdx && h.includes('即期'));
  const spotSell = Number(row[spotSellIdx]);
  console.log(`  台銀 CSV 標題: ${head.slice(0, 14).join('|')}`);
  console.log(`  台銀 JPY 列: ${row.slice(0, 14).join('|')} → 即期賣出 ${spotSell}`);
  return spotSell;
}

async function fetchRate() {
  const sources = [
    ['臺灣銀行 日圓即期賣出匯率', fetchBotRate],
    ['open.er-api.com 市場中間價（台銀取不到時的備援）', async () => (await fetchJson('https://open.er-api.com/v6/latest/JPY')).rates.TWD],
  ];
  for (const [name, fn] of sources) {
    try {
      const r = Number(await fn());
      if (r > 0.1 && r < 0.5) {
        RATE_INFO = { rateSource: name };
        return r;
      }
      console.warn(`  ${name} 數值異常: ${r}`);
    } catch (e) {
      console.warn(`  ${name} 失敗: ${e.message}`);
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
      if (!p) continue;
      const prev = twMap.get(p.code);
      if (!prev) twMap.set(p.code, p);
      else
        for (const k of ['roots', 'cats', 'feats']) prev[k] = [...new Set([...prev[k], ...p[k]])];
    }
  }
  console.log(`台灣共 ${twMap.size} 款`);
  if (twMap.size < 200) throw new Error('台灣商品數量過少，可能抓取失敗，不更新資料');

  console.log('抓取日本價格…');
  const jpMap = await fetchJp([...twMap.values()]);
  console.log(`日本對到 ${jpMap.size} 款`);
  if (jpMap.size < twMap.size * 0.1) throw new Error('日本對到的商品太少，可能 API 有變，不更新資料');

  // 日本期間限定與降價標記
  try {
    const limited = await fetchJpFlag('limitedOffer');
    const discount = await fetchJpFlag('discount');
    for (const jp of jpMap.values()) {
      const key = `${jp.jpId}/${jp.jpPg}`;
      if (discount.has(key)) jp.jpSale = true;
      if (limited.has(key)) {
        try {
          jp.jpLtdEnd = (await fetchJpLimitedEnd(jp.jpId, jp.jpPg)) || 0;
        } catch (e) {
          jp.jpLtdEnd = 0;
        }
        await sleep(300);
      }
    }
  } catch (e) {
    console.warn(`日本期間限定資料失敗（略過）: ${e.message}`);
  }

  const rate = await fetchRate();
  console.log(`匯率 1 JPY = ${rate} TWD`);

  const items = [...twMap.values()].map(({ altCodes, ...p }) => {
    const jp = jpMap.get(p.code);
    if (!jp) return { ...p, jpPrice: null };
    delete jp.jpPg;
    const jpTwd = Math.round(jp.jpPrice * rate);
    return { ...p, ...jp, jpTwd, diffPct: Math.round(((p.twPrice - jpTwd) / jpTwd) * 1000) / 10 };
  });

  // 歷史最低價：讀取過去每次更新的紀錄，加上這次的價格
  const day = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
  fs.mkdirSync(HISTORY_DIR, { recursive: true });
  const files = fs.readdirSync(HISTORY_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f) && f !== `${day}.json`).sort();
  const low = new Map(); // code -> { tw, twDate, jp, jpDate }
  const take = (code, tw, jp, date) => {
    const l = low.get(code) || {};
    if (tw && (l.tw == null || tw < l.tw)) Object.assign(l, { tw, twDate: date });
    if (jp && (l.jp == null || jp < l.jp)) Object.assign(l, { jp, jpDate: date });
    low.set(code, l);
  };
  for (const f of files) {
    try {
      const h = JSON.parse(fs.readFileSync(path.join(HISTORY_DIR, f), 'utf8'));
      for (const [code, [tw, jp]] of Object.entries(h.prices || {})) take(code, tw, jp, f.slice(0, 10));
    } catch (e) {
      console.warn(`  歷史檔 ${f} 讀取失敗: ${e.message}`);
    }
  }
  for (const i of items) {
    take(i.code, i.twPrice, i.jpPrice, day);
    const l = low.get(i.code);
    Object.assign(i, { twLow: l.tw, twLowDate: l.twDate, jpLow: l.jp ?? null, jpLowDate: l.jpDate ?? null });
  }
  const historySince = (files[0] || `${day}.json`).slice(0, 10);

  const updatedAt = new Date().toISOString();
  const out = { updatedAt, ...RATE_INFO, historySince, snapshots: files.length + 1, rate, twCount: twMap.size, matched: jpMap.size, catalog: CATALOG, items };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));

  // 每次更新留一份精簡的價格紀錄（台灣價, 日本價）
  const slim = Object.fromEntries(items.map((i) => [i.code, [i.twPrice, i.jpPrice]]));
  fs.writeFileSync(path.join(HISTORY_DIR, `${day}.json`), JSON.stringify({ rate, prices: slim }));
  console.log(`完成：${items.length} 款，寫入 ${OUT}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
