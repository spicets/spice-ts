// Project-authored circuits. MIT license.
export function deck(pmos: boolean, nqs: number): string {
  const polarity = pmos ? 'PMOS' : 'NMOS';
  const source = pmos ? 'vdd' : '0';
  const load = pmos ? '0' : 'vdd';
  return `BSIM3 NQS AC ${polarity}
VDD vdd 0 1.8
VIN drive 0 DC 0.9 AC 1
RG drive in 1k
CG in 0 0.1p
RD ${load} out 2k
CL out 0 0.05p
M1 out in ${source} ${source} MOD W=10u L=0.5u AD=5p AS=5p PD=12u PS=12u
.model MOD ${polarity} LEVEL=49 VERSION=3.3.0 NQSMOD=${nqs} ACNQSMOD=0
+ VTH0=${pmos ? '-' : ''}0.5 K1=0.6 K2=-0.1 U0=400 TOX=4n VSAT=1.5e5
+ CGSO=2.5e-10 CGDO=2.5e-10 CJ=1e-3 CJSW=5e-10 MJ=0.5 PB=1
.ac dec 10 1e6 1e12
.save v(in) v(out) i(vdd) i(vin)
.end
`;
}
