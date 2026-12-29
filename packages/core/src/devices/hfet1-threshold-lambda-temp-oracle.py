# MIT-licensed self-authored decks. Run with spice-heavy python3 <this file>.
# ngspice-47 a80f6e3; source is under ngspice Modified BSD, see COPYING.
import itertools, subprocess, os, pathlib, json
out=[]
for temp,(l,w),coef,gate,analysis in itertools.product([-15,27,85],[(1,10),(2,30)],['kvto=0.001','klambda=0.002','kvto=0.001 klambda=0.002'],[-0.1,0.1,0.2],['dc','op']):
 command='.dc VD -0.1 0.1 0.05' if analysis=='dc' else '.op'
 drain=0 if analysis=='dc' else 0.1
 deck=f'''HFET1 temperature coefficients #3186
VD d 0 {drain}
VG g 0 {gate}
Z1 d g 0 h L={l}u W={w}u
.model h nhfet level=5 mu=0.4 {coef} js1s=0 js1d=0
.temp {temp}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{command}
.control
set numdgt=15
run
print i(vd) i(vg)
.endc
.end
'''
 p=pathlib.Path(os.environ['TMPDIR'])/'hfet-3186.cir'; p.write_text(deck)
 proc=subprocess.run(['ngspice','-b',str(p)],capture_output=True,text=True,check=True)
 if analysis=='dc':
  rows=[]
  for line in proc.stdout.splitlines():
   x=line.split()
   if len(x)==4 and x[0].isdigit(): rows.append([float(y) for y in x[1:]])
  if len(rows)!=5: raise RuntimeError(proc.stdout)
 else:
  vals={}
  for line in proc.stdout.splitlines():
   if '=' in line:
    a,b=line.split('=',1)
    if a.strip() in ('i(vd)','i(vg)'): vals[a.strip()]=float(b.strip().split()[0])
  rows=[[0.1,vals['i(vd)'],vals['i(vg)']]]
 out.append(dict(temp=temp,l=l,w=w,coef=coef,gate=gate,analysis=analysis,rows=rows))
pathlib.Path(__file__).with_name('hfet1-threshold-lambda-temp-oracle.ts').write_text('// Self-authored MIT deck results from ngspice-47, pinned a80f6e3.\nexport default [\n'+''.join('  '+json.dumps(x,separators=(',',':'))+',\n' for x in out)+'];\n')
print('ngspice decks',len(out),'samples',sum(len(x['rows']) for x in out))