# SPDX-License-Identifier: MIT
# Self-authored ngspice-47 oracle generator for issue #2768.
import itertools
import json
from pathlib import Path
import re
import subprocess
import tempfile

cases = list(itertools.product([1, -1], [0.1, 0.2], [-2.2, -2, -1.7], [0.1, 1, 3], [1, -1], [1, 2], [1, 2]))
lines = ['JFET VST native oracle', '.options numdgt=17']
for i, (pol, vst, vg, vd, direction, area, multiplier) in enumerate(cases):
    d = direction * vd
    g = vg + min(d, 0)
    lines.extend([f'Vd{i} d{i} 0 {pol * d}', f'Vg{i} g{i} 0 {pol * g}',
                  f'J{i} d{i} g{i} 0 model{i} area={area} m={multiplier}',
                  f'.model model{i} {"NJF" if pol == 1 else "PJF"} level=2 vst={vst}'])
lines.extend(['.control', 'set noaskquit', 'set numdgt=17', 'op'])
lines.extend(f'print @j{i}[id] @j{i}[gm] @j{i}[gds]' for i in range(len(cases)))
lines.extend(['quit', '.endc', '.end'])
with tempfile.TemporaryDirectory() as tmp:
    deck = Path(tmp) / 'oracle.cir'
    deck.write_text('\n'.join(lines) + '\n')
    output = subprocess.run(['ngspice', '-b', str(deck)], capture_output=True, text=True, check=True).stdout
matches = re.findall(r'@j(\d+)\[(id|gm|gds)\] =\s*([^\s]+)', output)
if len(matches) != len(cases) * 3:
    raise RuntimeError(f'missing native outputs: {len(matches)} of {len(cases) * 3}')
rows = [dict(zip(('polarity', 'vst', 'vg', 'vd', 'direction', 'area', 'm'), case)) for case in cases]
for i, name, value in matches:
    rows[int(i)][name] = float(value)
Path(__file__).with_name('jfet2-vst-oracle.json').write_text(json.dumps(rows, indent=2) + '\n')
print(f'{len(rows)} native operating points, {len(matches)} values')
