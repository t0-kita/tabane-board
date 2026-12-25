// 止まった理由（長い順）。機械の問題と、それ以外を色と文字で分ける
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { mc } from '../lib/factory.js';
import { mins, num } from '../lib/format.js';
import { useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';

// 同じ言葉に見える2つを、行の名前で区別する
const NAME = { 材料切れ: '材料切れ（加工中に機械が止まった）', 材料待ち: '材料待ち（加工を始められない）' };

function Bars({ rows, sec }) {
  const [pick, setPick] = useState('');
  let sum = 0;
  return (
    <ul className="stp">
      {rows.map(x => {
        sum += x.sec;
        return (
          <li key={x.k}>
            <button aria-expanded={pick === x.k} onClick={() => setPick(pick === x.k ? '' : x.k)}>
              <span><b>{NAME[x.k] || x.k}</b>{x.bad && <span className="sub">　機械の問題</span>}</span>
              <i className={x.bad ? 'stop' : 'setup'} style={{ width: `${(x.sec / rows[0].sec) * 100}%` }} />
              <span className="n"><b>{mins(x.sec)}</b>{x.n !== null && `・${num(x.n)}回`}<br /><span className="sub">上からの合計で{num((sum / sec) * 100)}%</span></span>
            </button>
            {pick === x.k && <p>{x.by.map(b => `${mc(b.id).name} ${mins(b.sec)}${b.n !== null ? `（${num(b.n)}回）` : ''}`).join('、')}</p>}
          </li>
        );
      })}
    </ul>
  );
}

export default function Stops() {
  const { st } = useApp(), [days, setDays] = useState(7);
  const D = E.stopSum(st, E.addDays(st.date, 1 - days)), top = D.stops[0], span = days === 1 ? '今日' : `この${days}日間`;
  return (
    <>
      <h1>{top ? `${span}、一番長く止まった理由は「${top.k}」で、${mins(top.sec)}です` : `${span}、機械を止めた記録はありません`}</h1>
      <p>上の理由ほど、減らしたときに止まる時間が大きく減ります。</p>
      <div className="pick" role="group" aria-label="見る期間">
        {[1, 7, 30].map(d => <button key={d} aria-pressed={d === days} onClick={() => setDays(d)}>{d === 1 ? '今日' : `${d}日間`}</button>)}
      </div>
      {top && (
        <>
          <h2>止まった理由（長い順）</h2>
          <p><b>合計 {mins(D.sec)}</b></p>
          <p className="sub">「日ごとの実績」の「機械が止まった時間」と同じ数え方です。理由を押すと、どの機械で止まったかが出ます。</p>
          <div className="key">
            <span><i className="stop" />機械の問題 {mins(D.bad)}</span>
            <span><i className="setup" />そのほか（確認・点検など） {mins(D.sec - D.bad)}</span>
          </div>
          <Bars rows={D.stops} sec={D.sec} />
        </>
      )}
      {D.waits.length > 0 && (
        <>
          <h2>段取りと待ち（長い順）</h2>
          <p><b>合計 {mins(D.wait)}</b></p>
          <p className="sub">機械を止めた時間とは別に数えています。</p>
          <Bars rows={D.waits} sec={D.wait} />
        </>
      )}
      <h2>機械の問題の、起きやすさと直る早さ</h2>
      <p>「問題と問題の間」が短い機械は、よく止まります。「直るまで」が長い機械は、直すのに手間取っています。昼休みは引いています。</p>
      <CardTable className="mid">
        <tr>
          <th>機械</th>
          <th className="n">加工した時間</th>
          <th className="n">問題の回数</th>
          <th className="n">問題と問題の間</th>
          <th className="n">直るまで</th>
        </tr>
        {D.mach.map(x => (
          <tr key={x.id}>
            <td><b>{mc(x.id).name}</b>{x.open && <span className="bad">　停止中</span>}</td>
            <td className="n">{x.run ? mins(x.run) : '—'}</td>
            <td className="n">{num(x.n)}回</td>
            <td className="n">{x.mtbf === null ? '—' : <>{mins(x.mtbf)}{x.few && <span className="sub">（目安）</span>}</>}</td>
            <td className="n">{x.mttr === null ? '—' : <>{mins(x.mttr)}{x.few && <span className="sub">（目安）</span>}</>}</td>
          </tr>
        ))}
      </CardTable>
      <p className="sub">問題が{E.FEW}回より少ない機械は、たまたまの差が大きいので「目安」と出します。</p>
      <Details summary="計算のしかた">
        <p className="sub">問題と問題の間（平均故障間隔、MTBF）＝ 加工した時間 ÷ 問題の回数。加工した時間は、稼働の％と同じ数え方です。段取り・待ち・停止は入りません。</p>
        <p className="sub">直るまで（平均復旧時間、MTTR）＝ 直った問題の、止めてから再開するまでの時間の平均。昼休みは引き、まだ止まっている分は入れません。</p>
        <p className="sub">機械の問題に数えるのは、{E.TROUBLE.join('、')}と、機械から届いた番号だけの異常です。寸法の確認、点検、材料切れは、機械の問題に入れません。</p>
        <p className="sub">翌日まで続いた停止は、1回と数えます。夜の時間は入れません。理由ごとの時間には、昼休みに止まっていた時間も入ります。</p>
        <p className="sub">材料切れは、加工の途中で機械が材料切れを知らせて止まった時間です。材料待ちは、材料が足りず、次の加工を始められない時間です。</p>
        <p className="sub">段取りと待ちは、時間だけを出します。初品の確認は、標準の{E.FIRST / 60}分までは段取りに入れ、それを過ぎて待った分を「初品の確認待ち」とします。空き、昼休み、予定した停止、通信断、手作業の工程は入れません。</p>
      </Details>
    </>
  );
}
