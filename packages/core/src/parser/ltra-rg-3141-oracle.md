# LTRA RG oracle provenance

The eight titled decks in `ltra-rg-3141-oracle.json` are self-authored and
licensed MIT. Each JSON entry retains the exact deck, its SHA-256, and every
vector in ngspice's ASCII raw output. The four circuit configurations vary
length, R/G ratio, and source direction. Both port references are non-ground;
the series and load resistances differ. Each configuration has an OP and a
five-point DC sweep.

The reference was captured with ngspice-47, using `SPICE_ASCIIRAWFILE=1
ngspice -b -r out.raw deck.cir` on each exact deck. The test hashes each deck,
compares each node voltage, each voltage-source current and both LTRA branch
currents, and checks KCL and the independent hyperbolic two-port identities.
The frozen data allows offline testing. For a live reproduction, extract a
`deck` string from the JSON without adding a title or changing its bytes and
run the command above. Run a batch of decks under `spice-heavy`.

The reference model is ngspice-47
[`ltraload.c`](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/ltra/ltraload.c),
whose RG stamp and small-R/G limits were consulted. Ngspice states that this
source is covered by its Modified BSD license. Copyright 1985–2018 Regents of
the University of California and others. The full license and disclaimer are
in [ngspice COPYING](https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING).
