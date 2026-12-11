// ============================================================================
//  SIGNAL DESK — BOT VÀO LỆNH (chạy trên máy của bạn: Mac / Windows / VPS châu Á)
//  Đọc phiếu lệnh do bot GitHub tạo → vào lệnh trên Binance USDⓈ-M Futures.
//  Quy trình: bot GitHub gửi phiếu lệnh lên Telegram (nút ✅ Duyệt / ❌ Bỏ) → bạn duyệt →
//  bot GitHub ghi vào control.json → bot này đọc control.json mỗi ~15 giây và VÀO LỆNH ĐÃ DUYỆT.
//  Công tắc NHÁP ⇄ THẬT cũng nằm trong control.json (đổi bằng Telegram /menu hoặc công tắc trên web).
//  Bot này KHÔNG đọc tin Telegram (để không tranh tin với bot GitHub), chỉ gửi báo cáo.
//
//  MODE trong .env: paper (không có key) · testnet · live (có key Binance thật).
//  Dù MODE=live, bot vẫn chỉ đặt lệnh thật khi công tắc đang ở THẬT.
// ============================================================================
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
// ---------- đọc .env ----------
const envFile = [path.join(process.cwd(), '.env'), path.join(DIR, '..', 'executor', '.env'), path.join(DIR, '.env'), path.join(DIR, '..', '.env')].find(f => fs.existsSync(f));
if (envFile) for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) { const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/\s+#.*$/, '').trim().replace(/^["']|["']$/g, '') }
const E = process.env;
const MODE = (E.MODE || 'paper').toLowerCase();
const BASE = MODE === 'live' ? 'https://fapi.binance.com' : (E.TESTNET_URL || 'https://demo-fapi.binance.com');
const KEY = E.BINANCE_KEY || '', SECRET = E.BINANCE_SECRET || '';
const RISK_U = +(E.RISK_U || 2), LEV = +(E.LEV || 100), MAX_POS = +(E.MAX_POS || 2), DAILY_LOSS_U = +(E.DAILY_LOSS_U || 3 * RISK_U);
// Ký quỹ cố định: MARGIN_U=1 → mỗi lệnh 1U × x100 (≈100U giá trị). Lệnh nào chạm SL mất quá MAX_LOSS_U thì bỏ.
const MARGIN_U = +(E.MARGIN_U || 0), MAX_LOSS_U = +(E.MAX_LOSS_U || 2.5);
const SYMBOLS = (E.SYMBOLS || 'BTCUSDT,ETHUSDT').split(',').map(s => s.trim());
const MAX_AGE_MIN = +(E.MAX_AGE_MIN || 20), MAX_SLIP_R = +(E.MAX_SLIP_R || 0.3);
const ONLY_FULL = E.ONLY_FULL === '1'; // chỉ vào lệnh 🟢 VÀO ĐỦ
const RAW = E.SIGNAL_URL || 'https://raw.githubusercontent.com/chucuong060165-ops/signal-desk/main/';
const REPO = E.REPO || 'chucuong060165-ops/signal-desk';
const AUTO = E.AUTO === '1'; // 1 = tự vào mọi phiếu đạt chuẩn (không cần duyệt) — chỉ nên dùng khi NHÁP
const APPROVE_MAX_MIN = +(E.APPROVE_MAX_MIN || 30); // duyệt quá lâu mà bot mới thấy (máy tắt) thì bỏ
const TG_TOKEN = E.TG_TOKEN || '', TG_CHAT = String(E.TG_CHAT || '');
const PORT = +(E.PORT || 8787);
const STATE_F = path.join(fs.existsSync(path.join(DIR, '..', 'executor')) ? path.join(DIR, '..', 'executor') : process.cwd(), 'executor-state.json');
const st = fs.existsSync(STATE_F) ? JSON.parse(fs.readFileSync(STATE_F, 'utf8')) : {};
st.enabled ??= true; st.paper ??= true; st.cmdDone ??= -1; st.trades ??= {}; st.seen ??= {}; st.tgOffset ??= 0; st.alerts ??= {}; st.log ??= [];
const save = () => fs.writeFileSync(STATE_F, JSON.stringify(st, null, 1));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const now = () => Date.now();
let preflightOk = false;
const effMode = () => (MODE === 'paper' || st.paper) ? 'nháp' : (MODE === 'live' ? 'THẬT' : 'testnet');
const NM = s => s === 'PAXGUSDT' ? 'VÀNG' : s.replace('USDT', '');
const fmt = x => x >= 1000 ? x.toLocaleString('en-US', { maximumFractionDigits: 1 }) : (+x).toFixed(2);
function log(...a) { const line = new Date().toISOString().slice(0, 19) + ' ' + a.join(' '); console.log(line); st.log.push(line); st.log = st.log.slice(-200) }

// ---------- Telegram ----------
async function tg(text) {
  if (!TG_TOKEN || !TG_CHAT) return log('[TG]', text.replace(/<[^>]+>/g, ''));
  try { const r = await (await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }) })).json(); if (!r.ok) log('TG lỗi gửi:', r.error_code, r.description) } catch (e) { log('TG lỗi', e.message) }
}
async function alertOnce(key, text, everyMin = 60) { const t = st.alerts[key] || 0; if (now() - t < everyMin * 60e3) return; st.alerts[key] = now(); await tg('⚠️ ' + text) }

