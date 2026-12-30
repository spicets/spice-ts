import itertools,json,os,subprocess,pathlib,sys
root=pathlib.Path(os.environ['TMPDIR']); results=[]
version = subprocess.run(['ngspice', '--version'], capture_output=True, text=True, check=True).stdout
if 'ngspice-47 ' not in version: raise SystemExit('ngspice-47 required')
for pol,temp,m,drive in itertools.product(['n','p'],[-15,27,85],[1,3],['d','g','s','b','amp']):
 sign=1 if pol=='n' else -1
 model=f'.model DUT {"NMOS" if pol=="n" else "PMOS"} LEVEL=54 VERSION=4.8.3 TEMPMOD=2 UA1=0.001 UB1=0.002 UC1=-0.001 AT=0.001 TCJ=0.001 TCJSW=0.0007 TCJSWG=0.0005 TPB=0.0004 TPBSW=0.0003 TPBSWG=0.0002'
 if drive=='amp':
  circuit=f'Vdd vdd 0 {sign*1.8}\nVg g 0 DC {sign*0.9} AC 1\nRd vdd d 1k\nVs s 0 0\nVb b 0 0\nM1 d g s b DUT L=1u W=4u AD=2p AS=3p PD=6u PS=8u M={m}\n'
  vectors=['v(d)','i(vg)','i(vdd)','i(vs)','i(vb)']
 else:
  vals=[('d',sign*.7),('g',sign*1.1),('s',0),('b',-sign*.2)]
  circuit=''.join(f'V{n} {n} 0 DC {v} AC {int(n==drive)}\n' for n,v in vals)+f'M1 d g s b DUT L=1u W=4u AD=2p AS=3p PD=6u PS=8u M={m}\n'
  vectors=['i(vd)','i(vg)','i(vs)','i(vb)']
 deck=f'Original MIT BSIM4 TEMPMOD=2 AC\n{model}\n{circuit}.temp {temp}\n.options abstol=1e-15 reltol=1e-10 vntol=1e-12\n.save {" ".join(vectors)}\n.ac dec 1 1meg 100meg\n.end\n'
 outputs=[]
 for repeat in range(2):
  target=root/f'bsim4-3246-{repeat}.txt'; native=deck.replace('.end\n',f'.control\nset wr_singlescale\nset numdgt=17\nrun\nwrdata {target} {" ".join(vectors)}\nquit\n.endc\n.end\n')
  (root/'bsim4-3246.cir').write_text(native)
  r=subprocess.run(['ngspice','-b',str(root/'bsim4-3246.cir')],capture_output=True,text=True)
  if r.returncode or not target.exists(): raise Exception((r.returncode,r.stdout,r.stderr))
  outputs.append(target.read_text()); target.unlink()
 if outputs[0]!=outputs[1]: raise Exception('nondeterministic '+repr((pol,temp,m,drive)))
 rows=[[float(x) for x in line.split()] for line in outputs[0].splitlines()]
 results.append(dict(pol=pol,temp=temp,m=m,drive=drive,deck=deck,rows=rows))
output = '// Self-authored MIT decks; ngspice-47 reference, captured twice.\nexport const cases: { pol: string; temp: number; m: number; drive: string; deck: string; rows: number[][] }[] = [\n' + ''.join('  '+json.dumps(case,separators=(',',':'))+',\n' for case in results) + '];\n'
target = pathlib.Path(__file__).with_name('tempmod2-ac-vectors.ts')
if '--check' in sys.argv:
 if target.read_text() != output: raise SystemExit('oracle differs')
else:
 target.write_text(output)
print('native ngspice-47 twice identical:',len(results),'decks',sum(len(r['rows']) for r in results),'frequency rows')
