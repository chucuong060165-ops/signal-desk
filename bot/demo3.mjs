// Gửi 1 lần: lệnh QUÁ KHỨ thật (ETH SMC H1 ngày 02/11/2026) theo đúng định dạng hiện tại, kèm diễn biến sau đó.
import fs from 'node:fs';
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
if (fs.existsSync('.demo3') || !TG_TOKEN || !TG_CHAT) process.exit(0);
const { chartPNG } = await import('./chart.mjs');
const T = 1793577600; // 02/11 07:00 giờ VN = lúc nến H1 đóng
const r = await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=ETHUSDT&interval=1h&endTime=${T * 1000 - 1}&limit=70`);
const c = (await r.json()).map(a => ({ t: a[0] / 1000, o: +a[1], h: +a[2], l: +a[3], c: +a[4] }));
const entry = 2274.27, sl = 2242.55, R = entry - sl, tp1 = entry + R, tp2 = entry + 2 * R, LEV = 100;
const loss = m => (m * LEV * (R / entry + 0.001)).toFixed(1);
const png = chartPNG(c, { entry, sl, tp1, tp2, d: 1, zone: [2244.48, 2253.02], title: 'ETHUSDT · H1 · LONG', sub: 'DEMO lệnh quá khứ · SMC quét thanh khoản + CHoCH' });
const cap = `🧪 <b>[DEMO – lệnh thật trong quá khứ]</b>
🎯 <b>ETH LONG</b> · SMC quét thanh khoản + CHoCH (H1)
Nến H1 đóng 11-02 07:00 (giờ VN)

Entry: <code>2274.27</code>
SL: <code>2242.55</code> (1.39%) — dưới điểm quét 2244.48
Chốt 50%: <code>${tp1.toFixed(2)}</code> (1R), dời SL về entry
Phần còn lại: giữ tối đa 72 giờ

🧭 Xu hướng: W1 ↓ · D1 ↓ · H4 ↓
⛔ <b>Thẩm định: BỎ</b> — ngược cả W1, D1, H4
✅ SL 31.7 giá (giới hạn 30, sát)
Chạm SL mất ≈ <b>${loss(2)}U</b> (2U × x100) · <b>${loss(3)}U</b> (3U × x100)

📌 <b>Lý do:</b> Giá quét đáy swing H1 2253.02 (xuống tới 2244.48) rồi nến H1 đóng vượt đỉnh swing 2272.53 = CHoCH.`;
const fd = new FormData(); fd.append('chat_id', TG_CHAT); fd.append('parse_mode', 'HTML'); fd.append('caption', cap); fd.append('photo', new Blob([png], { type: 'image/png' }), 'lenh.png');
const res = await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendPhoto`, { method: 'POST', body: fd });
console.log('sendPhoto', res.status, res.ok ? '' : await res.text());
const txt = `🧪 <b>[DEMO] Diễn biến lệnh ETH LONG 02/11</b>
✅ 10:00 chạm 1R ${tp1.toFixed(2)}: chốt 50%, SL về entry
⏹ 22:00 giá quay về entry → đóng phần còn lại
<b>Kết quả: +0.5R</b> (với 3U × x100 ≈ +${(loss(3) * 0.5).toFixed(1)}U)

Bài học: lệnh này may mắn có lời dù bot chấm ⛔ BỎ (ngược cả 3 khung). Tính trên nhiều lệnh, kiểu ngược xu hướng thua nhiều hơn thắng.
Thống kê 60 ngày qua: SMC H1 ra 12 lệnh BTC+ETH, nhưng chỉ 2 lệnh có SL sát giới hạn 800/30 giá của bạn — thị trường đang biến động mạnh nên SL tự nhiên thường rộng hơn.`;
await fetch(`https://api.telegram.org/bot${TG_TOKEN}/sendMessage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text: txt, parse_mode: 'HTML' }) });
fs.writeFileSync('.demo3', '1');
