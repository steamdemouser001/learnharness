import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import type { LhMessage } from '../src/core/native-messages.ts';
import { coverageSlots } from '../src/core/coverage.ts';
import { reviewQueue } from '../src/core/study-review.ts';
import { buildSessionTree } from '../src/core/session-folders.ts';
import { cuedCheck, assistedPractice } from './helpers/session-query-fixtures.ts';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lh-history-test-'));
process.env.LH_DATA_DIR = root;
after(() => fs.rmSync(root, { recursive: true, force: true }));
const { changeChatHistory: change } = await import('../src/server/chat-history.ts');
const { deleteChatSession } = await import('../src/server/chat-deletion.ts');
const { stores } = await import('../src/server/stores.ts');
const { chatStore, graphStore, coverage } = stores;
const { readSavedChatsForEvidence } = await import('../src/store/chats.ts');
const { propagateFamily } = await import('../src/core/history-graph.ts');
const user = (id: string): LhMessage => ({ role: 'user', content: id, id, timestamp: 0 });
const reply = (id: string) => ({ role: 'assistant', content: [{ type: 'text', text: id }], id, timestamp: 1, stopReason: 'stop' } as LhMessage);
const fact = (chatId: string, messageId: string) => graphStore.appendNode({ id: messageId, name: messageId, aliases: [], statement: messageId, createdAt: new Date().toISOString(), provenance: [{ chatId, messageId }] });

test('branch copies only the prefix, independent anchors and coverage survive source purge', async () => {
  const { id } = chatStore.createChat('原会话');
  const messages = [user('u1'), reply('a1'), user('u2'), reply('a2')];
  chatStore.saveMessages(id, messages);
  fact(id, 'a1'); fact(id, 'a2');
  for (const slot of coverageSlots(messages).filter(s => s.tokens > 0)) coverage.append({ chatId: id, fp: slot.fp, tokens: slot.tokens, foldedAt: 'now' });
  const child = (await change(id, { action: 'branch', messageId: 'u2' }).json()).id;
  assert.equal(chatStore.getChat(child)?.messages.length, 2);
  assert.equal(coverage.read().filter(c => c.chatId === child).length, 1);
  assert.equal(graphStore.readNodes().length, 2);
  assert.equal(graphStore.readNodes()[0]?.provenance.length, 2);
  assert.equal((await deleteChatSession(id, 'purge')).ok, true);
  assert.equal(graphStore.readNodes().length, 1);
  assert.equal(graphStore.readNodes()[0]?.provenance[0]?.chatId, child);
  assert.equal(chatStore.getChat(child)?.messages[1]?.id, 'a1');
});

test('late extraction propagates, rewind refuses stale writes and restores knowledge without billing or history leakage', async () => {
  const { id } = chatStore.createChat('教学');
  chatStore.saveMessages(id, [user('a'), reply('b'), user('c'), reply('d')]);
  const peer = (await change(id, { action: 'branch', messageId: 'c' }).json()).id;
  fact(id, 'b'); fact(id, 'd');
  graphStore.appendChain({ id: 'arg_1', premises: ['b'], conclusion: 'd', createdAt: 'now', provenance: [{ chatId: id, messageId: 'b', evidence: ['b','d'] }] });
  propagateFamily(stores, chatStore.getChat(id)!);
  assert.ok(graphStore.readNodes().find(n => n.id === 'b')?.provenance.some(p => p.chatId === peer));
  assert.equal(change(id, { action: 'rewind', messageId: 'c', tail: 'stale' }).status, 409);
  assert.equal(change(id, { action: 'rewind', messageId: 'c', tail: 'd' }).status, 200);
  const current = chatStore.getChat(id)!;
  assert.equal(current.messages.length, 2);
  assert.equal(graphStore.readNodes().some(n => n.id === 'd'), false);
  assert.equal(graphStore.readChains().length, 0);
  assert.equal(change(id, { action: 'restore', revision: current.revisions![0]!.id }).status, 200);
  assert.equal(chatStore.getChat(id)?.messages.length, 4);
  assert.equal(graphStore.readChains().length, 1);
  assert.ok(graphStore.readNodes().some(n => n.id === 'd'));
  assert.equal(change(id, { action: 'archive' }).status, 200);
  const evidence = await Array.fromAsync(readSavedChatsForEvidence(100000, new AbortController().signal));
  assert.equal(evidence.some(c => c?.id === id), false);
  assert.equal(change(id, { action: 'unarchive' }).status, 200);
  assert.equal(chatStore.getChat(id)?.archived, false);
});

test('quiz and assisted practice evidence are distinguished, inheritance does not multiply attempts', async () => {
  const check = chatStore.createChat('检查');
  chatStore.saveMessages(check.id, cuedCheck.messages);
  const practice = chatStore.createChat('练习', 'practice');
  chatStore.saveMessages(practice.id, assistedPractice.messages);
  const branch = (await change(check.id, { action: 'branch' }).json()).id;
  assert.deepEqual(reviewQueue(chatStore).map(q => q.result), ['assisted', 'correct']);
  const tree = buildSessionTree(chatStore.listChats(), undefined, { query: '' });
  const ids = tree.flatMap(t => t.type === 'session' ? [t.session.id] : []);
  assert.equal(ids.indexOf(check.id) + 1, ids.indexOf(branch));
});

test('multiple rewinds can restore a nonadjacent version and its whole set of anchors', () => {
  const { id } = chatStore.createChat('回溯');
  chatStore.saveMessages(id, [user('start'), reply('before'), user('again'), reply('after')]);
  fact(id, 'before'); fact(id, 'after');
  assert.equal(change(id, { action: 'rewind', messageId: 'again' }).status, 200);
  const revision = chatStore.getChat(id)!.revisions![0]!.id;
  assert.equal(change(id, { action: 'rewind', messageId: 'start' }).status, 200);
  assert.equal(change(id, { action: 'restore', revision }).status, 200);
  assert.deepEqual(graphStore.readNodes().filter(n => n.provenance.some(p => p.chatId === id)).map(n => n.id), ['before','after']);
});

test('tree deletion refuses stale selection; archived descendants require explicit inclusion', async () => {
  const { id } = chatStore.createChat('树');
  const branch = (await change(id, { action: 'branch' }).json()).id;
  const leaf = (await change(branch, { action: 'branch' }).json()).id;
  change(leaf, { action: 'archive' });
  assert.equal((await deleteChatSession(id, 'purge', [branch])).ok, false);
  assert.ok(chatStore.getChat(id));
  assert.equal((await deleteChatSession(id, 'purge', [leaf, branch])).ok, true);
  for (const key of [id, branch, leaf]) assert.equal(chatStore.getChat(key), null);
});
