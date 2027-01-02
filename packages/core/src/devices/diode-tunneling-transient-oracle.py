# Issue #3426: self-authored circuit decks, MIT license.
# ngspice-47: https://downloads.sourceforge.net/project/ngspice/ng-spice-rework/47/ngspice-47.tar.gz
# SHA256 894e649651f1838a14095e5a5439e7d3aa63e87ede14d283173fda4fcdef675f
# ngspice source license: BSD-3-Clause, https://github.com/ngspice/ngspice/tree/ngspice-47
# Run from repo root: spice-heavy python3 packages/core/src/devices/diode-tunneling-transient-oracle.py
# Each deck is run twice with ngspice -b; control lines select and linearize outputs.
import subprocess, tempfile, pathlib, json, hashlib
cases=[('zero',0,0,1,1),('bottom',1e-6,0,1,1),('side',0,1e-6,1,1),('combined',1e-6,1e-6,1,1),('bottom_coeff',2e-6,0,1,1),('bottom_area',1e-6,0,3,1),('side_coeff',0,2e-6,1,1),('side_pj',0,1e-6,1,3)]
results=[]
for temp in [-20,90]:
 for name,j,s,area,pj in cases:
  deck=f'''Self-authored tunneling transient MIT
V1 in 0 PULSE(-0.2 0.2 2n 1n 1n 5n 12n)
R1 in out 1k
D1 out 0 DM AREA={area} PJ={pj}
.model DM D IS=1e-14 JTUN={j} JTUNSW={s} NTUN=5
.temp {temp}
.tran 0.1n 12n
.end
'''
  runs=[]
  for run in range(2):
   with tempfile.TemporaryDirectory() as td:
    p=pathlib.Path(td)
    controlled=deck.replace('.end\n', '.control\nset noaskquit\nset numdgt=15\nset wr_singlescale\nrun\nlinearize v(out) i(v1)\nwrdata '+str(p/'out.dat')+' v(out) i(v1)\nquit\n.endc\n.end\n')
    (p/'deck.cir').write_text(controlled)
    r=subprocess.run(['ngspice','-b',str(p/'deck.cir')],capture_output=True,text=True)
    if r.returncode or not (p/'out.dat').exists(): raise RuntimeError(r.stdout+r.stderr)
    runs.append([[float(x) for x in line.split()] for line in (p/'out.dat').read_text().splitlines()])
  if runs[0]!=runs[1]: raise RuntimeError(f'nondeterministic {temp} {name}')
  results.append(dict(name=name,temp=temp,deck=deck,sha256=hashlib.sha256(deck.encode()).hexdigest(),samples=runs[0]))
  print(temp,name,len(runs[0]))
out=pathlib.Path('packages/core/src/devices/diode-tunneling-transient-oracle.json')
out.write_text(json.dumps(results,separators=(',',':'))+'\n')
