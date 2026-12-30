"use client";
import { cls, num, pct, price, sign } from "@/components/fmt";
import type { Rev } from "@/lib/estimates";

export const mdy = (d: string) => (d.slice(0, 4) === String(new Date().getFullYear()) ? d.slice(5) : d).replaceAll("-", "/");
/** 上修／下修標示；沒有上一次可比就不顯示 */
export function RevTag({ rev, tp = false }: { rev: Rev | null; tp?: boolean }) {
  if (!rev) return null;
  const f = (v: number) => (tp ? price(v) : num(v, 2));
  const how = rev.pct == null ? `${sign(rev.diff)}${f(rev.diff)} 元` : pct(rev.pct);
  return <span className={`text-[12px] whitespace-nowrap ${cls(rev.diff)}`}>{rev.diff ? `${rev.diff > 0 ? "上修" : "下修"} ` : "維持不變"}{rev.diff !== 0 && <span className="mono">{how}</span>}</span>;
}
