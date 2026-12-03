// Gửi 1 lệnh DEMO (lấy từ lệnh cũ có thật trong backtest) để kiểm tra Telegram và web. Chỉ chạy 1 lần.
import fs from 'node:fs';
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT, FILE = 'signals.json';
const saved = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : [];
if (saved.some(x => x.id === 'DEMO-BTC-trend-20261110')) { console.log('Demo đã gửi'); process.exit(0) }
async function tg(text) { if (!TG_TOKEN || !TG_CHAT) return console.log(text); const r = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML' }) }); console.log('Telegram', r.status, r.ok ? '' : await r.text()) }
const entry = 73180, sl = 75076.95, risk = sl - entry, tp1 = entry - risk, tp2 = entry - 3 * risk;
const CAP = 20, RISK = 2, MARGIN = 3, qty = (CAP * RISK / 100) / risk, val = qty * entry, lev = Math.ceil(val / MARGIN);
const t = Date.UTC(2026, 10, 10, 16) / 1000;
const msgs = [
`🧪 <b>[DEMO – lệnh cũ 10/11]</b>
🚀 <b>BTC SHORT</b> · Phá vỡ xu hướng H4
Nến H4 đóng 10/11 23:00 (giờ VN)

Entry: <code>73,180.0</code>
SL: <code>75,077.0</code> (2.59%)
Chốt 50%: <code>${tp1.toFixed(1)}</code> (1R) rồi dời SL về entry
Phần còn lại: gồng, bot nhắn mỗi lần dời trailing stop

Vốn ${CAP}U, rủi ro ${RISK}% → lệnh ≈ ${val.toFixed(0)}U · ký quỹ ${MARGIN}U → đòn bẩy ≈ x${lev}`,
`🧪 <b>[DEMO]</b> ✅ <b>BTC SHORT</b> chạm 1R <code>${tp1.toFixed(1)}</code>: chốt 50%, dời SL về entry 73,180.0, phần còn lại gồng theo trailing.`,
`🧪 <b>[DEMO]</b> 🔼 <b>BTC SHORT</b>: dời trailing stop xuống <code>66,950.0</code> (đã khoá 3.3R)`,
`🧪 <b>[DEMO]</b> ⏹ <b>BTC SHORT</b> (xu hướng) chạm trailing <code>59,675.5</code> ngày 21/11 23:00. Đã chốt nửa ở 1R trước đó.
<b>Kết quả: +4.06R</b> ≈ +${(4.06 * CAP * RISK / 100).toFixed(2)}U với vốn ${CAP}U.

Đây chỉ là tin nhắn thử. Tín hiệu thật sẽ không có nhãn DEMO.`];
for (const m of msgs) { await tg(m); await new Promise(r => setTimeout(r, 1500)) }
saved.push({ id: 'DEMO-BTC-trend-20261110', demo: 1, kind: 'trend', g: 'T', s: 'BTCUSDT', side: 'SHORT', tf: 'H4', entry, sl, tp1, tp2, rr: 1, sc: 4, qty, t: t + 14400, done: 1, res: '+4.06R',
  why: ['DEMO'], oppose: false, log: 'DEMO lấy từ lệnh cũ: H4 đóng dưới đáy 55 nến và dưới EMA200. Chốt 50% ở 1R, gồng phần còn lại bằng trailing 3×ATR, đóng 21/11 ở 59,675.5 → +4.06R.' });
fs.writeFileSync(FILE, JSON.stringify(saved, null, 1));
