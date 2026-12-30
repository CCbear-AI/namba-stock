// FinMind 單檔查詢（免金鑰每小時 300 次；有設 FINMIND_TOKEN 就帶上，600 次）。每個網址快取 6 小時
const API = "https://api.finmindtrade.com/api/v4/data";
export type FmRow = Record<string, string | number>;
export async function fm(dataset: string, code: string, start: string): Promise<FmRow[]> {
  const token = process.env.FINMIND_TOKEN?.trim();
  const r = await fetch(`${API}?dataset=${dataset}&data_id=${code}&start_date=${start}`, {
    headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    next: { revalidate: 6 * 3600 },
    signal: AbortSignal.timeout(10_000),
  });
  const j = await r.json();
  if (j.status === 402) throw new Error("FinMind 免費查詢次數暫時用完，請晚一點再看");
  if (j.status !== 200) throw new Error(j.msg || `FinMind ${dataset} ${j.status}`);
  return j.data;
}

export const ago = (days: number) => new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
