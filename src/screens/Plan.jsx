// 加工の予定（日・週）と、配車。どちらも1日を横の時間の図で見せる
import { Fragment } from 'react';
import { act, go } from '../actions.js';
import { E } from '../lib/engine.js';
import { mc, planDay, nS, issue, site, mt } from '../lib/factory.js';
import { md, dayDiff, dayOff, hm, dayName, num } from '../lib/format.js';
import WeekPlan from './WeekPlan.jsx';
import { useApp, openDlg, set } from '../store.js';
import { CardTable, useThin } from '../ui/CardTable.jsx';
import { Pick, Gauge } from '../ui/bits.jsx';
import { SitePlace } from '../ui/SitePlace.jsx';

export default function Plan() {
  const { view, planMode } = useApp();
  return view === 'plan' && planMode === 'week' ? <WeekPlan /> : <DayPlan />;
}
export function PlanMode() {
  const { planMode } = useApp();
  return (
    <Pick
      label="表の期間"
      items={[
        ['day', '日'],
        ['week', '週'],
      ]}
      value={planMode}
      onPick={act.planMode}
    />
  );
}
// 時間の図の1本。押せるものだけボタンにする
function Bar({ left, right, cls, text, tip, onClick }) {
  const thin = useThin(), // スマホでは棒が細いので、番号が入る幅のときだけ書く
    w = right - left,
    Tag = onClick ? 'button' : 'span';
  if (w <= 0) return null;
  return (
    <Tag
      className={`bx ${cls}`}
      style={{ left: `${left}%`, width: `${w}%` }}
      title={tip}
      role={onClick ? undefined : 'img'}
      aria-label={tip}
      onClick={onClick}
    >
      {w < (thin ? 12 : 5) ? '' : text}
    </Tag>
  );
}
const jobSet = j =>
  [
    j.day && `${md(j.day)}から`,
    j.fixed &&
      j.steps
        .map(x => mc(x.machineId))
        .filter(m => m.kind !== 'hand')
        .map(m => m.name)
        .join('、次に'),
  ]
    .filter(Boolean)
    .join('、') + 'と決めています';
