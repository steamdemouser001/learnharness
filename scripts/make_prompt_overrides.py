"""Build LearnHarness Chinese guided-learning overrides from the source snapshot."""
from pathlib import Path

HERE = Path(__file__).resolve().parent
AGENT = HERE.parent / 'src/agent'
OUT = HERE.parent / 'patch/prompts'

DIRECTIVE = """

---

## Language

Always write every learner-facing word in Simplified Chinese (简体中文): plans, questions, explanations, hints, verdicts, options, labels, and chat replies. Do not switch to English just because the learner writes in English, the source material is English, or the topic is technical. Keep code, formulas, symbols, proper nouns, and established English technical terms in their original form when translating them would be wrong or confusing (write the English term with a short Chinese gloss when first introduced).
"""

SEGMENTS = [
    'system-prompt.md',
    'shared/10-voice.md',
    'practice/00-base.md',
]

def render(seg):
    if seg == 'shared/10-voice.md':
        # Replace the dry voice rather than appending contradictory instructions.
        return (HERE / 'guided-voice.md').read_text(encoding='utf-8')
    src = AGENT if seg == 'system-prompt.md' else AGENT / 'prompts'
    text = (src / seg).read_text(encoding='utf-8')
    if seg == 'system-prompt.md':
        text += '\n' + (HERE / 'guided-lesson.md').read_text(encoding='utf-8')
    return text + DIRECTIVE


if __name__ == '__main__':
    for seg in SEGMENTS:
        dst = OUT / seg
        dst.parent.mkdir(parents=True, exist_ok=True)
        with dst.open('w', encoding='utf-8', newline='\n') as f:
            f.write(render(seg))
        print('wrote', dst)
