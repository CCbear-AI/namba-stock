"use client";
// 技術指標選單：搜尋、分類、開關、改參數、一鍵套用「量價四步」
import { useMemo, useState } from "react";
import { CATS, INDICATORS, IND, FOUR_STEP, type IndSetting } from "@/lib/indicators";
import { indicatorNote } from "@/lib/indicatorNotes";
import Help from "@/components/Help";

export const MAX_SUB = 4;

export default function IndicatorMenu({ value, onChange, onClose }: { value: IndSetting[]; onChange: (v: IndSetting[]) => void; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [edit, setEdit] = useState<string | null>(null);
  // 按「預設值」時加一，讓參數框重新掛載、顯示預設數字（輸入框是非受控的）
  const [resetN, setResetN] = useState(0);
  const on = new Map(value.map((v) => [v.id, v]));
  const subCount = value.filter((v) => !IND[v.id]?.overlay).length;

  const hits = useMemo(() => {
    const s = q.trim().toLowerCase();
    return s ? INDICATORS.filter((x) => `${x.name}${x.abbr}${x.desc}${indicatorNote(x.id).tags.join("")}`.toLowerCase().includes(s)) : null;
  }, [q]);

  const toggle = (id: string) => {
    if (on.has(id)) onChange(value.filter((v) => v.id !== id));
    else {
      const ind = IND[id];
      if (!ind.overlay && subCount >= MAX_SUB) return;
      onChange([...value, { id, params: [...ind.params] }]);
    }
  };
  const setParams = (id: string, params: number[]) => onChange(value.map((v) => (v.id === id ? { ...v, params } : v)));

  const row = (id: string) => {
    const ind = IND[id];
    const cur = on.get(id);
    const note = indicatorNote(id);
    const full = !cur && !ind.overlay && subCount >= MAX_SUB;
    return (
      <div key={id} className="px-3 py-2 rounded-lg hover:bg-panel-2">
        <div className="flex items-center gap-2">
          <div className="flex-1 min-w-0">
            <div className="text-[13px]">{ind.name} <span className="mono text-text-2">{ind.abbr}{(cur?.params ?? ind.params).length ? `(${(cur?.params ?? ind.params).filter((v, i) => ind.optional == null || i < ind.optional || v > 0).join(", ")})` : ""}</span></div>
            <div className="sub truncate">{ind.overlay ? "疊圖" : "副圖"} · {ind.desc}</div>
            {note.tags.length > 0 && (
              <div className="sub mt-1 leading-relaxed">
                {note.tags.map((t) => <span key={t} className={`mr-1.5 ${t === "強勢≠該賣" ? "chip" : "inline-block px-2 rounded-md border border-line whitespace-nowrap"}`}>{t}</span>)}
                {note.text}
              </div>
            )}
          </div>
          {cur && ind.params.length > 0 && <button className="text-text-2 hover:text-text px-1" title="改參數" aria-label="改參數" onClick={() => setEdit(edit === id ? null : id)}>⚙</button>}
          <button
            role="switch" aria-checked={!!cur} aria-label={`${ind.name} ${ind.abbr} ${cur ? "已開啟" : "已關閉"}`} disabled={full}
            title={full ? `副圖最多 ${MAX_SUB} 個，先關掉一個` : undefined}
            onClick={() => toggle(id)}
            className={`w-9 h-5 rounded-full relative transition ${cur ? "bg-[var(--gold)]" : "bg-[#3a3f47]"} ${full ? "opacity-40" : ""}`}
          ><span className={`absolute top-0.5 w-4 h-4 rounded-full bg-[#111] transition-all ${cur ? "left-[18px]" : "left-0.5"}`} /></button>
        </div>
        {edit === id && cur && (
          <div className="flex flex-wrap items-end gap-2 mt-2">
            {ind.params.map((_, i) => {
              // 舊的設定參數可能比較少（例如均線原本只有 3 條）→ 不足的用預設值補
              const ps = ind.params.map((x, k) => cur.params[k] ?? x);
              const opt = ind.optional != null && i >= ind.optional;
              const v = ps[i];
              const input = (
                <input key={`${i}:${resetN}`} type="number" step="any" defaultValue={opt && !v ? "" : v} placeholder={opt ? "不填" : undefined}
                  aria-label={ind.labels?.[i] ?? (opt ? `第 ${i + 1} 個（可不填）` : undefined)} className="w-20 bg-panel-2 border border-line rounded px-2 py-1 mono text-[12px]"
                  onChange={(e) => {
                    const raw = e.target.value.trim(), n = Number(raw), p = [...ps];
                    if (opt && (raw === "" || n === 0)) p[i] = 0; else if (Number.isFinite(n) && n > 0) p[i] = n; else return;
                    setParams(id, p);
                  }} />
              );
              return ind.labels?.[i] ? <label key={i} className="flex flex-col gap-0.5 text-[11px] text-text-2">{ind.labels[i]}{input}</label> : input;
            })}
            <button className="btn !py-0.5 text-[12px]" onClick={() => { setParams(id, [...ind.params]); setResetN((n) => n + 1); }}>預設值</button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="absolute right-3 top-12 z-20 w-[380px] max-w-[calc(100%-1.5rem)] max-h-[70vh] flex flex-col rounded-xl border border-line bg-[#101215]/98 backdrop-blur shadow-2xl">
      <div className="flex items-center px-4 pt-3 pb-2 font-semibold">技術指標
        <Help label="實測標示說明">
          標示來自 5 年日 K 實測（預設參數、隔天開盤買、抱 20 天，跟同一天其他股票的平均比）。
          落後：出買訊時，波段漲幅通常已走掉 45% 以上。無效：買賣訊號之後的表現跟平均分不出差別。
          強勢≠該賣：高檔賣訊之後反而較強。只看波動：能看之後波動大不大，不能判斷漲跌。沒標示不代表買訊有效；分 K 沒有測。
        </Help>
        <button className="ml-auto text-text-2 hover:text-text" aria-label="關閉" onClick={onClose}>✕</button></div>
      <div className="px-3"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜尋指標：RSI、乖離、布林、雲…" className="w-full bg-panel-2 border border-line rounded-lg px-3 py-1.5 text-[13px] outline-none focus:border-[var(--gold)]" /></div>
      <div className="scroll-y flex-1 px-1 py-2">
        {!hits && (
          <div className="mx-2 mb-2 rounded-lg border border-line p-3 flex items-center gap-3">
            <div className="flex-1">
              <div className="font-semibold text-[13px]">量價四步 <span className="mono text-text-2">RVOL · ER · ABS · POC</span></div>
              <div className="sub mt-1">今天熱不熱（RVOL）→ 量有沒有換成推進（推進效率）→ 爆量卡在哪（吸收候選）→ 成交最密集在哪（POC）</div>
            </div>
            <button className="btn gold" onClick={() => onChange(FOUR_STEP.map((x) => ({ ...x, params: [...x.params] })))}>一鍵套用</button>
          </div>
        )}
        {hits ? hits.map((x) => row(x.id)) : (
          <>
            <div className="px-3 pt-1 pb-1 sub flex">已啟用 {value.length}<span className="ml-auto">副圖 {subCount}／{MAX_SUB}</span></div>
            {value.map((v) => row(v.id))}
            {CATS.map((c) => {
              const list = INDICATORS.filter((x) => x.cat === c);
              return (
                <div key={c}>
                  <button className="w-full flex items-center px-3 py-2 text-[13px] font-semibold hover:text-[var(--gold-2)]" onClick={() => setOpen({ ...open, [c]: !open[c] })}>
                    {c} <span className="sub ml-2">{list.length}</span><span className="ml-auto text-text-2">{open[c] ? "▾" : "▸"}</span>
                  </button>
                  {open[c] && list.map((x) => row(x.id))}
                </div>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}
