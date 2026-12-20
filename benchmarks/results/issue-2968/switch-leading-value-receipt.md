# Switch leading value, issue #2968

## Provenance and method

The circuit generator in `packages/core/src/switch-leading-value.test.ts` is self-authored for this issue and licensed under MIT. Register this source in `benchmarks/SOURCES.md` in a coordinated follow-up; this card does not own that shared file.

The reference executable was Homebrew `ngspice-47`, run as `ngspice -n -b` with the test circuit supplied on stdin. The native deck replaces `.op` with `.control`, `set numdgt=17`, `op`, `print v(out) i(v1) i(vc)`, `quit`, `.endc`; all circuit and model cards are identical to the test generator. Controls 0, 1, 2 and fields absent, `0 OFF`, `2 OFF`, `2k OFF`, `ON`, `2 ON` were measured for both switch kinds. Ordered `2 OFF ON` and `2 ON OFF` were also measured at control 1. Tests compare all three vectors with absolute 1e-10 plus relative 1e-8.

At high control with `2 OFF`, both native circuits returned v(out)=0.999000999000999146 and i(v1)=-0.00099900099900085415 A. i(vc) was -0.002 A for S, +0.002 A for W. At low control both returned v(out)=0.000999000999000999 and i(v1)=-0.00000099900099900099887 A. At the hysteresis-band midpoint S respected the final ON/OFF flag. W returned the OFF state for both initial flags. The test records the reference values for each case.

Before the fix, the public parse+OP path rejected each leading-number case with `PARSE_ERROR`; the targeted RED run had 8 failures and 12 passes. After the fix, the same high-control S and W circuits returned v(out)=0.9990009990009991, i(v1)=-0.0009990009990008542 A and respective i(vc)=-0.002 and +0.002 A.

Native rejected `OFF 2`, `2 3`, `bogus=1`, and `NaN` for both devices with exit 1 and an unknown parameter diagnostic. Native accepted `1e999` and ignored it. spice-ts deliberately rejects this nonfinite value with a structured error, as required by the card; this is a known parity loss. Other untested numeric spellings are not claimed as native-compatible.

## Source and design

Pinned source [ngspice-47 INP2S](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inp2s.c#L81-L84) and [INP2W](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inp2w.c#L78-L81) call PARSECALL then explicitly ignore the leading value. It is not an area multiplier. The existing switch result type therefore remains unchanged; only the first post-model token can be consumed as a finite number. All remaining fields pass through the existing flag validator.

Poteto-mode activation: feature playbook, `how`, `architect`, TypeScript discipline and TDD loaded. Two design options were a new public instance field or local consume-and-discard. The latter follows the reference parser and avoids adding an unused parameter. Shared parsing helpers and the switch instance type remain unchanged. This isolated card has no safe additional implementation lane; sibling cards own separate files.
