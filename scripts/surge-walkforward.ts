// 飆股分數的滾動驗證（只做研究，不改每天的名單）
// 每 20 個交易日為一段：只用那段開始前「已經出場」的交易決定權重與規則，再拿去做那一段，最後把各段接起來算成績。
// 成交假設：訊號隔天開盤買；開盤就漲停視為買不到；停損盤中碰到就賣（跳空用開盤價）；整天鎖跌停賣不掉、順延；
// 價格還原除權息；扣手續費 0.1425%×2 與證交稅 0.3%（跟 lib/strategy.ts 一致）。
// 用法：npm run surge-walkforward   輸出：docs/surge-walkforward.json
import { writeFileSync } from "node:fs";
import { backtest, eligible, signalsAt, SIGS, type Ctx, type SigId } from "../lib/surge";
import { adjClose } from "../lib/adjust";
import { load } from "../lib/indexHist";
import type { Series } from "../lib/history";

const FEE = 0.001425, TAX = 0.003;
const START = 60, TRAIN_MIN = 60, BLOCK = 20, MAXH = 20, TOP = 10, SHRINK = 30, GAP = 10, MIN_TRAIN_TRADES = 100;
const STOPS = [0, 0.07, 0.1, 0.15], HOLDS = [10, 20];
const HEATS = ["不排除", "現行風險標記", "較嚴"] as const;
const MKTS = ["不過濾", "加權指數 > 20 日線", "加權指數 > 60 日線", "過半股票站上 20 日線"] as const;
const PRICE_SIGS: SigId[] = ["rocket", "brk60", "squeeze", "dry", "gap", "limup", "bull"]; // 其他訊號只有約 70 天資料，不夠滾動訓練

const { ctx, bt } = backtest();
const { dates } = ctx, N = dates.length;
const codes = [...ctx.s.keys()].filter((c) => !c.startsWith("00"));
const r2 = (v: number) => Math.round(v * 100) / 100;
const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

/** 漲跌停價：參考價 ×1.1（無條件捨去到檔位）、×0.9（無條件進位） */
const tick = (p: number) => (p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5);
const limitUp = (ref: number) => { const p = ref * 1.1, t = tick(p); return Math.floor(p / t + 1e-6) * t; };
const limitDown = (ref: number) => { const p = ref * 0.9, t = tick(p); return Math.ceil(p / t - 1e-6) * t; };

type Px = { raw: Series; adj: Series; f: number[] };
const px = new Map<string, Px>();
for (const c of codes) {
  const raw = ctx.s.get(c)!, ac = adjClose(c, dates, raw.c), f = raw.c.map((v, i) => ac[i] / v);
  const mul = (a: number[]) => a.map((v, i) => v * f[i]);
  px.set(c, { raw, f, adj: { o: mul(raw.o), h: mul(raw.h), l: mul(raw.l), c: ac, v: raw.v, val: raw.val } });
}
const adjCtx: Ctx = { ...ctx, s: new Map([...px].map(([c, p]) => [c, p.adj])) };
function prevIdx(a: number[], i: number) { for (let k = i - 1; k >= 0; k--) if (a[k] > 0) return k; return -1; }
/** 第 k 天的參考價（前一次收盤，遇除權息用還原後換回當天價位） */
const refAt = (p: Px, k: number) => { const j = prevIdx(p.raw.c, k); return j < 0 ? NaN : p.adj.c[j] / p.f[k]; };
/** 除權息以外、漲跌停不可能出現的跳動（減資、分割、停牌後重新參考價）：價格不能直接比，整筆排除 */
const broken = (p: Px, a: number, b: number) => { for (let k = a; k <= b; k++) { const j = prevIdx(p.adj.c, k); if (p.adj.c[k] > 0 && j >= 0 && Math.abs(p.adj.c[k] / p.adj.c[j] - 1) > 0.115) return true; } return false; };

