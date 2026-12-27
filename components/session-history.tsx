'use client';
import { useState } from 'react';
import type { ChatListItem } from '@/src/core';
import { clearOpeningPrompt } from './opening-prompt';

const draftKey = (id: string) => `lh:history-draft:${id}`;
export function takeHistoryDraft(id: string) {
  try {
    const draft = globalThis.sessionStorage?.getItem(draftKey(id));
    if (draft) globalThis.sessionStorage.removeItem(draftKey(id));
    return draft;
  } catch { return null; }
}

async function change(id: string, action: 'branch' | 'archiveTree' | 'archive' | 'unarchive' | 'restore' | 'rewind',
  options: { messageId?: string; tail?: string | null; revision?: string } = {}, draft?: string) {
  const res = await fetch(`/api/chats/${encodeURIComponent(id)}/history`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...options }),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body?.id) throw Error(body?.error ?? '操作失败，请刷新后重试。');
  if (action === 'archive' || action === 'archiveTree' || action === 'unarchive') return;
  clearOpeningPrompt(body.id);
  if (draft) {
    try { sessionStorage.setItem(draftKey(body.id), draft); }
    catch { window.alert('已保存版本，但无法自动回填超长草稿，请从历史版本复制。'); }
  }
  // Drop all client-side transcript, plan, answer and stream state together.
  window.location.assign(`/chat/${encodeURIComponent(body.id)}`);
}

export function MessageHistory({ id, messageId, tail, text, hasImages, getDraft }: {
  id: string; messageId: string; tail: string | null; text: string; hasImages: boolean; getDraft: () => string;
}) {
  const [pending, setPending] = useState(false);
  async function run(branch: boolean) {
    const draft = getDraft();
    const warning = branch ? '从发送这条消息之前创建独立分支？原会话不会改变。' : '撤回这条消息及之后的全部对话？当前版本会保存，可在侧栏右键恢复。';
    if (!window.confirm(warning + (hasImages ? '\n仅回填文字，图片请重新附加。' : '') + (draft ? '\n输入框草稿也将一并保留。' : ''))) return;
    setPending(true);
    try { await change(id, branch ? 'branch' : 'rewind', { messageId, tail }, [text, draft].filter(Boolean).join('\n')); }
    catch (e) { window.alert((e as Error).message); setPending(false); }
  }
  return <span className="ml-auto flex gap-3 text-[11px] font-normal normal-case tracking-normal text-muted-foreground">
    <button disabled={pending} onClick={() => void run(false)} className="hover:text-foreground">撤回并编辑</button>
    <button disabled={pending} onClick={() => void run(true)} className="hover:text-foreground">从此分支</button>
  </span>;
}

export function SessionHistoryMenu({ chat, close, hasChildren }: { chat: ChatListItem; hasChildren: boolean; close: () => void }) {
  const style = 'rounded-lg px-2.5 py-1.5 text-left hover:bg-accent';
  const native = chat.kind === 'teach' || chat.kind === 'practice';
  const run = (action: 'archiveTree' | 'archive' | 'unarchive' | 'branch' | 'restore', revision?: string) => {
    if (action === 'restore' && !window.confirm('切换到此历史版本？当前版本也会保留。未发送的草稿请先复制。')) return;
    close();
    void change(chat.id, action, { revision }).catch(e => window.alert(e.message));
  };
  return <>
    <button className={style} onClick={() => run(chat.archived ? 'unarchive' : 'archive')}>{chat.archived ? '取消归档' : '归档会话'}</button>
    {hasChildren && !chat.archived && <button className={style} onClick={() => { if (window.confirm('归档此会话与全部后代分支？知识和对话均会保留。')) run('archiveTree'); }}>归档整个分支树</button>}
    {native && <button className={style} onClick={() => run('branch')}>创建独立分支</button>}
    {!!chat.revisions?.length && <details className="px-2.5 py-1.5">
      <summary className="cursor-pointer">恢复历史版本 · {chat.revisions.length}</summary>
      <div className="mt-1 flex max-h-44 flex-col overflow-auto">{chat.revisions.map(r => <button key={r.id} className={style} onClick={() => run('restore', r.id)}>{new Date(r.at).toLocaleString()} · {r.count} 条记录</button>)}</div>
    </details>}
  </>;
}
