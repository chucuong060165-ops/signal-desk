// Signal Desk bot: chạy bởi GitHub Actions, quét BTC/ETH sau mỗi nến H1 và gửi Telegram.
// Luật giống hệt trang web (đã backtest 12/2024 – 12/2026).
import fs from 'node:fs';
let chartPNG = null; try { ({ chartPNG } = await import('./chart.mjs')) } catch (e) { console.log('Không tải được thư viện vẽ ảnh:', e.message) }

import { ticketKb, EXPMIN, expired, checkBtn, WEB } from './hub.mjs';
const API = 'https://data-api.binance.vision/api/v3/klines';
// ETH hạng A (đã backtest): vùng H4 + nến từ chối, hoặc vùng H1 + nến từ chối + thuận D1 → chốt 1.5R, gồng 3R khi BOS.
// BTC chưa đạt chuẩn ở 1–1.5R nên mặc định không gửi (đặt biến SEND_BTC=1 để nhận tín hiệu hạng C).
const SEND_BTC = process.env.SEND_BTC === '1', SEND_SD = process.env.SEND_SD === '1';
function qualify(s, tf, dem, wick, dirOk, tr4, trD) {
  const dir = dem ? 'tăng' : 'giảm', opp = dem ? 'giảm' : 'tăng';
  if (!SEND_SD) return null;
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
const NM = s => s === 'PAXGUSDT' ? 'VÀNG' : String(s).replace('USDT', '');
const fmt = x => x >= 1000 ? x.toFixed(1) : x.toFixed(2);
const vn = t => new Date((t + 7 * 3600) * 1000).toISOString().slice(5, 16).replace('T', ' ');
const vnHM = t => new Date((t + 7 * 3600) * 1000).toISOString().slice(11, 16);

async function tg(text, kb) {
  if (!TG_TOKEN || !TG_CHAT) { console.log('(Chưa cài Telegram)\n' + text); return null }
  const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) }) });
  const j = await r.json().catch(() => ({})); if (!j.ok) console.log('Lỗi Telegram', r.status, j.description); return j.result || null;
}

