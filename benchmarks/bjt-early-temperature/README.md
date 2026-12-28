# BJT Early voltage temperature coefficients (#3150)

The generated decks and comparison program are original and MIT licensed.
The reference is [ngspice 47](https://ngspice.sourceforge.io/),
[Modified BSD](https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING),
also recorded in [`benchmarks/SOURCES.md`](../SOURCES.md). The coefficient
law is in [bjttemp.c](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c#L83-L97),
and unset coefficients default to zero in bjtsetup.c. Negative nominal VAF/VAR
remain rejected. Zero or omitted Early voltages remain disabled, while a
negative temperature polynomial is not rejected. A finite Early voltage that
scales to zero is rejected explicitly instead of returning non-finite results;
ngspice's behavior at that singularity is not reproduced.

Run with ngspice-47 on PATH:

```sh
spice-heavy pnpm exec tsx benchmarks/bjt-early-temperature/compare.ts
pnpm -C packages/core exec vitest run src/devices/bjt-early-temperature-3150.test.ts
```

The comparison emits every signal's peak-normalized max and RMS error and every
failed signal. The denominator is max(native peak, 1e-10 A) for currents and
max(native peak, 1e-4 V) for voltages. Both metrics must be at most 1%; no
interpolation or per-circuit tolerance is used. It runs each identical deck
twice in ngspice and requires bit-identical output. The corpus contains NPN
and PNP, forward and reverse injection, effective temperatures -20, 27 and
100 C, OP and six-point DC sweeps, each coefficient alone, all combined,
negative polynomial, zero and omitted Early voltages, AREA=2, M=3 and DTEMP=10.

Measured on the development Mac: all 208 decks ran twice with zero native
repeat differences; 832 signals, zero threshold failures. Worst normalized
max error 3.5703539754407354e-11 and worst RMS 1.4577265016227414e-11.
The comparison writes the ngspice vectors used by the offline tests.

Before, using the same decks and the baseline implementation at
71b9a29be653ff72cff411eb6c446b940aac3765 with `--baseline`, 112 decks
returned UnsupportedTemperatureError and have no numeric error. Of the 96
supported decks (384 signals), worst normalized max was
3.5336700481758046e-11 and worst RMS was 1.4426459916396864e-11. The
same 384 signals after the change have identical worst max and RMS values.
The complete post-change set adds the formerly unsupported decks; its worst
numbers above therefore are not a like-for-like improvement claim.
