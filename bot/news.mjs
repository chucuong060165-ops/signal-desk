// "Người quan sát": chạy liên tục ~5h50', quét mỗi 30 giây.
// 1) Tin tức: kênh Coffee Crypto News (tiếng Việt), Watcher Guru, Wu Blockchain (lọc tin quan trọng)
// 2) Lịch tin vĩ mô Mỹ (ForexFactory): lịch sáng 7h, nhắc trước 30 phút
// 3) Cú sập/tăng đột ngột BTC, ETH: phân loại quét thanh khoản hay phá thật, kèm tin, OI, thanh lý (OKX)
// 4) Cứ 10 phút chạy bot tín hiệu (signal.mjs) như cũ
import fs from 'node:fs';
import { execSync, spawnSync } from 'node:child_process';
import { pollHub } from './hub.mjs';

const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
const LOOP_MIN = +(process.env.LOOP_MIN || 350);
const STATE = 'news-state.json';
const st = fs.existsSync(STATE) ? JSON.parse(fs.readFileSync(STATE, 'utf8')) : {};
st.seen ||= {}; st.cal ||= {}; st.shock ||= {}; st.day ||= '';
const save = () => fs.writeFileSync(STATE, JSON.stringify(st));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const esc = s => String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const vnTime = ms => new Date(ms + 7 * 3600e3).toISOString().slice(11, 16);
const vnDate = ms => new Date(ms + 7 * 3600e3).toISOString().slice(0, 10);
const f1 = x => x >= 1000 ? Math.round(x).toLocaleString('en-US') : x.toFixed(2);

async function get(url, json = true) {
  for (let a = 0; a < 2; a++) {
    try {
      const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(10000) });
      if (r.ok) return json ? r.json() : r.text();
    } catch { }
    await sleep(1500);
  }
  return null;
}
async function tg(text) {
  if (!TG_TOKEN || !TG_CHAT) { console.log('[TG]\n' + text); return }
  try {
    await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML', disable_web_page_preview: true }) });
  } catch (e) { console.log('TG lỗi', e.message) }
}

// ---------- 1. Tin Telegram ----------
const CHANNELS = [
  { id: 'coffeecryptonews', name: '☕ Coffee Crypto News', all: true },
  { id: 'WatcherGuru', name: '👀 Watcher Guru' },
  { id: 'wublockchainenglish', name: '🧱 Wu Blockchain' },
];
// Tin "có thể làm giá chạy mạnh" — chỉ những tin này mới gửi (kênh tiếng Anh)
const HOT = /\b(fed|fomc|powell|rate cut|rate hike|interest rate|cpi|ppi|inflation|nonfarm|non-farm|payrolls|jobless|unemployment|gdp|sec\b|etf|blackrock|tariff|trump|war|iran|israel|russia|china|strike|attack|sanction|hack|hacked|exploit|drain|stolen|liquidat|bankrupt|insolven|halt|suspend|delist|tether|usdt|stablecoin|reserve|strategy|saylor|microstrategy|mt\.? ?gox|government|treasury|whale|binance|coinbase|crash|plunge|dump|surge|soar|all-time high|ath)\b/i;
const IMPORTANT = /^(BREAKING|JUST IN|⚡|🚨)/i;
// Tin đỏ: thứ thật sự làm BTC/ETH chạy mạnh (vĩ mô Mỹ, Fed, chiến tranh, hack lớn, ETF, quỹ lớn bán/mua)
const RED = /(fed\b|fomc|powell|rate cut|rate hike|interest rate|cpi\b|ppi\b|nonfarm|non-farm|payrolls|unemployment rate|lãi suất|cắt giảm|tăng lãi|lạm phát|việc làm|bảng lương|fomc|cpi|pce|tariff|thuế quan|war\b|chiến tranh|missile|tên lửa|invade|tấn công|hack|exploit|bị hack|sec\b|etf\b|blackrock|strategy|saylor|treasury|bộ tài chính|tether|usdt|liquidat|thanh lý|bankrupt|phá sản|halt|suspend|tạm dừng|emergency|khẩn cấp|ban\b|cấm)/i;
const NOISE = /(giveaway|airdrop|meme|nft|price prediction|dự đoán giá|warren buffett|celebrity|follow us|join)/i;
const news = []; // {ms, src, text}

