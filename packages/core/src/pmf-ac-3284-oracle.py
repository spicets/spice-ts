# MIT. Reproduce with: spice-heavy python3 packages/core/src/pmf-ac-3284-oracle.py
# ngspice-47, source https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656
import hashlib
import itertools
import json
import pathlib
import subprocess
import tempfile

cases = []
with tempfile.TemporaryDirectory() as directory:
    root = pathlib.Path(directory)
    for model, bias, area, reverse in itertools.product(['PMF', 'NMF'], [0.3, 0.7], [1, 2], [False, True]):
        p = -1 if model == 'PMF' else 1
        supply = p * (-0.3 if reverse else 3)
        gate = -p * bias
        deck = f'''PMF AC issue 3284 authored MIT
vdd 1 0 dc {supply}
rl 1 d 1k
vin g 0 dc {gate} ac 1
rg g gi 50
vss s 0 0
z1 d gi s mm area={area}
.model mm {model} vto=-1.5 beta=2e-3 lambda=0.05 alpha=2.5 b=0.3 rd=10 rs=10 cgs=1p cgd=0.3p pb=0.8 is=1e-13
.op
.ac dec 1 1e6 1e11
.end'''
        control = f'''.control
set noaskquit
set numdgt=16
set wr_singlescale
ac dec 1 1e6 1e11
wrdata {root}/out.dat v(d) v(gi) i(vdd) i(vin) i(vss)
quit
.endc
'''
        native_deck = deck.replace('.end', control + '.end')
        (root / 'deck.cir').write_text(native_deck)
        runs = []
        for _ in range(2):
            output = root / 'out.dat'
            output.unlink(missing_ok=True)
            result = subprocess.run(['ngspice', '-b', str(root / 'deck.cir')], capture_output=True, text=True, check=True)
            if not output.exists():
                raise RuntimeError(result.stdout + result.stderr)
            runs.append(output.read_text())
        if runs[0] != runs[1]:
            raise RuntimeError('Native repeats differ')
        rows = [[float(v) for v in line.split()] for line in runs[0].splitlines()]
        if len(rows) != 6 or any(len(row) != 11 for row in rows):
            raise RuntimeError('Unexpected native vector shape')
        cases.append(dict(model=model, bias=bias, area=area, reverse=reverse, deck=deck,
                          sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=rows))
pathlib.Path(__file__).with_name('pmf-ac-3284.json').write_text(json.dumps(cases, indent=2) + '\n')
print(f'{len(cases)} cases, {len(cases) * 2} identical native runs, {sum(len(c["rows"]) for c in cases)} rows')
