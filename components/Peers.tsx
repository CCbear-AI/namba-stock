"use client";
// 同業比較：估值與財務體質跟同產業（或同族群）比（資料 /api/peers，每個交易日更新）
import Link from "next/link";
import { useState } from "react";
import type { Fin, Metric } from "@/lib/fin";
import type { PeerGroup } from "@/app/api/peers/route";
import { usePoll } from "./hooks";
import { Term } from "./Help";
import ScrollRow from "./ScrollRow";
import { num } from "./fmt";
import { FIN_HELP } from "./glossary";

type D = { error?: string; none?: boolean; date: string; me: Fin; fin: boolean; groups: PeerGroup[] };

const x1 = (v: number) => (v >= 1000 ? num(v) : v.toFixed(1));
const p1 = (v: number) => (v <= -1000 ? "< -999%" : `${v.toFixed(1)}%`);
export const FMT: Record<Metric, (v: number) => string> = {
  per: x1, pbr: (v) => v.toFixed(2), yld: (v) => `${v.toFixed(2)}%`, roe: p1, gm: p1, om: p1, debt: p1, cur: (v) => `${num(v)}%`,
};
const LABEL: Record<Metric, string> = { per: "本益比", pbr: "股價淨值比", yld: "殖利率", roe: "ROE", gm: "毛利率", om: "營益率", debt: "負債比", cur: "流動比" };
const VALUE: Metric[] = ["per", "pbr", "yld"], HEALTH: Metric[] = ["roe", "gm", "om", "debt", "cur"];
const show = (k: Metric, v: number | null) => (v == null ? (k === "per" ? "虧損" : "—") : FMT[k](v));

function Compare({ title, note, keys, me, g }: { title: string; note: string; keys: Metric[]; me: Fin; g: PeerGroup }) {
  return (
    <section className="min-w-0">
      <div className="text-[13px] font-semibold mb-1">{title} <span className="sub font-normal">{note}</span></div>
      <table className="tbl text-[13px] [&_td]:px-1.5! [&_th]:px-1.5!">
        <thead><tr><th></th><th>本公司</th><th>同業中位</th><th className="w-[34%]"><Term align="right" tip="同業裡有多少比例的數字比這檔低。只是相對位置：本益比、負債比在低處，跟殖利率、ROE 在高處，意思不一樣。">高於同業</Term></th></tr></thead>
        <tbody>
          {keys.map((k) => {
            const s = g.stats[k];
            return (
              <tr key={k}>
                <td><Term tip={FIN_HELP[k]}>{LABEL[k]}</Term></td>
                <td className="mono">{show(k, me[k])}</td>
                <td className="mono text-text-2">{s.med == null ? "—" : FMT[k](s.med)}</td>
                <td>
                  {s.above == null ? <span className="sub">—</span> : (
                    <div className="flex items-center gap-2 justify-end">
                      <div className="relative flex-1 max-w-28 h-1.5 rounded bg-panel-2">
                        <div className="absolute -top-[2px] w-2.5 h-2.5 rounded-full bg-[var(--gold)] -translate-x-1/2" style={{ left: `${s.above}%` }} />
                      </div>
                      <span className="mono w-9">{s.above}%</span>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

export default function Peers({ code }: { code: string }) {
  const { data: d, src } = usePoll<D>(`/api/peers?code=${code}`);
  const [pick, setPick] = useState("");
  if (!d || src !== `/api/peers?code=${code}`) return <div className="sub px-3 pb-3 loading">同業資料載入中…</div>;
  if (d.none) return <div className="sub px-3 pb-3">這檔沒有同業資料（ETF 或剛上市櫃）</div>;
  if (d.error) return <div className="sub px-3 pb-3">{d.error}</div>;
  const g = d.groups.find((x) => x.name === pick) ?? d.groups[0];
  const few = Object.values(g.stats).every((s) => s.med == null);
  return (
    <div className="px-3 pb-3 grid gap-4 grid-cols-[minmax(0,1fr)]">
      {d.groups.length > 1 && (
        <ScrollRow activeKey={g.name}>
          {d.groups.map((x) => (
            <button key={x.name} data-active={x === g} aria-pressed={x === g} className={`btn shrink-0 max-sm:min-h-10 ${x === g ? "on" : ""}`} onClick={() => setPick(x.name)}>
              {x.name}<span className="sub mono">{x.n}</span>
            </button>
          ))}
        </ScrollRow>
      )}
      <div className="grid gap-5 lg:grid-cols-2">
        <Compare title="估值" note={`${d.date.slice(5).replace("-", "/")} 收盤`} keys={VALUE} me={d.me} g={g} />
        <Compare title="財務體質" note={d.me.q ? `${d.me.q.slice(0, 4)} 年第 ${d.me.q.slice(5)} 季財報` : ""} keys={HEALTH} me={d.me} g={g} />
      </div>
      {few && <div className="sub">這一組只有 {g.n} 檔，太少，不算中位數。</div>}
      {d.fin && <div className="sub leading-relaxed">金融業靠存款、保費營運，負債比本來就高，沒有毛利率、流動比可比；銀行、保險、證券也放在同一組，看 ROE 和股價淨值比較有參考性。</div>}
      <section className="min-w-0">
        <div className="text-[13px] font-semibold mb-1">市值最接近的同業 <span className="sub font-normal">{g.name}{g.kind === "ind" ? "業" : "族群"}，共 {g.n} 檔</span></div>
        <div className="overflow-x-auto">
          <table className="tbl text-[13px] [&_td]:px-2! [&_th]:px-2!">
            <thead><tr><th className="left-0 z-[2]!">股票</th><th>市值 (億)</th><th>本益比</th><th>淨值比</th><th>殖利率</th><th>ROE</th><th>毛利率</th><th>負債比</th></tr></thead>
            <tbody>
              {g.rows.map((r) => (
                <tr key={r.c} className={r.c === code ? "[&_td]:bg-panel-2!" : ""}>
                  <td className="sticky left-0 bg-panel">
                    {r.c === code ? <b className="text-[var(--gold-2)]">{r.n}</b> : <Link href={`/stock/${r.c}`} className="inline-block py-1 hover:text-[var(--gold-2)]"><span className="mono text-text-2 mr-1.5 max-sm:hidden">{r.c}</span>{r.n}</Link>}
                  </td>
                  <td className="mono">{r.cap == null ? "—" : num(r.cap)}</td>
                  {(["per", "pbr", "yld", "roe", "gm", "debt"] as const).map((k) => <td key={k} className="mono">{show(k, r[k])}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="sub leading-relaxed">數字用來看公司貴不貴、體質好不好，沒有回測證明能提高勝率，不是買進訊號。</div>
    </div>
  );
}
