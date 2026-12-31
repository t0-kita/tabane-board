// 週の表。縦が時間、横が日。1日の中を機械ごとの列に分け、機械を1つ選ぶと幅いっぱいに出す
import { useRef, useLayoutEffect, useState, useSyncExternalStore } from 'react';
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { site, mc, nS } from '../lib/factory.js';
import { mondayOf, hm, num, md, youbi, dayDiff, mins, when } from '../lib/format.js';
import { PlanMode } from './Plan.jsx';
import { useApp, openDlg, set, app, commit, fail } from '../store.js';
import { track } from '../ui/drag.js';

const onSize = f => {
  addEventListener('resize', f);
  return () => removeEventListener('resize', f);
};

export default function WeekPlan() {
  const { st, wkMon: picked, wkM: want } = useApp();
  const wkMon = picked || mondayOf(st.date);
  const D = E.DAY,
    days = Array.from({ length: 7 }, (_, i) => E.addDays(wkMon, i)),
    segs = [],
    fc = E.forecast(st, segs),
    job = id => E.byId(st.jobs, id),
    short = new Set(E.shortages(st).map(x => x.jobId));
  // 加工した分（trace）と、これからの見込み（segs）をつなげる
  const it = st.trace.filter(x => days.includes(x.d)).map(x => ({ ...x }));
  for (const x of segs) {
    const n = Math.floor(x.t0 / D),
      d = E.addDays(st.date, n),
      t0 = x.t0 - n * D,
      t1 = x.t1 - n * D;
    if (!days.includes(d)) continue;
    const p = it.find(y => y.d === d && y.m === x.m && y.id === x.id && y.t1 === t0);
    if (p) p.t1 = t1;
    else it.push({ d, m: x.m, id: x.id, t0, t1 });
  }
  const items = it.map(x => ({ ...x, j: job(x.id) })).filter(x => x.j),
    all = st.machines.filter(m => m.on || items.some(x => x.m === m.id));
  const wkM = all.some(m => m.id === want) ? want : 'all';
  const ms = wkM === 'all' ? all : all.filter(m => m.id === wkM),
    one = ms.length === 1,
    mine = items.filter(x => ms.some(m => m.id === x.m)),
    H = days.map(d => (d === st.date ? st.hours : E.hoursOf(st, d)));
  const ev = st.events.filter(e => days.includes(e.date)),
    on = H.filter(x => !x.off),
    x0 = Math.floor(Math.min(...on.map(x => x.open), ...mine.map(x => x.t0), 8 * 3600) / 3600) * 3600,
    x1 = Math.ceil(Math.max(...on.map(x => x.close), ...mine.map(x => x.t1), 17 * 3600) / 3600) * 3600,
    HR = one ? 56 : 46,
    // スマホやタブレットでは横に送らずに済むよう、幅に入る日数だけを出し、見る日は上のボタンで選ぶ
    size = useSyncExternalStore(onSize, () => innerWidth),
    thin = size < 1000,
    touch = matchMedia('(hover:none)').matches,
    nDay = thin ? Math.min(7, Math.max(1, Math.floor((size - 76) / (one ? 100 : 34 * ms.length)))) : 7,
    [pick, setPick] = useState({}),
    first = Math.min(7 - nDay, pick.mon === wkMon ? pick.i : Math.max(0, days.indexOf(st.date))),
    cols = days.map((d, i) => [d, i]).slice(first, first + nDay),
    y = t => ((Math.min(x1, Math.max(x0, t)) - x0) / 3600) * HR;
  const hours = [];
  for (let t = x0; t < x1; t += 3600) hours.push(t);
  const lateJ = j => !E.jobDone(j) && fc[j.id] != null && fc[j.id] > E.readyAt(st, site(j)),
    nDone = new Set(mine.filter(x => E.jobDone(x.j)).map(x => x.id)).size,
    nAll = new Set(mine.map(x => x.id)).size,
    now = wkMon === mondayOf(st.date),
    box = useRef(null),
    { drag, grab, moved } = useBlockDrag(
      box,
      ms.map(m => m.id),
      x0,
      HR,
    );
  const block = (x, n) => {
    const key = x.id + x.m + n;
    const j = x.j,
      m = mc(x.m),
      s = E.stepOf(j, m),
      p = Math.floor((s.done / j.count) * 100),
      end = s.done >= j.count,
      late = lateJ(j),
      running = x.d === st.date && m.cur === j.id && x.t1 > st.now && x.t0 <= st.now,
      ht = y(x.t1) - y(x.t0),
      i = ms.indexOf(ms.find(k => k.id === x.m)),
      free = !E.started(st, j),
      st0 = s.done > 0 || !free,
      mv = drag?.key === key;
    const tip = `${hm(x.t0)}〜${hm(x.t1)} ${m.name} ${E.tagNo(j)} ${nS(site(j))} ${j.part} ${num(s.done)}/${num(j.count)}本（${p}%）${late ? ' 出荷に遅れる見込み' : ''}`;
    const l = one
      ? [
          <b key="b">{E.tagNo(j)} {j.part}</b>,
          nS(site(j)),
          `${end ? '終わり ' : ''}${num(s.done)}/${num(j.count)}本${st0 && !end ? `（${p}%）` : ''}`,
        ]
      : [<b key="b">{E.tagNo(j)}</b>, end ? '済' : st0 ? p + '%' : ''];
    return (
      <button
        key={key}
        className={`wb${mv ? ' mv' : ''} ${late ? 'ng' : end ? 'dn' : st0 ? 'end' : ''}${running ? ' act' : ''}`}
        style={{
          top: `${y(x.t0)}px`,
          height: `${Math.max(5, ht)}px`,
          left: `${(i / ms.length) * 100}%`,
          width: `${100 / ms.length}%`,
          transform: mv ? `translate(${drag.dx}px,${drag.dy}px)` : undefined,
        }}
        title={tip}
        aria-label={tip}
        data-j={free ? j.id : undefined}
        onPointerDown={free ? e => grab(e, { key, id: j.id, m: x.m, d: x.d }) : undefined}
        onClick={() => (free ? openDlg('job', { id: j.id }) : act.goM(x.m))}
      >
        {l.slice(0, Math.max(0, Math.floor((ht - 2) / 17))).map((t, i) => (
          <span key={i}>{t}</span>
        ))}
      </button>
    );
  };
  const top = d => [
    ...st.sites
      .filter(s => (s.shippedAt ? s.shippedOn : s.date) === d && st.jobs.some(j => j.siteId === s.id))
      .sort((a, b) => a.due - b.due)
      .map(s => {
        const l = st.jobs.filter(j => j.siteId === s.id),
          bad = !s.shippedAt && l.some(j => lateJ(j) || short.has(j.id));
        return (
          <span key={s.id} className={`wc ${s.shippedAt ? 'dn' : bad ? 'ng' : ''}`}>
            {s.shippedAt ? '出荷済み' : hm(s.due) + ' 出荷'}
            <br />
            {nS(s)}
          </span>
        );
      }),
    ...st.orders
      .filter(o => o.due === d)
      .map(o => (
        <span key={`o${o.id}`} className="wc dn">
          材料の入荷
          <br />D{o.dia} {o.g} {num(o.qty)}本
        </span>
      )),
    ...ev
      .filter(e => e.date === d && !e.target)
      .map(e => (
        <span key={`e${e.id}`} className="wc dn">
          {hm(e.a)} {e.title}
        </span>
      )),
  ];
  useLayoutEffect(() => {
    const el = box.current,
      td = el.querySelector('[aria-current=date]');
    if (el.clientWidth) el.scrollLeft = td ? td.offsetLeft - el.firstElementChild.firstElementChild.offsetLeft - 44 : 0;
  }, [wkMon, wkM]);
  return (
    <>
      <h1>
        {now ? '今週' : `${md(days[0])}からの週`}は、
        {nAll ? `${nAll}件の加工があります${nDone ? `（${nDone}件は終わりました）` : ''}` : '加工がありません'}
      </h1>
      <div className="row wkb" style={{ marginBottom: 14 }}>
        <PlanMode />
        <span className="row">
          <button onClick={() => act.wkGo(-7)} aria-label="前の週">
            前の週
          </button>
          <button onClick={() => act.wkGo(0)} disabled={now}>
            今週
          </button>
          <button onClick={() => act.wkGo(7)} aria-label="次の週">
            次の週
          </button>
        </span>
        <b>
          {md(days[0])}〜{md(days[6])}
        </b>
        <button onClick={() => openDlg('group')}>同じ太さをまとめる</button>
        <button onClick={() => openDlg('ics')}>カレンダーに入れる</button>
      </div>
      <div className="pick" role="group" aria-label="見る機械">
        {[{ id: 'all', name: 'すべての機械' }, ...all].map(m => (
          <button key={m.id} aria-pressed={wkM === m.id} onClick={() => set({ wkM: m.id })}>
            {m.name}
          </button>
        ))}
      </div>
      <div className="key" style={{ margin: '0 0 8px' }}>
        <span>
          <i className="wdn" />
          終わった
        </span>
        <span>
          <i className="setup" />
          始めている
        </span>
        <span>
          <i className="run" />
          これから
        </span>
        <span>
          <i className="stop" />
          出荷に遅れる
        </span>
      </div>
      {nDay < 7 && (
        <div className="wdy" role="group" aria-label="見る日">
          {days.map((d, i) => (
            <button key={d} aria-pressed={i >= first && i < first + nDay} aria-label={`${md(d)}から見る`} onClick={() => setPick({ mon: wkMon, i })}>
              {youbi(d)}
              <br />
              {+d.slice(8)}
            </button>
          ))}
        </div>
      )}
      <div
        className="scroll"
        ref={box}
        onClickCapture={e => {
          if (moved.current) {
            e.stopPropagation();
            e.preventDefault();
          }
        }}
      >
        <div className="wk" style={{ '--n': ms.length, ...(thin ? { gridTemplateColumns: `44px repeat(${nDay},minmax(0,1fr))` } : { minWidth: `${one ? 900 : Math.max(900, 52 + 7 * 38 * ms.length)}px` }) }}>
          <span />
          {cols.map(([d, i]) => (
            <button
              key={i}
              className="wh"
              disabled={d < st.date}
              aria-current={d === st.date ? 'date' : undefined}
              aria-label={`${md(d)}を1日の表で見る`}
              onClick={() => act.wkDay(d)}
            >
              {youbi(d)}
              <b>{+d.slice(8)}</b>
              {H[i].off ? <span className="sub">休み</span> : null}
            </button>
          ))}
          <span className="sub">出荷</span>
          {cols.map(([d, i]) => (
            <div key={i} className="wa2">
              {top(d)}
            </div>
          ))}
          {one ? null : (
            <>
              <span className="sub">機械</span>
              {cols.map(([, i]) => (
                <div key={i} className="wl">
                  {ms.map((m, i) => (
                    <span key={i}>{m.name}</span>
                  ))}
                </div>
              ))}
            </>
          )}
          <div className="wt" style={{ height: `${y(x1)}px` }}>
            {hours.map((t, i) => (
              <span key={i} style={{ top: `${y(t)}px` }}>
                {t / 3600}時
              </span>
            ))}
          </div>
          {cols.map(([d, i]) => {
            const k = H[i],
              sh = (a, b) => (b > a ? <i className="wx" style={{ top: `${y(a)}px`, height: `${y(b) - y(a)}px` }} /> : null);
            return (
              <div key={i} className={drag?.to?.d === d ? 'wd2 dz' : 'wd2'} data-d={d} style={{ height: `${y(x1)}px`, '--h': `${HR}px` }}>
                {k.off ? sh(x0, x1) : <>{sh(x0, k.open)}{sh(k.lunch[0], k.lunch[1])}{sh(k.close, x1)}</>}
                {ev
                  .filter(e => e.date === d && e.target)
                  .flatMap(e =>
                    ms.map((m, i) =>
                      e.target === 'all' || e.target === m.id ? (
                        <span
                          key={m.id}
                          className="wb hold"
                          style={{
                            top: `${y(e.a)}px`,
                            height: `${y(e.b) - y(e.a)}px`,
                            left: `${(i / ms.length) * 100}%`,
                            width: `${100 / ms.length}%`,
                          }}
                          role="img"
                          title={e.title}
                          aria-label={`${hm(e.a)}〜${hm(e.b)} ${m.name} ${e.title}`}
                        />
                      ) : null,
                    ),
                  )}
                {mine.filter(x => x.d === d).map(block)}
                {d === st.date && st.now > x0 && st.now < x1 ? <u style={{ top: `${y(st.now)}px` }} /> : null}
              </div>
            );
          })}
        </div>
      </div>
      <p>{touch ? 'これからの加工を押すと、日と機械を選んで決められます。' : 'これからの加工は、つまんで別の日・機械・順番に動かせます。押すと、日と機械を選んで決められます。'}</p>
      <p className="sub">
        線より上は実際に加工した時間、下はこのまま進んだときの見込みです。番号は絵符の番号です。始まる時刻は順番と機械の速さから決まるので、置いた時刻ちょうどにはなりません。始めた加工は動かせません。
      </p>
      {short.size ? (
        <p className="bad">
          材料が足りない加工が{short.size}件あり、この表には入っていません。<a href="#buy">発注を見る</a>
        </p>
      ) : null}
      {drag?.moved ? (
        <div className="wtip" style={{ left: `${drag.x + 14}px`, top: `${drag.y + 14}px` }}>
          {drag.tip}
        </div>
      ) : null}
      <p className="row">
        <button onClick={() => openDlg('event', {})}>予定を入れる</button>
        <span className="sub">点検などで機械を止める予定です。</span>
      </p>
    </>
  );
}

