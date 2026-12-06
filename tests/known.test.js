/* ============================================================================
 * tests/known.test.js — 已知答案測試集（程式碼審查時建立）
 * ----------------------------------------------------------------------------
 * 執行：node tests/known.test.js            （只列失敗與總結）
 *       node tests/known.test.js --verbose  （逐項列出「預期／實際／是否通過」）
 *
 * 每一題的預期答案都來自課本、手算，或用 scipy（HiGHS）／networkx 獨立驗證過；
 * 標「回歸」的題目是這次審查找到並修好的 bug，用來防止再犯。
 * ==========================================================================*/
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
['fraction', 'model', 'solver', 'goal', 'network', 'parser', 'ai'].forEach((name) => {
  const file = 'assets/js/' + name + '.js';
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file });
});
const { Frac, solver: S, model: M, goal: G, network: N, parser: P } = globalThis.LPC;
const verbose = process.argv.includes('--verbose');

let passed = 0;
let failed = 0;
const rows = [];
function check(group, name, expected, actual, ok) {
  const pass = ok === undefined ? String(expected) === String(actual) : Boolean(ok);
  if (pass) passed += 1;
  else failed += 1;
  rows.push({ group, name, expected: String(expected), actual: String(actual), pass });
}

const lp = (m, o) => S.solveLP(m, o || {});
const ip = (m, o) => S.solveInteger(m, o || {});
const str = (list) => (list ? list.map(String).join(', ') : '—');

/* ---------------- 一般線性規劃 ---------------- */
let r = lp({ sense: 'max', c: ['3', '5'], constraints: [{ a: ['1', '0'], op: '<=', b: '4' }, { a: ['0', '2'], op: '<=', b: '12' }, { a: ['3', '2'], op: '<=', b: '18' }] });
check('一般 LP', 'Wyndor（Hillier）Z*', '36', r.z);
check('一般 LP', 'Wyndor 最佳解', '2, 6', str(r.x));
check('一般 LP', 'Wyndor 影子價格', '0, 3/2, 1', str(r.duals));
check('一般 LP', 'Wyndor 限制式 2 右端值範圍 [6, 18]', '6 ~ 18', 12 - Number(r.constraints[1].range.down) + ' ~ ' + (12 + Number(r.constraints[1].range.up)));
check('一般 LP', 'Wyndor x1 目標係數範圍 [0, 7.5]', '0 ~ 7.5', 3 - Number(r.varInfo[0].objRange.down) + ' ~ ' + (3 + Number(r.varInfo[0].objRange.up)));

r = lp({ sense: 'min', c: ['30', '20'], constraints: [{ a: ['3', '1'], op: '>=', b: '18' }, { a: ['1', '2'], op: '>=', b: '16' }] });
check('一般 LP', '飼料配方（最小化、≥）Z*', '240', r.z);
check('一般 LP', '飼料配方影子價格（成本面）', '8, 6', str(r.duals));

r = lp({ sense: 'max', c: ['2', '3'], constraints: [{ a: ['1', '1'], op: '=', b: '5' }, { a: ['1', '0'], op: '<=', b: '3' }] });
check('一般 LP', '等式限制式', '15 @ 0, 5', String(r.z) + ' @ ' + str(r.x));

/* ---------------- 無可行解／無界 ---------------- */
check('特殊狀態', '無可行解：x+y≤2 且 x+y≥5', 'infeasible', lp({ sense: 'max', c: ['1', '1'], constraints: [{ a: ['1', '1'], op: '<=', b: '2' }, { a: ['1', '1'], op: '>=', b: '5' }] }).status);
check('特殊狀態', '無界：max x+y, x−y≤2', 'unbounded', lp({ sense: 'max', c: ['1', '1'], constraints: [{ a: ['1', '-1'], op: '<=', b: '2' }] }).status);
check('特殊狀態', '沒有限制式、目標可增加 → 無界', 'unbounded', lp({ sense: 'max', c: ['1'], constraints: [] }).status);
check('特殊狀態', '等式互相矛盾 → 無可行解', 'infeasible', lp({ sense: 'min', c: ['1', '1'], constraints: [{ a: ['1', '1'], op: '=', b: '3' }, { a: ['2', '2'], op: '=', b: '7' }] }).status);

