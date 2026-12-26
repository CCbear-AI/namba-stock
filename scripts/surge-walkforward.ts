// 飆股分數的滾動驗證（只做研究，不改每天的名單）
// 每 20 個交易日為一段：只用那段開始前「已經出場」的交易決定權重與規則，再拿去做那一段，最後把各段接起來算成績。
// 成交假設：訊號隔天開盤買；開盤就漲停視為買不到；停損盤中碰到就賣（跳空用開盤價）；整天鎖跌停賣不掉、順延；
// 價格還原除權息；扣手續費 0.1425%×2 與證交稅 0.3%（跟 lib/strategy.ts 一致）。
// 資料：archive/ 的長期日 K（含已下市櫃的股票）。法人、融資、集保、分點沒有長期資料，所以只用價量訊號
// 用法：npm run surge-walkforward   輸出：docs/surge-walkforward.json
import { writeFileSync } from "node:fs";
import { backtest, eligible, SIGS, type SigId } from "../lib/surge";
import { loadTaiex } from "./archive-lib";
import { broken, candidate, codes, dates, FEATS, inputs, lockedOpen, market, MAXH, mean, median, N, net, predict, PRICE_SIGS, px, r2, sma, START, TOP, trade, type Cand, type Model, type Out } from "./surge-model";

const TRAIN_MIN = 250, BLOCK = 20, SHRINK = 30, GAP = 10, RECENT = 240, MIN_TRAIN_TRADES = 100;
const STOPS = [0, 0.07, 0.1, 0.15], HOLDS = [10, 20];
const HEATS = ["不排除", "現行風險標記", "較嚴"] as const;
const MKTS = ["不過濾", "加權指數 > 20 日線", "加權指數 > 60 日線", "過半股票站上 20 日線"] as const;
const MODEL_FILE = "scripts/surge-shadow-model.json";
const SEEN = "2026-04-08"; // 第一版只有短資料時看過這天以後的結果；新分數的設計受它影響，之前的才是沒看過的


const { bt } = backtest();

// ---- 每一筆候選（當天有任何訊號、收紅、買得到） ----
type Ev = Cand & { out: (Out | null)[]; hit: boolean; drop: boolean };
const evs: Ev[] = [];
const skip = { limit: 0, broken: 0 };
const breadth = new Array<number>(N).fill(NaN);
for (let i = START; i < N; i++) {
  let up = 0, n = 0;
  for (const [c, p] of px) {
    if (!eligible(p.raw, i)) continue;
    const { adj, raw } = p;
    n++; if (adj.c[i] > sma(adj.c, 20, i)) up++;
    if (i + 1 >= N || !(raw.o[i + 1] > 0)) continue;
    const q = candidate(c, p, i);
    if (!q) continue;
    if (lockedOpen(p, i)) { skip.limit++; continue; }
    if (broken(p, i - 59, Math.min(N - 1, i + MAXH + 5))) { skip.broken++; continue; }
    const out = STOPS.flatMap((s) => HOLDS.map((h) => { const o = trade(p, i, s, h); if (o) o.m = market(i, o.x); return o; }));
    const e = adj.o[i + 1], win = Array.from({ length: Math.min(MAXH, N - 1 - i) }, (_, k) => i + 1 + k);
    evs.push({ ...q, out, hit: win.some((k) => adj.h[k] / e - 1 >= 0.2), drop: win.some((k) => adj.l[k] / e - 1 <= -0.1) });
  }
  breadth[i] = n ? up / n : NaN;
}
const byDay = new Map<number, Ev[]>();
for (const e of evs) { const d = byDay.get(e.i); if (d) d.push(e); else byDay.set(e.i, [e]); }
const X = new Map<Ev, number[]>();
for (const day of byDay.values()) for (const [e, x] of inputs(day)) X.set(e, x);

