"""Rebuild app.asar with Chinese native menu labels (Electron shell).

Only replaces menu label strings in electron/main.cjs and
electron/context-menu.cjs; roles and behaviour stay untouched. Keeps every
other file byte-identical, recalculates offsets + per-file SHA256 integrity,
and backs up the original app.asar to patch/backup/app.asar.

Usage:
  python patch/rebuild_asar.py [--app-dir DIR]
  python patch/rebuild_asar.py --restore [--app-dir DIR]
"""
import argparse
import hashlib
import json
import os
import shutil
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
BACKUP = os.path.join(HERE, 'backup', 'app.asar')
BLOCK_SIZE = 4194304

MAIN_REPLACEMENTS = [
    ('{ role: "about" }', '{ role: "about", label: "关于 LearnHarness" }'),
    ('{ label: "Check for Updates…", click:', '{ label: "检查更新…", click:'),
    ('{ role: "hide" }', '{ role: "hide", label: "隐藏 LearnHarness" }'),
    ('{ role: "hideOthers" }', '{ role: "hideOthers", label: "隐藏其他" }'),
    ('{ role: "quit" }', '{ role: "quit", label: "退出 LearnHarness" }'),
    (
        '{ label: "Edit", submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }] },',
        '{ label: "编辑", submenu: [{ role: "undo", label: "撤销" }, { role: "redo", label: "重做" }, { type: "separator" }, { role: "cut", label: "剪切" }, { role: "copy", label: "复制" }, { role: "paste", label: "粘贴" }, { role: "selectAll", label: "全选" }] },',
    ),
    ('label: "View",', 'label: "视图",'),
    ('{ role: "reload" }', '{ role: "reload", label: "重新加载" }'),
    ('{ role: "toggleDevTools" }', '{ role: "toggleDevTools", label: "切换开发者工具" }'),
    ('label: "Actual Size"', 'label: "实际大小"'),
    ('label: "Zoom In"', 'label: "放大"'),
    ('label: "Zoom Out"', 'label: "缩小"'),
    ('{ role: "togglefullscreen" }', '{ role: "togglefullscreen", label: "切换全屏" }'),
    (
        '{ role: "windowMenu" }',
        '{ label: "窗口", submenu: [{ role: "minimize", label: "最小化" }, { role: "close", label: "关闭" }] }',
    ),
]

CONTEXT_REPLACEMENTS = [
    ('label: "No Spelling Suggestions"', 'label: "没有拼写建议"'),
    ('{ role: "cut", enabled: Boolean(flags.canCut) }', '{ role: "cut", label: "剪切", enabled: Boolean(flags.canCut) }'),
    ('{ role: "copy", enabled: Boolean(flags.canCopy) }', '{ role: "copy", label: "复制", enabled: Boolean(flags.canCopy) }'),
    ('{ role: "paste", enabled: Boolean(flags.canPaste) }', '{ role: "paste", label: "粘贴", enabled: Boolean(flags.canPaste) }'),
    ('{ role: "selectAll", enabled: Boolean(flags.canSelectAll) }', '{ role: "selectAll", label: "全选", enabled: Boolean(flags.canSelectAll) }'),
]


def default_app_dir():
    local = os.environ.get('LOCALAPPDATA')
    if local:
        return os.path.join(local, 'Programs', 'learnharness')
    raise SystemExit('cannot detect LOCALAPPDATA; pass --app-dir')


def parse_asar(path):
    with open(path, 'rb') as f:
        blob = f.read()
    a, b, c, d = struct.unpack('<IIII', blob[:16])
    header = json.loads(blob[16:16 + d].decode('utf-8'))
    data_off = 8 + b
    data = blob[data_off:]
    return header, data


def collect_files(node, prefix=''):
    """Yield (rel_path, node) in header order."""
    for name, child in node.get('files', {}).items():
        rel = f'{prefix}/{name}' if prefix else name
        if 'files' in child:
            yield from collect_files(child, rel)
        else:
            yield rel, child


def read_node(data, node):
    off = int(node['offset'])
    return data[off:off + node['size']]


def apply_replacements(text, replacements, label):
    for old, new in replacements:
        if old not in text:
            raise SystemExit(f'[{label}] pattern not found: {old[:70]}')
        if text.count(old) > 1:
            raise SystemExit(f'[{label}] pattern not unique: {old[:70]}')
        text = text.replace(old, new)
    return text


