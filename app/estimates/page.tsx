"use client";
// 法人預估總覽：手動記過的每一檔，最新上下修與離目標價多遠；備份與匯入。資料只存在這台裝置（components/estimates/store.ts）
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import StockPicker, { NAME } from "@/components/StockPicker";
import Help from "@/components/Help";
import { useScan } from "@/components/hooks";
import { num, price } from "@/components/fmt";
import { fwdPe, upside, viewOf } from "@/lib/estimates";
import { useEstimates } from "@/components/estimates/store";
import { mdy, RevTag } from "@/components/estimates/ui";

export default function Page() {
  const router = useRouter();
  const es = useEstimates();
  const { data: scan } = useScan();
  const px = useMemo(() => new Map((scan?.rows ?? []).map((r) => [r.c, r.price || r.prev])), [scan]);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { ests, backupAt, changedAt } = es.data;
  // 每檔顯示最近更新的來源
  const rows = useMemo(() => [...new Set(ests.map((e) => e.c))].map((c) => { const v = viewOf(ests, c); return { c, v: v[0], more: v.length - 1 }; }).sort((a, b) => b.v.d.localeCompare(a.v.d)), [ests]);
  const stale = ests.length > 0 && changedAt > backupAt;
  const guard = (f: () => void) => { try { f(); } catch (e) { setMsg({ t: (e as Error).message, bad: true }); } };

  return (
    <div className="grid gap-3 grid-cols-[minmax(0,1fr)] pb-8">
      <div className="flex items-center px-1"><h1 className="text-[18px] font-bold">法人預估</h1><Help>你手動記下的 EPS 預估與目標價，只存在這台裝置的瀏覽器，沒有上傳。每檔列出最近更新的來源，上修、下修只跟同一來源的上一次紀錄比。</Help></div>
      {es.broken && <div role="alert" className="card px-4 py-3 text-[13px] text-[var(--resistance)] leading-relaxed">這台裝置上的預估紀錄讀不出來。原始資料還在，沒有被覆蓋。<button className="btn ml-2" onClick={() => guard(es.backup)}>下載原始資料</button></div>}
      {msg && <div role="status" className={`card px-4 py-2.5 text-[13px] ${msg.bad ? "text-[var(--resistance)]" : ""}`}>{msg.t}</div>}
      <div className="card px-4 py-3 text-[13px]"><div className="sub mb-1.5">選一檔股票，到個股頁的「法人預估」記錄</div><StockPicker onPick={(c) => router.push(`/stock/${c}#estimates`)} placeholder="輸入代號或名稱" /></div>
      {!rows.length ? !es.broken && <div className="card px-5 py-8 text-[13px] text-text-2 leading-relaxed">還沒有記過預估。看到新的 EPS 預估或目標價就記下來，第二次起會自動算出上修或下修。</div>
        : <div className="card overflow-hidden">{rows.map(({ c, v, more }) => {
          const p = px.get(c) ?? 0, up = v.tp ? upside(p, v.tp.v) : null;
          return (
            <Link key={c} href={`/stock/${c}#estimates`} className="block px-4 py-3 border-b border-line last:border-0 hover:bg-panel-2/60 text-[13px]">
              <div className="flex items-baseline gap-2"><span className="text-[15px]">{NAME.get(c) ?? c}</span><span className="sub mono">{c}</span><span className="ml-auto sub">現價 <span className="mono">{p ? price(p) : "—"}</span></span></div>
              {v.tp && <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5"><span className="text-text-2">目標價</span><span className="mono">{price(v.tp.v)}</span><RevTag rev={v.tp.rev} tp />{up != null && <span className="ml-auto whitespace-nowrap">比現價{up >= 0 ? "高" : "低"} <span className="mono">{Math.abs(up).toFixed(1)}%</span></span>}</div>}
              {v.eps.slice(-2).map(({ y, x }) => { const pe = fwdPe(p, x.v); return <div key={y} className="mt-1.5 flex flex-wrap items-baseline gap-x-2.5"><span className="text-text-2"><span className="mono">{y}</span> EPS</span><span className="mono">{num(x.v, 2)}</span><RevTag rev={x.rev} />{pe != null && <span className="ml-auto whitespace-nowrap">預估本益比 <span className="mono">{pe.toFixed(1)}</span></span>}</div>; })}
              <div className="sub mt-1.5 break-words">{v.src}・{mdy(v.d)}{more > 0 ? `，另有 ${more} 個來源` : ""}</div>
            </Link>
          );
        })}</div>}
      <div className="card px-4 py-3 text-[13px] leading-relaxed flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-full sm:min-w-[200px]"><b className="font-semibold">紀錄只在這台裝置</b><div className="sub">清除瀏覽器資料或換手機就會不見，請定期下載備份。{backupAt ? `上次備份 ${new Date(backupAt + 8 * 3600e3).toISOString().slice(0, 10).replaceAll("-", "/")}${stale ? "，之後有新的變更" : ""}。` : stale ? "還沒有備份過。" : ""}</div></div>
        <button className={`btn h-10 ${stale ? "on" : ""}`} disabled={!ests.length} onClick={() => guard(es.backup)}>下載備份</button>
        <button className="btn h-10" disabled={es.broken} onClick={() => file.current?.click()}>匯入備份</button>
        <input ref={file} type="file" accept="application/json,.json" hidden aria-label="選擇備份檔" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          const raw = await f.text();
          try { const n = es.restore(raw); setMsg({ t: n ? `已匯入 ${n} 筆預估。` : "備份裡的預估這台都已經有了。" }); }
          catch (er) { setMsg({ t: `匯入失敗，沒有更動任何紀錄。${er instanceof SyntaxError ? "檔案不是備份檔。" : (er as Error).message}`, bad: true }); }
        }} />
      </div>
    </div>
  );
}