type Out = { x: number; g: number; m: number };
/** 第 i 天訊號的一筆交易；null＝還沒走完 */
function trade(p: Px, i: number, stop: number, hold: number): Out | null {
  const { adj, raw } = p, entry = adj.o[i + 1], sl = entry * (1 - stop);
  for (let k = i + 1; k < N; k++) {
    if (!(adj.c[k] > 0)) continue;
    const locked = raw.h[k] === raw.l[k] && raw.c[k] <= limitDown(refAt(p, k)) + 1e-6;
    if (locked) continue;
    const late = k > i + hold; // 到期日停牌或鎖跌停，順延到能賣的第一天開盤
    if (late) return { x: k, g: adj.o[k] / entry - 1, m: 0 };
    if (stop && k > i + 1 && adj.o[k] <= sl) return { x: k, g: adj.o[k] / entry - 1, m: 0 };
    if (stop && adj.l[k] <= sl) return { x: k, g: -stop, m: 0 };
    if (k === i + hold) return { x: k, g: adj.c[k] / entry - 1, m: 0 };
  }
  return null;
}
/** 全市場等權（還原價）：第 i+1 天開盤 → 第 x 天收盤 */
const mktMemo = new Map<number, number>();
function market(i: number, x: number) {
  const key = i * 1000 + x, hit = mktMemo.get(key);
  if (hit != null) return hit;
  let s = 0, n = 0;
  for (const { adj } of px.values()) { const a = adj.o[i + 1], b = adj.c[x]; if (a > 0 && b > 0 && adj.val[i] > 0) { s += b / a - 1; n++; } }
  const v = n ? s / n : 0;
  mktMemo.set(key, v);
  return v;
}
const net = (g: number) => ((1 + g) * (1 - FEE - TAX)) / (1 + FEE) - 1;

// ---- 每一筆候選（當天有任何訊號、收紅、買得到） ----
type Ev = { c: string; i: number; sigs: SigId[]; raw: SigId[]; heat: number; f: number[]; out: (Out | null)[]; hit: boolean; drop: boolean };
const FEATS = ["近5日漲幅", "近20日漲幅", "離月線", "20日波動", "近60日漲幅", "量比", "成交值", "離60日高", "當日漲幅"];
const evs: Ev[] = [];
const skip = { limit: 0, broken: 0 };
const sma = (a: number[], n: number, i: number) => mean(a.slice(i - n + 1, i + 1).filter((v) => v > 0));
const breadth = new Array<number>(N).fill(NaN);
for (let i = START; i < N; i++) {
  let up = 0, n = 0;
  for (const [c, p] of px) {
    if (!eligible(p.raw, i)) continue;
    const { adj, raw } = p, a = adj.c, ma = sma(a, 20, i);
    n++; if (a[i] > ma) up++;
    if (i + 1 >= N || !(raw.o[i + 1] > 0) || a[i] <= a[i - 1]) continue;
    const sigs = signalsAt(adjCtx, c, adj, i), rs = signalsAt(ctx, c, raw, i);
    if (!sigs.length && !rs.length) continue;
    if (raw.o[i + 1] >= limitUp(refAt(p, i + 1)) - 1e-6) { skip.limit++; continue; }
    if (broken(p, i - 59, Math.min(N - 1, i + MAXH + 5))) { skip.broken++; continue; }
    const d5 = a[i] / a[i - 5] - 1, d20 = a[i] / a[i - 20] - 1, bias = a[i] / ma - 1;
    const rets = Array.from({ length: 20 }, (_, k) => a[i - k] / a[i - k - 1] - 1), mr = mean(rets);
    const vol = Math.sqrt(mean(rets.map((v) => (v - mr) ** 2)));
    const heat = d5 >= 0.15 || d20 >= 0.3 || bias >= 0.15 ? (d5 >= 0.2 || d20 >= 0.4 || bias >= 0.2 ? 2 : 1) : 0;
    const out = STOPS.flatMap((s) => HOLDS.map((h) => { const o = trade(p, i, s, h); if (o) o.m = market(i, o.x); return o; }));
    const e = adj.o[i + 1], win = Array.from({ length: Math.min(MAXH, N - 1 - i) }, (_, k) => i + 1 + k);
    evs.push({
      c, i, sigs, raw: rs, heat, out,
      f: [d5, d20, bias, vol, a[i] / a[i - 60] - 1, raw.v[i] / sma(raw.v, 5, i - 1), Math.log(sma(raw.val, 20, i)), a[i] / Math.max(...a.slice(i - 59, i + 1)) - 1, a[i] / a[i - 1] - 1],
      hit: win.some((k) => adj.h[k] / e - 1 >= 0.2), drop: win.some((k) => adj.l[k] / e - 1 <= -0.1),
    });
  }
  breadth[i] = n ? up / n : NaN;
}
const byDay = new Map<number, Ev[]>();
for (const e of evs) byDay.set(e.i, [...(byDay.get(e.i) ?? []), e]);
// 連續特徵換成當天候選裡的排名（-0.5～0.5），不受極端值影響
const X = new Map<Ev, number[]>();
for (const day of byDay.values()) {
  const rk = FEATS.map((_, j) => { const s = [...day].sort((a, b) => a.f[j] - b.f[j]); return new Map(s.map((e, k) => [e, day.length > 1 ? k / (day.length - 1) - 0.5 : 0])); });
  for (const e of day) X.set(e, [...rk.map((m) => m.get(e)!), ...PRICE_SIGS.map((g) => (e.sigs.includes(g) ? 1 : 0))]);
}

