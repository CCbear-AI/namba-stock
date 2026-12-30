"use client";
// 個股頁的法人預估卡：每個來源的最新 EPS 預估、目標價、上下修，和手動輸入
import Link from "next/link";
import { useEffect, useState } from "react";
import Help from "@/components/Help";
import { usePoll } from "@/components/hooks";
import { cls, num, pct, price } from "@/components/fmt";
import { today } from "@/components/portfolio/store";
import { actualEps, fwdPe, upside, viewOf, type Est, type SrcView } from "@/lib/estimates";
import { useEstimates } from "./store";
import EstForm from "./EstForm";
import { mdy, RevTag } from "./ui";

const STALE = 90;

export default function EstCard({ code, name, px }: { code: string; name: string; px: number }) {
  const es = useEstimates();
  const [form, setForm] = useState<{ edit?: Est } | null>(null);
  const [log, setLog] = useState(false);
  const [del, setDel] = useState<string | null>(null);
  const [err, setErr] = useState("");
  // 從總覽頁點進來（#estimates）：上面的卡片陸續載入會把這張往下推，5 秒內跟著捲到定位；使用者自己動了就停
  useEffect(() => {
    if (location.hash !== "#estimates") return;
    const area = document.getElementById("stock-area"), me = document.getElementById("estimates");
    if (!area || !me) return;
    const ro = new ResizeObserver(() => me.scrollIntoView({ block: "start" }));
    const evs = ["pointerdown", "wheel", "touchstart", "keydown"] as const;
    const stop = () => { ro.disconnect(); clearTimeout(t); evs.forEach((e) => window.removeEventListener(e, stop)); };
    const t = setTimeout(stop, 5000);
    evs.forEach((e) => window.addEventListener(e, stop, { passive: true }));
    ro.observe(area);
    return stop;
  }, []);
  const list = es.data.ests.filter((e) => e.c === code);
  // 有紀錄才抓財報，用來比「實際比預估好或差」
  const { data: f } = usePoll<{ profit?: { quarters: { q: string; eps: number | null }[] } | null }>(list.length ? `/api/fundamental?code=${code}` : null);
  if (code.startsWith("00")) return null; // ETF 沒有 EPS 預估
  const views = viewOf(list, code);
  const quarters = f?.profit?.quarters ?? [];
  const find = `https://www.google.com/search?q=${encodeURIComponent(`${name} ${code} EPS 預估 目標價`)}`;

  return (
    <div className="card">
      <div className="card-h">
        <span className="inline-flex items-center">法人預估<Help>你看到法人預估時手動記下的數字，只存在這台裝置。上修、下修只跟同一來源的上一次紀錄比。預估本益比＝現價 ÷ 預估 EPS。除權、分割或減資後，舊的預估跟新的不能直接比。</Help></span>
        <Link href="/estimates" className="text-[13px] text-[var(--gold)] mr-auto py-1">全部紀錄 ›</Link>
        {!form && <button className="btn h-10" disabled={es.broken} onClick={() => setForm({})}>＋ 記一筆</button>}
      </div>
      <div className="px-3 pb-3 grid gap-3 text-[13px] grid-cols-[minmax(0,1fr)]">
        {es.broken && <div role="alert" className="text-[var(--resistance)]">這台裝置上的預估紀錄讀不出來，原始資料沒有被覆蓋。請到「全部紀錄」下載原始資料。</div>}
        {form && <EstForm key={form.edit?.id ?? "new"} es={es} code={code} edit={form.edit} onDone={() => setForm(null)} />}
        {!list.length && !form && !es.broken && <div className="text-text-2 leading-relaxed">還沒有記過這檔。看到新的 EPS 預估或目標價就記下來，第二次起會自動算出上修或下修。<a href={find} target="_blank" rel="noreferrer" className="text-[var(--gold)] whitespace-nowrap">上網找預估 ›</a></div>}
        {views.length > 0 && <div className="grid gap-3 md:grid-cols-2">{views.map((v) => <Src key={v.src} v={v} px={px} quarters={quarters} />)}</div>}
        {list.length > 0 && <div className="flex flex-wrap items-center gap-x-4"><button aria-expanded={log} className="text-[var(--gold)] py-2" onClick={() => setLog(!log)}>{log ? "▾ 收起紀錄" : `▸ 看 ${list.length} 筆紀錄`}</button><a href={find} target="_blank" rel="noreferrer" className="text-[var(--gold)] py-2">上網找新的預估 ›</a></div>}
        {err && <div role="alert" className="text-[var(--resistance)]">{err}</div>}
        {log && <div>{list.map((e, i) => ({ e, i })).sort((a, b) => b.e.d.localeCompare(a.e.d) || b.i - a.i).map(({ e }) => (
          <div key={e.id} className="py-2 border-t border-line flex flex-wrap items-center gap-2">
            <div className="flex-1 min-w-[180px]"><div className="break-words"><span className="mono text-text-2 mr-2">{mdy(e.d)}</span>{e.src}</div>
              <div className="sub mono mt-0.5">{[...Object.entries(e.eps).sort().map(([y, v]) => `${y} EPS ${num(v, 2)}`), ...(e.tp == null ? [] : [`目標價 ${price(e.tp)}`])].join("・")}</div></div>
            {del === e.id ? <><button className="btn h-10 !text-[var(--resistance)]" onClick={() => { try { es.remove(e.id); setErr(""); if (form?.edit?.id === e.id) setForm(null); } catch (x) { setErr((x as Error).message); } setDel(null); }}>確定刪除</button><button className="btn h-10" onClick={() => setDel(null)}>取消</button></>
              : <><button className="btn h-10" onClick={() => setForm({ edit: e })}>修改</button><button className="btn h-10" onClick={() => setDel(e.id)}>刪除</button></>}
          </div>
        ))}</div>}
      </div>
    </div>
  );
}

