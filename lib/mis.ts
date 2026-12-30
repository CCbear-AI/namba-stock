// 證交所基本市況報導（MIS）即時報價。一次最多查 100 檔，依序查才不會被限速。
import { getDaily } from "./history";
import { load, historyKey } from "./indexHist";
import { yahooQuotes, type YQuote } from "./yahooFlow";
export type Quote = {
  c: string; // 代號
  n: string; // 名稱
  m: "tse" | "otc";
  price: number; // 最新成交價（沒成交時用參考值）
  prev: number; // 昨收
  open: number;
  high: number;
  low: number;
  vol: number; // 累積成交量（張；指數為成交金額百萬）
  tickVol: number; // 最近一筆成交量
  /** 這一刻 MIS 沒給成交價，price 是推估的（全市場快照會再用 Yahoo 成交價補） */
  est?: boolean;
  ask: number[];
  askV: number[];
  bid: number[];
  bidV: number[];
  up: number; // 漲停價
  down: number; // 跌停價
  time: number; // 資料時間 ms
};

const BASE = "https://mis.twse.com.tw/stock/api/getStockInfo.jsp";
const n = (s?: string) => {
  const v = Number(s);
  return Number.isFinite(v) ? v : 0;
};
const arr = (s?: string) => (s ? s.split("_").map(Number).filter((v) => Number.isFinite(v) && v > 0) : []);

// 這一刻沒有成交（z 是 "-"，冷門股收盤常見）時，不能拿買賣價中間值當成交價，否則漲平跌會判錯：
// 依序用 當天盤後日 K 收盤價 → 這台主機之前抓到的最後成交價 → 只成交一種價格時的最高價
const lastTrade = new Map<string, number>();
function noTradePrice(c: string, time: number, high: number, low: number) {
  const { dates, s } = getDaily();
  const i = dates.length - 1;
  if (dates[i] === new Date(time + 8 * 3600e3).toISOString().slice(0, 10)) {
    const close = s.get(c)?.c[i];
    if (close) return close;
  }
  return lastTrade.get(c) || (high && high === low ? high : 0);
}

// 盤後 MIS 的開高低有時是錯的（例：2026-11-06 台積電 MIS 給 開2135 高2140 低2130，官方是 2020/2195/2020），
// 所以當天官方日 K 進來後，開高低一律以官方為準
// 成交量也一樣：MIS 收盤後不含盤後定價／鉅額（11/9 台積電 MIS 41,343 張，官方 45,883 張），改用官方才會跟 K 線一致
function officialOhl(c: string, time: number): [number, number, number, number] | null {
  const { dates, s } = getDaily();
  const i = dates.length - 1;
  if (dates[i] !== new Date(time + 8 * 3600e3).toISOString().slice(0, 10)) return null;
  const x = s.get(c);
  const o = x?.o[i], h = x?.h[i], l = x?.l[i];
  return o && h && l ? [o, h, l, x?.v[i] ?? 0] : null;
}

const twDate = (ms: number) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const tickOf = (p: number) => (p >= 1000 ? 5 : p >= 500 ? 1 : p >= 100 ? 0.5 : p >= 50 ? 0.1 : p >= 10 ? 0.05 : 0.01);
/** 漲跌停價（±10%，漲停往下、跌停往上取到升降單位） */
function limits(prev: number): [number, number] {
  if (!prev) return [0, 0];
  const u = prev * 1.1, d = prev * 0.9, tu = tickOf(u), td = tickOf(d);
  const r = (v: number) => Math.round(v * 100) / 100;
  return [r(Math.floor(u / tu + 1e-9) * tu), r(Math.ceil(d / td - 1e-9) * td)];
}

