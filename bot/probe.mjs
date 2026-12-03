// Kiểm tra một lần: từ máy chủ GitHub đọc được nguồn nào
import fs from 'node:fs';
const urls = {
  binance_spot: 'https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=5m&limit=2',
  binance_fapi_oi: 'https://fapi.binance.com/futures/data/openInterestHist?symbol=BTCUSDT&period=5m&limit=2',
  bybit_oi: 'https://api.bybit.com/v5/market/open-interest?category=linear&symbol=BTCUSDT&intervalTime=5min&limit=2',
  okx_oi: 'https://www.okx.com/api/v5/public/open-interest?instType=SWAP&instId=BTC-USDT-SWAP',
  okx_taker: 'https://www.okx.com/api/v5/rubik/stat/taker-volume?ccy=BTC&instType=CONTRACTS&period=5m',
  okx_liq: 'https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=BTC-USDT&state=filled',
  hyperliquid: 'https://api.hyperliquid.xyz/info',
  tg_coffee: 'https://t.me/s/coffeecryptonews',
  tg_watcherguru: 'https://t.me/s/WatcherGuru',
  tg_tree: 'https://t.me/s/TreeNewsFeed',
  tg_wublockchain: 'https://t.me/s/wublockchainenglish',
  tg_db: 'https://t.me/s/db_news',
  ff_calendar: 'https://nfs.faireconomy.media/ff_calendar_thisweek.json',
  rss_cointelegraph: 'https://cointelegraph.com/rss',
  rss_coindesk: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
};
const out = {};
for (const [k, u] of Object.entries(urls)) {
  const t0 = Date.now();
  try {
    const opt = k === 'hyperliquid'
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ type: 'metaAndAssetCtxs' }) }
      : { headers: { 'user-agent': 'Mozilla/5.0' } };
    const r = await fetch(u, { ...opt, signal: AbortSignal.timeout(10000) });
    const tx = await r.text();
    let extra = '';
    if (k.startsWith('tg_')) {
      const times = [...tx.matchAll(/datetime="([^"]+)"/g)].map(m => m[1]);
      extra = ` posts=${times.length} last=${times.at(-1)}`;
    }
    out[k] = `${r.status} ${Date.now() - t0}ms len=${tx.length}${extra} :: ${tx.slice(0, 160).replace(/\s+/g, ' ')}`;
  } catch (e) { out[k] = 'ERR ' + e.message; }
}
fs.writeFileSync('probe.json', JSON.stringify(out, null, 1));
console.log(out);
