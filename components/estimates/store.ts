"use client";
// 手動記錄的法人預估：只存在這台裝置的瀏覽器，不送到伺服器，也不要放進儲存庫（儲存庫是公開的，預估數字屬於原作者）
import { useSyncExternalStore } from "react";
import { checkEst, type Est } from "@/lib/estimates";
import { download, today } from "@/components/portfolio/store";

export type Data = { ests: Est[]; backupAt: number; changedAt: number };
const KEY = "namba.estimates";
const EMPTY: Data = { ests: [], backupAt: 0, changedAt: 0 };
const time = (v: unknown) => (typeof v === "number" && v >= 0 && v <= 1e15 ? v : 0);

/** 逐筆檢查；有任何一筆壞掉就丟錯，不默默漏掉 */
function parse(raw: string): Data {
  const j = JSON.parse(raw) as Partial<Data> | null;
  if (!j || !Array.isArray(j.ests)) throw new Error("這不是法人預估備份檔。");
  j.ests.forEach((e, i) => { const m = checkEst(e); if (m) throw new Error(`第 ${i + 1} 筆：${m}`); });
  return { ests: j.ests, backupAt: time(j.backupAt), changedAt: time(j.changedAt) };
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
/** 存不進去會丟錯，讓畫面告訴使用者 */
function write(d: Data) {
  if (broken) throw new Error("這台裝置原有的紀錄讀不出來，先不覆寫。請先到「法人預估」頁下載原始資料。");
  try { localStorage.setItem(KEY, JSON.stringify(d)); } catch { throw new Error("瀏覽器存不進去（可能是無痕模式或空間已滿），這次的變更沒有儲存。"); }
  cached = d;
  subs.forEach((f) => f());
}
if (typeof window !== "undefined") window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) { cached = null; subs.forEach((f) => f()); } });
const subscribe = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };

export function useEstimates() {
  const data = useSyncExternalStore(subscribe, read, () => EMPTY);
  const change = (ests: Est[]) => write({ ...read(), ests, changedAt: Date.now() });
  return {
    data, broken: data === EMPTY && broken,
    save: (e: Est) => {
      const l = read().ests;
      change(l.some((x) => x.id === e.id) ? l.map((x) => (x.id === e.id ? e : x)) : [...l, e]);
      navigator.storage?.persist?.().catch(() => {}); // 請瀏覽器不要在空間不足時自動清掉
    },
    remove: (id: string) => change(read().ests.filter((x) => x.id !== id)),
    backup: () => {
      if (broken) { download(localStorage.getItem(KEY) ?? "", `namba-estimates-raw-${today()}.json`); return; }
      const d = { ...read(), backupAt: Date.now() };
      download(JSON.stringify(d), `namba-estimates-${today()}.json`);
      write(d);
    },
    /** 匯入備份：依編號合併，這台已有的保留不動；回傳新增幾筆 */
    restore: (raw: string) => {
      const x = parse(raw), l = read().ests, has = new Set(l.map((e) => e.id));
      const add = x.ests.filter((e) => !has.has(e.id) && has.add(e.id));
      change([...l, ...add]);
      return add.length;
    },
  };
}
export type Estimates = ReturnType<typeof useEstimates>;
