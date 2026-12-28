// 設備総合効率。機械ごとに、仕事があった時間のうち、よい物を標準の速さで作れた割合
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { mc } from '../lib/factory.js';
import { mins, num } from '../lib/format.js';
import { useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';

const pc = v => (v === null ? '—' : `${num(v * 100)}%`);
const NEXT = { time: ['', 'stops', '止まった理由を見る'], perf: ['加工の速さ', 'staff', '担当者の係数と掛け持ちを見る'], good: ['不良（見つけた工程）', 'defect', '不良の記録を見る'] };

// 時間の損は、一番長いものの名前を出す
const lossName = x => (x.worst === 'time' ? x.parts.filter(p => p.k !== '加工').sort((a, b) => b.sec - a.sec)[0].k : NEXT[x.worst][0]);

export default function Oee() {
  const { st } = useApp(), [days, setDays] = useState(7), [open, setOpen] = useState('');
  const L = E.oee(st, E.addDays(st.date, 1 - days)), on = L.filter(x => x.load), off = L.filter(x => !x.load);
  const low = on.filter(x => x.all !== null).sort((a, b) => a.all - b.all)[0], span = days === 1 ? '今日' : `この${days}日間`, max = Math.max(1, ...on.map(x => x.load));
  return (
    <>
      <h1>{low ? `${span}、設備総合効率が一番低いのは${mc(low.id).name}で、${pc(low.all)}です` : `${span}の設備総合効率は、まだ出せません`}</h1>
      <p>仕事があった時間（空きを除く）のうち、よい物を標準の速さで作れた割合です。時間・速さ・不良の、どこで損をしているかを見ます。</p>
      <div className="pick" role="group" aria-label="見る期間">
        {[1, 7, 30].map(d => <button key={d} aria-pressed={d === days} onClick={() => setDays(d)}>{d === 1 ? '今日' : `${d}日間`}</button>)}
      </div>
      {on.length > 0 && (
        <>
          <CardTable className="mid">
            <tr>
              <th>機械</th>
              <th className="n">設備総合効率</th>
              <th className="n">時間（時間稼働率）</th>
              <th className="n">速さ（性能）</th>
              <th className="n">良品率</th>
              <th>一番の損</th>
            </tr>
            {on.map(x => (
              <tr key={x.id}>
                <td><b>{mc(x.id).name}</b></td>
                <td className="n"><b>{pc(x.all)}</b>{x.few && x.all !== null && <span className="sub">（目安）</span>}</td>
                <td className="n">{pc(x.time)}</td>
                <td className="n">{pc(x.perf)}</td>
                <td className="n">{pc(x.good)}</td>
                <td>{x.worst ? <><b>{lossName(x)}</b><br /><a href={'#' + NEXT[x.worst][1]} aria-label={`${mc(x.id).name}の${NEXT[x.worst][2]}`}>{NEXT[x.worst][2]}</a></> : '—'}</td>
              </tr>
            ))}
          </CardTable>
          <p className="sub">時間稼働率は「日ごとの実績」の稼働の％と、割る時間が違うので、数字も違います。ここでは、仕事がなかった「空き」を除いて割ります。</p>
          {on.some(x => x.perf > 1) && <p>性能が100%を超えた機械は、1本あたりの時間が実際より長く決めてあるようです。<a href="#process">工程・機械</a>で見直してください。掛け算では100%として計算しています。</p>}
          {on.some(x => x.few) && <p className="sub">仕事があった時間が{E.OEE_MIN / 3600}時間より短い機械は、たまたまの差が大きいので「目安」と出します。</p>}
          <h2>仕事があった時間の使い方</h2>
          <p className="sub">帯の長さが、仕事があった時間です。仕事がなかった「空き」は入れません。押すと内訳が出ます。</p>
          <ul className="stp">
            {on.map(x => (
              <li key={x.id}>
                <button aria-expanded={open === x.id} onClick={() => setOpen(open === x.id ? '' : x.id)}>
                  <b>{mc(x.id).name}</b>
                  <span className="track" style={{ width: `${(x.load / max) * 100}%` }}>
                    {x.parts.map((p, i) => <i key={p.k} className={p.c} style={{ left: `${(x.parts.slice(0, i).reduce((a, q) => a + q.sec, 0) / x.load) * 100}%`, width: `${(p.sec / x.load) * 100}%` }} />)}
                  </span>
                  <span className="n"><b>{mins(x.load)}</b><br /><span className="sub">うち加工 {mins(x.run)}</span></span>
                </button>
                {open === x.id && <p>{x.parts.map(p => `${p.k} ${mins(p.sec)}`).join('、')}{x.idle > 0 ? `。ほかに、空き ${mins(x.idle)}（計算に入れません）` : ''}</p>}
              </li>
            ))}
          </ul>
          <div className="key">
            <span><i className="run" />加工</span>
            <span><i className="setup" />段取り・確認待ち</span>
            <span><i className="material" />材料と前の工程の待ち</span>
            <span><i className="stop" />止まった時間・運転OFF</span>
          </div>
        </>
      )}
      {off.length > 0 && <p className="sub">{off.map(x => mc(x.id).name).join('、')}は、{span}、加工する仕事がありませんでした。</p>}
      <Details summary="計算のしかた">
        <p className="sub">設備総合効率（OEE）＝ 時間稼働率 × 性能 × 良品率。ほかの工場と比べるより、同じ機械の先週と今週を比べるのに向いています。</p>
        <p className="sub">時間稼働率 ＝ 加工した時間 ÷ 仕事があった時間。「日ごとの実績」の稼働の％とは、分母が違います（空きを外し、昼休みに止まっていた時間も外します）。</p>
        <p className="sub">性能 ＝ 標準の時間（1本あたりの時間 × できた本数）÷ 加工した時間。段取りは入れません。担当者の係数や、1人で2台を見ている間の遅れは、ここに出ます。通信が切れていた間と、この画面ができる前の分は入りません。</p>
        <p className="sub">良品率 ＝ 1 − 不良の本数 ÷ 作った本数。「不良の記録」と同じ数え方ですが、出荷したあとに現場で見つかった不良は入れません。不良を見つけた工程の機械に数えるので、原因の工程とは限りません。</p>
        <CardTable className="mid">
          <tr><th>時間の種類</th><th>数え方</th></tr>
          {[
            ['段取り、初品の確認待ち', '損に数える'],
            ['材料待ち、前の工程待ち', '損に数える'],
            ['機械の問題（材料の絡み、部品の交換、機械のエラーなど）', '損に数える'],
            ['そのほかの停止（寸法の確認、材料切れ、予定に入れずに止めた点検）', '損に数える'],
            ['加工の途中で運転OFF（PLCとつないでいるときだけ）', '損に数える'],
            ['先に予定へ入れた点検など', '外す'],
            ['昼休み、仕事の時間の外、記録のない時間', '外す'],
            ['空き（加工する仕事がない、始める日を待っている、機械側の許可がOFF）', '外して、別に出す'],
          ].map(([a, b]) => <tr key={a}><td>{a}</td><td>{b}</td></tr>)}
        </CardTable>
        <p className="sub">手作業の工程は入れません。</p>
      </Details>
    </>
  );
}
