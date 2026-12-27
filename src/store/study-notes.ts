import fs from 'node:fs';
import path from 'node:path';
import { PATHS } from '../../config.ts';
import { writeFileAtomicSync } from './atomic-write.ts';
import { assertGraphFormat, ensureGraphFormat } from './graph-format.ts';

// Learner-authored context is separate from the immutable proposition used by extraction.
const file = path.join(PATHS.graph, 'study-notes.json');
export function readStudyNotes(): Map<string, string> {
  assertGraphFormat();
  let raw: string;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
    throw e;
  }
  const data = JSON.parse(raw);
  if (data?.version !== 1 || !data.notes || typeof data.notes !== 'object' || Array.isArray(data.notes) ||
    Object.values(data.notes).some(v => typeof v !== 'string')) throw new Error('Invalid study notes');
  return new Map(Object.entries<string>(data.notes));
}

export function saveStudyNote(id: string, previous: string, value: string) {
  const notes = readStudyNotes();
  if ((notes.get(id) ?? '') !== previous) return false;
  if (value) notes.set(id, value); else notes.delete(id);
  fs.mkdirSync(PATHS.graph, { recursive: true });
  ensureGraphFormat();
  writeFileAtomicSync(file, JSON.stringify({ version: 1, notes: Object.fromEntries(notes) }));
  return true;
}
