// Trung tâm điều khiển qua Telegram (chạy trong watcher GitHub 24/7).
// - Nút ✅ Duyệt / ❌ Bỏ trên phiếu lệnh, công tắc NHÁP ⇄ THẬT, đóng tất cả, hỏi trạng thái
// - Ghi quyết định vào control.json → bot sàn trên máy bạn đọc file này và vào lệnh
// Chỉ MỘT nơi đọc tin Telegram (ở đây) để không tranh nhau tin nhắn.
import fs from 'node:fs';

const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = String(process.env.TG_CHAT || '');
export const WEB = process.env.WEB_URL || 'https://chucuong060165-ops.github.io/signal-desk/';
const CF = 'control.json', HS = 'hub-state.json';
// thời gian tối đa để duyệt, tính từ lúc nến đóng (phút)
export const EXPMIN = { M30: 20, H1: 45, H4: 120, H6: 150, D1: 360 };
const MAX_SLIP_R = +(process.env.MAX_SLIP_R || 0.3);

const readJ = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')) } catch { return d } };
export const ctrl = readJ(CF, {});
ctrl.live ??= false; ctrl.approvals ??= {}; ctrl.cmds ??= [];
const hs = readJ(HS, { offset: 0 });
const saveCtrl = () => { ctrl.updated = Math.floor(Date.now() / 1000); fs.writeFileSync(CF, JSON.stringify(ctrl, null, 1)) };
const saveHS = () => fs.writeFileSync(HS, JSON.stringify(hs));
if (!fs.existsSync(CF)) saveCtrl();

const NM = s => s === 'PAXGUSDT' ? 'VÀNG' : String(s).replace('USDT', '');
const fmt = x => x >= 1000 ? (+x).toFixed(1) : (+x).toFixed(2);
const hhmm = sec => new Date((sec + 7 * 3600) * 1000).toISOString().slice(11, 16);
const now = () => Math.floor(Date.now() / 1000);

async function api(method, body) {
  if (!TG_TOKEN) return { ok: false };
  try {
    const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/${method}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(12000) });
    return await r.json();
  } catch (e) { return { ok: false, description: e.message } }
}
const send = (text, kb) => api('sendMessage', { chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true, ...(kb ? { reply_markup: { inline_keyboard: kb } } : {}) });
const answer = (id, text, alert = false) => api('answerCallbackQuery', { callback_query_id: id, text: text.slice(0, 190), show_alert: alert });
const setKb = (msg, kb) => msg && api('editMessageReplyMarkup', { chat_id: TG_CHAT, message_id: msg, reply_markup: { inline_keyboard: kb } });
export const checkBtn = id => [{ text: '🔍 Check kỹ thuật trên web', url: `${WEB}?id=${encodeURIComponent(id)}` }];
export const ticketKb = id => [[{ text: '✅ Duyệt vào lệnh', callback_data: 'ok:' + id }, { text: '❌ Bỏ qua', callback_data: 'no:' + id }], checkBtn(id)];

let botName = hs.bot || '';
async function ensureBotName() {
  if (botName) return;
  const j = await api('getMe', {}); if (j.ok) { botName = j.result.username; hs.bot = botName; saveHS(); if (ctrl.bot !== botName) { ctrl.bot = botName; saveCtrl() } }
}

