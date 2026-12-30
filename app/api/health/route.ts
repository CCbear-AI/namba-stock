import { ETFS } from "@/lib/etfs";
import { ago, fm, type FmRow } from "@/lib/finmind";

// 個股財務體質走勢：近四季 ROE、負債比、流動比、營業現金流、自由現金流（FinMind，一檔問 3 張表）
// 跟 /api/fundamental 分開：這支抓不到時，估值、營收、獲利照常顯示
const r1 = (v: number) => Math.round(v * 10) / 10;

export type HealthQ = { q: string; roe: number | null; debt: number | null; cur: number | null; ni: number | null; ocf: number | null; fcf: number | null };

const byDate = (rows: FmRow[]) => {
  const m = new Map<string, Record<string, number>>();
  for (const r of rows) { const d = String(r.date); if (!m.has(d)) m.set(d, {}); m.get(d)![String(r.type)] = Number(r.value); }
  return m;
};
const back = (d: string, years: number) => `${Number(d.slice(0, 4)) - years}${d.slice(4)}`;

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  if (!/^\d{4,6}[A-Z]?$/.test(code)) return Response.json({ error: "代號格式不對" }, { status: 400 });
  if (ETFS[code] || code.startsWith("00")) return Response.json({ code, etf: true });
  try {
    const [is, bs, cf] = (await Promise.all([
      fm("TaiwanStockFinancialStatements", code, ago(900)), // 跟 /api/fundamental 同一個網址，共用快取
      fm("TaiwanStockBalanceSheet", code, ago(900)),
      fm("TaiwanStockCashFlowsStatement", code, ago(900)),
    ])).map(byDate);

    const isDates = [...is.keys()].sort();
    // 損益表是單季數字：最近四季相加，日期要剛好連續四季
    const ttmNi = (d: string) => {
      const i = isDates.indexOf(d);
      if (i < 3 || isDates[i - 3].slice(0, 7) <= back(d, 1).slice(0, 7)) return null;
      const v = isDates.slice(i - 3, i + 1).map((x) => is.get(x)!.EquityAttributableToOwnersOfParent ?? is.get(x)!.IncomeAfterTaxes);
      return v.every((x) => x != null) ? v.reduce((a, x) => a + x, 0) : null;
    };
    // 現金流量表是今年累計：近四季＝今年累計＋去年全年－去年同期累計
    const ttmCf = (d: string, f: (x: Record<string, number>) => number | null) => {
      const at = (x: string) => { const v = cf.get(x); return v ? f(v) : null; };
      const cur = at(d);
      if (cur == null || d.slice(5, 7) === "12") return cur;
      const full = at(`${Number(d.slice(0, 4)) - 1}-12-31`), same = at(back(d, 1));
      return full == null || same == null ? null : cur + full - same;
    };
    const ocfOf = (x: Record<string, number>) => x.CashFlowsFromOperatingActivities ?? x.NetCashInflowFromOperatingActivities ?? null;
    const fcfOf = (x: Record<string, number>) => { const o = ocfOf(x), p = x.PropertyAndPlantAndEquipment; return o == null || p == null ? null : o + p; }; // 購置設備本身是負數
    const yi = (v: number | null) => (v == null ? null : r1(v / 1e8));

    const quarters = [...bs.keys()].sort().slice(-6).map((d): HealthQ => {
      const b = bs.get(d)!, eq = b.EquityAttributableToOwnersOfParent ?? b.Equity, ni = ttmNi(d);
      return {
        q: `${d.slice(2, 4)}Q${Math.ceil(Number(d.slice(5, 7)) / 3)}`,
        roe: ni != null && eq > 0 ? r1((ni / eq) * 100) : null,
        debt: b.Liabilities != null && b.TotalAssets > 0 ? r1((b.Liabilities / b.TotalAssets) * 100) : null,
        cur: b.CurrentAssets != null && b.CurrentLiabilities > 0 ? r1((b.CurrentAssets / b.CurrentLiabilities) * 100) : null,
        ni: yi(ni), ocf: yi(ttmCf(d, ocfOf)), fcf: yi(ttmCf(d, fcfOf)),
      };
    });
    return Response.json({ code, quarters }, { headers: { "Cache-Control": "s-maxage=3600, stale-while-revalidate=21600" } });
  } catch (e) {
    return Response.json({ error: `財務走勢抓不到：${(e as Error).message}` }, { status: 502 });
  }
}
