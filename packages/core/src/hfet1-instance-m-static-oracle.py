# MIT self-authored decks. Run with spice-heavy python3 packages/core/src/hfet1-instance-m-static-oracle.py
# ngspice-47 a80f6e3, modified BSD: https://github.com/ngspice/ngspice/tree/a80f6e3/src/spicelib/devices/hfet1
import hashlib
import itertools
import json
import os
import pathlib
import subprocess
import tempfile

records = []
for m, model_m, analysis in itertools.product(['1', '0.5', '3'], ['2', '3'], ['op', 'dc']):
    command = '.op' if analysis == 'op' else '.dc VD 0.5 1 0.5'
    deck = f'''HFETA loaded resistance control MIT
VD supply 0 1
Rload supply d 1k
VG g 0 0.5
VS s 0 0
Z1 d g s MOD l=1u w=10u m={m}
.model MOD NHFET (LEVEL=5 VT0=0.3 RD=60 RS=60 JS1S=1e-12 JS1D=1e-12 M={model_m})
.options reltol=1e-10 abstol=1e-14 vntol=1e-12
{command}
.end'''
    with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as tmp:
        path = pathlib.Path(tmp) / 'deck.cir'
        output = pathlib.Path(tmp) / 'out.txt'
        native = deck.replace('\n.end', f'\n.control\nset numdgt=17\nset wr_singlescale\nrun\nwrdata {output} v(d) v(g) v(s) v(supply) i(VD) i(VG) i(VS)\n.endc\n.end')
        path.write_text(native)
        runs = []
        for _ in range(2):
            output.unlink(missing_ok=True)
            result = subprocess.run(['ngspice', '-b', str(path)], capture_output=True, text=True, check=True)
            if not output.exists():
                raise RuntimeError(result.stdout + result.stderr)
            rows = [[float(v) for v in line.split()] for line in output.read_text().splitlines()]
            if len(rows) != (1 if analysis == 'op' else 2) or any(len(row) != 8 for row in rows):
                raise RuntimeError(str(rows))
            runs.append(rows)
        if runs[0] != runs[1]:
            raise RuntimeError(f'Native repeat mismatch: {m}, {model_m}, {analysis}')
    records.append(dict(m=m, modelM=model_m, analysis=analysis, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=runs[0]))
path = pathlib.Path(__file__).with_suffix('.json')
path.write_text(json.dumps(records, indent=2) + '\n')
print('ngspice-47', len(records), 'decks run twice;', sum(len(r['rows']) for r in records), 'samples; JSON SHA256', hashlib.sha256(path.read_bytes()).hexdigest())
