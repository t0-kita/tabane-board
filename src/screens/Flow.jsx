// 見積から請求までの流れと、いまの数。何を管理するアプリかを、ここで一目で伝える
import { E } from '../lib/engine.js';
import { useApp } from '../store.js';

export function Flow() {
  const { st, view, tour } = useApp();
  if (view !== 'board' || tour) return null;
  const S = st.sites.filter(s => !s.shippedAt || s.shippedOn === st.date).filter(s => st.jobs.some(j => j.siteId === s.id)),
    J = st.jobs.filter(j => S.some(s => s.id === j.siteId)),
    sh = E.stockRows(st).filter(r => r.short > r.ordered).length,
    ub = E.unbilled(st).length,
    od = E.overdue(st).length,
    up = E.unpaid(st).length,
    qn = st.quotes.filter(q => q.state === 'open').length;
  const list = [
    ['quote', '見積', qn ? `${qn}件 返事待ち` : <>返事待ち<wbr />なし</>],
    ['order', '受注', `${S.length}現場`],
    ['stock', '材料', sh ? <span className="bad">{sh}種類<wbr />不足</span> : '不足なし'],
    ['machine', '加工', `${J.filter(E.jobDone).length}/${J.length}件`],
    ['cars', '出荷', `${S.filter(s => s.shippedAt).length}/${S.length}現場`],
    ['bills', '請求', od ? <span className="bad">{od}件 期限過ぎ</span> : ub ? `${ub}件 未請求` : up ? `${up}件 入金待ち` : '残りなし'],
  ];
  return (
    <div id="flow" className="w" role="navigation" aria-label="見積から請求までの、いまの進み">
      {list.map(([v, t, n]) => <a key={v} href={`#${v}`}><b>{t}</b><span>{n}</span></a>)}
    </div>
  );
}
