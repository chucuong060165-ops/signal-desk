// Backtest 3 — Đánh nhanh tại hỗ trợ / kháng cự H1 & H4 (giá chạm vùng rồi quay đầu hoặc đi ngang)
// Vào trên nến H1 đã đóng. Vùng = đỉnh/đáy swing H4 (30 ngày) và H1 (7 ngày), gộp vùng gần nhau.
// So 2 mức phí: taker 0,12% (lệnh thị trường) và maker 0,04% (đặt lệnh chờ sẵn ở vùng).
import fs from 'node:fs';
const SYMS = (process.env.BT_SYMS || 'BTCUSDT,ETHUSDT,PAXGUSDT').split(',');
const START = +(process.env.BT_START || Date.UTC(2019, 8, 15)), SPLIT = Date.UTC(2023, 0, 1) / 1000;
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function klines(s, iv) { const out = []; let t = START; for (;;) { let r; for (let a = 0; a < 5; a++) { try { r = await (await fetch(`https://data-api.binance.vision/api/v3/klines?symbol=${s}&interval=${iv}&startTime=${t}&limit=1000`)).json(); if (Array.isArray(r)) break } catch { } await sleep(3000) } if (!Array.isArray(r) || !r.length) break; for (const a of r) out.push({ t: a[0] / 1000, o: +a[1], h: +a[2], l: +a[3], c: +a[4] }); t = r.at(-1)[0] + 1; if (r.length < 1000) break; await sleep(100) } return out.slice(0, -1) }
const atr = (c, n = 14) => { const r = []; let a = 0; c.forEach((x, i) => { const tr = i ? Math.max(x.h - x.l, Math.abs(x.h - c[i - 1].c), Math.abs(x.l - c[i - 1].c)) : x.h - x.l; a = i < n ? (a * i + tr) / (i + 1) : (a * (n - 1) + tr) / n; r.push(a) }); return r };
const ema = (v, n) => { const k = 2 / (n + 1), r = []; let e = v[0]; v.forEach(x => { e = x * k + e * (1 - k); r.push(e) }); return r };
function adx(c, n = 14) { const out = [0]; let tr = 0, pd = 0, md = 0, ax = 0; for (let i = 1; i < c.length; i++) { const up = c[i].h - c[i - 1].h, dn = c[i - 1].l - c[i].l, t = Math.max(c[i].h - c[i].l, Math.abs(c[i].h - c[i - 1].c), Math.abs(c[i].l - c[i - 1].c)); tr = tr - tr / n + t; pd = pd - pd / n + (up > dn && up > 0 ? up : 0); md = md - md / n + (dn > up && dn > 0 ? dn : 0); const pdi = 100 * pd / (tr || 1), mdi = 100 * md / (tr || 1), dx = 100 * Math.abs(pdi - mdi) / ((pdi + mdi) || 1); ax = i < 2 * n ? dx : (ax * (n - 1) + dx) / n; out.push(ax) } return out }
const mean = a => a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0;
function agg(T, fee) { if (!T.length) return { n: 0 }; const r = T.map(t => t.R - fee / t.slPct), w = r.filter(x => x > 0).length; const yrs = {}; T.forEach((t, i) => { const y = new Date(t.t * 1000).getUTCFullYear(); yrs[y] = (yrs[y] || 0) + r[i] }); const span = Math.max(1, (T.at(-1).t - T[0].t) / (365.25 * 86400)); return { n: T.length, perYear: +(T.length / span).toFixed(0), win: +(100 * w / T.length).toFixed(1), avgR: +mean(r).toFixed(3), yearsPos: Object.values(yrs).filter(v => v > 0).length + '/' + Object.keys(yrs).length } }
const ix = (arr, sec) => { let j = 0; return T => { while (j + 1 < arr.length && arr[j + 1].t + sec <= T) j++; return arr[j].t + sec <= T ? j : -1 } };
function pivots(c, K) { const P = []; for (let p = K; p < c.length - K; p++) { let h = 1, l = 1; for (let q = p - K; q <= p + K; q++) { if (c[q].h > c[p].h) h = 0; if (c[q].l < c[p].l) l = 0 } if (h) P.push({ p: c[p].h, hi: 1, t: c[p].t, known: c[p + K].t }); if (l) P.push({ p: c[p].l, hi: 0, t: c[p].t, known: c[p + K].t }) } return P }