const idxBars = new Map(load("tse").bars["發行量加權股價指數"].map((b) => [b[0], b[4]]));
const idxDates = [...idxBars.keys()], idxC = [...idxBars.values()];
const mktOk = dates.map((d, i) => {
  let k = idxDates.length - 1; while (k >= 0 && idxDates[k] > d) k--;
  const above = (n: number) => k >= n - 1 && idxC[k] > mean(idxC.slice(k - n + 1, k + 1));
  return [true, above(20), above(60), breadth[i] > 0.5];
});

// ---- 分數 ----
type Scorer = (e: Ev) => number;
const outIdx = (stop: number, hold: number) => STOPS.indexOf(stop) * HOLDS.length + HOLDS.indexOf(hold);
const base20 = outIdx(0, 20);
/** 原分數的公式：各訊號 20 日超額 × n/(n+30)，負的歸零，同檔同訊號 10 天內只算一次；只用 known 的交易 */
function origScore(known: Ev[]): Scorer {
  const a = new Map<SigId, [number, number]>(), last = new Map<string, number>();
  for (const e of known) for (const g of e.raw) {
    const k = e.c + g, was = last.get(k) ?? -99; last.set(k, e.i);
    if (e.i - was < GAP) continue;
    const o = e.out[base20]!, t = a.get(g) ?? [0, 0];
    a.set(g, [t[0] + (o.g - o.m) * 100, t[1] + 1]);
  }
  const W = new Map(SIGS.map(({ id }) => { const t = a.get(id); return [id, t ? Math.max(0, t[0] / (t[1] + SHRINK)) : 0]; }));
  return (e) => e.raw.reduce((s, g) => s + W.get(g)!, 0);
}
/** 新分數：訊號＋連續特徵一起做 ridge 迴歸（重複的訊號不會重複加分、過熱與高波動可以扣分），目標是 20 日扣成本超額（截到 ±30%），或 20 日扣成本有沒有賺（goal＝win） */
type Goal = "ex" | "win";
function ridgeScore(known: Ev[], goal: Goal): { sc: Scorer; beta: number[] } {
  const n = known.length, xs = known.map((e) => X.get(e)!), P = xs[0].length;
  const y = known.map((e) => { const o = e.out[base20]!; if (goal === "win") return net(o.g) > 0 ? 100 : 0; return Math.max(-0.3, Math.min(0.3, net(o.g) - o.m)) * 100; });
  const mu = Array.from({ length: P }, (_, j) => mean(xs.map((x) => x[j]))), sd = mu.map((m, j) => Math.sqrt(mean(xs.map((x) => (x[j] - m) ** 2))) || 1), my = mean(y);
  const A = Array.from({ length: P }, () => new Array<number>(P + 1).fill(0));
  xs.forEach((x, r) => { const z = x.map((v, j) => (v - mu[j]) / sd[j]); for (let a = 0; a < P; a++) { for (let b = 0; b < P; b++) A[a][b] += z[a] * z[b] / n; A[a][P] += z[a] * (y[r] - my) / n; } });
  for (let a = 0; a < P; a++) A[a][a] += 0.1;
  for (let a = 0; a < P; a++) { const d = A[a][a]; for (let b = a; b <= P; b++) A[a][b] /= d; for (let r = 0; r < P; r++) if (r !== a) { const q = A[r][a]; for (let b = a; b <= P; b++) A[r][b] -= q * A[a][b]; } }
  const beta = A.map((r) => r[P]);
  return { beta, sc: (e) => X.get(e)!.reduce((s, v, j) => s + beta[j] * ((v - mu[j]) / sd[j]), my) };
}

