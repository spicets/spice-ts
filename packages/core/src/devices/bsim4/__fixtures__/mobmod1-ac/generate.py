# Original decks authored for https://github.com/spicets/spice-ts/issues/3261, MIT.
# ngspice-47 source: https://downloads.sourceforge.net/project/ngspice/ng-spice-rework/47/ngspice-47.tar.gz
# Homebrew formula SHA256: 894e649651f1838a14095e5a5439e7d3aa63e87ede14d283173fda4fcdef675f.
# BSIM4 source reference: https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656, ECL-2.0.
import itertools
import json
import os
import pathlib
import subprocess
import sys

root = pathlib.Path(os.environ['TMPDIR'])
version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
if 'ngspice-47 ' not in version:
    raise SystemExit('ngspice-47 required')
cases = []
for pol, bias, mode in itertools.product(('n', 'p'), ('linear', 'saturation'), (0, 1)):
    sign = 1 if pol == 'n' else -1
    supply = 0.15 if bias == 'linear' else 1.8
    deck = f'''Original MIT BSIM4 MOBMOD AC
.model DUT {'NMOS' if pol == 'n' else 'PMOS'} LEVEL=54 VERSION=4.8.3 MOBMOD={mode} RBODYMOD=0 RGATEMOD=0 RDSMOD=0 WPEMOD=0 PERMOD=1 UA=1e-9 UB=1e-19 UC={-0.0465 if mode == 1 else -0.0465e-9}
Vdd vdd 0 {sign * supply}
Vg g 0 DC {sign * 0.9} AC 1
Rd vdd d 100
Vs s 0 0
Vb b 0 {-sign * 0.2}
M1 d g s b DUT L=1u W=4u AD=2p AS=3p PD=6u PS=8u
.options abstol=1e-15 reltol=1e-10 vntol=1e-12
.save v(d) i(vg) i(vdd) i(vs) i(vb)
.ac dec 1 1meg 100meg
.end
'''
    vectors = 'v(d) i(vg) i(vdd) i(vs) i(vb)'
    outputs = []
    for repeat in range(2):
        target = root / f'bsim4-3261-{repeat}.txt'
        target.unlink(missing_ok=True)
        op_target = root / f'bsim4-3261-op-{repeat}.txt'
        op_target.unlink(missing_ok=True)
        native = deck.replace('.end\n', f'.control\nset wr_singlescale\nset numdgt=17\nop\nwrdata {op_target} v(d) i(vdd)\nrun\nwrdata {target} {vectors}\nquit\n.endc\n.end\n')
        path = root / 'bsim4-3261.cir'
        path.write_text(native)
        proc = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True)
        if proc.returncode or not target.exists() or not op_target.exists():
            raise RuntimeError((proc.returncode, proc.stdout, proc.stderr))
        outputs.append((target.read_text(), op_target.read_text()))
        target.unlink()
        op_target.unlink()
    if outputs[0] != outputs[1]:
        raise RuntimeError(f'nondeterministic {pol} {bias} {mode}')
    rows = [[float(x) for x in line.split()] for line in outputs[0][0].splitlines()]
    op = [float(x) for x in outputs[0][1].split()]
    if len(op) != 3:
        raise RuntimeError(f'unexpected OP shape {op}')
    if len(rows) != 3 or any(len(row) != 11 for row in rows):
        raise RuntimeError('unexpected output shape')
    cases.append(dict(pol=pol, bias=bias, mode=mode, deck=deck, rows=rows, op=op))
output = json.dumps({'cases': cases}, indent=2) + '\n'
target = pathlib.Path(__file__).with_name('ngspice-47.json')
if '--check' in sys.argv:
    if target.read_text() != output:
        raise SystemExit('oracle differs')
else:
    target.write_text(output)
print(f'ngspice-47: {len(cases)} identical twice-run decks, {len(cases)*3} frequency rows')
