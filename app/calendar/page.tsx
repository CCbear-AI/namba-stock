"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useCalendar } from "@/components/calendar";
import { useGroups } from "@/components/hooks";
import Help from "@/components/Help";
import { addDays, dispOf, exText, md, preText, releaseDay, twToday, weekday, type Cal, type DispEv } from "@/lib/calEvents";

type Kind = "ex" | "conf" | "fin" | "disp";
const KIND: Record<Kind, { l: string; color: string }> = {
  ex: { l: "除權息", color: "var(--gold)" },
  conf: { l: "法說會", color: "var(--support)" },
  fin: { l: "財報", color: "#b79cf0" },
  disp: { l: "處置", color: "var(--resistance)" },
};
const KINDS = Object.keys(KIND) as Kind[];
type Ev = { d: string; k: Kind; c?: string; n?: string; tag: string; t: string; title?: string };
const PER = 8; // 一天同一類先列幾筆

/** 把各類資料攤平成「哪一天發生什麼」 */
function flatten(cal: Cal): Ev[] {
  const hol = new Set(cal.hol.map((x) => x.d));
  const disp = cal.disp.flatMap((x): Ev[] => {
    const start: Ev = { d: x.s, k: "disp", c: x.c, n: x.n, tag: "開始處置", t: `到 ${md(x.e)}${x.min ? `，約每 ${x.min} 分鐘撮合一次` : ""}` };
    // 結束前又被處置（期間接得上）的，不算恢復正常
    const back = releaseDay(x.e, hol);
    const again = cal.disp.some((y) => y.c === x.c && y.s > x.s && y.s <= back);
    return again ? [start] : [start, { d: back, k: "disp", c: x.c, n: x.n, tag: "處置結束", t: "恢復正常交易" }];
  });
  return [
    ...cal.due.map((x): Ev => ({ d: x.d, k: "fin", tag: "期限", t: `${x.t}${x.s ? `（${x.s}）` : ""}` })),
    ...cal.board.map((x): Ev => ({ d: x.d, k: "fin", c: x.c, n: x.n, tag: "財報", t: "董事會審議財報" })),
    ...cal.ex.map((x): Ev => ({ d: x.d, k: "ex", c: x.c, n: x.n, tag: `除${x.k}`, t: exText(x) })),
    ...cal.conf.map((x): Ev => ({ d: x.d, k: "conf", c: x.c, n: x.n, tag: x.q ? "法說・成績" : "法說會", t: [x.tm, x.e && `到 ${md(x.e)}`, x.q && `談${x.q}成績`].filter(Boolean).join("，"), title: [x.s, x.at].filter(Boolean).join("｜") })),
    ...disp,
  ];
}

