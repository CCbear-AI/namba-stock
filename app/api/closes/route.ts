import { getDaily } from "@/lib/history";
import { adjClose } from "@/lib/adjust";

// 多檔近 N 日收盤（畫列表小走勢）。?codes=2330,2454&n=60（最多 60 檔、120 日）
// 加 adj=1：還原除權息，而且每檔都對齊同一組日期（沒交易的日子是 null），算相關性用
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const codes = (sp.get("codes") ?? "").split(",").filter(Boolean).slice(0, 60);
  const n = Math.min(120, Math.max(5, Number(sp.get("n")) || 20));
  const { dates, s } = getDaily();
  if (sp.get("adj") === "1") {
    // NaN 轉成 JSON 就是 null
    const c = Object.fromEntries(codes.flatMap((k) => { const x = s.get(k); return x ? [[k, adjClose(k, dates, x.c).slice(-n)]] : []; }));
    return Response.json({ dates: dates.slice(-n), c });
  }
  const out: Record<string, number[]> = {};
  for (const c of codes) {
    const x = s.get(c);
    if (x) out[c] = x.c.filter((v) => !Number.isNaN(v)).slice(-n);
  }
  return Response.json(out);
}
