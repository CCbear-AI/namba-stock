// 預先算好的全市場體檢（scripts/checkup-all.ts 寫 data/checkup/latest.json），/api/checkup 先查這裡
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { plainLights, type Checkup } from "./checkup";

export type CheckupAll = { date: string; generated: number; items: Record<string, Checkup & { ai?: string }> };
export const CHECKUP_FILE = path.join(process.cwd(), "data", "checkup", "latest.json");

// 記憶體快取 10 分鐘
let hit: { at: number; v: CheckupAll | null } | null = null;
export function precomputed(code: string, date: string) {
  if (!hit || Date.now() - hit.at > 10 * 60_000) hit = { at: Date.now(), v: existsSync(CHECKUP_FILE) ? JSON.parse(readFileSync(CHECKUP_FILE, "utf8")) : null };
  const x = hit.v?.items[code];
  if (!x || x.date !== date) return null;
  return x.ai ? { ...x, ai: plainLights(x.ai) } : x; // 舊資料的 AI 總結可能還寫「綠4紅0」
}
