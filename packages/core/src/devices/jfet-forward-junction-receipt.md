# JFET forward junction oracle (#2822)

Issue: https://github.com/spicets/spice-ts/issues/2822

The generated decks below are self-authored and licensed under MIT. The reference is ngspice-47, https://github.com/ngspice/ngspice/tree/ngspice-47, BSD-3-Clause (https://github.com/ngspice/ngspice/blob/ngspice-47/COPYING). The forward continuation is in `src/spicelib/devices/jfet2/psmodel.c`; the level-1 law is in `src/spicelib/devices/jfet/jfetload.c`.

Run from the repository root with ngspice-47 on PATH. The following exact command generates `jfet-forward-junction-oracle.json`; `spice-heavy` serializes this native batch with other benchmark work. AC current is the signed real drain voltage-source current. Each deck uses the same circuit in spice-ts and ngspice.

```sh
export TMPDIR="$HOME/.hermes/profiles/spice-ts-engineer/cache/scratch"
spice-heavy python3 - <<'PY'
import itertools, subprocess, re, json, os
rows=[]
for level,p,direction,vj,scale in itertools.product((1,2),(1,-1),(1,-1),(0.9,1.0346,1.2),('','AREA=2 M=3')):
    vd=direction*0.5; vg=vj if direction==1 else vj+vd
    vals=[]
    for gate,drain,analysis in ((0,0,'op'),(1,0,'ac lin 1 1k 1k'),(0,1,'ac lin 1 1k 1k')):
        model=f'LEVEL={level}' + (' XI=5' if level==2 else '')
        deck=f'''JFET forward junction oracle\nVd d 0 DC {p*vd} AC {drain}\nVg g 0 DC {p*vg} AC {gate}\nJ1 d g 0 JM {scale}\n.model JM {'NJF' if p==1 else 'PJF'} {model} CGS=0 CGD=0\n.control\nset numdgt=17\n{analysis}\nprint i(vd)\n.endc\n.end\n'''
        proc=subprocess.run(['ngspice','-b'],input=deck,text=True,capture_output=True,env=os.environ)
        match=re.search(r'i\(vd\)\s*=\s*([-+0-9.eE]+)',proc.stdout,re.I)
        if proc.returncode or not match or 'Warning' in proc.stderr: raise RuntimeError((proc.returncode,proc.stdout[-1000:],proc.stderr))
        vals.append(float(match.group(1)))
    rows.append(dict(level=level,p=p,vd=vd,vg=vg,scale=scale,expected=vals))
with open('packages/core/src/devices/jfet-forward-junction-oracle.json','w') as f: json.dump(rows,f,indent=2); f.write('\n')
print('rows',len(rows),'quantities',len(rows)*3)
PY
```

The generator was run with the same Python body as above, via `spice-heavy python3 "$TMPDIR/jfet2822-oracle.py"`, exit 0. Output: 48 rows, 144 quantities. The grid covers both levels, polarities and directions, source or drain forward junction, AREA/M, and junction voltages 0.9, 1.0346 and 1.2 V. It does not claim coverage of nonzero MXI or the r-8 residual. Measured grid max relative error 1.4096580895604408e-14 and RMS relative error 2.291346353209365e-15, 144 matched quantities, no losses at the stated threshold.

Separate repeated regression deck: NJF LEVEL=2 XI=5 MXI=0, Vg=-0.5, Vd=-2, Vs=0, CGS=CGD=0. Two `spice-heavy ngspice -b` invocations exited 0 and each produced `i(vd) = 4.47081687264364737e+04`. spice-ts rejects explicit MXI, so its matching regression uses the default MXI=0 instead. Before the fix it produced 2353.8535870027845 A and the finite-difference derivative failed. The test-first commit is 18578a4dd. After the fix it passes.

For the repeated regression, save this as `$TMPDIR/jfet2822.cir` and run `spice-heavy ngspice -b "$TMPDIR/jfet2822.cir"` twice. Removing `MXI=0` and repeating twice also gave exactly the same current, with exit 0 on both runs.

```spice
JFET MXI zero oracle
Vd d 0 DC -2
Vg g 0 DC -0.5
J1 d g 0 JM
.model JM NJF LEVEL=2 XI=5 MXI=0 CGS=0 CGD=0
.control
set numdgt=17
op
print i(vd) v(d) v(g)
.endc
.end
```

The local aggregate check exited 1 before running any circuits because the pinned source and fixture-tree hashes are stale on the fetched base. No aggregate parity claim is made here.
