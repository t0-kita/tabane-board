// 勤怠と働く時間。勤怠のCSVから、工場の働く時間と、今いる人を決める
import { useState } from 'react';
import { act, setProc } from '../actions.js';
import { E } from '../lib/engine.js';
import { away, PRES } from '../lib/factory.js';
import { readTime, hm, timeValue, span2, hm2, md, youbi } from '../lib/format.js';
import { Attendance } from './Attendance.jsx';
import { Holidays } from './Holiday.jsx';
import { useApp, tryToast } from '../store.js';
import { Err } from '../ui/bits.jsx';

export function Staff() {
  const { st } = useApp(),
    [at, setAt] = useState('');
  const submit = e => {
    e.preventDefault();
    tryToast(c => E.setOver(c, readTime(at)), `今日の終業を${hm(readTime(at))}にしました`);
  };
  return (
    <div id="staff-part">
      <Today />
      <form className="row" noValidate style={{ marginTop: 14 }} onSubmit={submit}>
        <label style={{ flex: '0 1 200px' }}>
          今日だけ終業を変える
          <input type="time" value={at} onChange={e => setAt(e.target.value)} />
        </label>
        <button style={{ alignSelf: 'end' }}>変える</button>
        <span className="sub" style={{ alignSelf: 'end' }}>残業は{hm(st.base.close + st.base.extra)}までです</span>
        {st.over?.date === st.date && (
          <button
            type="button"
            style={{ alignSelf: 'end' }}
            onClick={() => {
              act.ovX();
              setAt('');
            }}
          >
            元に戻す
          </button>
        )}
      </form>
      <Attendance />
      <Week />
      <Holidays />
      <Hours />
    </div>
  );
}
// ふだんの働く時間。打っている途中は f に持ち、保存するまで反映しない
function Hours() {
  const { st } = useApp(),
    [edit, setEdit] = useState(null),
    [er, setEr] = useState(''),
    b = st.base,
    no = !b.lunch[1],
    t = timeValue;
  const f = edit ?? { extra: String(b.extra / 3600), open: t(b.open), close: t(b.close), no, a: no ? '' : t(b.lunch[0]), b: no ? '' : t(b.lunch[1]) };
  const change = p => {
    const n = { ...f, ...p };
    setEdit(!n.no && !n.a && !n.b ? { ...n, a: '12:00', b: '13:00' } : n);
  };
  const on = k => ({ type: 'time', value: f[k], onChange: e => change({ [k]: e.target.value }) });
  const submit = e => {
    e.preventDefault();
    const er = setProc(
      { do: 'hours', open: readTime(f.open), close: readTime(f.close), lunch: f.no ? [0, 0] : [readTime(f.a), readTime(f.b)], extra: Number(f.extra) * 3600 },
      'ふだんの時間を変えました',
    );
    setEr(er);
    if (!er) setEdit(null);
  };
  return (
    <>
      <h2>ふだんの働く時間</h2>
      <p className="sub">勤怠のデータがない日は、この時間で動きます。</p>
      <form noValidate style={{ maxWidth: 560 }} onSubmit={submit}>
        <div className="hrs">
          <label>
            始業
            <input {...on('open')} />
          </label>
          <label>
            終業
            <input {...on('close')} />
          </label>
          <label>
            昼休みの始まり
            <input {...on('a')} disabled={f.no} />
          </label>
          <label>
            昼休みの終わり
            <input {...on('b')} disabled={f.no} />
          </label>
          <label>
            残業の上限
            <select value={f.extra} onChange={e => change({ extra: e.target.value })}>
              {[...new Set([0, 0.5, 1, 1.5, 2, 2.5, 3, 4, b.extra / 3600])].sort((x, y) => x - y).map(x => (
                <option key={x} value={x}>{x ? `${x}時間（${hm(b.close + x * 3600)}まで）` : '残業なし'}</option>
              ))}
            </select>
          </label>
        </div>
        <span className="chk">
          <label>
            <input type="checkbox" checked={f.no} onChange={e => change({ no: e.target.checked })} />
            昼休みなし
          </label>
        </span>
        <p className="sub">終業と昼休みは今日から、始業は次の日から変わります。</p>
        <Err>{er}</Err>
        <button className="go">ふだんの時間を保存する</button>
      </form>
    </>
  );
}
function Today() {
  const { st } = useApp();
  const day = st.att[st.date] || {},
    names = Object.keys(day),
    here = names.filter(o => ['work', 'plan', 'break'].includes(E.presence(st, o))).length,
    ov = st.over && st.over.date === st.date,
    any = Object.keys(st.att).length;
  return (
    <>
      <h2>{st.hours.off ? '今日は休みです' : names.length ? `いま${here}人が工場にいます` : '今日の勤怠はまだありません'}</h2>
      <p>
        今日の働く時間は <b>{span2(st.hours)}</b> です。
        {ov ? '終業は今日だけ変えています。' : any && st.useAtt && names.length ? '勤怠に合わせています。' : ''}
      </p>
      {names.length ? (
        <table>
          <tbody>
            <tr>
              <th>名前</th>
              <th>いま</th>
              <th>今日の時間</th>
              <th>担当の機械</th>
            </tr>
            {names.map(o => {
              const p = E.personDay(st, o, st.date),
                k = E.presence(st, o),
                ms = st.machines.filter(m => m.op === o && m.on);
              return (
                <tr key={o}>
                  <td>
                    <b>{o}</b>
                  </td>
                  <td>{away(o) && ms.length ? <span className="bad">{PRES[k]}</span> : PRES[k]}</td>
                  <td>
                    {!p || p.off
                      ? ''
                      : `${hm2(p.in)}〜${p.out != null ? hm2(p.out) + (p.left || p.src === 'shift' ? '' : '（予定）') : ''}`}
                  </td>
                  <td>{ms.map(m => m.name).join('、')}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {any ? (
        <div className="pick" style={{ marginTop: 16 }} role="group" aria-label="働く時間の決め方">
          <button onClick={() => act.useAtt(true)} aria-pressed={st.useAtt}>
            働く時間を勤怠に合わせる
          </button>
          <button onClick={() => act.useAtt(false)} aria-pressed={!st.useAtt}>
            ふだんの時間で動かす
          </button>
        </div>
      ) : null}
    </>
  );
}

function Week() {
  const { st } = useApp();
  const ds = Array.from({ length: 7 }, (_, n) => E.addDays(st.date, n)).filter(d => st.att[d]);
  return ds.length ? (
    <>
      <h2>これから7日間</h2>
      <table>
        <tbody>
          <tr>
            <th>日付</th>
            <th>出る人</th>
            <th>働く時間</th>
          </tr>
          {ds.map(d => {
            const on = Object.keys(st.att[d]).filter(o => {
              const p = E.personDay(st, o, d);
              return p && !p.off;
            });
            return (
              <tr key={d}>
                <td>
                  {md(d)}（{youbi(d)}）
                </td>
                <td>
                  {on.length ? (
                    <>
                      {on.length}人 <span className="sub">{on.join('、')}</span>
                    </>
                  ) : null}
                </td>
                <td>{span2(E.hoursOf(st, d))}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  ) : null;
}