// ---- 選股與統計 ----
type Cfg = { mkt: number; heat: number; stop: number; hold: number };
const PLAIN: Cfg = { mkt: 0, heat: 0, stop: 0, hold: 20 };
type T = { e: Ev; o: Out };
/** 每天取分數最高 TOP 檔（分數要 > min），手上還抱著的不重複買 */
function pick(from: number, to: number, sc: Scorer, cfg: Cfg, min: number, top = TOP, held = new Map<string, number>()): T[] {
  const out: T[] = [], k = outIdx(cfg.stop, cfg.hold);
  for (let i = from; i < to; i++) {
    if (!mktOk[i][cfg.mkt]) continue;
    const day = (byDay.get(i) ?? []).filter((e) => (cfg.heat === 0 || (cfg.heat === 1 ? e.heat < 2 : e.heat < 1)) && e.out[k]);
    const s = day.map((e) => [e, sc(e)] as const).filter(([, v]) => v > min).sort((a, b) => b[1] - a[1] || b[0].f[6] - a[0].f[6]);
    let n = 0;
    for (const [e] of s) { if (n >= top) break; n++; if ((held.get(e.c) ?? -1) >= i + 1) continue; const o = e.out[k]!; held.set(e.c, o.x); out.push({ e, o }); }
  }
  return out;
}
const nets = (t: T[]) => t.map(({ o }) => net(o.g) * 100), exs = (t: T[]) => t.map(({ o }) => (net(o.g) - o.m) * 100);
/** 以「進場日」為單位、連續 20 天一塊重抽 2000 次的 95% 區間（同一段時間的交易彼此相關，不能當獨立樣本） */
function ci(t: T[], val: (x: T) => number) {
  if (!t.length) return [NaN, NaN];
  const m = new Map<number, [number, number]>();
  for (const x of t) { const a = m.get(x.e.i) ?? [0, 0]; m.set(x.e.i, [a[0] + val(x), a[1] + 1]); }
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  const D = OOS_TO - OOS_FROM, rs: number[] = [];
  for (let b = 0; b < 2000; b++) { let s = 0, n = 0; for (let k = 0; k < D; k += BLOCK) { const a = Math.floor(rnd() * D); for (let q = 0; q < BLOCK && k + q < D; q++) { const v = m.get(OOS_FROM + ((a + q) % D)); if (v) { s += v[0]; n += v[1]; } } } if (n) rs.push(s / n); }
  rs.sort((a, b) => a - b);
  return [r2(rs[Math.floor(rs.length * 0.025)]), r2(rs[Math.floor(rs.length * 0.975)])];
}
function stat(label: string, t: T[]) {
  const a = nets(t), x = exs(t), w = a.filter((v) => v > 0), l = a.filter((v) => v <= 0);
  return {
    label, n: t.length, days: new Set(t.map((v) => v.e.i)).size,
    win: r2((w.length / a.length) * 100), avg: r2(mean(a)), median: r2(median(a)), avgWin: r2(mean(w)), avgLoss: r2(mean(l)),
    ex: r2(mean(x)), exMedian: r2(median(x)), exWin: r2((x.filter((v) => v > 0).length / x.length) * 100), exCi: ci(t, ({ o }) => (net(o.g) - o.m) * 100),
    hit20: r2((t.filter((v) => v.e.hit).length / t.length) * 100), drop10: r2((t.filter((v) => v.e.drop).length / t.length) * 100),
  };
}