function DayPlan() {
  const { st, view } = useApp();
  const D = planDay(),
    live = st.sites.filter(s => !s.shippedAt && st.jobs.some(j => j.siteId === s.id)),
    segs = [],
    fc = E.forecast(st, segs),
    short = E.shortages(st);
  const cnt = d => ({
    j: new Set(segs.filter(x => x.t0 < (dayDiff(d) + 1) * E.DAY && x.t1 > dayDiff(d) * E.DAY).map(x => x.id)).size,
    s: live.filter(s => E.dayOf(st, s) === d).length,
    r: st.runs.filter(r => r.date === d).length,
    o: st.orders.filter(o => o.due === d || (d === st.date && o.due && o.due < d)).length,
    e: st.events.filter(e => e.date === d).length,
  });
  const days = [
    ...new Set([
      ...Array.from({ length: 7 }, (_, i) => E.addDays(st.date, i)),
      ...live.map(s => s.date),
      ...st.orders.map(o => o.due || ''),
      ...st.events.map(e => e.date),
      D,
    ]),
  ]
    .filter(d => d >= st.date)
    .sort();
  const un = E.undispatched(st, D),
    runs = st.runs
      .filter(r => r.date === D)
      .sort((a, b) => a.t - b.t)
      .map(r => ({ r, c: E.runCheck(st, r, fc, short) })),
    bad = runs.filter(x => x.c.issues.length).length,
    h = E.hoursOf(st, D),
    off = dayOff(D);
  const name = d => (d === st.date ? '今日' : d === E.addDays(st.date, 1) ? '明日' : md(d));
  const car = view === 'cars',
    tcar = un.length
      ? `${name(D)}は、${un.length}現場の配車が決まっていません`
      : bad
        ? `${name(D)}は、見直す便が${num(bad)}件あります`
        : runs.length
          ? `${name(D)}の配車はそろっています`
          : `${name(D)}の出荷はありません`;
  const nj = new Set(segs.filter(x => x.t0 < (dayDiff(D) + 1) * E.DAY && x.t1 > dayDiff(D) * E.DAY).map(x => x.id)).size,
    title = car
      ? tcar
      : off
        ? `${name(D)}は休みです`
        : nj
          ? `${name(D)}は、${nj}件を加工する予定です`
          : `${name(D)}に加工する予定はありません`;
  // 時間の図。働く時間を基本に、はみ出す便や予定があれば広げる
  const ev = st.events.filter(e => e.date === D).sort((a, b) => a.a - b.a),
    x0 = Math.floor(Math.min(h.open, ...runs.map(x => x.r.t), ...ev.map(e => e.a)) / 3600) * 3600,
    x1 = Math.ceil(Math.max(h.off ? 17 * 3600 : h.close, ...runs.map(x => x.r.back), ...ev.map(e => e.b)) / 3600) * 3600,
    pc = t => ((t - x0) / (x1 - x0)) * 100;
  const step = x1 - x0 > 10 * 3600 ? 2 : 1,
    ticks = [];
  for (let t = x0 + step * 3600; t < x1; t += step * 3600) ticks.push(t);
  const grid = (
      <>
        {ticks.map((t, i) => (
          <s key={i} style={{ left: `${pc(t)}%` }} />
        ))}
        {D === st.date && st.now > x0 && st.now < x1 ? <u style={{ left: `${pc(st.now)}%` }} /> : null}
      </>
    ),
    axis = (
      <>
        <span />
        <div className="axis">
          {ticks.map((t, i) => (
            <span key={i} style={{ left: `${pc(t)}%` }}>
              {t / 3600}時
            </span>
          ))}
        </div>
      </>
    );
  const box = (a, b, cls, txt, tip, onClick) => (
    <Bar key={tip} left={Math.max(0, pc(a))} right={Math.min(100, pc(b))} cls={cls} text={txt} tip={tip} onClick={onClick} />
  );
  // 同じ車が重なる便は段を分ける。持っている台数より下の段は赤くする
  const cars = st.trucks
    .filter(t => runs.some(x => x.r.truck === t.id))
    .map(t => {
      const lanes = [];
      for (const x of runs.filter(x => x.r.truck === t.id)) {
        const l = lanes.find(l => l.at(-1).r.back <= x.r.t);
        l ? l.push(x) : lanes.push([x]);
      }
      return lanes.map((l, i) => (
        <Fragment key={i}>
          <b>
            {t.name}
            {lanes.length > 1 || t.n > 1 ? <span className="sub"> {i < t.n ? `${i + 1}台目` : 'トラックが足りません'}</span> : null}
          </b>
          <div className="lane">
            {grid}
            {l.map(({ r, c }) => {
              const n = r.sites.map(id => E.byId(st.sites, id).name).join('、');
              return box(
                r.t,
                r.back,
                c.done ? 'end' : i >= t.n || c.issues.length ? 'ng' : '',
                n,
                `${hm(r.t)}発、${hm(r.back)}戻り ${t.name} ${n}`,
                c.done ? undefined : () => openDlg('run', { id: r.id }),
              );
            })}
          </div>
        </Fragment>
      ));
    });
  const off0 = dayDiff(D) * E.DAY,
    mine = segs.map(x => ({ ...x, a: x.t0 - off0, b: x.t1 - off0 })).filter(x => x.a < E.DAY && x.b > 0),
    mch = st.machines.filter(m => m.on || m.queue.length),
    job = id => E.byId(st.jobs, id);
  const list = mine.map(x => ({ ...x, j: job(x.id) })).sort((a, b) => a.a - b.a);
  const ars = st.orders.filter(o => o.due === D || (D === st.date && o.due && o.due < D));

  return (
    <>
      <h1>{title}</h1>
      <div className="row wkb" style={{ marginBottom: 14 }}>
        {car ? null : <PlanMode />}
        {car ? null : <button onClick={() => openDlg('group')}>同じ太さをまとめる</button>}
        <button onClick={() => openDlg('ics')}>カレンダーに入れる</button>
      </div>
      <div className="pick days" role="group" aria-label="日付">
        {days.map((d, i) => {
          const c = cnt(d),
            t = (car ? [c.s && `出荷${c.s}`, c.r && `便${c.r}`] : [c.j && `加工${c.j}`, c.o && `材料${c.o}`, c.e && `予定${c.e}`])
              .filter(Boolean)
              .join('、');
          return (
            <button key={i} className="dy" onClick={() => set({ planDate: d })} aria-pressed={d === D}>
              {dayName(d)}
              <span className="sub">
                {dayOff(d) ? '休み ' : ''}
                {t || (dayOff(d) ? '' : 'なし')}
              </span>
            </button>
          );
        })}
      </div>
      {car ? (
        <>
          {un.length ? (
            <>
              {st.trucks.length ? (
                <>
                  <p className="row">
                    <button className="go" data-tour="runAuto" onClick={() => act.runAuto()}>
                      おすすめで配車する
                    </button>
                  </p>
                  <p className="sub">出荷時刻に合わせ、載るトラックを選んで便を作ります。出発から戻りまでは仮に2時間とします。</p>
                </>
              ) : (
                <p>
                  先にトラックを登録してください。<a href="#truck">「トラック」を開く</a>
                </p>
              )}
              <ul className="ll">
                {un.map(s => {
                  const p = E.haulFor(st, s);
                  return (
                    <li key={s.id}>
                      <div>
                        <b>{nS(s)}</b>
                        <br />
                        <span className="sub">
                          {s.date < st.date ? md(s.date) + ' ' : ''}
                          {hm(s.due)} 出荷、{num(E.loadOf(st, s.id).kg / 1000, 1)}t{p ? `、${p.truck.name}で${p.trips}回が目安` : ''}
                        </span>
                        <SitePlace s={s} quiet />
                      </div>
                      {st.trucks.length ? (
                        <button onClick={() => openDlg('run', { site: s.id })} aria-label={`${nS(s)}の便を自分で作る`}>
                          便を作る
                        </button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          {runs.length ? (
            <>
              <h2>配車</h2>
              <div className="scroll">
                <div className="sch">
                  {axis}
                  {cars}
                </div>
              </div>
              <ul className="ll">
                {runs.map(({ r, c }) => (
                  <li key={r.id}>
                    <div>
                      <b>
                        {hm(r.t)}発、{hm(r.back)}戻り　{c.truck?.name || 'トラックなし'}
                      </b>
                      {r.driver ? `　${r.driver}さん` : ''}
                      {c.done ? <span className="sub">出荷済み</span> : null}
                      <br />
                      {r.sites.map(id => E.byId(st.sites, id).name).join('、')}
                      {r.sites.length > 1 ? <span className="sub">（相乗り）</span> : null}
                      {c.truck ? (
                        <div className="haul" style={{ marginTop: 4 }}>
                          <Gauge label="重さ" v={c.kg} />
                          <Gauge label="広さ" v={c.area} />
                        </div>
                      ) : null}
                      {c.issues.map((i, n) => (
                        <div key={n} className="bad">
                          {issue(i)}
                        </div>
                      ))}
                    </div>
                    {c.done ? null : (
                      <button onClick={() => openDlg('run', { id: r.id })} aria-label={`${hm(r.t)}発の便を変える`}>
                        変える
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </>
      ) : (
        <>
          {list.length ? (
            <>
              <p>棒を押すと、加工する日と機械を決められます。</p>
              <p className="sub">このまま進んだときの見込みです。番号は絵符の番号で、薄い色はもう始めた加工です。</p>
              <div className="scroll">
                <div className="sch">
                  {axis}
                  {mch.map(m => (
                    <Fragment key={m.id}>
                      <b>{m.name}</b>
                      <div className="lane">
                        {grid}
                        {ev
                          .filter(e => e.target === 'all' || e.target === m.id)
                          .map(e => box(e.a, e.b, 'hold', '', `${hm(e.a)}〜${hm(e.b)} ${e.title}`))}
                        {list
                          .filter(x => x.m === m.id)
                          .map(x =>
                            box(
                              x.a,
                              x.b,
                              E.started(st, x.j) ? 'end' : '',
                              E.tagNo(x.j) + (x.j.day || x.j.fixed ? ' 指定' : ''),
                              `${hm(x.a)}〜${hm(x.b)} ${E.tagNo(x.j)} ${site(x.j).name} ${x.j.part}${x.j.day || x.j.fixed ? '（指定あり）' : ''}`,
                              E.started(st, x.j) ? undefined : () => openDlg('job', { id: x.id }),
                            ),
                          )}
                      </div>
                    </Fragment>
                  ))}
                </div>
              </div>
              <details id="dSeg">
                <summary>表で見る</summary>
                <div className="scroll">
                  <CardTable style={{ minWidth: 560 }}>
                    <tr>
                      <th>時間</th>
                      <th>機械</th>
                      <th>加工</th>
                      <th>現場</th>
                      <th />
                    </tr>
                    {list.map((x, i) => (
                      <tr key={i}>
                        <td>
                          {hm(x.a)}〜{hm(x.b)}
                        </td>
                        <td>{mc(x.m).name}</td>
                        <td>
                          {E.tagNo(x.j)} {x.j.part}
                        </td>
                        <td>{site(x.j).name}</td>
                        <td className="n">
                          {E.started(st, x.j) ? (
                            <span className="sub">始めています</span>
                          ) : (
                            <button onClick={() => openDlg('job', { id: x.id })} aria-label={`${E.tagNo(x.j)}の日と機械を決める`}>
                              {x.j.day || x.j.fixed ? '指定を変える' : '決める'}
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </CardTable>
                </div>
              </details>
            </>
          ) : null}
          {short.length ? (
            <>
              <p className="bad">
                材料が足りない加工が{short.length}件あり、この図には入っていません。<a href="#buy">発注を見る</a>
              </p>
              <ul className="ll">
                {[...new Set(short.map(x => x.jobId))].map(job).map(j => (
                  <li key={j.id}>
                    <div>
                      <b>
                        {E.tagNo(j)} {j.part}
                      </b>
                      （{nS(site(j))}）
                      {j.day || j.fixed ? (
                        <>
                          <br />
                          <span className="sub">{jobSet(j)}</span>
                        </>
                      ) : null}
                    </div>
                    {E.started(st, j) ? null : (
                      <button onClick={() => openDlg('job', { id: j.id })} aria-label={`${E.tagNo(j)}の日と機械を決める`}>
                        決める
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2>点検・来客などの予定</h2>
          {ev.length || ars.length ? (
            <ul className="ll">
              {ars.map((o, i) => {
                const v = E.byId(st.vendors, o.vendor);
                return (
                  <li key={i}>
                    <div>
                      <b>
                        材料の入荷予定　{mt(o)} {num(o.qty)}本
                      </b>
                      <br />
                      <span className="sub">
                        {v ? v.name : '仕入れ先は未定'}
                        {o.due < st.date ? (
                          <>
                            、<span className="bad">{md(o.due)}の予定でした</span>
                          </>
                        ) : null}
                      </span>
                    </div>
                    <button onClick={() => go('buy')}>発注を見る</button>
                  </li>
                );
              })}
              {ev.map(e => (
                <li key={e.id}>
                  <div>
                    <b>
                      {hm(e.a)}〜{hm(e.b)}　{e.title}
                    </b>
                    {e.target ? (
                      <>
                        <br />
                        <span className="sub">
                          {e.target === 'all' ? 'すべての機械' : E.byId(st.machines, e.target)?.name || 'なくなった機械'}を止めます
                        </span>
                      </>
                    ) : null}
                  </div>
                  <button onClick={() => openDlg('event', { id: e.id })} aria-label={`${e.title}を変える`}>
                    変える
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="sub">機械を止める予定を入れると、加工の見込みにも反映します。</p>
          )}
          <p>
            <button onClick={() => openDlg('event', {})}>予定を入れる</button>
          </p>
        </>
      )}
    </>
  );
}
