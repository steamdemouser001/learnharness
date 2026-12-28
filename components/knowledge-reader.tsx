'use client';

import { useMemo, useEffect, useRef, useState } from 'react';
import { RebuildPanel } from './graph-rebuild';
import Link from 'next/link';
import { propositionSessionHref, type ReviewAttempt, type GraphSnapshot } from '@/src/core';
import { ToolContentResponse } from '@/components/ai-elements/message';

import { discoverTopics } from './graph-topics';

const endpoint = '/api/graph/study-notes';
const button = 'rounded-lg border px-3 py-2 text-sm hover:bg-accent disabled:opacity-50';

export function KnowledgeReader({ graph, initialId, close, plan }: {
  graph: GraphSnapshot; initialId: string; close: () => void; plan?: (name: string) => void;
}) {
  const [manage, setManage] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const [notes, setNotes] = useState<Record<string, string> | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [query, setQuery] = useState('');
  const [review, setReview] = useState<ReviewAttempt[] | null>(null);
  const [topic, setTopic] = useState('');
  const topics = useMemo(() => {
    const map = new Map<string, string>();
    for (const group of discoverTopics(graph)) for (const id of group.members) map.set(id, group.label);
    for (const n of graph.propositions) {
      const label = n.provenance.find(p => p.study)?.study?.topic;
      if (label) map.set(n.id, label);
      else if (!map.has(n.id)) map.set(n.id, '其他知识');
    }
    return map;
  }, [graph]);
  async function toggleReview() {
    if (review) { setReview(null); return; }
    try {
      const response = await fetch('/api/graph/review', { cache: 'no-store' });
      if (!response.ok) throw Error();
      setReview(await response.json());
    } catch { setError('暂时无法读取复习记录'); }
  }
  const [source, setSource] = useState('');
  const [id, setId] = useState(initialId);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    const abort = new AbortController();
    fetch(endpoint, { signal: abort.signal, cache: 'no-store' }).then(r => {
      if (!r.ok) throw Error();
      return r.json();
    }).then(setNotes).catch(() => { if (!abort.signal.aborted) setError('批注加载失败，请重新打开。'); });
    return () => { abort.abort(); dialog.close(); };
  }, []);

  const key = query.trim().toLowerCase();
  const matches = graph.propositions.filter(n => (!topic || topics.get(n.id) === topic) && (!source || n.provenance.some(p => p.chatId === source)) &&
    (!key || [n.name, n.statement, topics.get(n.id) ?? '', ...n.provenance.flatMap(p => p.study ? [p.study.kind, p.study.explanation ?? ''] : []), ...n.aliases, notes?.[n.id] ?? ''].some(t => t.toLowerCase().includes(key))));
  const node = matches.find(n => n.id === id) ?? matches[0];
  const study = node?.provenance.find(p => p.study)?.study;
  const previous = node && notes?.[node.id] || '';
  const editing = draft !== null;
  const leave = () => !saving && (!editing || draft === previous || window.confirm('放弃未保存的批注？'));
  const sources = { ...graph.sessions, ...graph.fileSources };
  const byId = new Map(graph.propositions.map(n => [n.id, n.name]));
  const related = node && !hidden ? graph.chains.filter(c => c.conclusion === node.id || c.premises.includes(node.id)) : [];
  function select(target: string) {
    setId(target);
    modal.current?.querySelector('article')?.scrollTo(0, 0);
  }
  async function save() {
    if (!node || draft === null || !notes) return;
    if (editingId !== node.id) { setError('该知识点已变更，请复制草稿后重新打开。'); return; }
    setSaving(true);
    try {
      const response = await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: node.id, previous, note: draft }) });
      if (response.status === 409) { setError('批注已在别处修改。请复制草稿后重新打开。'); return; }
      if (!response.ok) throw Error();
      setNotes({ ...notes, [node.id]: draft });
      setDraft(null); setError('');
    } catch { setError('未保存，请保留草稿后重试。'); }
    finally { setSaving(false); }
  }
  function reference(target: string) {
    return <button key={target} disabled={editing || node?.id === target} className="text-left hover:underline disabled:font-medium disabled:text-foreground" onClick={() => { setTopic(''); setQuery(''); setSource(''); select(target); }}>{byId.get(target) ?? '未知'}</button>;
  }
  return <dialog ref={modal} aria-label="知识速查" className="lh-no-drag m-auto h-[78vh] w-[92vw] max-w-5xl overflow-hidden rounded-2xl border bg-card text-foreground shadow-xl backdrop:bg-black/50"
    onCancel={e => { e.preventDefault(); if (leave()) close(); }}>
    <div className="flex h-full flex-col text-sm">
      <header className="flex items-center gap-4 border-b px-5 py-3">
        <strong>知识速查</strong><span className="mr-auto text-xs text-muted-foreground">{matches.length} 个知识点 · 来自自动提取</span>
        <button className={button} disabled={editing} onClick={()=>setManage(!manage)}>{manage?'返回速查':'重建知识库'}</button>
        <button className={button} disabled={editing || manage} onClick={toggleReview}>{review ? '返回知识点' : '错题与复习'}</button>
        <button className={button} onClick={() => { if (leave()) close(); }}>关闭</button>
      </header>
      {manage ? <RebuildPanel/> : review ? <div className="overflow-y-auto px-6 py-4">
        <p className="mb-4 text-muted-foreground">优先复习答错、跳过求解或需要提示的题目。答对后间隔 2 至 30 天再回顾，最多显示 100 条。</p>
        {review.length === 0 && <p>暂时没有到期题目。完成测验或练习后会自动更新。</p>}
        {review.map(item => <section className="space-y-3 border-t py-4" key={`${item.chatId}:${item.messageId}:${item.question}`}>
          <p className="text-xs text-muted-foreground">{{miss:'答错', unsure:'不确定', correct:'到期回顾', assisted:'提示后完成', unfinished:'未独立完成'}[item.result]} · {item.title} · {new Date(item.at).toLocaleDateString()}</p>
          <ToolContentResponse mode="static">{item.question}</ToolContentResponse>
          <div className="flex items-center gap-4">{plan && <button className={button} onClick={() => { plan(item.question); close(); }}>让 AI 带我重练</button>}
          <Link className="hover:underline" href={`/chat/${encodeURIComponent(item.chatId)}#message-${encodeURIComponent(item.messageId)}`}>查看原题 ↗</Link></div>
        </section>)}
      </div> : <div className="grid min-h-0 flex-1 grid-cols-[minmax(10rem,32%)_1fr]">
        <aside className="flex min-h-0 flex-col gap-2 border-r p-3">
          <input className="rounded-lg border p-2" placeholder="搜索名称、内容或批注" disabled={editing} value={query} onChange={e => { setQuery(e.target.value); select(''); }} />
          <select aria-label="筛选来源" disabled={editing} className="min-w-0 rounded-lg border bg-card p-2" value={source} onChange={e => { setSource(e.target.value); select(''); }}>
            <option value="">所有会话与文件</option>
            {Object.entries(sources).map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
          <select aria-label="筛选主题" className="min-w-0 rounded-lg border bg-card p-2" disabled={editing} value={topic} onChange={e => { setTopic(e.target.value); select(''); }}>
            <option value="">全部主题</option>
            {[...new Set(topics.values())].sort().map(t => <option key={t}>{t}</option>)}
          </select>
          <div className="overflow-y-auto">{matches.map(n => <button key={n.id} disabled={editing} aria-current={node?.id === n.id} onClick={() => select(n.id)} className="block w-full rounded-lg px-3 py-2.5 text-left break-words hover:bg-muted aria-current:bg-accent">{n.name}</button>)}</div>
        </aside>
        <article key={node?.id} className="min-w-0 space-y-5 overflow-y-auto p-6 break-words [&_.lh-prose]:h-auto">
          {error && <p role="alert" className="text-destructive">{error}</p>}
          {!node ? <p>没有匹配的知识点，试试其他关键词或来源。</p> : <>
            <p className="text-xs text-muted-foreground">{topics.get(node.id)} {study?.kind && ` / ${study.kind}`}</p>
            <ToolContentResponse mode="static" className="text-lg font-semibold">{hidden && study?.recall ? study.recall : node.name}</ToolContentResponse>
            <div className="flex flex-wrap gap-2">
              {plan && <button className="rounded-lg bg-primary px-4 py-2 text-primary-foreground" disabled={editing} onClick={() => { plan(node.name); close(); }}>让 AI 安排复习</button>}
              <button className={button} disabled={editing} onClick={() => setHidden(!hidden)}>{hidden ? '查看答案' : '隐藏答案自测'}</button>
            </div>
            {hidden ? <p>试着用自己的话解释它，举一个例子，再核对答案。</p> : <>
              <ToolContentResponse mode="static">{node.statement}</ToolContentResponse>
              {study?.explanation && <ToolContentResponse mode="static">{study.explanation}</ToolContentResponse>}
              <section className="space-y-2 rounded-xl bg-muted/50 p-4">
                <div className="flex items-center justify-between"><strong>我的批注</strong>{!editing && <button disabled={!notes} onClick={() => { setEditingId(node.id); setDraft(previous); }} className="hover:underline">编辑</button>}</div>
                {draft !== null ? <>
                  <textarea aria-label="我的批注" disabled={saving} className="w-full rounded-lg border bg-background p-3" rows={5} maxLength={2000} value={draft} onChange={e => setDraft(e.target.value)} />
                  <button className={button} disabled={saving} onClick={save}>保存</button> <button className={button} disabled={saving} onClick={() => { setDraft(null); setError(''); }}>取消</button>
                </> : <p className="whitespace-pre-wrap text-muted-foreground">{previous || '可写下疑惑或纠正。开启图谱工具后，AI 细读此点时能看到批注。'}</p>}
              </section>
              {related.length > 0 && <section className="space-y-2"><strong>推理关系</strong>{related.map(c => <div key={c.id} className="text-muted-foreground">{c.premises.map((p,i) => <span key={p}>{i > 0 && ' + '}{reference(p)}</span>)} → {reference(c.conclusion)}</div>)}</section>}
              {topics.get(node.id) !== '其他知识' && <details><summary className="cursor-pointer">同主题梳理 · {topics.get(node.id)}</summary>
                {graph.propositions.filter(p => p.id !== node.id && topics.get(p.id) === topics.get(node.id)).map(p => <div key={p.id} className="mt-3 space-y-1 border-l-2 pl-3">
                  {reference(p.id)}<ToolContentResponse mode="static">{p.statement}</ToolContentResponse>
                </div>)}
              </details>}
              <section className="space-y-2"><strong>来源</strong>{(graph.nodeSessions[node.id] ?? []).map(s => graph.fileSources[s] ? <p key={s}>{sources[s]}</p> : <Link key={s} className="block hover:underline" onClick={e => { if (!leave()) e.preventDefault(); }} href={propositionSessionHref(node, s)}>{sources[s] ?? s} ↗</Link>)}{!graph.nodeSessions[node.id]?.length && <p>暂无可跳转来源</p>}</section>
            </>}
          </>}
        </article>
      </div>}
    </div>
  </dialog>;
}
