#!/usr/bin/env python3
"""Generate identical-deck TEMPMOD=3 ngspice-47 reference; use --check to verify.

The input decks are self-authored MIT fixtures from tempmod2-parity.test.ts.
Run under spice-heavy because this invokes the ngspice batch corpus.
"""
import argparse
import json
import struct
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
parser = argparse.ArgumentParser()
parser.add_argument('--check', action='store_true')
args = parser.parse_args()
version = subprocess.check_output(['ngspice', '--version'], text=True)
if 'ngspice-47' not in version:
    raise SystemExit('ngspice-47 is required')
source = (HERE / 'tempmod2-parity.test.ts').read_text()
lines = [line for line in source.splitlines() if line.strip().startswith('{"deck"')]
references = []
with tempfile.TemporaryDirectory() as directory:
    deck_path = Path(directory) / 'deck.cir'
    raw_path = Path(directory) / 'output.raw'
    for line in lines:
        deck = json.loads(line.strip().rstrip(','))['deck'].replace('TEMPMOD=2', 'TEMPMOD=3')
        deck_path.write_text(deck)
        subprocess.run(['ngspice', '-b', '-r', str(raw_path), str(deck_path)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        raw = raw_path.read_bytes()
        plots = {}
        while raw:
            header, data = raw.split(b'Binary:\n', 1)
            fields = header.decode('ascii').splitlines()
            kind = next(x.split(': ', 1)[1] for x in fields if x.startswith('Plotname:'))
            count = int(next(x.split(':', 1)[1] for x in fields if x.startswith('No. Points:')))
            variables = int(next(x.split(':', 1)[1] for x in fields if x.startswith('No. Variables:')))
            if 'i(vd)' not in fields[-1].lower():
                raise SystemExit('expected i(vd) as the last current vector')
            size = 8 * count * variables
            values = struct.unpack('<' + 'd' * count * variables, data[:size])
            plots[kind] = list(values[variables-1::variables])
            raw = data[size:]
        references.append({'deck': deck, 'op': plots['Operating Point'][0], 'points': plots['DC transfer characteristic']})

cases = '\n'.join('  ' + json.dumps(item, separators=(',', ':')) + ',' for item in references)
prefix, tail = source.split('const cases: { deck: string; op: number; points: number[] }[] = [\n', 1)
_, suffix = tail.split('\n];', 1)
result = prefix + 'const cases: { deck: string; op: number; points: number[] }[] = [\n' + cases + '\n];' + suffix.replace('TEMPMOD=2', 'TEMPMOD=3')
target = HERE / 'tempmod3-parity.test.ts'
if args.check:
    if target.read_text() != result:
        raise SystemExit('TEMPMOD=3 oracle differs')
else:
    target.write_text(result)
print(f'Verified {len(references)} cases' if args.check else f'Generated {len(references)} cases')
