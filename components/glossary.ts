// 各頁共用的名詞說明（給 <Help>／<Term> 用），改這裡就全站一起改
export const RVOL_HELP = "RVOL（相對成交量）＝今天到這個時間的成交量 ÷ 過去 20 日「同一時段」的平均量（依大盤盤中量能曲線估算）；收盤後就是今日量 ÷ 20 日均量。1x 是平常水準，2x 以上代表比平常熱很多。";
export const VR_HELP = "量比＝今日成交量 ÷ 近 5 日平均成交量。不分時段，盤中還沒收盤時數字會偏低；要比盤中熱度請看 RVOL。";
const EFF = "推進效率＝今日漲跌幅 ÷ 近 20 日平均每日漲跌幅 ÷ RVOL，代表「花了多少量、換到多少漲跌」。";
export const PUSH_HELP = `爆量推進：同時段 RVOL ≥ 2、今天漲 ≥ 3%，而且推進效率 ≥ 1——量放出來，價格也真的被推上去。${EFF}`;
export const STALL_HELP = "爆量沒推進：同時段 RVOL ≥ 2，但今天漲跌幅不到近 20 日平均每日漲跌幅的三成——量很大、價格卻幾乎沒動，代表那個價位有大量買賣在互相吸收，常是卡關或換手的訊號。";
export const VPU_HELP = `量價齊揚：RVOL ≥ 1.5、推進效率 ≥ 1，而且今天上漲——放量的同時價格確實被推上去。${EFF}`;
export const SCREENER_HELP = "創新高＝收盤 ≥ 前 N 日最高收盤；創新低＝收盤 ≤ 前 N 日最低收盤；均線多頭排列＝5 日線 ＞ 20 日線 ＞ 60 日線。RVOL、量比、量價齊揚、爆量推進、爆量沒推進，滑鼠移到條件名稱上就有說明。";

const FIN_SRC = "財報取最新公布的一季，估值用最近一天收盤。";
/** 估值與財務體質（lib/fin 的 Metric）→ 說明 */
export const FIN_HELP = {
  per: "本益比＝股價 ÷ 近四季每股盈餘，用證交所、櫃買中心公布的數字。近四季虧損就沒有本益比。",
  pbr: "股價淨值比＝股價 ÷ 每股淨值。低於 1 代表股價比帳面淨值還低。",
  yld: "殖利率＝最近年度配發的股利 ÷ 股價，用證交所、櫃買中心公布的數字。股利是過去發的，不代表明年還有。",
  roe: "ROE（股東權益報酬率）＝近四季獲利 ÷ 股東權益，公司用股東的錢賺錢的效率。這裡用股價淨值比 ÷ 本益比換算；近四季虧損就不顯示。",
  gm: "毛利率＝（營收－營業成本）÷ 營收，今年以來累計。",
  om: "營益率＝本業的營業利益 ÷ 營收，今年以來累計。",
  debt: "負債比＝總負債 ÷ 總資產。越高代表越靠借錢與應付款營運；各產業正常水準差很多，要跟同業比。",
  cur: "流動比＝流動資產 ÷ 流動負債。低於 100% 代表一年內要還的比一年內能變現的多，要留意週轉。",
} as const;
export const CASH_HELP = {
  ocf: "營業活動現金流：最近四季靠本業實際收進（負數是流出）的現金。長期比獲利少很多，代表賺的錢卡在應收帳款或存貨。",
  fcf: "自由現金流＝營業活動現金流－買廠房設備的支出，是真正可以拿來配息、還債的錢。擴廠期間變負數很常見。",
};
const NOT_SIGNAL = "這是用來篩掉不想要的公司，還沒回測過，不是買進訊號。";
export const FIN_COND_HELP = `${FIN_SRC}缺資料或近四季虧損的股票，碰到需要那個數字的條件就不會入選。${NOT_SIGNAL}`;

/** 選股條件（lib/conditions 的 id）→ 說明 */
const UT_HELP = "跟個股 K 線「熱門腳本 → UT Bot 買賣訊號」同一套算法（日K、敏感度 1、ATR 10）：今天收盤（盤中用現價）由下往上穿過 ATR 移動停損線＝買訊，往下穿＝賣訊。盤中價格還在動，訊號可能收盤前消失，以收盤為準。";
const VCP_BASE = "VCP 波動收縮（Minervini）：①強勢趨勢：收盤站上 50／150／200 日線、50 > 150 > 200、200 日線比 20 天前高、比 52 週低點高 30% 以上、離 52 週高點 25% 以內 ②回檔一次比一次淺：前 75 天切三段（每段 25 天），(最高−最低)÷最高 第一段 ≥ 10%、逐段變淺、最後一段 ≤ 10% ③量縮：10 日均量 < 50 日均量 × 0.7 ④250 日漲幅贏過加權指數。樞紐點＝最後一段最高價。三段等長是近似算法，突破也可能失敗，記得設停損。";
const VCP_BRK = `VCP 突破：符合下列條件，而且今天收盤由下往上突破樞紐點、量 > 50 日均量 1.5 倍、≥ 500 張。盤中價格還在動，以收盤為準。${VCP_BASE}`;
const VCP_SET = `VCP 整理中：還沒突破、收盤仍在樞紐點以下的候選股（50 日均量 ≥ 500 張），可以先加自選等突破。${VCP_BASE}`;
export const COND_HELP: Record<string, string> = {
  vr2: VR_HELP, vshrink: VR_HELP, rvol2: RVOL_HELP, rvol3: RVOL_HELP, vpu: VPU_HELP, push: PUSH_HELP, stall: STALL_HELP, utbuy: UT_HELP, utsell: UT_HELP, vcpbrk: VCP_BRK, vcpset: VCP_SET,
  pelow: `本益比低於同產業的中位數（只跟近四季有賺錢的同業比，同業至少 5 檔）。${FIN_HELP.per}`,
  pe15: FIN_HELP.per, pb1: FIN_HELP.pbr, yld5: FIN_HELP.yld, profit: "近四季每股盈餘合計是正的（有本益比）。", roe10: FIN_HELP.roe, roe15: FIN_HELP.roe,
  debt50: `${FIN_HELP.debt}金融保險業負債比本來就高，這個條件不列入。`,
};

/** 強勢訊號標籤 → 說明（沒有的回傳 undefined） */
export function tagHelp(tag: string): string | undefined {
  if (tag === "爆量推進") return PUSH_HELP;
  if (tag === "爆量沒推進") return STALL_HELP;
  if (tag.startsWith("量增")) return `${tag}：今日成交量是近 5 日平均量的這個倍數（量比）。`;
  if (tag === "逼近漲停") return "股價離漲停價不到 1.5%。";
  if (tag === "漲停鎖住") return "成交在漲停價，而且賣方沒有掛單。";
  if (tag === "漲停打開") return "今天曾經碰到漲停價，但目前已經打開、成交在漲停價以下。";
  return undefined;
}
