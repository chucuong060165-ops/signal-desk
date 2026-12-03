// Signal Desk bot: chạy bởi GitHub Actions, quét BTC/ETH sau mỗi nến H1 và gửi Telegram.
// Luật giống hệt trang web (đã backtest 12/2024 – 12/2026).
import fs from 'node:fs';

const API = 'https://data-api.binance.vision/api/v3/klines';
// ETH hạng A (đã backtest): vùng H4 + nến từ chối, hoặc vùng H1 + nến từ chối + thuận D1 → chốt 1.5R, gồng 3R khi BOS.
// BTC chưa đạt chuẩn ở 1–1.5R nên mặc định không gửi (đặt biến SEND_BTC=1 để nhận tín hiệu hạng C).
const SEND_BTC = process.env.SEND_BTC === '1';
function qualify(s, tf, dem, wick, dirOk, tr4, trD) {
  const dir = dem ? 'tăng' : 'giảm', opp = dem ? 'giảm' : 'tăng';
  if (s === 'ETHUSDT') { if (!(wick >= 0.5 && dirOk)) return null; if (tf === 'H4') return { g: 'A', tp: 1.5, ext: 3, why: 'vùng H4 + nến từ chối' }; if (trD === dir) return { g: 'A', tp: 1.5, ext: 3, why: 'vùng H1 + nến từ chối + thuận D1' }; return null }
  if (!SEND_BTC || !(wick >= 0.6 && dirOk) || tr4 === opp) return null; return { g: 'C', tp: 3, ext: 4, why: 'BTC hạng C, chỉ hợp gồng 3R' };
}
const CAP = +(process.env.CAPITAL || 20), RISK = +(process.env.RISK_PCT || 2), MARGIN = +(process.env.MARGIN || 3);
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
const FILE = 'signals.json';

async function kl(s, i, n = 500) {
  for (let a = 0; a < 3; a++) {
    try {
      const r = await fetch(`${API}?symbol=${s}&interval=${i}&limit=${n}`);
      if (r.ok) return (await r.json()).map(x => ({ t: x[0] / 1000, o: +x[1], h: +x[2], l: +x[3], c: +x[4], v: +x[5] }));
    } catch {}
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error(`Không tải được ${s} ${i}`);
}
function atr(c, n = 14) { const r = []; let a = 0; c.forEach((x, i) => { const tr = i ? Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)) : x.h - x.l; a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n; r.push(a) }); return r }
function pivots(c, k) { const H = [], L = []; for (let i = k; i < c.length - k; i++) { let ph = 1, pl = 1; for (let j = i - k; j <= i + k; j++) { if (c[j].h > c[i].h) ph = 0; if (c[j].l < c[i].l) pl = 0 } if (ph) H.push(c[i].h); if (pl) L.push(c[i].l) } return { H, L } }
function trend(c, k = 4) { const { H, L } = pivots(c, k); if (H.length < 2 || L.length < 2) return 'đi ngang'; const a = H.at(-1) > H.at(-2), b = L.at(-1) > L.at(-2); return a && b ? 'tăng' : !a && !b ? 'giảm' : 'đi ngang' }
function zones(c, tf) {
  const A = atr(c), out = [];
  for (let i = 20; i < c.length - 2; i++) {
    const j = i + 1, x = c[j], b = c[i]; const av = c.slice(j - 20, j).reduce((s, y) => s + y.v, 0) / 20;
    if (Math.abs(x.c - x.o) > 1.6 * A[j] && x.v > 1.5 * av) {
      const dem = x.c > x.o;
      const z = { tf, dem, top: dem ? Math.max(b.o, b.c) : b.h, bot: dem ? b.l : Math.min(b.o, b.c), t: b.t, tests: 0, dead: 0 };
      for (let k = j + 1; k < c.length - 1; k++) { const y = c[k]; if (dem ? y.c < z.bot : y.c > z.top) { z.dead = 1; break } if (dem ? y.l <= z.top : y.h >= z.bot) z.tests++ }
      if (!z.dead && z.tests <= 3) out.push(z);
    }
  }
  return out;
}
const fmt = x => x >= 1000 ? x.toFixed(1) : x.toFixed(2);
const vn = t => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');

