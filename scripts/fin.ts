// 全市場估值與財務體質（給同業比較、選股器用）
// 來源：證交所、櫃買中心開放資料，一次抓全市場，但都只有最新一期 → 每季財報另外存檔，慢慢累積歷史
//   估值（每日）：BWIBBU_ALL、tpex_mainboard_peratio_analysis
//   損益表、資產負債表（每季）：t187ap06／t187ap07，依行業別分成一般、金控、銀行、證券、保險、異業
//   現金流量表沒有開放資料（公開資訊觀測站拒絕自動連線），個股頁改由 /api/health 逐檔問 FinMind
// 用法：npm run fin
// 輸出：data/fin.json（網站讀這份）、data/finq/2026Q3.json（每季財報關鍵數字，單位千元）
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import type { FinFile, FinTuple } from "../lib/fin";

type Rec = Record<string, string>;
/** 營收、毛利、營業利益、母公司淨利（以上為今年累計）、資產、流動資產、流動負債、負債、母公司權益、累計 EPS */
type Q = (number | null)[];
type Quarter = { q: string; s: Record<string, Q> };
const COLS = 10;
const QDIR = "data/finq";
const TWSE = "https://openapi.twse.com.tw/v1", TPEX = "https://www.tpex.org.tw/openapi/v1";

async function get(url: string): Promise<Rec[]> {
  for (let i = 1; ; i++) {
    try {
      const r = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0" }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      if (!Array.isArray(j)) throw new Error("不是陣列");
      return j;
    } catch (e) {
      if (i >= 3) throw new Error(`${url}：${(e as Error).message}`);
      await new Promise((ok) => setTimeout(ok, 3000));
    }
  }
}

const num = (s: string | undefined) => { const t = (s ?? "").replace(/,/g, "").trim(); return t && Number.isFinite(Number(t)) ? Number(t) : null; };
const pos = (s: string | undefined) => { const v = num(s); return v != null && v > 0 ? v : null; };
const r2 = (v: number) => Math.round(v * 100) / 100;
const ratio = (a: number | null, b: number | null) => (a != null && b != null && b > 0 ? r2((a / b) * 100) : null);
/** 1151229 → 2026-12-29 */
const roc = (s: string) => `${Number(s.slice(0, -4)) + 1911}-${s.slice(-4, -2)}-${s.slice(-2)}`;
/** 各行業別的欄名差一兩個字（總計／總額、之權益），依序找第一個有數字的 */
const pick = (x: Rec, ...res: RegExp[]) => {
  for (const re of res) for (const k of Object.keys(x)) if (re.test(k)) { const v = num(x[k]); if (v != null) return v; }
  return null;
};
const codeOf = (x: Rec) => (x["公司代號"] || x.SecuritiesCompanyCode || "").trim();
const quarterOf = (x: Rec) => {
  const y = Number(x["年度"] || x.Year), s = Number(x["季別"] || x.Season);
  return y > 0 && s >= 1 && s <= 4 ? `${y + 1911}Q${s}` : "";
};

/** 損益表一列＋資產負債表一列 → 存檔的欄位。有毛利的是一般業，金融業的營收、營業利益不拿來比 */
function toRow(i: Rec, b: Rec): Q {
  const ci = Object.keys(i).some((k) => k.startsWith("營業毛利"));
  return [
    ci ? pick(i, /^營業收入$/) : null,
    ci ? pick(i, /^營業毛利（毛損）淨額$/, /^營業毛利（毛損）$/) : null,
    ci ? pick(i, /^營業利益（損失）$/) : null,
    pick(i, /^淨利（淨?損）歸屬於母公司業主$/, /^本期(稅後)?淨利（淨損）$/),
    pick(b, /^資產總[計額]$/),
    pick(b, /^流動資產$/),
    pick(b, /^流動負債$/),
    pick(b, /^負債總[計額]$/),
    pick(b, /^歸屬於母公司業主之?權益(合計)?$/, /^權益總[計額]$/),
    pick(i, /^基本每股盈餘（元）$/),
  ];
}

/** 存一季：同一季重抓就蓋掉（公司會更正），沒抓到的公司、欄位保留舊的 */
function save(q: string, s: Record<string, Q>) {
  const f = `${QDIR}/${q}.json`;
  const all: Quarter = existsSync(f) ? JSON.parse(readFileSync(f, "utf8")) : { q, s: {} };
  for (const [c, v] of Object.entries(s)) {
    const o = all.s[c] ?? [];
    all.s[c] = Array.from({ length: COLS }, (_, i) => v[i] ?? o[i] ?? null);
  }
  writeFileSync(f, JSON.stringify(all));
}

