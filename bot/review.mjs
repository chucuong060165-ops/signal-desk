import fs from 'node:fs';
// Tổng kết tuần/tháng: rút bài học từ KẾT QUẢ THẬT của bot và đề xuất chỉnh sửa.
// Mọi kết luận đều kèm số lệnh; dưới 10 lệnh chỉ ghi "chưa đủ dữ liệu".
const EXP = { 'dow-H4': 0.16, 'trend-H4': 0.16, 'trend-H6': 0.14, 'trend-D1': 0.22, 'smc-H1': 0.12, 'smc-M30': 0.08, 'sweep-H4': 0 };
const NAME = { dow: '📐 Dow+S/D', trend: '🚀 Xu hướng', smc: '🎯 SMC', sweep: '🪤 Quét mốc' };
const f2 = x => (x >= 0 ? '+' : '') + x.toFixed(2);
const vnH = s => new Date(s * 1000 + 7 * 3600e3).getUTCHours();

function stat(a) {
  const n = a.length, w = a.filter(t => t.R > 0).length, r = a.reduce((s, t) => s + t.R, 0);
  return { n, w, r, avg: n ? r / n : 0, wr: n ? Math.round(w / n * 100) : 0 };
}
const line = (lbl, s) => `${lbl}: ${s.n ? `${s.n} lệnh, thắng ${s.wr}%, ${f2(s.r)}R (${f2(s.avg)}R/lệnh)` : 'chưa có'}`;

