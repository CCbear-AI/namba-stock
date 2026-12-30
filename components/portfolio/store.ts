"use client";
// 交易紀錄：只存在這台裝置的瀏覽器，不送到伺服器，也不要放進儲存庫（儲存庫是公開的）
import { useMemo, useSyncExternalStore } from "react";
import { buildBook, checkTrade, type Trade } from "@/lib/portfolio";

export type Settings = { capital: number; disc: number; min: number; riskPct: number; maxOne: number; maxInd: number };
export type Data = { trades: Trade[]; stops: Record<string, number>; set: Settings; backupAt: number; changedAt: number };
const KEY = "namba.portfolio";
const DEF: Settings = { capital: 0, disc: 1, min: 20, riskPct: 1, maxOne: 20, maxInd: 40 };
const EMPTY: Data = { trades: [], stops: {}, set: DEF, backupAt: 0, changedAt: 0 };

const between = (v: unknown, lo: number, hi: number, def: number) => (typeof v === "number" && v >= lo && v <= hi ? v : def);
/** 讀進來的資料逐筆檢查；有任何一筆壞掉就丟錯，不默默漏掉 */
function parse(raw: string): Data {
  const j = JSON.parse(raw) as Partial<Data>;
  if (!j || !Array.isArray(j.trades)) throw new Error("這不是持股備份檔");
  j.trades.forEach((t, i) => { const e = checkTrade(t); if (e) throw new Error(`第 ${i + 1} 筆：${e}`); });
  const s = (j.set ?? {}) as Partial<Settings>;
  return {
    trades: j.trades,
    stops: Object.fromEntries(Object.entries(j.stops ?? {}).filter(([c, v]) => /^[0-9A-Z]{4,6}$/.test(c) && typeof v === "number" && v > 0)),
    set: { capital: between(s.capital, 0, 1e12, 0), disc: between(s.disc, 0, 1, 1), min: between(s.min, 0, 1000, 20), riskPct: between(s.riskPct, 0.1, 100, 1), maxOne: between(s.maxOne, 1, 100, 20), maxInd: between(s.maxInd, 1, 100, 40) },
    backupAt: between(j.backupAt, 0, 1e15, 0), changedAt: between(j.changedAt, 0, 1e15, 0),
  };
}

const subs = new Set<() => void>();
let cached: Data | null = null;
let broken = false; // 存的資料讀不懂：不能覆寫，免得把紀錄蓋掉
function read(): Data {
  if (cached) return cached;
  broken = false;
  try { const raw = localStorage.getItem(KEY); cached = raw ? parse(raw) : EMPTY; } catch { cached = EMPTY; broken = true; }
  return cached;
}
/** 存不進去會丟錯，讓畫面告訴使用者，不能假裝存好了 */
function write(d: Data) {
  if (broken) throw new Error("這台裝置原有的紀錄讀不出來，先不覆寫。請先下載原始資料再處理。");
  // 賣光的股票，停損價一併清掉
  const held = new Set(buildBook(d.trades).positions.map((p) => p.c));
  const next = { ...d, stops: Object.fromEntries(Object.entries(d.stops).filter(([c]) => held.has(c))) };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { throw new Error("瀏覽器存不進去（可能是無痕模式或空間已滿），這次的變更沒有儲存。"); }
  cached = next;
  subs.forEach((f) => f());
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) { cached = null; subs.forEach((f) => f()); } });
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function download(text: string, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}
export const today = () => new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);

export function usePortfolio() {
  const data = useSyncExternalStore(subscribe, read, () => EMPTY);
  const book = useMemo(() => buildBook(data.trades), [data.trades]);
  const change = (p: Partial<Data>) => write({ ...read(), ...p, changedAt: Date.now() });
  return {
    data, book, broken: data === EMPTY && broken,
    /** 新增或修改一筆；stop 有給就一起設停損價 */
    save: (t: Trade, stop?: number) => {
      const d = read(), i = d.trades.findIndex((x) => x.id === t.id);
      change({ trades: i < 0 ? [...d.trades, t] : d.trades.map((x) => (x.id === t.id ? t : x)), stops: stop ? { ...d.stops, [t.c]: stop } : d.stops });
      // 請瀏覽器不要在空間不足時自動清掉
      navigator.storage?.persist?.().catch(() => {});
    },
    remove: (id: string) => change({ trades: read().trades.filter((x) => x.id !== id) }),
    setStop: (c: string, v: number) => { const s = { ...read().stops }; if (v > 0) s[c] = v; else delete s[c]; change({ stops: s }); },
    setSettings: (p: Partial<Settings>) => change({ set: { ...read().set, ...p } }),
    backup: () => {
      if (broken) { download(localStorage.getItem(KEY) ?? "", `namba-portfolio-raw-${today()}.json`); return; }
      const d = { ...read(), backupAt: Date.now() };
      download(JSON.stringify(d), `namba-portfolio-${today()}.json`);
      write(d);
    },
    /** 匯入備份：依編號合併，這台已有的紀錄保留不動；回傳新增幾筆 */
    restore: (raw: string) => {
      const x = parse(raw), d = read(), has = new Set(d.trades.map((t) => t.id));
      const add = x.trades.filter((t) => !has.has(t.id) && has.add(t.id));
      change({ trades: [...d.trades, ...add], stops: { ...x.stops, ...d.stops }, set: d.trades.length || d.changedAt ? d.set : x.set });
      return add.length;
    },
  };
}
export type Portfolio = ReturnType<typeof usePortfolio>;
