"use client";
// 風險：集中度、停損曝險、一起漲跌的持股、部位大小試算
import { useMemo, useState } from "react";
import StockPicker, { NAME } from "@/components/StockPicker";
import Help from "@/components/Help";
import { usePoll } from "@/components/hooks";
import { num, pct, price } from "@/components/fmt";
import { industryGroup } from "@/lib/industries";
import { corr, isEtf, netSell, returns, sizeFor } from "@/lib/portfolio";
import type { Portfolio } from "./store";
import { Field, INPUT, Money, NumInput, share, Stat } from "./ui";

export type Held = { c: string; n: string; ind: string; q: number; cost: number; avg: number; start: string; realized: number; px: number; prev: number; mv: number; net: number; pnl: number; stop: number };

function Bars({ rows, limit }: { rows: { k: string; v: number; sub?: string; over: boolean }[]; limit?: number }) {
  return (
    <div className="grid gap-2.5">
      {rows.map((r) => (
        <div key={r.k}>
          <div className="flex items-baseline gap-2 text-[13px]"><span>{r.k}</span>{r.sub && <span className="sub truncate">{r.sub}</span>}<span className={`mono ml-auto ${r.over ? "text-[var(--gold-2)] font-semibold" : ""}`}>{r.over ? "偏高 " : ""}{share(r.v)}</span></div>
          <div className="relative h-2 mt-1 rounded-full bg-panel-2 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${Math.min(100, r.v * 100)}%`, background: r.over ? "var(--gold)" : "#59616d" }} />{limit != null && limit < 100 && <i className="absolute inset-y-0 w-px bg-text-2" style={{ left: `${limit}%` }} />}</div>
        </div>
      ))}
    </div>
  );
}

