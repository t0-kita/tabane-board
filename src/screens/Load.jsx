// 積み込み：出荷できる現場を先に、まだの現場は進み具合だけ
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { nS } from '../lib/factory.js';
import { dueTxt, hm, lateTxt } from '../lib/format.js';
import { useApp } from '../store.js';
import { SitePlace } from '../ui/SitePlace.jsx';

export default function Load() {
  const { st } = useApp();
  const l = st.sites
      .filter(s => !s.shippedAt && st.jobs.some(j => j.siteId === s.id))
      .sort((a, b) => E.dueAt(st, a) - E.dueAt(st, b))
      .map(s => ({ s, ok: st.jobs.every(j => j.siteId !== s.id || E.jobDone(j)), l: E.loadState(st, s), r: E.runsOf(st, s.id) })),
    ok = l.filter(x => x.ok),
    no = l.filter(x => !x.ok);
  const info = (x, more) => (
    <div>
      <b>{nS(x.s)}</b>
      <br />
      <span className="sub">
        {dueTxt(x.s)} 出荷、{x.r.length ? x.r.map(r => `${hm(r.t)}発 ${E.byId(st.trucks, r.truck)?.name || ''}`).join('、') : '配車は未定'}
      </span>
      {lateTxt(x.s) && <div className="bad">{lateTxt(x.s)}</div>}
      <SitePlace s={x.s} quiet />
      {more}
    </div>
  );
  return (
    <>
      <h1>
        {ok.length ? `${ok.length}現場を積み込めます` : l.length ? '積み込める現場は、まだありません' : '出荷を待っている現場はありません'}
      </h1>
      {ok.length ? (
        <>
          <p>絵符を1束ずつ読んで、全部そろったら出荷します。</p>
          <ul className="ll">
            {ok.map((x, i) => (
              <li key={x.s.id}>
                {info(
                  x,
                  <div>
                    {x.l.units.length}束のうち{x.l.on.length}束を積みました
                  </div>,
                )}
                <button
                  className={i ? '' : 'go'}
                  aria-label={`${nS(x.s)}を積み込む`}
                  data-tour={`loadO-${x.s.id}`}
                  onClick={() => act.loadO(x.s.id)}
                >
                  {x.l.done ? '出荷する' : x.l.on.length ? '続きを積む' : '積み込む'}
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {no.length ? (
        <>
          <h2>加工が終わるのを待っている現場</h2>
          <ul className="ll">
            {no.map(x => (
              <li key={x.s.id}>
                {info(x, <div>加工 {Math.floor(E.siteStatus(st, x.s, {}, []).ratio * 100 + 1e-6)}%</div>)}
                <button aria-label={`${nS(x.s)}を分けて納める`} onClick={() => act.splitO(x.s.id)}>
                  分けて納める
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </>
  );
}
