# MIT self-authored NHFET decks; ngspice-47 a80f6e3e95d51534905b1f23410a951802666656, modified BSD.
# Run: python3 packages/core/src/hfeta-m-ac-3294-oracle.py
import hashlib
import json
import os
import pathlib
import subprocess
import tempfile

records = []
for m in ['1', '2', '0.5']:
    for resistance in [0, 60]:
        deck = f'''HFETA loaded AC multiplicity MIT
VD supply 0 1
Rload supply d 1k
VG g 0 0.5 ac 1
VS s 0 0
Z1 d g s MOD l=1u w=10u m={m}
.model MOD NHFET (LEVEL=5 VT0=0.3 RD={resistance} RS={resistance} JS1S=1e-12 JS1D=1e-12 M=3)
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
.op
.ac lin 3 1e6 3e6
.end'''
        with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as tmp:
            path = pathlib.Path(tmp) / 'deck.cir'
            op, ac = pathlib.Path(tmp) / 'op.txt', pathlib.Path(tmp) / 'ac.txt'
            vectors = 'v(d) v(g) v(s) v(supply) i(VD) i(VG) i(VS)'
            control = f'\n.control\nset numdgt=17\nset wr_singlescale\nop\nwrdata {op} {vectors}\nac lin 3 1e6 3e6\nwrdata {ac} {vectors}\nquit\n.endc\n.end'
            path.write_text(deck.replace('\n.end', control))
            runs = []
            for _ in range(2):
                op.unlink(missing_ok=True)
                ac.unlink(missing_ok=True)
                result = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True)
                if result.returncode or not op.exists() or not ac.exists():
                    raise RuntimeError(result.stdout + result.stderr)
                rows = [[[float(x) for x in line.split()] for line in p.read_text().splitlines()] for p in (op, ac)]
                if len(rows[0]) != 1 or len(rows[1]) != 3 or len(rows[0][0]) != 8 or any(len(row) != 15 for row in rows[1]):
                    raise RuntimeError(str(rows))
                runs.append(rows)
            if runs[0] != runs[1]:
                raise RuntimeError(f'native repeat mismatch: {m}, {resistance}')
        records.append(dict(m=m, resistance=resistance, deck=deck, sha256=hashlib.sha256(deck.encode()).hexdigest(), op=runs[0][0], ac=runs[0][1]))
out = pathlib.Path(__file__).with_suffix('.json')
out.write_text(json.dumps(records, indent=2) + '\n')
print('ngspice-47: 6 authored decks twice, 6 OP and 18 AC samples; SHA256', hashlib.sha256(out.read_bytes()).hexdigest())