/* ---------------- 多重最佳解（回歸） ---------------- */
r = lp({ sense: 'max', c: ['1', '1'], constraints: [{ a: ['1', '1'], op: '<=', b: '2' }, { a: ['1', '-1'], op: '<=', b: '0' }] });
check('多重最佳解', '回歸：只有鬆弛變數檢定數為 0 時也要偵測到', true, r.alternative);
check('多重最佳解', '舉出的另一組解也是最佳解', '2', r.alternativeExample ? r.alternativeExample.reduce((s, v) => s.add(v), Frac.zero()) : '—');
r = lp({ sense: 'max', c: ['1', '0'], constraints: [{ a: ['1', '0'], op: '<=', b: '1' }, { a: ['1', '1'], op: '<=', b: '1' }] });
check('多重最佳解', '回歸：退化時檢定數為 0 但解唯一，不可誤報', false, r.alternative);
r = lp({ sense: 'max', c: ['2', '4'], constraints: [{ a: ['1', '2'], op: '<=', b: '8' }, { a: ['1', '0'], op: '<=', b: '6' }] });
check('多重最佳解', '目標與限制式平行（課本例）', true, r.alternative);

/* ---------------- 退化與循環 ---------------- */
r = lp({ sense: 'max', c: ['3/4', '-20', '1/2', '-6'], constraints: [{ a: ['1/4', '-8', '-1', '9'], op: '<=', b: '0' }, { a: ['1/2', '-12', '-1/2', '3'], op: '<=', b: '0' }, { a: ['0', '0', '1', '0'], op: '<=', b: '1' }] });
check('退化', 'Beale 循環例（Dantzig 規則會循環）', '5/4 @ 1, 0, 1, 0', String(r.z) + ' @ ' + str(r.x));
const km = []; for (let i = 0; i < 6; i++) { const a = []; for (let j = 0; j < 6; j++) a.push(j < i ? String(2 * 10 ** (i - j)) : j === i ? '1' : '0'); km.push({ a, op: '<=', b: String(100 ** i) }); }
check('退化', 'Klee–Minty n=6', String(100 ** 5), lp({ sense: 'max', c: Array.from({ length: 6 }, (_, j) => String(10 ** (5 - j))), constraints: km }).z);

/* ---------------- 負數（回歸） ---------------- */
r = lp({ sense: 'max', c: ['1', '1'], constraints: [{ a: ['1', '-1'], op: '>=', b: '-2' }, { a: ['1', '0'], op: '<=', b: '3' }] });
check('負數', 'x1−x2 ≥ −2 的 Z*', '8', r.z);
check('負數', '回歸：回報的是原式（≥、右端 −2、左側 −2）', '>= -2 -2', r.constraints[0].op + ' ' + r.constraints[0].rhs + ' ' + r.constraints[0].lhs);
check('負數', '回歸：影子價格 −1（右端從 −2 變 −1，Z 從 8 變 7）', '-1', r.constraints[0].shadow);
check('負數', '回歸：右端值允許範圍 (−∞, 3]', 'null / 5', r.constraints[0].range.down + ' / ' + r.constraints[0].range.up);
r = lp({ sense: 'min', c: ['1', '1'], nonNeg: false, constraints: [{ a: ['1', '1'], op: '>=', b: '-5' }, { a: ['1', '0'], op: '>=', b: '-3' }, { a: ['0', '1'], op: '<=', b: '10' }] });
check('負數', '自由變數 Z*', '-5', r.z);
check('負數', '自由變數：最佳解是一整段 → 多重最佳解', true, r.alternative);
r = lp({ sense: 'min', c: ['-3', '-2'], constraints: [{ a: ['-1', '-1'], op: '>=', b: '-4' }, { a: ['-1', '-3'], op: '>=', b: '-6' }] });
check('負數', '係數與右端都是負數', '-12 @ 4, 0', String(r.z) + ' @ ' + str(r.x));

