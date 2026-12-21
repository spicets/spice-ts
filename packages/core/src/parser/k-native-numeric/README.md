# K-card native numeric oracle

The two decks are self-authored for issue #2805 and released under the MIT license.

Copyright (c) 2026 spice-ts contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

Reference: ngspice-47, https://ngspice.sourceforge.io/ (ngspice source and releases:
https://sourceforge.net/projects/ngspice/files/ng-spice-rework/47/). No compatibility
mode was selected. Each JSON row contains frequency, real and imaginary primary
voltage, real and imaginary secondary voltage. Capture on the same host as follows:

```sh
ngspice --version
for name in zero nonzero; do
  ngspice -b -r "$name.raw" "$name.cir"
done
python3 - <<'PY'
import json, struct
from pathlib import Path
for name in ('zero', 'nonzero'):
    data = Path(f'{name}.raw').read_bytes().split(b'Binary:\n', 1)[1]
    values = struct.unpack('=' + 'd' * (len(data) // 8), data)
    rows = [values[i:i + 14] for i in range(0, len(values), 14)]
    Path(f'{name}.json').write_text(json.dumps([[r[0], r[4], r[5], r[6], r[7]] for r in rows], indent=2) + '\n')
PY
```

The raw complex vectors are frequency, v(in), v(primary), v(out), i(l2),
i(l1), i(v1). ngspice `show k1` after `op` reports mutual inductance, not
the raw coefficient: 0 for `0m9` and 0.016 H for `0.8`, with these windings.
Tests compare the identical decks and all five matched frequencies, using the
existing coupling-test normalization and 1e-9 maximum tolerance. The 1e-12
normalization floor is relevant for the identically zero secondary waveform.
