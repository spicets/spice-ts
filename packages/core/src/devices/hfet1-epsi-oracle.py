# MIT-licensed self-authored decks. Run with source-pinned ngspice-47 twice.
# Source: https://github.com/ngspice/ngspice/tree/a80f6e3e95d51534905b1f23410a951802666656 (Modified BSD)
import hashlib, itertools, json, os, pathlib, subprocess

out = []
for epsi, gate, temp, analysis in itertools.product(['8e-11', '1.5e-10', '1.0841057991999999e-10'], [-0.1, 0.1, 0.3], [27, 85], ['op', 'dc']):
    command = '.op' if analysis == 'op' else '.dc VD 0.05 0.15 0.05'
    deck = f'''HFETA EPSI #3272
VD d 0 0.1
VG g 0 {gate}
VS s 0 0
Z1 d g s h L=1u W=10u
.model h nhfet level=5 epsi={epsi} js1s=0 js1d=0
.temp {temp}
.options reltol=1e-10 abstol=1e-16 gmin=1e-12
{command}
.control
set numdgt=15
run
print i(vd) i(vg) i(vs)
.endc
.end
'''
    path = pathlib.Path(os.environ['TMPDIR']) / 'hfet-epsi-3272.cir'
    path.write_text(deck)
    proc = subprocess.run([os.environ['NGSPICE'], '-b', str(path)], capture_output=True, text=True, check=True)
    if analysis == 'dc':
        rows = []
        for line in proc.stdout.splitlines():
            values = line.split()
            if len(values) == 5 and values[0].isdigit(): rows.append([float(x) for x in values[1:]])
        if len(rows) != 3: raise RuntimeError(proc.stdout + proc.stderr)
    else:
        vals = {}
        for line in proc.stdout.splitlines():
            if '=' in line:
                key, value = line.split('=', 1)
                if key.strip() in ('i(vd)', 'i(vg)', 'i(vs)'): vals[key.strip()] = float(value.strip().split()[0])
        rows = [[0.1, vals['i(vd)'], vals['i(vg)'], vals['i(vs)']]]
    out.append(dict(epsi=epsi, gate=gate, temp=temp, analysis=analysis, sha256=hashlib.sha256(deck.encode()).hexdigest(), rows=rows))
path = pathlib.Path(__file__).with_name('hfet1-epsi-oracle.json')
path.write_text(json.dumps(out, indent=2) + '\n')
print('decks', len(out), 'samples', sum(len(x['rows']) for x in out), 'sha256', hashlib.sha256(path.read_bytes()).hexdigest())