const LAST = N - 1 - MAXH; // 訊號日要小於這天才有完整 20 天
const OOS_FROM = START + TRAIN_MIN + MAXH + 1, OOS_TO = LAST;
const knownAt = (t: number) => evs.filter((e) => e.i < t && e.out[base20] && e.out[base20]!.x < t); // 出場日早於 t 才算已知
const blocks: number[] = []; for (let b = OOS_FROM; b < OOS_TO; b += BLOCK) blocks.push(b);
const GRID: Cfg[] = MKTS.flatMap((_, mkt) => HEATS.flatMap((_, heat) => STOPS.flatMap((stop) => HOLDS.map((hold) => ({ mkt, heat, stop, hold })))));
const cfgName = (c: Cfg) => `${MKTS[c.mkt]}／過熱${HEATS[c.heat]}／${c.stop ? `停損 ${Math.round(c.stop * 100)}%` : "不停損"}／抱 ${c.hold} 天`;

type Kind = "o" | "r" | "w"; // 原分數、新分數（目標報酬）、新分數（目標勝率）
const scorers = blocks.map((b) => { const k = knownAt(b); const r = ridgeScore(k, "ex"), w = ridgeScore(k, "win"); return { o: origScore(k), r: r.sc, w: w.sc, beta: r.beta, betaWin: w.beta }; });
/** 各段接起來；choose 決定那一段用哪個設定 */
function walk(which: Kind, choose: (bi: number) => Cfg, min: number, top = TOP) {
  const held = new Map<string, number>();
  return blocks.flatMap((b, bi) => pick(b, Math.min(b + BLOCK, OOS_TO), scorers[bi][which], choose(bi), min, top, held));
}
/** 只看訓練段挑設定。by＝"t"：扣成本超額（以日為單位）的 t 值；by＝"win"：扣成本勝率 */
const choice = new Map<string, Cfg[]>();
for (const w of ["o", "r", "w"] as const) for (const by of ["t", "win"] as const) choice.set(w + by, blocks.map((b, bi) => {
  let best = PLAIN, bs = -Infinity;
  for (const g of GRID) {
    const t = pick(START, b, scorers[bi][w], g, w === "o" ? 0 : -Infinity).filter((v) => v.o.x < b);
    if (t.length < MIN_TRAIN_TRADES) continue;
    let s: number;
    if (by === "win") s = nets(t).filter((v) => v > 0).length / t.length;
    else { const m = new Map<number, number[]>(); for (const v of t) m.set(v.e.i, [...(m.get(v.e.i) ?? []), net(v.o.g) - v.o.m]); const d = [...m.values()].map(mean), a = mean(d); s = a / (Math.sqrt(mean(d.map((v) => (v - a) ** 2))) / Math.sqrt(d.length)); }
    if (s > bs) { bs = s; best = g; }
  }
  return best;
}));

