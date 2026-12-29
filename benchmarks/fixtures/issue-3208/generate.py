# Original MIT-licensed fixtures, see README.md.
import hashlib
import json
import re
from pathlib import Path
import subprocess
import tempfile

root = Path(__file__).resolve().parent
version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
if 'ngspice-47 ' not in version:
    raise RuntimeError('Expected ngspice-47')
references = []
pairs = [('vto', 'vth0'), ('tcvth', 'vtotc'), ('mu', 'bex')]
for sign, polarity in [(1, 'nchan'), (-1, 'pchan')]:
    for canonical, alias in pairs:
        for first, second in [(canonical, alias), (alias, canonical)]:
            for syntax in ['equals', 'space']:
                values = [sign, 2 * sign, 3 * sign] if canonical == 'vto' else (
                    [-0.001, -0.002, -0.003] if canonical == 'tcvth' else [-1, -2, -3])
                def assignment(key, value):
                    return f'{key}{"=" if syntax == "equals" else " "}{value}'
                params = f'{assignment(first.upper(), values[0])} {assignment(second, values[1])}\n+ {assignment(first, values[2])}'
                fixed = '' if canonical == 'vto' else f'vto={2 * sign}'
                name = f'{polarity}-{first}-{syntax}'
                text = f'''VDMOS issue 3208 {name}
.options TEMP=75 RELTOL=1e-10 ABSTOL=1e-15 VNTOL=1e-12
Vd d 0 {5 * sign}
Vg g 0 {4 * sign}
M1 d g 0 power
.model power vdmos ({polarity} kp=1 tnom=27 {fixed} {params})
.op
.dc Vg 0 {5 * sign} {sign}
.end
'''
                (root / f'{name}.cir').write_text(text)
                with tempfile.TemporaryDirectory() as tmp:
                    tmp = Path(tmp)
                    commands = f'''.control
set noaskquit
set numdgt=17
set wr_singlescale
op
showmod m1
wrdata {tmp / 'op.dat'} v(d) v(g) i(vd) i(vg)
dc Vg 0 {5 * sign} {sign}
wrdata {tmp / 'dc.dat'} v(d) v(g) i(vd) i(vg)
quit
.endc
.end
'''
                    run = tmp / 'run.cir'
                    run.write_text(text.replace('.end\n', commands))
                    result = subprocess.run(['ngspice', '-b', str(run)], capture_output=True, text=True, check=True)
                    warnings = [line for line in (result.stdout + result.stderr).splitlines() if 'warning' in line.lower() or 'error' in line.lower()]
                    if warnings:
                        raise RuntimeError(f'{name}: {warnings}')
                    match = re.search(rf'^\s*{canonical}\s+(\S+)', result.stdout, re.MULTILINE | re.IGNORECASE)
                    if not match or float(match.group(1)) != values[2]:
                        raise RuntimeError(f'{name}: native final assignment not observed: {match.group(1) if match else "missing"}')
                    def rows(path):
                        return [[float(v) for v in line.split()] for line in path.read_text().splitlines()]
                    references.append({'id': name, 'sha256': hashlib.sha256(text.encode()).hexdigest(),
                                       'op': rows(tmp / 'op.dat'), 'dc': rows(tmp / 'dc.dat')})
(root / 'reference.json').write_text(json.dumps({'ngspice': '47', 'references': references}, indent=2) + '\n')
print(f'Captured {len(references)} decks')
