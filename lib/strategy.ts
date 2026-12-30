// AI 策略工作室：策略規格（AI 從一句話轉出來的 JSON）＋近 5 年日 K 回測（archive/ 接 data/daily，含已下市櫃的股票）
// 規則：第 t 天收盤符合進場條件 → 第 t+1 天開盤買；停損／停利／移動停利盤中觸價就賣（跳空就用開盤價）；
// 跌破均線這類收盤才知道的出場 → 隔天開盤賣；持有天數到了 → 當天收盤賣。手續費 0.1425%×2＋證交稅 0.3%。
// 報酬、均線、新高低、漲跌幅用還原價（除權息、減資、變更面額）；股價區間、成交值、漲跌停用當時的實際價格。
// 開盤就漲停當作買不到、整天鎖跌停當作賣不掉；合併下市用最後交易日收盤賣，停止交易後才下市的當作賠光。
import { factors, loadArchive, loadEvents, type ArchiveStock } from "@/lib/archive";
import { getChips } from "@/lib/history";
import { BY_CODE, UNIVERSE } from "@/lib/universe";
import { THEMES } from "@/lib/themes";
import { ETFS } from "@/lib/etfs";
import { maName, type Cond, type Exit, type Spec, type Universe } from "@/lib/strategySpec";
export * from "@/lib/strategySpec";

const r2 = (v: number) => Math.round(v * 100) / 100;
const clamp = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const NAME_TO_CODE = new Map(UNIVERSE.map((s) => [s.n, s.c]));
const toCode = (x: string) => { const s = String(x).trim(); return BY_CODE.has(s) || ETFS[s] ? s : NAME_TO_CODE.get(s) ?? null; };

/** AI 給的 JSON 不一定乾淨：檢查欄位、數字範圍、代號，丟掉看不懂的條件 */
export function normalize(raw: Partial<Spec>): Spec {
  const u = (raw.universe ?? { k: "all" }) as Universe;
  const uk = (["all", "tse", "otc", "tw50", "watchlist", "codes", "industry", "theme"] as const).includes(u.k) ? u.k : "all";
  const universe: Universe = { k: uk };
  if (uk === "codes") universe.codes = [...new Set((u.codes ?? []).map(toCode).filter((c): c is string => !!c))].slice(0, 100);
  if (uk === "industry" || uk === "theme") universe.name = String(u.name ?? "");
  // 全市場類的範圍預設濾掉成交值太小的冷門股（買不到、賣不掉）
  universe.minValue = uk === "codes" || uk === "watchlist" ? 0 : clamp(u.minValue ?? 0.3, 0, 100, 0.3);
  if (uk === "theme" && !THEMES[universe.name!]) universe.k = "all";

  const entry: Cond[] = [];
  for (const c of raw.entry ?? []) {
    const x = c as Record<string, unknown>;
    const n = (lo: number, hi: number, d: number) => clamp(x.n, lo, hi, d);
    const opt = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? undefined : Number(v));
    switch (x.k) {
      case "aboveMA": case "belowMA": case "crossMA": entry.push({ k: x.k, n: n(2, 240, 20) }); break;
      case "maBull": entry.push({ k: "maBull" }); break;
      case "newHigh": case "newLow": entry.push({ k: x.k, n: n(5, 240, 20) }); break;
      case "chg": entry.push({ k: "chg", n: n(1, 60, 1), min: opt(x.min), max: opt(x.max) }); break;
      case "volRatio": entry.push({ k: "volRatio", n: n(3, 60, 20), min: clamp(x.min, 0.1, 20, 2) }); break;
      case "price": entry.push({ k: "price", min: opt(x.min), max: opt(x.max) }); break;
      case "value": entry.push({ k: "value", min: clamp(x.min, 0, 1000, 1) }); break;
      case "rsi": entry.push({ k: "rsi", n: n(2, 60, 14), min: opt(x.min), max: opt(x.max) }); break;
      case "foreignBuy": case "trustBuy": case "foreignSell": case "trustSell": entry.push({ k: x.k, days: clamp(x.days, 1, 20, 3) }); break;
    }
  }
  const exit: Exit[] = [];
  for (const e of raw.exit ?? []) {
    const x = e as Record<string, unknown>;
    if (x.k === "stopLoss" || x.k === "takeProfit" || x.k === "trailing") exit.push({ k: x.k, pct: clamp(x.pct, 0.5, 90, 10) });
    else if (x.k === "belowMA") exit.push({ k: "belowMA", n: clamp(x.n, 2, 240, 20) });
    else if (x.k === "maxDays") exit.push({ k: "maxDays", n: clamp(x.n, 1, 120, 20) });
  }
  // 沒有任何出場規則會永遠抱著 → 補一個最多抱 20 天
  if (!exit.length) exit.push({ k: "maxDays", n: 20 });
  return {
    name: String(raw.name || "我的策略").slice(0, 30), idea: String(raw.idea ?? "").slice(0, 300),
    universe, entry, exit,
    // 指定個股時，持股上限不超過檔數（不然資金永遠用不完）
    hold: { max: Math.min(clamp(raw.hold?.max, 1, 50, 10), universe.k === "codes" && universe.codes!.length ? universe.codes!.length : 50) },
    rank: raw.rank === "chg" || raw.rank === "volRatio" ? raw.rank : "value",
    assume: (raw.assume ?? []).map(String).slice(0, 8), unsupported: (raw.unsupported ?? []).map(String).slice(0, 8),
  };
}

