# Original MIT test decks. ngspice-47 BSIM4 source a80f6e3e95d51534905b1f23410a951802666656, ECL-2.0.
import itertools, json, os, pathlib, subprocess, sys
root = pathlib.Path(os.environ['TMPDIR'])
version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
assert 'ngspice-47 ' in version
cases = []
for pol, temp, layout, mode in itertools.product(['n', 'p'], [27, 85], [0, 1], ['vth', 'body']):
    sign = 1 if pol == 'n' else -1
    integrals = ['SCA=0.1 SCB=0.2 SCC=0.3', 'SCA=0.4 SCB=0.1 SCC=0.2'][layout]
    coeff = 'KVTH0WE=0.1 K2WE=0' if mode == 'vth' else 'KVTH0WE=0 K2WE=0.01'
    deck = f'''Original MIT BSIM4 WPE AC
.model DUT {'NMOS' if pol == 'n' else 'PMOS'} LEVEL=54 VERSION=4.8.2 WPEMOD=1 WEB=0.5 WEC=0.25 {coeff}
Vdd vdd 0 {sign*1.8}
Vg g 0 DC {sign*0.9} AC 1
Rd vdd d 1k
Vs s 0 0
Vb b 0 0
M1 d g s b DUT L=1u W=4u {integrals}
.temp {temp}
.options abstol=1e-15 reltol=1e-10 vntol=1e-12
.save v(d) i(vg) i(vdd) i(vs) i(vb)
.op
.ac dec 1 1meg 10gig
.end
'''
    outputs = []
    for repeat in range(2):
        target = root / f'wpe3285-{repeat}.txt'
        target.unlink(missing_ok=True)
        native = deck.replace('.end\n', f'.control\nset wr_singlescale\nset numdgt=17\nac dec 1 1meg 10gig\nwrdata {target} v(d) i(vg) i(vdd) i(vs) i(vb)\nquit\n.endc\n.end\n')
        source = root / 'wpe3285.cir'
        source.write_text(native)
        result = subprocess.run(['ngspice', '-b', str(source)], capture_output=True, text=True)
        if result.returncode or not target.exists(): raise RuntimeError((result.returncode, result.stdout, result.stderr))
        outputs.append(target.read_text())
    if outputs[0] != outputs[1]: raise RuntimeError('native repeats differ')
    rows = [[float(x) for x in line.split()] for line in outputs[0].splitlines()]
    cases.append(dict(pol=pol, temp=temp, layout=layout, mode=mode, deck=deck, rows=rows))
path = pathlib.Path(__file__).with_name('wpe3285-ac-vectors.ts')
output = '// Self-authored MIT decks; ngspice-47 captured twice.\nexport const cases: { pol: string; temp: number; layout: number; mode: string; deck: string; rows: number[][] }[] = [\n' + ''.join('  '+json.dumps(case,separators=(',',':'))+',\n' for case in cases) + '];\n'
if '--check' in sys.argv:
    if path.read_text() != output: raise SystemExit('oracle differs')
else:
    path.write_text(output)
print('ngspice-47 twice identical', len(cases), 'decks', sum(len(c['rows']) for c in cases), 'rows')