/* ---------------- 小數與分數 ---------------- */
r = lp({ sense: 'max', c: ['0.5', '2/3'], constraints: [{ a: ['1', '1'], op: '<=', b: '10' }, { a: ['2', '1'], op: '<=', b: '15' }] });
check('小數分數', '0.5x + 2/3y', '20/3', r.z);
r = lp({ sense: 'min', c: ['0.3', '0.25'], constraints: [{ a: ['1', '1'], op: '>=', b: '1' }, { a: ['0.2', '0.6'], op: '>=', b: '0.4' }] });
check('小數分數', '0.3a + 0.25b（精確 1/4，沒有 0.2499999）', '1/4', r.z);
r = lp({ sense: 'max', c: ['1', '1'], constraints: [{ a: ['1/3', '1/7'], op: '<=', b: '1' }, { a: ['1/7', '1/3'], op: '<=', b: '1' }] });
check('小數分數', '1/3、1/7 係數的精確解', '21/5', r.z);

/* ---------------- 整數規劃 ---------------- */
r = ip({ sense: 'max', c: ['5', '4'], integer: [true, true], binary: [false, false], constraints: [{ a: ['6', '4'], op: '<=', b: '24' }, { a: ['1', '2'], op: '<=', b: '6' }] });
check('整數規劃', 'max 5x+4y（LP 鬆弛 21、整數解 20）', '20 @ 4, 0', String(r.z) + ' @ ' + str(r.x));
check('整數規劃', 'LP 鬆弛值', '21', r.lpRelaxation.z);
r = ip({ sense: 'max', c: ['8', '11', '6'], integer: [false, false, false], binary: [true, true, true], constraints: [{ a: ['5', '7', '4'], op: '<=', b: '14' }] });
check('整數規劃', '0-1 背包', '19 @ 1, 1, 0', String(r.z) + ' @ ' + str(r.x));
r = ip({ sense: 'min', c: ['3', '2'], integer: [true, true], binary: [false, false], constraints: [{ a: ['1', '1'], op: '>=', b: '3.5' }] });
check('整數規劃', '最小化整數', '8 @ 0, 4', String(r.z) + ' @ ' + str(r.x));
check('整數規劃', '無整數可行解：2x+2y=3', 'infeasible', ip({ sense: 'max', c: ['1', '1'], integer: [true, true], binary: [false, false], constraints: [{ a: ['2', '2'], op: '=', b: '3' }] }).status);
r = ip({ sense: 'max', c: ['1', '1'], integer: [true, true], binary: [false, false], constraints: [{ a: ['3', '3'], op: '<=', b: '10' }, { a: ['1', '-1'], op: '=', b: '0' }] }, { nodeLimit: 2 });
check('整數規劃', '回歸：節點上限內沒找到整數解 → 回報「未完成」而不是「無解」', 'limit', r.status);
const jn = 15;
r = ip({ sense: 'max', c: Array(jn).fill('1'), integer: Array(jn).fill(false), binary: Array(jn).fill(true), constraints: [{ a: Array(jn).fill('2'), op: '=', b: String(jn) }] }, { nodeLimit: 300 });
check('整數規劃', '回歸：Jeroslow 題在上限內停下 → limit 並附說明', 'limit / 不代表無解', r.status + ' / ' + ((r.message || '').includes('不代表無解') ? '不代表無解' : r.message || '（沒有說明）'));
r = ip({ sense: 'min', c: ['1', '1'], nonNeg: false, integer: [false, false], binary: [true, false], constraints: [{ a: ['0', '1'], op: '>=', b: '0' }] });
check('整數規劃', '回歸：自由變數 + 0-1 變數，0-1 不可取負值', 'optimal 0, 0', r.status + ' ' + str(r.x));
r = ip({ sense: 'max', c: Array(25).fill('1'), integer: Array(25).fill(false), binary: Array(25).fill(true), constraints: [{ a: Array(25).fill('2'), op: '=', b: '25' }] }, { nodeLimit: 1e6, timeLimitMs: 300 });
check('整數規劃', '時間上限生效（不會卡住頁面）', 'limit', r.status);

