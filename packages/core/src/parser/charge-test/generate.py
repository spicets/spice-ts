# MIT licensed, self-authored ngspice-47 oracle generator.
import json, pathlib, subprocess, tempfile

root = pathlib.Path(__file__).parent
common = '''V1 in 0 PWL(0 1 1u 1 1.001u 2)
R1 in out 1k
Voffset neg 0 0.25
'''
cards = {
    'linear': 'C1 out 0 Q={1u*v(out)}',
    'nonlinear': 'C1 out 0 Q={1u*v(out)+1u*v(out)*v(out)*v(out)}',
    'differential': 'C1 out neg Q={1u*v(out,neg)+1u*v(out,neg)*v(out,neg)*v(out,neg)}',
    'subcircuit': '''X1 out neg cap base=1u
.subckt cap p n base=1u
C1 p n Q={base*v(p,n)+base*v(p,n)*v(p,n)*v(p,n)}
.ends cap''',
}
fixtures = {}
for key, card in cards.items():
    deck = f'charge {key}\n{common}{card}\n.tran 10u 2m\n.end\n'
    # Interactive control commands read the exact same deck as the public API.
    with tempfile.TemporaryDirectory(dir=root) as td:
        work = pathlib.Path(td)
        (work/'deck.cir').write_text(deck)
        commands = 'set noaskquit\nset numdgt=15\nsource deck.cir\ntran 10u 2m\nwrdata wave.dat v(out) i(v1)\nquit\n'
        (work/'control.cir').write_text('oracle runner\n.control\n' + commands + '.endc\n.end\n')
        run = subprocess.run(['ngspice', '-b', 'control.cir'], text=True, cwd=work, capture_output=True)
        if run.returncode:
            raise RuntimeError(run.stdout + run.stderr)
        rows = [[float(v) for v in line.split()] for line in (work/'wave.dat').read_text().splitlines()]
        fixtures[key] = {'deck': deck, 'rows': [[r[0],r[1],r[3]] for r in rows]}
(root/'oracle.json').write_text(json.dumps(fixtures, separators=(',',':'))+'\n')
ac = '''charge AC
V1 in 0 DC 1 AC 1
R1 in out 1k
C1 out 0 Q={1u*v(out)+1u*v(out)*v(out)*v(out)}
.ac lin 1 1000 1000
.end
'''
with tempfile.TemporaryDirectory(dir=root) as td:
    work = pathlib.Path(td)
    (work/'deck.cir').write_text(ac)
    (work/'control.cir').write_text('oracle runner\n.control\nset noaskquit\nset numdgt=15\nsource deck.cir\nac lin 1 1000 1000\nwrdata ac.dat v(out)\nquit\n.endc\n.end\n')
    run = subprocess.run(['ngspice', '-b', 'control.cir'], text=True, cwd=work, capture_output=True)
    if run.returncode:
        raise RuntimeError(run.stdout + run.stderr)
    print('AC ngspice:', (work/'ac.dat').read_text().strip())
