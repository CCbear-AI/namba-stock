// 全市場估值與財務體質（scripts/fin.ts 每個交易日更新 data/fin.json）：同業比較、選股器用
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { UNIVERSE, BY_CODE } from "./universe";

/** 本益比、股價淨值比、殖利率%、近四季 ROE%、負債比%、流動比%、毛利率%、營益率%（財報為今年累計）、累計 EPS、財報季別、市值（億） */
export type FinTuple = [number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, number | null, string, number | null];
export type FinFile = { date: string; s: Record<string, FinTuple> };

export type Fin = {
  per: number | null; pbr: number | null; yld: number | null; roe: number | null;
  debt: number | null; cur: number | null; gm: number | null; om: number | null;
  eps: number | null; q: string; cap: number | null;
};
/** 掛在全市場掃描每一列上的精簡版（選股條件用） */
export type FinScan = Pick<Fin, "per" | "pbr" | "yld" | "roe" | "debt"> & { perMed: number | null };

export const METRICS = ["per", "pbr", "yld", "roe", "gm", "om", "debt", "cur"] as const;
export type Metric = (typeof METRICS)[number];
/** 同業至少要有這麼多檔有數字才算中位數，太少沒有代表性 */
export const MIN_PEERS = 5;

export const median = (a: number[]) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y), m = s.length >> 1;
  return Math.round((s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2) * 100) / 100;
};

const toFin = (t: FinTuple): Fin => ({ per: t[0], pbr: t[1], yld: t[2], roe: t[3], debt: t[4], cur: t[5], gm: t[6], om: t[7], eps: t[8], q: t[9], cap: t[10] });

let hit: { at: number; date: string; s: Map<string, Fin>; scan: Map<string, FinScan> } | null = null;
export function getFin() {
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit;
  const f = path.join(process.cwd(), "data", "fin.json");
  const j: FinFile = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { date: "", s: {} };
  const s = new Map(Object.entries(j.s).map(([c, t]) => [c, toFin(t)]));
  // 各產業本益比中位數（只算有本益比的，也就是近四季有賺錢的）
  const by = new Map<string, number[]>();
  for (const u of UNIVERSE) {
    const v = s.get(u.c)?.per;
    if (v != null) by.set(u.ind, [...(by.get(u.ind) ?? []), v]);
  }
  const med = new Map([...by].map(([k, a]) => [k, a.length >= MIN_PEERS ? median(a) : null]));
  const scan = new Map([...s].map(([c, x]): [string, FinScan] => [c, { per: x.per, pbr: x.pbr, yld: x.yld, roe: x.roe, debt: x.debt, perMed: med.get(BY_CODE.get(c)?.ind ?? "") ?? null }]));
  return (hit = { at: Date.now(), date: j.date, s, scan });
}
