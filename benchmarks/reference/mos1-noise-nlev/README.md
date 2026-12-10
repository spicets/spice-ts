# MOS1 NLEV noise oracle

The 24 common-source decks are self-authored for this repository. No third-party
netlist is copied. `reference.json` stores each exact titleless deck, its SHA-256,
and ngspice output and input amplitude densities. The generator prepends a title
and appends a control block to run the same circuit; these do not change it.

Reference: ngspice-47, Darwin arm64, default compatibility and temperature.
Pinned equation source: [ngspice-47 mos1noi.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/mos1/mos1noi.c).
The ngspice source is a reference, not copied into this repository.

Run from the repository root:

```sh
spice-heavy python3 benchmarks/reference/mos1-noise-nlev/generate.py
pnpm -C packages/core exec vitest run src/devices/mos1-noise-nlev.test.ts src/analysis/noise.test.ts
```

The generator runs `ngspice -b <deck>` with `set numdgt=16`, `run`,
`setplot noise1`, and `wrdata` for `onoise_spectrum` and `inoise_spectrum`.
It checks that ngspice actually wrote the output, not merely its exit code.
Cases cover NMOS/PMOS, NLEV 0/1/2, M 1/2, KF 0/1e-25, and 10, 100,
1000, 10000 Hz. The tests verify deck hashes and compare each density using
`abs(actual-reference)/max(abs(reference), 1e-30)`, where the floor is in
amplitude-density units. The maximum permitted relative error is 1%.

Measured on the above host: 192 density comparisons, maximum relative error
`5.102659602075786e-7`, RMS relative error `1.9169732911832378e-7`.
Worst point was PMOS NLEV=2 M=2 KF=1e-25 output at 10 Hz: ngspice
`7.15210689846193e-7`, spice-ts `7.152110547938624e-7`. No point exceeded
1%; all measured discrepancies are losses relative to exact equality, not a
claim of speed or general superiority. Before this change, NLEV 0/1 were
rejected, so no numerical before-parity result exists for those cases.
The tests independently check the source's KF, AF, geometry and multiplicity
laws through power-density differences with KF=0.
