"use client";
// 股票名稱旁的「處置」小標籤（橘色；紅綠只用在漲跌）。清單裡一列放一個，資料整站共用
import { Term } from "./Help";
import { useDisp } from "./calendar";
import { md, preText } from "@/lib/calEvents";

export default function DispTag({ code }: { code: string }) {
  const x = useDisp(code);
  if (!x) return null;
  const tip = `${x.active ? "處置中" : "即將處置"}：${md(x.s)}～${md(x.e)}${x.min ? `，約每 ${x.min} 分鐘撮合一次` : ""}${x.pre ? `，${preText(x)}` : ""}。`;
  return <span className="ml-1.5 inline-block align-middle"><Term plain tip={tip}><span className="chip !px-1.5 !py-0 !text-[11px] !bg-[#2e2013] !text-[var(--resistance)]">{x.active ? "處置" : "將處置"}</span></Term></span>;
}