export default function Risk({ pf, held, priceOf, guard }: { pf: Portfolio; held: Held[]; priceOf: (c: string) => number; guard: (f: () => void) => void }) {
  const s = pf.data.set;
  const priced = held.filter((h) => h.px > 0);
  const mv = priced.reduce((a, h) => a + h.mv, 0);
  // 總資金沒填、或填得比持股市值還小時，用持股市值當分母
  const base = Math.max(s.capital, mv), full = s.capital >= mv && s.capital > 0;
  const of = full ? "總資金" : "持股市值";
  const inds = useMemo(() => {
    const m = new Map<string, { v: number; names: string[] }>();
    for (const h of priced) { const k = isEtf(h.c) ? "ETF" : h.ind || "未分類"; const x = m.get(k) ?? { v: 0, names: [] }; x.v += h.mv; x.names.push(h.n); m.set(k, x); }
    return [...m].map(([k, x]) => ({ k, v: base ? x.v / base : 0, sub: x.names.join("、"), over: k !== "ETF" && k !== "未分類" && x.v / base > s.maxInd / 100 })).sort((a, b) => b.v - a.v);
  }, [priced, base, s.maxInd]);
  const elec = base ? priced.filter((h) => !isEtf(h.c) && h.ind && industryGroup(h.ind) === "電子").reduce((a, h) => a + h.mv, 0) / base : 0;
  const ones = [...priced].sort((a, b) => b.mv - a.mv).map((h) => ({ k: `${h.c} ${h.n}`, v: h.mv / base, over: !isEtf(h.c) && h.mv / base > s.maxOne / 100 }));

  const stops = priced.filter((h) => h.stop > 0), noStop = priced.filter((h) => !h.stop);
  const broke = stops.filter((h) => h.px <= h.stop);
  const atRisk = stops.reduce((a, h) => a + Math.max(0, h.net - netSell(h.c, h.q, h.stop, s)), 0);

  const codes = priced.map((h) => h.c).sort().slice(0, 60);
  const { data: hist, src } = usePoll<{ dates: string[]; c: Record<string, (number | null)[]> }>(codes.length ? `/api/closes?adj=1&n=120&codes=${codes.join(",")}` : null);
  const joint = useMemo(() => {
    if (!hist?.c || !src) return null;
    const R = new Map(priced.filter((h) => hist.c[h.c]).map((h) => [h.c, returns(hist.c[h.c])]));
    const use = priced.filter((h) => R.has(h.c));
    const pairs: { a: Held; b: Held; r: number }[] = [];
    use.forEach((a, i) => use.slice(i + 1).forEach((b) => { const r = corr(R.get(a.c)!, R.get(b.c)!); if (r != null) pairs.push({ a, b, r }); }));
    pairs.sort((x, y) => y.r - x.r);
    // 以現在的持股回推：每天整體會賺賠多少
    const days = hist.dates.slice(1).map((d, i) => ({ d, v: use.reduce((a, h) => a + h.mv * (R.get(h.c)![i] ?? 0), 0) }));
    const worst = days.reduce<{ d: string; v: number } | null>((m, x) => (!m || x.v < m.v ? x : m), null);
    return { pairs, worst, n: days.length, miss: priced.filter((h) => !R.has(h.c)) };
  }, [hist, src, priced]);

  return (
    <div className="grid gap-3 lg:grid-cols-2 grid-cols-[minmax(0,1fr)]">
      <div className="card self-start pb-4">
        <div className="card-h"><span>碰到停損會賠多少<Help>每檔從現價跌到停損價，扣掉賣出的手續費與稅後會少多少，全部加起來。跳空跌過停損價時會賠更多。</Help></span></div>
        <div className="grid grid-cols-2 gap-px bg-line border-y border-line mb-3">
          <Stat label="全部停損的損失" note={stops.length && base ? `${of}的 ${share(atRisk / base)}` : "還沒有持股設停損"}>{stops.length ? <Money v={-atRisk} /> : "—"}</Stat>
          <Stat label="沒設停損" note={noStop.length ? "沒算進左邊的損失" : ""}>{noStop.length} 檔</Stat>
        </div>
        <div className="px-4 grid gap-1 text-[13px] leading-relaxed">
          {broke.length > 0 && <div className="text-[var(--resistance)]">已到或跌破停損價：{broke.map((h) => `${h.n}（停損 ${price(h.stop)}、現價 ${price(h.px)}）`).join("、")}</div>}
          {noStop.length > 0 && <div className="text-text-2">還沒設：{noStop.map((h) => h.n).join("、")}。到「持股」分頁點那一檔就能設。</div>}
          {!priced.length && <div className="text-text-2">記下買進後，這裡會算出風險。</div>}
        </div>
      </div>

      <Sizer pf={pf} base={base} full={full} priceOf={priceOf} heldMv={(c) => priced.find((h) => h.c === c)?.mv ?? 0} />

      {priced.length > 0 && <div className="card self-start pb-4">
        <div className="card-h"><span>族群集中度<Help>各官方產業別的市值佔比，直線是你設的上限。ETF 本身就是一籃子股票，所以不列入警示。</Help></span><span className="sub">佔{of}</span></div>
        <div className="px-4"><Bars rows={inds} limit={s.maxInd} />{elec > 0 && <div className="sub mt-3">半導體、電子零組件等電子類股合計 <span className="mono">{share(elec)}</span></div>}</div>
      </div>}
      {priced.length > 0 && <div className="card self-start pb-4">
        <div className="card-h">單一持股佔比<span className="sub">佔{of}</span></div>
        <div className="px-4"><Bars rows={ones} limit={s.maxOne} /></div>
      </div>}

      {priced.length > 0 && <div className="card self-start pb-4">
        <div className="card-h"><span>一起漲跌的持股<Help>近 120 個交易日每天漲跌幅的相關係數（已還原除權息）：1 是完全同步，0 是沒有關係。0.7 以上時，兩檔的分散效果很有限，風險上接近同一筆。</Help></span></div>
        <div className="px-4 text-[13px]">
          {!joint ? <div className="loading py-3">計算中…</div> : <>
            {joint.pairs.slice(0, 5).map((x) => <div key={x.a.c + x.b.c} className="flex py-1.5 border-b border-line last:border-0"><span>{x.a.n}、{x.b.n}</span><span className={`mono ml-auto ${x.r >= 0.7 ? "text-[var(--gold-2)] font-semibold" : ""}`}>{x.r >= 0.7 ? "高度同步 " : ""}{x.r.toFixed(2)}</span></div>)}
            {!joint.pairs.length && <div className="text-text-2 py-1">至少要有兩檔有足夠歷史股價的持股才能比較。</div>}
            {joint.worst && joint.worst.v < 0 && <div className="mt-3 leading-relaxed">如果過去 {joint.n} 個交易日都抱著現在的持股，最差的一天是 <span className="mono">{joint.worst.d.slice(5).replace("-", "/")}</span>，會賠 <Money v={joint.worst.v} />（持股市值的 {share(-joint.worst.v / mv)}）。未來可能更差。</div>}
            {joint.miss.length > 0 && <div className="sub mt-2">沒有歷史股價、沒算進來：{joint.miss.map((h) => h.n).join("、")}</div>}
          </>}
        </div>
      </div>}

      <div className="card self-start p-4">
        <div className="serif text-[14px] font-semibold mb-3">資金與上限</div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2"><Field label="總資金（股票＋現金，元）" hint={s.capital > 0 && !full ? "填的金額比持股市值小，先用持股市值計算。" : "填了之後，佔比會連現金一起算。"}><NumInput blank label="總資金" value={s.capital} onSave={(v) => guard(() => pf.setSettings({ capital: v }))} /></Field></div>
          <Field label="單筆最多賠（%）"><NumInput label="單筆最多賠" min={0.1} max={100} value={s.riskPct} onSave={(v) => guard(() => pf.setSettings({ riskPct: v }))} /></Field>
          <Field label="單一持股上限（%）"><NumInput label="單一持股上限" min={1} max={100} value={s.maxOne} onSave={(v) => guard(() => pf.setSettings({ maxOne: v }))} /></Field>
          <Field label="單一族群上限（%）"><NumInput label="單一族群上限" min={1} max={100} value={s.maxInd} onSave={(v) => guard(() => pf.setSettings({ maxInd: v }))} /></Field>
          <Field label="手續費折數（6 折填 0.6）"><NumInput label="手續費折數" min={0} max={1} value={s.disc} onSave={(v) => guard(() => pf.setSettings({ disc: v }))} /></Field>
          <Field label="最低手續費（元）"><NumInput label="最低手續費" min={0} max={1000} value={s.min} onSave={(v) => guard(() => pf.setSettings({ min: v }))} /></Field>
        </div>
        <p className="sub mt-3 leading-relaxed">1%、20%、40% 是常見的起始值，不是回測出來的最佳值，請依自己的情況調整。</p>
      </div>
    </div>
  );
}

