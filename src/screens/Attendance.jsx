// 勤怠のCSVの取り込み。読んだ中から、工場で働く人だけを選んで取り込む
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { readText } from '../lib/files.js';
import { md } from '../lib/format.js';
import { app, useApp, commit } from '../store.js';
import { joinBr, Err } from '../ui/bits.jsx';

function sample(kind) {
  const { st } = app;
  const P = [
      ['001', '佐藤', '太郎'],
      ['002', '田中', '花子'],
      ['003', '鈴木', '一郎'],
      ['010', '山本', '次郎'],
    ],
    sl = d => d.replaceAll('-', '/');
  if (kind === 'shift')
    return (
      '従業員番号,苗字,名前,日付,勤怠区分,勤務パターン,開始時刻,終了時刻,休憩開始時刻,休憩終了時刻\n' +
      Array.from({ length: 7 }, (_, n) => E.addDays(st.date, n))
        .flatMap((d, n) =>
          P.map((p, i) => {
            const w = n && [0, 6].includes(new Date(d + 'T00:00:00Z').getUTCDay()),
              t = w
                ? ['所定休日', '', '', '', '', '']
                : ['平日', i === 3 ? '事務' : '通常', i === 3 ? '9:00' : '8:00', i === 3 ? '18:00' : '17:00', '12:00', '13:00'];
            return [...p, sl(d), ...t].join(',');
          }),
        )
        .join('\n')
    );
  const t = (p, h, k) => [...p, sl(st.date), sl(st.date), h, k].join(',');
  return [
    '従業員番号,苗字,名前,打刻所属日,打刻日,打刻時刻,打刻種別',
    t(P[0], '07:52', '出勤'),
    t(P[1], '07:58', '出勤'),
    t(P[2], '08:01', '出勤'),
    t(P[2], '10:00', '退勤'),
  ].join('\n');
}
export function Attendance() {
  const [att, setAtt] = useState(null),
    [round, setRound] = useState(0);
  const show = text => {
    setAtt(E.parseAttendance(text));
    setRound(round + 1);
  };
  const pick = async e => {
    const f = e.target.files[0];
    if (f) show(await readText(f));
  };
  return (
    <>
      <h2>勤怠のCSVを取り込む</h2>
      <p>マネーフォワード クラウド勤怠から出したCSVを選びます。シフトで働く時間と休みの日が、出勤簿で今いる人が決まります。</p>
      <p>
        <label>
          CSVファイル
          <input key={att ? 'file' : 'empty'} type="file" accept=".csv,.txt,.tsv" onChange={pick} />
        </label>
      </p>
      {att &&
        (att.kind && att.people.length ? (
          <Preview key={round} att={att} setAtt={setAtt} />
        ) : (
          <p className="bad">{att.errors[0] || '読み取れる行がありません。'}</p>
        ))}
      <details>
        <summary>CSVの出し方と見本</summary>
        <p>
          <b>シフト：</b>上長メニューの「シフト管理」にある「CSVで一括更新」から、「CSV作成」で出します。
        </p>
        <p>
          <b>出勤簿：</b>
          全権管理者メニューの「連携」にある「エクスポート」から、「出勤簿データ」を出します。時間フォーマットは「時刻」、出力単位は工場の人だけに絞ると確認が楽です。
        </p>
        <p className="row">
          <button onClick={() => show(sample('shift'))}>シフトの見本で試す</button>
          <button onClick={() => show(sample('punch'))}>打刻の見本で試す</button>
        </p>
      </details>
    </>
  );
}
function Preview({ att, setAtt }) {
  const { st } = useApp(),
    p = att.people,
    err = att.errors,
    [who, setWho] = useState(() => {
      const l = p.map((_, i) => i),
        known = l.filter(i => E.staffFor(st, p[i], p));
      return known.length ? known : l;
    }),
    [er, setEr] = useState('');
  const take = () => {
    let c;
    try {
      c = E.importAttendance(
        app.st,
        att,
        who.map(i => p[i].id),
      );
    } catch (x) {
      return setEr(x.message);
    }
    setAtt(null);
    commit(c, who.length + '人の勤怠を取り込みました');
    scrollTo(0, 0);
  };
  const ds = p.flatMap(x => Object.keys(x.days)).sort();
  return (
    <>
      <p>
        <b>{att.kind === 'shift' ? 'シフト' : '打刻'}</b>を読みました。{p.length}人{ds.length ? `、${md(ds[0])}〜${md(ds.at(-1))}` : ''}
      </p>
      {err.length ? (
        <details>
          <summary>読めなかった行 {err.length}件（取り込みません）</summary>
          <p className="sub">
            {joinBr(err.slice(0, 20))}
            {err.length > 20 ? (
              <>
                <>
                  <br />
                  ほか
                </>
                {err.length - 20}件
              </>
            ) : null}
          </p>
        </details>
      ) : null}
      <p style={{ marginTop: 10 }}>工場で働く人を選んでください。選ばない人のデータは保存しません。</p>
      <div className="chk">
        {p.map((x, i) => {
          const o = E.staffFor(st, x, p);
          return (
            <label key={i}>
              <input
                type="checkbox"
                checked={who.includes(i)}
                onChange={e => setWho(e.target.checked ? [...who, i] : who.filter(x => x !== i))}
              />
              {x.full}
              {o && o !== x.full ? `（担当者「${o}」）` : ''}
            </label>
          );
        })}
      </div>
      <Err>{er}</Err>
      <p className="row">
        <button className="go" onClick={take}>
          取り込む
        </button>
        <button onClick={() => setAtt(null)}>やめる</button>
      </p>
    </>
  );
}
