"""MIT. Regenerate: spice-heavy python3 packages/core/src/devices/bjt-split-saturation-2728-oracle.py

ngspice-47: https://github.com/ngspice/ngspice/tree/ngspice-47
BJT source: modified BSD, https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING
"""
import itertools,json,re,subprocess
from pathlib import Path
cases=['','IBE=2e-14','IBC=7e-14','IBE=2e-14 IBC=7e-14','IBE=0 IBC=7e-14','IBE=2e-14 IBC=0','IBE=0 IBC=0']
biases=[(1,0.6),(0.1,0.6),(-0.2,-0.1)]
rows=[]
for pol,temp,case,bias,(area,m) in itertools.product(['NPN','PNP'],[27,67],cases,biases,[(1,1),(2,1),(1,3),(2,3)]):
 s=1 if pol=='NPN' else -1
 vc,vb=bias
 deck=f'''split saturation oracle
VC c 0 {s*vc}
VB b 0 {s*vb}
VE e 0 0
Q1 c b e qm {area} M={m}
.model qm {pol} IS=1e-14 NF=1.1 NR=1.2 BF=100 BR=2 {case}
.temp {temp}
.op
.control
set noaskquit
set numdgt=15
op
print i(VC) i(VB) i(VE)
quit
.endc
.end
'''
 p=subprocess.run(['ngspice','-b'],input=deck,text=True,capture_output=True,check=True)
 vals={k.lower():float(v) for k,v in re.findall(r'i\((v[cbe])\)\s*=\s*([-+\deE.]+)',p.stdout,re.I)}
 if len(vals)!=3: raise Exception(p.stdout+'\n'+p.stderr)
 rows.append([pol,temp,cases.index(case),biases.index(bias),vals['vc'],vals['vb'],vals['ve'],area,m])
with open(Path(__file__).with_name('bjt-split-saturation-2728-oracle.json'),'w') as f: json.dump(rows,f,indent=2); f.write('\n')
print('ngspice-47 oracle rows',len(rows),'first',rows[0],'last',rows[-1])
