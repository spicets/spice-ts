# MIT. Original self-authored decks. ngspice-47 reference, see bjt-titf-oracle.md.
import itertools
import json
import math
import os
import pathlib
import struct
import subprocess
import sys
import tempfile

version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
if 'ngspice-47 ' not in version:
    raise SystemExit('ngspice-47 required')
output = []
with tempfile.TemporaryDirectory(dir=os.environ['TMPDIR']) as directory:
    cir = pathlib.Path(directory) / 'input.cir'
    raw = pathlib.Path(directory) / 'output.raw'
    for pol, temp, bias, term in itertools.product(['NPN', 'PNP'], [0, 27, 85], [0.62, 0.72], ['linear', 'quadratic', 'both', 'zero', 'signed']):
        sign = 1 if pol == 'NPN' else -1
        coeff = {'linear': 'TITF1=0.002', 'quadratic': 'TITF2=0.00001', 'both': 'TITF1=0.002 TITF2=0.00001', 'zero': 'TITF1=0 TITF2=0', 'signed': 'TITF1=-0.02'}[term]
        deck = f'''BJT ITF {pol} {temp} {bias} {term}
.options temp={temp} reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12
vc c 0 {sign} ac 0.2
vb b 0 {sign*bias} ac 1
ve e 0 0 ac 0.3
q1 c b e qm
.model qm {pol} (IS=1e-15 BF=100 TF=1n XTF=2 ITF=1m {coeff})
.ac dec 1 1k 1Meg
.end
'''
        cir.write_text(deck)
        raw.unlink(missing_ok=True)
        subprocess.run(['ngspice', '-n', '-b', '-r', str(raw), str(cir)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)
        header, binary = raw.read_bytes().split(b'Binary:\n', 1)
        lines = header.decode().splitlines()
        nv = int(next(x.split(':')[1] for x in lines if x.startswith('No. Variables:')))
        points = int(next(x.split(':')[1] for x in lines if x.startswith('No. Points:')))
        ix = lines.index('Variables:')
        names = [line.split()[1] for line in lines[ix+1:ix+1+nv]]
        if points != 4 or any('i('+s+')' not in names for s in ['vc', 'vb', 've']):
            raise SystemExit('unexpected ngspice vectors')
        values = struct.unpack('<' + 'd' * (len(binary)//8), binary)
        if len(values) != points*nv*2 or not all(math.isfinite(v) for v in values):
            raise SystemExit('invalid ngspice data')
        rows = [values[i*nv*2:(i+1)*nv*2] for i in range(points)]
        output.append(dict(deck=deck, frequencies=[p[0] for p in rows], currents={s: [[p[names.index('i('+s+')')*2], p[names.index('i('+s+')')*2+1]] for p in rows] for s in ['vc','vb','ve']}))
if len(output) != 60:
    raise SystemExit('unexpected deck count')
path = pathlib.Path(__file__).with_name('bjt-titf-oracle.json')
content = json.dumps(output, separators=(',', ':')) + '\n'
if sys.argv[1:] == ['--check']:
    if path.read_text() != content:
        raise SystemExit('oracle differs')
elif not sys.argv[1:]:
    path.write_text(content)
else:
    raise SystemExit('usage: python bjt-titf-oracle.py [--check]')
print('decks', len(output), 'scalar current samples', len(output)*4*3*2)
