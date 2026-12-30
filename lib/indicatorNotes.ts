// 技術指標的實測標示（K 線指標選單用）。
// 2026-12-30 用 archive/ 5 年日 K（含下市股）、每個指標的預設參數與常見用法測一次：
// 收盤出訊號、隔天開盤買、抱 20 個交易日，跟同一天其他股票的平均比（20 日均成交值 ≥ 5,000 萬）。
// 同日補測 MI（週期改 25 後）、成交量、POC、波動類，並用修正後的公式重測一目均衡表、CRSI、MFI、EOM，標示不變。
// 沒列在這裡＝樣本太少（VCP）、日 K 上沒有固定意義（VWAP），或只有賣訊可用來避開；不代表買訊有效。

/** 落後：[起漲後幾天才出買訊, 出買訊時波段漲幅已走掉幾 %]（中位數；走掉 45% 以上才標） */
const LAG: Record<string, [number, number]> = {
  ma: [26, 50], ema: [13, 47], kc: [17, 58], dc: [16, 55], ichimoku: [16, 48], supertrend: [11, 51], ce: [7, 45], trix: [23, 49],
  chop: [14, 58], er: [19, 51], abs: [18, 49], cmf: [13, 47], sqz: [23, 48], smc: [32, 62], srb: [34, 62], tlb: [16, 51], macdmtf: [19, 47],
};
/** 無效：照最常見的用法，買訊、賣訊之後的表現都跟同日平均分不出差別（或方向相反） */
const NONE = new Set([
  "wma", "vwma", "hma", "dema", "tema", "smma", "lsma", "alma", "kc", "env", "sar", "supertrend", "ce",
  "macd", "kd", "stochrsi", "roc", "mom", "trix", "bias", "coppock", "kst", "fisher", "ppo", "rvgi", "bbp", "bop", "crsi", "tsi",
  "adx", "er", "abs", "rvol", "obv", "mfi", "cmf", "ad", "cho", "efi", "eom", "pvt", "vo", "nv", "kvo", "wvf", "utbot", "smcob", "macdmtf",
  "mi", "vol", "poc", "cv",
]);
/** 強勢≠該賣：高檔「賣訊」之後 20 天，平均反而多贏同日平均幾個百分點 */
const STRONG: Record<string, number> = {
  boll: 0.5, rsi: 0.7, kd: 1.4, stoch: 0.7, cci: 0.4, wr: 0.4, uo: 1.2, cmo: 0.3, smi: 0.4, wt: 0.8, bbrsi: 0.8, smcpd: 1.1,
};
/** 只看波動：能預測之後波動大不大，不能判斷漲跌 */
const VOLATILITY = new Set(["atr", "natr", "std", "hv", "bbw"]);
/** 同一個指標有好幾種用法時，說明標示指的是哪一種 */
const EXTRA: Record<string, string> = {
  ma: "指 20×60 日交叉",
  ichimoku: "指突破雲帶",
  macd: "指 DIF×DEA 交叉；DIF 跌破 0 軸之後偏弱，可用來避開",
  kd: "「無效」指不分高低檔的交叉",
  vol: "指 5 日均量升破 20 日均量",
  poc: "指股價穿越 POC；跌破價值區下緣之後偏弱，可用來避開",
  ema: "死亡交叉之後偏弱，可用來避開",
  srb: "帶量跌破支撐之後偏弱，可用來避開",
  tlb: "跌破之後偏弱，可用來避開",
};

export type IndTag = "落後" | "無效" | "強勢≠該賣" | "只看波動";
export function indicatorNote(id: string): { tags: IndTag[]; text: string } {
  const tags: IndTag[] = [], parts: string[] = [];
  const lag = LAG[id], strong = STRONG[id];
  if (lag) { tags.push("落後"); parts.push(`起漲後約 ${lag[0]} 天才出買訊，漲幅已走掉約 ${lag[1]}%`); }
  if (NONE.has(id)) tags.push("無效");
  if (VOLATILITY.has(id)) { tags.push("只看波動"); parts.push("可看之後波動大不大，不能判斷漲跌"); }
  if (strong) { tags.push("強勢≠該賣"); parts.push(`高檔是強勢，不等於該賣：賣訊後 20 天平均反而多贏同日平均 ${strong} 個百分點`); }
  if (EXTRA[id]) parts.push(EXTRA[id]);
  return { tags, text: parts.join("；") };
}