async function tg(text) {
  if (!TG_TOKEN || !TG_CHAT) { console.log('(Chưa cài Telegram)\n' + text); return }
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }) });
  if (!r.ok) console.log('Lỗi Telegram', r.status, await r.text());
}

// Theo dõi lệnh đang chạy: báo BOS, chạm TP, chạm SL (mỗi sự kiện báo 1 lần)
async function track(s, h1) {
  for (const x of saved.filter(x => x.s === s && !x.done)) {
    const L = x.side === 'LONG';
    for (const y of h1.slice(0, -1)) {
      if (y.t < x.t) continue;
      if (!x.tpHit && (L ? y.l <= x.sl : y.h >= x.sl)) { x.done = 'SL'; await tg(`🔻 <b>${s.replace('USDT', '')} ${x.side}</b> chạm SL ${fmt(x.sl)}`); break }
      if (!x.tpHit && (L ? y.h >= x.tp1 : y.l <= x.tp1)) { x.tpHit = 1; x.tpT = y.t; await tg(`✅ <b>${s.replace('USDT', '')} ${x.side}</b> chạm TP ${fmt(x.tp1)} (${x.rr}R).${x.bos ? ' Đã có BOS: có thể gồng tiếp tới ' + fmt(x.tp2) + ', SL về entry.' : ' Chưa có BOS: nên chốt.'}`); if (!x.bos) { x.done = 'TP'; break } }
      if (!x.bos && x.swing && (L ? y.c > x.swing : y.c < x.swing)) { x.bos = 1; await tg(`📈 <b>${s.replace('USDT', '')} ${x.side}</b>: H1 phá cấu trúc (BOS) tại ${fmt(y.c)}. Cân nhắc gồng tới ${fmt(x.tp2)} và dời SL về entry ${fmt(x.entry)}.`) }
      if (x.tpHit && y.t > x.tpT && (L ? y.h >= x.tp2 : y.l <= x.tp2)) { x.done = 'TP2'; await tg(`🏁 <b>${s.replace('USDT', '')} ${x.side}</b> chạm mục tiêu gồng ${fmt(x.tp2)}`); break }
      if (x.tpHit && y.t > x.tpT && (L ? y.l <= x.entry : y.h >= x.entry)) { x.done = 'BE'; break }
    }
    if (!x.done && Date.now() / 1000 - x.t > 72 * 3600) x.done = 'hết hạn';
  }
}
const saved = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];
const eb = await kl('ETHBTC', '4h', 300).catch(() => null), ethbtc = eb ? trend(eb) : '';
let added = 0;

