# Semiconductor differential noise (#2618)

Original project-authored MIT decks, no copied third-party circuits. The exact
UTF-8 netlist bytes, including final LF, are generated from the BJT and MOS1
literal templates in `packages/core/src/analysis/noise-semiconductor-differential.test.ts`
with output `outp,outn`.

| Deck | Bytes | SHA-256 |
| --- | ---: | --- |
| BJT | 252 | `a8b990fee2a379f99be39d67a8795135d07b07f314eb4e470326be158274e7dd` |
| MOS1 | 233 | `65088cc05fbe2dc433d129a694426aff69e8c8a1135e21df8629686804b94a8e` |

Before, both were rejected by spice-ts with `.noise differential voltage output
only supports resistor noise`, so no before numeric spectra exist. After, both
execute and agree with ngspice-47 at seven frequencies from 100 Hz to 10 kHz.
The BJT is a two-transistor differential pair; the MOS1 circuit has a source
degeneration resistor, so both measured terminals carry signal. At 27 C,
ngspice used SPARSE 1.3. Reproduce (TMPDIR must be a writable scratch directory):

```sh
mkdir -p "$TMPDIR/noise2618"
python3 - <<'PY'
from pathlib import Path
import hashlib, os
s = Path('packages/core/src/analysis/noise-semiconductor-differential.test.ts').read_text()
p = Path(os.environ['TMPDIR']) / 'noise2618'
for name in ['bjt', 'mos']:
    template = s.split(f'const {name} = (output: string) => `', 1)[1].split('`;', 1)[0]
    deck = template.replace('${output}', 'outp,outn')
    (p / f'{name}.cir').write_text(deck)
    print(name, len(deck.encode()), hashlib.sha256(deck.encode()).hexdigest())
    control = '.control\nset numdgt=15\nrun\nsetplot noise1\nprint all\nsetplot noise2\nprint all\n.endc\n.end\n'
    (p / f'{name}-ng.cir').write_text(deck.replace('.end\n', control))
PY
spice-heavy sh -c 'for n in bjt mos; do ngspice -b -n "$TMPDIR/noise2618/$n-ng.cir" > "$TMPDIR/noise2618/$n.log" 2>&1 || exit; done'
pnpm -C packages/core exec vitest run src/analysis/noise-semiconductor-differential.test.ts
```

Both engines receive identical circuit and analysis bytes; the ngspice copy
only adds a control block to select and print its spectra and totals. To print
the actual spice-ts result, run once for each name:

```sh
DECK="$TMPDIR/noise2618/bjt.cir" pnpm exec tsx -e 'import {readFileSync} from "node:fs"; import {simulate} from "./packages/core/src/index.ts"; simulate(readFileSync(process.env.DECK!,"utf8")).then(r=>console.log(JSON.stringify(r.noise)))'
```

## Spectrum errors and losses

All seven values happen to be frequency-independent for these decks. Thus max
and RMS absolute errors are equal, as are max and RMS pointwise relative errors.
Normalized max and RMS error use absolute error divided by the greater of the
ngspice spectrum peak and 1e-12, the existing corpus noise floor. These are
nonzero losses; there is no speed comparison or superiority claim.

| Deck, density | max/RMS absolute | max/RMS relative | max/RMS normalized |
| --- | ---: | ---: | ---: |
| BJT output | 1.5543738574e-13 | 8.6167747571e-6 | 8.6167747571e-6 |
| BJT input | 3.0292364601e-14 | 1.3124300314e-5 | 1.3124300314e-5 |
| MOS1 output | 1.4622136539e-15 | 1.7931164960e-7 | 1.7931164960e-7 |
| MOS1 input | 6.9000414125e-16 | 1.5268989634e-7 | 1.5268989634e-7 |

| Integrated RMS | ngspice | spice-ts | absolute error | relative and normalized error |
| --- | ---: | ---: | ---: | ---: |
| BJT output | 1.794850746658917e-6 | 1.7948352808343097e-6 | 1.5465824607e-11 | 8.6167747575e-6 |
| BJT input | 2.296543167760976e-7 | 2.2965733082831935e-7 | 3.0140522218e-12 | 1.3124300314e-5 |
| MOS1 output | 8.113718317859577e-7 | 8.113719772743791e-7 | 1.4548842143e-13 | 1.7931164939e-7 |
| MOS1 input | 4.496338451574758e-7 | 4.496339138120211e-7 | 6.8654545274e-14 | 1.5268989649e-7 |

Swapping terminals preserves both spectra and totals; explicit ground equals
single-ended output. Same-node output produces a warning and zero spectra;
zero gain uses the existing 1e-20 squared-gain floor. BSIM3 and JFET noise are
rejected, not silently counted as noiseless. Existing differential diode and
series-resistance diode noise tests remain passing. This is not a claim about
uncovered models or circuits.
