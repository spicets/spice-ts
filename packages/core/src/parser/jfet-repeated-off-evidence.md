# JFET repeated OFF evidence

The decks in `jfet-repeated-off.test.ts` are self-authored for this test and licensed MIT, like the repository. They are test fixtures, not a redistributed benchmark corpus. Both simulators used identical deck text: the `deck` function's `.op` output, with NJF/PJF, drain voltages +0.5/+1/+2 V or -0.5/-1/-2 V, and one, two or three bare OFF tokens. Gate and source are grounded by the sources in the deck. No circuit-specific solver tuning was used.

Reference: ngspice-47, `SPICE_ASCIIRAWFILE=1 ngspice -b -r <raw> <deck>`; all 18 invocations exited 0. Currents below are `i(VD)` in amperes. All three OFF counts returned the same value per row in each simulator. The spice-ts values came from `pnpm exec tsx <scratch measurement script>` using `simulate` on the same strings, exit 0. Relative tolerance is 1e-6 plus 1e-12 A absolute. Values show every measured difference, not rounded pass/fail placeholders.

| Model | drain V | ngspice A | spice-ts A |
| --- | ---: | ---: | ---: |
| NJF | 0.5 | -1.750000000509998e-3 | -0.00175000000051 |
| NJF | 1 | -3.000000001010000e-3 | -0.0030000000010100003 |
| NJF | 2 | -4.000000002010000e-3 | -0.00400000000201 |
| PJF | -0.5 | 1.750000000509998e-3 | 0.00175000000051 |
| PJF | -1 | 3.000000001010000e-3 | 0.0030000000010100003 |
| PJF | -2 | 4.000000002010000e-3 | 0.00400000000201 |

Before the fix, the public parse/simulate regression failed with contextual `Unsupported JFET instance parameter: 'OFF OFF'` (1 failed, exit 1). The corresponding native OP probe returned -3.000000001010000e-3 A with one, two, and three OFFs, each exit 0. Native probes for `OFF=0`, `OFF=1`, and `OFF BOGUS` each exited 1 with unknown parameter errors. After the fix, the targeted command `pnpm -C packages/core exec vitest run src/parser/jfet-repeated-off.test.ts src/devices/jfet-off-ic-1695.test.ts` passed 40 tests, exit 0, including DC sweep, round-trip, mixed fields, malformed syntax, and the original initialization tests.
