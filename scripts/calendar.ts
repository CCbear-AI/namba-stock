// 事件日曆：除權息、法說會、財報日、處置股，存到 data/calendar.json。不需要 AI。
// 來源：證交所 TWT48U_ALL／punish／notetrans／holidaySchedule、櫃買 exright_prepost／disposal／warning_note，
//       法說會與財報董事會日期從兩邊的每日重大訊息原文解析（公開資訊觀測站的法說會總表擋雲端主機，抓不到）。
// 哪個來源抓失敗就沿用那部分的舊資料，不會清空。用法：npm run calendar
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { addDays, dueDates, lastQuarter, twToday, type BoardEv, type Cal, type ConfEv, type DispEv, type ExEv, type Mkt, type NearEv } from "@/lib/calEvents";
import { newsDates, readNewsDay } from "@/lib/news";
import { BY_CODE } from "@/lib/universe";
import { getDaily } from "@/lib/history";

const FILE = "data/calendar.json";
const TWSE = "https://openapi.twse.com.tw/v1", TPEX = "https://www.tpex.org.tw/openapi/v1";
const KEEP = 35; // 過去的事件留幾天
type Raw = Record<string, string>;

/** 1151229、115/12/29、2026-12-29、115年12月29日 → 2026-12-29 */
export function day(s: string): string {
  const v = String(s ?? "").trim();
  const m = v.match(/^(\d{2,3})(\d\d)(\d\d)$/) ?? v.match(/(\d{2,4})\s*[年/.-]\s*(\d{1,2})\s*[月/.-]\s*(\d{1,2})/);
  if (!m) return "";
  const y = Number(m[1]) < 1911 ? Number(m[1]) + 1911 : Number(m[1]);
  const d = `${y}-${m[2].padStart(2, "0")}-${m[3].padStart(2, "0")}`;
  return y > 2000 && y < 2100 && Number.isFinite(Date.parse(d)) ? d : "";
}
const num = (s?: string) => { const v = Number(String(s ?? "").replace(/,/g, "").trim()); return v > 0 ? v : undefined; };
/** 股票（4 碼）與 ETF（00 開頭）；權證、可轉債不收 */
const wanted = (c: string) => /^[1-9]\d{3}$/.test(c) || /^00\d{2,4}[A-Z]?$/.test(c);

async function get(url: string): Promise<Raw[]> {
  let err = "";
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(25_000) });
      const j = JSON.parse(await r.text());
      if (r.ok && Array.isArray(j) && j.length) return j.map((x: Raw) => Object.fromEntries(Object.entries(x).map(([a, b]) => [a.trim(), String(b ?? "").trim()])));
      err = `HTTP ${r.status}、不是清單或是空的`;
    } catch (e) { err = (e as Error).message; }
    await new Promise((r) => setTimeout(r, 2000 * (k + 1)));
  }
  throw new Error(err);
}

const CN: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 「二」「四十五」「25」→ 數字 */
export function cnNum(s: string): number | undefined {
  if (/^\d+$/.test(s)) return Number(s);
  const m = s.match(/^([一二三四五六七八九]?)(十?)([一二三四五六七八九]?)$/);
  if (!m || !s) return undefined;
  return m[2] ? (CN[m[1]] ?? 1) * 10 + (CN[m[3]] ?? 0) : CN[m[1]];
}
/** 從處置措施原文取撮合間隔與預收款券條件 */
export function measures(t: string): Pick<DispEv, "min" | "pre"> {
  const min = cnNum(t.match(/每\s*([一二三四五六七八九十\d]+)\s*分鐘/)?.[1] ?? "");
  // 變更交易股原文只引用條文，不能說成「單筆 10 張以上」；其他看有沒有張數門檻
  const pre = /變更交易/.test(t) ? "chg" : /單筆達/.test(t) ? "big" : /(所有投資人每日委託|每日已委託買賣該有價證券，)/.test(t) ? "all" : undefined;
  return { min, pre };
}

