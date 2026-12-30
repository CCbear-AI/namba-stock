// 盤中資金流記錄器：09:00–13:30 每 30 秒抓一次全市場，累積各板塊主動買賣淨額
// 用法：npm run flow-recorder                 （正式：等到開盤、收盤後結束）
//       npm run flow-recorder -- --test 3      （測試：不管時間，跑 3 輪就結束）
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { getQuotes, quoteStats, ch, type Quote } from "../lib/mis";
import { updateStock, makePoint, type StockFlow, type FlowDay } from "../lib/flow";
import { hasSupabase, saveFlowDayRemote } from "../lib/store";
import { Tracker } from "../lib/tracker";
import { misOhlc } from "../lib/misStats";
import { yahooInOut, type InOut } from "../lib/yahooFlow";
import { getDaily, getAth } from "../lib/history";
import { toRow } from "../lib/market";
import { scan } from "../lib/scan";
import { checkAndPush, pushReady } from "../lib/pushServer";
import type { Row } from "../lib/types";

type U = { c: string; n: string; m: "tse" | "otc"; ind: string; sh: number };
const universe: U[] = JSON.parse(readFileSync("data/universe.json", "utf8"));
const meta = new Map(universe.map((u) => [u.c, { ind: u.ind, sh: u.sh }]));
const chs = universe.map((u) => ch(u.m, u.c));

const args = process.argv.slice(2);
const testRounds = args.includes("--test") ? Number(args[args.indexOf("--test") + 1] ?? 3) : 0;
const INTERVAL = 30_000;

const tw = () => new Date(Date.now() + 8 * 3600e3); // 用 UTC 欄位表示台灣時間
const hms = (d: Date) => d.toISOString().slice(11, 19);
const minutes = (d: Date) => d.getUTCHours() * 60 + d.getUTCMinutes();
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const date = tw().toISOString().slice(0, 10);
  const file = `data/flow/${date}.json`;
  mkdirSync("data/flow", { recursive: true });
  const day: FlowDay = existsSync(file) && !testRounds
    ? JSON.parse(readFileSync(file, "utf8"))
    : { date, points: [], stocks: {}, updated: 0 };
  const state = new Map<string, StockFlow>();
  const lastQ = new Map<string, Quote>();
  const lastIO = new Map<string, InOut>(); // Yahoo 外盤／內盤量，這一輪沒抓到的沿用上一輪
  // 近 20 日均量（張），給「同時段量能」判斷
  const { s: hist } = getDaily();
  const avg20 = new Map<string, number>();
  for (const [c, x] of hist) {
    const v = x.v.filter((y) => !Number.isNaN(y)).slice(-20);
    if (v.length >= 5) avg20.set(c, v.reduce((a, y) => a + y, 0) / v.length);
  }
  // 上市以來高低：檔案已含今天時用前一天的版本
  const A = getAth();
  const tracker = new Tracker(day, new Map(universe.map((u) => [u.c, u.n])), avg20, A.upTo >= date && A.prev ? A.prev : A.s);
  console.log(`資金流記錄器 ${date}，${universe.length} 檔，Supabase：${hasSupabase ? "有" : "無（只存本機檔）"}，背景推播：${pushReady ? "有" : "無"}`);

  if (!testRounds) {
    // 等到 09:00
    while (minutes(tw()) < 9 * 60) await sleep(10_000);
  }

  let dateChecked = false;
  for (let round = 1; ; round++) {
    const now = tw();
    if (!testRounds && minutes(now) > 13 * 60 + 31) break;
    const started = Date.now();
    const [list, io] = await Promise.all([getQuotes(chs), yahooInOut(universe).catch(() => new Map<string, InOut>())]);
    for (const [c, v] of io) lastIO.set(c, v);
    // 假日：報價日期不是今天就結束（第一輪可能整輪沒抓到，所以看第一次有報價的那輪）
    if (!dateChecked && list.length && !testRounds) {
      dateChecked = true;
      const d = new Date(list[0].time + 8 * 3600e3).toISOString().slice(0, 10);
      if (d !== date) { console.log(`今天沒開盤（報價日期 ${d}），結束`); return; }
    }
    // 這一輪沒抓到的股票沿用上一輪報價，避免板塊成交值忽大忽小
    for (const q of list) lastQ.set(q.c, q);
    const quotes = new Map<string, Quote>(lastQ);
    for (const q of list) state.set(q.c, updateStock(state.get(q.c), q));
    const { point, stocks } = makePoint(hms(now), state, quotes, meta, lastIO);
    tracker.update(list, hms(now).slice(0, 5), minutes(now));
    // 背景推播：用這一輪的報價檢查大家的提醒（法人買超在盤後另外檢查）
    if (pushReady && !testRounds) {
      try {
        const stocks = list.map(toRow).filter((r): r is Row => !!r);
        const rows = scan({ time: list[0]?.time ?? Date.now(), open: true, indices: [], stocks, breadth: { up: 0, flat: 0, down: 0, limitUp: 0, limitDown: 0, value: 0 } });
        const sent = await checkAndPush(rows, date, (k) => k !== "insti");
        if (sent) console.log(`推播 ${sent} 則`);
      } catch (e) { console.error("提醒檢查失敗", (e as Error).message); }
    }
    const o = (await misOhlc("TSE")).orders;
    if (o) (day.orders ??= []).push([hms(now).slice(0, 5), o.bidLots, o.askLots]);
    day.points.push(point);
    day.stocks = stocks;
    day.updated = Date.now();
    // 測試模式不存線上，免得蓋掉當天真正的紀錄
    if (!testRounds) writeFileSync(file, JSON.stringify(day));
    if (hasSupabase && !testRounds) {
      try { await saveFlowDayRemote(day); } catch (e) { console.error("Supabase 寫入失敗", (e as Error).message); }
    }
    const total = Object.values(point.s).reduce((a, v) => a + v[0], 0);
    console.log(`${point.t} 第${round}輪 ${list.length}檔（證交所 ${quoteStats.mis}、Yahoo 補 ${quoteStats.yahoo}；問 ${quoteStats.asked} 次，被擋 ${quoteStats.blocked}、逾時 ${quoteStats.timeout}、其他 ${quoteStats.other}；Yahoo 內外盤 ${io.size} 檔） ${Date.now() - started}ms 全市場淨額 ${total.toFixed(2)} 億`);
    if (testRounds && round >= testRounds) break;
    await sleep(Math.max(1000, INTERVAL - (Date.now() - started)));
  }
  console.log("結束，共", day.points.length, "筆");
}

main().catch((e) => { console.error(e); process.exit(1); });
