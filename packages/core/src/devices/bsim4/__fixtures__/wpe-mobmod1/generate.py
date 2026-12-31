#!/usr/bin/env python3
"""Generate original MIT WPE decks with ngspice-47; run under spice-heavy.

Native BSIM4 source: ngspice commit a80f6e3e95d51534905b1f23410a951802666656,
https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4
(Educational Community License 2.0).
"""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

if 'ngspice-47 ' not in subprocess.check_output(['ngspice', '--version'], text=True):
    sys.exit('ngspice-47 required')
cases = []
with tempfile.TemporaryDirectory(prefix='wpe3275-', dir=os.environ.get('TMPDIR')) as tmp:
    for kind in ('NMOS', 'PMOS'):
        sign = 1 if kind == 'NMOS' else -1
        for temp in (27, 85):
            for geometry in ('L=1u W=2u SCA=0.1 SCB=0.2 SCC=0.3 M=1', 'L=0.6u W=3u SCA=0.3 SCB=0.1 SCC=0.2 M=3'):
                for drain in (0.7, -0.2, 0.8):
                    for mode in ('KVTH0WE=0.1 K2WE=0 KU0WE=0', 'KVTH0WE=0 K2WE=0.01 KU0WE=0', 'KVTH0WE=0 K2WE=0 KU0WE=0.1', 'KVTH0WE=0 K2WE=0 KU0WE=0'):
                        deck = f'''Original MIT BSIM4 WPE MOBMOD1 OP/DC
.model DUT {kind} LEVEL=54 VERSION=4.8.2 WPEMOD=1 MOBMOD=1 WEB=0.5 WEC=0.25 {mode}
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
target = Path(__file__).resolve().parent / 'ngspice-47.json'
if '--check' in sys.argv:
    if target.read_text() != output:
        sys.exit('oracle differs')
    print(f'{len(cases)} cases verified')
else:
    target.write_text(output)
    print(f'{len(cases)} cases generated')