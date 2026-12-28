import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { PATHS } from '../../config.ts';
import { writeFileAtomicSync } from './atomic-write.ts';
import { graphStore as live } from './graph.ts';
import { graphCoverage } from './coverage.ts';
import { readStudyNotes } from './study-notes.ts';
import { ensureGraphFormat } from './graph-format.ts';
import type { GraphStore, CoverageLedger } from '../core/ports.ts';

const base = PATHS.graph + '-rebuild';
const file = (name: string) => path.join(/* turbopackIgnore: true */ base, name + '.json');
function save(name: string, data: unknown) {
  fs.mkdirSync(base, {recursive:true});
  writeFileAtomicSync(file(name), JSON.stringify(data), {mode:0o600});
}
function read<T>(name:string): T | undefined {
  if (fs.existsSync(file(name))) return JSON.parse(fs.readFileSync(file(name),'utf8'));
}
export function digest(data:unknown) { return createHash('sha256').update(JSON.stringify(data)).digest('hex'); }
export function snapshot() {
  return { nodes:live.readNodes(), chains:live.readChains(), checkpoints:live.readCheckpoints(),
    coverage:graphCoverage.read(), positions:live.readPositions(), notes:Object.fromEntries(readStudyNotes()) };
}
export type Image = ReturnType<typeof snapshot>;
export type Draft = { key:string; image:Image };
export const draft = () => read<Draft>('draft');
export const checkpoint = (data:Draft) => save('draft',data);
export const discard = () => fs.rmSync(file('draft'),{force:true});
export function adapters(data: Draft) {
  const d = data.image;
  const unsupported = ():never => { throw Error('Unsupported operation in staging'); };
  const graphStore:GraphStore = {
    readNodes:()=>d.nodes.slice(), appendNode:n=>d.nodes.push(n),
    readChains:()=>d.chains.slice(), appendChain:c=>d.chains.push(c),
    readCheckpoints:()=>d.checkpoints.slice(), appendCheckpoint:c=>d.checkpoints.push(c),
    readPositions:()=>({...d.positions}),writePositions:p=>{d.positions=p;checkpoint(data);},
    readSources:()=>live.readSources(),upsertSource:unsupported,deleteSources:unsupported,appendSourceUsage:unsupported,
    rewriteLedgers:next=>{Object.assign(d,next);},
  };
  const coverage:CoverageLedger = {read:()=>d.coverage.slice(),append:e=>d.coverage.push(e),rewrite:rows=>{d.coverage=rows;}};
  return {graphStore,coverage};
}
function restore(d:Image) {
  ensureGraphFormat();
  live.rewriteLedgers({nodes:d.nodes,chains:d.chains,checkpoints:d.checkpoints});
  graphCoverage.rewrite(d.coverage);
  live.writePositions(d.positions);
  writeFileAtomicSync(path.join(PATHS.graph,'study-notes.json'),JSON.stringify({version:1,notes:d.notes}));
}
// Synchronous swap in the single desktop server; recover an interrupted swap before serving reads.
export function recoverSwap() {
  const before = read<Image>('pending');
  if (before) { restore(before); fs.unlinkSync(file('pending')); }
}
// Positions are view-only layout state the graph re-settles and persists after a
// swap, and sessions keep changing as the learner works; rollback eligibility
// only depends on the graph content matching the swapped-in version.
function contentDigest(image:Image) { return digest({...image, positions:{}}); }
export function install(image:Image, source:string) {
  const before = snapshot();
  save('pending',before);
  try {
    restore(image);
    if (digest(snapshot()) !== digest(image)) throw Error('Read-back mismatch');
    save('previous',{source,after:contentDigest(image),before});
    fs.unlinkSync(file('pending'));
  } catch (e) { recoverSwap(); throw e; }
}
export function previous(current:Image) {
  const data = read<{source:string;after:string;before:Image}>('previous');
  return data && (data.after === contentDigest(current) || data.after === digest(current)) ? data.before : undefined;
}

