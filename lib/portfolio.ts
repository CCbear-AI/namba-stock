// 持股記帳與風險計算（純計算，不碰網路與儲存；算例檢查：npm run portfolio-check）
// 成本用移動平均、含手續費；一「趟」＝同一檔從買進到全部賣光，勝率與賺賠比都以趟計算，分批賣不會灌水

export type TradeKind = "buy" | "sell" | "div" | "stk";
export type Trade = {
  id: string;
  d: string; // 日期 YYYY-MM-DD
  c: string; // 代號
  t: TradeKind;
  q: number; // 股數（div 為 0；stk 可為負，表示減資減少的股數）
  p: number; // 每股成交價（div 時是「實際收到的總金額」）
  fee: number;
  tax: number;
  note?: string;
};
export type FeeSet = { disc: number; min: number }; // disc：手續費折數（0.6＝6 折）；min：單筆最低手續費

const FEE = 0.001425;
export const isEtf = (c: string) => c.startsWith("00");
/** 債券 ETF（代號 B 結尾）目前停徵證交稅 */
export const taxRate = (c: string, dayTrade = false) => (isEtf(c) ? (/B$/i.test(c) ? 0 : 0.001) : dayTrade ? 0.0015 : 0.003);
export const calcFee = (amt: number, s: FeeSet) => (amt > 0 ? Math.max(s.min, Math.floor(amt * FEE * s.disc + 1e-6)) : 0);
export const calcTax = (amt: number, c: string, dayTrade = false) => Math.floor(amt * taxRate(c, dayTrade) + 1e-6);
/** 用某個價格全部賣掉，扣完手續費和稅拿回多少 */
export const netSell = (c: string, q: number, p: number, s: FeeSet) => { const a = q * p; return a - calcFee(a, s) - calcTax(a, c); };

export type Round = { c: string; start: string; end: string; bought: number; pnl: number; ret: number; days: number; div: number };
export type Position = { c: string; start: string; q: number; cost: number; avg: number; realized: number; div: number };
export type Problem = { id: string; msg: string };
export type Book = {
  positions: Position[];
  rounds: Round[]; // 已結束的趟，依結束日排序
  cash: { d: string; v: number }[]; // 每次實現的損益（賣出、股利）
  problems: Problem[]; // 對不起來、沒算進去的紀錄
};

const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);

export function buildBook(trades: Trade[]): Book {
  type Open = { start: string; q: number; cost: number; bought: number; realized: number; div: number };
  const open = new Map<string, Open>(), last = new Map<string, Round>();
  const rounds: Round[] = [], cash: Book["cash"] = [], problems: Problem[] = [];
  // 同一天照輸入順序
  const list = trades.map((t, i) => ({ t, i })).sort((a, b) => a.t.d.localeCompare(b.t.d) || a.i - b.i).map((x) => x.t);
  const done = new Set<Trade>();

  const apply = (t: Trade) => {
    done.add(t);
    const o = open.get(t.c);
    if (t.t === "buy") {
      const amt = t.q * t.p + t.fee + t.tax;
      if (o) { o.q += t.q; o.cost += amt; o.bought += amt; }
      else open.set(t.c, { start: t.d, q: t.q, cost: amt, bought: amt, realized: 0, div: 0 });
      return;
    }
    if (t.t === "div") {
      const r = last.get(t.c);
      if (o) { o.div += t.p; o.realized += t.p; }
      // 除息後先賣掉、股利才入帳：算回上一趟
      else if (r) { r.div += t.p; r.pnl += t.p; r.ret = r.pnl / r.bought; }
      else { problems.push({ id: t.id, msg: "這筆股利之前沒有買進紀錄" }); return; }
      cash.push({ d: t.d, v: t.p });
      return;
    }
    if (t.t === "stk") {
      if (!o) problems.push({ id: t.id, msg: "這天手上沒有持股，無法調整股數" });
      else if (o.q + t.q <= 0) problems.push({ id: t.id, msg: "調整後股數會變成 0 或負數" });
      else o.q += t.q;
      return;
    }
    if (!o || o.q < t.q) { problems.push({ id: t.id, msg: `賣出 ${t.q} 股，但那時只有 ${o?.q ?? 0} 股` }); return; }
    const costOut = o.q === t.q ? o.cost : (o.cost * t.q) / o.q;
    const gain = t.q * t.p - t.fee - t.tax - costOut;
    o.q -= t.q; o.cost -= costOut; o.realized += gain;
    cash.push({ d: t.d, v: gain });
    if (o.q === 0) {
      const r: Round = { c: t.c, start: o.start, end: t.d, bought: o.bought, pnl: o.realized, ret: o.realized / o.bought, days: dayDiff(o.start, t.d), div: o.div };
      rounds.push(r); last.set(t.c, r); open.delete(t.c);
    }
  };

  list.forEach((t, i) => {
    if (done.has(t)) return;
    // 同一天先輸入賣、後輸入買（例如先賣後買的當沖）：股數不夠時先把當天的買進補進來
    if (t.t === "sell") {
      for (let k = i + 1; k < list.length && list[k].d === t.d && (open.get(t.c)?.q ?? 0) < t.q; k++) {
        if (list[k].c === t.c && list[k].t === "buy" && !done.has(list[k])) apply(list[k]);
      }
    }
    apply(t);
  });
  const positions = [...open].map(([c, o]): Position => ({ c, start: o.start, q: o.q, cost: o.cost, avg: o.cost / o.q, realized: o.realized, div: o.div }));
  return { positions, rounds, cash, problems };
}

