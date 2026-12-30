"use client";
// 記一筆法人預估：來源、日期、兩個年度的 EPS、目標價
import { useState } from "react";
import { checkEst, type Est } from "@/lib/estimates";
import { today } from "@/components/portfolio/store";
import { Field, INPUT } from "@/components/portfolio/ui";
import type { Estimates } from "./store";

const toNum = (s: string) => Number(s.replace(/,/g, ""));

export default function EstForm({ es, code, edit, onDone }: { es: Estimates; code: string; edit?: Est; onDone: () => void }) {
  const mine = es.data.ests;
  // 用過的來源，最近的在前；這檔用過的優先
  const used = [...new Set([...mine].reverse().sort((a, b) => Number(b.c === code) - Number(a.c === code)).map((e) => e.src))].slice(0, 4);
  const [src, setSrc] = useState(edit?.src ?? used[0] ?? "FactSet 中位數");
  const [d, setD] = useState(edit?.d ?? today());
  const years = Object.keys(edit?.eps ?? {}).sort();
  const [y, setY] = useState(Number(years[0] ?? today().slice(0, 4)));
  const [eps, setEps] = useState<Record<string, string>>(Object.fromEntries(Object.entries(edit?.eps ?? {}).map(([k, v]) => [k, String(v)])));
  const [tp, setTp] = useState(edit?.tp == null ? "" : String(edit.tp));
  const [err, setErr] = useState("");
  const now = Number(today().slice(0, 4));

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const e: Est = {
      id: edit?.id ?? crypto.randomUUID(), c: code, d, src: src.trim(),
      eps: Object.fromEntries(Object.entries(eps).filter(([, v]) => v.trim()).map(([k, v]) => [k, toNum(v)])),
      ...(tp.trim() ? { tp: toNum(tp) } : {}),
    };
    const bad = checkEst(e) ?? (d > today() ? "日期不能是未來" : null);
    if (bad) return setErr(bad);
    try { es.save(e); } catch (er) { return setErr((er as Error).message); }
    onDone();
  };

  return (
    <form onSubmit={submit} onChange={() => setErr("")} className="grid gap-3.5 max-w-[560px] rounded-xl border border-line p-3.5 min-w-0">
      <div className="flex items-center font-semibold text-[14px]">{edit ? "修改預估" : "記一筆預估"}<button type="button" aria-label="關閉" className="ml-auto w-10 h-10 -my-2 -mr-2 text-text-2 hover:text-text" onClick={onDone}>✕</button></div>
      <div>
        <Field label="來源（同一來源才會互相比較）"><input value={src} maxLength={30} onChange={(e) => setSrc(e.target.value)} className={`${INPUT} !font-sans`} /></Field>
        {used.length > 1 && <div className="flex flex-wrap gap-1.5 mt-2">{used.map((s) => <button type="button" key={s} aria-pressed={s === src} className={`btn h-10 max-w-full ${s === src ? "on" : ""}`} onClick={() => setSrc(s)}><span className="truncate">{s}</span></button>)}</div>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="預估日期"><input type="date" required value={d} max={today()} onChange={(e) => setD(e.target.value)} className={INPUT} /></Field>
        <Field label="目標價（可不填）"><input inputMode="decimal" value={tp} onChange={(e) => setTp(e.target.value)} className={`${INPUT} text-right`} /></Field>
        {[y, y + 1].map((k) => <Field key={k} label={`${k} 年 EPS（元）`}><input inputMode="decimal" value={eps[k] ?? ""} onChange={(e) => setEps({ ...eps, [k]: e.target.value })} className={`${INPUT} text-right`} /></Field>)}
      </div>
      <div className="flex items-center gap-2 -mt-1 sub"><span>年度</span><button type="button" className="btn h-10" disabled={y <= now - 2} onClick={() => setY(y - 1)}>‹ 往前</button><button type="button" className="btn h-10" disabled={y >= now + 3} onClick={() => setY(y + 1)}>往後 ›</button></div>
      {err && <div role="alert" className="text-[13px] text-[var(--resistance)]">{err}</div>}
      <button className="btn gold justify-center h-11">{edit ? "儲存修改" : "記下這筆"}</button>
    </form>
  );
}
