// 事件日曆：資料型別與純計算（前後端共用，不讀檔）。資料由 scripts/calendar.ts 寫進 data/calendar.json
/** 除權息 */
export type ExEv = { d: string; c: string; n: string; m: Mkt; k: "息" | "權" | "權息"; cash?: number; stk?: number; sub?: number; px?: number };
/** 法說會。q：會談到剛結束那一季的成績（等於公布成績單的場合） */
export type ConfEv = { d: string; e?: string; tm?: string; c: string; n: string; at?: string; s?: string; ann: string; q?: string };
/** 董事會審議財報的日子 */
export type BoardEv = { d: string; c: string; n: string; ann: string };
/** 財報、月營收的法定期限 */
export type DueEv = { d: string; t: string; s?: string };
/** 處置：pre 預收款券 all＝每一筆、big＝單筆 10 張或累計 30 張以上、chg＝變更交易股另有規定 */
export type DispEv = { c: string; n: string; m: Mkt; ann: string; s: string; e: string; min?: number; pre?: "all" | "big" | "chg"; why: string };
/** 注意累計次數可能達處置標準 */
export type NearEv = { c: string; n: string; m: Mkt; t: string };
export type Mkt = "tse" | "otc";
export type Cal = {
  updated: string;
  src: Record<string, string>; // 每個來源最後一次抓成功的時間（ISO）
  ex: ExEv[]; conf: ConfEv[]; board: BoardEv[]; due: DueEv[]; disp: DispEv[]; near: NearEv[];
  hol: { d: string; n: string }[]; // 休市日（不含一般週末）
};

export const twToday = (t = Date.now()) => new Date(t + 8 * 3600e3).toISOString().slice(0, 10);
export const addDays = (d: string, n: number) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
export const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;
export const weekday = (d: string) => "日一二三四五六"[new Date(d).getUTCDay()];
/** d 當天或之後的第一個交易日 */
export function tradingOnOrAfter(d: string, hol: Set<string>) {
  while (new Date(d).getUTCDay() % 6 === 0 || hol.has(d)) d = addDays(d, 1);
  return d;
}
/** 出關日：處置最後一天之後的第一個交易日 */
export const releaseDay = (e: string, hol: Set<string>) => tradingOnOrAfter(addDays(e, 1), hol);

/** 這檔目前（或即將開始）的處置；期間重疊時取結束最晚的 */
export function dispOf(list: DispEv[], c: string, today: string): (DispEv & { active: boolean }) | null {
  const mine = list.filter((x) => x.c === c && x.e >= today).sort((a, b) => b.e.localeCompare(a.e));
  if (!mine.length) return null;
  const now = mine.filter((x) => x.s <= today);
  if (!now.length) return { ...mine[mine.length - 1], active: false };
  // 前一段還沒結束又被處置：起日用最早的、迄日用最晚的，措施照最新公告
  return { ...now[0], s: now.reduce((a, x) => (x.s < a ? x.s : a), now[0].s), active: true };
}

/** 這段期間之前剛結束的那一季：1–3 月談去年第 4 季，依此類推 */
export function lastQuarter(d: string) {
  const y = Number(d.slice(0, 4)), q = Math.ceil(Number(d.slice(5, 7)) / 3) - 1;
  return q ? { y, q } : { y: y - 1, q: 4 };
}

/** 財報與月營收的法定期限（遇假日順延到下一個交易日），從 from 起約一年 */
export function dueDates(from: string, hol: Set<string>): DueEv[] {
  const out: DueEv[] = [];
  const add = (d: string, t: string, s?: string) => out.push({ d: tradingOnOrAfter(d, hol), t, s });
  const y0 = Number(from.slice(0, 4));
  for (const y of [y0, y0 + 1]) {
    for (let m = 1; m <= 12; m++) add(`${y}-${String(m).padStart(2, "0")}-10`, `${m === 1 ? 12 : m - 1} 月營收公布期限`, "上市櫃公司最晚這天公布，保險業可以更晚");
    add(`${y}-03-16`, `${y - 1} 年報期限（大型公司與金融業）`, "資本額 100 億以上與金融保險業");
    add(`${y}-03-31`, `${y - 1} 年報期限（其他公司）`);
    add(`${y}-05-15`, "第 1 季財報期限", "金控可到 5 月底");
    add(`${y}-08-14`, "第 2 季財報期限", "金融保險業與 KY 公司到 8 月底");
    add(`${y}-11-14`, "第 3 季財報期限", "金控可到 11 月底");
  }
  const to = addDays(from, 365);
  return out.filter((x) => x.d >= from && x.d <= to).sort((a, b) => a.d.localeCompare(b.d));
}

/** 配息、配股、現增認購的一句話 */
export function exText(x: ExEv) {
  const p: string[] = [];
  if (x.cash) p.push(`現金 ${+x.cash.toFixed(4)} 元`);
  if (x.stk) p.push(`每千股配 ${+(x.stk * 1000).toFixed(2)} 股`);
  if (x.sub) p.push(`現金增資，每千股可認 ${+(x.sub * 1000).toFixed(1)} 股${x.px ? `、認購價 ${x.px} 元` : ""}`);
  return p.join("，") || "金額待公告";
}
export const preText = (x: DispEv) => ({ all: "每筆委託都要先收足款券", big: "單筆 10 張或當日累計 30 張以上要先收足款券", chg: "變更交易股，另須預收款券", "": "" })[x.pre ?? ""];
