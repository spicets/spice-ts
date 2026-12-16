# AC frequency literals, issue #2827

`rc.cir` is an original fixture authored for spice-ts, licensed under MIT.

Reference: Homebrew ngspice 47, https://github.com/Homebrew/homebrew-core/blob/HEAD/Formula/n/ngspice.rb (upstream https://ngspice.sourceforge.io/), Apple arm64. Run from repository root:

```sh
ngspice -n -b -a -r /path/to/rc.raw benchmarks/ac-native-literals/rc.cir
pnpm -C packages/core exec vitest run src/parser/ac-native-literals.test.ts
```

Despite `-a`, this ngspice build writes binary raw data with `-r`. The three rows below are decoded directly as IEEE double complex pairs from the `v(out)` column, without print rounding. Frequencies are the real parts of the frequency column.

| Hz | real | imaginary |
| --- | --- | --- |
| 1000 | 0.7169568003248978 | -0.4504772433683887 |
| 2000 | 0.3877266367391515 | -0.48723166143231855 |
| 3000 | 0.21963262740800574 | -0.4139977492521691 |

Before the fix, the public simulation produced 1500, 2500, 3500 Hz, so none of the three frequency samples matched and a matched-frequency complex error cannot be computed. The RED test exited 1, 1 failed. After the fix, all three frequencies match exactly; absolute complex errors after converting the public magnitude/phase result back to rectangular coordinates were 1.2412670766236366e-16, 0, and 2.7755575615628914e-17. Maximum 1.2412670766236366e-16, RMS 7.343435057440258e-17. Three samples, zero failures at 1e-9 absolute. This is one fixture, not a simulator-wide accuracy claim.