// ---------- Binance ----------
let timeOffset = 0;
async function bn(method, p, params = {}, signed = true) {
  if (MODE === 'paper') throw new Error('paper mode');
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));
  if (signed) { q.set('timestamp', String(now() + timeOffset)); q.set('recvWindow', '5000'); q.set('signature', crypto.createHmac('sha256', SECRET).update(q.toString()).digest('hex')) }
  const url = `${BASE}${p}?${q}`;
  const r = await fetch(url, { method, headers: { 'X-MBX-APIKEY': KEY }, signal: AbortSignal.timeout(10000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j && j.code && j.code < 0)) { const e = new Error(`${p} ${j.code ?? r.status}: ${j.msg ?? ''}`); e.code = j.code; throw e }
  return j;
}
const pub = async p => (await fetch(`${MODE === 'paper' ? 'https://data-api.binance.vision' : BASE}${p}`, { signal: AbortSignal.timeout(10000) })).json();
async function price(s) {
  if (MODE === 'paper') { const j = await pub(`/api/v3/ticker/price?symbol=${s}`); return +j.price }
  const j = await pub(`/fapi/v1/ticker/price?symbol=${s}`); return +j.price;
}
const filters = {};
async function loadFilters() {
  if (MODE === 'paper') return;
  const j = await pub('/fapi/v1/exchangeInfo');
  for (const x of j.symbols) if (SYMBOLS.includes(x.symbol)) {
    const f = Object.fromEntries(x.filters.map(y => [y.filterType, y]));
    filters[x.symbol] = { step: +f.LOT_SIZE.stepSize, minQty: +f.LOT_SIZE.minQty, tick: +f.PRICE_FILTER.tickSize, minNotional: +(f.MIN_NOTIONAL?.notional || 5) };
  }
}
const dec = x => { const s = String(x); return s.includes('e-') ? +s.split('e-')[1] : (s.split('.')[1] || '').replace(/0+$/, '').length };
const roundStep = (q, step) => +(Math.floor(q / step + 1e-9) * step).toFixed(dec(step));
const roundTick = (p, tick) => +(Math.round(p / tick) * tick).toFixed(dec(tick));
async function positionAmt(s) {
  const j = await bn('GET', '/fapi/v2/positionRisk', { symbol: s });
  const p = (Array.isArray(j) ? j : []).find(x => x.symbol === s && (x.positionSide || 'BOTH') === 'BOTH');
  return p ? { amt: +p.positionAmt, entry: +p.entryPrice, upnl: +p.unRealizedProfit } : { amt: 0 };
}
async function placeStop(s, side, trigger, kind = 'STOP_MARKET', qty) {
  const f = filters[s], params = { algoType: 'CONDITIONAL', symbol: s, side, type: kind, triggerPrice: roundTick(trigger, f.tick), workingType: 'MARK_PRICE', priceProtect: 'TRUE' };
  if (qty) { params.quantity = roundStep(qty, f.step); params.reduceOnly = 'true' } else params.closePosition = 'true';
  const j = await bn('POST', '/fapi/v1/algoOrder', params); return j.algoId;
}
async function cancelAlgo(algoId) { if (!algoId) return; try { await bn('DELETE', '/fapi/v1/algoOrder', { algoId }) } catch (e) { log('Huỷ algo lỗi', e.message) } }
async function algoStatus(algoId) { try { const j = await bn('GET', '/fapi/v1/algoOrder', { algoId }); return j.algoStatus } catch { return null } }