const VAR = [
  { k: 'A', name: 'Chạm vùng + đóng giữ vùng, TP 1R', rej: 0, side: 0, adx: 0, tp: 1 },
  { k: 'B', name: '+ nến từ chối (râu ≥ 50%), TP 1R', rej: 1, side: 0, adx: 0, tp: 1 },
  { k: 'C', name: '+ thị trường đi ngang (ADX H4 < 20), TP 1.5R', rej: 1, side: 0, adx: 1, tp: 1.5 },
  { k: 'D', name: '+ chỉ thuận D1 (mua hỗ trợ khi tăng, bán kháng cự khi giảm), TP 1.5R', rej: 1, side: 1, adx: 0, tp: 1.5 },
  { k: 'E', name: 'Đi ngang + thuận D1, TP 1.5R', rej: 1, side: 1, adx: 1, tp: 1.5 },
  { k: 'F', name: 'Đi ngang, TP = vùng đối diện (tối thiểu 1R)', rej: 1, side: 0, adx: 1, tp: 'opp' },
  { k: 'G', name: 'Chỉ vùng H4 mạnh (≥2 lần chạm), thuận D1, TP 2R', rej: 1, side: 1, adx: 0, tp: 2, strong: 1 },
];
const RES = {}, MD = ['# Backtest 3 — Đánh nhanh tại hỗ trợ/kháng cự H1 & H4', '', 'Vào khi nến H1 đóng tại vùng. SL ngoài vùng 0,5 ATR H1. Giữ tối đa 24 giờ. Kết quả theo 2 mức phí: **taker 0,12%** (vào lệnh thị trường) và **maker 0,04%** (đặt lệnh chờ sẵn ở vùng). Học 2019–2022 / kiểm tra 2023–nay.', ''];
for (const s of SYMS) {
  const H1 = await klines(s, '1h'), H4 = await klines(s, '4h'), D1 = await klines(s, '1d');
  const A1 = atr(H1), A4 = atr(H4), X4 = adx(H4), eD = ema(D1.map(x => x.c), 50);
  const P4 = pivots(H4, 5), P1 = pivots(H1, 5);
  const f4 = ix(H4, 14400), fD = ix(D1, 86400);
  const out = {};
  for (const V of VAR) {
    const f4 = ix(H4, 14400), fD = ix(D1, 86400);
    const T = []; let pos = null, cool = 0, p4 = 0, p1 = 0; const L4 = [], L1 = [];
    for (let k = 300; k < H1.length; k++) {
      const x = H1[k], Tk = x.t + 3600, a = A1[k];
      if (pos) {
        const Lg = pos.d > 0;
        if (Lg ? x.l <= pos.sl : x.h >= pos.sl) { T.push({ t: pos.t, R: -1, slPct: pos.r / pos.e }); pos = null }
        else if (Lg ? x.h >= pos.tp : x.l <= pos.tp) { T.push({ t: pos.t, R: Math.abs(pos.tp - pos.e) / pos.r, slPct: pos.r / pos.e }); pos = null }
        else if (Tk - pos.t >= 24 * 3600) { T.push({ t: pos.t, R: (x.c - pos.e) * pos.d / pos.r, slPct: pos.r / pos.e }); pos = null }
        if (pos) continue;
      }
      if (k < cool) continue;
      while (p4 < P4.length && P4[p4].known <= Tk) L4.push(P4[p4++]);
      while (p1 < P1.length && P1[p1].known <= Tk) L1.push(P1[p1++]);
      const lv = [...L4.filter(z => Tk - z.t < 30 * 86400).map(z => ({ ...z, tf: 4 })), ...L1.filter(z => Tk - z.t < 7 * 86400).map(z => ({ ...z, tf: 1 }))];
      const j4 = f4(Tk), jd = fD(Tk); if (j4 < 30 || jd < 55) continue;
      if (V.adx && X4[j4] >= 20) continue;
      const bD = D1[jd].c > eD[jd] ? 1 : -1;
      const rg = x.h - x.l || 1e-9;
      for (const d of [1, -1]) {
        if (V.side && bD !== d) continue;
        // vùng hỗ trợ (d>0) = đáy swing; kháng cự (d<0) = đỉnh swing
        const cand = lv.filter(z => z.hi === (d > 0 ? 0 : 1));
        let best = null;
        for (const z of cand) {
          const touch = d > 0 ? x.l <= z.p + 0.15 * a && x.l >= z.p - 0.6 * a && x.c > z.p : x.h >= z.p - 0.15 * a && x.h <= z.p + 0.6 * a && x.c < z.p;
          if (!touch) continue;
          if (V.strong) { if (z.tf !== 4) continue; const hits = cand.filter(y => Math.abs(y.p - z.p) < 0.5 * A4[j4]).length; if (hits < 2) continue }
          if (!best || (z.tf > best.tf)) best = z;
        }
        if (!best) continue;
        if (V.rej) { const wick = d > 0 ? (Math.min(x.o, x.c) - x.l) / rg : (x.h - Math.max(x.o, x.c)) / rg; if (wick < 0.5) continue }
        const e = x.c, sl = best.p - d * 0.5 * a, r = Math.abs(e - sl); if (r / e < 0.0015 || r / e > 0.03) continue;
        let tp = e + d * (V.tp === 'opp' ? 0 : V.tp) * r;
        if (V.tp === 'opp') { const opp = lv.filter(z => z.hi === (d > 0 ? 1 : 0) && (d > 0 ? z.p > e : z.p < e)).sort((a1, b1) => Math.abs(a1.p - e) - Math.abs(b1.p - e))[0]; if (!opp) continue; tp = opp.p - d * 0.1 * a; if (Math.abs(tp - e) < r) continue }
        pos = { d, e, sl, r, tp, t: Tk }; cool = k + 2; break;
      }
    }
    const IS = T.filter(t => t.t < SPLIT), OS = T.filter(t => t.t >= SPLIT);
    const sl = T.map(t => t.slPct).sort((a1, b1) => a1 - b1);
    out[V.k] = { name: V.name, taker: agg(T, 0.0012), maker: agg(T, 0.0004), gross: agg(T, 0), osTaker: agg(OS, 0.0012), osMaker: agg(OS, 0.0004), isMaker: agg(IS, 0.0004), slMedPct: sl.length ? +(100 * sl[sl.length >> 1]).toFixed(2) : 0 };
  }
  // ---- Thống kê: chạm vùng H1/H4 thì quay đầu, đi ngang hay phá? (12 nến H1 sau khi chạm) ----
  const st = {}; { const f4 = ix(H4, 14400), fD = ix(D1, 86400); let p4 = 0, p1 = 0; const L4 = [], L1 = [], used = new Set();
    for (let k = 300; k < H1.length - 13; k++) {
      const x = H1[k], Tk = x.t + 3600, a = A1[k];
      while (p4 < P4.length && P4[p4].known <= Tk) L4.push(P4[p4++]); while (p1 < P1.length && P1[p1].known <= Tk) L1.push(P1[p1++]);
      const jd = fD(Tk), j4 = f4(Tk); if (jd < 55 || j4 < 30) continue; const bD = D1[jd].c > eD[jd] ? 1 : -1, side = X4[j4] < 20 ? 'đi ngang' : 'có xu hướng';
      for (const [L, tf, age] of [[L4, 'H4', 30], [L1, 'H1', 7]]) for (const z of L) {
        if (Tk - z.t > age * 86400 || used.has(z)) continue; const d = z.hi ? -1 : 1; // hỗ trợ → kỳ vọng bật lên
        const touch = d > 0 ? x.l <= z.p + 0.15 * a && x.h > z.p : x.h >= z.p - 0.15 * a && x.l < z.p; if (!touch) continue; used.add(z);
        let res = 'đi ngang'; for (let q = k + 1; q <= k + 12; q++) { const y = H1[q]; if (d > 0 ? y.c < z.p - 0.5 * a : y.c > z.p + 0.5 * a) { res = 'phá'; break } if (d > 0 ? y.h >= z.p + 1.5 * a : y.l <= z.p - 1.5 * a) { res = 'quay đầu'; break } }
        for (const key of [tf + ' tất cả', tf + ' · ' + (bD === d ? 'thuận D1' : 'ngược D1'), tf + ' · thị trường ' + side]) { (st[key] ??= { n: 0, 'quay đầu': 0, 'đi ngang': 0, 'phá': 0 }); st[key].n++; st[key][res]++ }
      } } }
  out.touch = st;
  RES[s] = out;
  MD.push(`### ${s}: chạm hỗ trợ/kháng cự rồi thì sao? (trong 12 giờ sau khi chạm)`, '', '| Loại vùng | Lần chạm | Quay đầu ≥1,5 ATR | Đi ngang | Phá qua |', '|---|---|---|---|---|', ...Object.entries(st).map(([k, v]) => `| ${k} | ${v.n} | ${(100 * v['quay đầu'] / v.n).toFixed(0)}% | ${(100 * v['đi ngang'] / v.n).toFixed(0)}% | ${(100 * v['phá'] / v.n).toFixed(0)}% |`), '');
  MD.push(`## ${s}`, '', '| Biến thể | Lệnh/năm | Thắng | R/lệnh (taker) | R/lệnh (maker) | Trước phí | Kiểm tra 23–26 (maker) | Năm lời (maker) | SL trung vị |', '|---|---|---|---|---|---|---|---|---|',
    ...Object.values(out).filter(v => v.name).map(v => `| ${v.name} | ${v.taker.perYear ?? 0} | ${v.taker.win ?? '–'}% | ${v.taker.avgR ?? '–'} | ${v.maker.avgR ?? '–'} | ${v.gross.avgR ?? '–'} | ${v.osMaker.avgR ?? '–'} | ${v.maker.yearsPos ?? '–'} | ${v.slMedPct}% |`), '');
  console.log(s, 'xong');
}
fs.mkdirSync('backtest', { recursive: true });
fs.writeFileSync('backtest/v3.json', JSON.stringify(RES, null, 1));
fs.writeFileSync('backtest/v3.md', MD.join('\n'));
console.log(MD.join('\n'));