// これからの加工をつまんで、別の日・機械・順番へ動かす。指では表の横送りと区別できないので、押して開く小窓で変える
function useBlockDrag(box, ids, x0, hr) {
  const [drag, setDrag] = useState(null),
    moved = useRef(false);
  const grab = (e, x) => {
    moved.current = false;
    if (e.button || e.pointerType === 'touch') return;
    const X = e.clientX,
      Y = e.clientY,
      top = e.currentTarget.getBoundingClientRect().top;
    const can = new Set([
      x.m,
      ...E.waysOf(app.st, E.byId(app.st.jobs, x.id))
        .filter(w => !w.includes(x.m))
        .flat(),
    ]);
    let to = null;
    track(
      ev => {
        if (!moved.current && Math.hypot(ev.clientX - X, ev.clientY - Y) < 6) return;
        moved.current = true;
        let no = '過ぎた日には置けません';
        to = null;
        const col = [...box.current.querySelectorAll('.wd2')].find(c => {
            const r = c.getBoundingClientRect();
            return ev.clientX >= r.left && ev.clientX < r.right;
          }),
          d = col?.dataset.d;
        if (col && d >= app.st.date) {
          const r = col.getBoundingClientRect(),
            i = Math.min(ids.length - 1, Math.floor(((ev.clientX - r.left) / r.width) * ids.length)),
            t = x0 + ((top + ev.clientY - Y - r.top) / hr) * 3600;
          if (can.has(ids[i])) to = { d, mid: ids[i], at: dayDiff(d) * E.DAY + t };
          else no = `${mc(ids[i]).name}では加工できません`;
        }
        setDrag({
          key: x.key,
          moved: true,
          dx: ev.clientX - X,
          dy: ev.clientY - Y,
          x: ev.clientX,
          y: ev.clientY,
          to,
          tip: to ? `${md(to.d)}（${youbi(to.d)}） ${mc(to.mid).name}` : no,
        });
      },
      ok => {
        setDrag(null);
        if (!moved.current) return;
        setTimeout(() => {
          moved.current = false;
        }, 0); // 離したときの click を止めるため、少し待って戻す
        if (ok && to) drop(x, to);
      },
    );
  };
  return { drag, grab, moved };
}
function drop(x, to) {
  const c = structuredClone(app.st),
    segs = [];
  try {
    E.dropJob(c, x.id, { from: x.m, mid: to.mid, day: to.d === x.d ? '' : to.d, at: to.at });
  } catch (er) {
    return fail(er.message);
  }
  const j = E.byId(c.jobs, x.id),
    z = E.forecast(c, segs)[x.id],
    a = segs.find(s => s.id === x.id && s.m === to.mid)?.t0,
    due = E.readyAt(c, E.byId(c.sites, j.siteId));
  commit(
    c,
    `${E.tagNo(j)} ${j.part}を動かしました。${a == null || z == null ? '材料待ちのため、始まる時刻はまだ分かりません' : `${when(a)}に始まり、${when(z)}に終わる見込みです${z > due ? `。出荷に${mins(z - due)}遅れます` : ''}`}`,
  );
}
