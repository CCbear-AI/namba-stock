// 法人預估計算的算例檢查：npm run estimates-check
import assert from "node:assert/strict";
import { actualEps, checkEst, fwdPe, upside, viewOf, type Est } from "../lib/estimates";

let k = 0;
const E = (d: string, src: string, eps: Record<string, number>, tp?: number, c = "2330"): Est => ({ id: String(k++), c, d, src, eps, ...(tp === undefined ? {} : { tp }) });
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

// 上修只跟同來源、同年度比；輸入順序不等於日期順序；別檔股票不混進來
let v = viewOf([E("2026-12-01", "A", { 2026: 110, 2027: 130 }, 2000), E("2026-11-01", "A", { 2026: 100 }, 1600), E("2026-12-15", "B", { 2026: 50 }), E("2026-12-20", "A", { 2026: 1 }, 1, "2317")], "2330");
assert.deepEqual(v.map((x) => x.src), ["B", "A"]);
assert.equal(v[0].eps[0].x.rev, null); assert.equal(v[0].tp, null);
near(v[1].eps[0].x.rev!.pct!, 10); near(v[1].eps[0].x.rev!.diff, 10); assert.equal(v[1].eps[1].x.rev, null);
near(v[1].tp!.rev!.pct!, 25);

// 只更新目標價那次，不影響 EPS 的比較；EPS 日期保留原本那天
v = viewOf([E("2026-10-01", "A", { 2026: 10 }), E("2026-11-01", "A", { 2026: 8 }), E("2026-12-01", "A", {}, 100)], "2330");
near(v[0].eps[0].x.rev!.pct!, -20); assert.equal(v[0].eps[0].x.d, "2026-11-01"); assert.equal(v[0].d, "2026-12-01");

// 前值是虧損：不算百分比，只給差額；同一天兩筆以後輸入的為準
v = viewOf([E("2026-10-01", "A", { 2026: -2 }), E("2026-10-01", "A", { 2026: 1 })], "2330");
assert.equal(v[0].eps[0].x.rev!.pct, null); near(v[0].eps[0].x.rev!.diff, 3);

near(fwdPe(200, 10)!, 20); assert.equal(fwdPe(200, -1), null); assert.equal(fwdPe(0, 10), null);
near(upside(100, 120)!, 20); near(upside(100, 80)!, -20); assert.equal(upside(0, 80), null);

const q = [["25Q4", 9], ["26Q1", 1.1], ["26Q2", 2.2], ["26Q3", 3.3], ["26Q4", 4.4]].map(([a, b]) => ({ q: a as string, eps: b as number }));
assert.equal(actualEps(q, "2026"), 11); assert.equal(actualEps(q, "2025"), null); assert.equal(actualEps(q.slice(0, 4), "2026"), null);

assert.equal(checkEst(E("2026-12-01", "A", { 2026: 1 })), null);
assert.ok(checkEst(E("2026-12-01", "A", {}))); assert.ok(checkEst(E("2026-02-30", "A", { 2026: 1 }))); assert.ok(checkEst(E("2026-12-01", " ", { 2026: 1 })));
assert.ok(checkEst(E("2026-12-01", "A", { 2026: NaN }))); assert.ok(checkEst(E("2026-12-01", "A", {}, -5))); assert.ok(checkEst(null));
console.log("法人預估計算檢查通過");
