"use client";
import { useState } from "react";
import { cls, num, sign } from "@/components/fmt";

/** 有正負號、紅賺綠賠的金額 */
export const Money = ({ v, className = "" }: { v: number; className?: string }) => <span className={`mono ${cls(Math.round(v))} ${className}`}>{sign(Math.round(v))}{num(Math.round(v))}</span>;
export const share = (v: number, d = 1) => `${(v * 100).toFixed(d)}%`;
export const INPUT = "w-full min-w-0 h-11 bg-panel-2 border border-line rounded-lg px-3 mono text-[15px] outline-none focus:border-[var(--gold)]";

export function Field({ label, children, hint }: { label: React.ReactNode; children: React.ReactNode; hint?: React.ReactNode }) {
  return <label className="block min-w-0"><span className="sub block mb-1">{label}</span>{children}{hint && <span className="sub block mt-1 leading-snug">{hint}</span>}</label>;
}
export function Stat({ label, children, note }: { label: React.ReactNode; children: React.ReactNode; note?: React.ReactNode }) {
  return <div className="bg-panel px-3.5 py-3 min-w-0"><div className="sub">{label}</div><div className="mono text-[19px] leading-7 whitespace-nowrap">{children}</div>{note && <div className="sub leading-snug">{note}</div>}</div>;
}

/** 數字輸入：打字時不動，離開或按 Enter 才存；格式不對就還原 */
export function NumInput({ value, onSave, label, min = 0, max = 1e12, blank = false }: { value: number; onSave: (v: number) => void; label: string; min?: number; max?: number; /** 0 顯示成空白、清空＝0 */ blank?: boolean }) {
  const [txt, setTxt] = useState<string | null>(null);
  const shown = blank && !value ? "" : String(value);
  const done = () => {
    if (txt == null) return;
    const v = txt.trim() === "" ? (blank ? 0 : NaN) : Number(txt.replace(/,/g, ""));
    if (Number.isFinite(v) && ((blank && v === 0) || (v >= min && v <= max)) && v !== value) onSave(v);
    setTxt(null);
  };
  return <input aria-label={label} inputMode="decimal" className={`${INPUT} text-right`} value={txt ?? shown} placeholder={blank ? "未設定" : undefined}
    onChange={(e) => setTxt(e.target.value)} onBlur={done} onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}
