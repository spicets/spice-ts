# MIT self-authored decks. ngspice-47 source a80f6e3e95d51534905b1f23410a951802666656, Modified BSD.
import hashlib, itertools, json, os, pathlib, subprocess

out = []
for params, gate, geometry, temp, analysis in itertools.product(
    ['js2s=2e5', 'js2d=5e6', 'js2s=2e5 js2d=5e6', 'js2s=0 js2d=0'],
    [-0.1, 0.3, 0.6], ['L=1u W=10u', 'L=2u W=20u'], [27, 80], ['op', 'dc']):
    command = '.op' if analysis == 'op' else '.dc VD 0.05 0.15 0.05'
    deck = f'''HFETA JS2 #3281
VD d 0 0.1
VG g 0 {gate}
VS s 0 0
Z1 d g s h {geometry}
.model h nhfet level=5 {params}
.temp {temp}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{command}
.control
set numdgt=15
run
print i(vd) i(vg) i(vs)
.endc
.end
'''
    path = pathlib.Path(os.environ['HFET_SCRATCH']) / 'hfet-js2-3281.cir'
    path.write_text(deck)
    proc = subprocess.run([os.environ['NGSPICE'], '-b', str(path)], capture_output=True, text=True, check=True)
    if analysis == 'dc':
        rows = []
        for line in proc.stdout.splitlines():
            values = line.split()
            if len(values) == 5 and values[0].isdigit(): rows.append([float(x) for x in values[1:]])
        if len(rows) != 3: raise RuntimeError(proc.stdout + proc.stderr)
    else:
        vals = {}
        for line in proc.stdout.splitlines():
            if '=' in line:
                key, value = line.split('=', 1)
                if key.strip() in ('i(vd)', 'i(vg)', 'i(vs)'): vals[key.strip()] = float(value.strip().split()[0])
        rows = [[0.1, vals['i(vd)'], vals['i(vg)'], vals['i(vs)']]]
    out.append(dict(params=params, gate=gate, geometry=geometry, temp=temp, analysis=analysis, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=rows))
path = pathlib.Path(__file__).with_name('hfet1-js2-3281-oracle.json')
path.write_text(json.dumps(out, indent=2) + '\n')
print('decks', len(out), 'samples', sum(len(x['rows']) for x in out), 'sha256', hashlib.sha256(path.read_bytes()).hexdigest())
