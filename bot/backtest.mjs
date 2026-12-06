// Backtest nhiều năm cho BTC, ETH, VÀNG (PAXG ≈ XAU) — mô phỏng đúng 4 chiến lược bot đang chạy.
// Chạy trên GitHub Actions (máy chủ đọc được Binance). Kết quả: backtest/result.json + backtest/summary.md
import fs from 'node:fs';
const SYMS = (process.env.BT_SYMS || 'PAXGUSDT,BTCUSDT,ETHUSDT').split(',');
const START = +(process.env.BT_START || Date.UTC(2019, 8, 15));
const FEE = 0.0012; // phí + trượt giá khứ hồi (theo % giá)
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function klines(s, iv) {
  const out = []; let t = START;
  for (;;) {
    let r;
    for (let a = 0; a < 5; a++) { try { r = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&startTime=${t}&limit=1000`)).json(); if (Array.isArray(r)) break } catch { } await sleep(3000) }
    if (!Array.isArray(r) || !r.length) break;
    for (const a of r) out.push({ t: a[0] / 1000, o: +a[1], h: +a[2], l: +a[3], c: +a[4], v: +a[5] });
    t = r.at(-1)[0] + 1; if (r.length < 1000) break; await sleep(120);
  }
  return out.slice(0, -1); // bỏ nến chưa đóng
}
const atr = (c, n = 14) => { const r = []; let a = 0; c.forEach((x, i) => { const tr = i ? Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)) : x.h - x.l; a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n; r.push(a) }); return r };
const ema = (v, n) => { const k = 2 / (n + 1), r = []; let e = v[0]; v.forEach(x => { e = x * k + e * (1 - k); r.push(e) }); return r };
// chỉ số nến khung lớn đã ĐÓNG tại thời điểm T (giây)
function idxAt(arr, sec) { let j = 0; return T => { while (j + 1 < arr.length && arr[j + 1].t + sec <= T) j++; return arr[j].t + sec <= T ? j : -1 } }

async function run(s) {
  const H1 = await klines(s, '1h'), H4 = await klines(s, '4h'), D1 = await klines(s, '1d'), W1 = await klines(s, '1w');
  console.log(s, H1.length, H4.length, D1.length, W1.length);
  const eD = ema(D1.map(x => x.c), 50), e4 = ema(H4.map(x => x.c), 200), eW = ema(W1.map(x => x.c), 20);
  const A1 = atr(H1), A4 = atr(H4), AD = atr(D1);
  // bias tại thời điểm T
  const bias = () => { const fD = idxAt(D1, 86400), f4 = idxAt(H4, 14400), fW = idxAt(W1, 604800); return T => { const d = fD(T), h = f4(T), w = fW(T); return { D1: d >= 55 ? (D1[d].c > eD[d] ? 1 : -1) : 0, H4: h >= 200 ? (H4[h].c > e4[h] ? 1 : -1) : 0, W1: w >= 20 ? (W1[w].c > eW[w] ? 1 : -1) : 0 } } };
  const T = [];
  const push = (strat, d, t, entry, sl, R, b, extra = {}) => T.push({ s, strat, d, t, slPct: Math.abs(entry - sl) / entry, R, b, ...extra });

  // ---- 1) Xu hướng 55 nến (H4 có lọc D1, D1) ----
  for (const [tf, C, A, sec] of [['H4', H4, A4, 14400], ['D1', D1, AD, 86400]]) {
    const e200 = ema(C.map(x => x.c), 200), B = bias(); let pos = null, lastEntry = -1e9;
    for (let i = 210; i < C.length; i++) {
      const y = C[i];
      if (pos) {
        const L = pos.d > 0;
        if (L ? y.l <= pos.stop : y.h >= pos.stop) { const u = (pos.stop - pos.e) * pos.d / pos.r; push('trend-' + tf, pos.d, pos.t, pos.e, pos.sl, pos.half ? 0.5 + 0.5 * u : u, pos.b); pos = null }
        else {
          if (!pos.half && (L ? y.h >= pos.e + pos.r : y.l <= pos.e - pos.r)) { pos.half = 1; pos.stop = L ? Math.max(pos.stop, pos.e) : Math.min(pos.stop, pos.e) }
          pos.best = L ? Math.max(pos.best, y.h) : Math.min(pos.best, y.l);
          const ns = pos.best - pos.d * 3 * A[i]; pos.stop = L ? Math.max(pos.stop, ns) : Math.min(pos.stop, ns);
        }
        if (pos) continue;
      }
      if (i - lastEntry < 6) continue;
      let hi = -1e18, lo = 1e18; for (let q = i - 55; q < i; q++) { hi = Math.max(hi, C[q].h); lo = Math.min(lo, C[q].l) }
      const d = y.c > hi && y.c > e200[i] ? 1 : y.c < lo && y.c < e200[i] ? -1 : 0; if (!d) continue;
      const b = B(y.t + sec);
      if (tf === 'H4' && b.D1 !== d) continue;
      const r = 2 * A[i]; pos = { d, e: y.c, sl: y.c - d * r, stop: y.c - d * r, r, best: y.c, half: 0, t: y.t + sec, b }; lastEntry = i;
    }
  }

  // ---- 2) SMC H1: quét swing + CHoCH ----
  {
    const S = []; for (let p = 3; p < H1.length - 3; p++) { let ph = 1, pl = 1; for (let j = p - 3; j <= p + 3; j++) { if (H1[j].h > H1[p].h) ph = 0; if (H1[j].l < H1[p].l) pl = 0 } if (ph) S.push({ hi: 1, p: H1[p].h, i: p }); if (pl) S.push({ hi: 0, p: H1[p].l, i: p }) }
    const B = bias(); let pos = null, si = 0; const conf = [];
    for (let k = 300; k < H1.length; k++) {
      const x = H1[k];
      if (pos) {
        const L = pos.d > 0;
        if (L ? x.l <= pos.stop : x.h >= pos.stop) { push('smc-H1', pos.d, pos.t, pos.e, pos.sl, pos.half ? 0.5 : -1, pos.b, { grade: pos.g }); pos = null }
        else {
          if (!pos.half && (L ? x.h >= pos.e + pos.r : x.l <= pos.e - pos.r)) { pos.half = 1; pos.stop = pos.e }
          if (x.t + 3600 - pos.t >= 72 * 3600) { const u = (x.c - pos.e) * pos.d / pos.r; push('smc-H1', pos.d, pos.t, pos.e, pos.sl, pos.half ? 0.5 + 0.5 * Math.max(0, u) : u, pos.b, { grade: pos.g }); pos = null }
        }
        if (pos) continue;
      }
      while (si < S.length && S[si].i + 3 <= k) conf.push(S[si++]);
      const a = A1[k];
      for (const d of [1, -1]) {
        let last = null; for (let q = conf.length - 1; q >= 0; q--) { const z = conf[q]; if (z.hi === (d > 0 ? 0 : 1) && z.i < k - 1) { last = z; break } }
        if (!last) continue;
        let sw = -1, ext = d > 0 ? 1e18 : -1e18;
        for (let q = k - 12; q < k; q++) { if (q <= last.i) continue; if (d > 0 ? H1[q].l < last.p : H1[q].h > last.p) { sw = q; ext = d > 0 ? Math.min(ext, H1[q].l) : Math.max(ext, H1[q].h) } }
        if (sw < 0) continue;
        let lh = null; for (let q = conf.length - 1; q >= 0; q--) { const z = conf[q]; if (z.hi === (d > 0 ? 1 : 0) && z.i < sw) { lh = z; break } }
        if (!lh) continue;
        if (!(d > 0 ? x.c > lh.p && H1[k - 1].c <= lh.p : x.c < lh.p && H1[k - 1].c >= lh.p)) continue;
        const e = x.c, sl = ext - d * 0.2 * a, r = Math.abs(e - sl); if (r < 0.3 * a || r > 6 * a) continue;
        const b = B(x.t + 3600);
        pos = { d, e, sl, stop: sl, r, half: 0, t: x.t + 3600, b, g: b.H4 === d && b.D1 === d ? 'A' : 'B' }; break;
      }
    }
  }

  // ---- 3) Dow + S/D H4: lệnh chờ ở 50% nhịp, TP 3R ----
  {
    const K = 5, B = bias(); const pend = []; let j1 = 0;
    const H = [], L = []; let hp = K;
    for (let k = 2 * K + 2; k < H4.length; k++) {
      for (; hp <= k - K; hp++) { let ph = 1, pl = 1; for (let j = hp - K; j <= hp + K; j++) { if (H4[j].h > H4[hp].h) ph = 0; if (H4[j].l < H4[hp].l) pl = 0 } if (ph) H.push({ p: H4[hp].h, i: hp }); if (pl) L.push({ p: H4[hp].l, i: hp }) }
      const x = H4[k];
      if (H.length >= 2 && L.length >= 2) {
        const hh = H.at(-1), hq = H.at(-2), ll = L.at(-1), lq = L.at(-2);
        for (const d of [1, -1]) {
          const trendOk = d > 0 ? hh.p > hq.p && ll.p > lq.p : hh.p < hq.p && ll.p < lq.p;
          const bos = d > 0 ? x.c > hh.p && H4[k - 1].c <= hh.p && ll.i > hh.i : x.c < ll.p && H4[k - 1].c >= ll.p && hh.i > ll.i;
          if (!trendOk || !bos) continue;
          const key = (d > 0 ? ll.i : hh.i) + ':' + d; if (pend.some(p => p.key === key)) continue;
          const zbot = d > 0 ? ll.p : hh.p - (hh.p - ll.p) * 0.5, ztop = d > 0 ? ll.p + (hh.p - ll.p) * 0.5 : hh.p;
          const e = d > 0 ? ztop : zbot, sl = d > 0 ? ll.p - 0.3 * A4[k] : hh.p + 0.3 * A4[k], r = Math.abs(e - sl);
          pend.push({ key, d, e, sl, r, tp: e + d * 3 * r, zbot, ztop, t: x.t + 14400, b: B(x.t + 14400), filled: 0, done: 0 });
        }
      }
    }
    // mô phỏng trên H1
    for (const p of pend) {
      let i = H1.findIndex(y => y.t >= p.t); if (i < 0) continue; const Lg = p.d > 0;
      for (; i < H1.length; i++) {
        const y = H1[i];
        if (!p.filled) {
          if (Lg ? y.c < p.zbot : y.c > p.ztop) break;
          if (y.t + 3600 - p.t > 120 * 3600) break;
          if (Lg ? y.l <= p.e : y.h >= p.e) { p.filled = 1; p.fillT = y.t } else continue;
        }
        if (Lg ? y.l <= p.sl : y.h >= p.sl) { push('dow-H4', p.d, p.fillT, p.e, p.sl, -1, p.b); break }
        if (Lg ? y.h >= p.tp : y.l <= p.tp) { push('dow-H4', p.d, p.fillT, p.e, p.sl, 3, p.b); break }
        if (y.t - p.fillT > 120 * 3600) { push('dow-H4', p.d, p.fillT, p.e, p.sl, (y.c - p.e) * p.d / p.r, p.b); break }
      }
    }
  }

  // ---- 4) Quét đáy/đỉnh TUẦN/NGÀY rồi H4 đóng lại ----
  {
    const lv = [];
    const piv = (arr, K, name, sec) => { for (let i = K; i < arr.length - K; i++) { let h = 1, l = 1; for (let j = i - K; j <= i + K; j++) { if (arr[j].h > arr[i].h) h = 0; if (arr[j].l < arr[i].l) l = 0 } const known = arr[i + K].t + sec; if (l) lv.push({ p: arr[i].l, d: 1, name, t: arr[i].t, known }); if (h) lv.push({ p: arr[i].h, d: -1, name, t: arr[i].t, known }) } };
    piv(W1, 2, 'W', 604800); piv(D1, 3, 'D', 86400);
    // lần đầu một nến H4 đóng vượt qua mốc (sau khi mốc hình thành)
    for (const z of lv) { z.broken = Infinity; for (let i = 0; i < H4.length; i++) { const y = H4[i]; if (y.t <= z.t) continue; if (z.d > 0 ? y.c < z.p : y.c > z.p) { z.broken = y.t; break } } }
    const B = bias(); const fD = idxAt(D1, 86400); let pos = null; const last = { 1: -1e18, '-1': -1e18 };
    for (let k = 20; k < H4.length; k++) {
      const x = H4[k], Tk = x.t + 14400;
      if (pos) {
        const L = pos.d > 0;
        if (L ? x.l <= pos.stop : x.h >= pos.stop) { push('sweep-H4', pos.d, pos.t, pos.e, pos.sl, pos.half ? 0.5 : -1, pos.b, { lvl: pos.n }); pos = null }
        else {
          if (!pos.half && (L ? x.h >= pos.e + pos.r : x.l <= pos.e - pos.r)) { pos.half = 1; pos.stop = pos.e }
          if (pos.half && (L ? x.h >= pos.e + 3 * pos.r : x.l <= pos.e - 3 * pos.r)) { push('sweep-H4', pos.d, pos.t, pos.e, pos.sl, 2, pos.b, { lvl: pos.n }); pos = null }
          else if (Tk - pos.t > 15 * 86400) { const u = (x.c - pos.e) * pos.d / pos.r; push('sweep-H4', pos.d, pos.t, pos.e, pos.sl, pos.half ? 0.5 + 0.5 * u : u, pos.b, { lvl: pos.n }); pos = null }
        }
        if (pos) continue;
      }
      const win = H4.slice(k - 5, k + 1), di = fD(Tk); if (di < 20) continue; const ad = AD[di];
      for (const z of lv) {
        if (z.known > win[0].t) continue;
        if (z.name === 'W' && Tk - z.t > 80 * 604800) continue;
        if (z.name === 'D' && Tk - z.t > 120 * 86400) continue;
        if (z.broken < win[0].t) continue;
        const d = z.d;
        const swept = win.some(y => d > 0 ? y.l < z.p : y.h > z.p), back = d > 0 ? x.c > z.p : x.c < z.p;
        const outside = win.filter(y => d > 0 ? y.c < z.p : y.c > z.p).length;
        if (!swept || !back || outside > 2) continue;
        if (Tk - last[d] < 86400) continue;
        const ext = d > 0 ? Math.min(...win.map(y => y.l)) : Math.max(...win.map(y => y.h));
        const e = x.c, sl = ext - d * 0.2 * ad, r = Math.abs(e - sl); if (r / e < 0.004 || r / e > 0.06) continue;
        last[d] = Tk; pos = { d, e, sl, stop: sl, r, half: 0, t: Tk, b: B(Tk), n: z.name }; break;
      }
    }
  }
  return { T, info: { H1: H1.length, from: new Date(H1[0].t * 1000).toISOString().slice(0, 10), to: new Date(H1.at(-1).t * 1000).toISOString().slice(0, 10), lastPrice: H1.at(-1).c, atrH1pct: A1.at(-1) / H1.at(-1).c, atrH4pct: A4.at(-1) / H4.at(-1).c } };
}

// ---------- tổng hợp ----------
const net = t => t.R - FEE / t.slPct;
function agg(a) {
  if (!a.length) return null;
  const n = a.length, w = a.filter(t => net(t) > 0).length, r = a.reduce((s, t) => s + net(t), 0);
  const yrs = {}; for (const t of a) { const y = new Date(t.t * 1000).getUTCFullYear(); yrs[y] = (yrs[y] || 0) + net(t) }
  const span = (Math.max(...a.map(t => t.t)) - Math.min(...a.map(t => t.t))) / 604800 || 1;
  const sl = a.map(t => t.slPct).sort((x, y) => x - y);
  return { n, win: +(100 * w / n).toFixed(1), avgR: +(r / n).toFixed(3), totR: +r.toFixed(1), yearsPos: Object.values(yrs).filter(v => v > 0).length + '/' + Object.keys(yrs).length, perWeek: +(n / span).toFixed(2), slMedPct: +(100 * sl[Math.floor(n / 2)]).toFixed(2) };
}
const res = {}, md = ['# Backtest BTC / ETH / Vàng (PAXG)', '', `Phí + trượt giá ${FEE * 100}% khứ hồi. R đã trừ phí.`, ''];
for (const s of SYMS) {
  try {
    const { T, info } = await run(s);
    const strats = [...new Set(T.map(t => t.strat))];
    const R = { info, strat: {}, regime: {}, slBuckets: {} };
    for (const st of strats) {
      const a = T.filter(t => t.strat === st);
      R.strat[st] = { all: agg(a), long: agg(a.filter(t => t.d > 0)), short: agg(a.filter(t => t.d < 0)) };
      if (st === 'smc-H1') R.strat[st].gradeA = agg(a.filter(t => t.grade === 'A'));
      // lọc chế độ: chặn LONG khi D1 và H4 cùng giảm (và SHORT khi cùng tăng)
      const blocked = a.filter(t => t.b.D1 === -t.d && t.b.H4 === -t.d), kept = a.filter(t => !(t.b.D1 === -t.d && t.b.H4 === -t.d));
      R.regime[st] = { blocked: agg(blocked), kept: agg(kept) };
      const bk = {}; for (const [lo, hi] of [[0, 0.004], [0.004, 0.007], [0.007, 0.01], [0.01, 0.015], [0.015, 0.025], [0.025, 1]]) bk[`${(lo * 100).toFixed(1)}–${(hi * 100).toFixed(1)}%`] = agg(a.filter(t => t.slPct >= lo && t.slPct < hi));
      R.slBuckets[st] = bk;
    }
    const allT = T, blk = allT.filter(t => t.b.D1 === -t.d && t.b.H4 === -t.d);
    R.total = { all: agg(allT), kept: agg(allT.filter(t => !blk.includes(t))), blocked: agg(blk) };
    res[s] = R;
    md.push(`## ${s}  (${info.from} → ${info.to}, giá cuối ${info.lastPrice}, ATR H1 ${(info.atrH1pct * 100).toFixed(2)}%, ATR H4 ${(info.atrH4pct * 100).toFixed(2)}%)`, '', '| Chiến lược | Lệnh | Thắng | R/lệnh | Tổng R | Năm lời | Lệnh/tuần | SL trung vị | LONG R/lệnh | SHORT R/lệnh | Bị lọc chế độ (R/lệnh) | Sau lọc (R/lệnh) |', '|---|---|---|---|---|---|---|---|---|---|---|---|');
    for (const st of strats) { const x = R.strat[st], g = R.regime[st]; md.push(`| ${st} | ${x.all.n} | ${x.all.win}% | ${x.all.avgR} | ${x.all.totR} | ${x.all.yearsPos} | ${x.all.perWeek} | ${x.all.slMedPct}% | ${x.long?.avgR ?? '–'} | ${x.short?.avgR ?? '–'} | ${g.blocked ? g.blocked.avgR + ' (' + g.blocked.n + ')' : '–'} | ${g.kept?.avgR ?? '–'} (${g.kept?.n ?? 0}) |`) }
    if (R.strat['smc-H1']?.gradeA) md.push('', `SMC H1 hạng A (thuận H4+D1): ${JSON.stringify(R.strat['smc-H1'].gradeA)}`);
    md.push('', `Tổng: ${JSON.stringify(R.total)}`, '');
  } catch (e) { md.push(`## ${s}: lỗi ${e.message}`); console.error(e) }
}
fs.mkdirSync('backtest', { recursive: true });
fs.writeFileSync('backtest/result.json', JSON.stringify(res, null, 1));
fs.writeFileSync('backtest/summary.md', md.join('\n'));
console.log(md.join('\n'));