// ---------- kiểm tra khi khởi động ----------
async function preflight() {
  if (MODE === 'paper') { log('Chế độ GIẤY: không gọi sàn'); return true }
  if (!KEY || !SECRET) { await tg('⚠️ Thiếu BINANCE_KEY / BINANCE_SECRET trong file .env — bot vào lệnh chưa chạy.'); return false }
  try { const t = await pub('/fapi/v1/time'); timeOffset = t.serverTime - now() } catch { }
  await loadFilters();
  const dual = await bn('GET', '/fapi/v1/positionSide/dual');
  if (dual.dualSidePosition) { await tg('⚠️ Tài khoản đang ở chế độ Hedge (2 chiều). Bot cần chế độ One-way: vào Binance Futures → ⚙ → Position Mode → One-way.'); return false }
  for (const s of SYMBOLS) {
    try { await bn('POST', '/fapi/v1/marginType', { symbol: s, marginType: 'CROSSED' }) } catch (e) { if (e.code !== -4046) log('marginType', s, e.message) }
    try { await bn('POST', '/fapi/v1/leverage', { symbol: s, leverage: LEV }) } catch (e) { log('leverage', s, e.message) }
  }
  return true;
}

// ---------- vào lệnh ----------
async function openTrade(t) {
  const s = t.s, d = t.side === 'LONG' ? 1 : -1, side = d > 0 ? 'BUY' : 'SELL', exit = d > 0 ? 'SELL' : 'BUY';
  const half = (t.verdict || '').startsWith('VÀO ½'); let riskU = half ? RISK_U / 2 : RISK_U;
  const px = await price(s), R = Math.abs(t.entry - t.sl), slip = (px - t.entry) * d / R;
  if (t.kind !== 'dow' && slip > MAX_SLIP_R) return skip(t, `giá đã chạy ${slip.toFixed(2)}R khỏi điểm vào`);
  if ((d > 0 && px <= t.sl) || (d < 0 && px >= t.sl)) return skip(t, 'giá đã qua SL');
  const entry = t.kind === 'dow' ? t.entry : px, slPct = Math.abs(entry - t.sl) / entry;
  let qty = (riskU / (slPct + 0.001)) / entry;
  if (MARGIN_U) {
    qty = MARGIN_U * LEV / entry; riskU = +(MARGIN_U * LEV * (slPct + 0.001)).toFixed(2);
    if (riskU > MAX_LOSS_U) return skip(t, `SL ${(slPct * 100).toFixed(2)}% → ${MARGIN_U}U × x${LEV} chạm SL mất ${riskU}U, vượt giới hạn ${MAX_LOSS_U}U`);
  }
  if (MODE === 'paper' || st.paper) {
    st.trades[t.id] = { id: t.id, s, d, qty, entry, sl: t.sl, tp1: t.tp1, stage: t.kind === 'dow' ? 'pending' : 'open', riskU, paper: 1, t: now(), kind: t.kind };
    await tg(`📝 <b>Lệnh nháp</b> ${t.side} ${NM(s)} ${qty.toFixed(4)} @ ${fmt(entry)} · SL ${fmt(t.sl)} · TP1 ${fmt(t.tp1)} · rủi ro ${riskU}U`);
    return;
  }
  const f = filters[s]; qty = roundStep(qty, f.step);
  if (qty < f.minQty || qty * entry < f.minNotional * 1.02) {
    // nâng lên mức tối thiểu của sàn nếu rủi ro không vượt 1,5 lần mức bạn đặt
    const q2 = +(Math.ceil(Math.max(f.minQty, f.minNotional * 1.02 / entry) / f.step) * f.step).toFixed(dec(f.step)), r2 = q2 * entry * (slPct + 0.001);
    if (r2 > (MARGIN_U ? MAX_LOSS_U : riskU * 1.5)) return skip(t, `khối lượng tối thiểu của sàn (${f.minNotional}U) làm rủi ro thành ${r2.toFixed(2)}U > 1,5×${riskU}U`);
    qty = q2; riskU = +r2.toFixed(2);
  }
  const tr = { id: t.id, s, d, qty, entry, sl: t.sl, tp1: t.tp1, stage: 'open', riskU, t: now(), kind: t.kind };
  if (t.kind === 'dow') {
    const o = await bn('POST', '/fapi/v1/order', { symbol: s, side, type: 'LIMIT', timeInForce: 'GTC', quantity: qty, price: roundTick(t.entry, f.tick) });
    tr.stage = 'pending'; tr.orderId = o.orderId; st.trades[t.id] = tr; save();
    await tg(`📥 Đặt lệnh chờ ${t.side} ${NM(s)} ${qty} @ ${fmt(t.entry)} (SL ${fmt(t.sl)} sẽ đặt khi khớp)`); return;
  }
  const o = await bn('POST', '/fapi/v1/order', { symbol: s, side, type: 'MARKET', quantity: qty, newOrderRespType: 'RESULT' });
  tr.entry = +o.avgPrice || px; st.trades[t.id] = tr; save();
  await protect(tr, exit);
  await tg(`✅ <b>Đã vào</b> ${t.side} ${NM(s)} ${qty} @ ${fmt(tr.entry)} · SL ${fmt(tr.sl)} · TP1 ${fmt(tr.tp1)} · rủi ro ~${riskU}U · ${effMode()}`);
}
async function protect(tr, exit) {
  try { tr.slAlgo = await placeStop(tr.s, exit, tr.sl, 'STOP_MARKET') } catch (e) {
    await tg(`🚨 Không đặt được SL cho ${NM(tr.s)}: ${e.message}. Đóng lệnh ngay để an toàn.`); await closeNow(tr, 'không đặt được SL'); return;
  }
  try { tr.tpAlgo = await placeStop(tr.s, exit, tr.tp1, 'TAKE_PROFIT_MARKET', tr.qty / 2) } catch (e) { log('TP1 lỗi', e.message) }
  save();
}
async function skip(t, why) { st.seen[t.id] = 'skip'; log('Bỏ', t.id, why); await tg(`⏭ Bỏ ${t.side} ${NM(t.s)}: ${why}`) }
async function closeNow(tr, why) {
  if (tr.paper) { const px = await price(tr.s); finish(tr, px, why); return }
  try {
    await cancelAlgo(tr.slAlgo); await cancelAlgo(tr.tpAlgo);
    if (tr.orderId && tr.stage === 'pending') { try { await bn('DELETE', '/fapi/v1/order', { symbol: tr.s, orderId: tr.orderId }) } catch { } }
    const p = await positionAmt(tr.s);
    if (p.amt) await bn('POST', '/fapi/v1/order', { symbol: tr.s, side: p.amt > 0 ? 'SELL' : 'BUY', type: 'MARKET', quantity: Math.abs(p.amt), reduceOnly: 'true' });
    const px = await price(tr.s); finish(tr, px, why);
  } catch (e) { await tg(`🚨 Đóng lệnh ${NM(tr.s)} lỗi: ${e.message} — kiểm tra trên app Binance!`) }
}
function finish(tr, px, why) {
  const r = (px - tr.entry) * tr.d / Math.abs(tr.entry - (tr.sl0 ?? tr.sl));
  tr.stage = 'closed'; tr.closeT = now(); tr.exit = px; tr.R = +((tr.half ? 0.5 : 0) + (tr.half ? 0.5 : 1) * r).toFixed(2);
  tg(`${tr.R >= 0 ? '🏁' : '⏹'} Đóng ${tr.d > 0 ? 'LONG' : 'SHORT'} ${NM(tr.s)} @ ${fmt(px)} · ${tr.R >= 0 ? '+' : ''}${tr.R}R ≈ ${(tr.R * tr.riskU).toFixed(2)}U (${why})${tr.paper ? ' · giấy' : ''}`);
  save();
}

