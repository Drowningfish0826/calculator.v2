"""目標規劃：隨機題目，用 scipy 逐層（字典序）求解，比對每一層的最佳值。"""
import json, os, random, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
import tempfile
TMP = tempfile.gettempdir()
import numpy as np
from fractions import Fraction
from scipy.optimize import linprog, milp, LinearConstraint, Bounds
random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
specs = []
for _ in range(400):
    n = random.randint(1, 4); m = random.randint(1, 5); h = random.randint(0, 3)
    hard = [{'a': [str(random.randint(0, 6)) for _ in range(n)], 'op': random.choice(['<=', '<=', '>=', '=']), 'b': str(random.randint(0, 40))} for _ in range(h)]
    goals = []
    for g in range(m):
        op = random.choice(['>=', '<=', '='])
        goal = {'a': [str(random.randint(-2, 7)) for _ in range(n)], 'op': op, 'target': str(random.randint(-5, 50))}
        pr = lambda: {'p': str(random.randint(1, 3)), 'w': str(random.choice([1, 1, 2, 3, '1/2', '2.5']))} if random.random() < 0.8 else {'p': '', 'w': '1'}
        goal['under'] = pr() if op != '<=' or random.random() < 0.2 else {'p': '', 'w': '1'}
        goal['over'] = pr() if op != '>=' or random.random() < 0.2 else {'p': '', 'w': '1'}
        if g > 0 and random.random() < 0.2:
            goal['dev'] = 'd%d%s' % (random.randint(1, g), random.choice('+-'))
        goals.append(goal)
    specs.append({'varNames': ['x%d' % (j + 1) for j in range(n)], 'hard': hard, 'goals': goals, 'integer': [random.random() < 0.3 for _ in range(n)]})
json.dump(specs, open(os.path.join(TMP, 'gp_in.json'), 'w'))
subprocess.run(['node', '-e', """
const L=require(process.argv[1]);const fs=require('fs');const specs=JSON.parse(fs.readFileSync(process.argv[2]));
fs.writeFileSync(process.argv[3], JSON.stringify(specs.map(s=>{const r=L.goal.solve(L.goal.create(s),{nodeLimit:4000});
return {status:r.status, levels:(r.levels||[]).map(l=>({p:l.p, opt:l.optimum.toNumber()})), values:(r.values||[]).map(v=>v.toNumber()), warnings:r.warnings, errors:r.errors};})));
""", os.path.join(HERE, 'load.js'), os.path.join(TMP, 'gp_in.json'), os.path.join(TMP, 'gp_out.json')], check=True)
ours = json.load(open(os.path.join(TMP, 'gp_out.json')))
F = lambda s: float(Fraction(s))
bad = []
stat = {}
for i, (s, o) in enumerate(zip(specs, ours)):
    n = len(s['varNames']); m = len(s['goals']); W = n + 2 * m
    rows, lo, hi = [], [], []
    for r in s['hard']:
        a = [F(v) for v in r['a']] + [0] * (2 * m); b = F(r['b'])
        rows.append(a); lo.append(-np.inf if r['op'] == '<=' else b); hi.append(np.inf if r['op'] == '>=' else b)
    for g, goal in enumerate(s['goals']):
        a = [F(v) for v in goal['a']] + [0] * (2 * m)
        a[n + 2 * g] = 1; a[n + 2 * g + 1] = -1
        if goal.get('dev'):
            k = int(goal['dev'][1:-1]) - 1; a[n + 2 * k + (0 if goal['dev'][-1] == '-' else 1)] += 1
        rows.append(a); lo.append(F(goal['target'])); hi.append(F(goal['target']))
    levels = {}
    for g, goal in enumerate(s['goals']):
        for side, col in (('under', n + 2 * g), ('over', n + 2 * g + 1)):
            p = goal[side]['p']
            if p:
                levels.setdefault(int(p), np.zeros(W))[col] += F(goal[side]['w'])
    integ = np.array([1 if (j < n and s['integer'][j]) else 0 for j in range(W)])
    status = 'optimal'; opts = []
    R, L_, H = list(rows), list(lo), list(hi)
    for p in sorted(levels):
        c = levels[p]
        r = milp(c, constraints=LinearConstraint(np.array(R), np.array(L_), np.array(H)), integrality=integ, bounds=Bounds(np.zeros(W), np.full(W, np.inf)))
        if r.status != 0:
            status = {2: 'infeasible', 3: 'unbounded'}.get(r.status, 'other'); break
        opts.append(r.fun)
        R.append(list(c)); L_.append(-np.inf); H.append(r.fun + 1e-7 * max(1, abs(r.fun)))
    if not levels:
        r = milp(np.zeros(W), constraints=LinearConstraint(np.array(R), np.array(L_), np.array(H)), integrality=integ, bounds=Bounds(np.zeros(W), np.full(W, np.inf)))
        status = 'optimal' if r.status == 0 else 'infeasible'
    stat[status] = stat.get(status, 0) + 1
    if status == 'infeasible' and o['status'] == 'optimal' and o['values']:
        # HiGHS 的 MILP 偶爾因容許誤差誤判不可行：直接檢查我們的解是否滿足所有限制式
        v = np.array(o['values'])
        okrows = all((l - 1e-9 <= float(np.dot(row, v)) <= h + 1e-9) for row, l, h in zip(rows, lo, hi)) and (v >= -1e-12).all()
        if okrows:
            stat['scipy-numeric'] = stat.get('scipy-numeric', 0) + 1
            continue
    if status != o['status']:
        bad.append((i, 'status', status, o['status'], o.get('errors'))); continue
    if status == 'optimal':
        ourOpt = [l['opt'] for l in o['levels']]
        if len(ourOpt) != len(opts) or any(abs(a - b) > 1e-4 * max(1, abs(b)) for a, b in zip(ourOpt, opts)):
            bad.append((i, 'levels', opts, ourOpt))
print('gp stats', stat, 'mismatches', len(bad))
for b in bad[:6]: print('  ', b)
