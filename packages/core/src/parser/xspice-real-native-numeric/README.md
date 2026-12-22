# XSPICE real numeric oracle decks

These decks are self-authored for spice-ts and released under the MIT license.
They are not copied from ngspice. Run the identical files using ngspice-47:

```sh
ngspice --version
ngspice -b packages/core/src/parser/xspice-real-native-numeric/gain.cir
ngspice -b packages/core/src/parser/xspice-real-native-numeric/vector.cir
```

With `numdgt=17`, ngspice-47 reports `v(out)` = 1000 and 500 respectively.
The real scalar and vector branches of ngspice-47
[`MIFget_value`](https://github.com/ngspice/ngspice/blob/ngspice-47/src/xspice/mif/mifgetvalue.c)
call `MIFget_real`, which calls `INPevaluate` from
[`inpeval.c`](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/parser/inpeval.c).
Integer conversion separately attempts `strtol` and is outside this regression.