// ---------- 5 年日 K（每檔只留有成交的日子，記憶體快取） ----------
type Bars = {
  /** 第 j 根 K 對應 dates 的位置；pos 反過來（那天沒成交＝-1）；at：到那天為止最後一根（還沒上市＝-1） */
  idx: Int32Array; pos: Int32Array; at: Int32Array;
  /** 還原價 */
  o: Float64Array; h: Float64Array; l: Float64Array; c: Float64Array;
  /** 還原係數：還原價 ÷ f＝當時實際價格 */
  f: Float64Array;
  /** 收盤換算成現在的股數單位（只還原減資、變更面額），乘現在股本＝約當市值 */
  cs: Float64Array;
  /** 成交量（張，換算成現在的股數單位）、成交值（億） */
  v: Float64Array; val: Float64Array;
};
type Long = { dates: string[]; s: Map<string, Bars>; stocks: Record<string, ArchiveStock>; end: string };
let longHit: { at: number; v: Long } | null = null;
function getLong(): Long {
  if (longHit && Date.now() - longHit.at < 60 * 60_000) return longHit.v;
  const a = loadArchive({ adjust: false });
  const events = loadEvents(a.end), N = a.dates.length;
  const s = new Map<string, Bars>();
  for (const [code, x] of a.s) {
    const pos = new Int32Array(N).fill(-1), at = new Int32Array(N);
    let n = 0;
    for (let i = 0; i < N; i++) { if (!Number.isNaN(x.c[i]) && x.v[i] > 0) pos[i] = n++; at[i] = n - 1; }
    const F = factors(events[code], a.dates);
    const col = () => new Float64Array(n);
    const b: Bars = { idx: new Int32Array(n), pos, at, o: col(), h: col(), l: col(), c: col(), f: col(), cs: col(), v: col(), val: col() };
    for (let i = 0; i < N; i++) {
      const j = pos[i];
      if (j < 0) continue;
      const f = F.all?.[i] ?? 1, g = F.shares?.[i] ?? 1;
      b.idx[j] = i; b.f[j] = f;
      b.o[j] = x.o[i] * f; b.h[j] = x.h[i] * f; b.l[j] = x.l[i] * f; b.c[j] = x.c[i] * f;
      b.cs[j] = x.c[i] * g; b.v[j] = x.v[i] / g;
      b.val[j] = x.val[i] / 100; // 日 K 檔的成交金額單位是百萬
    }
    s.set(code, b);
    a.s.delete(code); // 用完就放掉，少佔一份記憶體
  }
  longHit = { at: Date.now(), v: { dates: a.dates, s, stocks: a.stocks, end: a.end } };
  return longHit.v;
}

