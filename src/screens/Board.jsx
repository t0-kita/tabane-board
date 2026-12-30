// ダッシュボード。対応が必要なこと → 出荷に間に合うか → 機械の状況 の順に見せる
import { act, showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { NOTE } from '../lib/env.js';
import { mt, nS, spec, nowOf, tone, away, PRES, shown } from '../lib/factory.js';
import { hm, mins, md, dueTxt, num, per, when, room } from '../lib/format.js';
import { todos, axisFrom } from '../lib/todos.js';
import { useApp, openDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Stat, Gauge, joinBr } from '../ui/bits.jsx';
import { SitePlace } from '../ui/SitePlace.jsx';

export default function Board() {
  const { st } = useApp();
  const fc = E.forecast(st),
    sh = E.shortages(st),
    S = st.sites
      .filter(s => !s.shippedAt || s.shippedOn === st.date)
      .map(s => ({ s, ...E.siteStatus(st, s, fc, sh) }))
      .sort((a, b) => !!a.s.shippedAt - !!b.s.shippedAt || E.dueAt(st, a.s) - E.dueAt(st, b.s));
  const open = S.filter(x => x.key !== 'shipped' && x.key !== 'empty'),
    T = todos(S);
  const title = T.length
    ? `対応が必要なことが${num(T.length)}件あります`
    : open.some(x => x.key === 'material')
      ? '発注した材料の入荷を待っています'
      : open.length
        ? 'すべての現場が出荷に間に合います'
        : S.length
          ? '出荷はすべて終わりました'
          : '加工の予定がありません';
  const txt = x =>
    ({
      shipped: `${hm(x.s.shippedAt || 0)}に出荷しました`,
      empty: '加工がまだありません',
      ready: '加工がそろいました',
      ok: <>{when(x.finish || 0)}に終わる<br /><span className="sub">{room(x.room)}</span></>,
      late: (
        <>
          <span className="bad">{mins(x.late || 0)}遅れ</span>
          <br />
          <span className="sub">{when(x.finish || 0)}に終わる</span>
        </>
      ),
      material: (
        <>
          <span className="bad">材料待ち</span>
          {x.miss?.length ? (
            <>
              <br />
              <span className="sub">
                {joinBr(
                  x.miss.map(y => (
                    <span key={`${y.dia}-${y.len}-${y.g}`}>
                      {mt(y)} {num(y.bars)}本不足（{y.got ? `発注中の材料から${num(y.got)}本${y.due ? `、${md(y.due)}に入荷予定` : '、入荷日は未定'}` : ''}
                      {y.got && y.left ? '。' : ''}
                      {y.left ? <span className="bad">{y.got ? 'あと' : ''}{num(y.left)}本が未発注</span> : null}）
                    </span>
                  )),
                )}
              </span>
            </>
          ) : null}
        </>
      ),
    })[x.key];
  const ax = axisFrom(Math.max(st.hours.close, ...open.flatMap(x => [E.dueAt(st, x.s), x.finish || 0])));
  const track = x => {
    if (x.key === 'shipped' || x.key === 'empty') return <span />;
    const u = ax.pos(E.dueAt(st, x.s)),
      d = x.key === 'ready' ? u : ax.pos(E.readyAt(st, x.s)),
      f = x.key === 'ready' ? 0 : x.key === 'material' || !x.finish ? null : ax.pos(x.finish),
      at = Math.min(u, 99.6);
    return (
      <div
        className="gt"
        role="img"
        aria-label={`${f == null ? '終わる時刻は未定' : x.key === 'ready' ? '加工済み' : when(x.finish) + 'に終わる見込み'}、出荷は${dueTxt(x.s)}、その${mins(E.prepOf(st, x.s))}前から準備`}
      >
        {ax.ticks.map((t, i) => (
          <s key={i} style={{ left: `${t.x}%` }} />
        ))}
        {f == null ? (
          <i className="material" style={{ left: 0, width: '100%' }} />
        ) : (
          <>
            <i className="run" style={{ left: 0, width: `${Math.min(d, f)}%` }} />
            {f > d ? <i className="stop" style={{ left: `${d}%`, width: `${f - d}%` }} /> : null}
          </>
        )}
        {x.key === 'ready' ? null : <i className="prep" style={{ left: `${d}%`, width: `${Math.max(0, u - d)}%` }} />}
        <u style={{ left: `${at}%` }} />
        <em className={u > 60 ? 'r' : ''} style={{ left: `${at}%` }}>
          {dueTxt(x.s)} 出荷
        </em>
      </div>
    );
  };
  const jobsOf = x => (
    <Details lazy summary={`詳しく（加工${x.jobs.length}件、${num(x.weight / 1000, 1)}t）`}>
      {() => (
        <>
          {x.s.shippedAt ? null : (
            <>
              <HaulRow s={x.s} />
              <SitePlace s={x.s} />
              <p>
                <button onClick={() => openDlg('site', { id: x.s.id })} aria-label={`${nS(x.s)}の出荷を変える`}>
                  出荷日や届け先を変える
                </button>{' '}
                {x.jobs.length ? (
                  <button aria-label={`${nS(x.s)}を分けて納める`} onClick={() => act.splitO(x.s.id)}>
                    分けて納める
                  </button>
                ) : null}
              </p>
            </>
          )}
          <div className="scroll">
            <CardTable>
              <tr>
                <th>部位</th>
                <th>加工</th>
                <th className="n">できた本数</th>
                <th>終わる見込み</th>
              </tr>
              {x.jobs.map(j => (
                <tr key={j.id}>
                  <td>{j.part}</td>
                  <td>{spec(j)}</td>
                  <td className="n">
                    {num(j.steps.at(-1).done)} / {num(j.count)}
                  </td>
                  <td>{E.jobDone(j) ? '完了' : fc[j.id] == null ? <span className="bad">材料待ち</span> : when(fc[j.id])}</td>
                </tr>
              ))}
            </CardTable>
          </div>
        </>
      )}
    </Details>
  );
  const tile = m => {
    const c = nowOf(m);
    return (
      <button key={m.id} className={`tile ${tone(m)}`} data-tour={`goM-${m.id}`} onClick={() => act.goM(m.id)}>
        <span className="tn">{m.name}</span>
        <Stat m={m} />
        <span className="tb">{c ? `あと${num(c.left)}本` : ''}</span>
        <span className="sub">{c ? c.j.part : '加工していません'}</span>
        {c ? (
          <span className="bar">
            <i style={{ width: `${c.ratio * 100}%` }} />
          </span>
        ) : null}
        <span className="sub">
          担当 {m.op}
          {['run', 'setup'].includes(m.status) && E.shareOf(st, m) > 1 ? '（掛け持ち中）' : ''}
          {away(m.op) ? <span className="bad">（{PRES[E.presence(st, m.op)]}）</span> : null}
        </span>
      </button>
    );
  };
  const todo = (x, i) => (
    <li key={x.t} className={x.ok ? 'ok' : ''}>
      <div>
        <b>{x.t}</b>
        <br />
        <span className="sub">{x.s}</span>
      </div>
      <button className={i ? '' : 'go'} data-tour={x.tour} onClick={x.do}>
        {x.b}
      </button>
    </li>
  );
  return (
    <>
      <h1>{title}</h1>
      {T.length ? (
        <>
          <ol className="todo">{T.slice(0, 3).map(todo)}</ol>
          {T.length > 3 ? (
            <details id="dTodo">
              <summary>ほかに{T.length - 3}件あります</summary>
              <ol className="todo">{T.slice(3).map(x => todo(x, 1))}</ol>
            </details>
          ) : null}
        </>
      ) : st.now >= st.hours.close || !open.length ? (
        <p className="row">
          <button className="go" onClick={() => act.nextDay()}>
            翌日に進む
          </button>
          <a href="#order">加工を登録する</a>
        </p>
      ) : null}
      <h2>出荷に間に合うか</h2>
      {S.length ? (
        <>
          <div className="key" style={{ margin: '0 0 8px' }}>
            <span>
              <i className="run" />
              加工が終わるまで
            </span>
            <span>
              <i className="stop" />
              出荷に遅れる分
            </span>
            {(st.prep > 0 || st.prepPer > 0) && <span><i className="prep" />結束と積み込み{st.prepPer ? '（束の数で変わる）' : `（${mins(st.prep)}）`}</span>}
            <span>
              <i className="material" />
              材料待ちで未定
            </span>
          </div>
          <div className="axr">
            <span />
            <div className="axis">
              <span style={{ left: 0, transform: 'none' }}>いま</span>
              {ax.ticks.map((t, i) => (
                <span key={i} style={{ left: `${t.x}%` }}>
                  {t.t}
                </span>
              ))}
            </div>
            <span />
          </div>
          {S.map(x => (
            <div className="site" key={x.s.id}>
              <div className="top">
                <div>
                  <h3>{nS(x.s)}</h3>
                  <span className="sub">{x.s.client ? E.partyOf(st, 'clients', x.s.client) : '出荷先は未定'}</span>
                  <div className="pr">
                    <div className="bar">
                      <i style={{ width: `${x.ratio * 100}%` }} />
                    </div>
                    <b>{Math.floor(x.ratio * 100 + 1e-6)}%</b>
                  </div>
                </div>
                {track(x)}
                <div className="st">
                  {txt(x)}
                  {x.s.shippedAt ? (
                    <>
                      <br />
                      <button className="lk" onClick={() => showPaper({ kind: 'note', id: x.s.id })} aria-label={`${nS(x.s)}の${NOTE}`}>
                        {NOTE}
                      </button>
                    </>
                  ) : (
                    <>
                      {x.key === 'ready' ? (
                        <>
                          <br />
                          <button
                            className="lk"
                            aria-label={`${nS(x.s)}を積み込む`}
                            data-tour={`loadO-${x.s.id}`}
                            onClick={() => act.loadO(x.s.id)}
                          >
                            積み込む
                          </button>
                        </>
                      ) : null}
                    </>
                  )}
                </div>
              </div>
              {jobsOf(x)}
            </div>
          ))}
        </>
      ) : (
        <p>現場がまだありません。</p>
      )}
      <h2>機械の状況</h2>
      <div className="tiles">{shown().map(tile)}</div>
    </>
  );
}

export function HaulRow({ s }) {
  const { st } = useApp();
  const R = E.runsOf(st, s.id);
  if (R.length)
    return R.map(r => {
      const c = E.runCheck(st, r, {}, []);
      return (
        <div key={r.id} className="haul">
          <span>
            <b>{hm(r.t)}発</b>　{c.truck?.name || ''}
            {r.driver ? `、${r.driver}さん` : ''}
            {r.sites.length > 1 ? <span className="sub">（相乗り）</span> : null}
          </span>
          <Gauge label="重さ" v={c.kg} />
          <Gauge label="広さ" v={c.area} />
        </div>
      );
    });
  const h = E.haulFor(st, s);
  if (!h) return null;
  const g = (t, v) => (
    <span className="hg">
      {t}
      <span className="bar">
        <i style={{ width: `${v * 100}%` }} />
      </span>
      <b>{per(v)}</b>
    </span>
  );
  return (
    <div className="haul">
      <span>
        <b>{h.truck.name}</b>
        {h.over ? '' : `で${h.trips}回`}
        {s.truck ? null : <span className="sub">（おすすめ）</span>}
      </span>
      {h.over ? (
        <span className="bad">荷台からはみ出します</span>
      ) : (
        <>
          {g(h.trips > 1 ? '1回の重さ' : '重さ', h.kg)}
          {g(h.trips > 1 ? '1回の広さ' : '広さ', h.area)}
        </>
      )}
    </div>
  );
}
