#!/usr/bin/env python3
from pathlib import Path
base = Path(__file__).resolve().parent
for temperature, width in [(27, '5u'), (100, '12u')]:
    for variant, params in {
        'zero': 'JTSSWGS=0 JTSSWGD=0',
        'source': 'JTSSWGS=1e-4 JTSSWGD=0 NJTSSWG=12 XTSSWGS=0.3 TNJTSSWG=0.1 VTSSWGS=4',
        'drain': 'JTSSWGS=0 JTSSWGD=2e-4 NJTSSWGD=17 XTSSWGD=0.5 TNJTSSWGD=0.2 VTSSWGD=5',
        'inherit': 'JTSSWGS=1e-4 NJTSSWG=12 XTSSWGS=0.3 TNJTSSWG=0.1 VTSSWGS=4',
        'explicit': 'JTSSWGS=1e-4 JTSSWGD=2e-4 NJTSSWG=12 NJTSSWGD=17 XTSSWGS=0.3 XTSSWGD=0.5 TNJTSSWG=0.1 TNJTSSWGD=0.2 VTSSWGS=4 VTSSWGD=5',
        'single': 'JTSSWGS=1e-4 JTSSWGD=2e-4 NJTSSWG=12 NJTSSWGD=17 XTSSWGS=0.3 XTSSWGD=0.5 TNJTSSWG=0.1 TNJTSSWGD=0.2 VTSSWGS=4 VTSSWGD=5',
    }.items():
        multiplicity = 1 if variant == 'single' else 3
        text = f'''Original BSIM4 gate-sidewall trap assisted leakage {variant} {temperature} C (MIT)
.model N NMOS LEVEL=54 VERSION=4.8 JTWEFF=1u {params}
.model P PMOS LEVEL=54 VERSION=4.8 JTWEFF=1u {params}
Vbias bias 0 -0.5
Enb nbi 0 bias 0 1
Epb pbi 0 bias 0 -1
Vnb nbi nb 0
Vpb pbi pb 0
Vnd nd 0 0
Vns ns 0 0
Vpd pd 0 0
Vps ps 0 0
Mn nd 0 ns nb N L=1u W={width} NF=2 M={multiplicity} AD=2p AS=3p PD=0 PS=0
Mp pd 0 ps pb P L=1u W={width} NF=2 M={multiplicity} AD=2p AS=3p PD=0 PS=0
.temp {temperature}
.options reltol=1e-10 abstol=1e-18 vntol=1e-12
.save v(bias) v(nb) v(pb) v(nbi) v(pbi) i(Vbias) i(Vnb) i(Vpb) i(Vnd) i(Vns) i(Vpd) i(Vps)
.op
.dc Vbias -1 0 0.05
.end
'''
        (base / f'{variant}-{temperature}.cir').write_text(text)
