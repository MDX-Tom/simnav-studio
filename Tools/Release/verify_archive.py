#!/usr/bin/env python3
"""Read-only verification of a completed release against its own manifest."""
import argparse
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile


def digest(stream):
    result = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b''):
        result.update(block)
    return result.hexdigest()


def tree(entries):
    result = hashlib.sha256()
    for name, sha in sorted(entries.items()):
        result.update(f'{sha}  ./{name}\n'.encode())
    return result.hexdigest()


def verify(root):
    manifest = json.loads((root / 'metadata/build-manifest.json').read_text())
    checksums = {line[66:]: line[:64] for line in (root / 'SHA256SUMS.txt').read_text().splitlines() if line}
    files = set()
    databases = {}
    for item in manifest['artifacts']:
        name = item['path']
        path = (root / name).resolve(strict=True)
        if not path.is_relative_to(root):
            raise ValueError(f'Unexpected external artifact: {name}')
        if path.is_dir():
            hashes = {}
            size = 0
            for entry in path.rglob('*'):
                if entry.is_symlink() or not entry.is_file():
                    continue
                with entry.open('rb') as stream:
                    hashes[entry.relative_to(path).as_posix()] = digest(stream)
                size += entry.stat().st_size
            sha = tree(hashes)
            databases['macos'] = hashes.get('Contents/Resources/Database/navdata.sqlite')
        else:
            size = path.stat().st_size
            with path.open('rb') as stream:
                sha = digest(stream)
            if checksums.get(name) != sha:
                raise ValueError(f'Checksum list mismatch: {name}')
            files.add(name)
        if sha != item['sha256'] or size != item['size_bytes']:
            raise ValueError(f'Manifest mismatch: {name}')
        if path.suffix in ('.ipa', '.zip'):
            with ZipFile(path) as archive:
                entries = [e for e in archive.infolist() if not e.is_dir()]
                db = [e for e in entries if e.filename.endswith('/Database/navdata.sqlite')]
                if len(db) == 1:
                    with archive.open(db[0]) as stream:
                        databases['ios' if path.suffix == '.ipa' else 'web'] = digest(stream)
                if 'unpacked_tree_sha256' in item:
                    hashes = {}
                    for entry in entries:
                        with archive.open(entry) as stream:
                            hashes[entry.filename.split('/', 1)[1]] = digest(stream)
                    if tree(hashes) != item['unpacked_tree_sha256']:
                        raise ValueError(f'Unpacked Web tree mismatch: {name}')
    if manifest['schema_version'] == 4:
        for name in ('metadata/build-manifest.json', 'PUBLIC_RELEASE_NOTES.md'):
            with (root / name).open('rb') as stream:
                if digest(stream) != checksums.get(name):
                    raise ValueError(f'Legacy metadata mismatch: {name}')
            files.add(name)
    if files != set(checksums) or not files:
        raise ValueError('Artifact inventory mismatch')
    if 'bundled_database' in manifest:
        expected = manifest['bundled_database']['sha256']
        platforms = ('ios', 'macos') if manifest['schema_version'] == 4 else ('ios', 'macos', 'web')
        if databases != dict.fromkeys(platforms, expected):
            raise ValueError('Bundled database mismatch')
    print(f'{root.name}: archived checksums verified; not a current-source release audit')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path)
    verify(parser.parse_args().directory.resolve(strict=True))