export type Stats = {
  n: number; wins: number; losses: number; winRate: number; lo: number; hi: number; // lo～hi：勝率的 95% 可能範圍（Wilson）
  avgWin: number; avgLoss: number; payoff: number | null; breakeven: number | null; expect: number; expectRet: number; days: number; maxLosing: number;
};
/** 真實勝率、賺賠比；沒有已結束的交易回傳 null */
export function stats(rounds: Round[]): Stats | null {
  const n = rounds.length;
  if (!n) return null;
  const w = rounds.filter((r) => r.pnl > 0), l = rounds.filter((r) => r.pnl < 0);
  const mean = (a: number[]) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const p = w.length / n, z = 1.96, k = 1 + (z * z) / n;
  const mid = (p + (z * z) / (2 * n)) / k, half = (z / k) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  const avgWin = mean(w.map((r) => r.pnl)), avgLoss = -mean(l.map((r) => r.pnl));
  const payoff = w.length && l.length ? avgWin / avgLoss : null;
  let run = 0, maxLosing = 0;
  for (const r of rounds) { run = r.pnl < 0 ? run + 1 : 0; maxLosing = Math.max(maxLosing, run); }
  return {
    n, wins: w.length, losses: l.length, winRate: p, lo: Math.max(0, mid - half), hi: Math.min(1, mid + half),
    avgWin, avgLoss, payoff, breakeven: payoff == null ? null : 1 / (1 + payoff),
    expect: mean(rounds.map((r) => r.pnl)), expectRet: mean(rounds.map((r) => r.ret)), days: mean(rounds.map((r) => r.days)), maxLosing,
  };
}

/** 最多買幾股：碰到停損的虧損（含來回手續費與稅）不超過 riskAmt，而且買進金額不超過 maxAmt */
export function sizeFor(c: string, entry: number, stop: number, riskAmt: number, maxAmt: number, s: FeeSet) {
  const lossOf = (q: number) => q * entry + calcFee(q * entry, s) - netSell(c, q, stop, s);
  const fit = (ok: (q: number) => boolean, hi: number) => { let lo = 0; while (lo < hi) { const m = Math.ceil((lo + hi) / 2); if (ok(m)) lo = m; else hi = m - 1; } return lo; };
  if (!(entry > 0) || !(stop > 0) || stop >= entry) return null;
  const top = Math.floor(maxAmt / entry);
  const bySize = fit((q) => q * entry + calcFee(q * entry, s) <= maxAmt, Math.max(0, top));
  const q = fit((x) => lossOf(x) <= riskAmt, bySize);
  return { q, limit: q < bySize ? ("risk" as const) : ("size" as const), loss: q ? lossOf(q) : 0, amt: q * entry };
}

/** 日報酬；停牌、或超過單日漲跌幅限制（分割、減資沒還原）的當缺值 */
export function returns(c: (number | null)[]): (number | null)[] {
  return c.slice(1).map((x, i) => { const p = c[i]; if (x == null || p == null || !(p > 0)) return null; const r = x / p - 1; return Math.abs(r) > 0.11 ? null : r; });
}
/** 相關係數（兩檔都有交易的日子至少 40 天才算） */
export function corr(a: (number | null)[], b: (number | null)[]): number | null {
  const xs: number[] = [], ys: number[] = [];
  a.forEach((x, i) => { const y = b[i]; if (x != null && y != null) { xs.push(x); ys.push(y); } });
  const n = xs.length;
  if (n < 40) return null;
  const mx = xs.reduce((s, v) => s + v, 0) / n, my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;
  for (let i = 0; i < n; i++) { sxy += (xs[i] - mx) * (ys[i] - my); sxx += (xs[i] - mx) ** 2; syy += (ys[i] - my) ** 2; }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : null;
}

/** 檢查一筆紀錄（表單與匯入備份共用），有錯回傳原因 */
export function checkTrade(x: unknown): string | null {
  const t = x as Trade;
  if (!t || typeof t !== "object") return "格式不對";
  if (typeof t.id !== "string" || !t.id) return "缺少編號";
  if (typeof t.d !== "string" || !/^\d{4}-\d\d-\d\d$/.test(t.d) || Number.isNaN(Date.parse(t.d))) return "日期不對";
  if (typeof t.c !== "string" || !/^[0-9A-Z]{4,6}$/.test(t.c)) return "代號不對";
  if (!["buy", "sell", "div", "stk"].includes(t.t)) return "類型不對";
  if (![t.q, t.p, t.fee, t.tax].every((v) => typeof v === "number" && Number.isFinite(v))) return "數字不對";
  if (t.fee < 0 || t.tax < 0) return "手續費和稅不能是負數";
  if (!Number.isInteger(t.q)) return "股數要是整數";
  if ((t.t === "buy" || t.t === "sell") && !(t.q > 0 && t.p > 0)) return "股數和價格要大於 0";
  if (t.t === "div" && !(t.p > 0)) return "股利金額要大於 0";
  if (t.t === "stk" && t.q === 0) return "股數不能是 0";
  return null;
}
