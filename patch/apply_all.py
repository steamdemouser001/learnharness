"""One-shot apply / restore / status for the LearnHarness Chinese patch.

Steps:
  1. apply_patch.py   — DOM translator (zh-i18n.js + root-chunk loader)
  2. rebuild_asar.py  — Electron native menu labels (repacks app.asar)
  3. apply_prompts.py — AI answers in Chinese (prompt overrides + settings switches)
  4. apply_extractor.py - Chinese knowledge graph names and statements

Close LearnHarness completely before applying/restoring (app.asar and
settings.json are locked/overwritten while the app runs).

Usage:
  python patch/apply_all.py apply
  python patch/apply_all.py restore
  python patch/apply_all.py status
"""
import argparse
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def run(script, *args):
    cmd = [sys.executable, os.path.join(HERE, script), *args]
    print('>>', ' '.join(cmd))
    return subprocess.run(cmd).returncode


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('action', choices=['apply', 'restore', 'status'])
    ap.add_argument('--app-dir', default=None)
    ap.add_argument('--data-dir', default=None)
    args = ap.parse_args()

    common = []
    if args.app_dir:
        common += ['--app-dir', args.app_dir]
    data_args = ['--data-dir', args.data_dir] if args.data_dir else []

    if args.action == 'apply':
        codes = [
            run('apply_patch.py', 'apply', *common),
            run('rebuild_asar.py', *common),
            run('apply_prompts.py', 'apply', *data_args),
            run('apply_extractor.py', 'apply', *common),
        ]
        if any(c != 0 for c in codes):
            print('\n[!] One or more steps failed (likely LearnHarness is still running).')
            print('    Close LearnHarness completely and run apply again.')
            sys.exit(1)
        print('\n[done] patch applied. Start LearnHarness to see the Chinese UI.')
    elif args.action == 'restore':
        run('apply_patch.py', 'restore', *common)
        run('rebuild_asar.py', '--restore', *common)
        run('apply_prompts.py', 'restore', *data_args)
        run('apply_extractor.py', 'restore', *common)
        print('\n[done] restore finished.')
    else:
        run('apply_patch.py', 'status', *common)
        run('rebuild_asar.py', '--verify', *common)
        run('apply_prompts.py', 'status', *data_args)
        run('apply_extractor.py', 'status', *common)


if __name__ == '__main__':
    main()
