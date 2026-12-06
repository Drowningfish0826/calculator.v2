/* ============================================================================
 * tests/graphplay.test.js — 互動圖解（graphplay.js）檢測：node tests/graphplay.test.js
 * ----------------------------------------------------------------------------
 * 只檢查不需要瀏覽器的部分：拖曳刻度、右端值計算、試算模型不改原模型、
 * 變更清單、可行區域與試算的最佳解。
 * ==========================================================================*/
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
['fraction', 'model', 'solver', 'graph', 'graphplay'].forEach((name) => {
  const file = 'assets/js/' + name + '.js';
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file });
});
const { graphPlay: G, model: M } = globalThis.LPC;

let passed = 0;
let failed = 0;
const failures = [];
function check(name, condition, extra) {
  if (condition) passed += 1;
  else {
    failed += 1;
    failures.push('  ✗ ' + name + (extra === undefined ? '' : '  → ' + extra));
  }
}

/* 1. 拖曳刻度：依右端值大小決定每格多少 */
[['120', 1], ['3000', 10], ['80', 1], ['8', 0.1], ['8.5', 0.01], ['0.5', 0.001], ['0', 1], ['45000', 100], ['2.5', 0.01]].forEach(([value, step]) => {
  check('snapStep(' + value + ') = ' + step, Math.abs(G.snapStep(value) - step) < 1e-12, G.snapStep(value));
});
[['5', 1], ['120', 5], ['3000', 50], ['8.5', 0.01], ['30', 1]].forEach(([value, size]) => {
  check('buttonStep(' + value + ') = ' + size, Math.abs(G.buttonStep(value) - size) < 1e-12, G.buttonStep(value));
});
check('snapText：整數', G.snapText(207.4, 1) === '207');
check('snapText：小數不帶浮點誤差', G.snapText(0.1 + 0.2, 0.1) === '0.3', G.snapText(0.1 + 0.2, 0.1));
check('snapText：去掉多餘的 0', G.snapText(12.5, 0.01) === '12.5');
check('snapText：不出現 -0', G.snapText(-0.0001, 1) === '0');
check('snapText：十位刻度', G.snapText(3046, 10) === '3050');

/* 2. 通過某點的右端值 */
const model = M.create({
  sense: 'max', varNames: ['x1', 'x2'], c: ['30', '50'],
  constraints: [{ a: ['2', '3'], op: '<=', b: '120', label: '人力' }, { a: ['1', '2'], op: '<=', b: '80', label: '原料' }]
});
check('rhsThroughPoint：2·10 + 3·20 = 80', G.rhsThroughPoint(model.constraints[0], 10, 20) === 80);

/* 3. 試算模型不改原模型 */
const trial = G.trialModel(model, { 0: '150' });
check('trialModel：試算模型改了右端值', trial.constraints[0].b === '150');
check('trialModel：原模型不變', model.constraints[0].b === '120');
check('trialModel：不存在的序號被忽略', G.trialModel(model, { 9: '1' }).constraints.length === 2);

/* 4. 試算求解 */
const base = G.solveModel(model);
check('原模型 Z* = 2000', base.status === 'optimal' && base.z.toString() === '2000', base.z && base.z.toString());
const more = G.solveModel(G.trialModel(model, { 0: '207' }));
check('人力 207 → Z* = 2400（改成全做 A）', more.status === 'optimal' && more.z.toString() === '2400', more.z && more.z.toString());
const both = G.solveModel(G.trialModel(model, { 0: '207', 1: '90' }));
check('人力 207、原料 90 → Z* = 2700', both.status === 'optimal' && both.z.toString() === '2700', both.z && both.z.toString());
const ge = M.create({ sense: 'max', varNames: ['x', 'y'], c: ['1', '1'], constraints: [{ a: ['1', '1'], op: '<=', b: '10', label: '上限' }, { a: ['1', '0'], op: '>=', b: '4', label: '下限' }] });
check('拖到不可行 → 無可行解', G.solveModel(G.trialModel(ge, { 0: '2' })).status === 'infeasible');

/* 5. 變更清單 */
const list = G.changes(model, { 1: '90', 0: '120' });
check('changes：與原值相同的不列', list.length === 1 && list[0].index === 1, JSON.stringify(list));
check('changes：含名稱與前後值', list[0].label === '原料' && list[0].from === '80' && list[0].to === '90');
check('changes：數值相同但寫法不同也不算', G.changes(model, { 0: '120.0' }).length === 0);
check('changes：依序號排序', G.changes(model, { 1: '90', 0: '130' }).map((c) => c.index).join() === '0,1');

/* 6. 何時顯示圖解 */
check('canShow：兩個變數且有最佳解', G.canShow(model, base));
const three = M.create({ sense: 'max', varNames: ['x', 'y', 'z'], c: ['1', '1', '1'], constraints: [{ a: ['1', '1', '1'], op: '<=', b: '3' }] });
check('canShow：三個變數也顯示（切面）', G.canShow(three, G.solveModel(three)));
check('canShow：無可行解不顯示', !G.canShow(ge, { status: 'infeasible' }));