export function buildReview(saved, sinceSec, label, uPerR) {
  const closed = saved.filter(t => t.kind && !t.demo && t.done && t.R != null && !(t.kind === 'dow' && !t.filled && t.R === 0));
  const P = closed.filter(t => (t.closeT || t.t) >= sinceSec);
  const take = P.filter(t => !t.wide && t.verdict !== 'BỎ');
  const out = [`📒 <b>Tổng kết ${label}</b>`];
  const S = stat(take);
  out.push(`\n<b>Lệnh nên vào</b> (bỏ lệnh SL rộng và lệnh ⛔): ${S.n ? `${S.n} lệnh · thắng ${S.wr}% · ${f2(S.r)}R ≈ ${f2(S.r * uPerR)}U` : 'không có lệnh nào đóng'}`);

  // 0. Bạn duyệt có tốt hơn bot không? (so lệnh bạn duyệt / bỏ qua / không kịp duyệt)
  let AP = {}; try { AP = JSON.parse(fs.readFileSync('control.json', 'utf8')).approvals || {} } catch { }
  if (Object.keys(AP).length) {
    const yes = P.filter(t => AP[t.id]?.act === 'ok'), no = P.filter(t => AP[t.id]?.act === 'no'), none = P.filter(t => !AP[t.id] && !String(t.verdict || '').startsWith('BỎ'));
    out.push(`\n<b>Duyệt tay</b>\n${line('✅ Lệnh bạn duyệt', stat(yes))}\n${line('❌ Lệnh bạn bỏ', stat(no))}\n${line('⌛ Không kịp duyệt', stat(none))}`);
    const sy = stat(yes), sn = stat(no);
    if (sy.n + sn.n >= 10) out.push(sy.avg >= sn.avg ? '→ Bạn lọc tốt: lệnh duyệt hơn lệnh bỏ ' + f2(sy.avg - sn.avg) + 'R/lệnh.' : '→ Lệnh bạn BỎ lại tốt hơn lệnh bạn duyệt ' + f2(sn.avg - sy.avg) + 'R/lệnh — cân nhắc duyệt theo bot nhiều hơn.');
  }

  // 1. Từng chiến lược so với backtest (dùng toàn bộ lịch sử để đủ mẫu)
  const rows = [];
  for (const k of Object.keys(EXP)) {
    const [kind, tf] = k.split('-');
    const p = stat(P.filter(t => t.kind === kind && t.tf === tf)), all = stat(closed.filter(t => t.kind === kind && t.tf === tf && !t.wide));
    if (!p.n && !all.n) continue;
    let flag = '';
    if (all.n >= 15 && all.avg < EXP[k] - 0.3) flag = ' ⚠️ kém xa backtest';
    else if (all.n >= 15 && all.avg >= EXP[k]) flag = ' ✅ đúng/hơn backtest';
    rows.push(`${NAME[kind]} ${tf}: kỳ này ${p.n ? `${p.n} lệnh ${f2(p.r)}R` : '—'} · từ đầu ${all.n} lệnh ${f2(all.avg)}R/lệnh (backtest ${f2(EXP[k])})${flag}`);
  }
  if (rows.length) out.push('\n<b>Từng chiến lược</b>\n' + rows.join('\n'));

  // 2. Bài học (từ toàn bộ lịch sử, chỉ kết luận khi đủ mẫu)
  const L = [], fix = [];
  const by = (arr, key) => { const m = {}; for (const t of arr) (m[key(t)] ??= []).push(t); return m };
  const enough = a => a.length >= 10;
  // Thẩm định có đúng không
  const V = by(closed.filter(t => !t.wide && t.verdict), t => t.verdict.split(' ')[0] + ' ' + (t.verdict.split(' ')[1] || ''));
  const full = closed.filter(t => !t.wide && t.verdict === 'VÀO ĐỦ'), half = closed.filter(t => !t.wide && t.verdict === 'VÀO ½'), skip = closed.filter(t => t.verdict === 'BỎ');
  if (enough(full) && enough(skip)) {
    const a = stat(full), b = stat(skip);
    L.push(`Thẩm định: lệnh 🟢 VÀO ĐỦ ${f2(a.avg)}R/lệnh (${a.n}) vs lệnh ⛔ BỎ ${f2(b.avg)}R/lệnh (${b.n}).`);
    if (b.avg > a.avg + 0.2) fix.push('Lệnh bị BỎ lại tốt hơn lệnh VÀO ĐỦ → bộ lọc thẩm định đang chặn nhầm, cần xem lại quy tắc "ngược W1/D1/H4" và "giờ tin đỏ".');
    else L.push('→ Bộ lọc thẩm định đang làm đúng việc: bỏ được lệnh xấu.');
  } else L.push(`Thẩm định: chưa đủ mẫu để đánh giá (VÀO ĐỦ ${full.length}, VÀO ½ ${half.length}, BỎ ${skip.length} lệnh; cần ≥10 mỗi loại).`);
  // Giới hạn SL ngắn có làm mất lệnh tốt không
  const wide = closed.filter(t => t.wide);
  if (enough(wide)) {
    const w = stat(wide), n = stat(closed.filter(t => !t.wide));
    L.push(`Lệnh bị lọc vì SL rộng: ${f2(w.avg)}R/lệnh (${w.n}) vs lệnh SL ngắn: ${f2(n.avg)}R/lệnh (${n.n}).`);
    if (w.avg > n.avg + 0.15 && w.avg > 0.1) fix.push(`Lệnh SL rộng đang tốt hơn hẳn → cân nhắc nới giới hạn SL (hiện 800/30) hoặc đánh các lệnh này với ký quỹ nhỏ hơn.`);
  }
  // Long vs Short
  const ls = by(closed.filter(t => !t.wide), t => t.side);
  if (enough(ls.LONG || []) && enough(ls.SHORT || [])) {
    const a = stat(ls.LONG), b = stat(ls.SHORT);
    L.push(line('LONG', a) + ' · ' + line('SHORT', b));
    if (Math.abs(a.avg - b.avg) > 0.4) fix.push(`${a.avg < b.avg ? 'LONG' : 'SHORT'} đang kém rõ rệt → ưu tiên phía còn lại, phía kém chỉ vào ½.`);
  }
  // Khung giờ
  const hr = by(closed.filter(t => !t.wide), t => { const h = vnH(t.t); return h < 6 ? '0–6h' : h < 12 ? '6–12h' : h < 18 ? '12–18h' : '18–24h' });
  const hrRows = Object.entries(hr).filter(([, a]) => a.length >= 8).map(([k, a]) => [k, stat(a)]);
  if (hrRows.length >= 2) {
    hrRows.sort((x, y) => x[1].avg - y[1].avg);
    L.push('Theo giờ VN: ' + hrRows.map(([k, s]) => `${k} ${f2(s.avg)}R (${s.n})`).join(' · '));
    const [worstK, worst] = hrRows[0];
    if (worst.avg < -0.3) fix.push(`Khung ${worstK} đang lỗ nặng (${f2(worst.avg)}R/lệnh) → cân nhắc không vào lệnh mới khung này.`);
  }
  // Chuỗi thua dài nhất
  let cur = 0, mx = 0; for (const t of closed.filter(t => !t.wide).sort((a, b) => (a.closeT || a.t) - (b.closeT || b.t))) { cur = t.R < 0 ? cur + 1 : 0; mx = Math.max(mx, cur) }
  if (mx) L.push(`Chuỗi thua dài nhất từ đầu: ${mx} lệnh liên tiếp ≈ ${f2(-mx * uPerR)}U (với cách đánh hiện tại).`);
  if (mx >= 5) fix.push(`Chuỗi thua ${mx} lệnh: với 2–3U × x100 mỗi lần thua mất ~${uPerR.toFixed(1)}U → nên có quy tắc nghỉ sau 2 lệnh thua trong ngày.`);
  // Chiến lược kém
  for (const k of Object.keys(EXP)) { const [kind, tf] = k.split('-'), a = stat(closed.filter(t => t.kind === kind && t.tf === tf && !t.wide)); if (a.n >= 15 && a.avg < EXP[k] - 0.3) fix.push(`${NAME[kind]} ${tf}: ${a.n} lệnh, ${f2(a.avg)}R/lệnh, kém backtest → đề xuất tạm tắt, kiểm tra lại.`) }

  out.push('\n<b>Bài học rút ra</b>\n' + (L.length ? L.map(x => '• ' + x).join('\n') : '• Chưa đủ dữ liệu.'));
  out.push('\n<b>Cần chỉnh sửa</b>\n' + (fix.length ? fix.map(x => '🔧 ' + x).join('\n') : '• Chưa có gì cần chỉnh — giữ nguyên, tiếp tục thu thập dữ liệu.'));
  out.push('\n<i>Muốn mình phân tích sâu hơn (xem chart từng lệnh thua) thì gửi bản tổng kết này cho Claude.</i>');
  return out.join('\n');
}