/**
 * 證交所週末會做系統測試，MIS 放出「假的下一個交易日」報價（例：2026-11-08 週日 台積電 2150、成交 1,287 張）。
 * 週六日的報價一律不採用，改回最後一個官方交易日的收盤（個股用官方日 K，指數用指數歷史），
 * 時間也改成那天 13:30，K 線就不會多出一根週末的假 K 棒。
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function weekendQuote(x: any, time: number): Quote | null {
  const wd = new Date(time + 8 * 3600e3).getUTCDay();
  if (wd !== 0 && wd !== 6) return null;
  const market: "tse" | "otc" = x.ex === "otc" ? "otc" : "tse";
  const { dates, s } = getDaily();
  const i = dates.length - 1;
  const st = s.get(x.c);
  let bar: { d: string; o: number; h: number; l: number; c: number; v: number; prev: number } | null = null;
  if (st && st.c[i] > 0) {
    let j = i - 1;
    while (j >= 0 && !(st.c[j] > 0)) j--;
    bar = { d: dates[i], o: st.o[i], h: st.h[i], l: st.l[i], c: st.c[i], v: st.v[i], prev: j >= 0 ? st.c[j] : n(x.y) };
  } else if (!st) {
    // 指數（加權、櫃買、類股）
    const key = historyKey(x.n ?? "", market);
    const rows = key ? load(market).bars[key] : null;
    const k = rows ? rows.length - 1 : -1;
    if (rows && k >= 1) bar = { d: rows[k][0], o: rows[k][1], h: rows[k][2], l: rows[k][3], c: rows[k][4], v: 0, prev: rows[k - 1][4] };
  }
  // 找不到官方資料：用昨收（＝最後一個交易日收盤），不顯示測試價
  if (!bar) { const y = n(x.y); bar = { d: dates[i] ?? twDate(time), o: y, h: y, l: y, c: y, v: 0, prev: y }; }
  const isIndex = !st && x.v === undefined;
  const [up, down] = isIndex ? [0, 0] : limits(bar.prev);
  return {
    c: x.c, n: x.n, m: market,
    price: bar.c, prev: bar.prev, open: bar.o, high: bar.h, low: bar.l,
    vol: bar.v, tickVol: 0,
    ask: [], askV: [], bid: [], bidV: [],
    up, down,
    time: Date.parse(`${bar.d}T13:30:00+08:00`),
  };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function parse(x: any): Quote {
  const bid = arr(x.b), ask = arr(x.a);
  const prev = n(x.y);
  const time = n(x.tlong) || Date.now();
  const wk = weekendQuote(x, time);
  if (wk) return wk;
  const high = n(x.h), low = n(x.l);
  // 個股今天還沒成交（量 0）：8:30～9:00 的 z 是試撮價（常掛在漲跌停），不能當成交價也不能記成最後成交 → 用昨收（算平盤）
  const noTradeYet = x.v !== undefined && !n(x.v);
  let price = noTradeYet ? 0 : n(x.z) || n(x.pz);
  const est = !price && !noTradeYet;
  if (price) lastTrade.set(x.c, price);
  else if (noTradeYet) price = prev;
  else {
    price = noTradePrice(x.c, time, high, low);
    if (!price) {
      // 最後退路：買賣價中間值，但限制在今天的最高、最低之間
      const mid = bid[0] && ask[0] ? (bid[0] + ask[0]) / 2 : bid[0] || ask[0] || prev;
      price = high && low ? Math.min(high, Math.max(low, mid)) : mid;
    }
  }
  let off: number[] | null = officialOhl(x.c, time);
  let closeTime = time;
  // 指數：MIS 收盤後常停在 13:19 左右的數字（例 11/6 加權 39,690.74，官方收盤 39,701.64）
  // → 官方指數日 K 進來後，開高低收一律用官方，才會跟 K 線一致
  if (x.v === undefined) {
    const market: "tse" | "otc" = x.ex === "otc" ? "otc" : "tse";
    const key = historyKey(x.n ?? "", market);
    const row = key ? load(market).bars[key]?.at(-1) : null;
    if (row && row[0] === twDate(time) && row[4] > 0) { price = row[4]; off = [row[1], row[2], row[3]]; closeTime = Date.parse(`${row[0]}T13:30:00+08:00`); }
  }
  return {
    c: x.c, n: x.n, m: x.ex === "otc" ? "otc" : "tse",
    price, prev,
    open: off?.[0] || n(x.o) || price, high: off?.[1] || high || price, low: off?.[2] || low || price,
    vol: x.v !== undefined ? Math.max(n(x.v), off?.[3] ?? 0) : n(x.m) / 1e6 /* 指數：成交金額 → 百萬 */,
    tickVol: n(x.tv),
    ...(est ? { est } : {}),
    ask, askV: arr(x.f), bid, bidV: arr(x.g),
    up: n(x.u), down: n(x.w),
    time: closeTime,
  };
}