/* ---------------- 極端輸入 ---------------- */
let t0 = Date.now();
let message = '';
try { Frac.parse('1e999999999'); } catch (error) { message = error.message; }
check('極端輸入', '回歸：1e999999999 立即拒絕（原本卡 14 秒）', '拒絕且 < 50 ms', (message ? '拒絕' : '接受') + (Date.now() - t0 < 50 ? '且 < 50 ms' : '，花了 ' + (Date.now() - t0) + ' ms'));
check('極端輸入', '1e-300 仍可使用', '1e-300', Frac.parse('1e-300').toNumber());
check('極端輸入', '回歸：超大分子分母的近似值不是 NaN', '3.333', new Frac(10n ** 400n + 1n, 3n * 10n ** 399n).toNumber().toFixed(3));
r = lp({ sense: 'max', c: ['1e200', '1'], constraints: [{ a: ['1e-200', '1'], op: '<=', b: '1' }] });
check('極端輸入', '1e200 與 1e-200 混用仍精確', '1' + '0'.repeat(400), r.z);
t0 = Date.now();
const big = []; let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
for (let i = 0; i < 80; i++) big.push({ a: Array.from({ length: 60 }, () => String(Math.floor(rnd() * 20) + 1)), op: '<=', b: String(Math.floor(rnd() * 1000) + 100) });
r = lp({ sense: 'max', c: Array.from({ length: 60 }, () => String(Math.floor(rnd() * 30) + 1)), constraints: big });
check('極端輸入', '60 變數 × 80 限制式（上限規模）可在 3 秒內解完', 'optimal < 3000 ms', r.status + (Date.now() - t0 < 3000 ? ' < 3000 ms' : ' ' + (Date.now() - t0) + ' ms'));

/* ---------------- 目標規劃 ---------------- */
const gp = G.solve(G.create({ varNames: ['x1', 'x2'], hard: [{ a: ['1', '1'], op: '<=', b: '12' }], goals: [
  { a: ['1', '1'], op: '>=', target: '10', under: { p: '1', w: '1' }, over: { p: '', w: '1' } },
  { a: ['1', '0'], op: '<=', target: '4', under: { p: '', w: '1' }, over: { p: '2', w: '1' } },
  { a: ['0', '1'], op: '<=', target: '3', under: { p: '', w: '1' }, over: { p: '3', w: '1' } }] }));
check('目標規劃', '優先順序 P1/P2/P3 各層最佳值', '0, 0, 3', gp.levels.map((l) => l.optimum).join(', '));

/* ---------------- 網路模型（答案經 networkx 驗證） ---------------- */
const net = (key) => N.solve(P.parse(P.SAMPLE_TEXTS[key]).network);
r = net('shortest');
check('網路模型', '最短路徑範例', '38 @ 1-3-4-7', String(r.z) + ' @ ' + r.path.nodes.join('-'));
r = net('maxflow');
check('網路模型', '最大流量範例（＝最小切割容量）', '10 = 10', String(r.maxFlow) + ' = ' + String(r.cut.capacity));
check('網路模型', '轉運問題範例（供不應求）', '10043', net('transship').z);