const idxBars = new Map(loadTaiex().map((b) => [b[0], b[4]]));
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
function ridgeScore(known: Ev[], goal: Goal): { sc: Scorer; beta: number[]; model: Model } {
  const n = known.length, xs = known.map((e) => X.get(e)!), P = xs[0].length;
  const y = known.map((e) => { const o = e.out[base20]!; if (goal === "win") return net(o.g) > 0 ? 100 : 0; return Math.max(-0.3, Math.min(0.3, net(o.g) - o.m)) * 100; });
  const mu = Array.from({ length: P }, (_, j) => mean(xs.map((x) => x[j]))), sd = mu.map((m, j) => Math.sqrt(mean(xs.map((x) => (x[j] - m) ** 2))) || 1), my = mean(y);
  const A = Array.from({ length: P }, () => new Array<number>(P + 1).fill(0));
  xs.forEach((x, r) => { const z = x.map((v, j) => (v - mu[j]) / sd[j]); for (let a = 0; a < P; a++) { for (let b = 0; b < P; b++) A[a][b] += z[a] * z[b] / n; A[a][P] += z[a] * (y[r] - my) / n; } });
  for (let a = 0; a < P; a++) A[a][a] += 0.1;
  for (let a = 0; a < P; a++) { const d = A[a][a]; for (let b = a; b <= P; b++) A[a][b] /= d; for (let r = 0; r < P; r++) if (r !== a) { const q = A[r][a]; for (let b = a; b <= P; b++) A[r][b] -= q * A[a][b]; } }
  const beta = A.map((r) => r[P]);
  const model = { mu, sd, beta, base: my };
  return { beta, model, sc: (e) => predict(model, X.get(e)!) };
}

// ---- 選股與統計 ----
type Cfg = { mkt: number; heat: number; stop: number; hold: number };
const PLAIN: Cfg = { mkt: 0, heat: 0, stop: 0, hold: 20 };
type T = { e: Ev; o: Out };
/** 每天的候選依分數排好（同分看成交值） */
const rank = (from: number, to: number, sc: Scorer) => Array.from({ length: to - from }, (_, k) => (byDay.get(from + k) ?? []).map((e) => [e, sc(e)] as const).sort((a, b) => b[1] - a[1] || b[0].f[6] - a[0].f[6]));
/** 每天取分數最高 top 檔（分數要 > min），手上還抱著的不重複買 */
function pick(from: number, ranked: (readonly [Ev, number])[][], cfg: Cfg, min: number, top = TOP, held = new Map<string, number>()): T[] {
  const out: T[] = [], k = outIdx(cfg.stop, cfg.hold);
  ranked.forEach((day, d) => {
    const i = from + d;
    if (!mktOk[i][cfg.mkt]) return;
    let n = 0;
    for (const [e, v] of day) {
      if (n >= top || v <= min) break;
      const o = e.out[k];
      if (!o || (cfg.heat === 1 && e.heat === 2) || (cfg.heat === 2 && e.heat > 0)) continue;
      n++;
      if ((held.get(e.c) ?? -1) >= i + 1) continue;
      held.set(e.c, o.x); out.push({ e, o });
    }
  });
  return out;
}
/** 統計用：訊號日、扣成本報酬%、扣成本超額% */
type Rec = { i: number; r: number; x: number; hit?: boolean; drop?: boolean };
const rec = (t: T[]): Rec[] => t.map(({ e, o }) => ({ i: e.i, r: net(o.g) * 100, x: (net(o.g) - o.m) * 100, hit: e.hit, drop: e.drop }));
/** 以連續 20 個訊號日為一塊重抽 2000 次的 95% 區間（同一段時間的交易彼此相關，不能當獨立樣本）；給 b 就算 a − b 的差 */
function ci(from: number, to: number, val: (r: Rec) => number, a: Rec[], b?: Rec[]) {
  const D = to - from, sum = (t: Rec[]) => { const s = new Float64Array(D), n = new Float64Array(D); for (const r of t) { s[r.i - from] += val(r); n[r.i - from]++; } return { s, n }; };
  const A = sum(a), B = b && sum(b), rs: number[] = [];
  let seed = 7; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  for (let q = 0; q < 2000; q++) {
    let as = 0, an = 0, bs = 0, bn = 0;
    for (let k = 0; k < D; k += BLOCK) { const st = Math.floor(rnd() * D); for (let j = 0; j < BLOCK && k + j < D; j++) { const d = (st + j) % D; as += A.s[d]; an += A.n[d]; if (B) { bs += B.s[d]; bn += B.n[d]; } } }
    if (an && (!B || bn)) rs.push(as / an - (B ? bs / bn : 0));
  }
  rs.sort((x, y) => x - y);
  return [r2(rs[Math.floor(rs.length * 0.025)]), r2(rs[Math.floor(rs.length * 0.975)])];
}
const NONE = { n: 0, days: 0 };
const isWin = (r: Rec) => (r.r > 0 ? 100 : 0);
function stat(label: string, all: Rec[], from: number, to: number, base?: Rec[]) {
  const cut = (t: Rec[]) => t.filter((r) => r.i >= from && r.i < to), t = cut(all), b = base && cut(base);
  if (!t.length) return { label, ...NONE, win: null, avg: null, median: null, avgWin: null, avgLoss: null, ex: null, exMedian: null, exWin: null, exCi: null, hit20: null, drop10: null };
  const a = t.map((r) => r.r), x = t.map((r) => r.x), w = a.filter((v) => v > 0), l = a.filter((v) => v <= 0);
  return {
    label, n: t.length, days: new Set(t.map((r) => r.i)).size,
    win: r2((w.length / a.length) * 100), avg: r2(mean(a)), median: r2(median(a)), avgWin: r2(mean(w)), avgLoss: r2(mean(l)),
    ex: r2(mean(x)), exMedian: r2(median(x)), exWin: r2((x.filter((v) => v > 0).length / x.length) * 100), exCi: ci(from, to, (r) => r.x, t),
    hit20: r2((t.filter((r) => r.hit).length / t.length) * 100), drop10: r2((t.filter((r) => r.drop).length / t.length) * 100),
    ...(b && { dWin: r2((w.length / a.length) * 100 - mean(b.map(isWin))), dWinCi: ci(from, to, isWin, t, b), dEx: r2(mean(x) - mean(b.map((r) => r.x))), dExCi: ci(from, to, (r) => r.x, t, b) }),
  };
}