type Fail = "blocked" | "timeout" | "other"; // blocked：證交所回「因為安全性考量…無法呈現」的 HTML 頁

async function fetchBatch(chs: string[], timeout = 3000): Promise<Quote[] | Fail> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(`${BASE}?json=1&delay=0&ex_ch=${encodeURIComponent(chs.join("|"))}`, {
      signal: ctl.signal,
      headers: { "User-Agent": "Mozilla/5.0" },
      cache: "no-store",
    });
    const text = await r.text();
    if (!r.ok || text.trimStart().startsWith("<")) return "blocked";
    const j = JSON.parse(text);
    if (!Array.isArray(j.msgArray)) return "other";
    return j.msgArray.filter((x: { c?: string }) => x.c).map(parse);
  } catch {
    return ctl.signal.aborted ? "timeout" : "other";
  } finally {
    clearTimeout(t);
  }
}

/** 最近一次抓報價的狀況（給記錄器印出來，查問題用） */
export const quoteStats = { mis: 0, yahoo: 0, asked: 0, blocked: 0, timeout: 0, other: 0 };

/** chs 形如 "tse_2330.tw"、"otc_6488.tw"、"tse_t00.tw" */
export async function getQuotes(chs: string[], budgetMs = 35_000): Promise<Quote[]> {
  const st = { mis: 0, yahoo: 0, asked: 0, blocked: 0, timeout: 0, other: 0 };
  const out = await misQuotes(chs, budgetMs, st);
  st.mis = out.length;
  await withYahoo(out);
  const extra = await fillFromYahoo(chs, out);
  st.yahoo = extra.length;
  Object.assign(quoteStats, st);
  return [...out, ...extra];
}

/** 證交所沒回應的個股：整筆改用 Yahoo（含昨收、漲跌停價、五檔）。只收今天的報價，假日不會誤補 */
async function fillFromYahoo(chs: string[], got: Quote[]): Promise<Quote[]> {
  const have = new Set(got.map((q) => `${q.m}_${q.c}`));
  const miss = chs.map((x) => /^(tse|otc)_(\d\w*)\.tw$/.exec(x)).filter((x) => x !== null)
    .map((x) => ({ m: x[1] as "tse" | "otc", c: x[2] })).filter((x) => !have.has(`${x.m}_${x.c}`));
  if (!miss.length) return [];
  const yq = await yahooQuotes(miss).catch(() => new Map<string, YQuote>());
  const today = twDate(Date.now()), { dates } = getDaily();
  if (new Date(Date.now() + 8 * 3600e3).getUTCDay() % 6 === 0) return [];
  // 今天還沒成交的股票，Yahoo 不給時間：要有別檔證明今天有開盤才補（價格用昨收，跟 MIS 的處理一樣）
  const now = Math.max(0, ...[...got, ...yq.values()].map((q) => q.time).filter((t) => twDate(t) === today));
  const res: Quote[] = [];
  for (const { m, c } of miss) {
    const y = yq.get(c);
    // Yahoo 問錯市場也會回正確市場的資料，所以要比對市場，免得同一檔出現兩次
    if (!y || y.m !== m || !y.prev) continue;
    if (!y.time) {
      if (!now) continue;
      const [up, down] = limits(y.prev);
      res.push({ c, n: y.name, m, price: y.prev, prev: y.prev, open: y.prev, high: y.prev, low: y.prev, vol: 0, tickVol: 0, ask: y.ask, askV: y.askV, bid: y.bid, bidV: y.bidV, up, down, time: now });
      continue;
    }
    if (twDate(y.time) !== today) continue;
    const off = dates.at(-1) === today ? officialOhl(c, y.time) : null;
    lastTrade.set(c, y.price);
    res.push({
      c, n: y.name, m, price: y.price, prev: y.prev,
      open: off?.[0] ?? y.open, high: off?.[1] ?? y.high, low: off?.[2] ?? y.low, vol: Math.max(Math.round(y.vol), off?.[3] ?? 0),
      tickVol: y.tickVol, ask: y.ask, askV: y.askV, bid: y.bid, bidV: y.bidV, up: y.up, down: y.down, time: y.time,
    });
  }
  return res;
}

