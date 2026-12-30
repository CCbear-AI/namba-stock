// 持股計算的算例檢查：npm run portfolio-check
import assert from "node:assert/strict";
import { buildBook, calcFee, calcTax, checkTrade, corr, netSell, returns, sizeFor, stats, type Trade, type TradeKind } from "../lib/portfolio";

let k = 0;
const T = (d: string, c: string, t: TradeKind, q: number, p: number, fee = 0, tax = 0): Trade => ({ id: String(k++), d, c, t, q, p, fee, tax });
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);
const S = { disc: 1, min: 20 };

// 費用：100 元 × 1000 股 → 手續費 142、稅 300；ETF 稅 100；債券 ETF 0；當沖 150；最低 20
assert.equal(calcFee(100_000, S), 142); assert.equal(calcFee(1000, S), 20);
assert.equal(calcTax(100_000, "2330"), 300); assert.equal(calcTax(100_000, "0050"), 100);
assert.equal(calcTax(100_000, "00679B"), 0); assert.equal(calcTax(100_000, "2330", true), 150);
assert.equal(netSell("2330", 1000, 100, S), 100_000 - 142 - 300);

// 分批買、分批賣：均價 110，賣一半 @120 賺 10000，再全賣 @100 賠 10000 → 一趟、打平
let b = buildBook([T("2026-01-02", "2330", "buy", 1000, 100), T("2026-01-05", "2330", "buy", 1000, 120), T("2026-01-06", "2330", "sell", 1000, 120)]);
near(b.positions[0].avg, 110); near(b.positions[0].cost, 110_000); near(b.positions[0].realized, 10_000); assert.equal(b.rounds.length, 0);
b = buildBook([T("2026-01-02", "2330", "buy", 1000, 100), T("2026-01-05", "2330", "buy", 1000, 120), T("2026-01-06", "2330", "sell", 1000, 120), T("2026-01-12", "2330", "sell", 1000, 100)]);
assert.equal(b.rounds.length, 1); near(b.rounds[0].pnl, 0); assert.equal(b.rounds[0].days, 10); assert.equal(b.positions.length, 0);

// 費用進成本與損益
b = buildBook([T("2026-01-02", "2330", "buy", 1000, 100, 142), T("2026-01-03", "2330", "sell", 1000, 110, 156, 330)]);
near(b.rounds[0].pnl, 110_000 - 156 - 330 - 100_142);

// 配股攤低成本；股利算進損益；賣光後才入帳的股利算回上一趟
b = buildBook([T("2026-01-02", "2330", "buy", 1000, 110), T("2026-02-02", "2330", "stk", 100, 0), T("2026-02-03", "2330", "div", 0, 500), T("2026-03-02", "2330", "sell", 1100, 100), T("2026-03-20", "2330", "div", 0, 300)]);
near(b.rounds[0].pnl, 800); near(b.rounds[0].div, 800); near(b.cash.reduce((s, x) => s + x.v, 0), 800);

// 同日先賣後買（當沖）、補登較早的紀錄（輸入順序不等於日期順序）
b = buildBook([T("2026-01-02", "2330", "sell", 1000, 105), T("2026-01-02", "2330", "buy", 1000, 100)]);
near(b.rounds[0].pnl, 5000); assert.equal(b.problems.length, 0);
b = buildBook([T("2026-01-05", "2330", "sell", 1000, 105), T("2026-01-02", "2330", "buy", 1000, 100)]);
near(b.rounds[0].pnl, 5000);

// 賣超：列為問題、不影響持股
b = buildBook([T("2026-01-02", "2330", "buy", 1000, 100), T("2026-01-05", "2330", "sell", 2000, 105)]);
assert.equal(b.problems.length, 1); assert.equal(b.positions[0].q, 1000);

// 勝率、賺賠比：+2000、+1000、−500 → 66.7%、賺賠比 3、期望 833
b = buildBook([[100, 102], [100, 101], [100, 99.5]].flatMap(([x, y], i) => [T(`2026-01-0${i + 1}`, "2330", "buy", 1000, x), T(`2026-01-0${i + 1}`, "2330", "sell", 1000, y)]));
const s = stats(b.rounds)!;
near(s.winRate, 2 / 3); near(s.payoff!, 3); near(s.breakeven!, 0.25); near(s.expect, 2500 / 3); assert.equal(s.maxLosing, 1);
near(s.lo, 0.2077, 1e-3); near(s.hi, 0.9385, 1e-3); // Wilson 2/3
assert.equal(stats([]), null);

// 部位大小：每多買一股就會超過其中一個上限
const free = { disc: 0, min: 0 };
let z = sizeFor("00679B", 100, 90, 10_000, 1e9, free)!; assert.equal(z.q, 1000); assert.equal(z.limit, "risk");
z = sizeFor("00679B", 100, 90, 10_000, 50_000, free)!; assert.equal(z.q, 500); assert.equal(z.limit, "size");
z = sizeFor("2330", 100, 90, 10_000, 1e9, S)!; assert.ok(z.loss <= 10_000 && z.q < 1000 && z.q > 940);
assert.equal(sizeFor("2330", 100, 100, 1, 1, S), null);

// 相關係數與缺值
const a = Array.from({ length: 60 }, (_, i) => Math.sin(i) / 100);
near(corr(a, a.map((x) => x * 2))!, 1); near(corr(a, a.map((x) => -x))!, -1); assert.equal(corr(a.slice(0, 30), a.slice(0, 30)), null);
assert.deepEqual(returns([100, null, 100, 25]), [null, null, null]);

assert.equal(checkTrade(T("2026-01-02", "2330", "buy", 1000, 100)), null);
assert.ok(checkTrade({ ...T("2026-01-02", "2330", "buy", 1000, 100), q: "1000" }));
assert.ok(checkTrade(T("2026-13-02", "2330", "buy", 1000, 100)));
console.log("持股計算檢查通過");