/** 漲跌停價（實際價格）：前一天收盤依當天除權息換算成參考價，±10% 依升降單位往內取 */
const tick = (v: number) => (v >= 1000 ? 5 : v >= 500 ? 1 : v >= 100 ? 0.5 : v >= 50 ? 0.1 : v >= 10 ? 0.05 : 0.01);
function limitPrice(x: Bars, j: number, k: 1.1 | 0.9) {
  const v = (x.c[j - 1] / x.f[j]) * k, t = tick(v);
  return (k > 1 ? Math.floor(v / t + 1e-6) : Math.ceil(v / t - 1e-6)) * t;
}
// 新上市前 5 天沒有漲跌幅限制
const openLimitUp = (x: Bars, j: number) => j >= 5 && x.o[j] / x.f[j] >= limitPrice(x, j, 1.1) - 1e-6;
const lockedDown = (x: Bars, j: number) => j >= 5 && x.h[j] / x.f[j] <= limitPrice(x, j, 0.9) + 1e-6;

// ---------- 指標（以每檔自己的交易日計算） ----------
type Ctx = Bars & { cache: Map<string, ArrayLike<number>> };
function memo(x: Ctx, key: string, f: () => ArrayLike<number>) { let a = x.cache.get(key); if (!a) { a = f(); x.cache.set(key, a); } return a; }
const sma = (a: Float64Array, n: number) => { const out = new Float64Array(a.length).fill(NaN); let s = 0; for (let i = 0; i < a.length; i++) { s += a[i]; if (i >= n) s -= a[i - n]; if (i >= n - 1) out[i] = s / n; } return out; };
const ma = (x: Ctx, n: number) => memo(x, `ma${n}`, () => sma(x.c, n));
/** 含當天的近 n 日收盤最高（sign=1）或最低（sign=-1） */
const extreme = (x: Ctx, n: number, sign: 1 | -1) => memo(x, `ex${sign}${n}`, () => {
  const a = x.c, out = new Float64Array(a.length).fill(NaN), q: number[] = [];
  let head = 0;
  for (let i = 0; i < a.length; i++) {
    while (q.length > head && (a[i] - a[q[q.length - 1]]) * sign >= 0) q.pop();
    q.push(i);
    if (q[head] <= i - n) head++;
    if (i >= n - 1) out[i] = a[q[head]];
  }
  return out;
});
/** 今天的量是前 n 天均量的幾倍 */
const volRatio = (x: Ctx, n: number) => memo(x, `vr${n}`, () => { const m = sma(x.v, n), out = new Float64Array(x.v.length).fill(NaN); for (let j = n; j < out.length; j++) out[j] = x.v[j] / m[j - 1]; return out; });
function rsi(x: Ctx, n: number) {
  return memo(x, `rsi${n}`, () => {
    const out = new Float64Array(x.c.length).fill(NaN); let up = 0, dn = 0;
    for (let i = 1; i < x.c.length; i++) {
      const d = x.c[i] - x.c[i - 1], u = Math.max(d, 0), w = Math.max(-d, 0);
      if (i <= n) { up += u / n; dn += w / n; } else { up = (up * (n - 1) + u) / n; dn = (dn * (n - 1) + w) / n; }
      if (i >= n) out[i] = dn === 0 ? 100 : 100 - 100 / (1 + up / dn);
    }
    return out;
  });
}

/** 指標需要往前看幾天 */
function warmup(spec: Spec) {
  let w = 2;
  for (const c of spec.entry) {
    if ("n" in c) w = Math.max(w, c.n + 1);
    if (c.k === "maBull") w = Math.max(w, 61);
  }
  for (const e of spec.exit) if (e.k === "belowMA") w = Math.max(w, e.n);
  return w;
}

type Chip = { dates: Map<string, number>; f: Map<string, number[]>; t: Map<string, number[]> };
function chipStreaks(): Chip {
  const days = getChips();
  const dates = new Map(days.map((d, i) => [d.date, i]));
  const f = new Map<string, number[]>(), t = new Map<string, number[]>();
  // 連買／連賣天數：正數＝連買 N 天、負數＝連賣 N 天
  const add = (m: Map<string, number[]>, code: string, i: number, v: number) => {
    let a = m.get(code); if (!a) { a = new Array(days.length).fill(0); m.set(code, a); }
    const p = i ? a[i - 1] : 0;
    a[i] = v > 0 ? (p > 0 ? p + 1 : 1) : v < 0 ? (p < 0 ? p - 1 : -1) : 0;
  };
  days.forEach((d, i) => { for (const [code, x] of Object.entries(d.s)) { add(f, code, i, x[0] ?? 0); add(t, code, i, x[1] ?? 0); } });
  return { dates, f, t };
}