/* ---------------- 自然語言與數學式建模 ---------------- */
const nl = (text) => {
  const parsed = P.parse(text);
  if (!parsed.ok) return 'not ok';
  const input = M.toSolverInput(parsed.model);
  const solved = input.integer.some(Boolean) || input.binary.some(Boolean) ? S.solveInteger(input) : S.solveLP(input);
  return solved.status === 'optimal' ? String(solved.z) : solved.status;
};
check('文字建模', '生產組合範例', '2000', nl(P.SAMPLE_TEXTS.production));
check('文字建模', '飼料配方範例', '240', nl(P.SAMPLE_TEXTS.diet));
check('文字建模', '回歸：「椅子需 2 單位」省略資源名稱', '600000', nl('某公司生產桌子與椅子。桌子每張利潤 1,200 元，椅子每張利潤 800 元。每張桌子需木材 3 單位，椅子需 2 單位，木材共有 1,500 單位。每張桌子需工時 2 小時，椅子 4 小時，工時共 1,600 小時。求最大利潤。'));
check('文字建模', '回歸：「Y 含 2 單位」省略營養素名稱', '34', nl('飼料 X 每公斤成本 3 元，飼料 Y 每公斤成本 2 元。每公斤 X 含蛋白質 4 單位、Y 含 2 單位，蛋白質至少需要 40 單位。每公斤 X 含脂肪 1 單位、Y 含 3 單位，脂肪至少 30 單位。求最小成本。'));
check('數學式', '課本格式 Max Z = 3x1 + 5x2 / s.t.', '36', nl('Max Z = 3x1 + 5x2\ns.t.\n  x1 <= 4\n  2x2 <= 12\n  3x1 + 2x2 <= 18\n  x1, x2 >= 0'));
check('數學式', '單行：max 3x+5y s.t. …', '36', nl('max 3x+5y s.t. x<=4, 2y<=12, 3x+2y<=18'));
check('數學式', '全形字與中文標籤', '27', nl('最大化：Ｚ＝３ｘ＋５ｙ\n人力：ｘ＋２ｙ ≤ １０\n原料： 3x + y ≤ 15'));
check('數學式', '雙邊不等式 2 ≤ x ≤ 5', '8', nl('max x + y\n2 <= x <= 5\n1 <= y <= 3'));
check('數學式', '負係數與負右端', '9/2', nl('max z = 3x1 - 2x2\nx1 + x2 <= 4\n-x1 + 2x2 >= -2\nx1 - x2 <= 1'));
check('數學式', '分數係數 1/2x', '20/3', nl('max 1/2x + 2/3y\nx + y <= 10\n2x + y <= 15'));
check('數學式', '自由變數（x free）', '-5', nl('min x + y\nx + y >= -5\nx >= -3\ny <= 10\nx free\ny free'));
check('數學式', '整數宣告', '20', nl('max 5x + 4y\n6x + 4y <= 24\nx + 2y <= 6\nx, y integer'));
check('數學式', '0-1 宣告', '19', nl('max 8a + 11b + 6c\n5a + 7b + 4c <= 14\na, b, c binary'));
check('數學式', '科學記號係數 1e3x', '30000', nl('max 1e3x + 2e3y\nx + y <= 1.5e1'));
check('數學式', '速記格式仍走原本的解析', 'shorthand', P.parse('max\n利潤 30 50\n人力 2 3 <= 120\n原料 1 2 <= 80').mode);
check('數學式', '一般中文題目不會被誤判成數學式', 'natural', P.parse(P.SAMPLE_TEXTS.production).mode);

/* ---------------- 安全性 ---------------- */
const evil = '<img src=x onerror=alert(1)>';
const html = M.modelHTML(M.create({ sense: 'max', varNames: [evil, 'y'], c: ['1', '1'], integer: [true, false], binary: [false, true], constraints: [] }));
check('安全性', '回歸：整數／0-1 變數名稱會被跳脫', '沒有 <img', html.includes('<img') ? '含有 <img' : '沒有 <img');
check('安全性', 'escapeHTML 也跳脫單引號', '&#39;', M.escapeHTML("'"));
const token = Buffer.from(JSON.stringify({ v: [{ a: 1 }, 5], c: [{}, null], r: [[['1', '1'], '<=', { x: 1 }, 7]] })).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decoded = M.decode(token);
check('安全性', '回歸：分享連結的非字串欄位整理成安全值', 'x1|5 / b=0 / label=7', decoded.varNames.join('|') + ' / b=' + decoded.constraints[0].b + ' / label=' + decoded.constraints[0].label);
check('安全性', '分享連結超過 60 個變數 → 拒絕', 'null', M.decode(Buffer.from(JSON.stringify({ v: Array(61).fill('x'), c: [], r: [] })).toString('base64')));

/* ---------------- 輸出 ---------------- */
if (process.argv.includes('--json')) {
  console.log(JSON.stringify(rows));
  process.exit(failed ? 1 : 0);
}
if (verbose) {
  let group = '';
  rows.forEach((row) => {
    if (row.group !== group) {
      group = row.group;
      console.log('\n【' + group + '】');
    }
    console.log((row.pass ? '  ✓ ' : '  ✗ ') + row.name + '\n      預期：' + row.expected + '\n      實際：' + row.actual);
  });
} else {
  rows.filter((row) => !row.pass).forEach((row) => console.log('  ✗ [' + row.group + '] ' + row.name + '\n      預期：' + row.expected + '\n      實際：' + row.actual));
}
console.log('\n已知答案測試：通過 ' + passed + ' 項，失敗 ' + failed + ' 項');
process.exit(failed ? 1 : 0);
