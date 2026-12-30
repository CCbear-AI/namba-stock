"use client";
// 我的持股：交易記帳、損益、風險與真實勝率。資料只存在這台裝置（見 components/portfolio/store.ts）
import Link from "next/link";
import { Suspense, useCallback, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { usePoll, useScan } from "@/components/hooks";
import { NAME } from "@/components/StockPicker";
import Help from "@/components/Help";
import DispTag from "@/components/DispTag";
import { cls, num, pct, price } from "@/components/fmt";
import { isEtf, netSell, type Trade, type TradeKind } from "@/lib/portfolio";
import { usePortfolio, type Portfolio } from "@/components/portfolio/store";
import TradeForm, { KIND } from "@/components/portfolio/TradeForm";
import Risk, { type Held } from "@/components/portfolio/Risk";
import Perf from "@/components/portfolio/Perf";
import { Money, NumInput, share, Stat } from "@/components/portfolio/ui";

type Tab = "hold" | "risk" | "perf" | "log";
const TABS: [Tab, string][] = [["hold", "持股"], ["risk", "風險"], ["perf", "勝率"], ["log", "紀錄"]];
type Form = { edit?: Trade; code?: string; kind?: TradeKind; key: number };

export default function Page() {
  return <Suspense><PortfolioPage /></Suspense>;
}

function PortfolioPage() {
  const sp = useSearchParams(), router = useRouter();
  const pf = usePortfolio();
  const { data, book } = pf;
  const [tab, setTab] = useState<Tab>("hold");
  const add = sp.get("add")?.toUpperCase();
  const [form, setForm] = useState<Form | null>(add && /^[0-9A-Z]{4,6}$/.test(add) ? { code: add, key: 0 } : null);
  const [msg, setMsg] = useState<{ t: string; bad?: boolean } | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const { data: scan } = useScan();
  const byCode = useMemo(() => new Map((scan?.rows ?? []).map((r) => [r.c, r])), [scan]);
  // 掃描清單沒有的（ETF 等）另外查報價；只送代號，不送股數和成本
  const want = [...new Set([...book.positions.map((p) => p.c), ...(form?.code ? [form.code] : [])])];
  const missing = scan ? want.filter((c) => !byCode.has(c)).sort().slice(0, 30) : [];
  const { data: extra } = usePoll<Record<string, { n: string; price: number; prev: number }>>(missing.length ? `/api/quotes?codes=${missing.join(",")}` : null, 20_000);
  const quote = useCallback((c: string) => { const r = byCode.get(c) ?? extra?.[c]; return r ? { px: r.price || r.prev, prev: r.prev, n: r.n } : null; }, [byCode, extra]);
  const priceOf = useCallback((c: string) => quote(c)?.px ?? 0, [quote]);

  const held = useMemo(() => book.positions.map((p): Held => {
    const q = quote(p.c), px = q?.px ?? 0, net = px ? netSell(p.c, p.q, px, data.set) : 0;
    return { c: p.c, n: NAME.get(p.c) ?? q?.n ?? p.c, ind: isEtf(p.c) ? "ETF" : byCode.get(p.c)?.ind ?? "", q: p.q, cost: p.cost, avg: p.avg, start: p.start, realized: p.realized, px, prev: q?.prev ?? 0, mv: p.q * px, net, pnl: px ? net - p.cost : 0, stop: data.stops[p.c] ?? 0 };
  }).sort((a, b) => b.mv - a.mv), [book, quote, byCode, data]);

  const priced = held.filter((h) => h.px > 0);
  const mv = priced.reduce((a, h) => a + h.mv, 0), cost = priced.reduce((a, h) => a + h.cost, 0), pnl = priced.reduce((a, h) => a + h.pnl, 0);
  const day = priced.reduce((a, h) => a + (h.prev ? h.q * (h.px - h.prev) : 0), 0);

  const guard = (f: () => void) => { try { f(); setMsg(null); } catch (e) { setMsg({ t: (e as Error).message, bad: true }); } };
  const openForm = (f: Omit<Form, "key">) => { setMsg(null); setForm({ ...f, key: Date.now() }); top.current?.scrollIntoView({ block: "start" }); };
  const closeForm = (t?: string) => { setForm(null); if (t) setMsg({ t }); if (add) router.replace("/portfolio", { scroll: false }); };
  const nTrades = data.trades.length;
  const stale = nTrades > 0 && data.changedAt > data.backupAt;

  return (
    <div className="grid gap-3 grid-cols-[minmax(0,1fr)] pb-8">
      <div ref={top} className="flex items-center gap-2 px-1 scroll-mt-28">
        <h1 className="text-[18px] font-bold">我的持股</h1>
        <Help>交易紀錄只存在這台裝置的瀏覽器，沒有上傳。查股價時只送出股票代號，不含股數、成本或損益。</Help>
        <button className="btn gold ml-auto h-10" disabled={pf.broken} onClick={() => openForm({})}>＋ 記一筆</button>
      </div>
      {pf.broken && <div role="alert" className="card px-4 py-3 text-[13px] text-[var(--resistance)] leading-relaxed">這台裝置上的持股紀錄讀不出來。原始資料還在，沒有被覆蓋。<button className="btn ml-2" onClick={pf.backup}>下載原始資料</button></div>}
      {msg && <div role="status" className={`card px-4 py-2.5 text-[13px] ${msg.bad ? "text-[var(--resistance)]" : ""}`}>{msg.t}</div>}
      {form && <div className="w-full max-w-[560px] mx-auto"><TradeForm key={form.key} pf={pf} edit={form.edit} code={form.code} kind={form.kind} priceOf={priceOf} onDone={closeForm} /></div>}
      {book.problems.length > 0 && <div role="alert" className="card px-4 py-3 text-[13px] leading-relaxed"><div className="text-[var(--resistance)]">有 {book.problems.length} 筆紀錄對不起來，沒有算進去：</div>{book.problems.map((p) => { const t = data.trades.find((x) => x.id === p.id)!; return <button key={p.id} className="block text-left py-1.5 underline decoration-dotted underline-offset-[3px]" onClick={() => openForm({ edit: t })}>{t.d.slice(5).replace("-", "/")} {t.c} {KIND[t.t]}：{p.msg}</button>; })}</div>}

      {held.length > 0 && <div className="card overflow-hidden"><div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-line">
        <Stat label="持股市值" note={`成本 ${num(Math.round(cost))}`}>{scan ? num(Math.round(mv)) : "…"}</Stat>
        <Stat label={<>未實現損益<Help align="right">用現價全部賣掉、扣完手續費與證交稅後，和成本的差。</Help></>} note={cost ? <span className={cls(pnl)}>{pct((pnl / cost) * 100)}</span> : ""}>{scan ? <Money v={pnl} /> : "…"}</Stat>
        <Stat label="今日漲跌" note="以目前股數計算">{scan ? <Money v={day} /> : "…"}</Stat>
        <Stat label="已實現損益" note="含股利"><Money v={book.cash.reduce((a, x) => a + x.v, 0)} /></Stat>
      </div>{scan && priced.length < held.length && <div className="sub px-4 py-2">{held.filter((h) => !h.px).map((h) => h.n).join("、")} 查不到股價，沒算進市值與未實現損益。</div>}</div>}

      <div className="seg touch !grid grid-cols-4 w-full max-w-[560px]" role="tablist">{TABS.map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l}</button>)}</div>

      {tab === "hold" && (held.length ? <Holdings held={held} mv={mv} pf={pf} guard={guard} onTrade={(code, kind) => openForm({ code, kind })} />
        : <div className="card px-5 py-8 text-[13px] leading-relaxed"><div className="serif text-[15px] font-semibold mb-2">{nTrades ? "目前沒有持股" : "先記下你手上的股票"}</div>
          {!nTrades && <p className="text-text-2">手上已有的股票不用補齊每次買賣：照券商顯示的成交均價和股數，各記一筆買進就好。均價已含手續費的話，手續費填 0。</p>}
          <button className="btn gold mt-4 h-10" disabled={pf.broken} onClick={() => openForm({ kind: "buy" })}>記一筆買進</button></div>)}
      {tab === "risk" && <Risk pf={pf} held={held} priceOf={priceOf} guard={guard} />}
      {tab === "perf" && <Perf book={book} />}
      {tab === "log" && <Log pf={pf} guard={guard} onEdit={(edit) => openForm({ edit })} />}

      <Backup pf={pf} stale={stale} guard={guard} onMsg={(t) => setMsg({ t })} />
    </div>
  );
}

