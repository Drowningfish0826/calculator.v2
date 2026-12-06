// 讀入 JSON 模型清單，用專案的求解器求解，輸出結果
const L = require(require('path').join(__dirname, 'load.js'));
const fs = require('fs');
const models = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const S = L.solver;
const out = models.map((m) => {
  const integer = (m.integer || []).some(Boolean) || (m.binary || []).some(Boolean);
  let r;
  const t = Date.now();
  try {
    r = integer ? S.solveInteger(m, { nodeLimit: m.nodeLimit || 4000 }) : S.solveLP(m, {});
  } catch (e) {
    return { status: 'error', message: e.message };
  }
  const o = { status: r.status, ms: Date.now() - t };
  if (r.x) {
    o.x = r.x.map((v) => v.toNumber());
    o.xs = r.x.map(String);
    o.z = r.z.toNumber();
    o.zs = String(r.z);
    o.alternative = r.alternative;
  }
  if (r.constraints && r.constraints.length && r.status === 'optimal' && !integer) {
    o.cons = r.constraints.map((c) => ({ op: c.op, rhs: c.rhs.toNumber(), lhs: c.lhs.toNumber(), slack: c.slack.toNumber(), binding: c.binding, y: c.shadow.toNumber(), down: c.range && c.range.down !== null ? c.range.down.toNumber() : null, up: c.range && c.range.up !== null ? c.range.up.toNumber() : null, redundant: c.redundant }));
    o.vars = r.varInfo.map((v) => ({ basic: v.basic, rc: v.reducedCost.toNumber(), down: v.objRange && v.objRange.down !== null ? v.objRange.down.toNumber() : null, up: v.objRange && v.objRange.up !== null ? v.objRange.up.toNumber() : null, hasRange: !!v.objRange }));
  }
  return o;
});
fs.writeFileSync(process.argv[3], JSON.stringify(out));