function parseChannel(html, ch) {
  const out = [];
  for (const part of html.split('data-post="').slice(1)) {
    const id = part.slice(0, part.indexOf('"'));
    const m = part.match(/js-message_text[^>]*>([\s\S]*?)<\/div>/);
    const t = part.match(/datetime="([^"]+)"/);
    if (!m || !t) continue;
    const text = m[1].replace(/<br\s*\/?>/g, '\n').replace(/<[^>]+>/g, '').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
    out.push({ id, ms: Date.parse(t[1]), text, ch });
  }
  return out;
}
async function pollNews(first) {
  for (const ch of CHANNELS) {
    const html = await get('https://t.me/s/' + ch.id, false);
    if (!html) continue;
    const posts = parseChannel(html, ch);
    st.seen[ch.id] ||= [];
    for (const p of posts) {
      if (st.seen[ch.id].includes(p.id)) continue;
      st.seen[ch.id].push(p.id);
      news.push({ ms: p.ms, src: ch.name, text: p.text });
      const fresh = Date.now() - p.ms < 3 * 3600e3;
      // lần đầu khởi động: chỉ ghi nhớ, không gửi bù tin cũ
      if (first && !st.started) continue;
      if (!fresh) continue;
      const hot = HOT.test(p.text), imp = IMPORTANT.test(p.text);
      // chỉ tin đỏ: Coffee (tiếng Việt) lọc theo từ khóa đỏ; kênh tiếng Anh phải là BREAKING/JUST IN + từ khóa đỏ
      const red = RED.test(p.text) && !NOISE.test(p.text);
      if (!(ch.all ? red : (imp && red))) continue;
      const short = p.text.length > 600 ? p.text.slice(0, 600) + '…' : p.text;
      await tg(`🔴 <b>${ch.name}</b> · ${vnTime(p.ms)}\n${esc(short)}`);
    }
    st.seen[ch.id] = st.seen[ch.id].slice(-200);
  }
  st.started = true;
}
const recentNews = (ms, win = 40 * 60e3) => news.filter(n => Math.abs(n.ms - ms) <= win && (HOT.test(n.text) || n.src.includes('Coffee')));

// ---------- 2. Lịch tin vĩ mô ----------
let cal = [], calAt = 0;
async function pollCalendar() {
  if (Date.now() - calAt > 30 * 60e3) {
    const j = await get('https://nfs.faireconomy.media/ff_calendar_thisweek.json');
    if (Array.isArray(j)) { cal = j.filter(e => e.country === 'USD' && e.impact === 'High').map(e => ({ ...e, ms: Date.parse(e.date) })); calAt = Date.now() }
  }
  const now = Date.now(), today = vnDate(now), hourVN = +vnTime(now).slice(0, 2);
  // 7h sáng: lịch tin hôm nay (thứ 2: cả tuần)
  if (st.day !== today && hourVN >= 7) {
    st.day = today;
    const isMon = new Date(now + 7 * 3600e3).getUTCDay() === 1;
    const list = cal.filter(e => isMon ? e.ms > now - 3600e3 : vnDate(e.ms) === today);
    const lines = list.map(e => `• ${isMon ? vnDate(e.ms).slice(5) + ' ' : ''}${vnTime(e.ms)} — ${esc(e.title)}${e.forecast ? ` (dự báo ${esc(e.forecast)}, trước ${esc(e.previous)})` : ''}`);
    if (lines.length) await tg(`🗓 <b>Lịch tin đỏ ${isMon ? 'tuần này' : 'hôm nay'}</b> (giờ VN)\n${lines.join('\n')}\n\nQuy tắc: 30 phút trước tin không mở lệnh mới; lệnh đang chạy thì dời SL về entry hoặc giảm khối lượng.`);
  }
  for (const e of cal) {
    const dt = e.ms - now;
    for (const [lead, label] of [[120, '2 tiếng'], [30, '30 phút']]) {
      const key = e.title + '|' + lead + '|' + e.ms;
      if (dt > 0 && dt <= lead * 60e3 + 30e3 && dt > (lead === 120 ? 35 : 0) * 60e3 && !st.cal[key]) {
        st.cal[key] = 1;
        await tg(lead === 120
          ? `⏰ <b>Còn ~2 tiếng ra tin đỏ: ${esc(e.title)}</b> (${vnTime(e.ms)} VN)\nDự báo: ${esc(e.forecast || '—')} · Kỳ trước: ${esc(e.previous || '—')}\n👉 Lệnh đang chạy: cân nhắc chốt bớt / dời SL về entry trước giờ tin. Lệnh chờ gần giá: cân nhắc hủy.`
          : `⏰ <b>30 phút nữa: ${esc(e.title)}</b> — không vào lệnh mới tới khi nến M15 sau tin đóng cửa.`);
      }
    }
  }
  for (const k of Object.keys(st.cal)) if (+k.match(/\d{12,}$/)?.[0] < now - 7 * 86400e3) delete st.cal[k];
}

