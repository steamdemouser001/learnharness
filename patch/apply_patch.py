"""Apply / restore the LearnHarness Chinese UI patch (no recompilation).

What it touches (all inside the installed app's resources/server/standalone):
  1. public/zh-i18n.js            (added: runtime DOM translator + dictionary)
  2. .next/static/chunks/*.js     (prepends a tiny loader to Next root chunks)

Backups of every modified file are kept under patch/backup/ so restore is
always possible. app.asar is NOT touched by this script.

Usage:
  python patch/apply_patch.py apply   [--app-dir DIR]
  python patch/apply_patch.py restore [--app-dir DIR]
  python patch/apply_patch.py status  [--app-dir DIR]
"""
import argparse
import json
import os
import shutil
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKUP_DIR = os.path.join(HERE, 'backup')
LOADER_MARK = '__LH_ZH_LOADER__'
LOADER = (
    ';(function(){if(window.__LH_ZH_LOADER__)return;window.__LH_ZH_LOADER__=true;'
    'var s=document.createElement("script");s.src="/zh-i18n.js";s.async=true;'
    '(document.head||document.documentElement).appendChild(s);})();\n'
)


def default_app_dir():
    local = os.environ.get('LOCALAPPDATA')
    if local:
        return os.path.join(local, 'Programs', 'learnharness')
    raise SystemExit('cannot detect LOCALAPPDATA; pass --app-dir')


def standalone(app_dir):
    return os.path.join(app_dir, 'resources', 'server', 'standalone')


def root_chunks(sa):
    """Return chunk paths for Next rootMainFiles (loaded on every page)."""
    manifest = os.path.join(sa, '.next', 'build-manifest.json')
    if not os.path.isfile(manifest):
        raise SystemExit(f'build-manifest.json not found: {manifest}')
    data = json.load(open(manifest, encoding='utf-8'))
    roots = data.get('rootMainFiles') or []
    out = []
    for rel in roots:
        p = os.path.join(sa, '.next', rel.replace('/', os.sep))
        if os.path.isfile(p):
            out.append(p)
    if not out:
        raise SystemExit('no rootMainFiles chunks found')
    return out


def backup_path(rel):
    p = os.path.join(BACKUP_DIR, rel)
    os.makedirs(os.path.dirname(p), exist_ok=True)
    return p


def apply(app_dir):
    sa = standalone(app_dir)
    if not os.path.isdir(sa):
        raise SystemExit(f'standalone dir not found: {sa}')

    src_js = os.path.join(HERE, 'zh-i18n.js')
    dst_js = os.path.join(sa, 'public', 'zh-i18n.js')
    os.makedirs(os.path.dirname(dst_js), exist_ok=True)
    shutil.copyfile(src_js, dst_js)
    print(f'[ok] copied {dst_js}')

    for chunk in root_chunks(sa):
        rel = 'chunks/' + os.path.basename(chunk)
        bp = backup_path(rel)
        txt = open(chunk, encoding='utf-8').read()
        if LOADER_MARK in txt:
            print(f'[skip] already patched: {os.path.basename(chunk)}')
            continue
        if not os.path.exists(bp):
            os.makedirs(os.path.dirname(bp), exist_ok=True)
            shutil.copyfile(chunk, bp)
        open(chunk, 'w', encoding='utf-8', newline='').write(LOADER + txt)
        print(f'[ok] injected loader into {os.path.basename(chunk)}')


def restore(app_dir):
    sa = standalone(app_dir)
    dst_js = os.path.join(sa, 'public', 'zh-i18n.js')
    if os.path.exists(dst_js):
        os.remove(dst_js)
        print(f'[ok] removed {dst_js}')
    if os.path.isdir(BACKUP_DIR):
        for dp, dn, fn in os.walk(BACKUP_DIR):
            for f in fn:
                bp = os.path.join(dp, f)
                rel = os.path.relpath(bp, BACKUP_DIR)
                if rel.startswith('chunks' + os.sep):
                    target = os.path.join(sa, '.next', 'static', 'chunks', f)
                else:
                    continue
                if os.path.isfile(target):
                    shutil.copyfile(bp, target)
                    print(f'[ok] restored {target}')
    print('[done] restore finished')


def status(app_dir):
    sa = standalone(app_dir)
    dst_js = os.path.join(sa, 'public', 'zh-i18n.js')
    print('translator:', 'present' if os.path.exists(dst_js) else 'absent')
    for chunk in root_chunks(sa):
        txt = open(chunk, encoding='utf-8').read()
        print('chunk', os.path.basename(chunk), 'patched' if LOADER_MARK in txt else 'clean')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('action', choices=['apply', 'restore', 'status'])
    ap.add_argument('--app-dir', default=None)
    args = ap.parse_args()
    app_dir = args.app_dir or default_app_dir()
    if args.action == 'apply':
        apply(app_dir)
    elif args.action == 'restore':
        restore(app_dir)
    else:
        status(app_dir)


if __name__ == '__main__':
    main()
