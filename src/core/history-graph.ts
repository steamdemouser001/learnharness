import type { ChatRecord, GraphNode, GraphChain, CoverageEntry, ProvenancePoint } from './contracts.ts';
import type { GraphLedgers, GraphWriteDeps } from './graph.ts';
import { coverageSlots } from './coverage.ts';

export type HistoryGraph = { nodes: GraphNode[]; chains: GraphChain[]; coverage: CoverageEntry[] };
export function historyGraph({ graphStore, coverage }: GraphLedgers): HistoryGraph {
  return { nodes: graphStore.readNodes(), chains: graphStore.readChains(), coverage: coverage.read() };
}
export function writeHistoryGraph(deps: GraphLedgers, before: HistoryGraph, after: HistoryGraph) {
  const changes: Partial<Pick<HistoryGraph,'nodes'|'chains'>> = {};
  if (JSON.stringify(before.nodes) !== JSON.stringify(after.nodes)) changes.nodes = after.nodes;
  if (JSON.stringify(before.chains) !== JSON.stringify(after.chains)) changes.chains = after.chains;
  if (Object.keys(changes).length) deps.graphStore.rewriteLedgers(changes);
  if (JSON.stringify(before.coverage) !== JSON.stringify(after.coverage)) deps.coverage.rewrite(after.coverage);
}

function matches(p: ProvenancePoint, ids: Set<string>) {
  return p.evidence?.length ? p.evidence.every(id => ids.has(id)) : ids.has(p.messageId);
}

// Persist independent jump targets on the SAME assertion, not fresh knowledge events.
// A message's stable identity is its branch family + native ID, not its prose.
export function inheritGraph(g: HistoryGraph, source: string, target: ChatRecord): HistoryGraph {
  const ids = new Set(target.messages.map(m => m.id));
  const fps = new Set(coverageSlots(target.messages).map(s => s.fp));
  const copy = <T extends GraphNode | GraphChain>(row: T): T => {
    const extra = row.provenance.filter(p => p.chatId === source && matches(p, ids) &&
      !row.provenance.some(q => q.chatId === target.id && q.messageId === p.messageId));
    return !extra.length ? row : { ...row, provenance: [...row.provenance, ...extra.map(p => ({ ...p, chatId: target.id }))] };
  };
  const covered = new Set(g.coverage.filter(c => c.chatId === target.id).map(c => c.fp));
  const extra = g.coverage.filter(c => c.chatId === source && fps.has(c.fp) && !covered.has(c.fp));
  return { nodes: g.nodes.map(copy), chains: g.chains.map(copy), coverage: [...g.coverage, ...extra.map(c => ({ ...c, chatId: target.id }))] };
}

export function propagateFamily(deps: GraphWriteDeps, source: ChatRecord) {
  if (!source.family) return;
  const before = historyGraph(deps);
  let after = before;
  for (const row of deps.chatStore.listChats()) {
    if (row.family !== source.family || row.id === source.id) continue;
    const peer = deps.chatStore.getChat(row.id);
    if (peer) after = inheritGraph(after, source.id, peer);
  }
  writeHistoryGraph(deps, before, after);
}

// Split off only the removed contribution. Unanchored legacy facts stay live.
export function rewindGraph(g: HistoryGraph, current: ChatRecord, next: ChatRecord) {
  const ids = new Set(next.messages.map(m => m.id));
  const fps = new Set(coverageSlots(next.messages).map(s => s.fp));
  const removed = (p: ProvenancePoint) => p.chatId === current.id && !!p.messageId && !matches(p, ids);
  const delta: HistoryGraph = { nodes: [], chains: [], coverage: [] };
  const touched = new Set(g.nodes.filter(n => n.provenance.some(removed)).map(n => n.id));
  const live = new Set(g.nodes.filter(n => !touched.has(n.id) || n.provenance.some(p => !removed(p))).map(n => n.id));
  const seen = new Set<string>();
  const nodes: GraphNode[] = [];
  for (const row of g.nodes) {
    const first = !seen.has(row.id); seen.add(row.id);
    const lost = row.provenance.filter(removed);
    if (lost.length || !live.has(row.id)) delta.nodes.push({ ...row, provenance: lost });
    if (!live.has(row.id)) continue;
    if (!lost.length) { nodes.push(row); continue; }
    const provenance = row.provenance.filter(p => !removed(p));
    if (provenance.length || first) nodes.push({ ...row, provenance, aliases: provenance.length ? row.aliases : [] });
  }
  const chains: GraphChain[] = [];
  for (const row of g.chains) {
    const orphan = [row.conclusion, ...row.premises].some(id => touched.has(id) && !live.has(id));
    const lost = row.provenance.filter(p => orphan || removed(p));
    if (!lost.length) { chains.push(row); continue; }
    delta.chains.push({ ...row, provenance: lost });
    if (lost.length < row.provenance.length) chains.push({ ...row, provenance: row.provenance.filter(p => !removed(p)) });
  }
  const coverage = g.coverage.filter(c => {
    if (c.chatId !== current.id || fps.has(c.fp)) return true;
    delta.coverage.push(c); return false;
  });
  return { active: { nodes, chains, coverage }, delta };
}

export function restoreGraph(g: HistoryGraph, delta: HistoryGraph): HistoryGraph {
  const merge = <T extends GraphNode | GraphChain | CoverageEntry>(rows: T[], extra: T[]) => {
    const known = new Set(rows.map(r => JSON.stringify(r)));
    return rows.concat(extra.filter(r => !known.has(JSON.stringify(r))));
  };
  // A shared line may still be present through a different branch. Restore just
  // the missing points instead of creating another alias or duplicate assertion.
  const restoreRows = <T extends GraphNode | GraphChain>(rows: T[], additions: T[]) => {
    const result = rows.slice();
    for (const item of additions) {
      const index = result.findIndex(r => r.id === item.id && r.createdAt === item.createdAt &&
        (!('statement' in r) || ('statement' in item && r.statement === item.statement)));
      if (index < 0) { result.push(item); continue; }
      const existing = result[index]!;
      const missing = item.provenance.filter(p => !existing.provenance.some(q => p.chatId === q.chatId && p.messageId === q.messageId));
      if (missing.length) result[index] = { ...existing, provenance: [...existing.provenance, ...missing],
        ...('aliases' in existing && 'aliases' in item ? { aliases: [...new Set([...existing.aliases, ...item.aliases])] } : {}) };
    }
    return result;
  };
  const nodes = restoreRows(g.nodes, delta.nodes);
  const live = new Set(nodes.map(n => n.id));
  return { nodes, chains: restoreRows(g.chains, delta.chains.filter(c => [c.conclusion, ...c.premises].every(id => live.has(id)))), coverage: merge(g.coverage, delta.coverage) };
}
