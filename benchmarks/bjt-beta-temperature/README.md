# BJT beta temperature coefficients (#3135)

These original, generated decks and `compare.ts` are MIT licensed. The reference is
[ngspice 47](https://ngspice.sourceforge.io/) and its
[`bjttemp.c`](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c)
and [`bjtsetup.c`](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjtsetup.c)
(ngspice Modified BSD, see its [COPYING](https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING)).
This is the TLEV=0 subset, not a complete temperature model. Other nonzero TLEV,
TLEVC and unported laws continue to be rejected away from TNOM.

ngspice defaults TLEV and each coefficient to zero, but tests whether a beta
coefficient was **given**, not whether it is nonzero. A given zero overrides XTB
for that direction away from TNOM. An absent pair retains XTB, and all values
are unchanged at TNOM. ISE/ISC continue to use the XTB factor even when beta
coefficients are supplied. This distinction matters for models with nonzero XTB.

## Reproduction and results

On Darwin arm64, ngspice-47 and the same generated netlist bytes in both engines:

```sh
export TMPDIR="$HOME/.hermes/profiles/spice-ts-engineer/cache/scratch"
spice-heavy pnpm exec tsx benchmarks/bjt-beta-temperature/compare.ts
pnpm -C packages/core exec vitest run src/devices/bjt-beta-temperature-3135.test.ts
```

The first command exits 0: 672 OP/DC decks, 3,360 signal comparisons, worst
peak-normalized maximum error 7.418107901210511e-13, zero signals above 0.01.
`losses.json` lists maximum and RMS error for **every** signal, including all
nonzero losses. Each denominator is the greater of the ngspice signal peak and
the uniform corpus floor (1e-4 V or 1e-10 A). `oracle.json` contains the exact
decks and native values. The test replays them offline at the 1% criterion.
The DC sweeps have 11 points; OP has one point. No interpolation is used.

The matrix includes NPN/PNP, forward/reverse active, nominal 27 C and 0/80 C,
individual coefficients and their combination, absent and explicitly zero
coefficients, circuit TEMP, instance TEMP/DTEMP, and two-instance decks with
independent temperatures. At 80 C, relative to explicitly zero coefficients,
the native forward gain changes by 26.5% for TBF1 and 14.045% for TBF2;
reverse gain changes by 26.5% for TBR1 and 14.045% for TBR2. The test independently
checks that each change exceeds 1% in both engines, for each polarity.

Before the change, the targeted RED test exited 1 with
`UnsupportedTemperatureError` for TBF1 at 47 C. After it, the same test exited 0.
The baseline rejected nonzero coefficients, so a before/after numerical error is
not defined; the error above is the post-change comparison, not a speed claim.