function Holdings({ held, mv, pf, guard, onTrade }: { held: Held[]; mv: number; pf: Portfolio; guard: (f: () => void) => void; onTrade: (c: string, k: TradeKind) => void }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="card overflow-hidden">
      {held.map((h) => {
        const on = open === h.c;
        return (
          <div key={h.c} className="border-b border-line last:border-0">
            <button aria-expanded={on} onClick={() => setOpen(on ? null : h.c)} className="w-full text-left px-4 py-3 grid grid-cols-[minmax(0,1fr)_auto_auto] gap-x-3 items-center hover:bg-panel-2/60">
              <span className="min-w-0"><span className="block truncate text-[15px]">{h.n}</span><span className="sub mono">{h.c}・{num(h.q)} 股</span><DispTag code={h.c} /></span>
              <span className="text-right"><span className="block"><Money v={h.pnl} className="text-[15px]" /></span><span className={`mono text-[12px] ${cls(h.pnl)}`}>{h.px ? pct((h.pnl / h.cost) * 100) : "查無股價"}</span></span>
              <span className={`text-text-2 text-[10px] transition-transform ${on ? "rotate-180" : ""}`}>▼</span>
              <span className="col-span-3 mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 sub mono">
                <span>現價 <span className={cls(h.px - h.prev)}>{h.px ? price(h.px) : "—"}</span></span><span>均價 {price(h.avg)}</span>{mv > 0 && h.px > 0 && <span>佔 {share(h.mv / mv)}</span>}
                {h.stop > 0 && <span className={h.px && h.px <= h.stop ? "text-[var(--resistance)]" : ""}>停損 {price(h.stop)}{h.px && h.px <= h.stop ? "（已到）" : ""}</span>}
              </span>
            </button>
            {on && <div className="px-4 pb-4 grid gap-3 text-[13px]">
              <div className="grid grid-cols-2 gap-x-6 gap-y-1.5">{([["市值", num(Math.round(h.mv))], ["總成本", num(Math.round(h.cost))], ["開始持有", h.start.replaceAll("-", "/")], ["產業", h.ind || "—"]] as const).map(([k, v]) => <div key={k} className="flex"><span className="text-text-2">{k}</span><span className="mono ml-auto">{v}</span></div>)}{h.realized !== 0 && <div className="flex"><span className="text-text-2">這趟已實現</span><Money v={h.realized} className="ml-auto" /></div>}</div>
              <div className="flex items-center gap-3"><span className="text-text-2 shrink-0">停損價</span><div className="w-32"><NumInput blank label={`${h.n} 停損價`} value={h.stop} onSave={(v) => guard(() => pf.setStop(h.c, v))} /></div>{h.stop > 0 && <span className="sub">到停損時這檔 <Money v={netSell(h.c, h.q, h.stop, pf.data.set) - h.cost} /></span>}</div>
              <div className="flex flex-wrap gap-2"><button className="btn h-10" onClick={() => onTrade(h.c, "buy")}>加碼</button><button className="btn h-10" onClick={() => onTrade(h.c, "sell")}>賣出</button><button className="btn h-10" onClick={() => onTrade(h.c, "div")}>股利</button><Link className="btn h-10" href={`/stock/${h.c}`}>看 K 線</Link><Link className="btn h-10" href={`/alerts?code=${h.c}`}>設提醒</Link></div>
            </div>}
          </div>
        );
      })}
    </div>
  );
}

