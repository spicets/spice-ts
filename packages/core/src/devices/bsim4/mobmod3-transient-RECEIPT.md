# BSIM4 MOBMOD3 transient, issue #3429

The eight finite-pulse RC-load decks are authored for this issue and MIT licensed. The exact deck construction and SHA-256 digests are in `mobmod3-transient.test.ts` and `mobmod3-transient-vectors.json`. They cover NMOS and PMOS at two gate swings for MOBMOD0 and MOBMOD3, using baseline quasi-static selectors and the same circuit cards in both simulators. Only ngspice output controls are added. Each ngspice result was byte-identical across two runs.

The executable reports ngspice-47. Its reported version does not establish its exact build commit. The BSIM4 reference source is [ngspice commit a80f6e3e95d51534905b1f23410a951802666656](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4), Educational Community License 2.0. Reproduce the two-run vectors with `BSIM4_MOB3_GENERATE=1 spice-heavy pnpm -C packages/core exec vitest run src/devices/bsim4/mobmod3-transient.test.ts`. Run the test without that variable to use the checked-in vectors without ngspice.

Compare spice-ts by linear interpolation at ngspice native times. Errors below are peak-normalized max/RMS, with floors 1e-6 V and 1e-10 A. Every signal peak in these decks exceeds both the new floors and the existing 1e-4 V / 1e-12 A family floors. The test applies the stricter existing 0.1% maximum bound and the new 0.2% RMS bound; the new 1% maximum is therefore also met. No comparison losses occurred.

| mode polarity variant | points | v(d) max / RMS | i(vdd) max / RMS | i(vg) max / RMS |
|---|---:|---|---|---|
| 0 n 0 | 259 | 5.663e-8 / 7.891e-9 | 4.698e-8 / 6.547e-9 | 9.419e-7 / 9.867e-8 |
| 0 n 1 | 283 | 5.020e-7 / 1.120e-7 | 4.819e-7 / 1.076e-7 | 9.607e-5 / 6.564e-6 |
| 0 p 0 | 262 | 1.369e-8 / 6.355e-9 | 3.678e-8 / 1.707e-8 | 8.252e-7 / 5.754e-8 |
| 0 p 1 | 272 | 6.349e-8 / 2.580e-8 | 1.422e-7 / 5.778e-8 | 4.527e-6 / 3.008e-7 |
| 3 n 0 | 269 | 3.079e-7 / 7.086e-8 | 1.741e-7 / 4.007e-8 | 5.935e-5 / 4.416e-6 |
| 3 n 1 | 314 | 8.841e-7 / 9.162e-8 | 6.928e-7 / 7.179e-8 | 1.464e-5 / 9.144e-7 |
| 3 p 0 | 262 | 4.661e-8 / 1.814e-8 | 8.506e-8 / 3.311e-8 | 3.762e-6 / 2.599e-7 |
| 3 p 1 | 271 | 2.181e-7 / 7.576e-8 | 3.418e-7 / 1.187e-7 | 8.579e-7 / 1.351e-7 |

Before the admission change the first MOBMOD3 deck raised `UnsupportedModelParameterError`; MOBMOD0 passed. Afterward the eight cases passed. In a separate NMOS charge exercise, zero overlap produced a 53.112 microamp peak gate current and nonzero overlap produced 67.347 microamps; this is a charge-sensitivity check, not an ngspice parity claim. Charge reset and conservation are checked for both polarities. These results do not establish parity outside the bounded model and decks.
