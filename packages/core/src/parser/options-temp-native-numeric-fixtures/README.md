# Options TEMP numeric oracle

`oracle.cir` is an original deck authored for spice-ts, licensed under the MIT license (https://opensource.org/license/mit). It is supplied unchanged to both simulators.

Reference: ngspice-47, https://github.com/ngspice/ngspice/tree/ngspice-47. Run from repository root:

```sh
ngspice --version
ngspice -b packages/core/src/parser/options-temp-native-numeric-fixtures/oracle.cir
```

The printed operating-point current `i(v1)` is `-5.06842e-04 A` (six significant digits). The native circuit temperature is 1000 C. The test compares the same fixture and an explicit 1000 C control, with relative tolerance 1e-6 to accommodate printed precision.