function parseEx(rows: Raw[], m: Mkt): ExEv[] {
  return rows.flatMap((r) => {
    const tw = m === "tse", c = tw ? r.Code : r.SecuritiesCompanyCode, d = day(tw ? r.Date : r.ExRrightsExDividendDate);
    if (!wanted(c ?? "") || !d) return [];
    const k = (tw ? r.Exdividend : r.ExRrightsExDividend ?? "").replace(/除/g, "");
    return [{
      d, c, n: tw ? r.Name : r.CompanyName, m, k: (k.includes("權") && k.includes("息") ? "權息" : k.includes("權") ? "權" : "息") as ExEv["k"],
      cash: num(r.CashDividend), stk: num(r.StockDividendRatio), sub: num(tw ? r.SubscriptionRatio : r.SubscriptionRatioToNewSharesIssued), px: num(r.SubscriptionPricePerShare),
    }];
  });
}
function parseDisp(rows: Raw[], m: Mkt): DispEv[] {
  return rows.flatMap((r) => {
    const tw = m === "tse", c = tw ? r.Code : r.SecuritiesCompanyCode;
    const [s, e] = (r.DispositionPeriod ?? "").split(/[～~]/).map(day);
    if (!wanted(c ?? "") || !s || !e) return [];
    return [{ c, n: tw ? r.Name : r.CompanyName, m, ann: day(r.Date), s, e, ...measures(tw ? r.Detail : r.DisposalCondition), why: (tw ? r.ReasonsOfDisposition : r.DispositionReasons).replace(/\d+/g, (x) => ` ${x} `).trim() }];
  });
}
const parseNear = (rows: Raw[], m: Mkt): NearEv[] => rows.flatMap((r) => {
  const c = m === "tse" ? r.Code : r.SecuritiesCompanyCode;
  return wanted(c ?? "") ? [{ c, n: m === "tse" ? r.Name : r.CompanyName, m, t: (m === "tse" ? r.RecentlyMetAttentionSecuritiesCriteria : r.AccumulationSituation).replace(/(\d{2,3})年(\d+)月(\d+)日/g, (_, _y, a, b) => `${+a}/${+b}`) }] : [];
});

type Ann = { c: string; n: string; ann: string; title: string; body: string };
const CONF = /法人說明會|法說會/, REPORT = /財務報告|財務報表|財報/;
const field = (b: string, re: RegExp) => b.match(re)?.[1]?.replace(/\s+/g, " ").trim();
// 原文偶爾有 HTML 編碼字（「人」寫成 &#12040;），部首字順便轉回一般字
const plain = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)).normalize("NFKC")).replace(/&amp;/g, "&").replace(/[０-９]/g, (x) => x.normalize("NFKC"));
/** 是不是公布剛結束那一季成績的場合 */
function quarterOf(t: string, d: string) {
  const { q } = lastQuarter(d);
  // 過了財報期限才開的，成績早就公布了，不算（第 4 季到 3 月底、其他季到隔月月中）
  if (q !== 4 && d.slice(5) > ["05-17", "08-31", "11-16"][q - 1]) return undefined;
  return new RegExp(`第\\s*[${q}${"一二三四"[q - 1]}]\\s*季|Q${q}|${q}Q`, "i").test(t) ? `第 ${q} 季` : undefined;
}
export function parseConf(x: Ann): ConfEv | null {
  if (!CONF.test(x.title)) return null;
  const when = field(x.body, /之日期\s*[:：]\s*([^\r\n]+)/) ?? `${x.title} ${x.body}`;
  const [a, b] = [...when.matchAll(/\d{3,4}\s*[年/]\s*\d{1,2}\s*[月/]\s*\d{1,2}/g)].map((m) => day(m[0]));
  if (!a) return null;
  // 「116/01/12~116/01/15」是連開幾天；相隔太遠的是別的日期
  const e = b && b > a && b <= addDays(a, 7) && /[~～至-]/.test(when) ? b : undefined;
  const t = field(x.body, /之時間\s*[:：]\s*([^\r\n]+)/) ?? "";
  const h = t.match(/(\d{1,2})\s*[時:：]\s*(\d{1,2})/) ?? x.body.match(/(\d{1,2})[:：](\d\d)(?!\d)/);
  const s = field(x.body, /擇要訊息\s*[:：]\s*([\s\S]+?)(?=\r?\n\s*5\.|$)/);
  return { d: a, e, tm: h ? `${h[1].padStart(2, "0")}:${h[2].padStart(2, "0")}` : undefined, c: x.c, n: x.n, at: field(x.body, /之地點\s*[:：]\s*([^\r\n]+)/)?.slice(0, 60), s: s?.slice(0, 90), ann: x.ann, q: quarterOf(`${x.title} ${s ?? x.body}`, a) };
}
export function parseBoard(x: Ann): BoardEv | null {
  if (!/董事會/.test(x.title) || !REPORT.test(x.title) || !/召開|日期|預計/.test(x.title) || /通過|決議/.test(x.title)) return null;
  const when = field(x.body, /預計召開日期?\s*[:：]\s*([^\r\n]+)/) ?? field(x.body, /召開(?:董事會)?日期\s*[:：]\s*([^\r\n]+)/) ?? `${x.title} ${x.body}`;
  const d = [...when.matchAll(/\d{3,4}\s*[年/]\s*\d{1,2}\s*[月/]\s*\d{1,2}/g)].map((m) => day(m[0])).find((v) => v >= x.ann);
  return d ? { d, c: x.c, n: x.n, ann: x.ann } : null;
}

