import { getFin, median, METRICS, MIN_PEERS, type Fin, type Metric } from "@/lib/fin";
import { THEMES, THEMES_OF } from "@/lib/themes";
import { BY_CODE, UNIVERSE } from "@/lib/universe";

// 同業比較：這檔的估值、財務體質跟同產業（或同族群）比。?code=2330
type Stat = { med: number | null; above: number | null; n: number };
export type PeerGroup = { name: string; kind: "ind" | "theme"; n: number; stats: Record<Metric, Stat>; rows: (Fin & { c: string; n: string })[] };

const SHOW = 10; // 清單最多列幾檔（市值最接近的）

export async function GET(req: Request) {
  const code = new URL(req.url).searchParams.get("code") ?? "";
  const me = BY_CODE.get(code);
  if (!me) return Response.json({ code, none: true });
  const { date, s } = getFin();
  const my = s.get(code);
  if (!my) return Response.json({ code, none: true });

  const group = (name: string, kind: PeerGroup["kind"], codes: string[]): PeerGroup => {
    const all = codes.flatMap((c) => { const f = s.get(c), u = BY_CODE.get(c); return f && u ? [{ ...f, c, n: u.n }] : []; });
    const stats = Object.fromEntries(METRICS.map((k): [Metric, Stat] => {
      const vals = all.map((x) => x[k]).filter((v): v is number => v != null);
      const others = all.filter((x) => x.c !== code).map((x) => x[k]).filter((v): v is number => v != null);
      const v = my[k];
      const ok = vals.length >= MIN_PEERS;
      return [k, {
        med: ok ? median(vals) : null,
        above: ok && v != null ? Math.round((others.filter((x) => x < v).length / others.length) * 100) : null,
        n: vals.length,
      }];
    })) as Record<Metric, Stat>;
    // 市值差幾倍最接近的（用對數比），再依市值大到小排
    const near = (x: Fin) => (x.cap && my.cap ? Math.abs(Math.log(x.cap / my.cap)) : 99);
    const rows = all.filter((x) => x.c !== code).sort((a, b) => near(a) - near(b)).slice(0, SHOW);
    rows.push({ ...my, c: code, n: me.n });
    rows.sort((a, b) => (b.cap ?? 0) - (a.cap ?? 0));
    return { name, kind, n: all.length, stats, rows };
  };

  const groups = [
    group(me.ind, "ind", UNIVERSE.filter((u) => u.ind === me.ind).map((u) => u.c)),
    ...(THEMES_OF.get(code) ?? []).map((t) => group(t, "theme", THEMES[t])),
  ];
  return Response.json({ code, date, me: my, fin: me.ind === "金融保險", groups }, { headers: { "Cache-Control": "s-maxage=1800, stale-while-revalidate=21600" } });
}
