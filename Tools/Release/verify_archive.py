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


def parse_checksums(path):
    checksums = {}
    for raw_line in path.read_text(encoding='utf-8').splitlines():
        line = raw_line.strip()
        if not line:
            continue
        parts = line.split(None, 1)
        if len(parts) != 2:
            raise ValueError(f'Invalid checksum line: {raw_line}')
        digest_hex = parts[0].lower()
        if len(digest_hex) != 64 or any(ch not in '0123456789abcdef' for ch in digest_hex):
            raise ValueError(f'Invalid SHA-256 digest in line: {raw_line}')
        rel_path = parts[1].strip()
        if rel_path.startswith('*'):
            rel_path = rel_path[1:]
        if not rel_path or rel_path in checksums:
            raise ValueError(f'Invalid or duplicate checksum path: {raw_line}')
        checksums[rel_path] = digest_hex
    return checksums


def verify(root):
    manifest = json.loads((root / 'metadata/build-manifest.json').read_text(encoding='utf-8'))
    checksums = parse_checksums(root / 'SHA256SUMS.txt')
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
                if 'unpacked_tree_sha256' in item or 'unpacked_size_bytes' in item:
                    archive_root = item.get('archive_root')
                    hashes = {}
                    unpacked_size = 0
                    for entry in entries:
                        parts = entry.filename.split('/', 1)
                        if len(parts) != 2 or not parts[0] or not parts[1]:
                            raise ValueError(f'Unexpected archive entry path in {name}: {entry.filename}')
                        if archive_root is not None and f'{parts[0]}/' != archive_root:
                            raise ValueError(f'Unexpected archive root in {name}: {entry.filename}')
                        rel_path = parts[1]
                        rel_segments = rel_path.split('/')
                        if any(seg in ('', '.', '..') for seg in rel_segments):
                            raise ValueError(f'Unsafe archive entry path in {name}: {entry.filename}')
                        with archive.open(entry) as stream:
                            entry_digest = hashlib.sha256()
                            for block in iter(lambda: stream.read(1024 * 1024), b''):
                                entry_digest.update(block)
                                unpacked_size += len(block)
                            hashes[rel_path] = entry_digest.hexdigest()
                    if 'unpacked_tree_sha256' in item and tree(hashes) != item['unpacked_tree_sha256']:
                        raise ValueError(f'Unpacked Web tree mismatch: {name}')
                    if 'unpacked_size_bytes' in item and unpacked_size != item['unpacked_size_bytes']:
                        raise ValueError(f'Unpacked Web size mismatch: {name}')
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