async function quarters() {
  const out = new Map<string, Record<string, Q>>();
  // 上櫃只有一般業與證券業（金控、銀行、保險、異業那幾份都是空的）
  const tw = ["ci", "basi", "bd", "fh", "ins", "mim"].map((k) => [`${TWSE}/opendata/t187ap06_L_${k}`, `${TWSE}/opendata/t187ap07_L_${k}`]);
  const tp = ["ci", "bd"].map((k) => [`${TPEX}/mopsfin_t187ap06_O_${k}`, `${TPEX}/mopsfin_t187ap07_O_${k}`]);
  const tables: [Rec[], Rec[]][] = [];
  // 兩個交易所同時抓，同一個交易所依序抓；某一份抓不到就沿用上次存的，不影響其他公司
  await Promise.all([tw, tp].map(async (list) => {
    for (const [isUrl, bsUrl] of list) {
      try { tables.push([await get(isUrl), await get(bsUrl)]); }
      catch (e) { console.log(`::warning::財報抓不到，沿用舊資料：${(e as Error).message}`); }
    }
  }));
  for (const [is, bs] of tables) {
    const inc = new Map(is.map((x) => [`${codeOf(x)}|${quarterOf(x)}`, x]));
    for (const b of bs) {
      const c = codeOf(b), q = quarterOf(b);
      const i = inc.get(`${c}|${q}`);
      if (!c || !q || !i) continue; // 兩張表同一季才配得起來
      if (!out.has(q)) out.set(q, {});
      out.get(q)![c] = toRow(i, b);
    }
  }
  return out;
}

async function main() {
  mkdirSync(QDIR, { recursive: true });
  for (const [q, s] of await quarters()) {
    save(q, s);
    console.log(`${q} 財報 ${Object.keys(s).length} 家`);
  }
  // 公布期間各公司進度不同：每家用自己最新的那一季，但最多只往回找一季（太舊的不拿來比）
  const files = readdirSync(QDIR).filter((f) => /^\d{4}Q[1-4]\.json$/.test(f)).sort().slice(-2);
  const latest = new Map<string, { q: string; v: Q }>();
  for (const f of files) {
    const { q, s } = JSON.parse(readFileSync(`${QDIR}/${f}`, "utf8")) as Quarter;
    for (const [c, v] of Object.entries(s)) latest.set(c, { q, v });
  }

  const [L, O] = await Promise.all([get(`${TWSE}/exchangeReport/BWIBBU_ALL`), get(`${TPEX}/tpex_mainboard_peratio_analysis`)]);
  if (L.length < 800 || O.length < 600) throw new Error(`估值檔數太少（上市 ${L.length}、上櫃 ${O.length}），不更新`);
  const val = new Map<string, [number | null, number | null, number | null]>();
  for (const x of L) val.set(x.Code.trim(), [pos(x.PEratio), pos(x.PBratio), num(x.DividendYield)]);
  for (const x of O) val.set(x.SecuritiesCompanyCode.trim(), [pos(x.PriceEarningRatio), pos(x.PriceBookRatio), num(x.YieldRatio)]);

  // 市值用最近一天收盤 × 發行股數
  const day = readdirSync("data/daily").filter((f) => /^\d{4}-\d\d-\d\d\.json$/.test(f)).sort().at(-1)!;
  const close = JSON.parse(readFileSync(`data/daily/${day}`, "utf8")).s as Record<string, number[]>;
  const universe = JSON.parse(readFileSync("data/universe.json", "utf8")) as { c: string; sh: number }[];

  const s: Record<string, FinTuple> = {};
  for (const { c, sh } of universe) {
    const [per, pbr, yld] = val.get(c) ?? [null, null, null];
    const f = latest.get(c);
    if (!f && per == null && pbr == null) continue;
    const [rev, gross, op, , assets, curA, curL, liab, , eps] = f?.v ?? [];
    const px = close[c]?.[3];
    s[c] = [
      per, pbr, yld,
      // 近四季 ROE＝近四季 EPS ÷ 每股淨值＝股價淨值比 ÷ 本益比；近四季虧損時沒有本益比，留空
      per != null && pbr != null ? r2((pbr / per) * 100) : null,
      ratio(liab ?? null, assets ?? null),
      ratio(curA ?? null, curL ?? null),
      ratio(gross ?? null, rev ?? null),
      ratio(op ?? null, rev ?? null),
      eps ?? null,
      f?.q ?? "",
      px > 0 ? Math.round((px * sh) / 1e7) / 10 : null,
    ];
  }
  const out: FinFile = { date: roc(L[0].Date), s };
  writeFileSync("data/fin.json", JSON.stringify(out));
  console.log(`估值 ${out.date}，共 ${Object.keys(s).length} 檔`);
}

main().then(() => process.exit(0), (e) => { console.error(e); process.exit(1); });
