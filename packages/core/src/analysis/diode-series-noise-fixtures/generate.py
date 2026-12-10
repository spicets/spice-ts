#!/usr/bin/env python3
"""Generate MIT-authored identical-netlist diode noise references with ngspice-47.

Run from this directory: spice-heavy python3 generate.py
"""
import itertools
import json
import pathlib
import subprocess
import tempfile

HERE = pathlib.Path(__file__).resolve().parent
cases = []
for resistance, bias, temperature, area, multiplier in itertools.product(
    (10, 100), (0.75, 1.0), (27, 77), (1, 2), (1, 3)
):
    deck = f'''diode series noise reference
V1 in 0 DC {bias} AC 1
R1 in out 1k
D1 out 0 DMOD area={area} m={multiplier}
.model DMOD D(IS=1e-14 RS={resistance} KF=1e-15 AF=1)
.temp {temperature}
.noise v(out) V1 lin 3 100 300 1
'''
    with tempfile.TemporaryDirectory(dir=HERE) as directory:
        d = pathlib.Path(directory)
        ngdeck = deck + f''' .control
set noaskquit
set numdgt=15
set wr_singlescale
run
setplot noise1
wrdata {d / 'spectra'} onoise_spectrum inoise_spectrum onoise_d1_rs onoise_d1_id onoise_d1_1overf
setplot noise2
wrdata {d / 'totals'} onoise_total inoise_total
.endc
.end
'''
        (d / 'deck.cir').write_text(ngdeck)
        run = subprocess.run(['ngspice', '-b', str(d / 'deck.cir')], capture_output=True, text=True, check=True)
        if 'error' in run.stdout.lower() or 'error' in run.stderr.lower():
            raise RuntimeError(run.stdout + run.stderr)
        spectra = [[float(v) for v in line.split()] for line in (d / 'spectra').read_text().splitlines()]
        totals = [[float(v) for v in line.split()] for line in (d / 'totals').read_text().splitlines()]
    cases.append(dict(resistance=resistance, bias=bias, temperature=temperature, area=area,
                      multiplier=multiplier, deck=deck, spectra=spectra, totals=totals[0]))
(HERE / 'reference.json').write_text(json.dumps({'source': 'ngspice-47', 'cases': cases}, indent=2) + '\n')
print(f'generated {len(cases)} cases')
