"""Patch the shared session/notes extraction contract in installed server bundles."""
import argparse
from pathlib import Path
from tempfile import NamedTemporaryFile
from apply_patch import default_app_dir, standalone

ANCHOR = b'SUBMIT with one submit_findings call:'
RULE = ('OUTPUT LANGUAGE: Write every new proposition name and statement in natural Simplified Chinese, '
        'even for English sources or earlier English graph nodes. Use concise Chinese names and precise Chinese '
        'statements. Preserve formulas, units, acronyms and proper nouns as needed. Keep aliases verbatim '
        'from the source and never translate IDs or schema keys. Check both name and statement before submitting. ').encode()


def patch(root, action):
    changes = []
    found = 0
    for path in root.rglob('*.js'):
        data = path.read_bytes()
        if b'You are the extraction stage of a learning application.' not in data:
            continue
        found += 1
        if data.count(ANCHOR) != 1 or data.count(RULE) != data.count(RULE + ANCHOR):
            raise SystemExit(f'Unexpected extractor format: {path}')
        enabled = RULE + ANCHOR in data
        print(path.name, 'Chinese' if enabled else 'default')
        if action == 'apply' and not enabled:
            changes.append((path, data.replace(ANCHOR, RULE + ANCHOR)))
        elif action == 'restore' and enabled:
            changes.append((path, data.replace(RULE + ANCHOR, ANCHOR)))
    if not found:
        raise SystemExit('No matching extractor found; check installed version.')
    for path, data in changes:
        with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
            tmp.write(data)
        Path(tmp.name).replace(path)
    print(f'Extractor bundles: {found}, changed: {len(changes)}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['apply', 'restore', 'status'])
    parser.add_argument('--app-dir')
    args = parser.parse_args()
    patch(Path(standalone(args.app_dir or default_app_dir())) / '.next/server/chunks', args.action)
