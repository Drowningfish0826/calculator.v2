// 在 Node 載入計算器的引擎（給交叉驗證腳本用）
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const ROOT = path.resolve(__dirname, '..', '..', 'assets', 'js');
['fraction', 'model', 'solver', 'goal', 'network', 'parser'].forEach((name) => {
  vm.runInThisContext(fs.readFileSync(path.join(ROOT, name + '.js'), 'utf8'), { filename: name + '.js' });
});
module.exports = globalThis.LPC;
