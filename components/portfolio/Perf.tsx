"use client";
// 績效：真實勝率、賺賠比、每一趟的結果
import { NAME } from "@/components/StockPicker";
import Help from "@/components/Help";
import { cls, num, pct } from "@/components/fmt";
import { stats, type Book } from "@/lib/portfolio";
import { today } from "./store";
import { Money, share, Stat } from "./ui";

export default function Perf({ book }: { book: Book }) {
  const s = stats(book.rounds), y = today().slice(0, 4);
  const all = book.cash.reduce((a, x) => a + x.v, 0), yr = book.cash.filter((x) => x.d.startsWith(y)).reduce((a, x) => a + x.v, 0);
  const months = new Map<string, number>();
  for (const x of book.cash) months.set(x.d.slice(0, 7), (months.get(x.d.slice(0, 7)) ?? 0) + x.v);
  const ms = [...months].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12);
  return (
    <div className="grid gap-3 lg:grid-cols-2 grid-cols-[minmax(0,1fr)]">
      <div className="card self-start overflow-hidden">
        <div className="card-h"><span>我的真實勝率<Help>同一檔從買進到全部賣光算「一趟」，分批買賣合起來算一次。賺賠都已扣手續費與稅，並加上股利。還沒賣光的不算。</Help></span>{s && <span className="sub">{s.n} 趟</span>}</div>
        {!s ? <div className="px-4 pb-5 text-[13px] text-text-2 leading-relaxed">還沒有完整賣出的交易。第一檔賣光後，這裡會開始算勝率。</div> : <>
          <div className="grid grid-cols-2 gap-px bg-line border-t border-line">
            <Stat label="勝率" note={`賺 ${s.wins}、賠 ${s.losses}${s.n - s.wins - s.losses ? `、平 ${s.n - s.wins - s.losses}` : ""}`}>{share(s.winRate)}</Stat>
            <Stat label={<>賺賠比<Help align="right">平均賺一趟的金額 ÷ 平均賠一趟的金額。2 代表賺一次可以抵兩次賠。</Help></>} note={s.payoff == null ? "要有賺也有賠才能算" : `勝率高於 ${share(s.breakeven!)} 才會賺`}>{s.payoff == null ? "—" : s.payoff.toFixed(2)}</Stat>
            <Stat label="平均每趟" note={`報酬 ${pct(s.expectRet * 100)}`}><Money v={s.expect} /></Stat>
            <Stat label="平均抱" note={`最長連賠 ${s.maxLosing} 趟`}>{num(s.days, s.days < 10 ? 1 : 0)} 天</Stat>
            <Stat label="平均賺一趟">{s.wins ? <Money v={s.avgWin} /> : "—"}</Stat>
            <Stat label="平均賠一趟">{s.losses ? <Money v={-s.avgLoss} /> : "—"}</Stat>
          </div>
          <div className="px-4 py-3 sub leading-relaxed border-t border-line">依目前 {s.n} 趟估計，真正的勝率大約落在 {share(s.lo, 0)}～{share(s.hi, 0)}。{s.n < 30 && "趟數還少，這個數字很容易受運氣影響，累積到 30 趟以上再下結論比較可靠。"}</div>
        </>}
      </div>
      <div className="card self-start pb-2">
        <div className="card-h">已實現損益<span className="sub">含股利</span></div>
        <div className="grid grid-cols-2 gap-px bg-line border-y border-line"><Stat label="今年"><Money v={yr} /></Stat><Stat label="全部"><Money v={all} /></Stat></div>
        <div className="px-4">{ms.map(([m, v]) => <div key={m} className="flex py-2 text-[13px] border-b border-line last:border-0"><span className="mono text-text-2">{m.replace("-", "/")}</span><Money v={v} className="ml-auto" /></div>)}</div>
      </div>
      {book.rounds.length > 0 && <div className="card lg:col-span-2">
        <div className="card-h">每一趟的結果</div>
        <div className="px-4 pb-2">{[...book.rounds].reverse().map((r, i) => (
          <div key={i} className="flex items-center gap-3 py-2.5 border-b border-line last:border-0 text-[13px]">
            <div className="min-w-0"><div className="truncate"><span className="mono text-text-2 mr-2">{r.c}</span>{NAME.get(r.c) ?? ""}</div><div className="sub mono">{r.start.replaceAll("-", "/")}～{r.end.slice(r.start.slice(0, 4) === r.end.slice(0, 4) ? 5 : 0).replaceAll("-", "/")}・{r.days} 天</div></div>
            <div className="ml-auto text-right shrink-0"><Money v={r.pnl} /><div className={`mono text-[12px] ${cls(r.ret)}`}>{pct(r.ret * 100)}</div></div>
          </div>
        ))}</div>
      </div>}
    </div>
  );
}
