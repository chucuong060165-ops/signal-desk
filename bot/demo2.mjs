// Gửi 1 lần: ảnh lệnh DEMO (BTC SHORT H4 ngày 10/11, dữ liệu thật) để kiểm tra định dạng mới.
import fs from 'node:fs';
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
if (fs.existsSync('.demo2') || !TG_TOKEN || !TG_CHAT) process.exit(0);
const { chartPNG } = await import('./chart.mjs');
const end = Date.UTC(2026, 10, 10, 16);
const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=4h&endTime=${end - 1}&limit=80`);
const c = (await r.json()).map(a => ({ t: a[0] / 1000, o: +a[1], h: +a[2], l: +a[3], c: +a[4] }));
const entry = 73180, sl = 75076.95, risk = sl - entry;
let lo = 1e18; for (const b of c.slice(-56, -1)) lo = Math.min(lo, b.l);
const png = chartPNG(c, { entry, sl, tp1: entry - risk, tp2: entry - 3 * risk, d: -1, zone: [lo, lo], title: 'BTCUSDT · H4 · SHORT', sub: 'DEMO · Phá vỡ xu hướng 55 nến + EMA200' });
const cap = `🧪 <b>[DEMO định dạng mới]</b>
🚀 <b>BTC SHORT</b> · Phá vỡ xu hướng H4
Nến H4 đóng 10/11 23:00 (giờ VN)

Entry: <code>73180.0</code>
SL: <code>75077.0</code> (2.59%)
Chốt 50%: <code>${(entry - risk).toFixed(1)}</code> (1R) rồi dời SL về entry
Gồng: trailing 3×ATR, mục tiêu tham khảo <code>${(entry - 3 * risk).toFixed(1)}</code> (3R)

Vốn 20U, rủi ro 2% → lệnh ≈ 15U · ký quỹ 3U → đòn bẩy ≈ x6

📌 <b>Lý do:</b> Nến H4 đóng dưới đáy 55 nến (${lo.toFixed(1)}) và dưới EMA200, khung D1 cũng đang giảm. SL 2×ATR trên entry. Kết quả thật: +4.06R.`;
const fd = new FormData(); fd.append('chat_id', TG_CHAT); fd.append('parse_mode', 'HTML'); fd.append('caption', cap); fd.append('photo', new Blob([png], { type: 'image/png' }), 'lenh.png');
const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
console.log('sendPhoto', res.status, res.ok ? '' : await res.text());
fs.writeFileSync('.demo2', '1');