for (const s of ['ETHUSDT', 'BTCUSDT']) {
  const [h1, h4, d1] = await Promise.all([kl(s, '1h'), kl(s, '4h'), kl(s, '1d', 200)]);
  const A1 = atr(h1), tr4 = trend(h4), trD = trend(d1, 2), last = h1.at(-2), a = A1.at(-2);
  await track(s, h1);
  // tests đếm tới trước nến vừa đóng
  const zs = [...zones(h4.slice(0, -1), 'H4'), ...zones(h1.slice(0, -1), 'H1')].filter(z => z.tests <= 2);
  const av = h1.slice(-22, -2).reduce((x, y) => x + y.v, 0) / 20, vr = last.v / av;
  for (const z of zs) {
    const dem = z.dem, touch = dem ? (last.l <= z.top && last.c >= z.bot) : (last.h >= z.bot && last.c <= z.top);
    if (!touch) continue;
    const rg = (last.h - last.l) || 1e-9, wick = dem ? (Math.min(last.o, last.c) - last.l) / rg : (last.h - Math.max(last.o, last.c)) / rg, dirOk = dem ? last.c > last.o : last.c < last.o;
    const against = (dem && tr4 === 'giảm') || (!dem && tr4 === 'tăng'), align = (dem && tr4 === 'tăng') || (!dem && tr4 === 'giảm');
    const Q = qualify(s, z.tf, dem, wick, dirOk, tr4, trD); if (!Q) continue;
    const id = `${s}-${z.tf}-${z.t}-${last.t}`; if (saved.some(x => x.id === id)) continue;
    const entry = last.c, sl = dem ? Math.min(last.l, z.bot) - 0.2 * a : Math.max(last.h, z.top) + 0.2 * a, risk = Math.abs(entry - sl);
    if (risk < 0.15 * a) continue;
    const tp1 = dem ? entry + Q.tp * risk : entry - Q.tp * risk, tp2 = dem ? entry + Q.ext * risk : entry - Q.ext * risk;
    const pre = h1.slice(-14, -1), swing = dem ? Math.max(...pre.map(x => x.h)) : Math.min(...pre.map(x => x.l));
    const qty = (CAP * RISK / 100) / risk, val = qty * entry, lev = Math.max(1, Math.ceil(val / MARGIN)), slp = risk / entry * 100;
    const warn = [];
    if (s === 'ETHUSDT' && ethbtc && ((dem && ethbtc === 'giảm') || (!dem && ethbtc === 'tăng'))) warn.push('ETH/BTC đi ngược (BTC.D mạnh)');
    let sc = Q.g === 'A' ? 5 : 2;
    const sig = { id, s, side: dem ? 'LONG' : 'SHORT', tf: z.tf, entry, sl, tp1, tp2, g: Q.g, swing, rr: Q.tp, sc, qty, t: last.t + 3600, why: warn, oppose: warn.length > 0,
      log: `Hạng ${Q.g}: ${Q.why}.\nAnalyst: chạm vùng ${dem ? 'demand' : 'supply'} ${z.tf} ${fmt(z.bot)}–${fmt(z.top)}, râu từ chối ${(wick * 100).toFixed(0)}%, H4 ${tr4}, D1 ${trD}.\nWatcher: volume x${vr.toFixed(2)}${ethbtc && s === 'ETHUSDT' ? ', ETH/BTC ' + ethbtc : ''}.${warn.length ? ' Cảnh báo: ' + warn.join(', ') : ' Đồng ý.'}\nThư ký: chốt ${Q.tp}R, gồng ${Q.ext}R khi BOS.` };
    saved.push(sig); added++;
    await tg(`${dem ? '🟢' : '🔴'} <b>${s.replace('USDT', '')} ${sig.side}</b> · ${z.tf} · Hạng ${Q.g}
Nến H1 đóng ${vn(last.t + 3600)} (giờ VN)

Entry: <code>${fmt(entry)}</code>
SL: <code>${fmt(sl)}</code> (${slp.toFixed(2)}%)
TP: <code>${fmt(tp1)}</code> (${Q.tp}R)
Gồng khi BOS: <code>${fmt(tp2)}</code> (${Q.ext}R)
BOS = H1 đóng ${dem ? 'trên' : 'dưới'} <code>${fmt(swing)}</code>

Vốn ${CAP}U, rủi ro ${RISK}% → lệnh ≈ ${val.toFixed(0)}U
Ký quỹ ${MARGIN}U → đòn bẩy ≈ x${lev} · mất ≈ ${(CAP * RISK / 100).toFixed(2)}U nếu chạm SL
${warn.length ? '⚠️ ' + warn.join(', ') + '\n' : ''}
${Q.why} · Râu ${(wick * 100).toFixed(0)}% · H4 ${tr4} · D1 ${trD}
<i>Tín hiệu tham khảo, bạn tự quyết định vào lệnh.</i>`);
  }
}
fs.writeFileSync(FILE, JSON.stringify(saved.slice(-300), null, 1));
console.log(`Xong. Tín hiệu mới: ${added}`);