/* 7. 圖形：固定視窗、可拖曳的線 */
const view = LPC.graph.render({ model, result: base, draggable: true });
check('render：回傳 svg 與視窗', typeof view.svg === 'string' && view.window && view.plot, Object.keys(view).join());
check('render：每條限制式都有可拖曳的線', (view.svg.match(/class="constraint-hit"/g) || []).length === 2);
const fixed = LPC.graph.render({ model: trial, result: G.solveModel(trial), window: view.window });
check('render：可以固定視窗（拖曳時畫面不跳動）', JSON.stringify(fixed.window) === JSON.stringify(view.window));

/* 8. 三個以上變數：切面 */
const furniture = M.create({
  sense: 'max', varNames: ['x1', 'x2', 'x3'], c: ['60', '30', '20'],
  constraints: [
    { a: ['8', '6', '1'], op: '<=', b: '48', label: '木材' },
    { a: ['4', '2', '1.5'], op: '<=', b: '20', label: '塗裝' },
    { a: ['2', '1.5', '0.5'], op: '<=', b: '8', label: '木工' },
    { a: ['0', '1', '0'], op: '<=', b: '5', label: '桌子需求' }
  ]
});
furniture.meta = { variableLabels: ['書桌', '桌子', '椅子'] };
const fr = G.solveModel(furniture);
check('三變數例題 Z* = 280', fr.status === 'optimal' && fr.z.toString() === '280', fr.z && fr.z.toString());
const axes = G.defaultAxes(furniture, fr);
check('defaultAxes：選最佳解不為 0 的變數（書桌、椅子）', axes.join() === '0,2', axes.join());
check('defaultAxes：都是 0 時取前兩個', G.defaultAxes(furniture, { x: [0, 0, 0] }).join() === '0,1');
const fixedValues = fr.x.map((v) => v.toNumber());
const slice = G.sliceModel(furniture, [0, 1], fixedValues);
check('sliceModel：兩個變數、標籤用名稱', slice.varNames.join() === '書桌,桌子' && slice.c.join() === '60,30', slice.varNames.join());
check('sliceModel：其他變數移到右邊（木材 48 − 1×8 = 40）', slice.constraints[0].b === '40' && slice.constraints[0].a.join() === '8,6', JSON.stringify(slice.constraints[0]));
check('sliceModel：限制式數量與順序不變', slice.constraints.length === 4 && slice.constraints[3].label === '桌子需求');
check('sliceModel：原模型不變', furniture.constraints[0].b === '48' && furniture.varNames.length === 3);
check('sliceModel：兩變數時等於原模型', G.sliceModel(model, [0, 1], [30, 0]).constraints[0].b === '120');
const sliceSolved = G.solveModel(slice);
check('切面上的最佳解就是原最佳解的投影', sliceSolved.status === 'optimal' && sliceSolved.x[0].toNumber() === fixedValues[0] && sliceSolved.x[1].toNumber() === fixedValues[1] && sliceSolved.z.toNumber() + 20 * fixedValues[2] === 280,
  sliceSolved.x.map(String).join());
const projected = G.sliceResult(fr, [0, 2]);
check('sliceResult：投影到選的軸', projected.x[0] === fr.x[0] && projected.x[1] === fr.x[2] && projected.z === fr.z);
check('sliceResult：無可行解原樣傳回', G.sliceResult({ status: 'infeasible' }, [0, 1]).status === 'infeasible');
check('rhsThroughPoint：加上固定變數的部分', G.rhsThroughPoint(furniture.constraints[0], 1, 2, [0, 1], [0, 0, 8]) === 8 + 12 + 8);
const sliceView = LPC.graph.render({ model: G.sliceModel(furniture, [0, 1], fixedValues), result: G.sliceResult(fr, [0, 1]), draggable: true });
check('切面圖：只含 X、Y 係數的線都畫得出來', (sliceView.svg.match(/class="constraint-hit"/g) || []).length === 4);
const onlyZ = M.create({ sense: 'max', varNames: ['x', 'y', 'z'], c: ['1', '1', '1'], constraints: [{ a: ['1', '1', '0'], op: '<=', b: '4' }, { a: ['0', '0', '1'], op: '<=', b: '3', label: '只有 z' }] });
const oz = G.solveModel(onlyZ);
const ozView = LPC.graph.render({ model: G.sliceModel(onlyZ, [0, 1], oz.x.map((v) => v.toNumber())), result: G.sliceResult(oz, [0, 1]), draggable: true });
check('切面圖：不含 X、Y 的限制式不畫線、也不會讓區域消失', (ozView.svg.match(/class="constraint-hit"/g) || []).length === 1 && ozView.svg.includes('feasible'), ozView.svg.length);

failures.forEach((line) => console.log(line));
console.log('\n互動圖解檢測：通過 ' + passed + ' 項，失敗 ' + failed + ' 項');
process.exit(failed ? 1 : 0);