// Theo dõi lệnh đang chạy: báo BOS, chạm TP, chạm SL (mỗi sự kiện báo 1 lần)
async function track(s, h1) {
  for (const x of saved.filter(x => x.s === s && !x.done && !x.kind)) {
    const L = x.side === 'LONG';
    for (const y of h1.slice(0, -1)) {
      if (y.t < x.t) continue;
      if (!x.tpHit && (L ? y.l <= x.sl : y.h >= x.sl)) { x.done = 'SL'; await tg(`🔻 <b>${NM(s)} ${x.side}</b> chạm SL ${fmt(x.sl)}`); break }
      if (!x.tpHit && (L ? y.h >= x.tp1 : y.l <= x.tp1)) { x.tpHit = 1; x.tpT = y.t; await tg(`✅ <b>${NM(s)} ${x.side}</b> chạm TP ${fmt(x.tp1)} (${x.rr}R).${x.bos ? ' Đã có BOS: có thể gồng tiếp tới ' + fmt(x.tp2) + ', SL về entry.' : ' Chưa có BOS: nên chốt.'}`); if (!x.bos) { x.done = 'TP'; break } }
      if (!x.bos && x.swing && (L ? y.c > x.swing : y.c < x.swing)) { x.bos = 1; await tg(`📈 <b>${NM(s)} ${x.side}</b>: H1 phá cấu trúc (BOS) tại ${fmt(y.c)}. Cân nhắc gồng tới ${fmt(x.tp2)} và dời SL về entry ${fmt(x.entry)}.`) }
      if (x.tpHit && y.t > x.tpT && (L ? y.h >= x.tp2 : y.l <= x.tp2)) { x.done = 'TP2'; await tg(`🏁 <b>${NM(s)} ${x.side}</b> chạm mục tiêu gồng ${fmt(x.tp2)}`); break }
      if (x.tpHit && y.t > x.tpT && (L ? y.l <= x.entry : y.h >= x.entry)) { x.done = 'BE'; break }
    }
    if (!x.done && Date.now() / 1000 - x.t > 72 * 3600) x.done = 'hết hạn';
  }
}
// ===== Chiến lược chính: PHÁ VỠ XU HƯỚNG H4 (đã backtest 10 coin, 2 năm, có phí) =====
// LONG: nến H4 đóng trên đỉnh 55 nến trước và trên EMA200. SHORT ngược lại.
// SL = 2×ATR(14) H4. Chốt nửa ở 1R, dời SL về entry, phần còn lại gồng bằng trailing 3×ATR.
function ema(v, n) { const k = 2 / (n + 1), r = []; let e = v[0]; v.forEach(x => { e = x * k + e * (1 - k); r.push(e) }); return r }
const TFSEC = { '30m': 1800, '1h': 3600, '4h': 14400, '6h': 21600, '1d': 86400 };
const TFN = { '30m': 'M30', '1h': 'H1', '4h': 'H4', '6h': 'H6', '1d': 'D1' };
const TSTAT = { '4h': '~0.6 lệnh/tuần mỗi coin, thắng ~45%, TB +0.09R', '6h': '~1.4 lệnh/tuần, thắng ~48%, TB +0.14R', '1d': '~1 lệnh/7 tuần mỗi coin, thắng ~54%, TB +0.21R' };
const TPAR = { '4h': { n: 40, k: 1.5, tr: 4 }, '6h': { n: 55, k: 2, tr: 4 }, '1d': { n: 20, k: 2, tr: 3 } };
async function trend55(s, raw, tf, ok = () => true) {
  const sec = TFSEC[tf], N = TFN[tf], P = TPAR[tf];
  const c = raw.slice(0, -1), i = c.length - 1, x = c[i], A = atr(c), e200 = ema(c.map(y => y.c), 200);
  // quản lý lệnh xu hướng đang mở: dời trailing stop sau mỗi nến H4
  for (const t of saved.filter(t => t.s === s && t.kind === 'trend' && (t.tf || 'H4') === N && !t.done)) {
    const L = t.side === 'LONG';
    for (const y of c) {
      if (y.t <= t.lastT) continue;
      if (L ? y.l <= t.stop : y.h >= t.stop) { t.done = 1; t.closeT = y.t; const u = (t.stop - t.entry) * (L ? 1 : -1) / t.risk; t.R = +(t.half ? 0.5 * Math.abs(t.tp1 - t.entry) / t.risk + 0.5 * u : u).toFixed(2); await tg(`${t.R > 0 ? '🏁' : '⏹'} ${t.side} <b>${NM(s)}</b> ${N} đóng ở ${fmt(t.stop)} · <b>${t.R >= 0 ? '+' : ''}${t.R}R</b> (≈ ${t.R >= 0 ? '+' : ''}${(t.R * RISK_U).toFixed(2)}U)`); break }
      if (!t.half && (L ? y.h >= t.tp1 : y.l <= t.tp1)) { t.half = 1; t.stop = L ? Math.max(t.stop, t.entry) : Math.min(t.stop, t.entry); await tg(`✅ ${t.side} <b>${NM(s)}</b> ${N} chạm 1R ${fmt(t.tp1)} → chốt 50%, SL về entry`) }
      t.best = L ? Math.max(t.best, y.h) : Math.min(t.best, y.l);
      const k = c.indexOf(y), ns = t.best - (L ? 1 : -1) * (t.trail || 3) * A[k], old = t.stop;
      t.stop = L ? Math.max(t.stop, ns) : Math.min(t.stop, ns); t.lastT = y.t;
      const lock = (t.stop - t.entry) * (L ? 1 : -1) / t.risk; if (t.half && lock - (t.lockR || 0) >= 0.5) { t.lockR = +lock.toFixed(1); await tg(`🔼 ${t.side} <b>${NM(s)}</b> ${N}: dời SL → <code>${fmt(t.stop)}</code> · khoá +${lock.toFixed(1)}R`) }
    }
  }
  if (saved.some(t => t.s === s && t.kind === 'trend' && (t.tf || 'H4') === N && !t.done)) return;
  if (saved.some(t => t.s === s && t.kind === 'trend' && (t.tf || 'H4') === N && x.t - t.t < 6 * sec)) return;
  let hi = -1e18, lo = 1e18; for (let q = i - P.n; q < i; q++) { hi = Math.max(hi, c[q].h); lo = Math.min(lo, c[q].l) }
  const d = x.c > hi && x.c > e200[i] ? 1 : x.c < lo && x.c < e200[i] ? -1 : 0;
  if (!d || !ok(d)) {
    // ⏳ BÁO TRƯỚC: nến đang chạy tiến sát mốc phá vỡ → lần đóng nến tới có thể ra phiếu lệnh
    const f = raw.at(-1), left = f.t + sec - Date.now() / 1000;
    let h2 = -1e18, l2 = 1e18; for (let q = i - P.n + 1; q <= i; q++) { h2 = Math.max(h2, c[q].h); l2 = Math.min(l2, c[q].l) }
    for (const dd of [1, -1]) {
      const lv = dd > 0 ? h2 : l2, gap = (lv - f.c) * dd / A[i];
      if (gap > 0.35 || gap < -1.5 || left < 300) continue;
      if (dd > 0 ? f.c < e200[i] : f.c > e200[i]) continue;
      if (!ok(dd)) continue;
      const b = BIAS[s] || {}; if ((b.D1 || 0) * dd < 0 && (b.H4 || 0) * dd < 0) continue;
      if (sec >= 14400 && left > sec * 0.6) continue;
      if (saved.some(t => t.s === s && t.kind && !t.done && !t.demo && (t.side === 'LONG') === (dd > 0))) continue;
      const key = `${s}-${tf}-${f.t}-${dd}`; if (PRE[key]) continue; PRE[key] = Date.now();
      await tg(`⏳ <b>Sắp có setup</b> · ${dd > 0 ? 'LONG' : 'SHORT'} <b>${NM(s)}</b> ${N} (xu hướng)
Nếu nến ${N} đóng lúc <b>${vnHM(f.t + sec)}</b> ${dd > 0 ? 'trên' : 'dưới'} <code>${fmt(lv)}</code> → bot gửi phiếu lệnh để bạn duyệt.
Giá hiện tại <code>${fmt(f.c)}</code> · ${gap > 0 ? 'còn cách mốc ' + fmt(Math.abs(lv - f.c)) : 'đã vượt mốc, chờ nến đóng'}
SL dự kiến ~${fmt(P.k * A[i])} giá (${(P.k * A[i] / f.c * 100).toFixed(2)}%)`, [[{ text: '🔍 Xem chart trên web', url: `${WEB}?s=${s}&tf=${tf}` }]]);
    }
    return;
  }
  const TP1R = +(process.env.TP1_R || 1), entry = x.c, risk = P.k * A[i], sl = entry - d * risk, tp1 = entry + d * TP1R * risk;
  const qty = (CAP * RISK / 100) / risk, val = qty * entry, lev = Math.max(1, Math.ceil(val / MARGIN));
  const id = `${s}-trend-${tf}-${x.t}`; if (saved.some(t => t.id === id)) return;
  saved.push({ id, kind: 'trend', g: 'T', s, side: d > 0 ? 'LONG' : 'SHORT', tf: N, entry, sl, tp1, tp2: entry + d * 3 * risk, rr: 1, sc: 4, qty, t: x.t + sec, lastT: x.t, stop: sl, best: entry, risk, trail: P.tr, lvl: d > 0 ? hi : lo, n: P.n, ema: e200[i], atr: A[i], why: [], oppose: false,
    log: `Nến ${N} đóng ${d > 0 ? 'trên đỉnh' : 'dưới đáy'} ${P.n} nến (${fmt(d > 0 ? hi : lo)}), ${d > 0 ? 'trên' : 'dưới'} EMA200. SL ${P.k}×ATR, chốt 50% ở 1R, gồng trailing ${P.tr}×ATR.` });
  await tgChart(c, { sym: s, entry, sl, tp1, tp2: entry + d * 3 * risk, d, zone: [d > 0 ? hi : lo, d > 0 ? hi : lo], title: `${s} · ${N} · ${d > 0 ? 'LONG' : 'SHORT'}`, sub: 'Phá vỡ xu hướng 55 nến + EMA200' }, `🚀 <b>${NM(s)} ${d > 0 ? 'LONG' : 'SHORT'}</b> · Phá vỡ xu hướng ${N}
Nến ${N} đóng ${vn(x.t + sec)} (giờ VN)

Entry: <code>${fmt(entry)}</code>
SL: <code>${fmt(sl)}</code> (${(risk / entry * 100).toFixed(2)}%)
Chốt 50%: <code>${fmt(tp1)}</code> (${TP1R}R) rồi dời SL về entry
Phần còn lại: gồng, bot nhắn mỗi lần dời trailing stop

<i>${s === 'PAXGUSDT' ? 'Backtest vàng 2020–2026 khung D1: ~1 lệnh/9 tuần, thắng ~69%, TB +0.68R/lệnh' : `Backtest 7 năm BTC+ETH khung ${N}: ${TSTAT[tf]}/lệnh`}. Tham khảo, bạn tự quyết.</i>`);
}
// ===== Chiến lược SMC: QUÉT THANH KHOẢN + CHoCH trên H1 (đã backtest 10 coin, 2 năm, có phí) =====
// LONG: trong 12 nến gần nhất giá quét thủng đáy swing H1, rồi nến H1 vừa đóng vượt đỉnh swing ngay trước cú quét (CHoCH).
// SL dưới đáy vừa quét (−0.2 ATR). Chốt 50% ở 1R, dời SL về entry, phần còn lại giữ tối đa 72 giờ.
function swingsH1(c) { const S = []; for (let p = 3; p < c.length - 3; p++) { let ph = 1, pl = 1; for (let j = p - 3; j <= p + 3; j++) { if (c[j].h > c[p].h) ph = 0; if (c[j].l < c[p].l) pl = 0 } if (ph) S.push({ hi: 1, p: c[p].h, i: p }); if (pl) S.push({ hi: 0, p: c[p].l, i: p }) } return S }
async function smc(s, raw, tf, ok = () => true, grade = () => '') {
  const sec = TFSEC[tf], N = TFN[tf];
  const c = raw.slice(0, -1), k = c.length - 1, x = c[k], A = atr(c), a = A[k];
  for (const t of saved.filter(t => t.s === s && t.kind === 'smc' && (t.tf || 'H1') === N && !t.done)) {
    const L = t.side === 'LONG';
    for (const y of c) {
      if (y.t <= t.lastT) continue; t.lastT = y.t;
      if (L ? y.l <= t.stop : y.h >= t.stop) { t.done = 1; t.closeT = y.t; t.R = t.half ? 0.5 : -1; await tg(`⏹ <b>${NM(s)} ${t.side}</b> (SMC ${N}) · <b>${t.R > 0 ? '+' : ''}${t.R}R</b> ${t.half ? 'về entry sau khi đã chốt 50%' : 'chạm SL ' + fmt(t.stop)}`); break }
      if (!t.half && (L ? y.h >= t.tp1 : y.l <= t.tp1)) { t.half = 1; t.stop = t.entry; await tg(`✅ <b>${NM(s)} ${t.side}</b> (SMC) chạm 1R ${fmt(t.tp1)}: chốt 50%, dời SL về entry ${fmt(t.entry)}. Phần còn lại giữ tối đa tới ${vn(t.t + 72 * 3600)}.`) }
      if (y.t + sec - t.t >= 72 * 3600) { t.done = 1; t.closeT = y.t; const rk = Math.abs(t.entry - t.sl), u = (y.c - t.entry) * (L ? 1 : -1) / rk; t.R = +(t.half ? 0.5 + 0.5 * Math.max(0, u) : u).toFixed(2); await tg(`⌛ <b>${NM(s)} ${t.side}</b> (SMC) hết 72 giờ: đóng phần còn lại ở khoảng ${fmt(y.c)}.`); break }
    }
  }
  if (saved.some(t => t.s === s && t.kind === 'smc' && (t.tf || 'H1') === N && !t.done)) return;
  const S = swingsH1(c).filter(z => z.i + 3 <= k);
  for (const d of [1, -1]) {
    const last = S.filter(z => z.hi === (d > 0 ? 0 : 1) && z.i < k - 1).at(-1); if (!last) continue;
    let swept = -1, ext = d > 0 ? 1e18 : -1e18;
    for (let q = k - 12; q < k; q++) { if (q <= last.i) continue; if (d > 0 ? c[q].l < last.p : c[q].h > last.p) { swept = q; ext = d > 0 ? Math.min(ext, c[q].l) : Math.max(ext, c[q].h) } }
    if (swept < 0) continue;
    const lh = S.filter(z => z.hi === (d > 0 ? 1 : 0) && z.i < swept).at(-1); if (!lh) continue;
    if (!(d > 0 ? x.c > lh.p && c[k - 1].c <= lh.p : x.c < lh.p && c[k - 1].c >= lh.p)) continue;
    if (!ok(d)) continue;
    const gq = grade(d);
    const entry = x.c, sl = ext - d * 0.2 * a, risk = Math.abs(entry - sl); if (risk < 0.3 * a || risk > 6 * a) continue;
    const id = `${s}-smc-${tf}-${x.t}`; if (saved.some(t => t.id === id)) continue;
    const tp1 = entry + d * risk, qty = (CAP * RISK / 100) / risk, val = qty * entry, lev = Math.max(1, Math.ceil(val / MARGIN));
    saved.push({ id, kind: 'smc', g: 'SMC', s, side: d > 0 ? 'LONG' : 'SHORT', tf: N, entry, sl, tp1, tp2: entry + d * 2 * risk, rr: 1, sc: gq === 'A' ? 5 : 4, qty, t: x.t + sec, why: gq === 'A' ? ['Thuận cả H4 và D1'] : [], lastT: x.t, stop: sl, oppose: false, zone: [ext, last.p], lvl: lh.p, atr: a,
      log: `SMC ${N}: giá quét ${d > 0 ? 'đáy' : 'đỉnh'} swing ${fmt(last.p)} (xuống tới ${fmt(ext)}), rồi ${N} đóng ${d > 0 ? 'vượt đỉnh' : 'thủng đáy'} swing ${fmt(lh.p)} = CHoCH. SL ngoài điểm quét. Chốt 50% ở 1R, SL về entry, giữ phần còn lại tối đa 72h.` });
    await tgChart(c, { sym: s, grade: gq === 'A' ? 'A' : 'B', entry, sl, tp1, tp2: entry + d * 2 * risk, d, zone: [ext, last.p], title: `${s} · ${N} · ${d > 0 ? 'LONG' : 'SHORT'}`, sub: 'SMC: quét thanh khoản + CHoCH' + (gq === 'A' ? ' · thuận H4 + D1' : '') }, `🎯 <b>${NM(s)} ${d > 0 ? 'LONG' : 'SHORT'}</b> · SMC quét thanh khoản + CHoCH (${N})${gq === 'A' ? ' · ⭐ thuận H4 + D1' : ''}
Nến ${N} đóng ${vn(x.t + sec)} (giờ VN)

Entry: <code>${fmt(entry)}</code>
SL: <code>${fmt(sl)}</code> (${(risk / entry * 100).toFixed(2)}%) — dưới điểm quét ${fmt(ext)}
Chốt 50%: <code>${fmt(tp1)}</code> (1R), dời SL về entry
Phần còn lại: giữ tối đa 72 giờ

<i>Backtest 2 năm BTC+ETH: ${tf === '30m' ? 'M30 thuận H4 ~1.6 lệnh/tuần, thắng ~52%, TB +0.08R' : gq === 'A' ? 'H1 thuận H4+D1 (7 năm): BTC thắng ~57% TB +0.27R, ETH ~50% +0.13R' : 'H1 (7 năm): thắng ~52%, TB +0.09R'}/lệnh. Tham khảo, bạn tự quyết.</i>`);
    break;
  }
}
// Gửi lệnh kèm ảnh chart (hộp SL/TP) + lý do; lỗi ảnh thì gửi chữ
const escH = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const SLCAP = { BTCUSDT: +(process.env.SL_CAP_BTC || 800), ETHUSDT: +(process.env.SL_CAP_ETH || 30), PAXGUSDT: +(process.env.SL_CAP_GOLD || 50) };
function capNote(s, entry, sl) {
  // Cách đánh cố định của bạn: 2–3U × x100, ký quỹ chéo. Chỉ báo số U mất khi chạm SL, không gợi ý đổi.
  const LEV = +(process.env.LEV || 100), risk = Math.abs(entry - sl), pct = risk / entry;
  const fit = risk <= SLCAP[s] ? `✅ SL ${fmt(risk)} giá (giới hạn ${SLCAP[s]})` : `⚠️ SL ${fmt(risk)} giá, rộng hơn giới hạn ${SLCAP[s]}`;
  const loss = m => (m * LEV * (pct + 0.001)).toFixed(1);
  return `\n${fit}\nChạm SL mất ≈ <b>${loss(2)}U</b> (2U × x${LEV}) · <b>${loss(3)}U</b> (3U × x${LEV})`;
}
// ===== Thẩm định rủi ro mỗi lệnh: VÀO ĐỦ / VÀO ½ / BỎ =====
// Dựa trên các kiểm định: thuận D1+H4 tốt hơn hẳn (SMC 60% vs 54%, Jos: thuận 8/14 vs ngược 3/11);
// không mở 2 lệnh cùng hướng trên 1 coin (rủi ro dồn); tránh 60 phút quanh tin đỏ Mỹ.
const BIAS = {}; let REDNEWS = [];
const arrow = v => v > 0 ? '↑' : v < 0 ? '↓' : '→';
function assess(o, newT) {
  const b = BIAS[o.sym] || {}, d = o.d, al = ['W1', 'D1', 'H4'].map(k => (b[k] || 0) * d);
  const nAgainst = al.filter(v => v < 0).length, dAligned = al[1] > 0 && al[2] > 0;
  const same = saved.filter(t => t !== newT && t.s === o.sym && t.kind && !t.done && !t.demo && (t.kind !== 'dow' || t.filled) && (t.side === 'LONG') === (d > 0));
  const nowMs = Date.now(), news = REDNEWS.filter(e => e.ms > nowMs - 30 * 60e3 && e.ms < nowMs + 60 * 60e3);
  const why = []; let verdict = 'VÀO ĐỦ', icon = '🟢';
  if (al[1] < 0 && al[2] < 0) { verdict = 'BỎ'; icon = '⛔'; why.push(`D1 và H4 đều đang ${d > 0 ? 'giảm' : 'tăng'} — chưa có tín hiệu ${d > 0 ? 'hồi phục' : 'đảo chiều'} (backtest 7 năm: lệnh kiểu này lỗ)`) }
  else if (nAgainst === 3 && o.grade !== 'C') { verdict = 'BỎ'; icon = '⛔'; why.push('ngược cả W1, D1, H4') }
  else if (nAgainst === 3) { verdict = 'VÀO ½'; icon = '🟡'; why.push('ngược cả W1, D1, H4 — chỉ chấp nhận vì đã có nến H4 xác nhận quét') }
  else if (!dAligned) { verdict = 'VÀO ½'; icon = '🟡'; why.push(`không thuận cả D1 và H4`) }
  if (o.grade === 'C' && verdict === 'VÀO ĐỦ') { verdict = 'VÀO ½'; icon = '🟡'; why.push('setup hạng C (kỳ vọng ≈ hòa)') }
  if (same.length) { verdict = 'BỎ'; icon = '⛔'; why.push(`đã có lệnh ${d > 0 ? 'LONG' : 'SHORT'} ${NM(o.sym)} đang chạy (${same.map(t => t.kind + ' ' + (t.tf || '')).join(', ')}) — không dồn rủi ro`) }
  if (news.length) { verdict = 'BỎ'; icon = '⛔'; why.push(`tin đỏ ${news.map(e => e.title + ' ' + vn(e.ms / 1000).slice(6)).join(', ')} trong vòng 60 phút`) }
  if (newT) newT.verdict = verdict + (why.length ? ' — ' + why.join('; ') : '');
  return `\n\n🧭 Xu hướng: W1 ${arrow(b.W1)} · D1 ${arrow(b.D1)} · H4 ${arrow(b.H4)}\n${icon} <b>Thẩm định: ${verdict}</b>${why.length ? ' — ' + why.join('; ') : ' — thuận D1 + H4, không trùng lệnh, không có tin đỏ'}`;
}
// ===== Phiếu lệnh gọn kiểu sàn: ký quỹ tự tính để chạm SL chỉ mất RISK_U =====
const RISK_U = +(process.env.RISK_U || 2), KNAME = { trend: 'Xu hướng', smc: 'SMC', dow: 'Dow + S/D', sweep: 'Quét mốc', td: 'Top-down M15' };
function sizing(o, half) {
  const slPct = Math.abs(o.entry - o.sl) / o.entry, LEV = +(process.env.LEV || 100), risk = half ? RISK_U / 2 : RISK_U;
  const MU = +(process.env.MARGIN_U || 0);
  if (MU) { const notional = MU * LEV; return { slPct, LEV, risk: +(notional * (slPct + 0.001)).toFixed(2), notional, margin: MU } }
  const notional = risk / (slPct + 0.001); return { slPct, LEV, risk, notional, margin: notional / LEV };
}
async function tgChart(c, o, text) {
  const t = saved.at(-1);
  if (process.env.SL_FILTER === '1' && Math.abs(o.entry - o.sl) > SLCAP[o.sym]) { if (t) t.wide = 1; return }
  const asTxt = assess(o, t), v = t?.verdict || '';
  if (v.startsWith('BỎ')) return tg(`⛔ ${o.d > 0 ? 'LONG' : 'SHORT'} <b>${NM(o.sym)}</b> · ${t ? (t.tf || '') + ' ' + (KNAME[t.kind] || '') : ''} — bỏ: ${escH(v.split(' — ').slice(1).join('; '))}`);
  const b = BIAS[o.sym] || {}, ar = x => x > 0 ? '↑' : x < 0 ? '↓' : '→', half = v.startsWith('VÀO ½'), z = sizing(o, half);
  const icon = v.startsWith('VÀO ĐỦ') ? '🟢' : '🟡', tp2 = t?.kind === 'trend' ? 'trailing' : fmt(o.tp2);
  const why = (t?.log || '').split(/(?<=\.)\s/)[0].slice(0, 140);
  const cap = `${o.d > 0 ? '🟢 <b>LONG</b>' : '🔴 <b>SHORT</b>'} <b>${NM(o.sym)}</b> · ${t ? (t.tf || '') + ' ' + (KNAME[t.kind] || '') : ''}
${icon} <b>${v.split(' — ')[0]}</b> · W1${ar(b.W1)} D1${ar(b.D1)} H4${ar(b.H4)}${half ? '\n<i>' + escH(v.split(' — ').slice(1).join('; ')) + '</i>' : ''}
<code>Vào  ${fmt(o.entry)}${t?.kind === 'dow' ? ' (chờ)' : ''}
SL   ${fmt(o.sl)}  ${(z.slPct * 100).toFixed(2)}%
TP1  ${fmt(o.tp1)}  chốt 50%
TP2  ${tp2}</code>
💰 Ký quỹ <b>${z.margin.toFixed(2)}U × x${z.LEV}</b> → chạm SL mất ${z.risk}U${z.risk > +(process.env.MAX_LOSS_U || 2.5) ? ' ⚠️ <i>vượt giới hạn, bot sàn sẽ bỏ</i>' : ''}
📌 ${escH(why)}
⏳ ${t && expired(t) ? '<i>Phát hiện trễ (nến đóng đã lâu) — chỉ để tham khảo, không duyệt</i>' : t?.kind === 'dow' ? 'Duyệt trước khi giá về vùng (lệnh chờ)' : `Duyệt trước <b>${vnHM(t.t + (EXPMIN[t.tf] || 60) * 60)}</b> — bấm 🔍 xem chart rồi quyết`}`;
  const kb = !t ? null : expired(t) ? (t.expN = 1, [checkBtn(t.id)]) : ticketKb(t.id);
  if (!chartPNG || !TG_TOKEN || !TG_CHAT) { const m = await tg(cap, kb); if (t && m) t.msg = m.message_id; return }
  try {
    const png = chartPNG(c, o), fd = new FormData();
    fd.append('chat_id', TG_CHAT); fd.append('parse_mode', 'HTML'); fd.append('caption', cap.slice(0, 1020));
    if (kb) fd.append('reply_markup', JSON.stringify({ inline_keyboard: kb }));
    fd.append('photo', new Blob([png], { type: 'image/png' }), 'lenh.png');
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
    const j = await r.json(); if (!j.ok) throw new Error(j.description);
    if (t) t.msg = j.result.message_id;
  } catch (e) { console.log('Gửi ảnh lỗi, gửi chữ:', e.message); const m = await tg(cap, kb); if (t && m) t.msg = m.message_id }
}
// ===== Chiến lược Dow + Supply/Demand (đã backtest 7 năm 2019–2026, BTC+ETH) =====
// H4 xu hướng Dow (đỉnh sau cao hơn, đáy sau cao hơn). Khi H4 đóng phá đỉnh swing (BOS) => vùng demand = 50% của nhịp từ đáy (HL) lên đỉnh.
// Đặt LỆNH CHỜ ở mép trên vùng, SL dưới đáy HL − 0.3 ATR, TP 3R. Lệnh chờ hết hạn sau 5 ngày hoặc khi H1 đóng thủng đáy.
async function dowSD(s, h4, h1) {
  const c = h4.slice(0, -1), A = atr(c), k = c.length - 1, x = c[k], K = 5, H = [], L = [];
  for (let p = K; p <= k - K; p++) { let ph = 1, pl = 1; for (let j = p - K; j <= p + K; j++) { if (c[j].h > c[p].h) ph = 0; if (c[j].l < c[p].l) pl = 0 } if (ph) H.push({ p: c[p].h, i: p }); if (pl) L.push({ p: c[p].l, i: p }) }
  // quản lý lệnh chờ / lệnh đang chạy trên H1
  const b1 = h1.slice(0, -1);
  for (const t of saved.filter(t => t.s === s && t.kind === 'dow' && !t.done)) {
    const Lg = t.side === 'LONG';
    for (const y of b1) {
      if (y.t + 3600 <= t.t || y.t <= (t.lastT || 0)) continue; t.lastT = y.t;
      if (!t.filled) {
        if (Lg ? y.c < t.zbot : y.c > t.ztop) { t.done = 1; t.R = 0; await tg(`❎ <b>${NM(s)} ${t.side}</b> (Dow+S/D H4): huỷ lệnh chờ, giá đóng thủng vùng trước khi khớp.`); break }
        if (y.t + 3600 - t.t > 120 * 3600) { t.done = 1; t.R = 0; await tg(`❎ <b>${NM(s)} ${t.side}</b> (Dow+S/D H4): huỷ lệnh chờ sau 5 ngày không khớp.`); break }
        if (Lg ? y.l <= t.entry : y.h >= t.entry) { t.filled = 1; t.fillT = y.t; await tg(`📥 <b>${NM(s)} ${t.side}</b> (Dow+S/D H4): lệnh chờ đã khớp tại ${fmt(t.entry)}. SL ${fmt(t.sl)}, TP ${fmt(t.tp1)}.`) } else continue
      }
      if (Lg ? y.l <= t.sl : y.h >= t.sl) { t.done = 1; t.closeT = y.t; t.R = -1; await tg(`⏹ <b>${NM(s)} ${t.side}</b> (Dow+S/D H4) chạm SL · <b>−1R</b>`); break }
      if (Lg ? y.h >= t.tp1 : y.l <= t.tp1) { t.done = 1; t.closeT = y.t; t.R = 3; await tg(`🏁 <b>${NM(s)} ${t.side}</b> (Dow+S/D H4) chạm TP · <b>+3R</b>`); break }
      if (y.t - t.fillT > 120 * 3600) { t.done = 1; t.closeT = y.t; t.R = +((y.c - t.entry) * (Lg ? 1 : -1) / Math.abs(t.entry - t.sl)).toFixed(2); await tg(`⌛ <b>${NM(s)} ${t.side}</b> (Dow+S/D H4) hết 5 ngày, đóng ở ${fmt(y.c)} · ${t.R}R`); break }
    }
  }
  if (H.length < 2 || L.length < 2) return;
  const hh = H.at(-1), hp = H.at(-2), ll = L.at(-1), lp = L.at(-2);
  for (const d of [1, -1]) {
    const trendOk = d > 0 ? hh.p > hp.p && ll.p > lp.p : hh.p < hp.p && ll.p < lp.p;
    const bos = d > 0 ? x.c > hh.p && c[k - 1].c <= hh.p && ll.i > hh.i : x.c < ll.p && c[k - 1].c >= ll.p && hh.i > ll.i;
    if (!trendOk || !bos) continue;
    const id = `${s}-dow-${d > 0 ? ll.i : hh.i}-${c[d > 0 ? ll.i : hh.i].t}`; if (saved.some(t => t.id === id)) continue;
    const zbot = d > 0 ? ll.p : hh.p - (hh.p - ll.p) * 0.5, ztop = d > 0 ? ll.p + (hh.p - ll.p) * 0.5 : hh.p;
    const entry = d > 0 ? ztop : zbot, sl = d > 0 ? ll.p - 0.3 * A[k] : hh.p + 0.3 * A[k], risk = Math.abs(entry - sl), tp1 = entry + d * 3 * risk;
    const qty = (CAP * RISK / 100) / risk, val = qty * entry, lev = Math.max(1, Math.ceil(val / MARGIN));
    saved.push({ id, kind: 'dow', g: 'DOW', s, side: d > 0 ? 'LONG' : 'SHORT', tf: 'H4', entry, sl, tp1, tp2: tp1, rr: 3, sc: 4, qty, t: x.t + 14400, zbot, ztop, zone: [zbot, ztop], lvl: d > 0 ? hh.p : ll.p, atr: A[k], filled: 0, why: [], oppose: false,
      log: `Dow: H4 ${d > 0 ? 'đỉnh sau cao hơn, đáy sau cao hơn' : 'đỉnh sau thấp hơn, đáy sau thấp hơn'}, vừa đóng ${d > 0 ? 'phá đỉnh' : 'thủng đáy'} swing ${fmt(d > 0 ? hh.p : ll.p)} (BOS). Vùng ${d > 0 ? 'demand' : 'supply'} = 50% nhịp ${d > 0 ? 'từ đáy ' + fmt(ll.p) : 'từ đỉnh ' + fmt(hh.p)}. Đặt lệnh chờ, SL ngoài ${d > 0 ? 'đáy' : 'đỉnh'} swing, TP 3R.` });
    await tgChart(c, { sym: s, entry, sl, tp1, tp2: tp1, d, zone: [zbot, ztop], title: `${s} · H4 · LỆNH CHỜ ${d > 0 ? 'LONG' : 'SHORT'}`, sub: 'Dow + Supply/Demand (BOS → hồi về vùng)' }, `📐 <b>${NM(s)} LỆNH CHỜ ${d > 0 ? 'LONG' : 'SHORT'}</b> · Dow + Supply/Demand H4
Nến H4 đóng ${vn(x.t + 14400)} (giờ VN)

Entry (lệnh chờ): <code>${fmt(entry)}</code>
SL: <code>${fmt(sl)}</code> (${(risk / entry * 100).toFixed(2)}%)
TP: <code>${fmt(tp1)}</code> (3R)
Vùng ${d > 0 ? 'demand' : 'supply'}: ${fmt(zbot)} – ${fmt(ztop)} · hết hạn sau 5 ngày nếu không khớp

<i>Backtest 7 năm BTC+ETH: ~0.4 lệnh/tuần, thắng ~38%, TB +0.16R/lệnh, có lời 7/8 năm. Tham khảo, bạn tự quyết.</i>`);
  }
}
// ===== Quét đáy/đỉnh TUẦN hoặc NGÀY rồi nến H4 đóng lại (hạng C) =====
// Kiểm định 7 năm: vào khi H4 đóng lại sau khi quét mốc tuần: thắng ~52%, kỳ vọng ≈ hòa (short 58%, long 47%).
// Vì vậy chỉ là hạng C: tối đa ½ rủi ro. Lệnh chờ mù ở mốc tuần thua nhiều hơn (38%) nên bot không bao giờ đặt chờ mù.
async function sweepHTF(s, h4, d1, w1) {
  const c = h4.slice(0, -1), k = c.length - 1, x = c[k], cd = d1.slice(0, -1), AD = atr(cd).at(-1);
  // quản lý lệnh đang chạy
  for (const t of saved.filter(t => t.s === s && t.kind === 'sweep' && !t.done)) {
    const L = t.side === 'LONG';
    for (const y of c) {
      if (y.t <= t.lastT) continue; t.lastT = y.t;
      if (L ? y.l <= t.stop : y.h >= t.stop) { t.done = 1; t.closeT = y.t; t.R = t.half ? 0.5 : -1; await tg(`⏹ <b>${NM(s)} ${t.side}</b> (quét ${t.lvlName}) · <b>${t.R > 0 ? '+' : ''}${t.R}R</b>`); break }
      if (!t.half && (L ? y.h >= t.tp1 : y.l <= t.tp1)) { t.half = 1; t.stop = t.entry; await tg(`✅ <b>${NM(s)} ${t.side}</b> (quét ${t.lvlName}) chạm 1R ${fmt(t.tp1)}: chốt 50%, SL về entry.`) }
      if (t.half && (L ? y.h >= t.tp2 : y.l <= t.tp2)) { t.done = 1; t.closeT = y.t; t.R = 2; await tg(`🏁 <b>${NM(s)} ${t.side}</b> (quét ${t.lvlName}) chạm 3R ${fmt(t.tp2)} · <b>+2R</b>`); break }
      if (y.t - t.t > 15 * 86400) { t.done = 1; t.closeT = y.t; const u = (y.c - t.entry) * (L ? 1 : -1) / t.risk; t.R = +(t.half ? 0.5 + 0.5 * u : u).toFixed(2); await tg(`⌛ <b>${NM(s)} ${t.side}</b> (quét ${t.lvlName}) hết 15 ngày, đóng ${fmt(y.c)} · ${t.R}R`); break }
    }
  }
  if (process.env.SEND_SWEEP !== '1') return; // tắt: backtest 7 năm BTC -0.05R, ETH -0.11R, vàng -0.27R/lệnh
  const lv = [];
  const piv = (arr, K, name) => { for (let i = K; i < arr.length - K; i++) { let h = 1, l = 1; for (let j = i - K; j <= i + K; j++) { if (arr[j].h > arr[i].h) h = 0; if (arr[j].l < arr[i].l) l = 0 } if (l) lv.push({ p: arr[i].l, d: 1, name, t: arr[i].t }); if (h) lv.push({ p: arr[i].h, d: -1, name, t: arr[i].t }) } };
  if (w1) piv(w1.slice(-80), 2, 'đáy/đỉnh tuần'); piv(cd.slice(-120), 3, 'đáy/đỉnh ngày');
  const win = c.slice(-6);
  for (const z of lv) {
    const d = z.d;
    // mốc phải còn nguyên trước 6 nến H4 này (chưa bị đóng thủng trước đó)
    const before = c.filter(y => y.t > z.t && y.t < win[0].t);
    if (before.some(y => d > 0 ? y.c < z.p : y.c > z.p)) continue;
    const swept = win.some(y => d > 0 ? y.l < z.p : y.h > z.p), back = d > 0 ? x.c > z.p : x.c < z.p;
    const outside = win.filter(y => d > 0 ? y.c < z.p : y.c > z.p).length;
    if (!swept || !back || outside > 2) continue;
    const id = `${s}-sweep-${z.t}-${d}`; if (saved.some(t => t.id === id)) continue;
    // 1 cú quét chỉ ra 1 lệnh: bỏ nếu đã có lệnh quét cùng coin, cùng hướng trong 24h (mốc tuần và mốc ngày gần nhau)
    if (saved.some(t => t.kind === 'sweep' && t.s === s && (t.side === 'LONG') === (d > 0) && x.t + 14400 - t.t < 86400)) continue;
    const ext = d > 0 ? Math.min(...win.map(y => y.l)) : Math.max(...win.map(y => y.h));
    const entry = x.c, sl = ext - d * 0.2 * AD, risk = Math.abs(entry - sl); if (risk / entry < 0.004 || risk / entry > 0.06) continue;
    const tp1 = entry + d * risk, tp2 = entry + d * 3 * risk;
    const nm = z.name.split('/')[d > 0 ? 0 : 1].replace('đáy', 'đáy').trim();
    saved.push({ id, kind: 'sweep', g: 'C', s, side: d > 0 ? 'LONG' : 'SHORT', tf: 'H4', entry, sl, tp1, tp2, rr: 1, sc: 2, qty: (CAP * RISK / 200) / risk, t: x.t + 14400, lastT: x.t, stop: sl, risk, lvlName: `${d > 0 ? 'đáy' : 'đỉnh'} ${z.name.includes('tuần') ? 'tuần' : 'ngày'} ${fmt(z.p)}`, why: [], oppose: false,
      log: `Giá quét ${d > 0 ? 'thủng đáy' : 'vượt đỉnh'} ${z.name.includes('tuần') ? 'TUẦN' : 'NGÀY'} ${fmt(z.p)} (râu tới ${fmt(ext)}) rồi nến H4 đóng ${d > 0 ? 'lại trên' : 'lại dưới'} mốc = quét thanh khoản. Không đặt chờ mù ở mốc (7 năm: thắng 38%), chỉ vào sau khi H4 xác nhận. SL ngoài râu 0.2 ATR ngày. Chốt 50% ở 1R, SL về entry, phần còn lại 3R.` });
    await tgChart(c, { sym: s, grade: 'C', entry, sl, tp1, tp2, d, zone: [ext, z.p], title: `${s} · H4 · ${d > 0 ? 'LONG' : 'SHORT'} sau quét`, sub: `Quét ${z.name.includes('tuần') ? 'mốc TUẦN' : 'mốc NGÀY'} + H4 đóng lại` }, `🪤 <b>${NM(s)} ${d > 0 ? 'LONG' : 'SHORT'}</b> · Quét ${d > 0 ? 'đáy' : 'đỉnh'} ${z.name.includes('tuần') ? 'tuần' : 'ngày'} + H4 xác nhận (hạng C)
Nến H4 đóng ${vn(x.t + 14400)} (giờ VN)

Entry: <code>${fmt(entry)}</code>
SL: <code>${fmt(sl)}</code> (${(risk / entry * 100).toFixed(2)}%) — ngoài râu ${fmt(ext)}
Chốt 50%: <code>${fmt(tp1)}</code> (1R), SL về entry · Phần còn lại: <code>${fmt(tp2)}</code> (3R)

<i>7 năm BTC+ETH: thắng ~52% (short ~58%, long ~47%), kỳ vọng ≈ hòa → tối đa ½ rủi ro. Tham khảo, bạn tự quyết.</i>`);
    break;
  }
}
const saved = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];
const PRE = (() => { try { const p = JSON.parse(fs.readFileSync('pre-state.json', 'utf8')); for (const k in p) if (Date.now() - p[k] > 3 * 86400e3) delete p[k]; return p } catch { return {} } })();
// lệnh có SL rộng hơn giới hạn (kể cả lệnh cũ) không tính vào thống kê "lệnh nên vào"
for (const t of saved) if (t.kind && !t.demo && !t.wide && Math.abs(t.entry - t.sl) > SLCAP[t.s]) t.wide = 1;
const eb = await kl('ETHBTC', '4h', 300).catch(() => null), ethbtc = eb ? trend(eb) : '';
let added = 0;
try { const j = await (await fetch('https://nfs.faireconomy.media/ff_calendar_thisweek.json', { signal: AbortSignal.timeout(8000) })).json(); REDNEWS = j.filter(e => e.country === 'USD' && e.impact === 'High').map(e => ({ title: e.title, ms: Date.parse(e.date) })) } catch { }

