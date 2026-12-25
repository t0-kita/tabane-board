// 不良の記録。いつ・どの加工で・なぜ出たか
import { useState } from 'react';
import { canMark } from '../dialogs/defect.jsx';
import { E } from '../lib/engine.js';
import { nS, site, spec } from '../lib/factory.js';
import { hm, md, num, yenR } from '../lib/format.js';
import { openDlg, useApp } from '../store.js';
import { Details } from '../ui/Details.jsx';

export default function Defect() {
  const { st } = useApp(), [days, setDays] = useState(7), from = E.addDays(st.date, 1 - days), D = E.defectSum(st, from), max = D.why[0]?.n || 1;
  const mName = id => E.byId(st.machines, id).name;
  return (
    <>
      <h1>{D.n ? `この${days}日間の不良は${num(D.n)}本、不良率は${num(D.rate * 100, 1)}%です` : `この${days}日間に、不良の記録はありません`}</h1>
      <p>不良を記録すると、その本数だけ作り直しに足し、材料と終わる見込みも計算し直します。</p>
      <div className="row">
        {canMark(st).length > 0 && <button className="go" onClick={() => openDlg('defect')}>不良を記録する</button>}
        <div className="pick" role="group" aria-label="見る期間" style={{ margin: 0 }}>
          {[7, 30].map(d => <button key={d} aria-pressed={d === days} onClick={() => setDays(d)}>{d}日間</button>)}
        </div>
      </div>
      {D.n > 0 && (
        <>
          <h2>理由</h2>
          <div className="dfw">
            {D.why.map(x => (
              <div key={x.k}>
                <span>{x.k}</span>
                <i style={{ width: `${(x.n / max) * 100}%` }} />
                <b>{num(x.n)}本（{num((x.n / D.n) * 100)}%）</b>
              </div>
            ))}
          </div>
          <p className="sub">見つけた所：{D.at.map(x => `${E.FOUND[x.k]} ${num(x.n)}本`).join('、')}。材料と、機械と人を合わせて約{yenR(D.yen)}分です。</p>
          <h2>機械と担当者</h2>
          <p className="sub">率は、その機械や担当者が作った本数のうち、不良として見つかった割合です。機械と担当者は、不良を見つけた工程で数えます。原因の工程とは限りません。</p>
          <ul className="ll" style={{ maxWidth: 560 }}>
            {[...D.mid.map(x => ({ ...x, t: mName(x.k) })), ...D.op.map(x => ({ ...x, t: x.k + 'さん' }))].map(x => (
              <li key={x.k}><b>{x.t}</b><span className="n">{num(x.n)}本{x.rate !== null && `（${num(x.rate * 100, 1)}%）`}</span></li>
            ))}
          </ul>
          <h2>記録</h2>
          <ul className="ll">
            {[...D.list].reverse().slice(0, 100).map(x => {
              const j = E.byId(st.jobs, x.jobId);
              return (
                <li key={x.id}>
                  <div>
                    <b>{x.why} {num(x.n)}本</b>　{E.FOUND[x.at]}、{mName(x.mid)}（{x.op}さん）
                    <br />
                    {nS(site(j))} {j.part}、絵符 {E.tagNo(j)}
                    <br />
                    <span className="sub">{spec(j)}、ヒート番号 {x.heat || '不明'}、{x.to === 'cut' ? `${num(x.len)}mmに切って端材へ` : x.to === 'scrap' ? 'くず' : x.to === 'part' ? '切った物は残っていた' : x.to ? '材料は残っていた' : '材料も残っていない'}</span>
                  </div>
                  <div className="n">{md(x.d)} {hm(x.t)}<br /><span className="sub">約{yenR(E.defectYen(st, x))}</span><br /><button onClick={() => openDlg('trace', { jobs: [j.id] })} aria-label={`${E.tagNo(j)} ${j.part}をたどる`}>この束をたどる</button></div>
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Details summary="計算のしかた">
        <p className="sub">不良率 ＝ 不良の本数 ÷ 切った本数。切った本数には、不良と作り直しの分も入ります。</p>
        <p className="sub">できた本数は、機械が数えた本数から不良を引いた数です。曲げで不良が出たときは、切断からやり直します。</p>
        <p className="sub">金額は、使った材料（端材にした分は引く）と、見つけた工程までの機械と人の時間から出した目安です。原価には、作り直しに実際に使った材料と時間が入るので、原価の増えた分とは合わないことがあります。</p>
        <p className="sub">仕入れた材料そのものの不良は、「在庫を動かす」の「不良・曲がり」で記録します。ここには入りません。</p>
      </Details>
    </>
  );
}
