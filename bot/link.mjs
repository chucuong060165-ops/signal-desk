// Gửi 1 lần: link trang web để ghim trong Telegram (thử tự ghim luôn).
import fs from 'node:fs';
const TG_TOKEN = process.env.TG_TOKEN, TG_CHAT = process.env.TG_CHAT;
if (fs.existsSync('.link') || !TG_TOKEN || !TG_CHAT) process.exit(0);
const text = `📌 <b>Signal Desk – trang web</b>
https://chucuong060165-ops.github.io/signal-desk/

• Chart BTC / ETH / BTC.D nhiều khung
• Ticket chờ duyệt, lịch sử lệnh
• Lịch lãi/lỗ theo ngày + winrate
• Tổng kết tuần/tháng: bài học + cần chỉnh`;
const api = m => `https://api.telegram.org/bot${TG_TOKEN}/${m}`;
const r = await (await fetch(api('sendMessage'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, text, parse_mode: 'HTML' }) })).json();
console.log('send', r.ok);
if (r.ok) {
  const p = await (await fetch(api('pinChatMessage'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chat_id: TG_CHAT, message_id: r.result.message_id, disable_notification: true }) })).json();
  console.log('pin', p.ok, p.description || '');
  fs.writeFileSync('.link', p.ok ? 'pinned' : 'sent');
}
