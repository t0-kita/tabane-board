// 機械の状況。1台ずつ、いまの加工と次の順番を見て、止める・再開する・順番を変える
import { useState, useRef } from 'react';
import { flushSync } from 'react-dom';
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { shown, machineId, mc, nextTxt, statusName, redoFirst, nS, site, REASONS, opList, away, PRES, spec } from '../lib/factory.js';
import { mins, num, md, dueTxt } from '../lib/format.js';
import { useApp, openDlg, set, pickMachine, tryToast, toast, app, commit, fail } from '../store.js';
import { Shape } from '../ui/Shape.jsx';
import { Field } from '../ui/Field.jsx';
import { Stat, Icon } from '../ui/bits.jsx';
import { track } from '../ui/drag.js';

// 同じ太さでも、鋼種で曲げの大きさが変わるときの一言
const pinTxt = (c, j) => (c?.pin ? `曲げの内法直径も、${c.pin.map(k => `${k}d（${num(k * j.dia)}mm）`).join('から')}に変わります。` : '');
// 手が空いている機械の、次の加工。始められないときは理由と、次にすること
function Next({ m }) {
  const n = E.nextUp(app.st, m.id), c = n && !n.why && E.changeOf(m, m.last, n.job);
  return (
    <>
      {m.stop && n && !n.why ? '再開すると、' : ''}
      {nextTxt(n)}
      {c?.mix ? <span className="bad">前と同じ太さで、鋼種が違います。材料の取り違えに注意してください。{pinTxt(c, n.job)}</span> : null}
      {n?.mat ? <> {n.mat.left ? <a href="#buy">発注を見る</a> : <a href="#stock">在庫を見る</a>}</> : null}
    </>
  );
}
// 押すと行が消えて、下のボタンが上がってくる。知らせが出た直後の二度押しで、別のボタンを押さないようにする。キーボードと読み取り機（detail が 0）と、右に離してある「止める」は、いつでも受け付ける
const calm = e => { if (e.detail && !e.target.closest('.far') && app.toast && Date.now() - app.toast.at < 500) { e.preventDefault(); e.stopPropagation(); } };
export default function Machine() {
  const { st, asking, plc, ro } = useApp(), [gap, setGap] = useState({}); // gap：再開したあと、行の上に空ける高さ
  const list = shown(),
    mid = machineId(),
    m = mc(mid),
    j = m.cur && E.byId(st.jobs, m.cur),
    step = j && E.stepOf(j, m),
    offs = j ? E.offFrom(st, j) : [],
    hand = m.kind === 'hand',
    only = plc === 'ok' && ro[mid],
    man = plc === 'ok' && m.man && j && !m.stop, // PLCから本数を読めない
    chk = !m.stop && m.status !== 'lost' && j && st.first.on && step.set?.chk && !step.first && (plc ? step.done < j.count : E.waitFirst(st, m)), // 初品の確認
    bend = j && j.shape !== 'I' && ['bend', 'auto'].includes(m.kind) && E.bendOf(j.dia, j.g), // 曲げの大きさ。曲げる機械だけに出す
    left = j && E.capOf(j, step) - step.done;
  // 再開すると見出しの行数などが変わり、下のボタンが上がってくる。二度押しで別のボタンを押さないように、押した行を画面の同じ位置に留める
  const resume = e => {
    const row = e.currentTarget.parentNode, y = row.getBoundingClientRect().top;
    flushSync(() => act.resume());
    if (!row.isConnected) return;
    const up = () => y - row.getBoundingClientRect().top;
    scrollBy(0, -up());
    if (up() > 1) setGap({ mid, n: up() }); // 画面が一番上で、それ以上は送れないとき
  };
  const mhead = (
    <>
      <div className="pick" role="group" aria-label="機械">
        {list.map(x => (
          <button key={x.id} className="mb" onClick={() => pickMachine(x.id)} aria-pressed={x.id === mid}>
            <span>{x.name}</span>
            <Stat m={x} />
          </button>
        ))}
      </div>
      <h1>
        {m.stop
          ? `${m.stop.reason}で${mins(Math.max(60, st.now - m.stop.since))}止まっています`
          : j
            ? redoFirst(m) && !plc ? `初品を作り直しています（あと${mins(m.setupLeft)}）` : E.waitFirst(st, m) && !plc ? `初品の確認を${m.chkAt != null && st.now - m.chkAt >= 60 ? mins(st.now - m.chkAt) : ''}待っています` : `あと${num(j.count - step.done)}本`
            : statusName(m) + 'です'}
      </h1>
      {j ? (
        <div className="tag">
          <div>
            <div>
              {nS(site(j))}
              <br />
              {j.part}、絵符 {E.tagNo(j)}
            </div>
            <div className="big">
              <span>D{j.dia} {j.g}</span> <span>× {num(j.count)}本</span>
            </div>
            <div>
              {['run', 'setup'].includes(m.status) && E.shareOf(st, m) > 1 ? <span className="bad">{m.op}さんが{st.machines.filter(x => x.op === m.op && ['run', 'setup'].includes(x.status)).length}台を掛け持ち中（時間は{num(E.shareOf(st, m), 1)}倍）<br /></span> : null}
              切断長 {num(j.len)}mm、<span style={{ whiteSpace: 'nowrap' }}>できた本数 {num(step.done)}本</span>{m.setupLeft > 0 ? `、段取り中${E.CHANGE[step.set?.k] ? `（${E.CHANGE[step.set.k]}）` : ''}` : ''}
              {step.ng ? <><br />不良 {num(step.ng)}本（作り直しに足しました）</> : null}
              {step.set?.mix ? <span className="bad"><br />前の加工と同じ太さで、鋼種が違います。材料の取り違えに注意してください。{pinTxt(step.set, j)}</span> : null}
              {bend ? <><br />曲げの内法直径 {num(bend.mm)}mm（{bend.k}d）</> : null}
              <br />束の分け方 {E.bundleTxt(j).split(/(?<=、)|(?=（)/).map((t, i) => <span key={i} style={{ whiteSpace: 'nowrap' }}>{t}<wbr /></span>)}
            </div>
            {j.from?.length ? <div>材料 {[...Map.groupBy(j.from, f => `${f.place}の${f.len / 1000}m`)].map(([k, l]) => { const sum = l => l.reduce((a, f) => a + f.bars, 0), again = sum(l.filter(f => f.again)); return `${k} × ${num(sum(l))}本${again ? `（うち作り直し${num(again)}本）` : ''}`; }).join('、')}{offs.length ? <><br /><span className="sub">端材は、{[...Map.groupBy(offs, x => x.d)].map(([d, l]) => `${d ? `${md(d)}に戻した分` : '戻した日の記録がない分'}${num(l.reduce((a, x) => a + x.bars, 0))}本`).join('、')}（古いものから使ったとみなした推定）</span></> : null}</div> : null}
          </div>
          <Shape sh={j.shape} dims={j.dims} />
        </div>
      ) : (
        <p>
          {m.status === 'lost' ? null : <Next m={m} />}
        </p>
      )}
      <div className="row" style={{ marginTop: 16 + (gap.mid === mid && !m.stop ? gap.n : 0) }}>
        {m.status === 'lost' ? (
          <p className="bad">この機械のPLCとつながっていません。本数は通信が戻ると追いつきます。</p>
        ) : only ? (
          <p>この機械は「読むだけ」です。止めるのも再開するのも、機械の操作盤で行ってください。</p>
        ) : m.stop ? (
          plc && m.stop.code >= E.PLC_ALARM ? (
            <p className="bad">機械側の異常です。安全を確かめて、機械の操作盤で復旧してください。</p>
          ) : (
            <button className="go" data-tour="resume" onClick={resume}>
              加工を再開する
            </button>
          )
        ) : (
          // 再開のボタン（左）と同じ場所には、何も出さない。二度押しで止めたり終わりにしたりしないように、止めるは右に置く
          <>
            {asking ? <b>止める理由を選んでください</b> : null}
            <button className={asking ? 'far' : 'halt far'} onClick={() => act.ask()}>
              {asking ? 'やめる' : <><Icon k="stop" />{hand ? '作業' : '機械'}を止める</>}
            </button>
          </>
        )}
      </div>
      {asking && !m.stop && !only && m.status !== 'lost' ? (
        <div className="row">
          {REASONS.map((r, i) => (
            <button key={i} onClick={() => act.stop(r)}>
              {r}
            </button>
          ))}
        </div>
      ) : null}
      {hand && j && !m.stop && !asking && !only && m.status !== 'lost' ? (
        <div className="row">
          <button className="go" onClick={() => act.handAll()}>
            残り{num(left)}本を終わりにする
          </button>
        </div>
      ) : null}
      {chk ? (
        <div className="row" style={{ marginTop: 16 }}>
          <button className="go" onClick={() => tryToast(c => E.okFirst(c, mid, !!plc), `${m.name}の初品を確認しました`)}>初品確認OK</button>
          <button onClick={() => openDlg('defect', { id: j.id, mid, at: 'first' })}>初品がだめ</button>
          <span className="sub">{plc ? 'PLCにつないだ機械は、画面からは確認を待たせられません。確認の記録だけを残します。' : `${redoFirst(m) ? '直した1本ができたら、もう一度、' : '最初の1本の'}寸法と角度を確かめてください。${st.first.auto ? '見本の時計では、自動で確認ずみになります。' : '押すまで、加工は始まりません。'}`}</span>
        </div>
      ) : null}
      {j && step.done > 0 ? <div className="row"><button onClick={() => openDlg('defect', { id: j.id, mid })}>不良を記録する</button></div> : null}
      {man ? (
        <div className="row">
          <label className="il">できた本数の合計<Field type="number" inputMode="numeric" min={step.done + 1} max={E.capOf(j, step)} step="1" value={step.done} onCommit={v => tryToast(c => E.report(c, mid, +v), `できた本数を${v}本にしました`)} /> / {num(j.count)}本</label>
          <span className="sub">この機械からは本数を読めないので、人が入れます。</span>
        </div>
      ) : null}
      {plc && m.maker ? (
        <p className="sub" style={{ marginTop: 10 }}>
          PLC：{m.maker}（{m.maker === 'オムロン' ? 'FINS/TCP' : 'MCプロトコル'}）　<a href="#signal">信号の番地と値を見る</a>
        </p>
      ) : null}
      <div className="row" style={{ marginTop: 14 }}>
        <span className="sub">担当者</span>
        {opList().map((o, i) => (
          <button
            key={i}
            aria-pressed={o === m.op}
            style={o === m.op ? { border: '2px solid var(--run)', fontWeight: 700 } : undefined}
            onClick={() => act.op(o)}
          >
            {o}
            {away(o) ? `（${PRES[E.presence(st, o)]}）` : E.canDo(st, o, mid) ? '' : '（担当外）'}
          </button>
        ))}
      </div>
      {m.on && away(m.op) ? (
        <p className="bad" style={{ marginTop: 10 }}>
          担当の{m.op}さんは{PRES[E.presence(st, m.op)]}です。担当者を選び直してください。
        </p>
      ) : null}
    </>
  );
  const wait = m.queue.map(i => E.byId(st.jobs, i)).filter(x => x.id !== m.cur && E.stepOf(x, m).done < x.count),
    dq = useQueueDrag(wait.map(x => x.id)),
    q = dq.ids.map(i => E.byId(st.jobs, i));
  const mqueue = (
    <>
      <h2>このあとの加工</h2>
      {q.length ? (
        <>
          {q.length > 1 ? <p className="sub">左のつまみを上下に動かすと、順番を変えられます。</p> : null}
          <ol className="q" ref={dq.list}>
            {q.map((x, i) => (
              <li key={x.id} className={dq.drag === x.id ? 'drag' : undefined}>
                {q.length > 1 ? (
                  <button
                    className="grip"
                    onPointerDown={e => dq.start(e, x.id)}
                    onKeyDown={e => dq.key(e, x.id)}
                    aria-label={`${x.part}を並べ替える。上下キーで動かす`}
                  >
                    <svg viewBox="0 0 16 16" width="18" height="18" aria-hidden="true">
                      <path d="M2 4h12v2H2zM2 10h12v2H2z" fill="currentColor" />
                    </svg>
                  </button>
                ) : null}
                <span className="qs">
                  <Shape sh={x.shape} />
                </span>
                <div className="qt">
                  <b>{x.part}</b>（{site(x).name}）<br />
                  <span className="sub">
                    絵符 {E.tagNo(x)}、{spec(x)}、{num(x.count)}本
                    {x.day > st.date ? (
                      <>
                        、<b>{md(x.day)}から加工</b>
                      </>
                    ) : null}
                  </span>
                </div>
                <div className="qd">
                  {dueTxt(site(x))}
                  <br />
                  <span className="sub">出荷</span>
                </div>
                {i ? (
                  <button className="first" onClick={() => act.first(x.id)}>
                    先にする
                  </button>
                ) : (
                  <b className="qn">次</b>
                )}
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p>待っている加工はありません。</p>
      )}
    </>
  );
  return (
    <div className="glv" onClickCapture={calm}>
      {mhead}
      {hand && j && !m.stop && <HandReport key={m.id} id={m.id} />}
      <Scan />
      {mqueue}
    </div>
  );
}

// 手作業の途中報告
function HandReport({ id }) {
  const [n, setN] = useState('');
  const submit = e => {
    e.preventDefault();
    let j;
    if (
      tryToast(c => {
        j = E.report(c, id, Number(n));
      }, '')
    ) {
      setN('');
      toast(`${j.part}の本数を報告しました`);
    }
  };
  return (
    <form id="hand" className="row" style={{ marginTop: 20 }} noValidate onSubmit={submit}>
      <label style={{ flex: '1 1 220px', maxWidth: 340 }}>
        途中までの報告（できた本数の合計）
        <input type="number" inputMode="numeric" min="1" value={n} onChange={e => setN(e.target.value)} />
      </label>
      <button style={{ alignSelf: 'end' }}>報告する</button>
    </form>
  );
}
// 絵符の番号を読んで、次に加工するものを決める
function Scan() {
  const [no, setNo] = useState('');
  const submit = e => {
    e.preventDefault();
    const box = e.currentTarget.querySelector('input'),
      ng = t => {
        box.select(); // 断られた文字は残して選んでおく。続けて読めば置きかわる
        fail(t);
      },
      v = no.trim(),
      m = mc(machineId()),
      { job: j, bad } = E.parseTag(app.st, v, x => m.queue.includes(x.id)),
      s = j && E.stepOf(j, m);
    if (bad) return ng(bad);
    if (!j) return ng(`絵符 ${v || 'の番号'}が見つかりません。`);
    if (!s) return ng(`この絵符は${mc(j.steps[0].machineId).name}で加工します。`);
    if (s.done >= j.count) return ng('この絵符は加工が終わっています。');
    if (m.cur === j.id) return ng('この絵符はいま加工中です。');
    setNo('');
    act.first(j.id);
  };
  return (
    <form id="scan" className="row" style={{ marginTop: 28 }} onSubmit={submit}>
      <label style={{ flex: '1 1 220px', maxWidth: 340 }}>
        絵符の番号（QRコードを読むか、番号を手で入れる）
        <input autoComplete="off" placeholder="例 0003-1" value={no} onChange={e => setNo(e.target.value)} />
      </label>
      <button style={{ alignSelf: 'end' }}>次に加工する</button>
    </form>
  );
}
// 順番の並べ替え。指でもマウスでも、つまみを上下に動かす。キーボードは上下キー
function useQueueDrag(now) {
  const list = useRef(null),
    [drag, setDrag] = useState(null); // { id, ids }：動かしている間の順番
  const save = (ids, id) => {
    const c = structuredClone(app.st),
      m = machineId();
    E.reorder(c, m, ids);
    if (mc(m).queue.join() !== E.byId(c.machines, m).queue.join()) commit(c, `${E.byId(c.jobs, id).part}の順番を変えました`);
  };
  const start = (e, id) => {
    if (e.button) return;
    let ids = now;
    const half = i => {
      const r = list.current.children[i].getBoundingClientRect();
      return r.top + r.height / 2;
    };
    const swap = (i, j) => {
      ids = [...ids];
      [ids[i], ids[j]] = [ids[j], ids[i]];
      flushSync(() => setDrag({ id, ids }));
    };
    setDrag({ id, ids });
    track(
      ev => {
        const i = ids.indexOf(id);
        if (i > 0 && ev.clientY < half(i - 1)) swap(i, i - 1);
        else if (i < ids.length - 1 && ev.clientY > half(i + 1)) swap(i, i + 1);
      },
      ok => {
        setDrag(null);
        if (ok) save(ids, id);
      },
    );
  };
  const key = (e, id) => {
    const d = { ArrowUp: -1, ArrowDown: 1 }[e.key],
      i = now.indexOf(id),
      j = i + d;
    if (!d) return;
    e.preventDefault();
    if (j < 0 || j >= now.length) return;
    const ids = [...now];
    [ids[i], ids[j]] = [ids[j], ids[i]];
    save(ids, id);
  };
  return { list, ids: drag?.ids ?? now, drag: drag?.id, start, key };
}
