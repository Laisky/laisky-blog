#!/usr/bin/env python3
"""Prepare an offline Sentry adapter configuration for verified script bytes."""

import argparse
import hashlib
import json
import ipaddress
from pathlib import Path
import re

from verify_private_maps import files, verify


ASSET = re.compile(r'assets/[A-Za-z0-9_.-]+\.js\Z')


def validate_origin(origin):
    """Reject noncanonical origins before emitting them to the browser adapter."""
    match = re.fullmatch(r'(https?)://(\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::([1-9][0-9]{0,4}))?', origin) if isinstance(origin, str) and len(origin) <= 2048 else None
    if not match:
        raise ValueError('origin must be a canonical HTTP(S) origin')
    scheme, host, port = match.groups()
    if host.startswith('['):
        if '[' + ipaddress.IPv6Address(host[1:-1]).compressed + ']' != host:
            raise ValueError('origin must use canonical IPv6')
    elif re.fullmatch(r'[0-9.]+', host):
        if str(ipaddress.IPv4Address(host)) != host:
            raise ValueError('origin must use canonical IPv4')
    elif not re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)*[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?', host) or len(host) > 253:
        raise ValueError('origin must use a canonical DNS name')
    if port and (int(port) > 65535 or int(port) == (443 if scheme == 'https' else 80)):
        raise ValueError('origin must use a canonical port')


def valid_paths(paths):
    """Recognize bounded JSON lists of unique deployable script paths."""
    return (isinstance(paths, list) and 0 < len(paths) <= 10000
            and all(isinstance(path, str) and len(path) <= 255 and ASSET.fullmatch(path) for path in paths)
            and len(paths) == len(set(paths)))


def create_config(records, asset_paths, approved_paths, commit, environment, origin):
    """Return a validated adapter configuration bound to the verified script-set hashes."""
    if not isinstance(commit, str) or not re.fullmatch(r'[0-9a-f]{40}', commit):
        raise ValueError('commit must be a full lowercase Git SHA')
    if environment not in ('production', 'staging', 'development'):
        raise ValueError('unknown environment')
    try:
        validate_origin(origin)
    except ValueError:
        raise ValueError('origin must be a canonical HTTP(S) origin') from None
    if not valid_paths(asset_paths) or not valid_paths(approved_paths):
        raise ValueError('invalid asset paths or reviewed allowlist')
    names = {hashlib.sha256(name.encode('utf-8')).hexdigest(): name for name in asset_paths}
    if len(names) != len(asset_paths) or len(records) != len(names):
        raise ValueError('script paths do not match verified records')
    if len(approved_paths) != len(set(approved_paths)) or set(asset_paths) != set(approved_paths):
        raise ValueError('asset paths require an exact reviewed allowlist')
    entries = sorted((names[record['asset_path_sha256']], record['sha256']) for record in records)
    if not entries or len({name for name, _ in entries}) != len(entries):
        raise ValueError('script set must be nonempty and unique')
    if any(not ASSET.fullmatch(name) or not re.fullmatch(r'[0-9a-f]{64}', sha) for name, sha in entries):
        raise ValueError('invalid script filename or digest')
    # This digest identifies the script set, not the HTML, CSS, image or complete deployment.
    payload = json.dumps(entries, ensure_ascii=True, separators=(',', ':')).encode('ascii')
    return {'commit': commit, 'build': hashlib.sha256(payload).hexdigest(), 'environment': environment,
            'origin': origin, 'assets': ['/' + name for name, _ in entries]}


class PrivateArgumentParser(argparse.ArgumentParser):
    """Report bad command syntax without echoing potentially private arguments."""

    def error(self, _message):
        """Exit with a static explanation for invalid command arguments."""
        self.exit(2, 'Configuration rejected: invalid command arguments; see --help\n')


def main():
    """Verify build trees and print a candidate configuration without enabling the SDK."""
    parser = PrivateArgumentParser(description=__doc__)
    parser.add_argument('deployment', type=Path)
    parser.add_argument('private_build', type=Path)
    parser.add_argument('--approved-assets', type=Path, required=True,
                        help='JSON array of reviewed relative script paths; these paths will be printed')
    parser.add_argument('--commit', required=True)
    parser.add_argument('--environment', required=True)
    parser.add_argument('--origin', required=True)
    args = parser.parse_args()
    try:
        records = verify(args.deployment, args.private_build, Path(__file__).resolve().parent.parent)
        print(json.dumps(create_config(records, [name for name in files(args.deployment).keys() if name.endswith('.js')],
                                       json.loads(args.approved_assets.read_text(encoding='utf-8')), args.commit, args.environment, args.origin), indent=2))
    except (OSError, ValueError, TypeError, KeyError):
        parser.exit(1, 'Configuration rejected: check build trees, input metadata, and reviewed asset list\n')


if __name__ == '__main__':
    main()
