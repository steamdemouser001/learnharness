"""Apply / restore Chinese-language prompt overrides (AI teaches in Chinese).

Uses the app's built-in prompt-override mechanism:
  <userData>/data/prompts/<segment>.md   (files)
  <userData>/data/settings.json          (agent.prompts[segment] = true)

The app rewrites settings.json while running, so close LearnHarness first.

Usage:
  python patch/apply_prompts.py apply   [--data-dir DIR]
  python patch/apply_prompts.py restore [--data-dir DIR]
  python patch/apply_prompts.py status  [--data-dir DIR]
"""
import argparse
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKUP_DIR = os.path.join(HERE, 'backup')
SEGMENTS = ['system-prompt.md', 'shared/10-voice.md', 'practice/00-base.md']


def default_data_dir():
    appdata = os.environ.get('APPDATA')
    if appdata:
        return os.path.join(appdata, 'LearnHarness', 'data')
    raise SystemExit('cannot detect APPDATA; pass --data-dir')


def app_running():
    try:
        out = subprocess.run(['tasklist'], capture_output=True, text=True, encoding='gbk', errors='ignore', timeout=10).stdout
        return 'LearnHarness.exe' in out
    except Exception:
        return False


def load_settings(path):
    if os.path.exists(path):
        with open(path, encoding='utf-8') as f:
            return json.load(f)
    return {'version': 1}


def save_settings(path, data):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + '.tmp'
    with open(tmp, 'w', encoding='utf-8', newline='\n') as f:
        json.dump(data, f, ensure_ascii=False, indent='\t')
        f.write('\n')
    os.replace(tmp, path)


def apply(data_dir, force=False):
    if app_running() and not force:
        print('[!] LearnHarness is running — close it first so settings.json is not overwritten.')
        raise SystemExit(2)
    prompts_dir = os.path.join(data_dir, 'prompts')
    settings_path = os.path.join(data_dir, 'settings.json')

    # Backup original settings once.
    os.makedirs(BACKUP_DIR, exist_ok=True)
    settings_backup = os.path.join(BACKUP_DIR, 'settings.json')
    if not os.path.exists(settings_backup) and os.path.exists(settings_path):
        shutil.copyfile(settings_path, settings_backup)
        print(f'[ok] backed up settings.json -> {settings_backup}')

    added = []
    for seg in SEGMENTS:
        src = os.path.join(HERE, 'prompts', seg)
        dst = os.path.join(prompts_dir, seg)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if not os.path.exists(dst):
            added.append(seg)
        shutil.copyfile(src, dst)
        print(f'[ok] wrote override {dst}')

    settings = load_settings(settings_path)
    agent = settings.setdefault('agent', {})
    prompts = agent.setdefault('prompts', {})
    for seg in SEGMENTS:
        prompts[seg] = True
    save_settings(settings_path, settings)
    print(f'[ok] enabled prompt switches in {settings_path}')

    if added:
        rec = os.path.join(BACKUP_DIR, 'prompts_added.json')
        prev = []
        if os.path.exists(rec):
            prev = json.load(open(rec, encoding='utf-8'))
        json.dump(sorted(set(prev + added)), open(rec, 'w', encoding='utf-8'), indent=1)
        print(f'[ok] recorded added overrides: {added}')


def restore(data_dir, force=False):
    if app_running() and not force:
        print('[!] LearnHarness is running — close it first so settings.json is not overwritten.')
        raise SystemExit(2)
    prompts_dir = os.path.join(data_dir, 'prompts')
    settings_path = os.path.join(data_dir, 'settings.json')
    rec = os.path.join(BACKUP_DIR, 'prompts_added.json')
    if os.path.exists(rec):
        added = json.load(open(rec, encoding='utf-8'))
        for seg in added:
            p = os.path.join(prompts_dir, seg)
            if os.path.exists(p):
                os.remove(p)
                print(f'[ok] removed {p}')
        # prune empty dirs
        for root, dirs, files in os.walk(prompts_dir, topdown=False):
            if not os.listdir(root):
                os.rmdir(root)
                print(f'[ok] removed empty dir {root}')
        os.remove(rec)
    settings_backup = os.path.join(BACKUP_DIR, 'settings.json')
    if os.path.exists(settings_backup):
        shutil.copyfile(settings_backup, settings_path)
        print(f'[ok] restored settings.json')
    else:
        settings = load_settings(settings_path)
        prompts = (settings.get('agent') or {}).get('prompts') or {}
        for seg in SEGMENTS:
            prompts.pop(seg, None)
        save_settings(settings_path, settings)
        print('[ok] cleared prompt switches')


def status(data_dir):
    prompts_dir = os.path.join(data_dir, 'prompts')
    settings_path = os.path.join(data_dir, 'settings.json')
    settings = load_settings(settings_path)
    switches = (settings.get('agent') or {}).get('prompts') or {}
    for seg in SEGMENTS:
        p = os.path.join(prompts_dir, seg)
        print(f'{seg}: file={"yes" if os.path.exists(p) else "no"} switch={switches.get(seg)}')
    print('app running:', app_running())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('action', choices=['apply', 'restore', 'status'])
    ap.add_argument('--data-dir', default=None)
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    data_dir = args.data_dir or default_data_dir()
    if args.action == 'apply':
        apply(data_dir, args.force)
    elif args.action == 'restore':
        restore(data_dir, args.force)
    else:
        status(data_dir)


if __name__ == '__main__':
    main()
