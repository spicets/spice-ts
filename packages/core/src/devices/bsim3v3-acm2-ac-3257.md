# BSIM3 ACM2 quasi-static AC oracle, issue #3257

These 16 self-authored decks are MIT licensed. The checked-in JSON records each complete identical deck and its SHA-256. `bsim3v3-acm2-ac-3257-reference.ts` runs each deck twice with ngspice-47 and rejects any difference. Native source and licence: [ngspice a80f6e3](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656), [COPYING](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING), [ACM_junctionCapacitances](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c#L355-L450). These are not frozen benchmark fixtures.

Each NMOS and PMOS uses 2 and 5 µm width at 27 and 75 °C. Loaded cases have nonzero CJ, CJSW, CJSWG and finite RDC/RSC; controls have zero junction capacitances and no added resistance. All use WMLT, XW and HDIF. At 27 °C NMOS has explicit large perimeters, PMOS has an explicit zero area and short drain perimeter. At 75 °C geometry is omitted. Sweeps span 1 MHz to 100 GHz, 26 aligned frequencies per deck. KCL is checked at each point.

The existing BSIM3 AC tolerance is unchanged. For each of 14 real/imaginary terminal-voltage and source-current vectors, errors are normalized by the larger of the reference component peak and 1e-4 V or 1e-10 A. Every error must be finite. The table shows the largest vector max and RMS and the count of vectors above 0.01 per deck. These cases do not prove all biases or model parameters.

| Device | Width µm | °C | Junctions | Worst max | Worst RMS | Losses / 14 |
|---|---:|---:|---|---:|---:|---:|
| NMOS | 2 | 27 | loaded | 1.297e-13 | 1.125e-13 | 0 |
| NMOS | 2 | 27 | zero | 3.752e-14 | 3.114e-14 | 0 |
| NMOS | 2 | 75 | loaded | 3.389e-14 | 2.964e-14 | 0 |
| NMOS | 2 | 75 | zero | 1.078e-14 | 9.226e-15 | 0 |
| NMOS | 5 | 27 | loaded | 1.731e-15 | 1.125e-15 | 0 |
| NMOS | 5 | 27 | zero | 3.140e-15 | 9.884e-16 | 0 |
| NMOS | 5 | 75 | loaded | 3.979e-11 | 3.333e-11 | 0 |
| NMOS | 5 | 75 | zero | 4.574e-11 | 1.934e-11 | 0 |
| PMOS | 2 | 27 | loaded | 8.161e-14 | 7.173e-14 | 0 |
| PMOS | 2 | 27 | zero | 3.921e-14 | 3.183e-14 | 0 |
| PMOS | 2 | 75 | loaded | 3.488e-14 | 3.031e-14 | 0 |
| PMOS | 2 | 75 | zero | 1.152e-14 | 9.900e-15 | 0 |
| PMOS | 5 | 27 | loaded | 8.397e-16 | 3.425e-16 | 0 |
| PMOS | 5 | 27 | zero | 5.844e-15 | 2.520e-15 | 0 |
| PMOS | 5 | 75 | loaded | 3.978e-11 | 3.332e-11 | 0 |
| PMOS | 5 | 75 | zero | 4.574e-11 | 1.934e-11 | 0 |

Regenerate: `spice-heavy pnpm exec tsx packages/core/src/devices/bsim3v3-acm2-ac-3257-reference.ts`. Verify: `pnpm -C packages/core exec vitest run src/devices/bsim3v3-acm2-ac-3257.test.ts`. On base cce5f61ba7e1c5b45d2f194f01af2ff0dd6fd72c the initial 16 parity cases failed at the ACM guard and six guards passed (exit 1). After implementation and additional guard tests, all 25 passed (exit 0). The wider eight-file run passed 729 tests. The test prints all 224 vector max and RMS values. No runtime comparison is claimed.