function test(c: Cond, x: Ctx, j: number, code: string, date: string, chip: Chip | null): boolean {
  const C = x.c[j];
  switch (c.k) {
    case "aboveMA": return C > ma(x, c.n)[j];
    case "belowMA": return C < ma(x, c.n)[j];
    case "crossMA": { const m = ma(x, c.n); return j > 0 && C > m[j] && x.c[j - 1] <= m[j - 1]; }
    case "maBull": return ma(x, 5)[j] > ma(x, 20)[j] && ma(x, 20)[j] > ma(x, 60)[j];
    case "newHigh": return C >= extreme(x, c.n, 1)[j];
    case "newLow": return C <= extreme(x, c.n, -1)[j];
    case "chg": { if (j < c.n) return false; const p = (C / x.c[j - c.n] - 1) * 100; return (c.min == null || p >= c.min) && (c.max == null || p <= c.max); }
    case "volRatio": return volRatio(x, c.n)[j] >= c.min;
    case "price": { const p = r2(C / x.f[j]); return (c.min == null || p >= c.min) && (c.max == null || p <= c.max); }
    case "value": return x.val[j] >= c.min;
    case "rsi": { const r = rsi(x, c.n)[j]; return Number.isFinite(r) && (c.min == null || r >= c.min) && (c.max == null || r <= c.max); }
    default: {
      const di = chip?.dates.get(date);
      if (di == null) return false;
      const a = (c.k.startsWith("foreign") ? chip!.f : chip!.t).get(code);
      const s = a?.[di] ?? 0;
      return c.k.endsWith("Buy") ? s >= c.days : s <= -c.days;
    }
  }
}

export type Trade = { code: string; name: string; inDate: string; inPrice: number; outDate: string | null; outPrice: number; ret: number; days: number; why: string; /** 已下市櫃，沒有個股頁 */ gone?: boolean };
export type Result = {
  from: string; to: string; days: number;
  /** 範圍內的股票數，其中 gone 檔已經下市櫃 */
  universeSize: number; gone: number;
  /** 回測期間比完整歷史短的原因（例如法人資料只有幾十天）；null＝用滿全部歷史 */
  short: string | null;
  /** 年化報酬：不滿一年不換算 */
  ret: number; annual: number | null; bench: number | null; benchAnnual: number | null;
  maxDD: number; benchDD: number | null; trades: number; winRate: number | null; avgRet: number | null; avgDays: number | null;
  /** 逐年成績（頭尾可能不滿一年）；交易以賣出日歸年 */
  years: { y: string; ret: number; bench: number | null; trades: number; winRate: number | null }[];
  curve: [string, number, number | null][]; list: Trade[]; holding: Trade[];
  today: { code: string; name: string; close: number; chg: number; value: number }[];
  note: string[];
};

const FEE = 0.001425, TAX = 0.003;
const DAY = 86_400_000;

