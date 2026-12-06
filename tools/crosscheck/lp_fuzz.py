"""隨機產生 LP，與 scipy (HiGHS) 比較：狀態、最佳值、可行性、影子價格斜率、目標係數範圍。"""
import json, os, random, subprocess, sys
HERE = os.path.dirname(os.path.abspath(__file__))
import tempfile
TMP = tempfile.gettempdir()
from fractions import Fraction
import numpy as np
from scipy.optimize import linprog

random.seed(int(sys.argv[1]) if len(sys.argv) > 1 else 1)
N = int(sys.argv[2]) if len(sys.argv) > 2 else 400

def num(kind):
    r = random.random()
    if kind == 'int':
        return str(random.randint(-6, 9))
    if r < 0.6:
        return str(random.randint(-5, 9))
    if r < 0.8:
        return str(random.choice([-1, 1]) * random.randint(1, 30) / 4)
    return f"{random.randint(-7, 9)}/{random.randint(1, 7)}"

def F(s):
    return float(Fraction(s))

def gen():
    n = random.randint(1, 5)
    m = random.randint(0, 6)
    nonneg = random.random() > 0.12
    cons = []
    for _ in range(m):
        a = [num('x') if random.random() > 0.25 else '0' for _ in range(n)]
        op = random.choices(['<=', '>=', '='], [0.6, 0.28, 0.12])[0]
        b = num('x') if random.random() > 0.2 else str(random.randint(0, 20))
        cons.append({'a': a, 'op': op, 'b': b})
    # 加上一個保證有界的框（多數情況）
    if random.random() < 0.7:
        cons.append({'a': ['1'] * n, 'op': '<=', 'b': str(random.randint(5, 40))})
        if not nonneg:
            cons.append({'a': ['1'] * n, 'op': '>=', 'b': str(-random.randint(5, 40))})
            for j in range(n):
                row = ['0'] * n; row[j] = '1'
                cons.append({'a': row, 'op': '>=', 'b': str(-random.randint(3, 20))})
    return {'sense': random.choice(['max', 'min']), 'c': [num('x') for _ in range(n)], 'nonNeg': nonneg, 'constraints': cons}

def scipy_solve(m, c_override=None, b_override=None):
    n = len(m['c'])
    c = np.array([F(v) for v in (c_override or m['c'])])
    if m['sense'] == 'max':
        c = -c
    Aub, bub, Aeq, beq = [], [], [], []
    for i, k in enumerate(m['constraints']):
        a = [F(v) for v in k['a']]
        b = F(k['b']) if b_override is None or b_override[0] != i else b_override[1]
        if k['op'] == '<=':
            Aub.append(a); bub.append(b)
        elif k['op'] == '>=':
            Aub.append([-v for v in a]); bub.append(-b)
        else:
            Aeq.append(a); beq.append(b)
    bounds = [(0, None) if m['nonNeg'] else (None, None)] * n
    r = linprog(c, A_ub=Aub or None, b_ub=bub or None, A_eq=Aeq or None, b_eq=beq or None, bounds=bounds, method='highs')
    st = {0: 'optimal', 2: 'infeasible', 3: 'unbounded'}.get(r.status, 'other:' + str(r.status))
    z = None
    if st == 'optimal':
        z = -r.fun if m['sense'] == 'max' else r.fun
    return st, z

models = [gen() for _ in range(N)]
json.dump(models, open(os.path.join(TMP, 'fz_in.json'), 'w'))
subprocess.run(['node', os.path.join(HERE, 'run.js'), os.path.join(TMP, 'fz_in.json'), os.path.join(TMP, 'fz_out.json')], check=True)
ours = json.load(open(os.path.join(TMP, 'fz_out.json')))

fails = {}
def fail(kind, i, msg):
    fails.setdefault(kind, []).append((i, msg))

