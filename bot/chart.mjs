// Vẽ ảnh lệnh kiểu TradingView (nến trắng/tím, hộp SL đỏ, hộp TP xanh) để gửi Telegram.
import { Resvg } from '@resvg/resvg-js';

const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = x => x >= 1000 ? x.toFixed(1) : x >= 10 ? x.toFixed(2) : x.toFixed(4);

// c: nến [{t,o,h,l,c}], o: {entry, sl, tp1, tp2, d, title, zone:[lo,hi]?, level?}
export function chartPNG(c, o) {
  const W = 900, H = 1000, padL = 16, padR = 110, padT = 70, padB = 60, plotW = W - padL - padR, plotH = H - padT - padB;
  const bars = c.slice(-70), fut = 22, n = bars.length + fut, bw = plotW / n;
  const farTp = Math.abs(o.tp2 - o.entry) > 2.2 * Math.abs(o.sl - o.entry); // TP gồng quá xa thì không kéo giãn chart
  const prices = [...bars.flatMap(b => [b.h, b.l]), o.entry, o.sl, o.tp1, ...(farTp ? [] : [o.tp2]), ...(o.zone || [])];
  let lo = Math.min(...prices), hi = Math.max(...prices); const m = (hi - lo) * 0.06; lo -= m; hi += m;
  const Y = p => padT + (hi - p) / (hi - lo) * plotH, X = i => padL + i * bw + bw / 2;
  const up = '#f2f2f5', dn = '#9b6dff';
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="DejaVu Sans, Liberation Sans, sans-serif">`;
  svg += `<rect width="${W}" height="${H}" fill="#0b0d12"/>`;
  // lưới + trục giá
  for (let k = 0; k <= 8; k++) { const p = lo + (hi - lo) * k / 8, y = Y(p); svg += `<line x1="${padL}" x2="${W - padR}" y1="${y}" y2="${y}" stroke="#1a1e27"/><text x="${W - padR + 8}" y="${y + 4}" fill="#6b7387" font-size="14">${fmt(p)}</text>` }
  // vùng S/D hoặc vùng bị quét
  if (o.zone) { const [a, b] = o.zone, y1 = Y(Math.max(a, b)), y2 = Y(Math.min(a, b)); svg += `<rect x="${X(Math.max(0, bars.length - 30)) - bw / 2}" y="${y1}" width="${X(bars.length - 1) - X(Math.max(0, bars.length - 30)) + bw}" height="${Math.max(2, y2 - y1)}" fill="none" stroke="#b06bff" stroke-width="2.5"/>` }
  // hộp vị thế
  const x1 = X(bars.length - 1), x2 = X(n - 1) + bw / 2, ye = Y(o.entry), ys = Y(o.sl), yt = Math.max(padT, Math.min(H - padB, Y(o.tp2))), y1 = Y(o.tp1);
  svg += `<rect x="${x1}" y="${Math.min(ye, ys)}" width="${x2 - x1}" height="${Math.abs(ys - ye)}" fill="#ff5a6a" fill-opacity="0.22"/>`;
  svg += `<rect x="${x1}" y="${Math.min(ye, yt)}" width="${x2 - x1}" height="${Math.abs(yt - ye)}" fill="#22c58b" fill-opacity="0.20"/>`;
  svg += `<line x1="${x1}" x2="${x2}" y1="${y1}" y2="${y1}" stroke="#22c58b" stroke-dasharray="6 4" stroke-width="1.5"/>`;
  svg += `<line x1="${padL}" x2="${W - padR}" y1="${ye}" y2="${ye}" stroke="#f5b942" stroke-dasharray="4 4" stroke-width="1.5"/>`;
  // nến
  bars.forEach((b, i) => { const col = b.c >= b.o ? up : dn, x = X(i), w = Math.max(2, bw * 0.62); svg += `<line x1="${x}" x2="${x}" y1="${Y(b.h)}" y2="${Y(b.l)}" stroke="${col}" stroke-width="1.4"/><rect x="${x - w / 2}" y="${Y(Math.max(b.o, b.c))}" width="${w}" height="${Math.max(1.5, Math.abs(Y(b.o) - Y(b.c)))}" fill="${col}"/>` });
  // nhãn giá bên phải
  const tag = (p, col, txt) => { const y = Y(p); svg += `<rect x="${W - padR + 2}" y="${y - 11}" width="${padR - 6}" height="22" rx="4" fill="${col}"/><text x="${W - padR + 8}" y="${y + 5}" fill="#0b0d12" font-size="14" font-weight="bold">${txt}</text>` };
  tag(o.sl, '#ff5a6a', fmt(o.sl)); if (farTp) { const yy = o.d > 0 ? padT + 11 : H - padB - 11; svg += `<rect x="${W - padR + 2}" y="${yy - 11}" width="${padR - 6}" height="22" rx="4" fill="#22c58b"/><text x="${W - padR + 6}" y="${yy + 5}" fill="#0b0d12" font-size="13" font-weight="bold">${o.d > 0 ? '↑' : '↓'}${fmt(o.tp2)}</text>` } else tag(o.tp2, '#22c58b', fmt(o.tp2));
  tag(o.tp1, '#22c58b', fmt(o.tp1)); tag(o.entry, '#f5b942', fmt(o.entry));
  // nhãn trong hộp
  svg += `<text x="${x1 + 8}" y="${(ye + ys) / 2 + 5}" fill="#ffb3bb" font-size="16" font-weight="bold">SL</text>`;
  svg += `<text x="${x1 + 8}" y="${y1 - 6}" fill="#8ff0c4" font-size="14">TP 50%</text>`;
  svg += `<text x="${x1 + 8}" y="${(ye + yt) / 2 + 5}" fill="#8ff0c4" font-size="16" font-weight="bold">${o.d > 0 ? 'LONG' : 'SHORT'}</text>`;
  // tiêu đề
  svg += `<text x="${padL}" y="34" fill="#e8eaf0" font-size="24" font-weight="bold">${esc(o.title)}</text>`;
  svg += `<text x="${padL}" y="58" fill="#8b93a7" font-size="15">${esc(o.sub || 'Signal Desk')}</text>`;
  svg += `<text x="${W - padR}" y="${H - 22}" fill="#3a4152" font-size="14" text-anchor="end">Signal Desk</text></svg>`;
  return new Resvg(svg, { font: { loadSystemFonts: true, defaultFontFamily: 'DejaVu Sans' } }).render().asPng();
}
