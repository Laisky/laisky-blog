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

    def test_build_receipt_contract(self):
        """Candidate and qualified evidence must not be confused with a verified rollout."""
        from create_offline_sentry_config import describe_candidate

        records = [dict(record, map_sha256='e' * 64) for record in self.records]
        config = create_config(records, self.paths, self.paths, *self.args)
        image = 'sha256:' + 'f' * 64
        platform = 'linux/amd64'
        receipt = {'version': 1, 'commit': config['commit'], 'environment': config['environment'],
                   'image_digest': image, 'platform': platform,
                   'scripts': [dict(path=path, sha256=record['sha256'], map_sha256=record['map_sha256'])
                               for path, record in zip(self.paths, records)]}
        self.assertEqual(describe_candidate(config, records)['status'], 'unqualified-candidate')
        expected = describe_candidate(config, records, receipt, image, platform)
        self.assertEqual(expected['status'], 'build-qualified-candidate')
        self.assertEqual(expected['image_digest'], image)
        self.assertEqual(expected, describe_candidate(config, records, dict(receipt, scripts=receipt['scripts'][::-1]),
                                                      image, platform))
        for mismatch in (dict(receipt, commit='d' * 40), dict(receipt, image_digest='sha256:' + '0' * 64),
                         dict(receipt, environment='production'), dict(receipt, platform='linux/arm64'),
                         dict(receipt, scripts=receipt['scripts'][:-1]),
                         dict(receipt, scripts=[dict(receipt['scripts'][0], map_sha256=None), receipt['scripts'][1]]),
                         dict(receipt, scripts=[dict(receipt['scripts'][0], sha256='0' * 64), receipt['scripts'][1]]),
                         dict(receipt, scripts=[dict(receipt['scripts'][0], path='assets/c.js'), receipt['scripts'][1]])):
            with self.subTest(mismatch=mismatch), self.assertRaises(ValueError):
                describe_candidate(config, records, mismatch, image, platform)
        with self.assertRaises(ValueError):
            describe_candidate(config, records, receipt)
        with self.assertRaises(ValueError):
            describe_candidate(config, records, None, image, platform)
        renamed = ['assets/c.js', self.paths[1]]
        renamed_records = [dict(records[0], asset_path_sha256=hashlib.sha256(renamed[0].encode()).hexdigest()), records[1]]
        self.assertNotEqual(config['build'], create_config(renamed_records, renamed, renamed, *self.args)['build'])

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
