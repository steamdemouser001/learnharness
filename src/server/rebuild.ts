import { extractionError } from '../agent/subagents/extraction.ts';
import { stores, effectiveSettings } from './stores.ts';
import { pipelineFor } from './chat-handler.ts';
import { graphCosts } from './graph.ts';
import { getGraph } from '../core/graph.ts';
import { coverageOf, batchRuns } from '../core/coverage.ts';
import * as disk from '../store/rebuild.ts';

function input() {
  const chats = stores.chatStore.listChats().filter(c=>!c.kind || c.kind==='teach').sort((a,b)=>a.id.localeCompare(b.id))
    .map(c=>stores.chatStore.getChat(c.id)!);
  const image = disk.snapshot();
  const source = disk.digest([chats.map(c=>[c.id,c.family,c.messages]),stores.graphStore.readSources().map(s=>s.id)]);
  const key = disk.digest([source,image]);
  return {chats,image,source,key};
}
type Input = ReturnType<typeof input>;
function fresh({image,chats,key}:Input):disk.Draft {
  const ids = new Set(chats.map(c=>c.id));
  // Original file bytes aren't retained by the importer. Keep those assertions and their dependencies.
  const keep = (p:{chatId:string})=>!ids.has(p.chatId);
  const chains = image.chains.filter(c=>c.provenance.some(keep));
  const required = new Set(chains.flatMap(c=>[...c.premises,c.conclusion]));
  const nodes = image.nodes.filter(n=>n.provenance.some(keep)||required.has(n.id)||Object.hasOwn(image.notes,n.id));
  return {key,image:{...image, nodes,chains,positions:{},coverage:image.coverage.filter(keep)}};
}
function validate(state:Input, d:disk.Draft) {
  if (d.key!==state.key) throw Error('changed');
  for (const c of state.chats) {
    if (coverageOf(c.messages,d.image.coverage,c.id).uncoveredCount) throw Error('partial');
    if (state.image.nodes.some(n=>n.provenance.some(p=>p.chatId===c.id)) && !d.image.nodes.some(n=>n.provenance.some(p=>p.chatId===c.id))) throw Error('empty');
  }
  const ids = new Set(d.image.nodes.map(n=>n.id));
  if (!ids.size || d.image.chains.some(c=>[...c.premises,c.conclusion].some(id=>!ids.has(id)))) throw Error('invalid');
  if (d.image.nodes.some(n=>!state.image.nodes.some(old=>old.id===n.id) && !n.provenance.some(p=>p.study?.topic.trim() && p.study.kind.trim()))) throw Error('legacy');
}
const root = globalThis as typeof globalThis & { knowledgeBuild?:{running:boolean;stop:boolean;message:string} };
const task = root.knowledgeBuild ??= {running:false,stop:false,message:''};
async function run(state:Input,d:disk.Draft) {
  try {
    disk.checkpoint(d);
    const target = disk.adapters(d);
    // The stream checks allowed() multiple times per delta. Only read disk at stage boundaries.
    const pipe = pipelineFor(target,()=>!task.stop,()=>{
      if (input().key!==state.key) throw new DOMException('changed','AbortError');
    });
    for (const chat of state.chats) {
      if (task.stop || input().key!==state.key) throw Error('changed');
      if (!coverageOf(chat.messages,d.image.coverage,chat.id).uncoveredCount) continue;
      // A transient connection failure may leave gaps. Replay only those batches,
      // and only once. Never replay a stopped job or a provider refusal.
      for (let attempt=0;attempt<2;attempt++) {
        try {await pipe.runExtraction(chat.id);} catch (error) {
          if (attempt || task.stop || !(error instanceof Error && /terminated|fetch failed|ECONNRESET|socket|timed out/i.test(error.message))) throw error;
        }
        if (!coverageOf(chat.messages,d.image.coverage,chat.id).uncoveredCount || task.stop) break;
        const reason=extractionError(chat.id)??'';
        if (attempt || !/terminated|fetch failed|ECONNRESET|socket|timed out/i.test(reason)) break;
        task.message='连接中断，正在重试未覆盖的部分。';
        await new Promise(resolve=>setTimeout(resolve,2000));
      }
      if (input().key!==state.key) throw Error('changed');
      if (coverageOf(chat.messages,d.image.coverage,chat.id).uncoveredCount) throw Error('partial');
    }
    validate(input(),d);
    task.message='校验通过，请确认替换。';
  } catch(e) {
    const reason = e instanceof Error ? e.message : '';
    task.message=task.stop?'已暂停，可继续。':reason==='changed'?'来源或知识库有变化，请重新开始。':
      ['legacy','invalid','empty'].includes(reason)?'内容校验未通过，未替换。请重新开始。':'提取未完成，请检查模型配置与后台任务后继续。';
  } finally {task.running=false;}
}
export function rebuildStatus() {
  const state=input();
  const d=disk.draft();
  const active=d?.key===state.key?d:undefined;
  const rows=state.chats.map(c=>coverageOf(c.messages,active?.image.coverage??[],c.id));
  const tokens=rows.reduce((s,r)=>s+r.uncoveredTokens,0);
  const batches=rows.reduce((s,r)=>s+batchRuns(r.slots,r.uncovered,Math.min(1400,effectiveSettings().graph.extractionChunkTokens)).length,0);
  const costs=graphCosts();
  const estimate=costs.totalDollars && !costs.unpricedRuns && costs.stages.extraction.runs ? costs.totalDollars*batches/costs.stages.extraction.runs:null;
  let ready=false;
  if (active && !task.running) {try {validate(state,active);ready=true;} catch { /* incomplete */ }}
  const nodes=getGraph(stores.graphStore).nodes;
  return { ...task, total:rows.length, done:rows.filter(r=>!r.uncoveredCount).length, tokens,batches,estimate,
    legacy:nodes.filter(n=>!n.provenance.some(p=>p.study)).length, files:stores.graphStore.readSources().length,
    count:active?new Set(active.image.nodes.map(n=>n.id)).size:0,ready,resume:!!active,stale:!!d&&!active,
    rollback:!!disk.previous(state.source,state.image) };
}
export function rebuildAction(action:string) {
  if (task.running) { if(action==='stop') task.stop=true; else return false; return true; }
  const state=input();
  if (action==='rollback') {
    const old=disk.previous(state.source,state.image);
    if (!old) return false;
    disk.install(old,state.source);disk.discard();task.message='已切换到上一版。';return true;
  }
  const d=disk.draft();
  if (action==='apply' && d) {
    validate(state,d);disk.install(d.image,state.source);disk.discard();task.message='重建完成。';return true;
  }
  if (!['start','resume'].includes(action) || !state.chats.length || !effectiveSettings().graph.enabled) return false;
  if(action==='resume' && d?.key!==state.key) return false;
  task.running=true;task.stop=false;task.message='正在独立提取，原知识库仍可查阅。';
  void run(state,action==='resume'?d!:fresh(state));return true;
}