function Log({ pf, guard, onEdit }: { pf: Portfolio; guard: (f: () => void) => void; onEdit: (t: Trade) => void }) {
  const [del, setDel] = useState<string | null>(null);
  const [n, setN] = useState(100);
  const list = useMemo(() => pf.data.trades.map((t, i) => ({ t, i })).sort((a, b) => b.t.d.localeCompare(a.t.d) || b.i - a.i).map((x) => x.t), [pf.data.trades]);
  if (!list.length) return <div className="card px-5 py-8 text-[13px] text-text-2">還沒有紀錄。</div>;
  return (
    <div className="card px-4 pb-2">
      {list.slice(0, n).map((t) => (
        <div key={t.id} className="py-2.5 border-b border-line last:border-0 text-[13px]">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1"><div className="truncate"><span className="chip mr-2">{KIND[t.t]}</span><span className="mono text-text-2 mr-1.5">{t.c}</span>{NAME.get(t.c) ?? ""}</div>
              <div className="sub mono mt-1">{t.d.replaceAll("-", "/")}・{t.t === "div" ? `${num(t.p)} 元` : t.t === "stk" ? `${t.q > 0 ? "+" : ""}${num(t.q)} 股` : `${num(t.q)} 股 @ ${price(t.p)}・費用 ${num(t.fee + t.tax)}`}</div></div>
            {del === t.id ? <><button className="btn h-10 !text-[var(--resistance)]" onClick={() => { guard(() => pf.remove(t.id)); setDel(null); }}>確定刪除</button><button className="btn h-10" onClick={() => setDel(null)}>取消</button></>
              : <><button className="btn h-10" onClick={() => onEdit(t)}>修改</button><button className="btn h-10" onClick={() => setDel(t.id)}>刪除</button></>}
          </div>
          {t.note && <div className="sub mt-1 break-words">{t.note}</div>}
        </div>
      ))}
      {list.length > n && <button className="btn w-full justify-center h-10 my-2" onClick={() => setN(n + 100)}>再看 100 筆</button>}
    </div>
  );
}

