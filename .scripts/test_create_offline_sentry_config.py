"""Test identity generation from synthetic verified script records."""

import hashlib
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from create_offline_sentry_config import create_config, valid_paths, validate_origin


class ConfigTest(unittest.TestCase):
    """Check identity stability and reject invalid or sensitive input."""

    def setUp(self):
        """Provide two synthetic asset records and validated metadata."""
        self.paths = ['assets/a.js', 'assets/b.js']
        self.records = [{'asset_path_sha256': hashlib.sha256(path.encode()).hexdigest(), 'sha256': char * 64}
                        for path, char in zip(self.paths, 'ab')]
        self.args = ('c' * 40, 'staging', 'https://blog.example')

    def test_canonical_identity(self):
        """Generate the same identity in either record order and change it when bytes change."""
        first = create_config(self.records, self.paths, self.paths, *self.args)
        self.assertEqual(first, create_config(list(reversed(self.records)), self.paths, self.paths, *self.args))
        changed = [dict(record) for record in self.records]
        changed[0]['sha256'] = 'd' * 64
        self.assertNotEqual(first['build'], create_config(changed, self.paths, self.paths, *self.args)['build'])
        self.assertEqual(first['assets'], ['/assets/a.js', '/assets/b.js'])
        with self.assertRaisesRegex(ValueError, 'reviewed allowlist'):
            create_config(self.records, self.paths, ['assets/a.js'], *self.args)

    def test_shared_browser_vectors(self):
        """Match browser acceptance and resource limits using the same fixture."""
        vectors = json.loads(Path(__file__).with_name('fixtures').joinpath('offline-sentry-config.json').read_text())
        for origin, accepted in vectors['origins']:
            if accepted:
                validate_origin(origin)
            else:
                with self.subTest(origin=origin), self.assertRaises(ValueError):
                    validate_origin(origin)
        for paths, accepted in vectors['relativeAssets']:
            self.assertEqual(accepted, bool(valid_paths(paths)), paths)
        prefix, suffix = 'assets/', '.js'
        name = 'a' * (vectors['relativePathMax'] - len(prefix) - len(suffix))
        self.assertTrue(valid_paths([prefix + name + suffix]))
        self.assertFalse(valid_paths([prefix + name + 'a' + suffix]))
        paths = ['assets/%d.js' % index for index in range(vectors['assetCountMax'])]
        self.assertTrue(valid_paths(paths))
        self.assertFalse(valid_paths(paths + ['assets/extra.js']))

    def test_cli_does_not_leak_filesystem_errors(self):
        """Keep private paths and malformed input out of command error output."""
        canary = 'PRIVATE_PATH_CANARY'
        with tempfile.TemporaryDirectory() as directory:
            command = [
                sys.executable, str(Path(__file__).with_name('create_offline_sentry_config.py')),
                str(Path(directory) / canary), directory, '--approved-assets', canary,
                '--commit', 'c' * 40, '--environment', 'staging', '--origin', 'https://blog.example',
            ]
            for returncode, extra in ((1, []), (2, ['--' + canary])):
                failure = subprocess.run(command + extra, check=False, capture_output=True, text=True)
                self.assertEqual(returncode, failure.returncode)
                self.assertEqual('', failure.stdout)
                self.assertIn('Configuration rejected', failure.stderr)
                self.assertNotIn(canary, failure.stderr)

    def test_rejected_inputs(self):
        """Reject untrusted paths, duplicate assets, malformed identities and unsafe origins."""
        for records, paths, args in [
            ([{'asset_path_sha256': hashlib.sha256(b'assets/token?SECRET.js').hexdigest(), 'sha256': 'a' * 64}], ['assets/token?SECRET.js'], self.args),
            (self.records + self.records, self.paths, self.args),
            (self.records, self.paths, ('short', 'staging', 'https://blog.example')),
            (self.records, self.paths, ('c' * 40, 'unknown', 'https://blog.example')),
            (self.records, self.paths, ('c' * 40, 'staging', 'https://user:token@blog.example')),
            (self.records, self.paths, ('c' * 40, 'staging', 'https://blog.example/?token=secret')),
        ]:
            with self.subTest(records=records, args=args), self.assertRaises(ValueError):
                create_config(records, paths, paths, *args)


if __name__ == '__main__':
    unittest.main()
