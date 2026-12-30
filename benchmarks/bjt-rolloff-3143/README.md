# BJT high-injection temperature coefficients (#3143)

The generated, titled decks and comparison program are original and MIT licensed.
The native reference is [ngspice 47](https://ngspice.sourceforge.io/),
[Modified BSD](https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING).
The law and area convention are in [bjttemp.c lines 88–103](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bjt/bjttemp.c#L88-L103).
A zero or omitted IKF/IKR disables that roll-off. The model rejects a finite
knee whose temperature-adjusted value is nonpositive or nonfinite. Nonzero
unsupported temperature laws and modes remain guarded.

Reproduce, with ngspice-47 on PATH:

```sh
spice-heavy pnpm exec tsx benchmarks/bjt-rolloff-3143/compare.ts
pnpm -C packages/core exec vitest run src/devices/bjt-rolloff-temperature-3143.test.ts
```

The first command runs every identical deck twice natively, compares both
voltage-source currents against spice-ts, emits each signal's max and RMS
absolute error in amperes, and refreshes the offline oracle. Its pass criterion
is pointwise absolute error at most max(1e-12 A, 1e-6 times the absolute native
current). No circuit-specific tolerance or interpolation is used.

Measured locally: 168 decks, 336 signals, zero native repeat differences, zero
failed signals. The largest absolute error and largest per-signal RMS error were
both 1.3855583347321954e-13 A. The worst error divided by its pointwise allowed
error was 4.382275616067867e-7. 329 signals had nonzero errors; the script
prints every loss, not only the worst. The corpus covers NPN/PNP, forward and
reverse injection, -20/27/100 C, OP and six-point DC sweeps, absent, given-zero,
individual linear/quadratic and combined coefficients, AREA=2 and M=3. Tests
also cover instance TEMP and DTEMP, zero knee currents and invalid-state recovery.

Before the change, the focused test exited 1 with UnsupportedTemperatureError
at 100 C for TIKF1. Thus numerical before-errors are undefined for nonzero
coefficients; no frozen benchmark score improvement is claimed.
