import itertools, subprocess, re, json, pathlib
out=[]
for pol,z,vg,vd in itertools.product([1,-1],[0.5,1,2],[-1.5,-0.5],[0.2,1,2,4]):
    deck=f'''JFET2 Z oracle
Vd d 0 {pol*vd}
Vg g 0 {pol*vg}
J1 d g 0 jm
.model jm {"NJF" if pol==1 else "PJF"}(LEVEL=2 VTO=-2 BETA=2.5m Z={z})
.control
set numdgt=15
op
print i(vd) @j1[gm] @j1[gds]
.endc
.end
'''
    p=subprocess.run(['ngspice','-b'], input=deck, text=True, capture_output=True, check=True)
    nums={k:float(v) for k,v in re.findall(r'(i\(vd\)|@j1\[gm\]|@j1\[gds\])\s*=\s*([-+\deE.]+)',p.stdout)}
    if len(nums)!=3: raise RuntimeError(p.stdout+p.stderr)
    out.append(dict(polarity=pol,z=z,vg=vg,vd=vd,current=nums['i(vd)'],gm=nums['@j1[gm]'],gds=nums['@j1[gds]']))
pathlib.Path('packages/core/src/devices/jfet2-z-oracle.json').write_text(json.dumps(out,indent=2)+'\n')
print('ngspice-47 oracle rows',len(out))
sweeps=[]
for pol,z in itertools.product([1,-1],[0.5,1,2]):
    deck=f'''JFET2 Z
Vd d 0 0
Vg g 0 {pol * -0.5}
J1 d g 0 jm
.model jm {"NJF" if pol==1 else "PJF"}(LEVEL=2 VTO=-2 BETA=2.5m Z={z})
.control
set numdgt=15
dc Vd {pol*0.2} {pol*4} {pol*0.2}
print i(vd)
.endc
.end
'''
    p=subprocess.run(['ngspice','-b'], input=deck, text=True, capture_output=True, check=True)
    rows=re.findall(r'^\s*\d+\s+([-+\deE.]+)\s+([-+\deE.]+)', p.stdout, re.M)
    if len(rows)!=20: raise RuntimeError(p.stdout+p.stderr)
    sweeps.append(dict(polarity=pol,z=z,current=[float(current) for _,current in rows]))
pathlib.Path('packages/core/src/devices/jfet2-z-sweeps.json').write_text(json.dumps(sweeps,indent=2)+'\n')
print('ngspice-47 DC sweeps',len(sweeps))
