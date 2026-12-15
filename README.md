# UNIQLO 台日比價

以**台灣 UNIQLO 官網**的商品為準，用相同的 6 位數商品編號（例如 `486172` ↔ 日本 `E486172-000`）去比對**日本 UNIQLO 官網**價格，換算成台幣後算出價差。

- 網站：`docs/index.html`（GitHub Pages，從 `main` 分支的 `/docs` 發布）
- 資料：`docs/data.json`，每週二、週五台灣時間 11:00 由 GitHub Actions 自動更新（`.github/workflows/update-prices.yml`），也可以在 Actions 頁面手動執行
- 歷史：`docs/history/YYYY-MM-DD.json` 每次更新留一份價格紀錄（台灣價、日本價），並據此算出每款商品的歷史最低價
- 匯率：自動抓市場中間價（open.er-api.com）。臺灣銀行網站有防機器人驗證無法自動讀取，網頁上可自行填入台銀日圓即期賣出匯率，會存在瀏覽器裡

## 本機執行

```bash
node scripts/fetch.mjs   # 需要 Node 20+
npx serve docs           # 開 http://localhost:3000
```

## 說明

- 台灣價格取官網目前售價（`minPrice`，含限定價格），原價另外顯示。
- 日本價格取官網含稅售價，有限定價格時取限定價格；網頁上可切換「日本免稅（-10%）」。
- 日本官網沒有同編號商品的款式會標示「日本官網查無此款」。
