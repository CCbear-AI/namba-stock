import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// 事件日曆（排程一天更新三次，資料跟著部署走，所以可以放心快取）
const FILE = path.join(process.cwd(), "data", "calendar.json");
export async function GET() {
  if (!existsSync(FILE)) return Response.json({ error: "事件日曆還沒有資料" }, { status: 503 });
  return new Response(readFileSync(FILE, "utf8"), { headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=600, stale-while-revalidate=3600" } });
}
