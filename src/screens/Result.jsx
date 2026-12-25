// 日ごとの実績
import { Fragment } from 'react';
import { csv } from '../csv.js';
import { E } from '../lib/engine.js';
import { mc, opList, shown, LABEL, rate } from '../lib/factory.js';
import { num, md, youbi, mins, hm } from '../lib/format.js';
import { useApp, set } from '../store.js';

export default function Result() {
  const { st, rday } = useApp();
  const past = st.days.find(d => d.date === rday),
    D = past ? rday : st.date,
    work = past ? past.work : E.dayWork(st),
    now = past ? past.end : st.now,
    tm = E.totals(st, 'machineId', D),
    to = E.totals(st, 'op', D),
    z = { n: 0, kg: 0, tags: 0 },
    isM = id => mc(id) && mc(id).kind !== 'hand',
    tags = [...tm].reduce((a, [id, t]) => a + (isM(id) ? t.tags : 0), 0),
    done = st.jobs.filter(j => E.jobDone(j) && j.doneOn === D);
  const hrs = Object.entries(work).reduce((a, [id, w]) => a + (isM(id) ? w.run + w.setup + (w.check || 0) : 0), 0) / 3600;
  const max = Math.max(1, ...[...tm.values(), ...to.values()].map(t => t.kg));
  const tbl = (head, rows) => (
    <table>
      <tbody>
        <tr>
          <th>{head}</th>
          <th className="n">絵符</th>
          <th className="n">本数</th>
          <th style={{ width: '44%' }}>重さ</th>
        </tr>
        {rows.map(([n, t]) => (
          <tr key={n}>
            <td>
              <b>{n}</b>
            </td>
            <td className="n">{t.tags}枚</td>
            <td className="n">{num(t.n)}</td>
            <td>
              {num(t.kg)}kg
              <div className="bar" style={{ height: 8 }}>
                <i style={{ width: `${(t.kg / max) * 100}%` }} />
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  const err = [
    ...st.errors.filter(e => e.d === D),
    ...st.machines.filter(m => m.stop && !past).map(m => ({ machineId: m.id, reason: m.stop.reason, t0: m.stop.since, t1: null })),
  ].sort((a, b) => b.t0 - a.t0);
  const from = Math.min(st.hours.open, ...st.machines.flatMap(m => m.log.slice(0, 1).map(l => l.t0))),
    span = Math.max(Math.min(st.hours.close, 18 * 3600), Math.ceil(st.now / 3600) * 3600, from + 4 * 3600) - from,
    pc = t => ((t - from) / span) * 100,
    ticks = [];
  for (let h = Math.floor(from / 3600) + 1; h * 3600 < from + span; h += span > 14 * 3600 ? 3 : 2) ticks.push(h);
  return (
    <>
      {st.days.length ? (
        <div className="pick" role="group" aria-label="見る日">
          {[...st.days.slice(-13).map(d => d.date), st.date].map((d, i) => (
            <button key={i} onClick={() => set({ rday: d })} aria-pressed={d === D}>
              {d === st.date ? '今日' : `${md(d)}（${youbi(d)}）`}
            </button>
          ))}
        </div>
      ) : null}
      <h1>
        {past ? md(D) : '本日'}は絵符{tags}枚を加工しました
      </h1>
      <div className="figs">
        <div>
          <b>{num(done.reduce((a, j) => a + E.jobWeight(j), 0) / 1000, 2)}t</b>
          <span className="sub">仕上がった重さ</span>
        </div>
        <div>
          <b>{num(tags / (hrs || 1), 1)}枚</b>
          <span className="sub">機械1台・1時間あたりの絵符</span>
        </div>
        <div>
          <b>{mins(err.reduce((a, e) => a + (e.t1 ?? now) - e.t0, 0))}</b>
          <span className="sub">機械が止まった時間</span>
        </div>
      </div>
      <div className="two">
        <div>
          <h2>機械ごと</h2>
          {tbl(
            '機械',
            st.machines.filter(m => !m.gone || tm.has(m.id)).map(m => [m.name, tm.get(m.id) || z]),
          )}
        </div>
        <div>
          <h2>担当者ごと</h2>
          {tbl(
            '担当者',
            st.ops.filter(o => to.has(o) || opList().includes(o)).map(o => [o, to.get(o) || z]),
          )}
        </div>
      </div>
      <p className="sub" style={{ marginTop: 10 }}>
        切断と曲げ、手作業など、いくつかの工程を通る加工は、それぞれで数えます。一番上の枚数には、手作業を入れていません。
      </p>
      <p>
        <button onClick={csv.records}>すべての日の加工実績をCSVでコピーする</button>
      </p>
      {past ? null : (
        <>
          <h2>今日の稼働</h2>
          <div className="tl" style={{ marginTop: 8 }}>
            {shown().map((m, n) => (
              <Fragment key={n}>
                <b>{m.name}</b>
                <div className="track">
                  {m.log
                    .filter(l => ['run', 'setup', 'check', 'stop', 'pause', 'material', 'wait'].includes(l.s))
                    .map((l, n) => (
                      <i
                        key={n}
                        className={{ check: 'setup', pause: 'stop', wait: 'material' }[l.s] || l.s}
                        style={{ left: `${pc(l.t0)}%`, width: `${((l.t1 - l.t0) / span) * 100}%` }}
                        title={`${hm(l.t0)}〜${hm(l.t1)} ${{ check: '初品の確認待ち', pause: '加工の途中で運転OFF', wait: '前の工程待ち' }[l.s] || LABEL[l.s]}`}
                      />
                    ))}
                  <u style={{ left: `${pc(st.now)}%` }} />
                </div>
                <div className="n">
                  <b>{num(rate(m) * 100)}%</b> <span className="sub">稼働</span>
                </div>
              </Fragment>
            ))}
            <span className="gap" />
            <div className="axis">
              {ticks.map((h, i) => (
                <span key={i} style={{ left: `${pc(h * 3600)}%` }}>
                  {h}時
                </span>
              ))}
            </div>
          </div>
          <div className="key">
            {['run', 'setup', 'stop', 'material'].map((s, n) => (
              <span key={n}>
                <i className={s} />
                {{ stop: '停止・運転OFF', material: '材料と前の工程の待ち' }[s] || LABEL[s]}
              </span>
            ))}
            <span>無地は空き・昼休み・記録なし</span>
          </div>
        </>
      )}
      <h2>停止の履歴</h2>
      <p className="sub">段取りと、材料や前の工程を待った時間は入りません。それも合わせた分析は、<a href="#stops">止まった理由</a>で見られます。</p>
      {err.length ? (
        <table>
          <tbody>
            <tr>
              <th>時刻</th>
              <th>機械</th>
              <th>理由</th>
              <th className="n">止まった時間</th>
            </tr>
            {err.map((e, i) => (
              <tr key={i}>
                <td>{hm(e.t0)}</td>
                <td>{mc(e.machineId).name}</td>
                <td>{e.reason}</td>
                <td className="n">{e.t1 == null ? <span className="bad">停止中</span> : mins(e.t1 - e.t0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>停止はありません。</p>
      )}
    </>
  );
}
