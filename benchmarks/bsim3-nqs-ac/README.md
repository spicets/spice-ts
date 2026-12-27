# BSIM3 NQSMOD AC #3133

The four project-authored decks in `decks.ts` are MIT licensed. `reference.ts` runs the identical netlists against ngspice-47 and records their SHA-256 and 61 complex points per sweep in `ngspice.json`. Sweep: 1 MHz to 1 THz, 10 points/decade. No circuit-specific tolerances. The per-component metric is absolute real or imaginary error divided by the greater of that component's native peak and the established quantity floor (1e-4 V or 1e-10 A). Each row reports the maximum and RMS of those normalized errors. Limit: 0.01. No losses observed in these four decks; these are not an exhaustive model validation.

Native source: [ngspice-47 b3acld.c lines 141-216](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bsim3/b3acld.c#L141-L216), [lines 253-329](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bsim3/b3acld.c#L253-L329), and [lines 425-453](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/bsim3/b3acld.c#L425-L453). License: [ngspice COPYING](https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING), modified BSD for this source. Local baseline: origin/main `a8dd9c2ad6f71527b4b7e1b1f1291cdbad7d9acd` rejected the NQS AC deck with `UNSUPPORTED_MODEL_PARAMETER` (one RED test). Head solved it. The QS-NQS complex output difference divided by native QS peak is 0.01599951930405843 NMOS and 0.01599951930405838 PMOS; spice-ts gives 0.015999519304057113 and 0.015999519304057096 respectively. This is a correctness comparison, not a speed benchmark.

Regenerate: `spice-heavy pnpm exec tsx benchmarks/bsim3-nqs-ac/reference.ts`. Verify: `pnpm -C packages/core exec vitest run src/devices/bsim3-nqs-ac-3133.test.ts`. Recorded on macOS, ngspice-47, one sweep per deck. The noise path and simultaneous NQSMOD/ACNQSMOD remain unsupported. Older model revisions remain unsupported for NQSMOD AC.

| Device | NQSMOD | Signal | Part | Max | RMS |
|---|---:|---|---|---:|---:|
| NMOS | 0 | `v(in)` | re | 1.3322687638518042e-15 | 3.761354738695975e-16 |
| NMOS | 0 | `v(in)` | im | 2.1749120538668176e-15 | 6.330701854958558e-16 |
| NMOS | 0 | `v(out)` | re | 6.846318282934886e-14 | 4.5193918187785135e-14 |
| NMOS | 0 | `v(out)` | im | 6.687267190570016e-14 | 2.2455278168188002e-14 |
| NMOS | 0 | `i(vdd)` | re | 6.830939601213216e-14 | 4.52081012917372e-14 |
| NMOS | 0 | `i(vdd)` | im | 6.658226378529963e-14 | 2.2427415229076312e-14 |
| NMOS | 0 | `i(vin)` | re | 1.409464841296603e-15 | 3.8175658087286576e-16 |
| NMOS | 0 | `i(vin)` | im | 2.347509926562663e-15 | 8.044045027085847e-16 |
| NMOS | 1 | `v(in)` | re | 1.3322687047855197e-15 | 3.8558928584129984e-16 |
| NMOS | 1 | `v(in)` | im | 1.867386801091873e-15 | 6.043203430317595e-16 |
| NMOS | 1 | `v(out)` | re | 6.833937508490191e-14 | 4.5134455877512196e-14 |
| NMOS | 1 | `v(out)` | im | 6.717868511146355e-14 | 2.2622002664031765e-14 |
| NMOS | 1 | `i(vdd)` | re | 6.806758833786192e-14 | 4.5160929332881483e-14 |
| NMOS | 1 | `i(vdd)` | im | 6.689415460263034e-14 | 2.2588371899667506e-14 |
| NMOS | 1 | `i(vin)` | re | 1.3010503807472848e-15 | 3.948056829525509e-16 |
| NMOS | 1 | `i(vin)` | im | 2.279524903676603e-15 | 7.839061748162485e-16 |
| PMOS | 0 | `v(in)` | re | 1.4432911608394545e-15 | 3.883467632703319e-16 |
| PMOS | 0 | `v(in)` | im | 1.9459739429334684e-15 | 6.34631691410472e-16 |
| PMOS | 0 | `v(out)` | re | 6.821557638150312e-14 | 4.5183764919232e-14 |
| PMOS | 0 | `v(out)` | im | 6.743305742446301e-14 | 2.251187959459624e-14 |
| PMOS | 0 | `i(vdd)` | re | 6.818839778829875e-14 | 4.7486884071997436e-14 |
| PMOS | 0 | `i(vdd)` | im | 8.845830012419798e-14 | 3.367000931050687e-14 |
| PMOS | 0 | `i(vin)` | re | 1.3552546550928876e-15 | 3.9053653992810496e-16 |
| PMOS | 0 | `i(vin)` | im | 2.347509926562663e-15 | 8.226450940359832e-16 |
| PMOS | 1 | `v(in)` | re | 1.3322687047855197e-15 | 3.5838472855240405e-16 |
| PMOS | 1 | `v(in)` | im | 2.1008101512283573e-15 | 6.089776131836996e-16 |
| PMOS | 1 | `v(out)` | re | 6.809176865343488e-14 | 4.5222918158820666e-14 |
| PMOS | 1 | `v(out)` | im | 6.717868511146355e-14 | 2.2615045640336375e-14 |
| PMOS | 1 | `i(vdd)` | re | 6.818839648453632e-14 | 4.761765529715225e-14 |
| PMOS | 1 | `i(vdd)` | im | 8.324710065865649e-14 | 3.167085435707297e-14 |
| PMOS | 1 | `i(vin)` | re | 1.3552608132784216e-15 | 3.734472594921698e-16 |
| PMOS | 1 | `i(vin)` | im | 2.279524903676603e-15 | 7.596325695471472e-16 |