export default function CalendarPage() {
  const { cal, error } = useCalendar();
  const g = useGroups();
  const mine = useMemo(() => new Set(g.groups.flatMap((x) => x.codes)), [g.groups]);
  const today = twToday();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [only, setOnly] = useState(false);
  const [month, setMonth] = useState(today.slice(0, 7));
  const [pick, setPick] = useState<string | null>(null);
  const [days, setDays] = useState(10);

  const all = useMemo(() => (cal ? flatten(cal) : []), [cal]);
  // 只看自選時，全市場共同的期限照樣留著
  const list = useMemo(() => all.filter((x) => (kind === "all" || x.k === kind) && (!only || !x.c || mine.has(x.c))), [all, kind, only, mine]);
  const byDay = useMemo(() => {
    const m = new Map<string, Ev[]>();
    for (const x of list) { const a = m.get(x.d); if (a) a.push(x); else m.set(x.d, [x]); }
    return m;
  }, [list]);
  const hol = useMemo(() => new Map((cal?.hol ?? []).map((x) => [x.d, x.n])), [cal]);
  const coming = [...byDay.keys()].filter((d) => d >= today).sort();
  const shown = pick ? [pick] : coming.slice(0, days);

  return (
    <div className="grid gap-3 grid-cols-[minmax(0,1fr)]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-lg font-bold">事件日曆</h1>
        {cal && <span className="sub">更新於 {md(twToday(Date.parse(cal.updated)))} {new Date(Date.parse(cal.updated) + 8 * 3600e3).toISOString().slice(11, 16)}</span>}
        <Help>除權息、處置股來自證交所與櫃買中心。法說會從每日重大訊息整理，公告隔天早上才會出現，多數公司開會前一天才公告，所以越遠的日期越不完整。財報沒有各公司公布日的公開資料，列的是法定期限，有公告董事會日期的才列出公司；想抓財報時點，看標「法說・成績」的法說會。每天早上 7 點、下午 4 點半、晚上 10 點左右更新。</Help>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="seg scroll-x max-w-full">
          <button className={kind === "all" ? "on" : ""} onClick={() => setKind("all")}>全部</button>
          {KINDS.map((k) => <button key={k} className={kind === k ? "on" : ""} onClick={() => setKind(k)}>{KIND[k].l}</button>)}
        </div>
        <button className={`btn ${only ? "on" : ""}`} aria-pressed={only} onClick={() => setOnly(!only)}>只看自選</button>
      </div>
      {!cal ? <div className="card px-4 py-10 text-center sub">{error ? `事件日曆抓不到：${error}` : <span className="loading">載入中…</span>}</div> : <>
        <Stale cal={cal} />
        <div className="grid gap-3 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_380px] items-start">
          <Month month={month} setMonth={setMonth} byDay={byDay} hol={hol} today={today} pick={pick} setPick={setPick} />
          {/* 手機點了日期：那天的清單緊接在月曆下面，處置股往後排 */}
          <div className={`grid gap-3 lg:row-span-2 lg:order-none grid-cols-[minmax(0,1fr)] ${pick ? "order-last" : ""}`}><Disposed cal={cal} today={today} mine={mine} only={only} /></div>
          <div className="card min-w-0">
            <div className="card-h">{pick ? `${md(pick)}（${weekday(pick)}）` : "接下來"}
              {pick ? <button className="btn !py-0.5" onClick={() => setPick(null)}>看接下來</button> : <span className="sub">點日期看那一天</span>}
            </div>
            <div className="px-3 pb-3">
              {shown.map((d) => <Day key={d} d={d} evs={byDay.get(d) ?? []} head={!pick} today={today} hol={hol.get(d)} mine={mine} />)}
              {!shown.length && <div className="sub py-8 text-center">{only ? (mine.size ? "自選股接下來沒有已公告的事件" : "還沒有自選股，先到個股頁按「加入自選」") : "接下來沒有已公告的事件"}</div>}
              {!pick && coming.length > days && <button className="btn mt-3" onClick={() => setDays(days + 10)}>看更多日期</button>}
            </div>
          </div>
        </div>
      </>}
    </div>
  );
}

/** 有來源超過三天沒抓到就提醒，避免把舊資料當成「沒有事件」 */
function Stale({ cal }: { cal: Cal }) {
  const [now] = useState(() => Date.now());
  const old = Object.entries(cal.src).filter(([, t]) => now - Date.parse(t) > 3 * 864e5).map(([k]) => k);
  if (!old.length) return null;
  return <div className="card px-4 py-3 text-[13px]"><b className="text-[var(--resistance)] mr-2">部分資料較舊</b>{old.join("、")}已超過三天沒有更新，可能漏掉新事件。</div>;
}

