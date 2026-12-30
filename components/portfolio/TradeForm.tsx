"use client";
// 記一筆：買進、賣出、現金股利、配股／減資
import { useState } from "react";
import StockPicker, { NAME } from "@/components/StockPicker";
import { num, price } from "@/components/fmt";
import { buildBook, calcFee, calcTax, checkTrade, isEtf, type Trade, type TradeKind } from "@/lib/portfolio";
import { today, type Portfolio } from "./store";
import { Field, INPUT } from "./ui";

export const KIND: Record<TradeKind, string> = { buy: "買進", sell: "賣出", div: "現金股利", stk: "配股／減資" };
const toNum = (s: string) => (s.trim() === "" ? NaN : Number(s.replace(/,/g, "")));

export default function TradeForm({ pf, edit, code, kind, priceOf, onDone }: { pf: Portfolio; edit?: Trade; code?: string; kind?: TradeKind; priceOf: (c: string) => number; onDone: (msg?: string) => void }) {
  const [t, setT] = useState<TradeKind>(edit?.t ?? kind ?? "buy");
  const [c, setC] = useState(edit?.c ?? code ?? "");
  const [d, setD] = useState(edit?.d ?? today());
  const lots = !!edit && edit.q !== 0 && edit.q % 1000 === 0;
  const [unit, setUnit] = useState<1 | 1000>((edit ? lots : kind !== "stk") ? 1000 : 1);
  const [q, setQ] = useState(edit && edit.q ? String(lots ? edit.q / 1000 : edit.q) : "");
  const [p, setP] = useState(edit ? String(edit.p) : "");
  const [fee, setFee] = useState(edit ? String(edit.fee) : "");
  const [tax, setTax] = useState(edit ? String(edit.tax) : "");
  const [day, setDay] = useState(false);
  const [stop, setStop] = useState("");
  const [note, setNote] = useState(edit?.note ?? "");
  const [err, setErr] = useState("");

  const trade = t === "buy" || t === "sell";
  const live = c ? priceOf(c) : 0;
  const pos = pf.book.positions.find((x) => x.c === c);
  const qty = t === "div" ? 0 : Math.round(toNum(q) * unit * 1e6) / 1e6;
  const px = t === "stk" ? 0 : toNum(p);
  const amt = trade && qty > 0 && px > 0 ? qty * px : 0;
  const autoFee = calcFee(amt, pf.data.set), autoTax = t === "sell" ? calcTax(amt, c, day) : 0;
  const f = trade ? (fee.trim() === "" ? autoFee : toNum(fee)) : 0, x = t === "sell" ? (tax.trim() === "" ? autoTax : toNum(tax)) : 0;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const n: Trade = { id: edit?.id ?? crypto.randomUUID(), d, c, t, q: qty, p: px, fee: f, tax: x, ...(note.trim() ? { note: note.trim() } : {}) };
    if (!c) return setErr("請先選股票");
    const bad = checkTrade(n);
    if (bad) return setErr(bad);
    if (d > today()) return setErr("日期不能是未來");
    // 先試算：這筆放進去後不能出現新的對不起來的紀錄
    const list = pf.data.trades;
    const prob = buildBook(edit ? list.map((y) => (y.id === n.id ? n : y)) : [...list, n]).problems.find((y) => y.id === n.id || !pf.book.problems.some((z) => z.id === y.id));
    if (prob) return setErr(prob.id === n.id ? prob.msg : `這樣改會讓其他紀錄對不起來：${prob.msg}`);
    const s = t === "buy" ? toNum(stop) : NaN;
    if (t === "buy" && stop.trim() && !(s > 0 && s < px)) return setErr("停損價要低於買進價");
    try { pf.save(n, s > 0 ? s : undefined); } catch (er) { return setErr((er as Error).message); }
    onDone(`已${edit ? "更新" : "記下"}：${KIND[t]} ${c} ${NAME.get(c) ?? ""}`);
  };

  return (
    <form onSubmit={submit} className="card p-4 grid grid-cols-1 gap-3.5 min-w-0" onChange={() => setErr("")}>
      <div className="flex items-center"><h2 className="serif text-[16px] font-semibold">{edit ? "修改紀錄" : "記一筆"}</h2><button type="button" aria-label="關閉" className="ml-auto w-10 h-10 -my-2 -mr-2 text-text-2 hover:text-text" onClick={() => onDone()}>✕</button></div>
      <div className="grid grid-cols-4 gap-1.5">{(Object.keys(KIND) as TradeKind[]).map((k) => <button type="button" key={k} aria-pressed={t === k} className={`btn justify-center !px-1 h-10 ${t === k ? "on" : ""}`} onClick={() => { setT(k); setUnit(k === "stk" ? 1 : 1000); setErr(""); setP(""); setFee(""); setTax(""); }}>{KIND[k]}</button>)}</div>

      <div>
        <div className="sub mb-1">股票</div>
        {c ? <button type="button" className={`${INPUT} text-left flex items-center gap-2`} onClick={() => setC("")}><span className="text-text-2">{c}</span><span>{NAME.get(c) ?? ""}</span><span className="sub ml-auto">更換</span></button>
          : <StockPicker free autoFocus={!edit} onPick={setC} placeholder="輸入代號或名稱（ETF 可直接打代號）" />}
        {!c && t !== "buy" && pf.book.positions.length > 0 && <div className="flex flex-wrap gap-1.5 mt-2">{pf.book.positions.map((y) => <button type="button" key={y.c} className="btn" onClick={() => setC(y.c)}>{y.c} {NAME.get(y.c) ?? ""}</button>)}</div>}
      </div>

      <div className="grid grid-cols-2 gap-3">
        <Field label={t === "div" ? "入帳日期" : t === "stk" ? "生效日期" : "成交日期"}><input type="date" required value={d} max={today()} onChange={(e) => setD(e.target.value)} className={INPUT} /></Field>
        {t === "div" ? <Field label="實際收到的總金額（元）"><input inputMode="decimal" value={p} onChange={(e) => setP(e.target.value)} className={`${INPUT} text-right`} /></Field>
          : trade ? <Field label="成交價（每股）"><input inputMode="decimal" value={p} onChange={(e) => setP(e.target.value)} className={`${INPUT} text-right`} /></Field> : null}
        {t !== "div" && <div className="col-span-2">
          <div className="sub mb-1">{t === "stk" ? "增減的股數（減資填負數）" : "數量"}{pos && t === "sell" && `　目前 ${num(pos.q)} 股`}</div>
          <div className="flex gap-2 items-center">
            <input aria-label="數量" inputMode={t === "stk" ? "text" : "decimal"} value={q} onChange={(e) => setQ(e.target.value)} className={`${INPUT} text-right`} />
            <div className="seg shrink-0">{([[1000, "張"], [1, "股"]] as const).map(([k, l]) => <button type="button" key={k} aria-pressed={unit === k} className={unit === k ? "on" : ""} onClick={() => setUnit(k)}>{l}</button>)}</div>
            {t === "sell" && pos && <button type="button" className="btn h-10" onClick={() => { setUnit(1); setQ(String(pos.q)); setErr(""); }}>全部</button>}
          </div>
        </div>}
      </div>
      {trade && live > 0 && <button type="button" className="sub text-left -mt-2 py-1 !text-[var(--gold-2)]" onClick={() => { setP(String(live)); setErr(""); }}>帶入目前股價 <span className="mono">{price(live)}</span></button>}

      {trade && <div className="grid grid-cols-2 gap-3">
        <Field label="手續費（空白＝自動）"><input inputMode="numeric" value={fee} placeholder={amt ? num(autoFee) : "自動"} onChange={(e) => setFee(e.target.value)} className={`${INPUT} text-right`} /></Field>
        {t === "sell" ? <Field label="證交稅（空白＝自動）"><input inputMode="numeric" value={tax} placeholder={amt ? num(autoTax) : "自動"} onChange={(e) => setTax(e.target.value)} className={`${INPUT} text-right`} /></Field>
          : <Field label="停損價（可不填）"><input inputMode="decimal" value={stop} onChange={(e) => setStop(e.target.value)} placeholder={pf.data.stops[c] ? String(pf.data.stops[c]) : ""} className={`${INPUT} text-right`} /></Field>}
      </div>}
      {t === "sell" && c && !isEtf(c) && tax.trim() === "" && <label className="flex items-center gap-2 text-[13px] min-h-10"><input type="checkbox" className="w-5 h-5 accent-[var(--gold)]" checked={day} onChange={(e) => setDay(e.target.checked)} />這筆是當沖（證交稅 0.15%）</label>}
      <Field label="備註（可不填）"><input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} placeholder={t === "buy" ? "為什麼買、打算怎麼出場" : ""} className={`${INPUT} !font-sans`} /></Field>
      {amt > 0 && Number.isFinite(f + x) && <div className="flex text-[13px]"><span className="text-text-2">{t === "buy" ? "總共付出" : "實際拿回"}</span><span className="mono ml-auto">{num(Math.round(t === "buy" ? amt + f : amt - f - x))} 元</span></div>}
      {err && <div role="alert" className="text-[13px] text-[var(--resistance)]">{err}</div>}
      <button className="btn gold justify-center h-11">{edit ? "儲存修改" : "記下這筆"}</button>
    </form>
  );
}
