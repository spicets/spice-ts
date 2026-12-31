# Self-authored MIT-licensed decks, identical ngspice-47 inputs captured twice.
import hashlib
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
results = []
for pol, nf, edge, temp, sidewall, permod in itertools.product(['n', 'p'], [1, 2], ['below', 'above'], [27, 85], [0, 1], [0, 1]):
    sign = 1 if pol == 'n' else -1
    perimeter = '1u' if edge == 'below' else '8u'
    model = f'.model DUT {"NMOS" if pol == "n" else "PMOS"} LEVEL=54 VERSION=4.8.3 PERMOD={permod} CJSWS={sidewall * 4e-10} CJSWD={sidewall * 5e-10} CJSWGS={sidewall * 2e-10} CJSWGD={sidewall * 3e-10}'
    circuit = f'Vdd vdd 0 {sign * 1.8}\nVg g 0 DC {sign * 0.9} AC 1\nRd vdd d 1k\nVs s 0 0\nVb b 0 0\nM1 d g s b DUT L=1u W=4u NF={nf} AD=2p AS=3p PD={perimeter} PS={perimeter}\n'
    vectors = ['v(d)', 'i(vg)', 'i(vdd)', 'i(vs)', 'i(vb)']
    deck = f'Original MIT BSIM4 PERMOD AC\n{model}\n{circuit}.temp {temp}\n.options abstol=1e-15 reltol=1e-10 vntol=1e-12\n.save {" ".join(vectors)}\n.ac dec 1 1meg 100meg\n.end\n'
    outputs = []
    for repeat in range(2):
        target = root / f'bsim4-3253-{repeat}.txt'
        native = deck.replace('.end\n', f'.control\nset wr_singlescale\nset numdgt=17\nrun\nwrdata {target} {" ".join(vectors)}\nquit\n.endc\n.end\n')
        path = root / 'bsim4-3253.cir'
        path.write_text(native)
        result = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True)
        if result.returncode or not target.exists():
            raise RuntimeError((result.returncode, result.stdout, result.stderr))
        outputs.append(target.read_text())
        target.unlink()
    if outputs[0] != outputs[1]:
        raise RuntimeError(f'nondeterministic {pol} {nf} {edge} {temp} {sidewall} {permod}')
    rows = [[float(x) for x in line.split()] for line in outputs[0].splitlines()]
    results.append(dict(pol=pol, nf=nf, edge=edge, temp=temp, sidewall=sidewall, permod=permod, deck=deck, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=rows))
output = '// Self-authored MIT decks; ngspice-47 reference, captured twice.\nexport const cases: { pol: string; nf: number; edge: string; temp: number; sidewall: number; permod: number; deck: string; sha256: string; rows: number[][] }[] = [\n' + ''.join('  ' + json.dumps(case, separators=(',', ':')) + ',\n' for case in results) + '];\n'
target = pathlib.Path(__file__).with_name('permod0-ac-vectors.ts')
if '--check' in sys.argv:
    if target.read_text() != output:
        raise SystemExit('oracle differs')
else:
    target.write_text(output)
print('ngspice-47 twice identical:', len(results), 'decks', sum(len(r['rows']) for r in results), 'frequency rows')
