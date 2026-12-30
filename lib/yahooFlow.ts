// Yahoo 股市的累積內盤／外盤成交量（張）與均價：主動買賣淨額用這個算才會跟券商看盤軟體、里長伯一致
// 一次最多 50 檔（再多會回 400），5 個請求同時跑，全市場約 1.3 秒
export type InOut = { inL: number; outL: number; avg: number };

const URL = "https://tw.stock.yahoo.com/_td-stock/api/resource/StockServices.stockList;fields=avgPrice%2CinMarket%2CoutMarket;symbols=";
const n = (v: unknown) => Number(String(v ?? "").replace(/,/g, "")) || 0;

/** 一批批問 Yahoo，每一檔交給 each 處理 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function stockList(stocks: { c: string; m: "tse" | "otc" }[], each: (code: string, x: any) => void) {
  const chunks: string[][] = [];
  for (let i = 0; i < stocks.length; i += 50) chunks.push(stocks.slice(i, i + 50).map((s) => `${s.c}.${s.m === "otc" ? "TWO" : "TW"}`));
  let i = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (i < chunks.length) {
      const c = chunks[i++];
      try {
        const r = await fetch(URL + encodeURIComponent(c.join(",")), { headers: { "User-Agent": "Mozilla/5.0" }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
        const j = await r.json();
        if (!Array.isArray(j)) continue;
        for (const x of j) each(String(x.systexId ?? x.symbol).replace(/\.TWO?$/, ""), x);
      } catch { /* 這一批抓不到就算了，下一輪再來 */ }
    }
  }));
}

export async function yahooInOut(stocks: { c: string; m: "tse" | "otc" }[]): Promise<Map<string, InOut>> {
  const out = new Map<string, InOut>();
  await stockList(stocks, (code, x) => {
    if (x.inMarket == null || x.outMarket == null) return;
    // 均價：成交金額（百萬元）÷ 成交股數，比 avgPrice（四捨五入到整數）精確
    const vol = n(x.volume), turnover = n(x.turnoverM) * 1e6;
    const avg = vol && turnover ? turnover / vol : n(x.avgPrice);
    out.set(code, { inL: n(x.inMarket), outL: n(x.outMarket), avg });
  });
  return out;
}

export type YQuote = {
  price: number; open: number; high: number; low: number; vol: number /* 張 */; time: number;
  // 以下給「證交所整批沒回應」時組出完整報價用
  m: "tse" | "otc"; name: string; prev: number; up: number; down: number; tickVol: number;
  ask: number[]; askV: number[]; bid: number[]; bidV: number[];
};

/** 昨收、漲跌停價與五檔（某一邊沒掛單時是空陣列，跟 MIS 一樣） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bookOf(x: any) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const ob: any[] = Array.isArray(x.orderbook) ? x.orderbook : [];
  const a = ob.filter((o) => n(o.ask) > 0 && n(o.askVolK) > 0), b = ob.filter((o) => n(o.bid) > 0 && n(o.bidVolK) > 0);
  return {
    m: x.exchange === "TWO" ? "otc" as const : "tse" as const, name: String(x.symbolName ?? ""),
    prev: n(x.regularMarketPreviousClose?.raw), up: n(x.limitUpPrice?.raw), down: n(x.limitDownPrice?.raw), tickVol: n(x.singleVolumeK),
    ask: a.map((o) => n(o.ask)), askV: a.map((o) => n(o.askVolK)), bid: b.map((o) => n(o.bid)), bidV: b.map((o) => n(o.bidVolK)),
  };
}

/** 盤中即時成交價與開高低（MIS 成交價常是 "-"、開盤價偶爾不對，用這個補）；今天還沒成交的 price、time 都是 0 */
export async function yahooQuotes(stocks: { c: string; m: "tse" | "otc" }[]): Promise<Map<string, YQuote>> {
  const out = new Map<string, YQuote>();
  await stockList(stocks, (code, x) => {
    const q = { price: n(x.price?.raw), open: n(x.regularMarketOpen?.raw), high: n(x.regularMarketDayHigh?.raw), low: n(x.regularMarketDayLow?.raw), vol: n(x.volume) / 1000, time: Date.parse(x.regularMarketTime ?? "") || 0, ...bookOf(x) };
    if (q.price > 0 && q.open > 0 && q.high > 0 && q.low > 0 && q.vol > 0 && q.time) out.set(code, q);
    else if (!q.price && !q.vol && q.prev > 0) out.set(code, { ...q, time: 0 }); // 今天還沒成交：只有昨收與五檔，time = 0
  });
  return out;
}

/** 最新成交價（MIS 這一刻沒給成交價的股票用這個補） */
export async function yahooPrices(stocks: { c: string; m: "tse" | "otc" }[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await stockList(stocks, (code, x) => { const p = n(x.price?.raw); if (p > 0) out.set(code, p); });
  return out;
}
