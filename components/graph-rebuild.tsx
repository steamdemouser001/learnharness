'use client';
import {useEffect,useState} from 'react';

type Status={running:boolean;stop:boolean;message:string;total:number;done:number;tokens:number;batches:number;estimate:number|null;legacy:number;files:number;count:number;ready:boolean;resume:boolean;stale:boolean;rollback:boolean};
const endpoint='/api/graph/rebuild';
const button='rounded-lg border px-3 py-2 hover:bg-accent disabled:opacity-50';
export function RebuildPanel() {
  const [status,set]=useState<Status>();
  const [error,fail]=useState('');
  const [busy,wait]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    async function refresh(){
      try {
        const r=await fetch(endpoint,{cache:'no-store',signal:controller.signal});
        if(!r.ok) throw Error();
        set(await r.json());
      } catch {if(!controller.signal.aborted) fail('无法读取重建状态。');}
    }
    void refresh(); const timer=setInterval(refresh,4000);
    return ()=>{clearInterval(timer);controller.abort();};
  },[]);
  async function act(action:string,question?:string){
    if(question && !window.confirm(question)) return;
    wait(true);fail('');
    try {
      const r=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/json','X-LH-Rebuild':'1'},body:JSON.stringify({action})});
      if(!r.ok) throw Error();
      if(action==='apply'||action==='rollback'){window.location.reload();return;}
      set(await (await fetch(endpoint,{cache:'no-store'})).json());
    } catch {fail('操作未完成，请确认已开启图谱、来源未变化并刷新状态。');} finally {wait(false);}
  }
  const s=status;
  return <section className="mx-auto w-full max-w-2xl space-y-5 overflow-auto p-8 leading-relaxed">
    <h2 className="text-xl font-semibold">重建知识库</h2>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {!s? '读取中…':<>
      <p>旧版知识点 {s.legacy} 个 · 教学会话 {s.total} 个（含归档） · 保留导入资料 {s.files} 份</p>
      <p>从头提取教学内容，合并重复知识，补充主题、自测与讲解。保留批注及其知识点。文件只保留已有提取结果，如需更新请重新导入。练习记录单独用于复习，不作为正确知识写入。</p>
      <div className="rounded-xl bg-muted/50 p-4">
        <p>已覆盖 {s.done} / {s.total} 个会话 · 新库 {s.count} 个知识点</p>
        <progress className="my-2 w-full" max={s.total||1} value={s.done}/>
        <p>剩余教学原文约 {s.tokens.toLocaleString()} tokens · {s.batches} 批（断流自动重试一次）</p>
        <p>{s.estimate?`按历史批均费用粗估 $${s.estimate.toFixed(2)}，实际用量可能不同。`:'暂无可靠计价，调用模型可能产生费用。'}</p>
      </div>
      <p role="status">{s.stale?'原始数据已变化，不能沿用旧进度。':s.message || '可关闭此面板，请保持应用运行，期间不要修改会话或图谱。'}</p>
      <fieldset disabled={busy} className="flex flex-wrap gap-2">
        {s.running?<button className={button} disabled={s.stop} onClick={()=>act('stop')}>{s.stop?'正在暂停…':'暂停重建'}</button>:<>
          {s.ready?<button className={button} onClick={()=>act('apply','替换当前知识库并刷新？修改数据前可回滚。')}>应用新知识库</button>:
          s.resume && <button className={button} onClick={()=>act('resume','继续调用模型处理剩余内容？')}>继续重建</button>}
          <button className={button} disabled={!s.total} onClick={()=>act('start','将教学会话发送到已配置的提取模型，可能产生费用。将清除上次未应用的进度，原知识库不变。继续？')}>{s.resume?'从头开始':'完整重建知识库'}</button>
          {s.rollback && <button className={button} onClick={()=>act('rollback','切换至上一个知识库版本并刷新？')}>回滚到上一版</button>}
        </>}
      </fieldset>
    </>}
  </section>;
}
