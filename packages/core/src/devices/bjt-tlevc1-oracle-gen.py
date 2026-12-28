# MIT. Generate identical self-authored AC decks and ngspice-47 raw oracles.
import itertools, json, os, pathlib, struct, subprocess
out=[]
tmp=pathlib.Path(os.environ['TMPDIR'])
for pol,temp,subs,bias,kind in itertools.product(['NPN','PNP'],[-15,27,85],[1,-1],[0.0,0.2],['be','bc','sub','all']):
    sign=1 if pol=='NPN' else -1
    cje='1n' if kind in ('be','all') else '0'
    cjc='2n' if kind in ('bc','all') else '0'
    cjs='3n' if kind in ('sub','all') else '0'
    deck=f'''TLEVC original {pol} {temp} {subs} {bias} {kind}
.options temp={temp} reltol=1e-10 abstol=1e-15 vntol=1e-12 gmin=1e-12
vc c 0 {sign * 0.4} ac 0.2
vb b 0 {sign * bias} ac 1
ve e 0 0 ac 0.3
vs s 0 {sign * -0.1} ac 0.4
q1 c b e s qm 2 areab=3 areac=4 m=2
.model qm {pol} (IS=1e-15 SUBS={subs} TLEVC=1 CJE={cje} CJC={cjc} CJS={cjs} VJE=0.8 VJC=0.7 VJS=0.9 MJE=0.33 MJC=0.33 MJS=0.2 CTE=0.002 CTC=0.003 CTS=0.004 TVJE=0.001 TVJC=0.002 TVJS=0.003)
.ac dec 1 1k 1Meg
.end
'''
    cir=tmp/'tlevc.cir'; raw=tmp/'tlevc.raw'; cir.write_text(deck)
    subprocess.run(['ngspice','-n','-b','-r',str(raw),str(cir)],stdout=subprocess.DEVNULL,stderr=subprocess.PIPE,check=True)
    data=raw.read_bytes(); header, binary=data.split(b'Binary:\n',1)
    lines=header.decode().splitlines(); nv=int(next(x.split(':')[1] for x in lines if x.startswith('No. Variables:'))); np=int(next(x.split(':')[1] for x in lines if x.startswith('No. Points:')))
    ix=lines.index('Variables:'); names=[line.split()[1] for line in lines[ix+1:ix+1+nv]]
    values=struct.unpack('<'+'d'*(len(binary)//8),binary)
    points=[values[i*nv*2:(i+1)*nv*2] for i in range(np)]
    currents={s:[[p[names.index('i('+s+')')*2],p[names.index('i('+s+')')*2+1]] for p in points] for s in ['vc','vb','ve','vs']}
    out.append(dict(deck=deck, frequencies=[p[0] for p in points], currents=currents))
pathlib.Path('packages/core/src/devices/bjt-tlevc1-oracle.json').write_text(json.dumps(out,separators=(',',':'))+'\n')
print('decks',len(out),'samples',sum(len(x['frequencies'])*8 for x in out))