async function main() {
  const now = new Date().toISOString(), today = twToday();
  const old: Cal = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : { updated: "", src: {}, ex: [], conf: [], board: [], due: [], disp: [], near: [], hol: [] };
  const src = { ...old.src };
  const fails: string[] = [];
  const pull = async (name: string, url: string) => {
    try { const r = await get(url); src[name] = now; return r; } catch (e) { fails.push(name); console.log(`::warning::事件日曆：${name} 抓取失敗，沿用舊資料（${(e as Error).message}）`); return null; }
  };
  const [exT, dT, nT, hol, newsT, exO, dO, nO, newsO] = await Promise.all([
    // 同一個主機依序抓，兩個主機同時
    ...(() => {
      const chain = (jobs: [string, string][]) => { let p: Promise<unknown> = Promise.resolve(); return jobs.map(([n, u]) => { const q = p.then(() => pull(n, u)); p = q; return q; }); };
      return [
        ...chain([["上市除權息", `${TWSE}/exchangeReport/TWT48U_ALL`], ["上市處置", `${TWSE}/announcement/punish`], ["上市注意累計", `${TWSE}/announcement/notetrans`], ["休市日", `${TWSE}/holidaySchedule/holidaySchedule`], ["上市重大訊息", `${TWSE}/opendata/t187ap04_L`]]),
        ...chain([["上櫃除權息", `${TPEX}/tpex_exright_prepost`], ["上櫃處置", `${TPEX}/tpex_disposal_information`], ["上櫃注意累計", `${TPEX}/tpex_trading_warning_note`], ["上櫃重大訊息", `${TPEX}/mopsfin_t187ap04_O`]]),
      ];
    })(),
  ]);

  // 來源是「目前的完整清單」：今天以後的整批換掉（公司改期、取消才不會留著），過去的留著
  const from = addDays(today, -KEEP);
  let ex = old.ex, disp = old.disp, near = old.near;
  const put = <T extends object>(base: T[], add: T[], key: (x: T) => string) => [...new Map([...base, ...add].map((x) => [key(x), x])).values()];
  for (const [m, a, b, c] of [["tse", exT, dT, nT], ["otc", exO, dO, nO]] as const) {
    if (a) ex = put(ex.filter((x) => x.m !== m || x.d < today), parseEx(a, m), (x) => `${x.c}|${x.d}`);
    if (b) disp = put(disp.filter((x) => x.m !== m || x.e < today), parseDisp(b, m), (x) => `${x.c}|${x.s}`);
    if (c) near = [...near.filter((x) => x.m !== m), ...parseNear(c, m)];
  }
  const holidays = hol ? put(old.hol.filter((x) => x.d >= from), hol.filter((r) => !/交易日/.test(r.Name)).map((r) => ({ d: day(r.Date), n: /無交易/.test(r.Name) ? "只辦交割" : r.Name.replace(/^中華民國/, "") })), (x) => x.d) : old.hol;

  // 法說會、財報董事會：網站存的公告摘要先補（排程漏跑時用），再用原文蓋過去
  const anns: Ann[] = newsDates().slice(-45).flatMap((d) => readNewsDay(d).items.map((x) => ({ c: x.c, n: x.n, ann: x.d, title: x.title, body: x.body ?? x.sum ?? "" })));
  for (const r of [...(newsT ?? []), ...(newsO ?? [])]) anns.push({ c: r["公司代號"] ?? r.SecuritiesCompanyCode, n: r["公司名稱"] ?? r.CompanyName, ann: day(r["發言日期"]), title: plain(r["主旨"] ?? ""), body: plain(r["說明"] ?? "") });
  const raw = new Set(old.conf.filter((x) => x.at).map((x) => `${x.c}|${x.d}`)); // 已經有原文版的，不要被摘要蓋掉
  const conf = new Map(old.conf.map((x) => [`${x.c}|${x.d}`, x]));
  const board = new Map(old.board.map((x) => [`${x.c}|${x.d}`, x]));
  for (const x of anns.sort((a, b) => a.ann.localeCompare(b.ann))) {
    if (!wanted(x.c)) continue;
    const c = parseConf(x), b = c ? null : parseBoard(x);
    const change = /更正|變更|更改|改期|延期|延後|取消/.test(x.title);
    if (CONF.test(x.title) && change) {
      // 改期或取消：之前公告、還沒開的那一場拿掉（有好幾場時只拿掉同一天的，避免誤刪）
      const mine = [...conf].filter(([, y]) => y.c === x.c && y.ann <= x.ann && y.d >= x.ann);
      for (const [k, y] of mine) if (mine.length === 1 || y.d === c?.d) conf.delete(k);
      if (/取消/.test(x.title)) continue;
    }
    if (c && c.d >= x.ann && !(raw.has(`${c.c}|${c.d}`) && !c.at)) conf.set(`${c.c}|${c.d}`, c);
    if (b) { for (const [k, y] of board) if (y.c === x.c && y.ann <= x.ann && y.d >= x.ann) board.delete(k); board.set(`${b.c}|${b.d}`, b); }
  }

  // 同一天市值大的排前面
  const { s: px } = getDaily();
  const cap = (c: string) => (BY_CODE.get(c)?.sh ?? 0) * (px.get(c)?.c.filter((v) => v > 0).at(-1) ?? 0);
  const sort = <T extends { d: string; c: string }>(a: T[]) => a.filter((x) => x.d >= from).map((x) => ({ x, w: cap(x.c) })).sort((p, q) => p.x.d.localeCompare(q.x.d) || q.w - p.w || p.x.c.localeCompare(q.x.c)).map((p) => p.x);
  const out: Cal = {
    updated: now, src,
    ex: sort(ex), conf: sort([...conf.values()]), board: sort([...board.values()]),
    due: [...old.due.filter((x) => x.d >= from && x.d < today), ...dueDates(today, new Set(holidays.map((x) => x.d)))],
    disp: disp.filter((x) => x.e >= from).sort((a, b) => b.s.localeCompare(a.s) || a.c.localeCompare(b.c)), near,
    hol: holidays.filter((x) => new Date(x.d).getUTCDay() % 6 !== 0).sort((a, b) => a.d.localeCompare(b.d)),
  };
  writeFileSync(FILE, JSON.stringify(out));
  const up = (a: { d: string }[]) => a.filter((x) => x.d >= today).length;
  console.log(`今天以後：除權息 ${up(out.ex)}、法說會 ${up(out.conf)}、財報董事會 ${up(out.board)}、期限 ${up(out.due)}；處置中或將處置 ${out.disp.filter((x) => x.e >= today).length}、接近處置 ${near.length}`);
  if (fails.length === 9) process.exit(1);
}

if (/calendar\.ts$/.test(process.argv[1] ?? "")) main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
