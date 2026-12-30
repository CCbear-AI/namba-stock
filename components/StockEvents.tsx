"use client";
// 個股頁首：處置狀態（最醒目）、接近處置、45 天內的除權息／法說會／財報日
import Link from "next/link";
import { useCalendar, useDisp } from "./calendar";
import { addDays, exText, md, preText, releaseDay, twToday, weekday } from "@/lib/calEvents";

export default function StockEvents({ code }: { code: string }) {
  const { cal } = useCalendar();
  const d = useDisp(code);
  if (!cal) return null;
  const today = twToday(), to = addDays(today, 45);
  const near = d ? undefined : cal.near.find((x) => x.c === code);
  const soon = (x: { c: string; d: string; e?: string }) => x.c === code && (x.e ?? x.d) >= today && x.d <= to;
  const ev = [
    ...cal.ex.filter(soon).map((x) => ({ d: x.d, k: `除${x.k}`, t: exText(x) })),
    ...cal.conf.filter(soon).map((x) => ({ d: x.d, k: "法說會", t: [x.tm, x.q && `談${x.q}成績`].filter(Boolean).join("，") })),
    ...cal.board.filter(soon).map((x) => ({ d: x.d, k: "財報", t: "董事會審議財報" })),
  ].sort((a, b) => a.d.localeCompare(b.d));
  if (!d && !near && !ev.length) return null;
  return (
    <div className="mt-3 grid gap-2 text-[13px]">
      {d && (
        <div className="rounded-lg border border-[var(--resistance)]/50 bg-[#2e2013] px-3 py-2 leading-relaxed">
          <b className="text-[var(--resistance)] mr-2">{d.active ? "處置中" : "即將處置"}</b>
          <span className="mono">{md(d.s)}～{md(d.e)}</span>，{md(releaseDay(d.e, new Set(cal.hol.map((x) => x.d))))} 恢復正常交易。
          {d.min ? `約每 ${d.min} 分鐘撮合一次` : "人工管制撮合"}{d.pre ? `，${preText(d)}` : ""}。
          <span className="text-text-2">原因（達注意股標準）：{d.why}。</span>
        </div>
      )}
      {near && (
        <div className="rounded-lg border border-line bg-panel-2 px-3 py-2 leading-relaxed">
          <b className="text-[var(--resistance)] mr-2">接近處置</b>{near.t}被列為注意股，再被列入可能會進入處置。
        </div>
      )}
      {ev.length > 0 && (
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {ev.map((x, i) => <span key={i}><span className="chip mr-1.5">{x.k}</span><span className="mono">{md(x.d)}</span>（{weekday(x.d)}）{x.t && <span className="text-text-2">{x.t}</span>}</span>)}
          <Link href="/calendar" className="text-[var(--gold)]">事件日曆 ›</Link>
        </div>
      )}
    </div>
  );
}
