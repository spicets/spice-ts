# MIT-licensed self-authored decks. Run: spice-heavy python3 packages/core/src/devices/hfet1-delta-oracle.py
# ngspice-47 a80f6e3, Modified BSD: https://github.com/ngspice/ngspice/tree/a80f6e3/src/spicelib/devices/hfet1
import hashlib
import itertools
import json
import os
import pathlib
import subprocess
import tempfile

out = []
for delta, gate, geometry, analysis in itertools.product([1, 3, 5], [-0.1, 0.1, 0.3], ['L=1u W=10u', 'L=2u W=20u'], ['op', 'dc']):
    command = '.op' if analysis == 'op' else '.dc VD 0.05 0.15 0.05'
    deck = f'''HFETA channel smoothing #3270
VD d 0 0.1
VG g 0 {gate}
Z1 d g 0 h {geometry}
.model h nhfet level=5 delta={delta} js1s=0 js1d=0 rd=0 rs=0 rdi=0 rsi=0
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{command}
.control
set numdgt=15
run
print i(vd)
.endc
.end
'''
    with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as tmp:
        path = pathlib.Path(tmp) / 'deck.cir'
        path.write_text(deck)
        runs = []
        for _ in range(2):
            proc = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True, check=True)
            if analysis == 'dc':
                rows = []
                for line in proc.stdout.splitlines():
                    parts = line.split()
                    if len(parts) == 3 and parts[0].isdigit():
                        rows.append([float(x) for x in parts[1:]])
                if len(rows) != 3:
                    raise RuntimeError(proc.stdout)
            else:
                vals = [float(line.split('=', 1)[1].split()[0]) for line in proc.stdout.splitlines() if line.split('=', 1)[0].strip() == 'i(vd)' and '=' in line]
                if len(vals) != 1:
                    raise RuntimeError(proc.stdout)
                rows = [[0.1, vals[0]]]
            runs.append(rows)
        if runs[0] != runs[1]:
            raise RuntimeError(f'nondeterministic reference {delta} {gate} {geometry} {analysis}: {runs}')
    out.append(dict(delta=delta, gate=gate, geometry=geometry, analysis=analysis, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=runs[0]))
path = pathlib.Path(__file__).with_name('hfet1-delta-oracle.json')
path.write_text(json.dumps(out, indent=2) + '\n')
print('ngspice decks', len(out), 'samples', sum(len(x['rows']) for x in out), 'each run twice; sha256', hashlib.sha256(path.read_bytes()).hexdigest())
