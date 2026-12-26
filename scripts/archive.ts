// 回測用的長期日 K：近 5 年全市場普通股，含期間內已下市櫃的股票（減少存活者偏差）
// 用法：npm run archive                 從 2021-12-27 抓到最近一個收盤日（可中斷，重跑會接著抓）
//       npm run archive -- 2023-01-01   自訂起日
// 輸出：archive/daily/年-月.json.br、archive/taiex.json、archive/events.json、archive/stocks.json、archive/report.json
// 刻意放在 data/ 外面：網站的 API 會把 data/daily 整包帶上線，這裡只給 scripts/ 的回測讀（見 scripts/archive-lib.ts）
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { brotliCompressSync, constants } from "node:zlib";
import { ETFS } from "../lib/etfs";
import type { ArchiveMonth, ArchiveStock, Bar, CorpEvent } from "./archive-lib";

type Table = { title?: string; fields?: string[]; data?: string[][] };
type Json = Table & { stat?: string; date?: string; tables?: Table[] };
type Market = "tse" | "otc";
/** 暫存：代號 → [名稱, 日K, 參考價（收盤－漲跌；除權息等日子交易所不給漲跌時是 0）]；沒成交的股票日K 是 null */
type RawDay = Record<string, [string, Bar | null, number]>;

