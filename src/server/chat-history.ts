import { randomUUID } from 'node:crypto';
import type { ChatRecord, PlanTree, SavedChatRecord } from '../core/contracts.ts';
import { historyGraph, inheritGraph, restoreGraph, rewindGraph, writeHistoryGraph, type HistoryGraph } from '../core/history-graph.ts';
import { closeLiveAcpSession } from '../agent/antigravity/acp-agent.ts';
import { isChatExtractionRunning, clearExtractionError } from '../agent/subagents/extraction.ts';
import { runningWorkBlocker } from './chat-deletion.ts';
import { chatDeletionReserved } from './chat-deletion-reservation.ts';
import { compactionInFlight } from './compaction.ts';
import { discardChatDeliveries } from './jobs.ts';
import { sideChats } from './side-chat.ts';
import { clearTurnFailure } from './turn-runs.ts';
import { stores } from './stores.ts';

interface Revision {
  messages: ChatRecord['messages'];
  tree?: PlanTree;
  imageSnapshots?: ChatRecord['imageSnapshots'];
  sideChats?: ChatRecord['sideChats'];
  delta: HistoryGraph;
}

function planAt(messages: ChatRecord['messages']): PlanTree | undefined {
  for (const item of messages.slice().reverse()) {
    if (item.role !== 'custom' || item.customType !== 'plan-block') continue;
    const block = (item.details as { block?: PlanTree })?.block;
    if (block?.nodes && block.edges) return { nodes: block.nodes.map(({ id, title }) => ({ id, title })), edges: block.edges, version: 1 };
  }
}

function fail(error: string, status = 409) { return Response.json({ error }, { status }); }

// No awaits: validation, snapshot and replacement share the same event-loop turn.
export function changeChatHistory(id: string, input: { action?: unknown; messageId?: unknown; revision?: unknown; tail?: unknown } | null) {
  const current = stores.chatStore.getChat(id);
  if (!current || current.id !== id) return fail('会话不存在', 404);
  if (chatDeletionReserved(id) || current.ancestors?.some(chatDeletionReserved)) return fail('会话正在删除');
  const action = input?.action;
  if (action === 'archiveTree') {
    const rows = stores.chatStore.listChats().filter(c => c.id === id || c.ancestors?.includes(id));
    if (rows.some(c => chatDeletionReserved(c.id))) return fail('会话正在删除');
    for (const row of rows) stores.chatHistory.archive(row.id, true);
    return Response.json({ id });
  }
  if (action === 'archive' || action === 'unarchive') {
    stores.chatHistory.archive(id, action === 'archive');
    return Response.json({ id });
  }
  if (action !== 'branch' && action !== 'rewind' && action !== 'restore') return fail('无效操作', 400);
  if (current.kind && current.kind !== 'teach' && current.kind !== 'practice') return fail('插件会话不支持历史修改');
  const family = current.family ?? id;
  if (runningWorkBlocker(id) || compactionInFlight(id) || isChatExtractionRunning(id) ||
    (current.family && stores.chatStore.listChats().some(c => c.family === family && isChatExtractionRunning(c.id))))
    return fail('请先停止生成，等待后台任务或知识提取完成后重试。');
  if (input?.tail !== undefined && (current.messages.at(-1)?.id ?? null) !== input.tail) return fail('会话已变化，请刷新后重试。');
  const target = input?.messageId;
  const index = target === undefined ? current.messages.length : current.messages.findIndex(m => m.id === target && m.role === 'user');
  if (index < 0 || (action === 'rewind' && target === undefined)) return fail('找不到对应的用户消息', 400);
  const now = new Date().toISOString();
  const messages = current.messages.slice(0, index);
  const tree = index === current.messages.length ? current.tree : planAt(messages);
  const before = historyGraph(stores);
  if (action === 'branch') {
    const newId = `chat_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
    const branch: SavedChatRecord = { id: newId, family, ancestors: [id, ...(current.ancestors ?? [])], forkPoint: messages.at(-1)?.id,
      title: `${current.title} · 分支`, createdAt: now, updatedAt: now, kind: current.kind, settings: current.settings,
      messages, tree, imageSnapshots: current.imageSnapshots };
    const after = inheritGraph(before, id, branch);
    const organization = stores.sourceOrganizationStore.read();
    const folderId = organization.placements[id]?.folderId;
    if (!current.family) stores.chatHistory.markFamily(id, family);
    try {
      writeHistoryGraph(stores, before, after);
      stores.chatHistory.save(branch);
    } catch (e) { writeHistoryGraph(stores, after, before); throw e; }
    if (folderId) {
      try {
        organization.placements[newId] = { folderId };
        stores.sourceOrganizationStore.write(organization);
      } catch (error) { console.warn('Branch created outside the source folder', error); }
    }
    return Response.json({ id: newId });
  }
  let restored: Revision | undefined;
  if (action === 'restore') {
    const choice = current.revisions?.find(r => r.id === input?.revision);
    if (!choice) return fail('该版本不存在', 404);
    restored = stores.chatHistory.read(id, choice.id) as Revision | undefined;
    if (!restored) return fail('版本文件不可用');
  }
  const revision = { id: randomUUID(), at: now, count: current.messages.length };
  // Whitelist conversation state. Never reuse provider continuation handles or rewind billing.
  const next: SavedChatRecord = { id, title: current.title, kind: current.kind, settings: current.settings,
    createdAt: current.createdAt, updatedAt: now, archived: current.archived, family: current.family,
    ancestors: current.ancestors, forkPoint: current.forkPoint, turns: current.turns, extractions: current.extractions,
    messages: restored?.messages ?? messages, tree: restored ? restored.tree : tree,
    imageSnapshots: restored?.imageSnapshots ?? current.imageSnapshots, sideChats: restored?.sideChats,
    revisions: [revision, ...(current.revisions ?? [])] };
  const { active } = rewindGraph(before, current, next);
  // Each snapshot stands alone even when several rewinds are restored out of order.
  const own = <T extends HistoryGraph['nodes'][number] | HistoryGraph['chains'][number]>(rows: T[]) =>
    rows.flatMap(row => {
      const provenance = row.provenance.filter(p => p.chatId === id && p.messageId);
      return provenance.length ? [{ ...row, provenance }] : [];
    });
  const delta = { nodes: own(before.nodes), chains: own(before.chains), coverage: before.coverage.filter(c => c.chatId === id) };
  let after = restored ? restoreGraph(active, restored.delta) : active;
  if (restored && current.family) {
    for (const summary of stores.chatStore.listChats()) {
      if (summary.family === current.family && summary.id !== id) after = inheritGraph(after, summary.id, next);
    }
  }
  const snapshot: Revision = { messages: current.messages, tree: current.tree, sideChats: current.sideChats,
    imageSnapshots: current.imageSnapshots, delta };
  stores.chatHistory.snapshot(id, revision.id, snapshot);
  try {
    writeHistoryGraph(stores, before, after);
    stores.chatHistory.save(next);
  } catch (e) { writeHistoryGraph(stores, after, before); throw e; }
  void closeLiveAcpSession(id);
  sideChats.stopAll(id);
  discardChatDeliveries(id);
  clearTurnFailure(id);
  clearExtractionError(id);
  return Response.json({ id });
}
