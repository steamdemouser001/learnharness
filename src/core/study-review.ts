import type { ChatStore } from './ports.ts';
import { projectSessionEvidence, type SessionEvidenceEvent } from './session-evidence.ts';

export interface ReviewAttempt {
  chatId: string; messageId: string; title: string; question: string;
  result: 'miss' | 'unsure' | 'correct' | 'assisted' | 'unfinished'; at: number; due: number;
}

// No inferred grades. Collapse inherited answers by family + message, not text.
// An exact repeat can supersede the last attempt but not erase the historical record.
export function reviewQueue(chats: ChatStore, keyword = '', now = Date.now()) {
  const attempts = new Map<string, ReviewAttempt>();
  const key = keyword.toLowerCase();
  for (const chat of chats.listChats()) {
    if (chat.archived || !['teach','practice'].includes(chat.kind)) continue;
    const record = chats.getChat(chat.id);
    if (!record) continue;
    const events = projectSessionEvidence(record)?.events ?? [];
    const poses = new Map<string, SessionEvidenceEvent>();
    for (const e of events) {
      if (e.kind === 'question' || e.kind === 'problem') poses.set(`${e.messageIndex}:${e.partIndex}`, e);
      if (e.dismissed || !e.pose) continue;
      const result = e.kind === 'answer' ? (e.dontKnow ? 'unsure' : e.correct === true ? 'correct' : e.correct === false ? 'miss' : null)
        : e.kind === 'outcome' ? (e.outcome === 'solved' ? 'correct' : e.outcome === 'solvedWithHints' ? 'assisted'
          : e.outcome === 'movedOn' || e.outcome === 'surrendered' ? 'unfinished' : null) : null;
      if (!result) continue;
      const q = poses.get(`${e.pose.messageIndex}:${e.pose.partIndex}`);
      if (!q?.text || ![chat.title, q.text, q.context ?? ''].some(t => t.toLowerCase().includes(key))) continue;
      const at = e.atMs ?? Date.parse(chat.updatedAt);
      if (!Number.isFinite(at)) continue;
      const identity = `${chat.family ?? chat.id}:${e.messageId}`;
      if (!attempts.has(identity)) attempts.set(identity, { chatId: chat.id, title: chat.title, messageId: q.messageId,
        question: q.text, result, at, due: at });
    }
  }
  const latest = new Map<string, ReviewAttempt>();
  const streak = new Map<string, number>();
  for (const item of [...attempts.values()].sort((a,b) => a.at - b.at)) {
    const topic = item.question.trim();
    const n = item.result === 'correct' ? (streak.get(topic) ?? 0) + 1 : 0;
    streak.set(topic, n);
    item.due = item.at + (n ? Math.min(30, 2 ** Math.min(n, 5)) : 0) * 86400000;
    latest.set(topic, item);
  }
  return [...latest.values()].filter(item => item.due <= now).sort((a,b) =>
    Number(a.result === 'correct') - Number(b.result === 'correct') || a.due - b.due);
}
