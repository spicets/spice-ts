# MOS1 temperature noise oracle

The 30 decks are original project-authored MIT material. No third-party netlist
is copied. `reference.json` contains each exact titleless deck, its SHA-256, and
ngspice's input and output amplitude-density vectors. The generator adds only a
SPICE title and a control block. See `benchmarks/SOURCES.md` for source licensing.

Reference: ngspice-47, Darwin arm64. Equations audited against
[mos1noi.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/mos1/mos1noi.c).
The source is referenced, not copied. Node v22.23.4, pnpm 10.28.1.

```sh
spice-heavy python3 benchmarks/reference/mos1-noise-temperature/generate.py
pnpm exec tsx benchmarks/reference/mos1-noise-temperature/compare.ts
pnpm -C packages/core exec vitest run src/devices/mos1-noise-temperature.test.ts src/devices/mos1-noise-nlev.test.ts src/analysis/noise.test.ts src/analysis/noise-temperature-1161.test.ts
```

NMOS and PMOS, NLEV 0/1/2, M=2 and KF=1e-25 are exercised at 10, 100,
1000 and 10000 Hz. Circuit TEMP=0/77, instance TEMP=0, DTEMP=50, and
TEMP=0 with DTEMP=50 are covered. Each deck uses the same bytes in both
engines. ngspice runs in batch mode, and its control block writes the spectra.

Before the change the simulator rejected all 30 cases, so no numerical parity
result existed. Afterward, 240 density comparisons yielded maximum relative
error 2.6030302732723105e-7 and RMS 1.1166740104291716e-7 using
`abs(actual-reference)/max(abs(reference), 1e-30)`. The worst discrepancy was
PMOS NLEV=2 circuit TEMP=0 output at 10000 Hz, spice-ts 1.976869632954445e-8
versus ngspice 1.976869118369429e-8. All nonzero errors are losses relative to
exact equality; none exceeds the 1% threshold. This does not claim general
superiority or speed improvement.