def integrity_for(content):
    h = hashlib.sha256(content).hexdigest()
    blocks = []
    for i in range(0, len(content), BLOCK_SIZE):
        blocks.append(hashlib.sha256(content[i:i + BLOCK_SIZE]).hexdigest())
    if not blocks:
        blocks = [h]
    return {'algorithm': 'SHA256', 'hash': h, 'blockSize': BLOCK_SIZE, 'blocks': blocks}


def build_asar(header, files_data):
    """files_data: ordered dict rel_path -> bytes (in header order)."""
    # Recompute offsets in header order (compact, no padding — same as original).
    offset = 0
    for rel, node in collect_files(header):
        content = files_data[rel]
        node['size'] = len(content)
        node['offset'] = str(offset)
        node['integrity'] = integrity_for(content)
        offset += len(content)
    header_json = json.dumps(header, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    pad = (4 - (len(header_json) % 4)) % 4
    payload = header_json + b'\x00' * pad
    string_len = len(header_json)
    payload_size = 4 + len(payload)
    header_buf = struct.pack('<II', payload_size, string_len) + payload
    outer = struct.pack('<II', 4, len(header_buf)) + header_buf
    body = b''.join(files_data[rel] for rel, _ in collect_files(header))
    return outer + body


def rebuild(app_dir):
    asar_path = os.path.join(app_dir, 'resources', 'app.asar')
    if not os.path.isfile(asar_path):
        raise SystemExit(f'app.asar not found: {asar_path}')
    header, data = parse_asar(asar_path)
    files_data = {}
    for rel, node in collect_files(header):
        files_data[rel] = read_node(data, node)

    # Modify the two Electron shell files.
    for rel, replacements in (
        ('electron/main.cjs', MAIN_REPLACEMENTS),
        ('electron/context-menu.cjs', CONTEXT_REPLACEMENTS),
    ):
        if rel not in files_data:
            raise SystemExit(f'{rel} missing in app.asar')
        txt = files_data[rel].decode('utf-8')
        if '检查更新…' in txt or '没有拼写建议' in txt:
            print(f'[skip] {rel} already localized')
            continue
        files_data[rel] = apply_replacements(txt, replacements, rel).encode('utf-8')
        print(f'[ok] localized {rel}')

    new_blob = build_asar(header, files_data)

    if not os.path.exists(BACKUP):
        os.makedirs(os.path.dirname(BACKUP), exist_ok=True)
        shutil.copyfile(asar_path, BACKUP)
        print(f'[ok] backed up original app.asar -> {BACKUP}')

    tmp = asar_path + '.new'
    with open(tmp, 'wb') as f:
        f.write(new_blob)
    try:
        os.replace(tmp, asar_path)
    except PermissionError:
        print('[!] app.asar is locked by a running LearnHarness process.')
        print(f'    Close LearnHarness completely, then run this script again (prepared file: {tmp}).')
        raise SystemExit(2)
    print(f'[ok] wrote {asar_path} ({len(new_blob)} bytes)')


def verify(app_dir):
    asar_path = os.path.join(app_dir, 'resources', 'app.asar')
    header, data = parse_asar(asar_path)
    for rel, node in collect_files(header):
        content = read_node(data, node)
        if len(content) != node['size']:
            raise SystemExit(f'size mismatch: {rel}')
    main_txt = read_node(data, dict(collect_files(header))['electron/main.cjs']).decode('utf-8')
    ctx_txt = read_node(data, dict(collect_files(header))['electron/context-menu.cjs']).decode('utf-8')
    print('verify main localized:', '检查更新…' in main_txt and '编辑' in main_txt and '视图' in main_txt)
    print('verify context localized:', '没有拼写建议' in ctx_txt)
    print('files:', len(list(collect_files(header))))


def restore(app_dir):
    asar_path = os.path.join(app_dir, 'resources', 'app.asar')
    if not os.path.exists(BACKUP):
        raise SystemExit('no backup to restore')
    shutil.copyfile(BACKUP, asar_path)
    print(f'[ok] restored {asar_path} from backup')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--app-dir', default=None)
    ap.add_argument('--restore', action='store_true')
    ap.add_argument('--verify', action='store_true')
    args = ap.parse_args()
    app_dir = args.app_dir or default_app_dir()
    if args.restore:
        restore(app_dir)
    elif args.verify:
        verify(app_dir)
    else:
        rebuild(app_dir)
        verify(app_dir)


if __name__ == '__main__':
    main()