function Sizer({ pf, base, full, priceOf, heldMv }: { pf: Portfolio; base: number; full: boolean; priceOf: (c: string) => number; heldMv: (c: string) => number }) {
  const s = pf.data.set;
  const [c, setC] = useState("");
  const [entry, setEntry] = useState(""), [stop, setStop] = useState("");
  const e = Number(entry || priceOf(c)), x = Number(stop);
  // 已經有這檔就扣掉現有部位
  const room = Math.max(0, base * (s.maxOne / 100) - heldMv(c));
  const r = c && base ? sizeFor(c, e, x, base * (s.riskPct / 100), room, s) : null;
  return (
    <div className="card self-start p-4">
      <div className="serif text-[14px] font-semibold mb-3 flex items-center">這筆該買多少<Help>兩個上限取較小的：碰到停損時最多賠總資金的 {s.riskPct}%（含手續費與稅），以及這檔合計不超過總資金的 {s.maxOne}%。</Help></div>
      {!full && <div className="text-[13px] text-text-2 mb-3">{base ? "還沒填總資金，先用持股市值計算，結果會偏小。" : "先在「資金與上限」填總資金，才能試算。"}</div>}
      <div className="grid grid-cols-2 gap-3">
        <div className="col-span-2">{c ? <button type="button" className={`${INPUT} text-left flex items-center gap-2`} onClick={() => { setC(""); setEntry(""); setStop(""); }}><span className="text-text-2">{c}</span><span>{NAME.get(c) ?? ""}</span><span className="sub ml-auto">更換</span></button> : <StockPicker free onPick={setC} placeholder="想買哪一檔" />}</div>
        <Field label="買進價"><input aria-label="買進價" inputMode="decimal" className={`${INPUT} text-right`} value={entry} placeholder={c && priceOf(c) ? String(priceOf(c)) : ""} onChange={(v) => setEntry(v.target.value)} /></Field>
        <Field label="停損價"><input aria-label="停損價" inputMode="decimal" className={`${INPUT} text-right`} value={stop} onChange={(v) => setStop(v.target.value)} /></Field>
      </div>
      {c && x > 0 && e > 0 && x >= e && <div className="text-[13px] text-[var(--resistance)] mt-3">停損價要低於買進價</div>}
      {r && <div className="mt-3 rounded-lg bg-panel-2 px-3 py-2.5 text-[13px] leading-relaxed">
        {r.q ? <>最多買 <b className="mono text-[17px] text-[var(--gold-2)]">{num(r.q)}</b> 股{r.q >= 1000 && `（${Math.floor(r.q / 1000)} 張${r.q % 1000 ? `又 ${r.q % 1000} 股` : ""}）`}，約 <span className="mono">{num(Math.round(r.amt))}</span> 元。停損（{pct((x / e - 1) * 100)}）時約賠 <span className="mono">{num(Math.round(r.loss))}</span> 元。<div className="sub">{r.limit === "risk" ? `受「單筆最多賠 ${s.riskPct}%」限制` : `受「單一持股上限 ${s.maxOne}%」限制`}</div></>
          : room <= 0 ? `這檔已經到單一持股上限 ${s.maxOne}%，不建議再加。` : "照目前的上限，連 1 股都買不了。"}
      </div>}
    </div>
  );
}
