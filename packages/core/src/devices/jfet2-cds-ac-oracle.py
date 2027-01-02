# MIT. Reproduce with: spice-heavy python3 packages/core/src/devices/jfet2-cds-ac-oracle.py
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile

folder = Path(__file__).resolve().parent
base = (folder / 'jfet2-cds-ac-oracle.cir').read_text()
records = []
with tempfile.TemporaryDirectory() as temp:
    directory = Path(temp)
    for polarity in (1, -1):
        for area, mult in ((1, 1), (2, 1), (1, 3)):
            for cds in ('0', '1p', '10p'):
                deck = (base.replace('Vdd supply 0 5', f'Vdd supply 0 {5 * polarity}')
                    .replace('Vg g 0 DC -1', f'Vg g 0 DC {-polarity}')
                    .replace('AREA=1 M=1', f'AREA={area} M={mult}')
                    .replace('NJF LEVEL=2 CDS=1p', f'{"NJF" if polarity == 1 else "PJF"} LEVEL=2 CDS={cds}'))
                vectors = 'v(d) v(s) v(g) v(supply) v(j1#drain) v(j1#source) i(vdd) i(vg) i(vs)'
                data = directory / 'data.txt'
                control = f'.control\nset noaskquit\nsave {vectors}\nac lin 3 1k 1Meg\nset wr_singlescale\nset numdgt=16\nwrdata {data} {vectors}\n.endc\n.end\n'
                input_path = directory / 'input.cir'
                input_path.write_text(deck.replace('.end\n', control))
                samples = []
                for _ in range(2):
                    data.unlink(missing_ok=True)
                    proc = subprocess.run(['ngspice', '-b', str(input_path)], capture_output=True, text=True, check=True)
                    if not data.exists():
                        raise RuntimeError(proc.stdout + proc.stderr)
                    samples.append([[float(x) for x in line.split()] for line in data.read_text().splitlines()])
                if samples[0] != samples[1]:
                    raise RuntimeError(f'Native runs differ: {polarity} {area} {mult} {cds}')
                record = dict(polarity=polarity, area=area, mult=mult, cds=cds,
                    sha256=hashlib.sha256(deck.encode()).hexdigest(), samples=samples[0])
                if cds == '0':
                    probe = deck.replace(f'Vdd supply 0 {5 * polarity}', f'Vdd supply 0 {5 * polarity} AC 1')
                    probe = probe.replace(f'Vg g 0 DC {-polarity} AC 1', f'Vg g 0 DC {-polarity} AC 0')
                    input_path.write_text(probe.replace('.end\n', control))
                    runs = []
                    for _ in range(2):
                        data.unlink(missing_ok=True)
                        proc = subprocess.run(['ngspice', '-b', str(input_path)], capture_output=True, text=True, check=True)
                        if not data.exists():
                            raise RuntimeError(proc.stdout + proc.stderr)
                        runs.append([[float(x) for x in line.split()] for line in data.read_text().splitlines()])
                    if runs[0] != runs[1]:
                        raise RuntimeError(f'Native probe runs differ: {polarity} {area} {mult}')
                    record['probeSha256'] = hashlib.sha256(probe.encode()).hexdigest()
                    record['probe'] = runs[0]
                records.append(record)
(folder / 'jfet2-cds-ac-oracle.json').write_text(json.dumps(records, indent=2) + '\n')
print(f'{len(records)} decks and {sum("probe" in r for r in records)} probes, each repeated twice; '
      f'{sum(len(r["samples"]) + len(r.get("probe", [])) for r in records)} samples')