const LAST = N - 1 - MAXH; // 訊號日要小於這天才有完整 20 天
const OOS_FROM = START + TRAIN_MIN + MAXH + 1, OOS_TO = LAST;
const knownAt = (t: number) => evs.filter((e) => e.i < t && e.out[base20] && e.out[base20]!.x < t); // 出場日早於 t 才算已知
if (process.argv.includes("--freeze")) {
  // 並行記錄用的模型：用目前全部已出場的交易訓練一次就固定。檔案已存在就不覆寫，重新訓練等於重新開始記錄
  const known = knownAt(N), { model } = ridgeScore(known, "win");
  writeFileSync(MODEL_FILE, JSON.stringify({ trainedTo: dates[N - 1], trades: known.length, inputs: [...FEATS, ...PRICE_SIGS], ...model }, null, 1) + "\n", { flag: "wx" });
  console.log(`已固定模型：${known.length} 筆交易，資料到 ${dates[N - 1]}`);
  process.exit(0);
}
const blocks: number[] = []; for (let b = OOS_FROM; b < OOS_TO; b += BLOCK) blocks.push(b);
const GRID: Cfg[] = MKTS.flatMap((_, mkt) => HEATS.flatMap((_, heat) => STOPS.flatMap((stop) => HOLDS.map((hold) => ({ mkt, heat, stop, hold })))));
const cfgName = (c: Cfg) => `${MKTS[c.mkt]}／過熱${HEATS[c.heat]}／${c.stop ? `停損 ${Math.round(c.stop * 100)}%` : "不停損"}／抱 ${c.hold} 天`;