function Month({ month, setMonth, byDay, hol, today, pick, setPick }: { month: string; setMonth: (m: string) => void; byDay: Map<string, Ev[]>; hol: Map<string, string>; today: string; pick: string | null; setPick: (d: string | null) => void }) {
  const first = `${month}-01`;
  const start = addDays(first, -new Date(first).getUTCDay());
  const step = (n: number) => { const [y, m] = month.split("-").map(Number); setMonth(new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)); };
  const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const cells: string[] = [];
  for (let d = start; d <= last || cells.length % 7; d = addDays(d, 1)) cells.push(d);
  return (
    <div className="card min-w-0">
      <div className="card-h">
        <span>{Number(month.slice(0, 4))} 年 {Number(month.slice(5, 7))} 月</span>
        <span className="flex gap-1.5">
          <button className="btn !px-4" aria-label="上個月" onClick={() => step(-1)}>‹</button>
          <button className="btn" onClick={() => { setMonth(today.slice(0, 7)); setPick(null); }}>今天</button>
          <button className="btn !px-4" aria-label="下個月" onClick={() => step(1)}>›</button>
        </span>
      </div>
      <div className="grid grid-cols-7 gap-1 px-2 pb-2">
        {[..."日一二三四五六"].map((w) => <div key={w} className="text-center sub">{w}</div>)}
        {cells.map((d) => {
          const evs = byDay.get(d) ?? [];
          const count = KINDS.map((k) => [k, evs.filter((x) => x.k === k).length] as const).filter(([, n]) => n);
          const closed = hol.has(d) || new Date(d).getUTCDay() % 6 === 0;
          if (d.slice(0, 7) !== month) return <div key={d} />;
          return (
            <button key={d} aria-pressed={pick === d} aria-label={`${md(d)}，${hol.get(d) ? "休市，" : ""}${count.map(([k, n]) => `${KIND[k].l} ${n} 件`).join("、") || "沒有事件"}`}
              onClick={() => setPick(pick === d ? null : d)}
              className={`min-h-[62px] sm:min-h-[84px] rounded-lg border px-1 py-1 flex flex-col items-start gap-0.5 text-left hover:border-dim ${pick === d ? "border-[var(--gold)] bg-[#2a2416]" : d === today ? "border-[var(--gold)]/60" : "border-line"} ${d < today ? "opacity-60" : ""}`}>
              <span className={`mono text-[12px] ${d === today ? "text-[var(--gold-2)] font-semibold" : closed ? "text-dim" : ""}`}>{Number(d.slice(8))}{hol.has(d) && <span className="ml-1 text-[11px] text-dim">休</span>}</span>
              {/* 手機：色點＋件數（一格兩個一排）；寬螢幕：加上類別文字 */}
              <span className="flex flex-wrap sm:flex-col gap-x-1.5 sm:gap-x-0">
                {count.map(([k, n]) => (
                  <span key={k} className="flex items-center gap-1 text-[11px] leading-[15px] text-text-2">
                    <i className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: KIND[k].color }} /><span className="hidden sm:inline">{KIND[k].l}</span><span className="mono">{n}</span>
                  </span>
                ))}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 px-3 pb-3 sub">
        {KINDS.map((k) => <span key={k} className="flex items-center gap-1.5"><i className="w-1.5 h-1.5 rounded-full" style={{ background: KIND[k].color }} />{KIND[k].l}</span>)}
        <span>數字是件數</span>
      </div>
    </div>
  );
}

function Day({ d, evs, head, today, hol, mine }: { d: string; evs: Ev[]; head: boolean; today: string; hol?: string; mine: Set<string> }) {
  const [open, setOpen] = useState<Kind[]>([]);
  return (
    <section className="py-2 border-t border-line first:border-0">
      {head && <div className="mb-1 font-semibold"><span className="mono">{md(d)}</span>（{weekday(d)}）{d === today && <span className="chip ml-1">今天</span>}</div>}
      {hol && <div className="sub py-1">休市：{hol}</div>}
      {KINDS.map((k) => {
        // 自選股排最前面，其餘照市值
        const rows = evs.filter((x) => x.k === k).sort((a, b) => Number(!!b.c && mine.has(b.c)) - Number(!!a.c && mine.has(a.c)));
        const more = rows.length - PER, full = open.includes(k);
        return (
          <div key={k}>
            {(full ? rows : rows.slice(0, PER)).map((x, i) => (
              <div key={i} className="flex items-baseline gap-2 py-1 text-[13px]" title={x.title}>
                <span className="shrink-0 w-[4.6rem] text-[12px]" style={{ color: KIND[k].color }}>{x.tag}</span>
                <span className="min-w-0 leading-relaxed">
                  {x.c && <Link href={`/stock/${x.c}`} className="hover:text-[var(--gold-2)] mr-2"><span className="mono text-text-2 mr-1.5">{x.c}</span>{x.n}{mine.has(x.c) && <span className="chip ml-1.5 !py-0 !px-1.5 !text-[11px]">自選</span>}</Link>}
                  <span className={x.c ? "text-text-2" : ""}>{x.t}</span>
                </span>
              </div>
            ))}
            {more > 0 && <button className="text-[13px] text-[var(--gold)] py-1.5" onClick={() => setOpen(full ? open.filter((y) => y !== k) : [...open, k])}>{full ? `收起${KIND[k].l}` : `還有 ${more} 件${KIND[k].l}`}</button>}
          </div>
        );
      })}
      {!evs.length && !hol && <div className="sub py-6 text-center">這天沒有已公告的事件</div>}
    </section>
  );
}

function Disposed({ cal, today, mine, only }: { cal: Cal; today: string; mine: Set<string>; only: boolean }) {
  const hol = useMemo(() => new Set(cal.hol.map((x) => x.d)), [cal]);
  const [full, setFull] = useState(false);
  const own = (c: string) => Number(mine.has(c));
  const rows = [...new Set(cal.disp.filter((x) => x.e >= today).map((x) => x.c))]
    .map((c) => dispOf(cal.disp, c, today)).filter((x): x is DispEv & { active: boolean } => !!x && (!only || mine.has(x.c)))
    .sort((a, b) => own(b.c) - own(a.c) || a.e.localeCompare(b.e) || a.c.localeCompare(b.c));
  const near = cal.near.filter((x) => !only || mine.has(x.c));
  return <>
    <div className="card min-w-0">
      <div className="card-h"><span className="inline-flex items-center">處置股<Help>短時間內多次被列為注意股的股票，會被限制交易方式一段時間：改成隔幾分鐘才撮合一次，下單要先收足款券。日期遇到休市或停止買賣會往後延，以證交所、櫃買中心公告為準。</Help></span><span className="sub">{rows.length} 檔</span></div>
      <div className="px-3 pb-3">
        {(full ? rows : rows.slice(0, 6)).map((x) => (
          <Link key={x.c} href={`/stock/${x.c}`} className="block py-2 border-t border-line first:border-0 hover:bg-panel-2">
            <div className="flex items-baseline gap-2">
              <span className="min-w-0 truncate"><span className="mono text-text-2 mr-1.5">{x.c}</span>{x.n}{mine.has(x.c) && <span className="chip ml-1.5 !py-0 !px-1.5 !text-[11px]">自選</span>}</span>
              <span className="ml-auto shrink-0 text-[12px] text-[var(--resistance)]">{x.active ? `${md(releaseDay(x.e, hol))} 恢復` : `${md(x.s)} 開始`}</span>
            </div>
            <div className="sub leading-relaxed"><span className="mono">{md(x.s)}～{md(x.e)}</span>{x.min ? `，每 ${x.min} 分鐘撮合` : ""}{x.pre ? `，${preText(x)}` : ""}</div>
          </Link>
        ))}
        {rows.length > 6 && <button className="text-[13px] text-[var(--gold)] pt-2" onClick={() => setFull(!full)}>{full ? "收起" : `全部 ${rows.length} 檔`}</button>}
        {!rows.length && <div className="sub py-4 text-center">{only ? "自選股目前沒有處置股" : "目前沒有處置股"}</div>}
      </div>
    </div>
    {near.length > 0 && <div className="card min-w-0">
      <div className="card-h"><span className="inline-flex items-center">接近處置<Help>交易所公布的「注意累計次數可能達處置標準」名單。再被列入注意股，就可能進入處置。</Help></span><span className="sub">{near.length} 檔</span></div>
      <div className="px-3 pb-3">
        {near.map((x) => <Link key={x.c} href={`/stock/${x.c}`} className="block py-1.5 hover:bg-panel-2"><span className="mono text-text-2 mr-1.5">{x.c}</span>{x.n}<span className="sub block">{x.t}</span></Link>)}
      </div>
    </div>}
  </>;
}
