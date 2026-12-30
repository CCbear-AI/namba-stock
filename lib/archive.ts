// 讀 archive/ 的長期日 K（npm run archive 產生），給回測腳本與 AI 策略頁用。
// archive/ 約 20MB，只有真的要長期回測的 API 才匯入這支（打包範圍見 data-includes.mjs）
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { brotliDecompressSync } from "node:zlib";

/** [開, 高, 低, 收, 量(張), 金額(百萬)]，跟 data/daily 一樣，未還原 */
export type Bar = [number, number, number, number, number, number];
/** 欄位順序同 Bar，每欄跟 dates 對齊，沒成交是 null */
export type ArchiveMonth = { dates: string[]; s: Record<string, (number | null)[][]> };
/** [日期, 係數, 種類]：ex 除權息（不含現金增資）、cap 減資、par 變更面額或 ETF 分割 */
export type CorpEvent = [string, number, "ex" | "cap" | "par"];
/** m：[市場, 首日, 末日]，轉上市的會有兩段；last：最後一次成交日；gone：已終止上市櫃（why 只有上櫃有） */
export type ArchiveStock = { n: string; m: ["tse" | "otc", string, string][]; first: string; last: string; gone?: { date: string; m: "tse" | "otc"; why: string } };

export type Series = { o: number[]; h: number[]; l: number[]; c: number[]; v: number[]; val: number[] };
export type Archive = { dates: string[]; s: Map<string, Series>; stocks: Record<string, ArchiveStock>; /** archive 最後一天，之後的日子來自 data/daily */ end: string };

const ARCHIVE = path.join(process.cwd(), "archive");
const DATA = path.join(process.cwd(), "data");
const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));

/** 加權指數 [日期, 開, 高, 低, 收]，比日 K 早約 4 個月開始 */
export const loadTaiex = (): [string, number, number, number, number][] => json(path.join(ARCHIVE, "taiex.json"));

/**
 * 全部日 K（NaN＝沒成交），archive 之後的日子接 data/daily。
 * adjust：開高低收還原除權息、減資、面額變更（以資料最後一天為基準）。
 */
export function loadArchive({ adjust = true, from = "" } = {}): Archive {
  const stocks: Archive["stocks"] = json(path.join(ARCHIVE, "stocks.json"));
  const months = readdirSync(path.join(ARCHIVE, "daily")).sort().filter((f) => f.slice(0, 7) >= from.slice(0, 7))
    .map((f): ArchiveMonth => JSON.parse(brotliDecompressSync(readFileSync(path.join(ARCHIVE, "daily", f))).toString()));
  const end = months.at(-1)!.dates.at(-1)!;
  for (const f of readdirSync(path.join(DATA, "daily")).sort()) {
    if (!/^\d{4}-\d\d-\d\d\.json$/.test(f) || f.slice(0, 10) <= end) continue;
    const day = json(path.join(DATA, "daily", f)) as { date: string; s: Record<string, Bar> };
    months.push({ dates: [day.date], s: Object.fromEntries(Object.entries(day.s).map(([c, b]) => [c, b.map((v) => [v])])) });
  }
  const dates = months.flatMap((m) => m.dates);
  const s = new Map<string, Series>();
  let at = 0;
  for (const m of months) {
    for (const [c, cols] of Object.entries(m.s)) {
      let x = s.get(c);
      if (!x) {
        const arr = () => new Array<number>(dates.length).fill(NaN);
        s.set(c, (x = { o: arr(), h: arr(), l: arr(), c: arr(), v: arr(), val: arr() }));
      }
      [x.o, x.h, x.l, x.c, x.v, x.val].forEach((a, j) => cols[j].forEach((v, i) => { if (v !== null) a[at + i] = v; }));
    }
    at += m.dates.length;
  }
  if (adjust) {
    const events = loadEvents(end);
    for (const [c, x] of s) {
      const { all } = factors(events[c], dates);
      if (all) for (const a of [x.o, x.h, x.l, x.c]) for (let i = 0; i < a.length; i++) a[i] *= all[i];
    }
  }
  return { dates, s, stocks, end };
}

/** 全部還原事件：archive 期間用 archive/events.json，之後（end 以後）接 data/exright.json 每天更新的除權息、減資、變更面額 */
export function loadEvents(end: string): Record<string, CorpEvent[]> {
  const out: Record<string, CorpEvent[]> = json(path.join(ARCHIVE, "events.json"));
  const later: { ev: Record<string, [string, number][]>; cap?: Record<string, CorpEvent[]> } = json(path.join(DATA, "exright.json"));
  for (const [c, ev] of Object.entries(later.ev)) for (const [d, f] of ev) if (d > end) (out[c] ??= []).push([d, f, "ex"]);
  for (const [c, ev] of Object.entries(later.cap ?? {})) for (const e of ev) if (e[0] > end) (out[c] ??= []).push(e);
  for (const ev of Object.values(out)) ev.sort((a, b) => a[0].localeCompare(b[0]));
  return out;
}

/**
 * 每一天的還原係數（跟 dates 對齊，最後一天＝1）；期間內沒有事件是 null。
 * all：全部事件，乘在價格上；shares：只算減資、變更面額，換算成現在的股數單位用（成交量要除、市值的股價要乘）
 */
export function factors(ev: CorpEvent[] | undefined, dates: string[]): { all: Float64Array | null; shares: Float64Array | null } {
  const make = (list: CorpEvent[]) => {
    if (!list.length) return null;
    const out = new Float64Array(dates.length);
    let f = 1, k = list.length - 1;
    for (let i = dates.length - 1; i >= 0; i--) {
      while (k >= 0 && dates[i] < list[k][0]) f *= list[k--][1];
      out[i] = f;
    }
    return out;
  };
  const inside = (ev ?? []).filter(([d]) => d > dates[0] && d <= dates[dates.length - 1]);
  return { all: make(inside), shares: make(inside.filter((e) => e[2] !== "ex")) };
}
