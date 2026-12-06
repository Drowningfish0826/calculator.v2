"""(1) 多重最佳解判斷 vs 真實最佳面；(2) 整數規劃 vs scipy milp。"""
import json, os, random, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
import tempfile
TMP = tempfile.gettempdir()
from fractions import Fraction
import numpy as np
from scipy.optimize import linprog, milp, LinearConstraint, Bounds

random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
F = lambda s: float(Fraction(s))

def gen(integer):
    n = random.randint(2, 4)
    m = random.randint(1, 5)
    cons = []
    for _ in range(m):
        a = [str(random.randint(-2, 6)) for _ in range(n)]
        op = random.choices(['<=', '>=', '='], [0.7, 0.22, 0.08])[0]
        b = str(random.randint(-3, 30))
        cons.append({'a': a, 'op': op, 'b': b})
    cons.append({'a': ['1'] * n, 'op': '<=', 'b': str(random.randint(5, 25))})
    c = [str(random.randint(-3, 8)) for _ in range(n)]
    if not integer and random.random() < 0.5:
        # 讓目標與某條限制式平行，製造多重最佳解
        k = random.choice(cons)
        c = [str(max(0, int(v))) for v in k['a']]
    mdl = {'sense': random.choice(['max', 'min']), 'c': c, 'nonNeg': True, 'constraints': cons}
    if integer:
        mdl['integer'] = [random.random() < 0.8 for _ in range(n)]
        mdl['binary'] = [False] * n
        if random.random() < 0.3:
            j = random.randrange(n); mdl['binary'][j] = True
    return mdl

def mats(m):
    n = len(m['c'])
    A, lo, hi = [], [], []
    for k in m['constraints']:
        A.append([F(v) for v in k['a']]); b = F(k['b'])
        lo.append(-np.inf if k['op'] == '<=' else b); hi.append(np.inf if k['op'] == '>=' else b)
    return np.array(A), np.array(lo), np.array(hi)

def lp(m, c, extra=None):
    n = len(m['c'])
    A, lo, hi = mats(m)
    Aub, bub, Aeq, beq = [], [], [], []
    for row, l, h in zip(A, lo, hi):
        if l == h: Aeq.append(row); beq.append(l)
        else:
            if h < np.inf: Aub.append(row); bub.append(h)
            if l > -np.inf: Aub.append(-row); bub.append(-l)
    if extra:
        Aeq.append(extra[0]); beq.append(extra[1])
    return linprog(c, A_ub=Aub or None, b_ub=bub or None, A_eq=Aeq or None, b_eq=beq or None, bounds=[(0, None)] * n, method='highs')

mode = sys.argv[2] if len(sys.argv) > 2 else 'alt'
N = 600
models = [gen(mode == 'ip') for _ in range(N)]
json.dump(models, open(os.path.join(TMP, 'ai_in.json'), 'w'))
subprocess.run(['node', os.path.join(HERE, 'run.js'), os.path.join(TMP, 'ai_in.json'), os.path.join(TMP, 'ai_out.json')], check=True)
ours = json.load(open(os.path.join(TMP, 'ai_out.json')))
bad = []; stats = {}
for i, (m, o) in enumerate(zip(models, ours)):
    n = len(m['c'])
    cvec = np.array([F(v) for v in m['c']]) * (-1 if m['sense'] == 'max' else 1)
    if mode == 'alt':
        r = lp(m, cvec)
        if r.status != 0 or o['status'] != 'optimal':
            continue
        zstar = r.fun
        spread = 0
        for j in range(n):
            e = np.zeros(n); e[j] = 1
            lo_ = lp(m, e, (cvec, zstar)); hi_ = lp(m, -e, (cvec, zstar))
            if lo_.status == 0 and hi_.status == 0:
                spread = max(spread, -hi_.fun - lo_.fun)
            elif hi_.status == 3:
                spread = 1e9
        truth = spread > 1e-7
        key = (truth, bool(o['alternative']))
        stats[key] = stats.get(key, 0) + 1
        if truth != bool(o['alternative']):
            bad.append((i, truth, o['alternative'], spread))
    else:
        A, lo, hi = mats(m)
        integrality = np.array([1 if (m['integer'][j] or m['binary'][j]) else 0 for j in range(n)])
        ub = np.array([1 if m['binary'][j] else np.inf for j in range(n)])
        r = milp(cvec, constraints=LinearConstraint(A, lo, hi), integrality=integrality, bounds=Bounds(np.zeros(n), ub))
        st = {0: 'optimal', 2: 'infeasible', 3: 'unbounded'}.get(r.status, 'other%d' % r.status)
        if st == 'other4':  # milp: unbounded or infeasible
            st = o['status'] if o['status'] in ('unbounded', 'infeasible') else st
        stats[st] = stats.get(st, 0) + 1
        if st != o['status']:
            bad.append((i, 'status', st, o['status'])); continue
        if st == 'optimal':
            z = -r.fun if m['sense'] == 'max' else r.fun
            if abs(z - o['z']) > 1e-6 * max(1, abs(z)):
                bad.append((i, 'z', z, o['zs']))
            for j in range(n):
                v = Fraction(o['xs'][j])
                if (m['integer'][j] or m['binary'][j]) and v.denominator != 1: bad.append((i, 'not-int', j, o['xs'][j]))
                if m['binary'][j] and v not in (0, 1): bad.append((i, 'not-binary', j, o['xs'][j]))
print(mode, 'stats', stats)
print('mismatches', len(bad))
for b in bad[:8]: print('  ', b)
json.dump([models[b[0]] for b in bad[:20]], open(os.path.join(TMP, 'bad_%s.json') % mode, 'w'))