type Kind = "s" | "o" | "r" | "w"; // 原分數（最近 240 個訊號日算權重，跟線上只有一年多資料的情況相近）、原分數（累積全部歷史算權重）、新分數（目標報酬）、新分數（目標勝率）
const scorers = blocks.map((b) => { const k = knownAt(b); const r = ridgeScore(k, "ex"), w = ridgeScore(k, "win"); return { s: origScore(k.filter((e) => e.i >= b - MAXH - 1 - RECENT)), o: origScore(k), r: r.sc, w: w.sc, beta: r.beta, betaWin: w.beta }; });
const minOf = (w: Kind) => (w === "o" || w === "s" ? 0 : -Infinity);
const KINDS: Kind[] = ["s", "o", "r", "w"], NAME: Record<Kind, string> = { s: "原分數（近一年權重）", o: "原分數（全部歷史權重）", r: "新分數（目標報酬）", w: "新分數（目標勝率）" };
const choice = new Map<string, Cfg[]>(), tests = new Map<Kind, ReturnType<typeof rank>[]>();
for (const w of KINDS) {
  tests.set(w, blocks.map((b, bi) => rank(b, Math.min(b + BLOCK, OOS_TO), scorers[bi][w])));
  choice.set(w + "t", []); choice.set(w + "win", []);
  blocks.forEach((b, bi) => {
    // 只看訓練段挑設定。t：扣成本超額（以日為單位）的 t 值；win：扣成本勝率
    const ranked = rank(START, b, scorers[bi][w]), best = { t: PLAIN, win: PLAIN }, top = { t: -Infinity, win: -Infinity };
    for (const g of GRID) {
      const t = pick(START, ranked, g, minOf(w)).filter((v) => v.o.x < b);
      if (t.length < MIN_TRAIN_TRADES) continue;
      const day = new Map<number, [number, number]>();
      let wins = 0;
      for (const { e, o } of t) { const v = net(o.g), d = day.get(e.i); if (v > 0) wins++; if (d) { d[0] += v - o.m; d[1]++; } else day.set(e.i, [v - o.m, 1]); }
      const d = [...day.values()].map(([s, n]) => s / n), a = mean(d);
      const sc = { t: a / (Math.sqrt(mean(d.map((v) => (v - a) ** 2))) / Math.sqrt(d.length)), win: wins / t.length };
      for (const by of ["t", "win"] as const) if (sc[by] > top[by]) { top[by] = sc[by]; best[by] = g; }
    }
    choice.get(w + "t")!.push(best.t); choice.get(w + "win")!.push(best.win);
  });
}
/** 各段接起來；choose 決定那一段用哪個設定 */
const gone: Record<string, number> = {};
function walk(which: Kind, choose: (bi: number) => Cfg, min = minOf(which), top = TOP) {
  const held = new Map<string, number>();
  const t = blocks.flatMap((b, bi) => pick(b, tests.get(which)![bi], choose(bi), min, top, held));
  if (choose(0) === PLAIN && top === TOP) gone[NAME[which]] = t.filter((v) => v.o.gone).length;
  return rec(t);
}