// ---------- 3. Cú sập / tăng đột ngột ----------
const COINS = { BTCUSDT: { okx: 'BTC', ctVal: 0.01 }, ETHUSDT: { okx: 'ETH', ctVal: 0.1 } };
const kl = async (s, iv, n) => (await get(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&limit=${n}`) || []).map(a => ({ t: a[0], o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5], tb: +a[9] }));
function atr(c, n = 96) { let a = 0; for (let i = 0; i < c.length; i++) { const tr = i ? Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c)) : c[i].h - c[i].l; a = i ? (a * (n - 1) + tr) / n : tr } return a }

async function derivs(coin, sinceMs) {
  const o = {};
  const oi = await get(`https://www.okx.com/api/v5/rubik/stat/contracts/open-interest-volume?ccy=${coin.okx}&period=5m`);
  if (oi?.data?.length > 4) { const d = oi.data.map(x => [+x[0], +x[1]]).sort((a, b) => a[0] - b[0]); const now = d.at(-1)[1], before = d.filter(x => x[0] <= sinceMs - 5 * 60e3).at(-1)?.[1] || d.at(-5)[1]; o.oiPct = (now / before - 1) * 100 }
  const lq = await get(`https://www.okx.com/api/v5/public/liquidation-orders?instType=SWAP&uly=${coin.okx}-USDT&state=filled&limit=100`);
  if (lq?.data) { let L = 0, S = 0; for (const g of lq.data) for (const x of g.details || []) { if (+x.ts < sinceMs - 5 * 60e3) continue; const usd = +x.sz * coin.ctVal * +x.bkPx; if (x.posSide === 'long') L += usd; else S += usd } o.liqL = L; o.liqS = S }
  const fr = await get(`https://www.okx.com/api/v5/public/funding-rate?instId=${coin.okx}-USDT-SWAP`);
  if (fr?.data?.[0]) o.funding = +fr.data[0].fundingRate * 100;
  return o;
}
// Thống kê 7 năm (BTC+ETH M15, 2019-2026, 5.878 cú biến động ≥3 ATR)
const STAT = {
  'quét': 'Quét đỉnh/đáy 12h rồi rút râu: 7 năm qua chỉ ~35% lần giá vượt tiếp râu này trong 4h → râu thường là đỉnh/đáy ngắn hạn. Nhưng đánh ngược ngay cũng chỉ ~hòa vốn (thắng 47% ở TP 1R) → đừng đuổi theo hướng cú sốc; muốn đánh ngược thì chờ nến M15 xác nhận, SL ngoài râu.',
  'phá': 'Đóng vượt mốc 12h, thân nến đặc: 7 năm qua ~83% lần giá còn tạo đỉnh/đáy mới trong 4h; bắt ngược chỉ thắng ~25% → ĐỪNG bắt dao rơi / đừng short đỉnh lúc này.',
  'không mốc': 'Biến động mạnh nhưng chưa chạm mốc 12h: không có lợi thế rõ (~50/50). Đứng ngoài, chờ giá về vùng S/D.',
};
async function pollShocks() {
  for (const [s, coin] of Object.entries(COINS)) {
    const m15 = await kl(s, '15m', 200), m1 = await kl(s, '1m', 20);
    if (m15.length < 100 || m1.length < 16) continue;
    const A = atr(m15.slice(0, -1)), w = m1.slice(-15), now = w.at(-1).c, open = w[0].o;
    const hi = Math.max(...w.map(x => x.h)), lo = Math.min(...w.map(x => x.l)), rg = hi - lo;
    const key = s;
    // theo dõi cú sốc đang mở: xác nhận khi nến M15 chứa râu đóng cửa
    const sh = st.shock[key];
    if (sh && !sh.done && Date.now() >= sh.confirmAt) await confirmShock(s, sh, m15), save();
    if (rg < 3 * A || rg / now < 0.008) continue;
    if (sh && Date.now() - sh.ms < 45 * 60e3) continue;
    const d = (open - lo) > (hi - open) ? -1 : 1, ext = d < 0 ? lo : hi;
    const prior = m15.slice(-50, -2), pLo = Math.min(...prior.map(x => x.l)), pHi = Math.max(...prior.map(x => x.h));
    const lvl = d < 0 ? pLo : pHi;
    const back = d < 0 ? (now - lo) / rg : (hi - now) / rg;
    let cls = d < 0 ? (lo < pLo ? (now > pLo ? 'quét' : 'phá') : 'không mốc') : (hi > pHi ? (now < pHi ? 'quét' : 'phá') : 'không mốc');
    const extMs = (d < 0 ? w.find(x => x.l === lo) : w.find(x => x.h === hi)).t;
    const der = await derivs(coin, w[0].t);
    const vol = w.reduce((a, x) => a + x.v, 0), tb = w.reduce((a, x) => a + x.tb, 0);
    const vAvg = m15.slice(-97, -1).reduce((a, x) => a + x.v, 0) / 96;
    const nws = recentNews(extMs), ev = cal.filter(e => Math.abs(e.ms - extMs) <= 30 * 60e3);
    const name = s.replace('USDT', '');
    let why = [];
    if (ev.length) why.push(`🗓 Trùng giờ tin Mỹ: ${ev.map(e => esc(e.title)).join(', ')}`);
    if (nws.length) why.push('📰 Tin quanh thời điểm đó:\n' + nws.slice(-3).map(n => `  • ${n.src}: ${esc(n.text.split('\n')[0].slice(0, 160))}`).join('\n'));
    if (!ev.length && !nws.length) why.push('📰 Không thấy tin nào trong ±40 phút → nhiều khả năng do thanh khoản/đòn bẩy, không phải tin.');
    let flow = [];
    if (der.oiPct !== undefined) flow.push(`OI (OKX) ${der.oiPct >= 0 ? '+' : ''}${der.oiPct.toFixed(1)}% → ${der.oiPct <= -1 ? 'đòn bẩy bị xả (thanh lý/đóng lệnh) — dấu hiệu quét' : der.oiPct >= 1 ? 'tiền mới mở vị thế theo hướng này — dấu hiệu đi thật' : 'không đổi nhiều'}`);
    if (der.liqL !== undefined) flow.push(`Thanh lý OKX ~15': Long ${f1(der.liqL / 1e6)}M$ · Short ${f1(der.liqS / 1e6)}M$`);
    if (der.funding !== undefined) flow.push(`Funding ${der.funding.toFixed(4)}%`);
    flow.push(`Vol 15' = ${(vol / vAvg).toFixed(1)}x TB · lực mua chủ động ${(100 * tb / vol).toFixed(0)}%`);
    const verdict = cls === 'quét' ? '🪤 <b>Nghiêng về QUÉT THANH KHOẢN</b> (râu đã rút về trong mốc)' : cls === 'phá' ? '🧱 <b>Nghiêng về PHÁ THẬT</b> (giá vẫn nằm ngoài mốc)' : '〰️ <b>Biến động mạnh trong biên</b>';
    await tg(`${d < 0 ? '🔻 SẬP' : '🚀 TĂNG VỌT'} <b>${name}</b> ${(100 * rg / now).toFixed(2)}% trong 15' (${(rg / A).toFixed(1)}× ATR M15)\n` +
      `${d < 0 ? 'Đáy' : 'Đỉnh'} râu: ${f1(ext)} · mốc 12h: ${f1(lvl)} · giá hiện tại: ${f1(now)} (đã rút ${(100 * back).toFixed(0)}%)\n\n${verdict} — <i>tạm thời, bot xác nhận lại khi nến M15 đóng</i>\n\n${why.join('\n')}\n\n📊 ${flow.join('\n📊 ')}\n\n📚 ${STAT[cls]}`);
    const m15start = Math.floor(extMs / 900e3) * 900e3;
    st.shock[key] = { ms: Date.now(), d, ext, lvl, extMs, confirmAt: m15start + 900e3 + 60e3, name, done: false };
    save();
  }
}
async function confirmShock(s, sh, m15) {
  const b = m15.find(x => x.t === Math.floor(sh.extMs / 900e3) * 900e3);
  if (!b || Date.now() < b.t + 900e3) return;
  sh.done = true;
  const rg = b.h - b.l || 1, d = sh.d;
  const wick = d < 0 ? (Math.min(b.o, b.c) - b.l) / rg : (b.h - Math.max(b.o, b.c)) / rg;
  const beyond = d < 0 ? b.l < sh.lvl : b.h > sh.lvl, closedIn = d < 0 ? b.c > sh.lvl : b.c < sh.lvl;
  const cls = !beyond ? 'không mốc' : closedIn ? 'quét' : 'phá';
  const tag = cls === 'quét' ? `🪤 XÁC NHẬN QUÉT THANH KHOẢN — nến M15 đóng lại trong mốc, râu ${(100 * wick).toFixed(0)}%` : cls === 'phá' ? `🧱 XÁC NHẬN PHÁ — nến M15 đóng ${d < 0 ? 'dưới' : 'trên'} mốc ${f1(sh.lvl)}, râu ${(100 * wick).toFixed(0)}%` : '〰️ Nến M15 đóng trong biên — không có lợi thế';
  const note = cls === 'quét' && wick >= 0.5 ? 'Râu dài: 7 năm qua chỉ 35% lần bị vượt trong 4h. Có thể dùng râu làm mốc SL cho lệnh ngược, nhưng chỉ vào khi có setup của bot/vùng S/D.'
    : cls === 'phá' && wick < 0.2 ? 'Thân đặc đóng ngoài mốc: 83% lần còn đi tiếp trong 4h. Không bắt ngược.' : STAT[cls];
  await tg(`✅ <b>${sh.name}</b> ${tag}\nGiá đóng M15: ${f1(b.c)} · ${d < 0 ? 'đáy' : 'đỉnh'} râu ${f1(sh.ext)}\n📚 ${note}`);
}

// ---------- 4. Vòng lặp ----------
const t0 = Date.now(); let lastSignal = 0, lastNews = 0, lastGit = Date.now(), first = true;
const codeHash = () => { try { return execSync('git rev-parse HEAD:bot HEAD:.github').toString().trim() } catch { return '' } };
const code0 = codeHash();
// ===== BOT CANH LỖI: theo dõi mọi bộ phận, tự sửa được thì sửa, không thì báo (mỗi lỗi tối đa 1 lần/giờ) =====
const H = { fail: {}, sent: {} };
async function health(key, okNow, msg) {
  if (okNow) { if ((H.fail[key] || 0) >= 3 && H.sent[key]) await tg(`✅ Đã ổn lại: ${msg}`); H.fail[key] = 0; return }
  H.fail[key] = (H.fail[key] || 0) + 1;
  if (H.fail[key] >= 3 && Date.now() - (H.sent[key] || 0) > 3600e3) { H.sent[key] = Date.now(); await tg(`⚠️ <b>Bot canh lỗi</b>: ${msg} (lỗi ${H.fail[key]} lần liên tiếp)`) }
}
async function selfCheck() {
  // 1) dữ liệu giá Binance
  const k = await get('https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT');
  await health('price', !!k?.price, 'không lấy được giá từ Binance');
  // 2) file tín hiệu hợp lệ + lệnh đang mở vẫn được quản lý
  try {
    const sg = JSON.parse(fs.readFileSync('signals.json', 'utf8'));
    const stuck = sg.filter(t => t.kind === 'trend' && !t.done && t.lastT && Date.now() / 1000 - t.lastT > ({ H4: 3, D1: 2 }[t.tf] || 3) * ({ H4: 14400, D1: 86400 }[t.tf] || 14400));
    await health('manage', !stuck.length, `lệnh ${stuck.map(t => t.id).join(', ')} không được cập nhật trailing — kiểm tra signal.mjs`);
  } catch (e) { await health('sigfile', false, 'signals.json hỏng: ' + e.message) }
  // 3) status.json mới
  try { const s2 = JSON.parse(fs.readFileSync('status.json', 'utf8')); await health('status', Date.now() / 1000 - s2.updated < 30 * 60, `status.json cũ ${Math.round((Date.now() / 1000 - s2.updated) / 60)} phút`) } catch { }
}
let gitFails = 0;
function commit() {
  try {
    execSync('git add -A && (git diff --cached --quiet || git commit -qm "Bot cập nhật") && git pull -q --rebase -X theirs && git push -q', { stdio: 'inherit' });
    gitFails = 0;
  } catch (e) {
    console.log('git lỗi', e.message); gitFails++;
    // tự sửa: huỷ rebase dở dang, lấy bản mới nhất rồi đẩy lại
    try { execSync('git rebase --abort || true; git fetch -q origin main && git rebase -X theirs origin/main && git push -q', { stdio: 'inherit' }); gitFails = 0 } catch { }
    if (gitFails >= 3) health('git', false, 'không đẩy được dữ liệu lên GitHub — web có thể không cập nhật');
  }
}
while (Date.now() - t0 < LOOP_MIN * 60e3) {
  const now = new Date();
  try {
    if (Date.now() - lastNews >= 60e3) { await pollNews(first); first = false; lastNews = Date.now() }
    await pollCalendar();
    await pollShocks();
    // bot tín hiệu: phút 2,12,22,32,42,52
    if (now.getUTCMinutes() % 10 === 2 && Date.now() - lastSignal > 5 * 60e3) {
      lastSignal = Date.now();
      const r = spawnSync('node', ['bot/signal.mjs'], { stdio: ['ignore', 'inherit', 'pipe'], timeout: 120e3 });
      const errTxt = (r.stderr || '').toString().slice(-300);
      if (errTxt) console.log(errTxt);
      await health('signal', r.status === 0, `bot tín hiệu lỗi (mã ${r.status}): <code>${esc(errTxt.split('\n').filter(Boolean).slice(-2).join(' | '))}</code>`);
      await selfCheck();
    }
  } catch (e) { console.log('Lỗi vòng lặp', e) }
  save();
  if (Date.now() - lastGit > 5 * 60e3) {
    lastGit = Date.now(); commit();
    // có code mới thì thoát để lượt sau chạy code mới
    if (codeHash() !== code0) { console.log('Có code mới → khởi động lại'); break }
  }
  // chờ tới lượt quét sau, trong lúc chờ đọc nút Duyệt/Bỏ trên Telegram mỗi 3 giây; có duyệt → đẩy lên GitHub ngay
  const until = Date.now() + 30e3 - (Date.now() % 30e3) + 2000;
  while (Date.now() < until) {
    try { if (await pollHub()) { commit(); lastGit = Date.now() } } catch (e) { console.log('hub', e.message) }
    await health('hub', true, 'đọc nút duyệt Telegram');
    await sleep(3000);
  }
}
save(); commit();
