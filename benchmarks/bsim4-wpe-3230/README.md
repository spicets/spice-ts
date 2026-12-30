# BSIM4 explicit WPE OP/DC parity (#3230)

The self-authored decks and generator in `packages/core/src/devices/bsim4/__fixtures__/wpe3230` are MIT licensed. The native oracle is ngspice-47, pinned source commit [a80f6e3e95d51534905b1f23410a951802666656](https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bsim4), BSIM4 code Educational Community License 2.0. Native setup defaults are in b4set.c lines 2269-2282 and 2425-2432; preprocessing is in b4temp.c lines 1704-1763.

Reproduce from repository root with ngspice-47 on PATH:

```sh
spice-heavy python3 packages/core/src/devices/bsim4/__fixtures__/wpe3230/generate.py --check
pnpm -C packages/core exec vitest run src/devices/bsim4/wpe3230-parity.test.ts
```

On the development host the generator and two identical-input `--check` runs exited 0 (96 cases each). The fixture holds exact decks, SHA-256 hashes, and native OP/DC output. The cases cover NMOS and PMOS, 27 and 85 °C, two integral sets, three drain biases and six swept gate biases, with separate threshold, body, KU0WE-only and zero-coefficient controls. Each of four terminal currents at every OP and DC point is compared against `1e-12 + 2e-5*abs(reference)` amperes. All decks use the same convergence options already used in the existing PERMOD parity fixture; no per-case tuning was done.

Before: the public OP/DC regression failed with typed unsupported `wpemod` (1 test failed). After: 96 cases, 2,688 terminal-current samples, maximum absolute error 4.336808689942018e-19 A, RMS absolute error 5.851169310333499e-20 A, maximum relative error 9.134943625599647e-15, RMS relative error 1.0178254580834824e-15, maximum KCL residual 1.3449964393761438e-19 A. Losses: none. Relative errors use a 1e-30 A denominator floor; near-zero currents make these ratios less informative than the fixed combined bound. These figures are accuracy, not performance or superiority claims.

Compatibility limitation: pinned ngspice-47 computes the KU0WE multiplier, then unconditionally overwrites the mobility value. KU0WE therefore has no observable static mobility effect in this subset. The regression explicitly verifies this behavior against native controls; it is not a corrected physical model. Automatic SC-derived integrals, nonzero WPE L/W/P bins, dynamic analyses, and combinations with alternate mobility or gate/body networks remain unsupported.