// ---------- theo dõi lệnh đang mở ----------
async function manage(sig) {
  for (const tr of Object.values(st.trades)) {
    if (tr.stage === 'closed') continue;
    tr.sl0 ??= tr.sl;
    const t = sig.find(x => x.id === tr.id), exit = tr.d > 0 ? 'SELL' : 'BUY';
    try {
      // lệnh giấy: tự mô phỏng
      if (tr.paper) {
        const px = await price(tr.s);
        if (tr.stage === 'pending') { if ((tr.d > 0 ? px <= tr.entry : px >= tr.entry)) { tr.stage = 'open'; await tg(`📥 Lệnh giấy chờ ${NM(tr.s)} đã khớp @ ${fmt(tr.entry)}`) } else if (t?.done) { tr.stage = 'closed'; tr.R = 0 } continue }
        if (tr.d > 0 ? px <= tr.sl : px >= tr.sl) { finish(tr, tr.sl, 'chạm SL'); continue }
        if (!tr.half && (tr.d > 0 ? px >= tr.tp1 : px <= tr.tp1)) { tr.half = 1; tr.sl = tr.entry; await tg(`✅ Giấy ${NM(tr.s)} chạm 1R → chốt 50%, SL về entry`) }
        if (t?.stop && (tr.d > 0 ? t.stop > tr.sl : t.stop < tr.sl)) tr.sl = t.stop;
        if (t?.done) finish(tr, px, 'bot đóng lệnh');
        continue;
      }
      // lệnh thật / testnet
      if (tr.stage === 'pending') {
        const o = await bn('GET', '/fapi/v1/order', { symbol: tr.s, orderId: tr.orderId });
        if (o.status === 'FILLED') { tr.stage = 'open'; tr.entry = +o.avgPrice || tr.entry; await protect(tr, exit); await tg(`📥 Lệnh chờ ${NM(tr.s)} đã khớp @ ${fmt(tr.entry)} — đã đặt SL/TP1`) }
        else if (t?.done || ['CANCELED', 'EXPIRED', 'REJECTED'].includes(o.status)) { try { await bn('DELETE', '/fapi/v1/order', { symbol: tr.s, orderId: tr.orderId }) } catch { } tr.stage = 'closed'; tr.R = 0; await tg(`❎ Huỷ lệnh chờ ${NM(tr.s)} (bot huỷ setup)`) }
        continue;
      }
      const p = await positionAmt(tr.s);
      if (!p.amt) { const px = await price(tr.s); await cancelAlgo(tr.slAlgo); await cancelAlgo(tr.tpAlgo); finish(tr, px, tr.half ? 'chạm SL sau khi đã chốt 50%' : 'chạm SL/TP'); continue }
      // TP1 đã khớp → dời SL về entry
      if (!tr.half && tr.tpAlgo) { const s1 = await algoStatus(tr.tpAlgo); if (s1 === 'TRIGGERED' || s1 === 'FINISHED') { tr.half = 1; await cancelAlgo(tr.slAlgo); tr.sl = tr.entry; tr.slAlgo = await placeStop(tr.s, exit, tr.sl); await tg(`✅ ${NM(tr.s)} chạm 1R → đã chốt 50%, SL dời về entry ${fmt(tr.entry)}`) } }
      // đồng bộ trailing stop của bot
      if (t?.stop && (tr.d > 0 ? t.stop > tr.sl * 1.0005 : t.stop < tr.sl * 0.9995)) { const old = tr.slAlgo; tr.sl = t.stop; tr.slAlgo = await placeStop(tr.s, exit, tr.sl); await cancelAlgo(old); log('Dời SL', tr.s, tr.sl) }
      // bot đã đóng lệnh mà vị thế còn → đóng theo bot
      if (t?.done) await closeNow(tr, 'bot đóng lệnh');
      // tự chữa: vị thế không có SL trên sàn
      if (tr.stage !== 'closed' && tr.slAlgo) { const s2 = await algoStatus(tr.slAlgo); if (s2 && ['CANCELED', 'CANCELLED', 'EXPIRED', 'REJECTED'].includes(s2)) { tr.slAlgo = await placeStop(tr.s, exit, tr.sl); await tg(`🛠 Tự sửa: SL của ${NM(tr.s)} bị mất (${s2}) → đặt lại ${fmt(tr.sl)}`) } }
    } catch (e) { log('manage', tr.id, e.message); await alertOnce('mg' + tr.id, `Lỗi theo dõi lệnh ${NM(tr.s)}: ${e.message}`, 30) }
  }
  save();
}

