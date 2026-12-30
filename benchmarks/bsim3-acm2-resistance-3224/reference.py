#!/usr/bin/env python3
# MIT. Authored decks; ngspice-47 oracle (Modified BSD), source commit
# a80f6e3e95d51534905b1f23410a951802666656, devsup.c, b3set.c, b3temp.c.
# From repo root: spice-heavy python3 benchmarks/bsim3-acm2-resistance-3224/reference.py
import itertools
import json
import math
import os
from pathlib import Path
import re
import subprocess
import tempfile

version = subprocess.check_output(['ngspice', '--version'], text=True)
if 'ngspice-47' not in version:
    raise RuntimeError('ngspice-47 required')
variants = {
    'combined': 'RD=120 RS=220 RDC=17 RSC=31 RSH=45',
    'drain': 'RD=120 RDC=17',
    'source': 'RS=220 RSC=31',
    'sheet': 'RSH=45',
    'zero': '',
}
cases = []
for pol, width, multiplier, variant, square_kind in itertools.product((1, -1), (2, 5), (1, 3), variants, ('omitted', 'zero', 'nonzero', 'mixed')):
    name = f'{pol}-{width}-{multiplier}-{variant}-{square_kind}'
    squares = {'omitted': '', 'zero': ' NRD=0 NRS=0', 'nonzero': ' NRD=2 NRS=0.5', 'mixed': ' NRD=0'}[square_kind]
    model = variants[variant] + f' VTH0={pol * 0.4} LD=0.2u LDIF=0.3u HDIF=0.4u WMLT=0.8 XW=0.1u'
    deck = '\n'.join([
        f'* {name} authored MIT ACM2', f'VD d 0 {pol * 0.3}', f'VG g 0 {pol * 0.9}',
        'VS s 0 0', f'VB b 0 {pol * 0.1}',
        f'M1 d g s b MOD L=1u W={width}u M={multiplier}{squares}',
        f'.model MOD {"NMOS" if pol == 1 else "PMOS"} (LEVEL=8 VERSION=3.3.0 ACM=2 {model})',
        '.temp 27', '.op', '.end',
    ])
    sweep_deck = deck.replace('.op', f'.dc VD {pol * 0.1} {pol * 0.5} {pol * 0.2}')

    def run(input_deck, sweep):
        with tempfile.TemporaryDirectory() as directory:
            action = ('wrdata currents.dat i(vd) i(vg) i(vs) i(vb)' if sweep
                      else 'print i(vd) i(vg) i(vs) i(vb)')
            instrumented = input_deck.replace('.end', f'.control\nset numdgt=15\nrun\n{action}\n.endc\n.end')
            path = Path(directory) / 'deck.cir'
            path.write_text(instrumented)
            result = subprocess.run(['ngspice', '-b', str(path)], cwd=directory,
                                    text=True, capture_output=True, check=True)
            if sweep:
                rows = [list(map(float, line.split())) for line in (Path(directory) / 'currents.dat').read_text().splitlines()]
                if len(rows) != 3 or any(len(row) != 8 or not all(map(math.isfinite, row)) for row in rows):
                    raise RuntimeError(f'{name}: invalid sweep output: {result.stderr}')
                return [{'voltage': row[0], 'currents': [row[i] for i in (1, 3, 5, 7)]} for row in rows]
            currents = []
            for source in ('vd', 'vg', 'vs', 'vb'):
                match = re.search(r'^i\(' + source + r'\) = (\S+)', result.stdout, re.M)
                if not match or not math.isfinite(float(match[1])):
                    raise RuntimeError(f'{name}: missing or invalid {source}: {result.stderr}')
                currents.append(float(match[1]))
            return currents

    currents, sweep = run(deck, False), run(sweep_deck, True)
    if currents != run(deck, False) or sweep != run(sweep_deck, True):
        raise RuntimeError(f'{name}: native repeat differs')
    cases.append(dict(name=name, deck=deck, currents=currents, sweepDeck=sweep_deck, sweep=sweep))

output = Path('packages/core/src/devices/bsim3v3-acm2-resistance-3224.json')
output.write_text(json.dumps({'engine': 'ngspice-47', 'source': 'a80f6e3e95d51534905b1f23410a951802666656',
                              'cases': cases}, indent=2) + '\n')
print(f'{len(cases)} cases, {len(cases) * 4} samples, native repeats identical')