const sigs = () => readJ('signals.json', []);
const modeTxt = () => ctrl.live ? '🔴 THẬT' : '📝 NHÁP';
async function price(s) { try { const j = await (await fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbol=${s}`, { signal: AbortSignal.timeout(8000) })).json(); return +j.price } catch { return null } }

// Kiểm tra một phiếu còn duyệt được không. Trả về lý do nếu KHÔNG được.
export function expired(t, at = now()) {
  if (t.kind === 'dow') return t.done ? 'lệnh chờ đã bị huỷ' : (t.filled ? 'lệnh chờ đã khớp từ trước — vào bây giờ là đuổi giá' : '');
  if (t.done) return 'lệnh đã đóng';
  const m = EXPMIN[t.tf] || 60; return at - t.t > m * 60 ? `quá hạn duyệt (${m} phút sau khi nến đóng)` : '';
}
async function canApprove(t) {
  if (!t) return 'không tìm thấy phiếu lệnh';
  if ((t.verdict || '').startsWith('BỎ')) return 'phiếu này bot đã chấm BỎ';
  const ex = expired(t); if (ex) return ex;
  const px = await price(t.s); if (!px) return '';
  const d = t.side === 'LONG' ? 1 : -1, R = Math.abs(t.entry - t.sl);
  if ((px - t.sl) * d <= 0) return `giá ${fmt(px)} đã qua SL`;
  if (t.kind !== 'dow' && (px - t.entry) * d / R > MAX_SLIP_R) return `giá ${fmt(px)} đã chạy ${((px - t.entry) * d / R).toFixed(2)}R khỏi điểm vào (tối đa ${MAX_SLIP_R}R) — vào bây giờ là đuổi giá`;
  return '';
}

async function approve(id, cqId) {
  const t = sigs().find(x => x.id === id), prev = ctrl.approvals[id];
  if (prev) { if (cqId) await answer(cqId, prev.act === 'ok' ? 'Lệnh này đã được duyệt rồi' : 'Lệnh này bạn đã bỏ qua'); return false }
  const why = await canApprove(t);
  if (why) {
    if (cqId) await answer(cqId, '⛔ Không duyệt được: ' + why, true); else await send('⛔ Không duyệt được: ' + why);
    if (t?.msg) await setKb(t.msg, [[{ text: '⌛ Hết hạn: ' + why.slice(0, 40), callback_data: 'x' }], checkBtn(id)]);
    return false;
  }
  ctrl.approvals[id] = { act: 'ok', t: now(), live: ctrl.live, s: t.s, side: t.side }; saveCtrl();
  const txt = `Đã duyệt ✅ ${t.side} ${NM(t.s)} · ${ctrl.live ? 'lệnh THẬT' : 'lệnh nháp'}`;
  if (cqId) await answer(cqId, txt);
  if (t.msg) await setKb(t.msg, [[{ text: `✅ Đã duyệt ${hhmm(now())} · ${ctrl.live ? 'THẬT' : 'nháp'}`, callback_data: 'x' }], checkBtn(id)]);
  await send(`✅ <b>Đã duyệt</b> ${t.side} ${NM(t.s)} ${t.tf} · ${modeTxt()}\nBot sàn trên máy bạn sẽ ${t.kind === 'dow' ? 'đặt lệnh chờ' : 'vào lệnh'} trong ~1 phút và nhắn "Đã vào".\n<i>Không thấy tin đó sau 2 phút → máy Mac đang tắt hoặc bot chưa chạy.</i>`);
  return true;
}
async function reject(id, cqId) {
  const t = sigs().find(x => x.id === id);
  if (ctrl.approvals[id]) { if (cqId) await answer(cqId, 'Đã xử lý lệnh này rồi'); return false }
  ctrl.approvals[id] = { act: 'no', t: now(), s: t?.s, side: t?.side }; saveCtrl();
  if (cqId) await answer(cqId, 'Đã bỏ qua');
  if (t?.msg) await setKb(t.msg, [[{ text: `❌ Đã bỏ qua ${hhmm(now())}`, callback_data: 'x' }], checkBtn(id)]);
  return true;
}
async function setLive(v, by) {
  if (ctrl.live === v) { await send(`Bot sàn đang ở chế độ ${modeTxt()} rồi.`); return false }
  ctrl.live = v; ctrl.liveAt = now(); saveCtrl();
  await send(v ? `🔴 <b>ĐÃ BẬT BOT SÀN — LỆNH THẬT</b> (${by})\nTừ giờ lệnh bạn bấm ✅ Duyệt sẽ đặt thật trên Binance. Bot trên Mac sẽ xác nhận trong ~1 phút.\nTắt: /nhap hoặc công tắc trên web.`
    : `📝 <b>Đã chuyển về NHÁP</b> (${by}) — lệnh duyệt chỉ mô phỏng, không đặt trên sàn. Lệnh thật đang mở vẫn được bot quản lý tới khi đóng.`);
  return true;
}
function pushCmd(cmd) { ctrl.cmds.push({ id: Math.max(Date.now(), (ctrl.cmds.at(-1)?.id || 0) + 1), cmd }); ctrl.cmds = ctrl.cmds.slice(-20); saveCtrl() }
async function menu() {
  const S = sigs(), t0 = now();
  const wait = S.filter(t => t.kind && !t.demo && !ctrl.approvals[t.id] && !(t.verdict || '').startsWith('BỎ') && !expired(t, t0) && t0 - t.t < 5 * 86400);
  const mine = S.filter(t => ctrl.approvals[t.id]?.act === 'ok' && !t.done);
  await send(`🎛 <b>Bảng điều khiển</b> · bot sàn: <b>${modeTxt()}</b>
⏳ Chờ duyệt: ${wait.length ? wait.map(t => `${t.side} ${NM(t.s)} ${t.tf} (hết hạn ${t.kind === 'dow' ? 'khi huỷ' : hhmm(t.t + (EXPMIN[t.tf] || 60) * 60)})`).join(', ') : 'không có'}
📂 Lệnh bạn đã duyệt đang chạy: ${mine.length ? mine.map(t => `${t.side} ${NM(t.s)} @ ${fmt(t.entry)}, SL ${fmt(t.stop ?? t.sl)}`).join('; ') : 'không có'}`,
    [[ctrl.live ? { text: '📝 Chuyển về NHÁP', callback_data: 'live:off' } : { text: '🔴 Bật bot sàn THẬT', callback_data: 'live:on' }],
     [{ text: '🤖 Hỏi bot trên Mac', callback_data: 'cmd:status' }, { text: '🛑 Đóng tất cả', callback_data: 'close:ask' }],
     [{ text: '🌐 Mở web', url: WEB }]]);
}
async function ticketCard(id) {
  const t = sigs().find(x => x.id === id); if (!t) return send('Không tìm thấy phiếu lệnh này.');
  const a = ctrl.approvals[id]; if (a) return send(a.act === 'ok' ? `Lệnh ${t.side} ${NM(t.s)} đã được duyệt lúc ${hhmm(a.t)} (${a.live ? 'THẬT' : 'nháp'}).` : `Lệnh ${t.side} ${NM(t.s)} bạn đã bỏ qua.`);
  await send(`${t.side === 'LONG' ? '🟢' : '🔴'} <b>${t.side} ${NM(t.s)}</b> ${t.tf} · vào <code>${fmt(t.entry)}</code> · SL <code>${fmt(t.sl)}</code> · TP1 <code>${fmt(t.tp1)}</code>\n${(t.verdict || '').split(' — ')[0]} · bot sàn: ${modeTxt()}`, ticketKb(id));
}

async function onCallback(q) {
  if (String(q.message?.chat?.id) !== TG_CHAT) return answer(q.id, 'Không có quyền');
  const [k, ...rest] = (q.data || '').split(':'), v = rest.join(':');
  if (k === 'ok') return approve(v, q.id);
  if (k === 'no') return reject(v, q.id);
  if (k === 'live' && v === 'on') { await answer(q.id, 'Cần xác nhận'); await send('⚠️ <b>Bật bot sàn chạy TIỀN THẬT?</b>\nLệnh bạn duyệt sẽ đặt trực tiếp trên Binance (rủi ro mỗi lệnh theo file .env, mặc định 2U).', [[{ text: '🔴 Xác nhận bật THẬT', callback_data: 'live:yes' }, { text: 'Huỷ', callback_data: 'x' }]]); return false }
  if (k === 'live' && v === 'yes') { await answer(q.id, 'Đã bật THẬT'); return setLive(true, 'Telegram') }
  if (k === 'live' && v === 'off') { await answer(q.id, 'Đã về nháp'); return setLive(false, 'Telegram') }
  if (k === 'close' && v === 'ask') { await answer(q.id, 'Cần xác nhận'); await send('🛑 <b>Đóng TẤT CẢ vị thế của bot</b> (giá thị trường) và chuyển về NHÁP?', [[{ text: '🛑 Xác nhận đóng tất cả', callback_data: 'close:yes' }, { text: 'Huỷ', callback_data: 'x' }]]); return false }
  if (k === 'close' && v === 'yes') { await answer(q.id, 'Đã gửi lệnh đóng'); pushCmd('closeall'); ctrl.live = false; saveCtrl(); await send('🛑 Đã gửi lệnh <b>đóng tất cả</b> tới bot sàn và chuyển về NHÁP. Bot trên Mac sẽ báo khi xong.'); return true }
  if (k === 'cmd' && v === 'status') { await answer(q.id, 'Đã hỏi bot trên Mac'); pushCmd('status'); await send('🤖 Đã hỏi bot trên Mac — trả lời trong ~1 phút. Không thấy trả lời → máy Mac tắt hoặc bot chưa chạy.'); return true }
  if (k === 'menu') { await answer(q.id, ''); await menu(); return false }
  return answer(q.id, '');
}
async function onMessage(m) {
  if (String(m.chat?.id) !== TG_CHAT) return false;
  if (now() - m.date > 15 * 60) return false; // tin cũ (lúc bot nghỉ) bỏ qua
  const c = (m.text || '').trim(), lc = c.toLowerCase();
  if (lc.startsWith('/start')) {
    const p = c.split(' ')[1] || '';
    if (p.startsWith('ok_')) { await ticketCard(p.slice(3)); return false }
    if (p.startsWith('no_')) return reject(p.slice(3));
    if (p === 'live') return onCallback({ id: '0', data: 'live:on', message: m });
    if (p === 'paper') return setLive(false, 'web');
    if (p === 'closeall') return onCallback({ id: '0', data: 'close:ask', message: m });
    await menu(); return false;
  }
  if (lc.startsWith('/menu') || lc.startsWith('/trangthai')) { await menu(); return false }
  if (lc === '/that' || lc === '/bat') return onCallback({ id: '0', data: 'live:on', message: m });
  if (lc.startsWith('/nhap') || lc === '/tat') return setLive(false, 'Telegram');
  if (lc.startsWith('/dongtat')) return onCallback({ id: '0', data: 'close:ask', message: m });
  if (lc.startsWith('/')) { await send('Lệnh: /menu (bảng điều khiển) · /that (bật thật) · /nhap (về nháp) · /dongtat (đóng tất cả)'); return false }
  return false;
}

// Gọi liên tục (mỗi vài giây). Trả về true nếu control.json đổi → cần đẩy lên GitHub ngay.
export async function pollHub() {
  if (!TG_TOKEN || !TG_CHAT) return false;
  await ensureBotName();
  const j = await api('getUpdates', { offset: hs.offset || 0, timeout: 0, allowed_updates: ['message', 'callback_query'] });
  if (!j.ok) return false;
  let changed = false;
  for (const u of j.result || []) {
    hs.offset = u.update_id + 1; saveHS();
    try {
      if (u.callback_query) { if (await onCallback(u.callback_query) === true) changed = true }
      else if (u.message) { if (await onMessage(u.message) === true) changed = true }
    } catch (e) { console.log('hub lỗi', e.message) }
  }
  return changed;
}
