# ngspice 47 `spec` reference fixtures

These self-authored circuits and captured reference vectors are MIT licensed. See LICENSE. They were written for spice-ts issue #2612 and use no external circuit source. The `.out` files are native numerical reference fixtures intended for the downstream integration test, not test-run receipts. The circuit bodies are identical between the native and spice-ts executions; only the control commands select the analysis and output.

## Capture

Native executable: Homebrew `/opt/homebrew/bin/ngspice`, `ngspice --version` reports ngspice-47, compiled with KLU. Captured 2026-12-09 on macOS, with ngspice's reported SPARSE 1.3 solver. From this directory run each command separately:

```sh
spice-heavy ngspice -b smoke.cir > smoke.out 2>&1
spice-heavy ngspice -b mixed-rc.cir > mixed-rc.out 2>&1
spice-heavy ngspice -b grid.cir > grid.out 2>&1
spice-heavy ngspice -b invalid.cir > invalid.out 2>&1
spice-heavy ngspice -b zero-step.cir > zero-step.out 2>&1
```

Each process exited 0, including the invalid inputs. Thus process status alone does not establish success. `.out` preserves stderr and stdout with trailing whitespace removed; buffered streams can reorder error lines relative to `echo`. Timestamps will differ on rerun. `numdgt=15` is used for valid cases.

SHA-256 of exact input decks:

```
37c9011c51d9eb54cbb0bb6f63d632308221269986036e244c9c7ae1b0bc93c4  grid.cir
7815265b53b501ae55b3e540f710207b807040f805da5ed0526858ca3e2d4e4d  invalid.cir
9feed56b4ced3b2fed3721485829b9453b21e0efa41f2e9042052053fc5a4ba2  mixed-rc.cir
66025e14e5cf8e405588465fa2fa49f357625eb0de21e41dc01e07d46fe70029  smoke.cir
1db3c5a2469401ad0993ce57bb1fe25045c93843176aa586dc3880961747ad57  zero-step.cir
```

## Observations and limits

- Smoke prints bins 1000, 2000, 3000 Hz; its 1 kHz unit sine is `-1.38104480757292e-15 + j 0.9993004896571661`. This establishes the observed positive imaginary sign and near-unit fundamental magnitude for this duration and default window, not a general normalization formula.
- `grid.cir` requests 100 to 1150 Hz in 400 Hz steps and prints 0, 400, 800, 1200 Hz. Endpoints are not simply the requested start and stop. This one observation does not fully specify rounding rules at all boundaries.
- The mixed input contains 0.7 V DC, a 1 kHz sine, and a 1350 Hz sine. Both input and RC output are printed for default, explicit hanning, none and gaussian windows, in that order. Default and explicit hanning printed values are identical for this case. No general equivalence is asserted beyond the captured case. Frequencies of the last two spectra are 0 through 3000 Hz in 500 Hz increments; `print` splits the first two spectra over separate tables because of output width. The 1350 Hz tone is not bin-centred.
- The supplied invalid cases report an unavailable vector, bad stop frequency, bad negative start frequency, and too few arguments. Zero step reports `time span limits step freq to 1.0e+02 Hz`. All exit zero. No claim is made about every invalid input or its desired structured spice-ts error.
- These are native reference outputs, not evidence that spice-ts matches them. The integration lane must execute identical circuits and report errors and losses. General window formulas, precise grid rounding for other boundaries, and broader invalid input behavior remain unverified here.
