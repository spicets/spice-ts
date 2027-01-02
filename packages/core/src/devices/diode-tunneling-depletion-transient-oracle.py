# Issue #3431 self-authored circuit decks, MIT license.
# ngspice-47: https://downloads.sourceforge.net/project/ngspice/ng-spice-rework/47/ngspice-47.tar.gz
# Source SHA256: 894e649651f1838a14095e5a5439e7d3aa63e87ede14d283173fda4fcdef675f
# ngspice source has mixed licensing: https://github.com/ngspice/ngspice/tree/ngspice-47
# Run: spice-heavy python3 packages/core/src/devices/diode-tunneling-depletion-transient-oracle.py
import subprocess, tempfile, pathlib, json, hashlib
cases = [('baseline',0,0,1,1,1), ('bottom',1e-6,0,1,1,1), ('side',0,1e-6,1,1,1), ('combined',1e-6,1e-6,1,1,1), ('nocharge',1e-6,1e-6,1,1,0), ('area',1e-6,0,3,1,1), ('perimeter',0,1e-6,1,3,1)]
results = []
for name, j, s, area, pj, charge in cases:
 deck = f'''Self-authored tunneling depletion transient MIT
V1 in 0 PULSE(-0.2 -1.0 2n 1n 1n 5n 12n)
R1 in out 1k
D1 out 0 DM AREA={area} PJ={pj}
.model DM D IS=1e-14 JTUN={j} JTUNSW={s} NTUN=5 CJO={charge * 1e-12} CJSW={charge * 1e-12}
.tran 0.1n 12n
.end
'''
 runs = []
 for run in range(2):
  with tempfile.TemporaryDirectory() as td:
   p = pathlib.Path(td)
   controlled = deck.replace('.end\n', '.control\nset noaskquit\nset numdgt=15\nset wr_singlescale\nrun\nwrdata '+str(p/'out.dat')+' v(out) i(v1)\nquit\n.endc\n.end\n')
   (p/'deck.cir').write_text(controlled)
   r = subprocess.run(['ngspice','-b',str(p/'deck.cir')], capture_output=True, text=True)
   if r.returncode or not (p/'out.dat').exists(): raise RuntimeError(r.stdout+r.stderr)
   runs.append([[float(x) for x in line.split()] for line in (p/'out.dat').read_text().splitlines()])
 if runs[0] != runs[1]: raise RuntimeError(f'nondeterministic {name}')
 results.append(dict(name=name, deck=deck, sha256=hashlib.sha256(deck.encode()).hexdigest(), samples=runs[0]))
 print(name, len(runs[0]))
pathlib.Path('packages/core/src/devices/diode-tunneling-depletion-transient-oracle.json').write_text(json.dumps(results,separators=(',',':'))+'\n')