// ---------- giới hạn rủi ro ----------
function todayLossU() { const d0 = new Date(); d0.setHours(0, 0, 0, 0); return Object.values(st.trades).filter(t => t.stage === 'closed' && t.closeT >= d0.getTime()).reduce((a, t) => a + (t.R || 0) * t.riskU, 0) }
const openCount = () => Object.values(st.trades).filter(t => t.stage !== 'closed').length;

// ---------- đọc control.json (công tắc + lệnh đã duyệt) ----------
let CTRL = null, ctrlTag = '', ctrlOkAt = 0;
async function readControl() {
  // 1) API GitHub (không bị cache; trả 304 khi không đổi) 2) dự phòng: raw.githubusercontent
  try {
    const r = await fetch(`https://api.github.com/repos/${REPO}/contents/control.json?ref=main`, { headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'signal-desk-executor', ...(ctrlTag ? { 'If-None-Match': ctrlTag } : {}) }, signal: AbortSignal.timeout(10000) });
    if (r.status === 304 && CTRL) { ctrlOkAt = now(); return CTRL }
    if (r.ok) { ctrlTag = r.headers.get('etag') || ''; CTRL = await r.json(); ctrlOkAt = now(); return CTRL }
  } catch { }
  try { const j = await (await fetch(RAW + 'control.json?' + now(), { signal: AbortSignal.timeout(10000) })).json(); CTRL = j; ctrlOkAt = now(); return CTRL } catch { }
  return CTRL;
}
async function applyControl(sig) {
  const c = await readControl(); if (!c) return;
  // công tắc NHÁP ⇄ THẬT
  const wantPaper = !c.live;
  if (wantPaper !== !!st.paper) {
    if (!wantPaper && MODE === 'paper') await alertOnce('nolive', 'Công tắc đang ở THẬT nhưng file .env chưa có MODE=live + API key → bot vẫn chạy NHÁP.', 60);
    else if (!wantPaper && !preflightOk) await alertOnce('nolive2', 'Công tắc đang ở THẬT nhưng kiểm tra tài khoản Binance chưa đạt → bot vẫn chạy NHÁP. Xem tin lỗi lúc khởi động, sửa xong chạy lại bot.', 60);
    else { st.paper = wantPaper; save(); await tg(wantPaper ? '📝 Bot sàn đã về <b>NHÁP</b> — lệnh duyệt mới chỉ mô phỏng.' : `🔴 Bot sàn đã chuyển <b>THẬT</b> — lệnh duyệt mới sẽ đặt trên Binance ${MODE === 'live' ? '' : '(testnet)'} · rủi ro ${RISK_U}U/lệnh × x${LEV}`) }
  }
  // lệnh điều khiển
  const cmds = c.cmds || [];
  if (st.cmdDone < 0) { st.cmdDone = Math.max(0, ...cmds.map(x => x.id)); save() } // lần đầu: bỏ qua lệnh cũ
  for (const x of cmds) {
    if (x.id <= st.cmdDone) continue; st.cmdDone = x.id; save();
    if (x.cmd === 'closeall') await closeAll('Telegram');
    else if (x.cmd === 'status') await tg(statusText());
  }
  // lệnh đã duyệt
  const ap = c.approvals || {};
  for (const [id, a] of Object.entries(ap)) {
    if (a.act !== 'ok' || st.seen[id] || st.trades[id]) continue;
    const t = sig.find(x => x.id === id);
    if (!t) { if (now() / 1000 - a.t > 1800) st.seen[id] = 'missing'; continue } // phiếu chưa kịp lên GitHub thì chờ
    st.seen[id] = 'approved';
    if (now() / 1000 - a.t > APPROVE_MAX_MIN * 60 && t.kind !== 'dow') { await skip(t, `duyệt lúc ${new Date(a.t * 1000).toLocaleTimeString('vi-VN')} nhưng bot sàn mới thấy (máy tắt?) — quá ${APPROVE_MAX_MIN} phút nên không đuổi giá`); continue }
    await enter(t, 'bạn duyệt');
  }
}
async function enter(t, by) {
  if (!SYMBOLS.includes(t.s)) return skip(t, `${NM(t.s)} không có trong SYMBOLS của file .env`);
  if (st.pauseDay === new Date().toDateString()) return skip(t, `đã chạm giới hạn lỗ ${DAILY_LOSS_U}U hôm nay — nghỉ tới mai`);
  if (openCount() >= MAX_POS) return skip(t, `đã có ${MAX_POS} lệnh mở`);
  if (Object.values(st.trades).some(x => x.stage !== 'closed' && x.s === t.s)) return skip(t, 'đã có lệnh cùng coin');
  try { await openTrade(t) } catch (e) { st.seen[t.id] = 'err'; await tg(`🚨 Vào lệnh ${NM(t.s)} lỗi: ${e.message}`) }
}
async function closeAll(by) { for (const tr of Object.values(st.trades)) if (tr.stage !== 'closed') await closeNow(tr, 'đóng tất cả'); save(); await tg(`🛑 Đã đóng tất cả vị thế của bot (${by})`) }
function statusText() {
  const o = Object.values(st.trades).filter(t => t.stage !== 'closed'), c = Object.values(st.trades).filter(t => t.stage === 'closed' && t.R != null), w = c.filter(t => t.R > 0).length;
  return `🤖 <b>Bot sàn trên máy bạn</b> · ${effMode()}${st.pauseDay === new Date().toDateString() ? ' · ⏸ nghỉ hết hôm nay (chạm giới hạn lỗ)' : ''} · nối Binance: ${preflightOk ? '✅' : MODE === 'paper' ? 'không (MODE=paper)' : '❌'}\nĐang mở: ${o.length ? o.map(t => `${t.d > 0 ? 'LONG' : 'SHORT'} ${NM(t.s)} @ ${fmt(t.entry)} SL ${fmt(t.sl)}${t.half ? ' (½ đã chốt)' : ''}`).join('; ') : 'không có'}\nĐã đóng: ${c.length} lệnh · thắng ${c.length ? Math.round(100 * w / c.length) : 0}% · ${c.reduce((a, t) => a + t.R, 0).toFixed(2)}R\nHôm nay: ${todayLossU().toFixed(2)}U · giới hạn lỗ/ngày −${DAILY_LOSS_U}U · rủi ro/lệnh ${RISK_U}U × x${LEV}\nĐiều khiển: /menu trên Telegram hoặc công tắc trên web`;
}

