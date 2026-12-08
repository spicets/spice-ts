#!/usr/bin/env python3
"""Generate self-authored MOS1 noise reference vectors. Run under spice-heavy."""
import hashlib
import json
import pathlib
import subprocess
import tempfile

out = pathlib.Path(__file__).with_name('reference.json')
cases = []
for polarity in ('n', 'p'):
    for nlev in (0, 1, 2):
        for m in (1, 2):
            for kf in (0, 1e-25):
                deck = f'''\nVdd vdd 0 DC 5
Vgate gate 0 DC {2 if polarity == 'n' else 3} AC 1
Rload {'vdd' if polarity == 'n' else '0'} out 2k
M1 out gate {'0 0' if polarity == 'n' else 'vdd vdd'} MOD W=10u L=1u M={m}
.model MOD {'NMOS' if polarity == 'n' else 'PMOS'} (LEVEL=1 VTO={'0.7' if polarity == 'n' else '-0.7'} KP=200u LAMBDA=0.02 KF={kf} AF=1 NLEV={nlev})
.noise v(out) Vgate dec 1 10 10k
'''
                with tempfile.TemporaryDirectory() as td:
                    path = pathlib.Path(td)
                    text = 'MOS1 authored reference\n' + deck + f'''.control
set numdgt=16
run
setplot noise1
wrdata {path / 'vectors.txt'} onoise_spectrum inoise_spectrum
quit
.endc
.end
'''
                    (path / 'run.cir').write_text(text)
                    run = subprocess.run(['ngspice', '-b', str(path / 'run.cir')], capture_output=True, text=True, check=True)
                    if not (path / 'vectors.txt').exists():
                        raise RuntimeError(run.stdout + run.stderr)
                    rows = [[float(v) for v in line.split()] for line in (path / 'vectors.txt').read_text().splitlines()]
                cases.append(dict(polarity=polarity, nlev=nlev, m=m, kf=kf, deck=deck,
                                  sha256=hashlib.sha256(deck.encode()).hexdigest(),
                                  frequencies=[r[0] for r in rows], output=[r[1] for r in rows], input=[r[3] for r in rows]))
out.write_text(json.dumps({'cases': cases}, indent=2) + '\n')
print(f'generated {len(cases)} cases in {out}')
