# MIT-licensed original decks. ngspice-47 BSIM4 source:
# https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4 (ECL-2.0)
import hashlib, itertools, json, os, pathlib, subprocess, sys
root = pathlib.Path(os.environ['TMPDIR'])
version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
if 'ngspice-47 ' not in version: raise SystemExit('ngspice-47 required')
cases = []
for pol, temp in itertools.product(['n', 'p'], [-15, 85]):
    sign = 1 if pol == 'n' else -1
    deck = f'''Original MIT BSIM4 MOBMOD2 common-source AC
.model DUT {"NMOS" if pol == "n" else "PMOS"} LEVEL=54 VERSION=4.8.3 MOBMOD=2 UA=2e-9 UB=2e-18 UC=-5e-11
Vdd vdd 0 {sign*1.8}
Vg g 0 DC {sign*0.9} AC 1
Rd vdd d 1k
Vs s 0 0
Vb b 0 0
M1 d g s b DUT L=1u W=4u AD=2p AS=3p PD=6u PS=8u
.temp {temp}
.options abstol=1e-15 reltol=1e-10 vntol=1e-12
.save v(d) i(vg) i(vdd) i(vs) i(vb)
.ac dec 1 1meg 100meg
.end
'''
    vectors = 'v(d) i(vg) i(vdd) i(vs) i(vb)'
    outputs = []
    target = root / 'bsim4-3267-output.txt'
    native = deck.replace('.end\n', f'.control\nset wr_singlescale\nset numdgt=17\nrun\nwrdata {target} {vectors}\nquit\n.endc\n.end\n')
    path = root / 'bsim4-3267-input.cir'
    path.write_text(native)
    for _ in range(2):
        target.unlink(missing_ok=True)
        result = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True)
        if result.returncode or not target.exists(): raise RuntimeError((result.returncode, result.stdout, result.stderr))
        outputs.append(target.read_bytes())
    if outputs[0] != outputs[1]: raise RuntimeError('nondeterministic output')
    rows = [[float(x) for x in line.split()] for line in outputs[0].decode().splitlines()]
    if len(rows) != 3: raise RuntimeError('unexpected row count')
    cases.append(dict(pol=pol, temp=temp, deck=deck, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=rows))
output = '// Original MIT decks; ngspice-47, captured twice. See generate-mobmod2-ac-oracle.py for source.\nexport const cases: { pol: string; temp: number; deck: string; sha256: string; rows: number[][] }[] = [\n' + ''.join('  '+json.dumps(case,separators=(',',':'))+',\n' for case in cases) + '];\n'
target = pathlib.Path(__file__).with_name('mobmod2-ac-vectors.ts')
if '--check' in sys.argv:
    if target.read_text() != output: raise SystemExit('oracle differs')
else: target.write_text(output)
print('ngspice-47 twice identical:', len(cases), 'decks', sum(len(c['rows']) for c in cases), 'rows')