// ---------- web điều khiển (chỉ trên máy này) ----------
http.createServer(async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*'); res.setHeader('Access-Control-Allow-Private-Network', 'true'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS'); res.setHeader('Access-Control-Allow-Headers', '*');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end() }
  const u = req.url.split('?')[0];
  try {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ mode: MODE, paper: st.paper || MODE === 'paper', eff: effMode(), canLive: MODE !== 'paper' && preflightOk, enabled: true, ctrlAge: ctrlOkAt ? Math.round((now() - ctrlOkAt) / 1000) : null, riskU: RISK_U, lev: LEV, open: Object.values(st.trades).filter(t => t.stage !== 'closed'), closed: Object.values(st.trades).filter(t => t.stage === 'closed').slice(-50), today: todayLossU(), log: st.log.slice(-30) }));
  } catch (e) { res.writeHead(500); res.end(String(e.message)) }
}).listen(PORT, '127.0.0.1', () => log(`Web điều khiển: http://127.0.0.1:${PORT}`));

// ---------- vòng chính ----------
let ok = false;
try { ok = await preflight() } catch (e) {
  log('Kiểm tra Binance lỗi', e.message); save();
  const hint = e.code === -2015 ? '\n→ Key sai, hoặc key CHƯA tick "Enable Futures", hoặc đã giới hạn IP không khớp máy này.' : e.code === -2014 ? '\n→ Key bị dán thiếu/sai ký tự.' : e.code === -1021 ? '\n→ Đồng hồ máy lệch, bật Cài đặt ngày giờ tự động.' : /Futures|-2015|permission/i.test(e.message) ? '\n→ Có thể tài khoản chưa mở ví Futures.' : '';
  await tg(`⚠️ Không kiểm tra được tài khoản Binance: ${e.message}${hint}\nBot vẫn chạy chế độ nháp.`);
}
preflightOk = ok && MODE !== 'paper';
await tg(`🤖 Bot sàn khởi động · ${effMode()}${MODE !== 'paper' && ok ? ` · đã nối Binance ${MODE === 'live' ? 'thật' : 'testnet'}` : ''} · chỉ vào lệnh bạn bấm ✅ Duyệt${AUTO ? ' (+ tự vào mọi phiếu đạt chuẩn: AUTO=1)' : ''} · ${MARGIN_U ? `ký quỹ ${MARGIN_U}U × x${LEV}/lệnh (bỏ lệnh nào chạm SL mất > ${MAX_LOSS_U}U)` : `rủi ro ${RISK_U}U/lệnh × x${LEV}`} · tối đa ${MAX_POS} lệnh · dừng khi lỗ ${DAILY_LOSS_U}U/ngày${ok ? '' : '\n⚠️ Kiểm tra cấu hình thất bại — chỉ chạy chế độ theo dõi'}`);
let lastSig = 0;
for (;;) {
  try {
    const sig = await (await fetch(RAW + 'signals.json?' + now(), { signal: AbortSignal.timeout(10000) })).json();
    const status = await (await fetch(RAW + 'status.json?' + now(), { signal: AbortSignal.timeout(10000) })).json().catch(() => null);
    lastSig = now();
    // canh hệ thống GitHub còn sống
    if (status?.updated && now() / 1000 - status.updated > 40 * 60) await alertOnce('stale', `Bot GitHub chưa cập nhật ${Math.round((now() / 1000 - status.updated) / 60)} phút — có thể đã dừng. Vào GitHub → Actions → Watcher 24-7 → Run workflow.`, 60);
    await manage(sig);
    if (todayLossU() <= -DAILY_LOSS_U && st.pauseDay !== new Date().toDateString()) { st.pauseDay = new Date().toDateString(); await tg(`🛑 Lỗ hôm nay ${todayLossU().toFixed(2)}U chạm giới hạn ${DAILY_LOSS_U}U → không vào lệnh mới tới hết ngày (lệnh đang mở vẫn quản lý).`) }
    await applyControl(sig);
    if (AUTO && st.paper) for (const t of sig) {
      if (!t.kind || t.demo || t.done || st.seen[t.id] || st.trades[t.id] || !SYMBOLS.includes(t.s)) continue;
      const v = t.verdict || '';
      if (v.startsWith('BỎ') || (ONLY_FULL && !v.startsWith('VÀO ĐỦ')) || !v) { st.seen[t.id] = 'verdict'; continue }
      if (now() / 1000 - t.t > MAX_AGE_MIN * 60 && t.kind !== 'dow') { st.seen[t.id] = 'old'; continue }
      st.seen[t.id] = 'auto'; await enter(t, 'tự động');
    }
    save();
  } catch (e) { log('Vòng lặp lỗi', e.message); await alertOnce('loop', `Bot vào lệnh gặp lỗi: ${e.message}`, 30) }
  await sleep(15000);
}
