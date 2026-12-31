# BSIM3 ACM1 AC oracle, issue #3252

The 16 self-authored decks in `bsim3v3-acm1-ac-3252-reference.ts` are MIT licensed. The checked-in JSON contains the identical deck text, each deck's SHA-256, and 26 complex points. The reference script ran each deck twice with ngspice-47 and rejected any difference between runs. Source: ngspice commit [a80f6e3e95d51534905b1f23410a951802666656](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656), [licence](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING), with ACM1 geometry in [devsup.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/devsup.c#L355-L400) and the capacitance inputs in [b3ld.c](https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim3/b3ld.c#L2299-L2324).

Sweeps span 1 MHz to 100 GHz. The 2 µm and 5 µm NMOS and PMOS cases each run at 27 °C and 75 °C. Loaded cases have nonzero CJ, CJSW, CJSWG, TCJ, TCJSW, RDC and RSC; controls have zero junction capacitances and no added series resistance. Both include nondefault WMLT and XW and explicit AD/AS/PD/PS, which ACM1 ignores for junctions. Only LEVEL=8 finite series resistance is supported by the existing static path. The source and drain prime nodes are exercised in the loaded cases.

The existing BSIM3 AC comparison normalizes each real or imaginary component's absolute error by the greater of the reference component peak and 1e-4 V or 1e-10 A. Limit 0.01, unchanged. Each row gives the worst max and worst RMS among the 14 component vectors, each with 26 frequencies. Voltages cover all four transistor terminals; currents cover all independent voltage sources. KCL is checked at each frequency. Zero rows exceed the limit. These fixtures do not establish parity for every bias or model parameter.

| Device | Width µm | °C | Junctions | Worst max | Worst RMS | Losses |
|---|---:|---:|---|---:|---:|---:|
| NMOS | 2 | 27 | loaded | 5.068e-15 | 1.081e-15 | 0 |
| NMOS | 2 | 27 | zero | 1.515e-15 | 6.778e-16 | 0 |
| NMOS | 2 | 75 | loaded | 4.648e-15 | 1.010e-15 | 0 |
| NMOS | 2 | 75 | zero | 1.195e-15 | 3.247e-16 | 0 |
| NMOS | 5 | 27 | loaded | 2.995e-15 | 5.999e-16 | 0 |
| NMOS | 5 | 27 | zero | 8.461e-15 | 2.028e-15 | 0 |
| NMOS | 5 | 75 | loaded | 8.185e-15 | 2.304e-15 | 0 |
| NMOS | 5 | 75 | zero | 1.416e-15 | 4.905e-16 | 0 |
| PMOS | 2 | 27 | loaded | 3.254e-15 | 8.565e-16 | 0 |
| PMOS | 2 | 27 | zero | 3.411e-15 | 1.220e-15 | 0 |
| PMOS | 2 | 75 | loaded | 5.077e-15 | 1.206e-15 | 0 |
| PMOS | 2 | 75 | zero | 1.355e-15 | 5.128e-16 | 0 |
| PMOS | 5 | 27 | loaded | 4.535e-15 | 1.115e-15 | 0 |
| PMOS | 5 | 27 | zero | 8.898e-15 | 3.247e-15 | 0 |
| PMOS | 5 | 75 | loaded | 6.856e-15 | 1.505e-15 | 0 |
| PMOS | 5 | 75 | zero | 1.175e-15 | 3.427e-16 | 0 |

Regenerate with `spice-heavy pnpm exec tsx packages/core/src/devices/bsim3v3-acm1-ac-3252-reference.ts`. Verify with `pnpm -C packages/core exec vitest run src/devices/bsim3v3-acm1-ac-3252.test.ts`. On refreshed base `ee3cf36e4d74a22381fbda4ed000f005d9383ce3`, 16 AC cases failed with the ACM guard and six guard cases passed. After implementation, 23 tests passed. The wider seven-file regression run passed 1,371 tests. The test prints all individual max and RMS values; no performance claim is made.
