# Z instance numeric fixture (#2807)

`z-instance-native-numeric.cir` is an original project-authored test deck, licensed under MIT (the repository license). SHA-256: `a4bf10e061ca72a4213dae1d5a4082b78ec20b3c13a2b1a105ef1ae1d27096b4`.

Reference: ngspice-47, Homebrew Apple arm64 build, https://ngspice.sourceforge.io/ and https://github.com/ngspice/ngspice. Run `ngspice -b packages/core/src/parser/z-instance-native-numeric.cir`. For full precision and the area query, insert the following output-only control block before `.end` and run the resulting file with `ngspice -b`. Do not change the circuit or enable a compatibility mode.

```
.control
set numdgt=15
op
print v(d) i(vd) @z1[area]
.endc
```

The native results are `v(d)=1`, `i(vd)=-1.49425287357472 A` and `@z1[area]=1000`. The test uses the same deck bytes and the existing MES parity tolerance of `5e-4 * abs(reference) + 1e-12` A.

For boundary probes, replace only the Z-card instance assignments and model card in a copy of the fixture, using the same output-only control block and appropriate `@z1[...]` queries. On ngspice-47, MESA `NMF (level=2)` with `L=1u5 W=2u5 TS=+2e1m TD=1k5 DTEMP=-2m5` reports L=1e-6, W=2e-6, TS=0.01999999999998181, TD=1000, DTEMP=-0.002. HFET1 `NHFET (level=5)` with `L=1u5 W=2u5 TEMP=1k5 DTEMP=-2m5` reports L=1e-6, W=2e-6, TEMP=1000, DTEMP=-0.002. TS is reported with temperature conversion rounding.
