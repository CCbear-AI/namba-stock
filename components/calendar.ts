"use client";
// 事件日曆資料：整站共用一份（處置標籤會同時出現在很多列，只抓一次），30 分鐘過期重抓
import { useMemo, useSyncExternalStore } from "react";
import { dispOf, twToday, type Cal } from "@/lib/calEvents";

type State = { cal: Cal | null; error: string | null };
let state: State = { cal: null, error: null };
let at = 0, busy = false;
const subs = new Set<() => void>();
const set = (s: State) => { state = s; subs.forEach((f) => f()); };
async function load() {
  if (busy || Date.now() - at < 30 * 60_000) return;
  busy = true;
  try {
    const r = await fetch("/api/calendar");
    const j = await r.json();
    if (!r.ok || !Array.isArray(j.disp)) throw new Error(j.error ?? `HTTP ${r.status}`);
    at = Date.now();
    set({ cal: j, error: null });
  } catch (e) {
    at = Date.now() - 29 * 60_000; // 失敗一分鐘後才再試
    set({ cal: state.cal, error: (e as Error).message });
  } finally { busy = false; }
}
const EMPTY: State = { cal: null, error: null };
const subscribe = (cb: () => void) => { subs.add(cb); load(); return () => { subs.delete(cb); }; };
export const useCalendar = () => useSyncExternalStore(subscribe, () => state, () => EMPTY);

/** 某檔目前或即將開始的處置 */
export function useDisp(code: string) {
  const { cal } = useCalendar();
  return useMemo(() => (cal ? dispOf(cal.disp, code, twToday()) : null), [cal, code]);
}