counts = {}
for i, (m, o) in enumerate(zip(models, ours)):
    st, z = scipy_solve(m)
    counts[st] = counts.get(st, 0) + 1
    if o['status'] == 'unbounded' and st == 'infeasible':
        # HiGHS 遇到「無界」有時只回報「不可行或無界」；改用零目標確認是否可行
        st_feas, _ = scipy_solve(dict(m, c=['0'] * len(m['c'])))
        if st_feas == 'optimal':
            st = 'unbounded'
    if o['status'] != st:
        fail('status', i, f"ours={o['status']} scipy={st}")
        continue
    if st != 'optimal':
        continue
    tol = 1e-6 * max(1, abs(z))
    if abs(o['z'] - z) > tol:
        fail('z', i, f"ours={o['zs']} scipy={z}")
        continue
    # 可行性（精確字串重算）
    x = [Fraction(v) for v in o['xs']]
    for k in m['constraints']:
        lhs = sum(Fraction(a) * xi for a, xi in zip(k['a'], x))
        b = Fraction(k['b'])
        ok = lhs <= b if k['op'] == '<=' else lhs >= b if k['op'] == '>=' else lhs == b
        if not ok:
            fail('feasible', i, f"{k} lhs={lhs}")
    if m['nonNeg'] and any(v < 0 for v in x):
        fail('feasible', i, 'negative x')
    zx = sum(Fraction(c) * xi for c, xi in zip(m['c'], x))
    if zx != Fraction(o['zs']):
        fail('zx', i, f"c·x={zx} z={o['zs']}")
    # 回報的限制式資訊要對應「原本」的限制式
    for ci, (k, info) in enumerate(zip(m['constraints'], o.get('cons', []))):
        lhs = float(sum(Fraction(a) * xi for a, xi in zip(k['a'], x)))
        if info['op'] != k['op'] or abs(info['rhs'] - F(k['b'])) > 1e-9 or abs(info['lhs'] - lhs) > 1e-9:
            fail('cons-report', i, f"row{ci} model={k['op']} {k['b']} lhs={lhs} reported={info['op']} rhs={info['rhs']} lhs={info['lhs']}")
            break
    # 影子價格 = 右端值在允許範圍內變動時 Z 的斜率
    for ci, info in enumerate(o.get('cons', [])):
        if info['redundant']:
            continue
        b = F(m['constraints'][ci]['b'])
        for direction, width in (('up', info['up']), ('down', info['down'])):
            if width is None:
                width = 3.0
            if width <= 1e-9:
                continue
            t = min(width, 3.0) * 0.5
            nb = b + t if direction == 'up' else b - t
            st2, z2 = scipy_solve(m, b_override=(ci, nb))
            if st2 != 'optimal':
                fail('shadow-range', i, f"row{ci} {direction} t={t} -> {st2}")
                continue
            slope = (z2 - z) / (t if direction == 'up' else -t)
            if abs(slope - info['y']) > 1e-5 * max(1, abs(slope)):
                fail('shadow', i, f"row{ci} {direction}: y={info['y']} slope={slope}")
    # 目標係數範圍：範圍內 x 仍是最佳解
    for j, v in enumerate(o.get('vars', [])):
        if not v['hasRange']:
            continue
        for direction, width in (('up', v['up']), ('down', v['down'])):
            if width is None:
                width = 5.0
            if width <= 1e-9:
                continue
            t = min(width, 5.0) * 0.5
            c2 = [F(cc) for cc in m['c']]
            c2[j] += t if direction == 'up' else -t
            st2, z2 = scipy_solve(m, c_override=[str(Fraction(cc).limit_denominator(10**9)) for cc in c2])
            zx2 = sum(cc * float(xi) for cc, xi in zip(c2, x))
            if st2 != 'optimal' or abs(z2 - zx2) > 1e-6 * max(1, abs(z2)):
                fail('objrange', i, f"var{j} {direction} t={t}: ours x gives {zx2}, best {z2} ({st2})")

print('statuses:', counts)
for k, v in fails.items():
    print(f"FAIL {k}: {len(v)}")
    for i, msg in v[:4]:
        print('   #', i, msg)
if not fails:
    print('ALL MATCH')
json.dump({'models': models, 'fails': {k: [i for i, _ in v] for k, v in fails.items()}}, open(os.path.join(TMP, 'fz_report.json'), 'w'))
