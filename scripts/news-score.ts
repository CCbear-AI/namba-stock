// 公告利多／利空試標（研究用，不接網站也不進排程）：把 data/news 已摘要的公告交給學校 AI 標方向、程度、是否一次性、有沒有超出預期的依據。
// 用法：npx tsx scripts/news-score.ts <樣本.json> <輸出.json>；樣本是 [{ id, n, c, d, title, sum, tag }]，已標過的 id 會略過，可以中斷重跑
import fs from "node:fs";
import { aiReady, chat, parseJson, pool, withSplit, AI_PAR, AI_MODEL } from "@/lib/ai";

type Item = { id: string; n: string; c: string; d: string; title: string; sum: string; tag: string };
export type Score = { id: string; dir: -1 | 0 | 1; strength: 0 | 1 | 2 | 3; once: boolean; surprise: "優於" | "低於" | "符合" | "無法判斷"; why: string; model: string };

const BATCH = 8;
const MODEL = process.env.IAI_SCORE_MODEL || AI_MODEL;
const SURPRISE = ["優於", "低於", "符合", "無法判斷"] as const;

const SYSTEM = `你是台股公告分析員。使用者給你幾則上市櫃公司公告（主旨＋摘要），請判斷每則公告本身對該公司普通股股東的影響方向。
規則：
- 只看提供的文字。不要用你記得的後續股價、新聞或公司印象，也不要猜股價漲跌。
- dir：1＝利多、-1＝利空、0＝中性、例行，或文字不足以判斷。拿不準就給 0。
- strength：0＝沒影響（dir 為 0 時一定是 0）、1＝輕微、2＝明顯、3＝重大。
- 財報只有單期數字、沒有年增減或前期可比時，不能只因為賺錢就算利多，給 0；虧損給 -1。
- 現金增資、可轉債等會稀釋股權的籌資為利空；決議買回庫藏股為輕微利多，買回後註銷為明顯利多；私募要看文字，不清楚給 0。
- 程序性公告（基準日、可轉債轉換、庫藏股執行完畢、子公司間往來、一般租賃與設備採購）給 0。
- once：影響只來自一次性項目（處分資產利益、業外、罰款、災損等）為 true，否則 false。
- surprise：文字裡有明確比較依據（年增減、財測、前期、原計畫）才填「優於」「低於」「符合」，否則填「無法判斷」。
- why：20 字內，寫出根據的文字。
只輸出 JSON：{"items":[{"i":編號,"dir":0,"strength":0,"once":false,"surprise":"無法判斷","why":"依據"}]}`;

async function main() {
  const [inp, outp] = process.argv.slice(2);
  if (!inp || !outp) throw new Error("用法：npx tsx scripts/news-score.ts <樣本.json> <輸出.json>");
  if (!aiReady()) throw new Error("沒有 IAI_API_KEY");
  const items = JSON.parse(fs.readFileSync(inp, "utf8")) as Item[];
  const done = new Map<string, Score>(fs.existsSync(outp) ? (JSON.parse(fs.readFileSync(outp, "utf8")) as Score[]).map((x) => [x.id, x]) : []);
  const save = () => fs.writeFileSync(outp, JSON.stringify([...done.values()], null, 1));
  const todo = items.filter((x) => !done.has(x.id));
  const batches = Array.from({ length: Math.ceil(todo.length / BATCH) }, (_, i) => todo.slice(i * BATCH, (i + 1) * BATCH));
  console.log(`要標 ${todo.length} 則（${MODEL}，同時 ${AI_PAR} 批）`);
  let failed = 0;
  await pool(batches, AI_PAR, async (batch, bi) => {
    try {
      await withSplit(batch, async (b) => {
        // 不給日期與代號，減少模型用記憶中的後續走勢作答
        const text = b.map((x, i) => `#${i} ${x.n}〔${x.tag}〕\n主旨：${x.title}\n摘要：${x.sum}`).join("\n\n");
        const j = parseJson<{ items: Record<string, unknown>[] }>(await chat([{ role: "system", content: SYSTEM }, { role: "user", content: text }], { model: MODEL, timeout: 240_000, maxTokens: 12000, temperature: 0 }));
        for (const r of j.items ?? []) {
          const x = b[Number(r.i)], dir = Number(r.dir), st = Number(r.strength);
          if (!x || ![-1, 0, 1].includes(dir) || ![0, 1, 2, 3].includes(st)) continue; // 格式不對就留著下次補
          done.set(x.id, {
            id: x.id, dir: dir as Score["dir"], strength: (dir === 0 ? 0 : Math.max(1, st)) as Score["strength"], once: r.once === true,
            surprise: SURPRISE.find((s) => s === r.surprise) ?? "無法判斷", why: String(r.why ?? "").slice(0, 40), model: MODEL,
          });
        }
      });
    } catch (e) { failed++; console.log(`第 ${bi + 1} 批失敗：${(e as Error).message}`); }
    save();
  });
  const left = items.filter((x) => !done.has(x.id)).length;
  console.log(`標好 ${items.length - left}／${items.length} 則，失敗 ${failed} 批`);
  if (left) process.exitCode = 1;
}

main().catch((e) => { console.error(e); process.exit(1); });
