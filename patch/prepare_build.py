"""Prepare a disposable CI checkout, before Next and Electron packaging."""
from pathlib import Path
from shutil import copyfile
from rebuild_asar import MAIN_REPLACEMENTS, CONTEXT_REPLACEMENTS
from apply_extractor import RULE, ANCHOR


def change(path, pairs):
    p = Path(path)
    text = p.read_text(encoding='utf-8')
    for old, new in pairs:
        if old not in text:
            raise ValueError(f'{path}: missing {old}')
        text = text.replace(old, new)
    p.write_text(text, encoding='utf-8')


if __name__ == '__main__':
    change('electron/main.cjs', MAIN_REPLACEMENTS)
    change('electron/context-menu.cjs', CONTEXT_REPLACEMENTS)
    change('electron-builder.yml', [('owner: amosblomqvist', 'owner: steamdemouser001')])
    change('src/agent/subagents/extraction.ts', [(ANCHOR.decode(), (RULE + ANCHOR).decode())])
    change('app/layout.tsx', [('</body>', '<script defer src="/zh-i18n.js" />\n\t\t</body>')])
    copyfile('patch/zh-i18n.js', 'public/zh-i18n.js')
    for file in Path('patch/prompts').rglob('*.md'):
        rel = file.relative_to('patch/prompts')
        dst = Path('src/agent') / (rel if rel.name == 'system-prompt.md' else Path('prompts') / rel)
        assert dst.is_file()
        copyfile(file, dst)