function Src({ v, px, quarters }: { v: SrcView; px: number; quarters: { q: string; eps: number | null }[] }) {
  const age = Math.round((Date.parse(today()) - Date.parse(v.d)) / 864e5);
  const up = v.tp ? upside(px, v.tp.v) : null;
  return (
    <section className="rounded-xl border border-line px-3.5 py-3 min-w-0">
      <div className="flex items-baseline gap-2"><b className="font-semibold min-w-0 break-words">{v.src}</b><span className="sub ml-auto whitespace-nowrap">{mdy(v.d)}{age > STALE ? `，已 ${age} 天沒更新` : ""}</span></div>
      {v.tp && <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5"><span className="text-text-2">目標價</span><span className="mono text-lg">{price(v.tp.v)}</span><RevTag rev={v.tp.rev} tp />{up != null && <span className="ml-auto whitespace-nowrap">比現價{up >= 0 ? "高" : "低"} <span className="mono">{Math.abs(up).toFixed(1)}%</span></span>}</div>}
      {v.eps.map(({ y, x }) => {
        const pe = fwdPe(px, x.v), act = actualEps(quarters, y);
        return (
          <div key={y} className="mt-2 pt-2 border-t border-line">
            <div className="flex flex-wrap items-baseline gap-x-2.5"><span className="text-text-2"><span className="mono">{y}</span> EPS</span><span className="mono text-lg">{num(x.v, 2)}</span><RevTag rev={x.rev} />{act == null && <span className="ml-auto whitespace-nowrap">{x.v <= 0 ? "預估虧損" : pe == null ? "" : <>預估本益比 <span className="mono">{pe.toFixed(1)}</span></>}</span>}</div>
            {act != null && <div className="mt-1">實際 <span className="mono">{num(act, 2)}</span>（四季合計），{act === x.v ? "跟預估一樣" : <span className={cls(act - x.v)}>比預估{act > x.v ? "好" : "差"} <span className="mono">{x.v > 0 ? pct((act / x.v - 1) * 100) : `${num(Math.abs(act - x.v), 2)} 元`}</span></span>}</div>}
          </div>
        );
      })}
    </section>
  );
}
