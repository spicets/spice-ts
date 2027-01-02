"""Capture MIT-authored BSIM4 sidewall TAT decks using ngspice-47.

Native BSIM4 source (ECL-2.0): ngspice commit a80f6e3e95d51534905b1f23410a951802666656,
src/spicelib/devices/bsim4/b4set.c, b4temp.c, b4ld.c.
Run from repository root: spice-heavy python3 packages/core/src/devices/__fixtures__/bsim4/sidewall-tat/capture.py
"""
import json
import hashlib
import os
from pathlib import Path
import subprocess
import tempfile

out = Path(__file__).with_name('reference.json')
assert 'ngspice-47' in subprocess.check_output(['ngspice', '--version'], text=True)
cases = []
for polarity in ('n', 'p'):
    for temp in (27, 85):
        sign = 1 if polarity == 'n' else -1
        deck = f'''BSIM4 sidewall TAT {polarity}mos {temp}C
.temp {temp}
.options gmin=1e-12
Vd d 0 0
Vg g 0 0
Vs s 0 0
Vb b 0 0
M1 d g s b mod L=1u W=2u AS=2p AD=3p PS=8u PD=11u
.model mod {polarity}mos level=14 version=4.8.2 jtssws=1e-4 jtsswd=3e-4 njtssw=12 njtsswd=16 xtssws=0.12 xtsswd=0.2 tnjtssw=0.3 tnjtsswd=0.4 vtssws=6 vtsswd=8
.dc Vb {-0.6*sign} 0 {0.2*sign}
.end
'''
        control = '''.control
set noaskquit
set wr_singlescale
set wr_vecnames
set numdgt=17
save v(b) i(vb) i(vd) i(vs) @m1[ibs] @m1[ibd] @m1[gbs] @m1[gbd]
run
wrdata result.txt v(b) i(vb) i(vd) i(vs) @m1[ibs] @m1[ibd] @m1[gbs] @m1[gbd]
quit
.endc
'''
        with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as d:
            path = Path(d)
            (path / 'deck.cir').write_text(deck.replace('.end\n', control + '.end\n'))
            subprocess.run(['ngspice', '-b', 'deck.cir'], cwd=path, check=True, stdout=subprocess.DEVNULL)
            lines = (path / 'result.txt').read_text().splitlines()
            names = lines[0].split()
            rows = [list(map(float, line.split())) for line in lines[1:]]
            assert len(rows) == 4, (names, rows)
            ops = []
            for row in rows:
                op_deck = deck.replace('Vb b 0 0', f'Vb b 0 {row[0]}').replace(
                    next(line for line in deck.splitlines() if line.startswith('.dc ')), '.op')
                (path / 'deck.cir').write_text(op_deck.replace('.end\n', control + '.end\n'))
                (path / 'result.txt').unlink()
                subprocess.run(['ngspice', '-b', 'deck.cir'], cwd=path, check=True, stdout=subprocess.DEVNULL)
                op_lines = (path / 'result.txt').read_text().splitlines()
                assert len(op_lines) == 2, op_lines
                assert len(op_lines[1].split()) == len(names), (names, op_lines)
                ops.append({'deck': op_deck, 'sha256': hashlib.sha256(op_deck.encode()).hexdigest(),
                            'row': list(map(float, op_lines[1].split()))})
            cases.append({'polarity': polarity, 'temp': temp, 'deck': deck,
                          'sha256': hashlib.sha256(deck.encode()).hexdigest(), 'names': names, 'rows': rows, 'ops': ops})
out.write_text(json.dumps({'version': 'ngspice-47', 'cases': cases}, indent=2) + '\n')
print(f'captured {len(cases)} decks, {sum(len(c["rows"]) for c in cases)} rows')
