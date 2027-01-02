#!/usr/bin/env python3
"""Generate original MIT MOBMOD=5 decks and ngspice-47 raw references.

Run: spice-heavy python3 packages/core/src/devices/bsim4/__fixtures__/mobmod5/generate.py [--check]
Native BSIM4 source (Educational Community License 2.0):
https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

BASE = Path(__file__).resolve().parent
if 'ngspice-47 ' not in subprocess.check_output(['ngspice', '--version'], text=True):
    sys.exit('ngspice-47 required')
cases = []
with tempfile.TemporaryDirectory(prefix='mobmod5-', dir=os.environ.get('TMPDIR')) as tmp:
    for kind in ('NMOS', 'PMOS'):
        sign = 1 if kind == 'NMOS' else -1
        for params in ('', ' UA=2e-10 UB=2e-19 UC=-0.035 UD=1e16 UA1=0 UC1=-0.02'):
            for temp in (27, 85):
                for geometry in ('L=1u W=4u NF=2 M=1', 'L=0.6u W=3u NF=1 M=3'):
                    for drain in (0.7, 0.1):
                        deck = f'''Original MIT BSIM4 MOBMOD=5 OP/DC
    .model DUT {kind} LEVEL=54 VERSION=4.8.2 MOBMOD=5{params}
    Vd d 0 {sign * drain}
    Vg g 0 {sign * 1.1}
    Vs s 0 0
    Vb b 0 {sign * -0.2}
    M1 d g s b DUT {geometry}
    .temp {temp}
    .options abstol=1e-15 reltol=1e-10 vntol=1e-12
    .save v(d) v(g) v(s) v(b) i(Vd) i(Vg) i(Vs) i(Vb)
    .op
    .dc Vg {sign * 0.2} {sign * 1.2} {sign * 0.2}
    .end
    '''
                        path = Path(tmp) / 'deck.cir'
                        raw = Path(tmp) / 'ref.raw'
                        path.write_text(deck)
                        subprocess.run(['ngspice', '-b', '-r', str(raw), str(path)], env={**os.environ, 'SPICE_ASCIIRAWFILE': '1'}, capture_output=True, text=True, check=True)
                        plots = []
                        for plot in raw.read_text().split('Title:')[1:]:
                            count = int(re.search(r'No. Points:\s*(\d+)', plot)[1])
                            variables = [line.split()[1] for line in plot.split('Variables:\n')[1].split('Values:\n')[0].splitlines()]
                            values = plot.split('Values:\n')[1].splitlines()
                            points = [[float(values[i * len(variables) + j].split()[-1]) for j in range(len(variables))] for i in range(count)]
                            plots.append({'analysis': 'dc' if 'DC transfer' in plot else 'op', 'variables': variables, 'points': points})
                        if sorted(p['analysis'] for p in plots) != ['dc', 'op']:
                            sys.exit('unexpected native plots')
                        cases.append({'deck': deck, 'sha256': hashlib.sha256(deck.encode()).hexdigest(), 'plots': plots})
                        raw.unlink()
output = json.dumps({'version': 'ngspice-47', 'cases': cases}, indent=2) + '\n'
target = BASE / 'ngspice-47.json'
if '--check' in sys.argv:
    if target.read_text() != output:
        sys.exit('oracle differs')
    print(f'{len(cases)} cases verified')
else:
    target.write_text(output)
    print(f'{len(cases)} cases generated')