const STATUS = { updated: Date.now() / 1000, coins: {} };
// VÀNG (PAXG ≈ XAU): backtest 2020–2026 chỉ xu hướng D1 có lời (+0.68R/lệnh, 5/6 năm); SMC, Dow, xu hướng H4, quét mốc đều lỗ → chỉ chạy xu hướng D1
try {
  const s = 'PAXGUSDT', [h4, d1] = await Promise.all([kl(s, '4h'), kl(s, '1d', 300)]), w1 = await kl(s, '1w', 120);
  const c4 = h4.slice(0, -1), cD = d1.slice(0, -1), cW = w1.slice(0, -1);
  BIAS[s] = { W1: cW.at(-1).c > ema(cW.map(y => y.c), 20).at(-1) ? 1 : -1, D1: cD.at(-1).c > ema(cD.map(y => y.c), 50).at(-1) ? 1 : -1, H4: c4.at(-1).c > ema(c4.map(y => y.c), 200).at(-1) ? 1 : -1 };
  await trend55(s, d1, '1d');
  STATUS.coins[s] = { price: h4.at(-1).c, ch24: (h4.at(-1).c / h4.at(-7).c - 1) * 100, bias: BIAS[s] };
} catch (e) { console.log('Vàng lỗi', e.message) }
for (const s of ['ETHUSDT', 'BTCUSDT']) {
  const [m30, h1, h4, h6, d1] = await Promise.all([kl(s, '30m'), kl(s, '1h'), kl(s, '4h'), kl(s, '6h'), kl(s, '1d', 300)]);
  const A1 = atr(h1), tr4 = trend(h4), trD = trend(d1, 2), last = h1.at(-2), a = A1.at(-2);
  // Bộ lọc khung lớn (đã backtest): H4 = giá so với EMA200 H4, D1 = giá so với EMA50 D1 (nến đã đóng)
  const c4 = h4.slice(0, -1), cD = d1.slice(0, -1), e4 = ema(c4.map(y => y.c), 200).at(-1), eD = ema(cD.map(y => y.c), 50).at(-1);
  const rH4 = c4.at(-1).c > e4 ? 1 : -1, rD1 = cD.at(-1).c > eD ? 1 : -1;
  const w1 = await kl(s, '1w', 120).catch(() => null), cW = w1 ? w1.slice(0, -1) : null, rW1 = cW ? (cW.at(-1).c > ema(cW.map(y => y.c), 20).at(-1) ? 1 : -1) : 0;
  BIAS[s] = { W1: rW1, D1: rD1, H4: rH4 };
  STATUS.coins[s] = { price: h1.at(-1).c, ch24: (h1.at(-1).c / h1.at(-25).c - 1) * 100, bias: BIAS[s] };
  await sweepHTF(s, h4, d1, cW);
  await track(s, h1);
  await trend55(s, h4, '4h', d => d === rD1);      // H4 thuận D1
  await dowSD(s, h4, h1);
  await trend55(s, d1, '1d');                        // D1
  await smc(s, h1, '1h', () => true, d => (d === rH4 && d === rD1 ? 'A' : ''));
  await smc(s, m30, '30m', d => d === rH4);          // M30 chỉ khi thuận H4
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
    await tg(`${dem ? '🟢' : '🔴'} <b>${NM(s)} ${sig.side}</b> · ${z.tf} · Hạng ${Q.g}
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
// phiếu quá hạn mà chưa duyệt → đổi nút thành "Hết hạn" để không bấm nhầm
{
  let CT = {}; try { CT = JSON.parse(fs.readFileSync('control.json', 'utf8')) } catch { }
  for (const t of saved) {
    if (!t.msg || t.expN || CT.approvals?.[t.id]) continue;
    const why = expired(t); if (!why) continue; t.expN = 1;
    if (TG_TOKEN) await fetch(`https://api.telegram.org/bot${TG_TOKEN}/editMessageReplyMarkup`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, message_id: t.msg, reply_markup: { inline_keyboard: [[{ text: '⌛ Hết hạn duyệt', callback_data: 'x' }], checkBtn(t.id)] } }) }).catch(() => { });
  }
}
fs.writeFileSync('pre-state.json', JSON.stringify(PRE));
fs.writeFileSync(FILE, JSON.stringify(saved.slice(-300), null, 1));
for (const [k, v] of Object.entries(STATUS.coins)) { const b = v.bias; v.regime = b.D1 < 0 && b.H4 < 0 ? 'short' : b.D1 > 0 && b.H4 > 0 ? 'long' : 'both' }
STATUS.news = REDNEWS.filter(e => e.ms > Date.now() - 3600e3).slice(0, 8);
STATUS.open = saved.filter(t => t.kind && !t.done && !t.demo && !t.wide && (t.kind !== 'dow' || t.filled)).map(t => ({ id: t.id, s: t.s, side: t.side, kind: t.kind, tf: t.tf, entry: t.entry, sl: t.stop ?? t.sl, verdict: t.verdict }));
fs.writeFileSync('status.json', JSON.stringify(STATUS));
// ===== Tổng kết tuần (Chủ nhật 20h VN) và tháng (ngày 1, 8h VN): bài học + đề xuất chỉnh =====
{
  const { buildReview } = await import('./review.mjs');
  const now = new Date(Date.now() + 7 * 3600e3), day = now.toISOString().slice(0, 10), H = now.getUTCHours();
  const LEVr = +(process.env.LEV || 100), uPerR = MARGIN * LEVr * 0.012; // ~1.2% SL trung bình cho lệnh SL ngắn
  const rv = fs.existsSync('reviews.json') ? JSON.parse(fs.readFileSync('reviews.json', 'utf8')) : [];
  const jobs = [];
  if (now.getUTCDay() === 0 && H >= 20 && !rv.some(r => r.key === 'W' + day)) jobs.push(['W' + day, `tuần ${new Date(Date.now() - 6 * 86400e3 + 7 * 3600e3).toISOString().slice(5, 10)} → ${day.slice(5)}`, Date.now() / 1000 - 7 * 86400]);
  if (now.getUTCDate() === 1 && H >= 8 && !rv.some(r => r.key === 'M' + day)) { const pm = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)); jobs.push(['M' + day, `tháng ${pm.getUTCMonth() + 1}/${pm.getUTCFullYear()}`, pm.getTime() / 1000 - 7 * 3600]) }
  for (const [key, label, since] of jobs) {
    const text = buildReview(saved, since, label, uPerR);
    await tg(text);
    rv.push({ key, label, t: Date.now() / 1000, text: text.replace(/<[^>]+>/g, '') });
  }
  if (jobs.length) fs.writeFileSync('reviews.json', JSON.stringify(rv.slice(-40), null, 1));
}
if (!fs.existsSync('.hello')) { await tg('✅ <b>Signal Desk đã kết nối Telegram.</b>\nBot quét BTC/ETH vài lần mỗi giờ: phá vỡ xu hướng H4 (🚀) và SMC quét thanh khoản + CHoCH H1 (🎯). Chỉ nhắn khi có tín hiệu hoặc cập nhật lệnh.'); fs.writeFileSync('.hello', new Date().toISOString()) }
console.log(`Xong. Tín hiệu mới: ${added}`);