/**
 * 盤中 MIS 的成交價九成以上是 "-"（2026-11-10 09:44 上市前 600 檔有成交 576、沒給成交價 540），
 * 只能用買賣價中間值推估（台積電顯示 2,272.5，實際 2,275）。
 * → 今天官方日 K 還沒進來前，個股的成交價改用 Yahoo 股市（台灣站，即時）；五檔仍用 MIS。
 * 11/10 盤後對照官方日 K：MIS 開盤價是對的、Yahoo 有 46 檔錯（伸興官方/MIS 111、Yahoo 112.5），
 * Yahoo 高低也偶爾漏掉幾筆成交（11 檔，官方範圍都包住 Yahoo）→ 開盤用 MIS，高低取兩邊聯集。
 */
async function withYahoo(qs: Quote[]) {
  const { dates } = getDaily();
  // 個股／ETF（代號數字開頭；指數是 t00、o00）、今天官方日 K 還沒有、不是週末
  const need = qs.filter((q) => /^\d/.test(q.c) && twDate(q.time) !== dates.at(-1) && new Date(q.time + 8 * 3600e3).getUTCDay() % 6 !== 0);
  if (!need.length) return;
  const yq = await yahooQuotes(need.map((q) => ({ c: q.c, m: q.m }))).catch(() => new Map());
  for (const q of need) {
    const y = yq.get(q.c);
    if (!y?.time || twDate(y.time) !== twDate(q.time)) continue;
    if (q.up && (y.price > q.up || y.price < q.down)) continue;
    if (!(q.open > 0)) q.open = y.open;
    q.high = Math.max(q.high || 0, y.high);
    q.low = q.low > 0 ? Math.min(q.low, y.low) : y.low;
    q.vol = Math.max(q.vol, Math.round(y.vol));
    if (q.est || y.time >= q.time) { q.price = y.price; delete q.est; }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// 上一次全市場抓取被擋掉一半以上時，下一次只問一半批次（兩半輪流），其他交給 Yahoo，減少對證交所的請求
let easeOff = false;
let half = 0;

async function misQuotes(chs: string[], budgetMs: number, st: typeof quoteStats): Promise<Quote[]> {
  const parts: string[][] = [];
  for (let i = 0; i < chs.length; i += 100) parts.push(chs.slice(i, i + 100));
  const big = parts.length > 2;
  // Yahoo 補不了指數，所以含指數的批次每次都問，也多試幾次
  const isIndex = (p: string[]) => p.some((x) => !/^(tse|otc)_\d/.test(x));
  let ask = parts;
  if (big && easeOff) { half ^= 1; ask = parts.filter((p, i) => isIndex(p) || i % 2 === half); }

  const out: Quote[] = [];
  const failed: string[][] = [];
  // 全市場最多花 20 秒在證交所，剩下的 Yahoo 約 2 秒就能補齊，記錄器才趕得上每 30 秒一輪
  const deadline = Date.now() + (big ? Math.min(budgetMs, 20_000) : budgetMs);
  let answered = 0;
  const tryOnce = async (p: string[], timeout: number) => {
    st.asked++;
    const r = await fetchBatch(p, timeout);
    if (Array.isArray(r)) { out.push(...r); answered++; return true; }
    st[r]++;
    return false;
  };
  for (const p of ask) {
    if (Date.now() > deadline) break;
    const tries = !big || isIndex(p) ? 3 : 1;
    let ok = false;
    for (let k = 0; k < tries && !ok && (k === 0 || Date.now() < deadline); k++) {
      if (k) await sleep(500); // 被擋時馬上重試多半還是被擋
      ok = await tryOnce(p, 4000);
    }
    if (!ok) failed.push(p);
  }
  if (!big) return out;
  easeOff = answered * 2 <= ask.length; // 時間用完還沒問到的也算沒回應
  // 只有零星幾批失敗才補抓一次；失敗一大半代表正在被擋，再問也沒用
  if (!easeOff) for (const p of failed) {
    if (Date.now() > deadline) break;
    await tryOnce(p, 6000);
  }
  return out;
}

export const ch = (m: "tse" | "otc", c: string) => `${m}_${c}.tw`;
