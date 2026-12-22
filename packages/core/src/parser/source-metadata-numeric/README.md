# Source metadata numeric fixtures

These decks are self-authored for issue #2806 and released under the MIT license. The project root LICENSE contains the MIT terms. The two OP decks differ only in named versus separated multiplier syntax. The RF deck exercises four metadata fields on one port.

Oracle: ngspice-47, https://ngspice.sourceforge.io/ (source: https://github.com/ngspice/ngspice/tree/ngspice-47). Run the identical files with no compatibility flag:

```sh
ngspice --version
ngspice -b packages/core/src/parser/source-metadata-numeric/op.cir
ngspice -b packages/core/src/parser/source-metadata-numeric/op-separated.cir
ngspice -b packages/core/src/parser/source-metadata-numeric/rf.cir
```

Both OP decks report `@i1[m]=2000`, `@i1[current]=2 A` and `v(x)=-2 V`. The RF deck reports `@v1[z0]=2000`, `@v1[freq]=1000`, `@v1[phase]=3000`, `@v1[pwr]=0.002` and AC `v(x)=0.5+j0 V` at 1 kHz. ngspice stores phase but does not apply it to the port; spice-ts intentionally does not expose it in the RFPort result. The test verifies its acceptance and malformed-value rejection, not an inaccessible resolved phase value.