// 對照：不看訊號，任何一天任何一檔夠格的股票都買（一樣排除漲停買不到、扣成本）
const anyStock: number[] = [], anyEx: number[] = [];
for (const p of px.values()) for (let i = OOS_FROM; i < OOS_TO; i++) {
  if (!eligible(p.raw, i) || !(p.raw.o[i + 1] > 0) || p.raw.o[i + 1] >= limitUp(refAt(p, i + 1)) - 1e-6 || broken(p, i, Math.min(N - 1, i + MAXH + 5))) continue;
  const o = trade(p, i, 0, MAXH);
  if (o) { anyStock.push(net(o.g) * 100); anyEx.push((net(o.g) - market(i, o.x)) * 100); }
}
const all = { n: anyStock.length, win: r2((anyStock.filter((v) => v > 0).length / anyStock.length) * 100), avg: r2(mean(anyStock)), median: r2(median(anyStock)), ex: r2(mean(anyEx)), exWin: r2((anyEx.filter((v) => v > 0).length / anyEx.length) * 100) };
const everything = Array.from({ length: OOS_TO - OOS_FROM }, (_, k) => byDay.get(OOS_FROM + k) ?? []).flat().filter((e) => e.out[base20]).map((e) => ({ e, o: e.out[base20]! }));
const fix = (o: Partial<Cfg>) => () => ({ ...PLAIN, ...o });
const main = [
  stat("所有候選（有訊號、收紅、買得到）", everything),
  stat("原分數 4 分以上（滾動權重）", walk("o", fix({}), 3.9999, Infinity)),
  stat("原分數 每天前 10", walk("o", fix({}), 0)),
  stat("原分數＋規則（訓練段依 t 值挑）", walk("o", (b) => choice.get("ot")![b], 0)),
  stat("原分數＋規則（訓練段依勝率挑）", walk("o", (b) => choice.get("owin")![b], 0)),
  stat("新分數（目標報酬）每天前 10", walk("r", fix({}), -Infinity)),
  stat("新分數（目標報酬）＋規則（訓練段依 t 值挑）", walk("r", (b) => choice.get("rt")![b], -Infinity)),
  stat("新分數（目標報酬）＋規則（訓練段依勝率挑）", walk("r", (b) => choice.get("rwin")![b], -Infinity)),
  stat("新分數（目標勝率）每天前 10", walk("w", fix({}), -Infinity)),
  stat("新分數（目標勝率）＋規則（訓練段依 t 值挑）", walk("w", (b) => choice.get("wt")![b], -Infinity)),
  stat("新分數（目標勝率）＋規則（訓練段依勝率挑）", walk("w", (b) => choice.get("wwin")![b], -Infinity)),
];
const single: Partial<Cfg>[] = [{}, { mkt: 1 }, { mkt: 2 }, { mkt: 3 }, { heat: 1 }, { heat: 2 }, { stop: 0.07 }, { stop: 0.1 }, { stop: 0.15 }, { hold: 10 }];
const ablation = (["o", "r", "w"] as const).flatMap((w) => single.map((s) => stat(`${w === "o" ? "原分數" : w === "r" ? "新分數（報酬）" : "新分數（勝率）"}｜${Object.keys(s).length ? cfgName({ ...PLAIN, ...s }) : "不加規則"}`, walk(w, fix(s), w === "o" ? 0 : -Infinity))));
const perBlock = blocks.map((b, bi) => {
  const to = Math.min(b + BLOCK, OOS_TO), one = (w: Kind, c: Cfg) => { const t = pick(b, to, scorers[bi][w], c, w === "o" ? 0 : -Infinity); return t.length ? { n: t.length, win: r2((nets(t).filter((v) => v > 0).length / t.length) * 100), avg: r2(mean(nets(t))), ex: r2(mean(exs(t))) } : { n: 0, win: 0, avg: 0, ex: 0 }; };
  return { from: dates[b], to: dates[to - 1], known: knownAt(b).length, orig: one("o", PLAIN), new: one("r", PLAIN), newWin: one("w", PLAIN), chosenO: cfgName(choice.get("ot")![bi]), chosenR: cfgName(choice.get("rt")![bi]), newChosen: one("r", choice.get("rt")![bi]) };
});
const named = (b: number[]) => Object.fromEntries([...FEATS, ...PRICE_SIGS].map((n, j) => [n, r2(b[j])]));
const beta = scorers.map((s) => ({ ex: named(s.beta), win: named(s.betaWin) }));

// 原本的固定權重（前半段算、後半段驗證）逐項修正，看 4 分以上的 -2.27% 會變成多少
const W0 = new Map(bt.stats.map((s) => [s.id, s.w])), mid = dates.indexOf(bt.mid);
const fixedT = evs.filter((e) => e.i >= mid && e.i < LAST && e.out[base20] && e.raw.reduce((s, g) => s + W0.get(g)!, 0) >= 4).map((e) => ({ e, o: e.out[base20]! }));
const result = {
  data: { from: dates[0], to: dates[N - 1], days: N }, oos: { from: dates[OOS_FROM], to: dates[OOS_TO - 1], days: OOS_TO - OOS_FROM, blocks: blocks.length },
  original: { reported: bt.oos.at(-1), fixed: stat("原固定權重 4 分以上，收紅、還原價、扣成本、排除漲停買不到", fixedT) },
  skip, all, main, ablation, perBlock, beta,
};
writeFileSync("docs/surge-walkforward.json", JSON.stringify(result, null, 1) + "\n");
console.log(result.data, result.oos, skip, all, JSON.stringify(result.original, null, 1));
console.table(main); console.table(ablation); 
console.table(perBlock.map((b) => ({ from: b.from, to: b.to, known: b.known, "原 n": b.orig.n, "原勝率": b.orig.win, "原超額": b.orig.ex, "新 n": b.new.n, "新勝率": b.new.win, "新超額": b.new.ex, "新(勝率) n": b.newWin.n, "新(勝率)勝率": b.newWin.win, "新(勝率)超額": b.newWin.ex })));