export function backtest(spec: Spec, opts: { watchlist?: string[] } = {}): Result {
  const D = getLong();
  const N = D.dates.length, T = N - 1;
  const note: string[] = [];
  const usesChips = spec.entry.some((c) => c.k.startsWith("foreign") || c.k.startsWith("trust"));
  const chip = usesChips ? chipStreaks() : null;
  const isGone = (c: string) => !BY_CODE.has(c) && !ETFS[c];

  // 範圍
  let codes: string[];
  const u = spec.universe;
  if (u.k === "codes") codes = u.codes ?? [];
  else if (u.k === "watchlist") codes = opts.watchlist ?? [];
  else if (u.k === "theme") codes = THEMES[u.name!] ?? [];
  else if (u.k === "industry") codes = UNIVERSE.filter((s) => s.ind === u.name).map((s) => s.c);
  else if (u.k === "tw50") codes = UNIVERSE.filter((s) => s.m === "tse").map((s) => s.c);
  else codes = [...D.s.keys()].filter((c) => !ETFS[c] && (u.k === "all" || (D.stocks[c]?.m.some(([m]) => m === u.k) ?? BY_CODE.get(c)?.m === u.k)));
  codes = [...new Set(codes)].filter((c) => D.s.get(c)?.c.length);
  if (u.k === "industry" && !codes.length) note.push(`找不到「${u.name}」這個產業，請換個說法`);
  if (u.k === "watchlist" && !codes.length) note.push("自選股是空的（或還沒有日 K 資料）");
  if (u.k === "theme" || u.k === "industry") note.push(`「${u.name}」用的是現在的${u.k === "theme" ? "族群名單" : "產業分類"}，不含已下市的股票；${u.k === "theme" ? "名單裡多半是後來紅起來的股票，" : ""}成績會偏樂觀`);
  if (u.k === "codes" || u.k === "watchlist") note.push("股票是現在挑的，等於先知道哪些公司後來活得好，過去的成績會偏樂觀");
  if (u.k === "tw50") note.push("市值前 50 大是用現在的股本 × 當時股價估的，不含已下市的公司，跟當時的 0050 成分股會有出入");

  const ctx = new Map(codes.map((c): [string, Ctx] => [c, { ...D.s.get(c)!, cache: new Map() }]));
  /** 當天屬於上市還是上櫃（上櫃轉上市的，轉之前算上櫃） */
  const market = (c: string, d: string) => D.stocks[c]?.m.find(([, a, b]) => a <= d && d <= b)?.[0] ?? BY_CODE.get(c)?.m;

  // 回測期間：能測多長就測多長；指標要暖身，籌碼只有最近幾十天
  let start = warmup(spec);
  let short: string | null = null;
  if (chip) {
    const first = D.dates.findIndex((d) => chip.dates.has(d));
    const need = Math.max(...spec.entry.map((c) => ("days" in c ? c.days : 0)));
    if (first >= 0 && first + need > start) { start = first + need; short = `法人買賣超資料從 ${D.dates[first].replace(/-/g, "/")} 才開始有`; }
  }
  // 指定的股票都比較晚上市：從第一檔有資料的那天開始
  const born = Math.min(...codes.map((c) => ctx.get(c)!.idx[0]));
  if (Number.isFinite(born) && born > start) { start = born; short = "選的股票比較晚才上市"; }
  start = Math.max(1, Math.min(start, N - 2));

  // 0050 權值股：每天用「股本 × 收盤」排出上市市值前 50 大
  const tw50 = (t: number) => {
    const cap = codes.flatMap((c) => { const x = ctx.get(c)!, j = x.at[t]; return j < 0 ? [] : [[c, (BY_CODE.get(c)?.sh ?? 0) * x.cs[j]] as const]; }).sort((a, b) => b[1] - a[1]);
    return new Set(cap.slice(0, 50).map(([c]) => c));
  };

  const signals = (t: number) => {
    const set = u.k === "tw50" ? tw50(t) : null, date = D.dates[t];
    const out: { code: string; score: number; close: number; chg: number; value: number }[] = [];
    for (const code of codes) {
      if (set && !set.has(code)) continue;
      const x = ctx.get(code)!, j = x.pos[t];
      if (j < 1) continue;
      if (u.minValue && x.val[j] < u.minValue) continue;
      if (!spec.entry.every((c) => test(c, x, j, code, date, chip))) continue;
      if ((u.k === "tse" || u.k === "otc") && market(code, date) !== u.k) continue;
      const chg = (x.c[j] / x.c[j - 1] - 1) * 100;
      out.push({ code, close: r2(x.c[j] / x.f[j]), chg: r2(chg), value: r2(x.val[j]), score: spec.rank === "chg" ? chg : spec.rank === "volRatio" ? volRatio(x, 20)[j] || 0 : x.val[j] });
    }
    return out.sort((a, b) => b.score - a.score);
  };

  type Pos = { code: string; x: Ctx; t0: number; price: number; shares: number; peak: number; sellNextOpen?: string };
  const held: Pos[] = [];
  let pending: string[] = [];
  let cash = 1_000_000, noBuy = 0, noSell = 0, lost = 0;
  const trades: Trade[] = [];
  const curve: [string, number, number | null][] = [];
  const name = (c: string) => BY_CODE.get(c)?.n ?? ETFS[c] ?? D.stocks[c]?.n ?? c;
  const sl = spec.exit.find((e) => e.k === "stopLoss") as { pct: number } | undefined;
  const tp = spec.exit.find((e) => e.k === "takeProfit") as { pct: number } | undefined;
  const tr = spec.exit.find((e) => e.k === "trailing") as { pct: number } | undefined;
  const md = spec.exit.find((e) => e.k === "maxDays") as { n: number } | undefined;
  const bm = spec.exit.filter((e) => e.k === "belowMA") as { n: number }[];

  const close = (p: Pos, t: number, price: number, why: string) => {
    cash += p.shares * price * (1 - FEE - TAX);
    trades.push({ code: p.code, name: name(p.code), inDate: D.dates[p.t0], inPrice: r2(p.price), outDate: D.dates[t], outPrice: r2(price), ret: r2(((price * (1 - FEE - TAX)) / (p.price * (1 + FEE)) - 1) * 100), days: p.x.at[t] - p.x.pos[p.t0] + 1, why, gone: isGone(p.code) || undefined });
    held.splice(held.indexOf(p), 1);
  };
  const equity = (t: number) => cash + held.reduce((a, p) => a + p.shares * p.x.c[p.x.at[t]], 0);
  /** 停止交易超過 30 天才下市（倒閉、下市處分）：手上的股票賣不掉。合併、換股的停牌只有幾天 */
  const wiped = (p: Pos, t: number) => {
    const g = D.stocks[p.code]?.gone;
    return !!g && isGone(p.code) && D.dates[t] >= g.date && Date.parse(g.date) - Date.parse(D.dates[p.x.idx[p.x.idx.length - 1]]) > 30 * DAY;
  };

  for (let t = start; t < N; t++) {
    // ① 開盤：前一天收盤觸發的出場賣出、前一天訊號買進
    for (const p of [...held]) {
      const j = p.x.pos[t];
      if (j < 0) { if (wiped(p, t)) { lost++; close(p, t, 0, "停止交易後下市，當作賠光"); } continue; }
      if (p.sellNextOpen && !lockedDown(p.x, j)) close(p, t, p.x.o[j], p.sellNextOpen);
    }
    if (pending.length) {
      const eq = equity(t - 1);
      for (const code of pending) {
        const x = ctx.get(code)!, j = x.pos[t];
        if (j < 0 || !(x.o[j] > 0) || held.length >= spec.hold.max) continue;
        if (openLimitUp(x, j)) { noBuy++; continue; }
        const amt = Math.min(cash, eq / spec.hold.max);
        if (amt < 1000) continue;
        cash -= amt;
        held.push({ code, x, t0: t, price: x.o[j], shares: amt / (x.o[j] * (1 + FEE)), peak: x.o[j] });
      }
      pending = [];
    }
    // ② 盤中：停損、停利、移動停利（同一天都碰到時保守當作先停損）
    for (const p of [...held]) {
      const x = p.x, j = x.pos[t];
      if (j < 0) continue;
      const o = x.o[j], h = x.h[j], l = x.l[j], c = x.c[j];
      const stops: [number, string][] = [];
      if (sl) stops.push([p.price * (1 - sl.pct / 100), `停損 ${sl.pct}%`]);
      if (tr) stops.push([p.peak * (1 - tr.pct / 100), `移動停利 ${tr.pct}%`]);
      const stop = stops.sort((a, b) => b[0] - a[0])[0];
      const days = j - x.pos[p.t0] + 1;
      if (lockedDown(x, j)) {
        // 整天鎖跌停賣不掉，隔天條件還成立才賣
        if (p.sellNextOpen || (stop && l <= stop[0]) || (md && days >= md.n)) noSell++;
      } else {
        if (stop && l <= stop[0]) { close(p, t, Math.min(o, stop[0]), stop[1]); continue; }
        if (tp && h >= p.price * (1 + tp.pct / 100)) { close(p, t, Math.max(o, p.price * (1 + tp.pct / 100)), `停利 ${tp.pct}%`); continue; }
        // ③ 收盤：持有天數
        if (md && days >= md.n) { close(p, t, c, `抱滿 ${md.n} 天`); continue; }
      }
      p.peak = Math.max(p.peak, h);
      // 合併、換股等下市：最後交易日收盤賣掉（停牌很久才下市的走上面 wiped）
      if (j === x.idx.length - 1 && t < T && isGone(p.code)) {
        const g = D.stocks[p.code]?.gone;
        if (!g || Date.parse(g.date) - Date.parse(D.dates[t]) <= 30 * DAY) { close(p, t, c, "下市前最後一天賣出"); continue; }
      }
      const hit = bm.find((e) => c < ma(x, e.n)[j]);
      if (hit && t > p.t0) p.sellNextOpen ??= `跌破${maName(hit.n)}`;
    }
    // ④ 收盤後選股，隔天開盤買
    if (t < T) {
      const free = spec.hold.max - held.filter((p) => !p.sellNextOpen).length;
      if (free > 0) { const have = new Set(held.map((p) => p.code)); pending = signals(t).filter((s) => !have.has(s.code)).slice(0, free).map((s) => s.code); }
    }
    curve.push([D.dates[t], equity(t), null]);
  }

  // 0050 對照（同一段期間買進持有，含息）
  const b = D.s.get("0050");
  if (b) {
    const base = b.c[b.at[start]];
    for (const [i, row] of curve.entries()) row[2] = r2((b.c[b.at[start + i]] / base) * 100);
  }
  for (const row of curve) row[1] = r2((row[1] / 1_000_000) * 100);
  const lastRow = curve[curve.length - 1];
  const ret = r2(lastRow[1] - 100), bench = lastRow[2] == null ? null : r2(lastRow[2] - 100);
  const yrs = (Date.parse(D.dates[T]) - Date.parse(D.dates[start])) / (365.25 * DAY);
  const annual = (v: number | null) => (v == null || yrs < 1 ? null : r2((Math.max(0, 1 + v / 100) ** (1 / yrs) - 1) * 100));
  const drawdown = (k: 1 | 2) => { let peak = 100, dd = 0; for (const row of curve) { const v = row[k] ?? peak; peak = Math.max(peak, v); dd = Math.min(dd, (v / peak - 1) * 100); } return r2(dd); };
  const winPct = (a: Trade[]) => (a.length ? r2((a.filter((x) => x.ret > 0).length / a.length) * 100) : null);

  // 逐年：每年用前一年最後一天當起點
  const years: Result["years"] = [];
  let prev: [string, number, number | null] = [curve[0][0], 100, 100];
  for (const [i, row] of curve.entries()) {
    const y = row[0].slice(0, 4);
    if (curve[i + 1]?.[0].slice(0, 4) === y) continue;
    const mine = trades.filter((x) => x.outDate!.startsWith(y));
    years.push({ y, ret: r2((prev[1] > 0 ? row[1] / prev[1] - 1 : 0) * 100), bench: row[2] == null ? null : r2((row[2] / prev[2]! - 1) * 100), trades: mine.length, winRate: winPct(mine) });
    prev = row;
  }

  if (noBuy) note.push(`有 ${noBuy} 次隔天一開盤就漲停，當作買不到`);
  if (noSell) note.push(`有 ${noSell} 次想賣時整天鎖跌停，延到能賣的日子才賣`);
  if (lost) note.push(`有 ${lost} 檔持有中停止交易、後來下市，當作賠光`);

  const holding: Trade[] = held.map((p) => {
    const j = p.x.at[T], c = p.x.c[j];
    return { code: p.code, name: name(p.code), inDate: D.dates[p.t0], inPrice: r2(p.price), outDate: null, outPrice: r2(c), ret: r2((c / p.price - 1) * 100), days: j - p.x.pos[p.t0] + 1, why: p.sellNextOpen ? `${p.sellNextOpen}，下個交易日開盤賣` : "持有中" };
  });
  // 只停利不停損的策略，賠錢的都還抱著，勝率會虛高
  const win = winPct(trades), winAll = winPct([...trades, ...holding]);
  if (win != null && winAll != null && win - winAll >= 3) note.push(`勝率只算已經賣出的 ${trades.length} 筆；手上還抱著 ${holding.length} 檔，其中 ${holding.filter((x) => x.ret <= 0).length} 檔賠錢，算進去勝率是 ${winAll.toFixed(0)}%`);
  return {
    from: D.dates[start], to: D.dates[T], days: N - start, universeSize: codes.length, gone: codes.filter(isGone).length, short,
    ret, annual: annual(ret), bench, benchAnnual: annual(bench), maxDD: drawdown(1), benchDD: b ? drawdown(2) : null,
    trades: trades.length, winRate: win,
    avgRet: trades.length ? r2(trades.reduce((a, x) => a + x.ret, 0) / trades.length) : null,
    avgDays: trades.length ? r2(trades.reduce((a, x) => a + x.days, 0) / trades.length) : null,
    years, curve, list: trades.slice(-200).reverse(), holding,
    today: signals(T).slice(0, 30).map(({ code, close, chg, value }) => ({ code, name: name(code), close, chg, value })),
    note,
  };
}