function Backup({ pf, stale, guard, onMsg }: { pf: Portfolio; stale: boolean; guard: (f: () => void) => void; onMsg: (t: string) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const at = pf.data.backupAt;
  return (
    <div className="card px-4 py-3 text-[13px] leading-relaxed">
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex-1 min-w-full sm:min-w-[200px]"><b className="font-semibold">紀錄只在這台裝置</b><div className="sub">清除瀏覽器資料或換手機就會不見，請定期下載備份。{at ? `上次備份 ${new Date(at + 8 * 3600e3).toISOString().slice(0, 10).replaceAll("-", "/")}${stale ? "，之後有新的變更" : ""}。` : stale ? "還沒有備份過。" : ""}</div></div>
        <button className={`btn h-10 ${stale ? "on" : ""}`} disabled={!pf.data.trades.length} onClick={() => guard(pf.backup)}>下載備份</button>
        <button className="btn h-10" disabled={pf.broken} onClick={() => file.current?.click()}>匯入備份</button>
        <input ref={file} type="file" accept="application/json,.json" hidden aria-label="選擇備份檔" onChange={async (e) => {
          const f = e.target.files?.[0]; e.target.value = "";
          if (!f) return;
          const raw = await f.text();
          guard(() => { let n; try { n = pf.restore(raw); } catch (er) { throw new Error(`匯入失敗，沒有更動任何紀錄。${er instanceof SyntaxError ? "檔案不是備份檔。" : (er as Error).message}`); } setTimeout(() => onMsg(n ? `已匯入 ${n} 筆紀錄。` : "備份裡的紀錄這台都已經有了。")); });
        }} />
      </div>
    </div>
  );
}