const START = process.argv[2] ?? "2021-12-27";
const OUT = "archive";
const CACHE = ".cache/archive";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const text = (s: unknown) => String(s ?? "").replace(/<[^>]+>/g, "").replace(/,/g, "").trim();
const num = (s: unknown) => { const v = Number(text(s)); return Number.isFinite(v) ? v : 0; };
const round = (v: number, d: number) => Math.round(v * 10 ** d) / 10 ** d;
const slash = (d: string) => d.replace(/-/g, "/");
const compact = (d: string) => d.replace(/-/g, "");
/** 115/12/21、115年12月21日、1151221 → 2026-12-21 */
const roc = (s: string) => {
  const m = s.trim().match(/^(\d{2,3})\D(\d{1,2})\D(\d{1,2})/) ?? s.trim().match(/^(\d{3})(\d\d)(\d\d)$/);
  if (!m) throw new Error(`看不懂的日期：${s}`);
  return `${Number(m[1]) + 1911}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
};
/** 普通股：4 碼、不是 0 開頭（ETF）、不是 91 開頭（存託憑證） */
const wanted = (c: string) => (/^[1-9]\d{3}$/.test(c) && !c.startsWith("91")) || c in ETFS;

// 證交所限速較嚴：間隔 3.5 秒；櫃買 1.2 秒（跟 market-history 一樣）。抓不到就中止，不可以當成休市
const lastHit: Record<string, number> = {};
async function getJson(url: string, gap: number): Promise<Json> {
  const host = new URL(url).host;
  for (let k = 1; ; k++) {
    const wait = (lastHit[host] ?? 0) + gap - Date.now();
    if (wait > 0) await sleep(wait);
    lastHit[host] = Date.now();
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(60_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return JSON.parse((await r.text()).replace(/^\uFEFF/, ""));
    } catch (e) {
      if (k >= 5) throw new Error(`抓不到 ${url}：${(e as Error).message}`);
      console.warn(`  重試 ${k}：${url} ${(e as Error).message}`);
      await sleep(10_000 * k);
    }
  }
}
const twse = (path: string) => getJson(`https://www.twse.com.tw/rwd/zh/${path}response=json`, 3500);
const tpex = (path: string) => getJson(`https://www.tpex.org.tw/www/zh-tw/${path}response=json`, 1200);
const rows = (j: Json, first: string) =>
  [j, ...(j.tables ?? [])].find((t) => t.fields?.[0]?.includes(first))?.data ?? [];

async function cached<T>(name: string, get: () => Promise<T>): Promise<T> {
  const f = `${CACHE}/${name}.json`;
  if (existsSync(f)) return JSON.parse(readFileSync(f, "utf8"));
  const v = await get();
  writeFileSync(f, JSON.stringify(v));
  return v;
}

const now = new Date(Date.now() + 8 * 3600e3);
const today = now.toISOString().slice(0, 10);
const thisMonth = today.slice(0, 7);
const months: string[] = [];
for (let d = new Date(`${START.slice(0, 7)}-01`); d.toISOString().slice(0, 7) <= thisMonth; d.setUTCMonth(d.getUTCMonth() + 1)) months.push(d.toISOString().slice(0, 7));
const years = [...new Set(months.map((m) => m.slice(0, 4)))];

/** 交易日曆：證交所每月成交統計，休市、補班日都以它為準；今天的不收（盤後資料可能還沒齊） */
async function calendar() {
  const out: string[] = [];
  for (const m of months) {
    const get = async () => rows(await twse(`afterTrading/FMTQIK?date=${compact(m)}01&`), "日期").map((r) => roc(r[0]));
    const days = m === thisMonth ? await get() : await cached(`cal-${m}`, get);
    if (!days.length && m !== thisMonth) throw new Error(`${m} 沒有交易日曆`);
    out.push(...days);
  }
  return out.filter((d) => d >= START && d < today);
}

/** 加權指數 [日期, 開, 高, 低, 收]：比日 K 早 4 個月，讓大盤均線一開始就算得出來 */
async function taiex(end: string) {
  const early = [4, 3, 2, 1].map((k) => { const d = new Date(`${months[0]}-01`); d.setUTCMonth(d.getUTCMonth() - k); return d.toISOString().slice(0, 7); });
  const out: [string, number, number, number, number][] = [];
  for (const m of [...early, ...months]) {
    const get = async () => rows(await twse(`TAIEX/MI_5MINS_HIST?date=${compact(m)}01&`), "日期").map((r): (typeof out)[number] => [roc(r[0]), num(r[1]), num(r[2]), num(r[3]), num(r[4])]);
    out.push(...(m === thisMonth ? await get() : await cached(`taiex-${m}`, get)));
  }
  return out.filter(([d]) => d <= end);
}

async function tseDay(date: string): Promise<RawDay> {
  const j = await twse(`afterTrading/MI_INDEX?date=${compact(date)}&type=ALLBUT0999&`);
  const data = rows(j, "證券代號");
  if (j.date !== compact(date) || data.length < 500) throw new Error(`上市 ${date} 回傳不完整（${j.stat}，${data.length} 列）`);
  const out: RawDay = {};
  for (const r of data) {
    if (!wanted(r[0])) continue;
    const c = num(r[8]), sign = text(r[9]);
    const bar: Bar | null = c ? [num(r[5]), num(r[6]), num(r[7]), c, Math.round(num(r[2]) / 1000), round(num(r[4]) / 1e6, 2)] : null;
    out[r[0]] = [r[1].trim(), bar, !c || sign === "X" ? 0 : round(c - (sign === "-" ? -1 : 1) * num(r[10]), 2)];
  }
  return out;
}

async function otcDay(date: string): Promise<RawDay> {
  const j = await tpex(`afterTrading/dailyQuotes?date=${slash(date)}&`);
  const data = rows(j, "代號");
  if (j.date !== compact(date) || data.length < 500) throw new Error(`上櫃 ${date} 回傳不完整（${j.stat}，${data.length} 列）`);
  const out: RawDay = {};
  for (const r of data) {
    if (!wanted(r[0])) continue;
    const c = num(r[2]), chg = text(r[3]);
    const bar: Bar | null = c ? [num(r[4]) || c, num(r[5]) || c, num(r[6]) || c, c, Math.round(num(r[8]) / 1000), round(num(r[9]) / 1e6, 2)] : null;
    out[r[0]] = [r[1].trim(), bar, c && /^[+-]?\d/.test(chg) ? round(c - Number(chg), 2) : 0];
  }
  return out;
}

async function allDays(m: Market, dates: string[], get: (d: string) => Promise<RawDay>) {
  let n = 0;
  for (const d of dates) {
    await cached(`${m}-${d}`, () => get(d));
    if (++n % 50 === 0) console.log(`${m === "tse" ? "上市" : "上櫃"} ${n}/${dates.length}（${d}）`);
  }
}

type Ev = [string, string, number, CorpEvent[2]];
const factor = (code: string, date: string, prev: number, ref: number, kind: CorpEvent[2]): Ev[] =>
  wanted(code.trim()) && prev > 0 && ref > 0 && Math.abs(ref / prev - 1) >= 1e-6 ? [[code.trim(), date, round(ref / prev, 6), kind]] : [];

/**
 * 除權息、減資、變更面額（ETF 分割也算這類）：係數＝參考價 ÷ 前收盤。
 * 除權息用「減除股利參考價」（交易所的開盤基準，不扣現金增資），還原報酬＝沒參與現增認購的持有人實際拿到的。
 * 「除權息參考價」另外扣掉認購權的理論價值，等於假設有認購；現增當天股價平均會跌掉其中約七成，兩種都是近似
 */
async function tseEvents(): Promise<Ev[]> {
  const out: Ev[] = [];
  for (const y of years) {
    const range = `startDate=${y}0101&endDate=${y}1231&`;
    out.push(...(await cached(`ev-tse-${y}`, async () => [
      ...rows(await twse(`exRight/TWT49U?${range}`), "資料日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[10]), "ex")),
      ...rows(await twse(`reducation/TWTAUU?${range}`), "恢復買賣日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[8]) || num(r[4]), "cap")),
      ...rows(await twse(`change/TWTB8U?${range}`), "恢復買賣日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[4]), "par")),
      ...rows(await twse(`split/TWTCAU?${range}`), "恢復買賣日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[4]), num(r[5]), "par")),
    ])));
  }
  return out;
}
async function otcEvents(): Promise<Ev[]> {
  const out: Ev[] = [];
  for (const y of years) {
    const range = `startDate=${y}/01/01&endDate=${y}/12/31&`;
    out.push(...(await cached(`ev-otc-${y}`, async () => [
      ...rows(await tpex(`bulletin/exDailyQ?${range}`), "除權息日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[12]), "ex")),
      ...rows(await tpex(`bulletin/revivt?${range}`), "恢復買賣日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[8]) || num(r[4]), "cap")),
      ...rows(await tpex(`bulletin/pvChgRslt?${range}`), "恢復買賣日期").flatMap((r) => factor(r[1], roc(r[0]), num(r[3]), num(r[4]), "par")),
    ])));
  }
  return out;
}

type Gone = { c: string; n: string; m: Market; date: string; why: string };
const tseGone = async (): Promise<Gone[]> =>
  rows(await twse("company/suspendListing?"), "終止上市日期").map((r) => ({ c: r[2].trim(), n: r[1].trim(), m: "tse", date: roc(r[0]), why: "" }));
/** 櫃買網頁「終止上櫃原因」下拉選單的分類 */
const OTC_WHY = ["合併或股份轉換", "轉換設立金控", "轉上市", "轉列興櫃或公開發行", "拒絕往來或退票", "其他原因", "管理股票終止"];
async function otcGone(): Promise<Gone[]> {
  const out: Gone[] = [];
  for (const y of years) for (const [i, why] of OTC_WHY.entries())
    for (const r of rows(await tpex(`company/deListed?date=${y}&reason=${i}&`), "股票代號")) out.push({ c: r[0].trim(), n: r[1].trim(), m: "otc", date: roc(r[2]), why });
  return out;
}

const readDay = (m: Market, d: string): RawDay => JSON.parse(readFileSync(`${CACHE}/${m}-${d}.json`, "utf8"));

async function main() {
  mkdirSync(`${OUT}/daily`, { recursive: true });
  mkdirSync(CACHE, { recursive: true });
  const dates = await calendar();
  console.log(`${dates[0]}～${dates.at(-1)}，${dates.length} 個交易日`);
  // 兩個網站各自排隊，互不影響限速
  const [[tg, te, ix], [og, oe]] = await Promise.all([
    (async () => { const g = await tseGone(), e = await tseEvents(), x = await taiex(dates.at(-1)!); await allDays("tse", dates, tseDay); return [g, e, x] as const; })(),
    (async () => { const g = await otcGone(), e = await otcEvents(); await allDays("otc", dates, otcDay); return [g, e] as const; })(),
  ]);

  const ixDays = new Set(ix.map((r) => r[0]));
  const noIndex = dates.filter((d) => !ixDays.has(d));
  if (noIndex.length) throw new Error(`加權指數缺 ${noIndex.join("、")}`);

  const stocks: Record<string, ArchiveStock> = {};
  const evs = new Map<string, Ev>([...te, ...oe].map((e) => [`${e[0]} ${e[1]} ${e[3]}`, e]));
  const events: Record<string, CorpEvent[]> = {};
  for (const [c, d, f, k] of [...evs.values()].sort((a, b) => a[1].localeCompare(b[1]))) if (d <= dates.at(-1)!) (events[c] ??= []).push([d, f, k]);

  // 逐日合併；順便用交易所自己給的漲跌驗證：參考價跟前收對不上、又沒有除權息等事件的，列進報告
  const last: Record<string, [string, number]> = {};
  const noTrade: Record<string, number> = {};
  const unexplained: [string, string, number, number][] = [];
  const perDay: number[] = [];
  let month: ArchiveMonth = { dates: [], s: {} }, bars = 0;
  dates.forEach((d, i) => {
    let n = 0;
    const k = month.dates.push(d) - 1;
    for (const m of ["tse", "otc"] as const) for (const [c, [name, bar, ref]] of Object.entries(readDay(m, d))) {
      const x = (stocks[c] ??= { n: name, m: [], first: d, last: d });
      x.n = name;
      const seg = x.m.at(-1);
      if (seg?.[0] === m) seg[2] = d; else x.m.push([m, d, d]);
      if (!bar) { noTrade[c] = (noTrade[c] ?? 0) + 1; continue; }
      x.last = d;
      const cols = (month.s[c] ??= [[], [], [], [], [], []]);
      bar.forEach((v, j) => { while (cols[j].length < k) cols[j].push(null); cols[j].push(v); });
      const p = last[c];
      // 中間有沒成交的日子時，交易所會用買賣揭示價當參考價，只抓差很多（像換股、減資）的
      const tol = p?.[0] === dates[i - 1] ? 0.005 : 0.2;
      if (p && ref && Math.abs(ref / p[1] - 1) > tol && Math.abs(ref - p[1]) > 0.011 && !(events[c] ?? []).some((e) => e[0] > p[0] && e[0] <= d)) unexplained.push([c, d, p[1], ref]);
      last[c] = [d, bar[3]];
      n++; bars++;
    }
    perDay.push(n);
    if (dates[i + 1]?.slice(0, 7) !== d.slice(0, 7)) {
      for (const cols of Object.values(month.s)) for (const a of cols) while (a.length < month.dates.length) a.push(null);
      const buf = Buffer.from(JSON.stringify(month));
      writeFileSync(`${OUT}/daily/${d.slice(0, 7)}.json.br`, brotliCompressSync(buf, { params: { [constants.BROTLI_PARAM_LGWIN]: 24, [constants.BROTLI_PARAM_SIZE_HINT]: buf.length } }));
      month = { dates: [], s: {} };
    }
  });

  // 終止上市櫃：轉上市之類還在另一個市場交易的不算下市
  const missing: Gone[] = [];
  for (const g of [...tg, ...og].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!wanted(g.c) || g.date <= START || g.date > today) continue;
    const x = stocks[g.c];
    if (!x) missing.push(g);
    else if (x.m.at(-1)![2] < g.date) x.gone = { date: g.date, m: g.m, why: g.why };
  }
  const end = dates.at(-1)!;
  const list = Object.entries(stocks).filter(([c]) => !(c in ETFS));
  const report = {
    updated: today, from: dates[0], to: end, days: dates.length, bars,
    stocks: list.length, gone: list.filter(([, x]) => x.gone).length, etfs: Object.keys(stocks).length - list.length,
    perDay: { min: Math.min(...perDay), max: Math.max(...perDay) },
    noTradeDays: Object.values(noTrade).reduce((a, b) => a + b, 0),
    /** 官方下市櫃名單有、但期間內沒有任何行情 */
    goneWithoutBars: missing,
    /** 期間結束前就沒行情、官方名單卻沒有 */
    vanished: list.filter(([, x]) => !x.gone && x.m.at(-1)![2] < end).map(([c, x]) => [c, x.n, x.m.at(-1)![2]]),
    /** [代號, 日期, 前收, 交易所參考價]：價格基準變了但沒有對應事件，還原價在這裡會有缺口 */
    unexplained,
  };
  writeFileSync(`${OUT}/taiex.json`, JSON.stringify(ix));
  writeFileSync(`${OUT}/events.json`, JSON.stringify(events));
  writeFileSync(`${OUT}/stocks.json`, JSON.stringify(stocks));
  writeFileSync(`${OUT}/report.json`, JSON.stringify(report, null, 1));
  console.log(`股票 ${report.stocks} 檔（已下市櫃 ${report.gone}）、${bars} 筆日 K、${readdirSync(`${OUT}/daily`).length} 個月檔`);
}

main().catch((e) => { console.error(e); process.exit(1); });
