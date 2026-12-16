# Native TABLE literals, issue #2829

The two netlists in this directory are self-authored for this issue and licensed under the repository MIT license. No third-party circuit material is included. ngspice is the independent reference, https://ngspice.sourceforge.io/, distributed under its own BSD-style license: https://ngspice.sourceforge.io/license.html. Reference used: Homebrew ngspice-47, KLU build.

Run from repository root with ngspice-47 and pnpm installed:

```sh
pnpm exec tsx benchmarks/table-native-literals/compare.ts --check
```

The script passes identical deck bytes to public `simulate` and `ngspice -b -r <raw> <deck>` with working-directory `.spiceinit` containing `set ngbehavior=ltps` and `set filetype=ascii`. It reads the full-precision ASCII raw operating point. Each deck has one output sample. Errors are absolute output volts; with one sample maximum and RMS are equal. No interpolation or timing claim is made.

At base `5aa2e22c3983c2c05c8ad28b12819ed02ace23a7`, ngspice exited 0 on both decks (E = 1.5 V, G = -1.5 V); spice-ts rejected both on line 3 as not strictly increasing, so both max/RMS errors are unavailable, not zero. The same check exited 1. After this change the check exited 0; E and G both match exactly at the single sample, max and RMS absolute errors 0 V for each. There are no additional deck outcomes in this receipt. This single-point result is not a waveform parity claim.

Regression RED on the same base: `pnpm -C packages/core exec vitest run src/parser/table-native-literals.test.ts`, exit 1, 2/2 tests failed due to the TABLE ordering ParseError. GREEN with the implementation: the same command exited 0, 2/2 tests passed before additional edge-case tests were added. Broader checks are reported on the PR.
