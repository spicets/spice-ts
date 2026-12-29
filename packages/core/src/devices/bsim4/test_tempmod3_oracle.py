import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class OracleChecksTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        shutil.copy(Path(__file__).with_name('generate-tempmod3-oracle.py'), self.root)
        (self.root / 'tempmod2-parity.test.ts').write_text(
            'const cases: { deck: string; op: number; points: number[] }[] = [\n'
            '{"deck":"TEMPMOD=2"},\n];\n'
        )
        self.env = os.environ.copy()
        self.env['PATH'] = str(self.root) + os.pathsep + self.env['PATH']
        self.fake_ngspice()

    def fake_ngspice(self, version='ngspice-47', vector='i(vd)'):
        executable = self.root / 'ngspice'
        executable.write_text(
            f'#!{sys.executable}\n'
            'import pathlib, struct, sys\n'
            f'version = {version!r}\n'
            f'vector = {vector!r}\n'
            'if "--version" in sys.argv:\n'
            '    print(version)\n'
            'else:\n'
            '    raw = b""\n'
            '    for kind in ("Operating Point", "DC transfer characteristic"):\n'
            '        raw += (f"Plotname: {kind}\\nNo. Points: 1\\nNo. Variables: 1\\n0 {vector} current\\nBinary:\\n").encode() + struct.pack("<d", 1.0)\n'
            '    pathlib.Path(sys.argv[sys.argv.index("-r") + 1]).write_bytes(raw)\n'
        )
        executable.chmod(0o755)

    def run_oracle(self, *args):
        return subprocess.run(
            [sys.executable, '-O', str(self.root / 'generate-tempmod3-oracle.py'), *args],
            env=self.env, text=True, capture_output=True,
        )

    def test_check_rejects_corrupted_oracle_under_optimization(self):
        (self.root / 'tempmod3-parity.test.ts').write_text('incorrect oracle')
        result = self.run_oracle('--check')
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn('TEMPMOD=3 oracle differs', result.stderr)

    def test_rejects_wrong_ngspice_version_under_optimization(self):
        self.fake_ngspice(version='ngspice-46')
        result = self.run_oracle()
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn('ngspice-47 is required', result.stderr)

    def test_rejects_wrong_current_vector_under_optimization(self):
        self.fake_ngspice(vector='i(other)')
        result = self.run_oracle()
        self.assertNotEqual(result.returncode, 0, result.stdout)
        self.assertIn('i(vd)', result.stderr)

    def test_generated_oracle_passes_check_under_optimization(self):
        generated = self.run_oracle()
        self.assertEqual(generated.returncode, 0, generated.stderr)
        checked = self.run_oracle('--check')
        self.assertEqual(checked.returncode, 0, checked.stderr)
        self.assertIn('Verified 1 cases', checked.stdout)


if __name__ == '__main__':
    unittest.main()
