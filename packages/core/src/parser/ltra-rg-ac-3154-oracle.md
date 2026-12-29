# LTRA RG AC oracle (#3154)

The four exact decks in `ltra-rg-ac-3154-oracle.json` are self-authored and
MIT-licensed. They use positive R, G and LEN, a nonzero complex AC source,
floating differential port references, matched and mismatched loads, and
attenuation-length products 2, approximately 0.566, approximately 0.000316,
and 10. Each deck was run twice, unchanged, against Homebrew ngspice-47;
each run exited 0 with three points and the ASCII raw vector data matched
between runs. Reference vectors retain all node voltages, voltage-source
currents and both LTRA branch currents. The raw frequency's uninitialized
imaginary component is omitted; the three real frequencies are checked directly.

Reproduce each deck with `SPICE_ASCIIRAWFILE=1 ngspice -b -r out.raw deck.cir`;
run batches under `spice-heavy`. The test verifies the deck hashes and every
real and imaginary signal component with the same `1e-12 + 1e-6 * abs(reference)`
threshold. It also checks the independent hyperbolic transfer and rejects a
lumped series-resistor approximation. Provenance for inherited LTRA code and
ngspice's Modified BSD license is in `ltra-rg-3141-oracle.md`. The AC reference
source is pinned to [ngspice-47 ltraacld.c](https://github.com/ngspice/ngspice/blob/ngspice-47/src/spicelib/devices/ltra/ltraacld.c).

On the identical four decks, the baseline rejected all 4 analyses and thus
had no numerical comparisons. The candidate passed all 4, with 240 real/imaginary
components compared, zero tolerance losses, maximum absolute error
1.3888890038060708e-13 and RMS absolute error 2.0220743478357046e-14
(across voltage and current components). This is a mixed-unit signal-component
summary, not a dimensionless relative error. Temporarily omitting the RG AC
stamp made all five new tests fail with a singular matrix.
