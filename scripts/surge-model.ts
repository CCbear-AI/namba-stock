// 飆股研究共用：長期日 K、成交假設、候選股與特徵（surge-walkforward.ts、surge-shadow.ts 共用，網站不用）
import { eligible, signalsAt, type Ctx, type SigId } from "../lib/surge";
import { loadArchive, type Series } from "./archive-lib";

const FEE = 0.001425, TAX = 0.003;
export const START = 60, MAXH = 20, TOP = 10;
export const PRICE_SIGS: SigId[] = ["rocket", "brk60", "squeeze", "dry", "gap", "limup", "bull"]; // 其他訊號沒有長期資料

export const rawA = loadArchive({ adjust: false }), adjA = loadArchive();
export const { dates } = rawA, N = dates.length;
export const mkCtx = (s: Map<string, Series>): Ctx => ({ dates, s, chipAt: () => undefined, marginOk: [], tdccAt: new Map(), brokerNet: () => null });
export const ctx = mkCtx(rawA.s), adjCtx = mkCtx(adjA.s);
export const codes = [...rawA.s.keys()].filter((c) => !c.startsWith("00"));
export const r2 = (v: number) => Math.round(v * 100) / 100;
export const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / a.length;
export const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y), m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

/** 漲跌停價：參考價 ×1.1（無條件捨去到檔位）、×0.9（無條件進位） */
export const tick = (p: number) => (p < 10 ? 0.01 : p < 50 ? 0.05 : p < 100 ? 0.1 : p < 500 ? 0.5 : p < 1000 ? 1 : 5);
export const limitUp = (ref: number) => { const p = ref * 1.1, t = tick(p); return Math.floor(p / t + 1e-6) * t; };
export const limitDown = (ref: number) => { const p = ref * 0.9, t = tick(p); return Math.ceil(p / t - 1e-6) * t; };

export type Px = { raw: Series; adj: Series; f: number[]; fill: number[]; last: number };
export const px = new Map<string, Px>();
for (const c of codes) {
  const raw = rawA.s.get(c)!, adj = adjA.s.get(c)!;
  let v = NaN, last = -1;
  const fill = adj.c.map((x, i) => { if (x > 0) { v = x; last = i; } return v; }); // 沒成交、下市後沿用最後收盤
  px.set(c, { raw, adj, f: raw.c.map((x, i) => adj.c[i] / x), fill, last });
}
export function prevIdx(a: number[], i: number) { for (let k = i - 1; k >= 0; k--) if (a[k] > 0) return k; return -1; }
/** 第 k 天的參考價（前一次收盤，遇除權息用還原後換回當天價位） */
export const refAt = (p: Px, k: number) => { const j = prevIdx(p.raw.c, k); return j < 0 ? NaN : p.adj.c[j] / p.f[k]; };
/** 除權息以外、漲跌停不可能出現的跳動（減資、分割、停牌後重新參考價）：價格不能直接比，整筆排除 */
export const broken = (p: Px, a: number, b: number) => { for (let k = a; k <= b; k++) { const j = prevIdx(p.adj.c, k); if (p.adj.c[k] > 0 && j >= 0 && Math.abs(p.adj.c[k] / p.adj.c[j] - 1) > 0.115) return true; } return false; };

export type Out = { x: number; g: number; m: number; gone?: boolean }; // 出場日、毛報酬、同期大盤、抱到下市（用最後收盤算）
/** 第 i 天訊號的一筆交易；null＝還沒走完 */
export function trade(p: Px, i: number, stop: number, hold: number): Out | null {
  const { adj, raw } = p, entry = adj.o[i + 1], sl = entry * (1 - stop) * (1 + 1e-9);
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
  return i + hold < N ? { x: Math.max(p.last, i + hold), g: adj.c[p.last] / entry - 1, m: 0, gone: true } : null;
}
/** 全市場等權（還原價）：第 i+1 天開盤 → 第 x 天收盤 */
export const mktMemo = new Map<number, number>();
export function market(i: number, x: number) {
  const key = i * 10000 + x, hit = mktMemo.get(key);
  if (hit != null) return hit;
  let s = 0, n = 0;
  for (const { adj, fill } of px.values()) { const a = adj.o[i + 1], b = fill[x]; if (a > 0 && b > 0 && adj.val[i] > 0) { s += b / a - 1; n++; } }
  const v = n ? s / n : 0;
  mktMemo.set(key, v);
  return v;
}
export const net = (g: number) => ((1 + g) * (1 - FEE - TAX)) / (1 + FEE) - 1;

export const FEATS = ["近5日漲幅", "近20日漲幅", "離月線", "20日波動", "近60日漲幅", "量比", "成交值", "離60日高", "當日漲幅"];
export const sma = (a: number[], n: number, i: number) => mean(a.slice(i - n + 1, i + 1).filter((v) => v > 0));

/** 第 i 天收盤後就知道的資料：有任何訊號、收紅才是候選，否則 null */
export type Cand = { c: string; i: number; sigs: SigId[]; raw: SigId[]; heat: number; f: number[] };
export function candidate(c: string, p: Px, i: number): Cand | null {
  if (!eligible(p.raw, i)) return null;
  const { adj, raw } = p, a = adj.c;
  if (a[i] <= a[i - 1]) return null;
  const sigs = signalsAt(adjCtx, c, adj, i), rs = signalsAt(ctx, c, raw, i);
  if (!sigs.length && !rs.length) return null;
  const d5 = a[i] / a[i - 5] - 1, d20 = a[i] / a[i - 20] - 1, bias = a[i] / sma(a, 20, i) - 1;
  const rets = Array.from({ length: 20 }, (_, k) => a[i - k] / a[i - k - 1] - 1), mr = mean(rets);
  const vol = Math.sqrt(mean(rets.map((v) => (v - mr) ** 2)));
  const heat = d5 >= 0.15 || d20 >= 0.3 || bias >= 0.15 ? (d5 >= 0.2 || d20 >= 0.4 || bias >= 0.2 ? 2 : 1) : 0;
  return { c, i, sigs, raw: rs, heat, f: [d5, d20, bias, vol, a[i] / a[i - 60] - 1, raw.v[i] / sma(raw.v, 5, i - 1), Math.log(sma(raw.val, 20, i)), a[i] / Math.max(...a.slice(i - 59, i + 1)) - 1, a[i] / a[i - 1] - 1] };
}
/** 隔天開盤就漲停：視為買不到 */
export const lockedOpen = (p: Px, i: number) => p.raw.o[i + 1] >= limitUp(refAt(p, i + 1)) - 1e-6;
/** 模型輸入：連續特徵換成當天候選裡的排名（-0.5～0.5，不受極端值影響），再接價量訊號 0／1 */
export function inputs<T extends Cand>(day: T[]): Map<T, number[]> {
  const rk = FEATS.map((_, j) => { const s = [...day].sort((a, b) => a.f[j] - b.f[j]); return new Map(s.map((e, k) => [e, day.length > 1 ? k / (day.length - 1) - 0.5 : 0])); });
  return new Map(day.map((e) => [e, [...rk.map((m) => m.get(e)!), ...PRICE_SIGS.map((g) => (e.sigs.includes(g) ? 1 : 0))]]));
}
export type Model = { mu: number[]; sd: number[]; beta: number[]; base: number };
export const predict = (m: Model, x: number[]) => x.reduce((s, v, j) => s + m.beta[j] * ((v - m.mu[j]) / m.sd[j]), m.base);
