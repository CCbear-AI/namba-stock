// 法人預估（使用者手動記錄）：上下修、預估本益比、離目標價多遠。純計算，算例檢查見 scripts/estimates-check.ts
/** 一次看到的預估：同一來源、同一天；eps 是年度 → 每股盈餘，tp 是目標價，至少要有一個 */
export type Est = { id: string; c: string; d: string; src: string; eps: Record<string, number>; tp?: number };
/** 跟同一來源上一次的比較；pct 在前值 ≤ 0 時沒有意義，給 null */
export type Rev = { from: number; fromD: string; diff: number; pct: number | null };
export type Latest = { v: number; d: string; rev: Rev | null };
export type SrcView = { src: string; d: string; eps: { y: string; x: Latest }[]; tp: Latest | null };

const okDate = (d: unknown) => typeof d === "string" && /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** 檢查一筆紀錄，沒問題回傳 null */
export function checkEst(x: unknown): string | null {
  const e = x as Partial<Est> | null;
  if (!e || typeof e !== "object" || typeof e.id !== "string" || !e.id) return "紀錄格式不對";
  if (typeof e.c !== "string" || !/^[0-9A-Z]{4,6}$/.test(e.c)) return "股票代號不對";
  if (!okDate(e.d)) return "日期不對";
  if (typeof e.src !== "string" || !e.src.trim() || e.src.length > 30) return "請填來源（30 字內）";
  if (!e.eps || typeof e.eps !== "object" || Array.isArray(e.eps)) return "EPS 格式不對";
  const eps = Object.entries(e.eps);
  if (eps.some(([y, v]) => !/^20\d\d$/.test(y) || !isNum(v) || Math.abs(v) > 10_000)) return "EPS 不對";
  if (e.tp !== undefined && !(isNum(e.tp) && e.tp > 0 && e.tp <= 1_000_000)) return "目標價要大於 0";
  if (!eps.length && e.tp === undefined) return "EPS 和目標價至少填一個";
  return null;
}

/** 舊到新；同一天的照輸入順序 */
const byDate = (list: Est[]) => list.map((e, i) => ({ e, i })).sort((a, b) => a.e.d.localeCompare(b.e.d) || a.i - b.i).map((x) => x.e);

function latest(rows: { d: string; v: number }[]): Latest | null {
  const a = rows.at(-1), b = rows.at(-2);
  if (!a) return null;
  return { ...a, rev: b ? { from: b.v, fromD: b.d, diff: a.v - b.v, pct: b.v > 0 ? (a.v / b.v - 1) * 100 : null } : null };
}

/** 某檔股票每個來源的最新預估與上下修（只跟同一來源、同一年度比）；最近更新的來源排前面 */
export function viewOf(list: Est[], code: string): SrcView[] {
  const by = new Map<string, Est[]>();
  for (const e of byDate(list.filter((x) => x.c === code))) by.set(e.src, [...(by.get(e.src) ?? []), e]);
  return [...by].map(([src, es]) => ({
    src, d: es.at(-1)!.d,
    eps: [...new Set(es.flatMap((e) => Object.keys(e.eps)))].sort().map((y) => ({ y, x: latest(es.filter((e) => e.eps[y] !== undefined).map((e) => ({ d: e.d, v: e.eps[y] })))! })),
    tp: latest(es.filter((e) => e.tp !== undefined).map((e) => ({ d: e.d, v: e.tp! }))),
  })).sort((a, b) => b.d.localeCompare(a.d));
}

/** 預估本益比；EPS ≤ 0（虧損）或沒有股價時沒有意義 */
export const fwdPe = (px: number, eps: number) => (px > 0 && eps > 0 ? px / eps : null);
/** 離目標價還有多少 %（正的＝目標價比現價高） */
export const upside = (px: number, tp: number) => (px > 0 ? (tp / px - 1) * 100 : null);

/** 某年度四季 EPS 都公布時的合計；q 的格式是 "26Q1"（/api/fundamental） */
export function actualEps(quarters: { q: string; eps: number | null }[], year: string): number | null {
  const v = [1, 2, 3, 4].map((n) => quarters.find((x) => x.q === `${year.slice(2)}Q${n}`)?.eps ?? null);
  return v.every((x) => x != null) ? Math.round(v.reduce<number>((a, x) => a + x!, 0) * 100) / 100 : null;
}
