// 讀 archive/ 的長期日 K（npm run archive 產生），給回測腳本用。
// 不要從 app/ 或 lib/ 匯入：archive/ 不會部署上線（見 .vercelignore）
import { readFileSync, readdirSync } from "node:fs";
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
export type Archive = { dates: string[]; s: Map<string, Series>; stocks: Record<string, ArchiveStock> };

const json = (f: string) => JSON.parse(readFileSync(f, "utf8"));

/** 加權指數 [日期, 開, 高, 低, 收]，比日 K 早約 4 個月開始 */
export const loadTaiex = (): [string, number, number, number, number][] => json("archive/taiex.json");

/**
 * 全部日 K（NaN＝沒成交），archive 之後的日子接 data/daily。
 * adjust：開高低收還原除權息、減資、面額變更（以 archive 最後一天為基準；之後的除權息用 data/exright.json）。
 */
export function loadArchive({ adjust = true, from = "" } = {}): Archive {
  const stocks: Archive["stocks"] = json("archive/stocks.json");
  const months = readdirSync("archive/daily").sort().filter((f) => f.slice(0, 7) >= from.slice(0, 7))
    .map((f): ArchiveMonth => JSON.parse(brotliDecompressSync(readFileSync(`archive/daily/${f}`)).toString()));
  const end = months.at(-1)!.dates.at(-1)!;
  for (const f of readdirSync("data/daily").sort()) {
    if (!/^\d{4}-\d\d-\d\d\.json$/.test(f) || f.slice(0, 10) <= end) continue;
    const day = json(`data/daily/${f}`) as { date: string; s: Record<string, Bar> };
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
    const events: Record<string, CorpEvent[]> = json("archive/events.json");
    const later: Record<string, [string, number][]> = json("data/exright.json").ev;
    for (const [c, x] of s) {
      const ev = [...(events[c] ?? []).map(([d, f]): [string, number] => [d, f]), ...(later[c] ?? []).filter(([d]) => d > end)].filter(([d]) => d <= dates.at(-1)!);
      let f = 1, k = ev.length - 1;
      for (let i = dates.length - 1; i >= 0; i--) {
        while (k >= 0 && dates[i] < ev[k][0]) f *= ev[k--][1];
        if (f !== 1) for (const a of [x.o, x.h, x.l, x.c]) a[i] *= f;
      }
    }
  }
  return { dates, s, stocks };
}
