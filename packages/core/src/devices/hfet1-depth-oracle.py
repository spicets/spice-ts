# MIT-licensed self-authored decks. Run twice: spice-heavy python3 packages/core/src/devices/hfet1-depth-oracle.py
# ngspice-47 a80f6e3: https://github.com/ngspice/ngspice/tree/a80f6e3/src/spicelib/devices/hfet1 (Modified BSD).
import itertools, subprocess, os, pathlib, json, hashlib
out=[]
for depth,gate,analysis in itertools.product(['di=6e-8 deltad=0','di=2e-8 deltad=1e-8'],[-0.1,0.1,0.3],['op','dc']):
 command='.op' if analysis=='op' else '.dc VD 0.05 0.15 0.05'
 deck=f'''HFETA channel depth #3262
VD d 0 0.1
VG g 0 {gate}
Z1 d g 0 h L=1u W=10u
.model h nhfet level=5 {depth} js1s=0 js1d=0
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{command}
.control
set numdgt=15
run
print i(vd) i(vg)
.endc
.end
'''
 p=pathlib.Path(os.environ['TMPDIR'])/'hfet-depth-3262.cir'; p.write_text(deck)
 proc=subprocess.run(['ngspice','-b',str(p)],capture_output=True,text=True,check=True)
 if analysis=='dc':
  rows=[]
  for line in proc.stdout.splitlines():
   x=line.split()
   if len(x)==4 and x[0].isdigit(): rows.append([float(y) for y in x[1:]])
  if len(rows)!=3: raise RuntimeError(proc.stdout)
 else:
  vals={}
  for line in proc.stdout.splitlines():
   if '=' in line:
    a,b=line.split('=',1)
    if a.strip() in ('i(vd)','i(vg)'): vals[a.strip()]=float(b.strip().split()[0])
  rows=[[0.1,vals['i(vd)'],vals['i(vg)']]]
 out.append(dict(depth=depth,gate=gate,analysis=analysis,sha256=hashlib.sha256(deck.encode()).hexdigest(),rows=rows))
path=pathlib.Path(__file__).with_name('hfet1-depth-oracle.json')
path.write_text(json.dumps(out,indent=2)+'\n')
print('ngspice decks',len(out),'samples',sum(len(x['rows']) for x in out),'sha256',hashlib.sha256(path.read_bytes()).hexdigest())
