// 飆股分數並行記錄：每個交易日記下「新分數」與「原分數」各自的前 10 名，抱滿 20 個交易日後結算比較。只記錄，不影響網站名單。
// 新分數：scripts/surge-shadow-model.json 的固定權重（只用到 2026-12-24 的資料訓練，之後不再更新），只看當天收盤前的資料。
// 原分數：當天飆股晚報（data/surge/日期.json）實際的前 10 名；回補的名單用了後來的權重，不採計。
// 兩邊用同一套成交假設（見 surge-model.ts）：隔天開盤買、開盤漲停買不到、手上還抱著的不重複買、扣成本。
// 用法：npm run surge-shadow                        補記還沒記的交易日並更新成績（daily-data 飆股晚報後跑）
//       npm run surge-shadow -- --test 2026-11-02   從某天起試跑並印出成績，不寫檔（模型看過這段資料，只能檢查程式）
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { SurgeDay } from "../lib/surgeSigs";
import { broken, candidate, dates, FEATS, inputs, lockedOpen, market, MAXH, mean, median, N, net, predict, PRICE_SIGS, px, r2, TOP, trade, type Cand, type Model } from "./surge-model";

const OUT = "data/surge-shadow", REPORT = path.join(OUT, "report.json"), START_DAY = "2026-12-24";
type Row = { c: string; score: number };
type Day = { date: string; new: Row[]; orig: Row[] | null }; // orig null＝那天沒有飆股晚報（或是回補的），比較時整天不算

const json = <T,>(f: string): T => JSON.parse(readFileSync(f, "utf8"));
const model = json<Model & { trainedTo: string; inputs: string[] }>("scripts/surge-shadow-model.json");
if (model.inputs.join() !== [...FEATS, ...PRICE_SIGS].join()) throw new Error("模型的輸入欄位跟程式對不上，不能沿用這份權重");

function newTop(i: number): Row[] {
  const day: Cand[] = [];
  for (const [c, p] of px) { const q = broken(p, i - 59, i) ? null : candidate(c, p, i); if (q) day.push(q); }
  return [...inputs(day)].map(([e, x]) => ({ e, score: predict(model, x) }))
    .sort((a, b) => b.score - a.score || b.e.f[6] - a.e.f[6]).slice(0, TOP).map(({ e, score }) => ({ c: e.c, score: r2(score) }));
}
function origTop(date: string): Row[] | null {
  const f = `data/surge/${date}.json`;
  if (!existsSync(f)) return null;
  const d = json<SurgeDay>(f);
  return d.backfill ? null : d.items.slice(0, TOP).map(({ c, score }) => ({ c, score }));
}

const testAt = process.argv.indexOf("--test"), test = testAt > 0 ? process.argv[testAt + 1] : "";
if (testAt > 0 && !/^\d{4}-\d\d-\d\d$/.test(test ?? "")) throw new Error("--test 後面要接日期，例如 2026-11-02");
const days: Day[] = [];
if (!test) mkdirSync(OUT, { recursive: true });
dates.forEach((date, i) => {
  if (date < (test || START_DAY)) return;
  const f = path.join(OUT, `${date}.json`);
  if (!test && existsSync(f)) { days.push(json<Day>(f)); return; } // 記過的不改
  const orig = origTop(date);
  // 最新一天要等飆股晚報（22:00 那次）出來才記；已經有下一個交易日還沒有，就只記新分數
  if (!orig && i === N - 1) { console.log(`${date} 還沒有飆股晚報，下次再記`); return; }
  const day: Day = { date, new: newTop(i), orig };
  if (!test) { writeFileSync(f, JSON.stringify(day) + "\n"); console.log(`記錄 ${date}：新 ${day.new.map((r) => r.c).join(" ")}｜原 ${orig?.map((r) => r.c).join(" ") ?? "沒有"}`); }
  days.push(day);
});

/** 結算：只看兩邊都有名單、而且已經滿 20 個交易日的日子 */
function score(key: "new" | "orig") {
  const held = new Map<string, number>(), t: { r: number; x: number }[] = [];
  let pending = 0, limit = 0, noTrade = 0, repeat = 0;
  for (const d of days) {
    if (!d.orig) continue;
    const i = dates.indexOf(d.date);
    if (i < 0) throw new Error(`日 K 裡沒有 ${d.date}`);
    for (const { c } of d[key]!) {
      const p = px.get(c);
      if (i + 1 >= N) { pending++; continue; }
      if (!p || !(p.raw.o[i + 1] > 0)) { noTrade++; continue; }
      if (lockedOpen(p, i)) { limit++; continue; }
      if ((held.get(c) ?? -1) >= i + 1) { repeat++; continue; }
      const o = trade(p, i, 0, MAXH);
      held.set(c, o ? o.x : N); // 還沒出場＝還抱著
      if (!o) { pending++; continue; }
      t.push({ r: net(o.g) * 100, x: (net(o.g) - market(i, o.x)) * 100 });
    }
  }
  const r = t.map((v) => v.r), w = r.filter((v) => v > 0), l = r.filter((v) => v <= 0), avg = (a: number[]) => (a.length ? r2(mean(a)) : null);
  return { done: t.length, win: r.length ? r2((w.length / r.length) * 100) : null, avg: avg(r), median: r.length ? r2(median(r)) : null, avgWin: avg(w), avgLoss: avg(l), ex: avg(t.map((v) => v.x)), pending, limit, repeat, noTrade };
}
const both = days.filter((d) => d.orig), closed = both.filter((d) => dates.indexOf(d.date) + MAXH < N).length;
const report = { updated: dates[N - 1], from: days[0]?.date ?? null, trainedTo: model.trainedTo, days: both.length, closedDays: closed, missingOrig: days.length - both.length, new: score("new"), orig: score("orig") };
if (!test) writeFileSync(REPORT, JSON.stringify(report, null, 1) + "\n");
console.log(`${test ? "試跑（模型看過這段資料，不是成績）" : "並行記錄"}：${report.from}～${report.updated}，${both.length} 天，已滿 20 天的 ${closed} 天`);
console.table({ 新分數: report.new, 原分數: report.orig });
