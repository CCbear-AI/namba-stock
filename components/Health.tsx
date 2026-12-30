"use client";
// 財務體質走勢：最近幾季的 ROE、負債、現金流（資料 /api/health，來源 FinMind）
import type { HealthQ } from "@/app/api/health/route";
import { usePoll } from "./hooks";
import { Term } from "./Help";
import { num } from "./fmt";
import { CASH_HELP, FIN_HELP } from "./glossary";

const p = (v: number | null) => (v == null ? "—" : `${v.toFixed(1)}%`);
const yi = (v: number | null) => (v == null ? "—" : num(v, Math.abs(v) >= 100 ? 0 : 1));

/** 獲利有沒有變成現金：只陳述數字，不下買賣結論 */
function note(x: HealthQ) {
  if (x.ni == null || x.ocf == null) return null;
  const a = `近四季獲利 ${yi(x.ni)} 億，營業活動${x.ocf >= 0 ? "收進" : "流出"}現金 ${yi(Math.abs(x.ocf))} 億`;
  if (x.ni > 0 && x.ocf < 0) return `${a}：帳上有賺，但還沒收到現金，可留意應收帳款與存貨。`;
  if (x.ni > 0 && x.ocf < x.ni) return `${a}，現金比帳上獲利少。`;
  if (x.ni > 0) return `${a}，獲利有現金支撐。`;
  return `${a}。`;
}

export default function Health({ code, bank }: { code: string; bank: boolean }) {
  const { data: d } = usePoll<{ error?: string; etf?: boolean; quarters?: HealthQ[] }>(`/api/health?code=${code}`);
  if (d?.etf) return null;
  const qs = [...(d?.quarters ?? [])].reverse();
  const n = !bank && qs[0] ? note(qs[0]) : null;
  return (
    <section className="px-3 pb-3 min-w-0">
      <div className="text-[13px] font-semibold mb-1">財務體質走勢 <span className="sub font-normal">金額單位：億</span></div>
      {!d ? <div className="sub loading">財報載入中…</div> : d.error ? <div className="sub">{d.error}</div> : !qs.length ? <div className="sub">沒有財報資料</div> : <>
        {n && <div className="text-[13px] mb-1 leading-relaxed">{n}</div>}
        <div className="overflow-x-auto">
          <table className="tbl text-[13px] [&_td]:px-1.5! [&_th]:px-1.5! [&_th]:whitespace-nowrap">
            <thead><tr><th>季別</th><th><Term tip="近四季獲利 ÷ 當季底的股東權益，公司用股東的錢賺錢的效率。">ROE</Term></th><th><Term tip={FIN_HELP.debt}>負債比</Term></th><th><Term tip={FIN_HELP.cur}>流動比</Term></th><th><Term align="right" tip="最近四季歸屬母公司股東的淨利合計。">獲利</Term></th><th><Term align="right" tip={CASH_HELP.ocf}>營業現金</Term></th><th><Term align="right" tip={CASH_HELP.fcf}>自由現金</Term></th></tr></thead>
            <tbody>{qs.map((x) => (
              <tr key={x.q}><td className="mono">{x.q}</td><td className="mono">{p(x.roe)}</td><td className="mono">{p(x.debt)}</td><td className="mono">{x.cur == null ? "—" : `${num(x.cur)}%`}</td><td className="mono">{yi(x.ni)}</td><td className="mono">{yi(x.ocf)}</td><td className="mono">{yi(x.fcf)}</td></tr>
            ))}</tbody>
          </table>
        </div>
        <div className="sub mt-1 leading-relaxed">ROE、獲利、現金流都是近四季合計，不受淡旺季影響。{bank && "金融業的現金流會跟著存放款、保單進出，不適合用來判斷體質。"}</div>
      </>}
    </section>
  );
}
