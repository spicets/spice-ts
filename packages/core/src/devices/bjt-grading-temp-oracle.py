# MIT. Self-authored decks, passed byte-identically to spice-ts and ngspice-47.
# Reference: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/src/spicelib/devices/bjt/bjttemp.c#L132-L144
# Licence: https://github.com/ngspice/ngspice/blob/a80f6e3e95d51534905b1f23410a951802666656/COPYING
import itertools, json, os, pathlib, struct, subprocess
out = []
tmp = pathlib.Path(os.environ['TMPDIR'])
for pol, temp, pair, bias, tlevc, term in itertools.product(['NPN', 'PNP'], [-15, 27, 85], ['E', 'C', 'S'], ['reverse', 'forward'], [0, 1], ['linear', 'quadratic', 'both']):
    sign = 1 if pol == 'NPN' else -1
    # Reverse and forward bias are selected separately for BE, BC and substrate.
    b, c, s = ((-0.1, 0.4, -0.2) if bias == 'reverse' else (0.6, -0.1, 0.6))
    if pol == 'PNP':  # Default SUBS=-1 connects substrate to the base.
        s = b + (0.2 if bias == 'reverse' else -0.2)
    linear = 0.002 if term != 'quadratic' else 0
    quadratic = 0.00001 if term != 'linear' else 0
    deck = f'''BJT grading {pol} {temp} {pair} {bias} tlevc={tlevc} {term}
.options temp={temp} reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12
vc c 0 {sign*c} ac 0.2
vb b 0 {sign*b} ac 1
ve e 0 0 ac 0.3
vs s 0 {sign*s} ac 0.4
q1 c b e s qm
.model qm {pol} (IS=1e-15 CJE=1n CJC=2n CJS=3n VJE=0.8 VJC=0.7 VJS=0.9 MJE=0.33 MJC=0.4 MJS=0.2 FC=0.3 XCJC=0.7 TLEVC={tlevc} CTE=0.001 CTC=0.002 CTS=0.003 TVJE=0.0001 TVJC=0.0002 TVJS=0.0003 TF=1n TR=2n TTF1=0.001 TTR2=0.00001 TMJ{pair}1={linear} TMJ{pair}2={quadratic})
.ac dec 1 1k 1Meg
.end
'''
    cir, raw = tmp/'grading3185.cir', tmp/'grading3185.raw'
    cir.write_text(deck)
    subprocess.run(['ngspice','-n','-b','-r',str(raw),str(cir)], stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, check=True)
    header, binary = raw.read_bytes().split(b'Binary:\n',1)
    lines=header.decode().splitlines()
    nv=int(next(x.split(':')[1] for x in lines if x.startswith('No. Variables:')))
    np=int(next(x.split(':')[1] for x in lines if x.startswith('No. Points:')))
    ix=lines.index('Variables:'); names=[line.split()[1] for line in lines[ix+1:ix+1+nv]]
    values=struct.unpack('<'+'d'*(len(binary)//8),binary)
    points=[values[i*nv*2:(i+1)*nv*2] for i in range(np)]
    currents={s:[[p[names.index('i('+s+')')*2],p[names.index('i('+s+')')*2+1]] for p in points] for s in ['vc','vb','ve','vs']}
    out.append(dict(deck=deck, frequencies=[p[0] for p in points], currents=currents))
pathlib.Path('packages/core/src/devices/bjt-grading-temp-oracle.json').write_text(json.dumps(out,separators=(',',':'))+'\n')
print('decks',len(out),'samples',sum(len(x['frequencies'])*8 for x in out))