// 對照：不看訊號，任何一天任何一檔夠格的股票都買（一樣排除漲停買不到、扣成本）
const any: Rec[] = [];
for (const p of px.values()) for (let i = OOS_FROM; i < OOS_TO; i++) {
  if (!eligible(p.raw, i) || !(p.raw.o[i + 1] > 0) || lockedOpen(p, i) || broken(p, i, Math.min(N - 1, i + MAXH + 5))) continue;
  const o = trade(p, i, 0, MAXH);
  if (o) any.push({ i, r: net(o.g) * 100, x: (net(o.g) - market(i, o.x)) * 100 });
}
const everything = rec(evs.filter((e) => e.i >= OOS_FROM && e.i < OOS_TO && e.out[base20]).map((e) => ({ e, o: e.out[base20]! })));
const fix = (o: Partial<Cfg>) => () => ({ ...PLAIN, ...o });
const plain = Object.fromEntries(KINDS.map((w) => [w, walk(w, () => PLAIN)])) as Record<Kind, Rec[]>;
const series: [string, Rec[]][] = [
  ["不看訊號，隨便買", any],
  ["所有候選（有訊號、收紅、買得到）", everything],
  ["原分數（近一年權重） 4 分以上", walk("s", fix({}), 3.9999, Infinity)],
  ...KINDS.flatMap((w): [string, Rec[]][] => [
    [`${NAME[w]} 每天前 10`, plain[w]],
    [`${NAME[w]}＋規則（訓練段依 t 值挑）`, walk(w, (b) => choice.get(w + "t")![b])],
    [`${NAME[w]}＋規則（訓練段依勝率挑）`, walk(w, (b) => choice.get(w + "win")![b])],
  ]),
];
const seen = dates.findIndex((d) => d >= SEEN);
const table = (from: number, to: number) => series.map(([l, t]) => stat(l, t, from, to, any));
const main = table(OOS_FROM, OOS_TO), fresh = table(OOS_FROM, seen);
// 新舊直接比：只看原分數（近一年權重）有選股的日子，兩邊才是同一批日子
const on = new Set(plain.s.map((r) => r.i)), sameDays = (t: Rec[]) => t.filter((r) => on.has(r.i));
const vsOrig = Object.fromEntries(([["all", OOS_TO], ["fresh", seen]] as const).map(([k, to]) => [k, (["s", "r", "w"] as const).map((w) => stat(NAME[w], sameDays(plain[w]), OOS_FROM, to, plain.s))]));
const years = [...new Set(dates.slice(OOS_FROM, OOS_TO).map((d) => d.slice(0, 4)))].map((y) => {
  const from = Math.max(OOS_FROM, dates.findIndex((d) => d.startsWith(y))), n = dates.slice(from, OOS_TO).findIndex((d) => !d.startsWith(y)), to = n < 0 ? OOS_TO : from + n;
  return { year: y, from: dates[from], to: dates[to - 1], any: stat("隨便買", any, from, to), ...Object.fromEntries(KINDS.map((w) => [w, stat(NAME[w], plain[w], from, to)])) };
});
const single: Partial<Cfg>[] = [{ mkt: 1 }, { mkt: 2 }, { mkt: 3 }, { heat: 1 }, { heat: 2 }, { stop: 0.07 }, { stop: 0.1 }, { stop: 0.15 }, { hold: 10 }];
const one = (s: Partial<Cfg>) => (s.mkt ? MKTS[s.mkt] : s.heat ? `過熱排除：${HEATS[s.heat]}` : s.stop ? `停損 ${Math.round(s.stop * 100)}%` : "抱 10 天");
// 每一列跟同一個分數「不加規則」比
const ablation = KINDS.flatMap((w) => [stat(`${NAME[w]}｜不加規則`, plain[w], OOS_FROM, OOS_TO), ...single.map((s) => stat(`${NAME[w]}｜${one(s)}`, walk(w, fix(s)), OOS_FROM, OOS_TO, plain[w]))]);
const perBlock = blocks.map((b, bi) => {
  const to = Math.min(b + BLOCK, OOS_TO), q = (t: Rec[]) => { const v = t.filter((r) => r.i >= b && r.i < to); return v.length ? { n: v.length, win: r2(mean(v.map(isWin))), ex: r2(mean(v.map((r) => r.x))) } : { n: 0, win: 0, ex: 0 }; };
  return { from: dates[b], to: dates[to - 1], known: knownAt(b).length, any: q(any), s: q(plain.s), o: q(plain.o), r: q(plain.r), w: q(plain.w), chosen: Object.fromEntries([...choice].map(([k, v]) => [k, cfgName(v[bi])])) };
});
const named = (b: number[]) => Object.fromEntries([...FEATS, ...PRICE_SIGS].map((n, j) => [n, r2(b[j])]));
const beta = scorers.map((s) => ({ ex: named(s.beta), win: named(s.betaWin) }));

const result = {
  data: { from: dates[0], to: dates[N - 1], days: N, stocks: codes.length },
  oos: { from: dates[OOS_FROM], to: dates[OOS_TO - 1], days: OOS_TO - OOS_FROM, blocks: blocks.length, freshTo: dates[seen - 1], freshDays: seen - OOS_FROM },
  reported: { mid: bt.mid, ...bt.oos.at(-1) }, skip, gone, main, fresh, vsOrig, years, ablation, perBlock, beta,
};
writeFileSync("docs/surge-walkforward.json", JSON.stringify(result, null, 1) + "\n");
const show = (t: ReturnType<typeof stat>[]) => console.table(t.map((v) => ({ label: v.label, n: v.n, win: v.win, avg: v.avg, median: v.median, ex: v.ex, exCi: v.exCi?.join("~"), ...("dWin" in v && { dWin: v.dWin, dWinCi: v.dWinCi?.join("~"), dEx: v.dEx, dExCi: v.dExCi?.join("~") }) })));
console.log(result.data, result.oos, { skip, gone });
for (const t of [main, fresh, vsOrig.all, vsOrig.fresh, ablation]) show(t);
for (const y of years) { console.log(y.from, y.to); show([y.any, ...KINDS.map((w) => (y as unknown as Record<Kind, ReturnType<typeof stat>>)[w])]); }
