# MIT-authored decks. Run: spice-heavy python3 packages/core/src/devices/hfet1-emission-m1-oracle.py
# ngspice-47 a80f6e3e95d51534905b1f23410a951802666656, Modified BSD:
# https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/hfet1
import hashlib, itertools, json, pathlib, re, subprocess

records = []
for p, d, t, kind in itertools.product(['m1s=1.1', 'm1d=1.7', 'm1s=1.1 m1d=1.7'], [0.1, -0.1], [27, 75], ['op', 'dc', 'reverse']):
    a = '.dc VG 0.2 0.6 0.2' if kind == 'dc' else '.op'
    gate = '-0.5' if kind == 'reverse' else '0.4'
    deck = f'''HFETA emission coefficients #3274
VD d 0 {d}
VG g 0 {gate}
VS s 0 0
Z1 d g s h L=1u W=10u
.model h nhfet level=5 {p}
.temp {t}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{a}
.control
set numdgt=15
run
print i(vd) i(vg) i(vs)
.endc
.end
'''
    runs = []
    for _ in range(2):
        proc = subprocess.run(['ngspice', '-b'], input=deck, text=True, capture_output=True, check=True)
        rows = []
        if kind != 'dc':
            values = [re.search(r'^i\(v' + name + r'\)\s*=\s*(\S+)', proc.stdout, re.M) for name in ['d', 'g', 's']]
            if all(values): rows = [[float(gate)] + [float(v.group(1)) for v in values]]
        else:
            for line in proc.stdout.splitlines():
                x = line.split()
                if len(x) == 5 and x[0].isdigit():
                    try: rows.append([float(v) for v in x[1:]])
                    except ValueError: pass
        if len(rows) != (3 if kind == 'dc' else 1): raise RuntimeError(proc.stdout + proc.stderr)
        runs.append(rows)
    if runs[0] != runs[1]: raise RuntimeError('nonrepeatable native rows')
    records.append(dict(parameters=p, drain=d, temp=t, kind=kind, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=runs[0]))
path = pathlib.Path(__file__).with_name('hfet1-emission-m1-oracle.json')
path.write_text(json.dumps(records, indent=2) + '\n')
print('decks', len(records), 'runs', 2 * len(records), 'matched rows', sum(len(r['rows']) for r in records), 'sha256', hashlib.sha256(path.read_bytes()).hexdigest())
