// 不良の記録。いつ・どの加工で・なぜ出たか
import { useState } from 'react';
import { canMark, canSite } from '../dialogs/defect.jsx';
import { E } from '../lib/engine.js';
import { nS, site, spec } from '../lib/factory.js';
import { dayDiff, hm, md, num, yenR } from '../lib/format.js';
import { openDlg, tryToast, useApp } from '../store.js';
import { Details } from '../ui/Details.jsx';

// 1件の不良に付けた対策の、今の様子
function Fix({ st, x }) {
  const f = x.fix;
  if (!f) return <b>対策なし</b>;
  const n = E.fixAgain(st, x), next = E.nextFix(st, x), days = f.done ? -dayDiff(f.done) : 0;
  return (
    <>
      <b>対策：{f.what}</b>（{f.done ? `${md(f.done)}に済み` : <span className={f.due < st.date ? 'bad' : undefined}>期限 {md(f.due)}{f.due < st.date && '、過ぎています'}</span>}、担当：{f.who}）
      <br />
      <span className="sub">原因は{f.m4}{f.cause && `：${f.cause}`}</span>
      {f.done && <><br />{n ? <><b className="bad">済んでから、同じ機械で同じ不良が{num(n)}件</b>{next && `。次の対策：${next.what}（${next.done ? `${md(next.done)}に済み` : `期限 ${md(next.due)}`}）`}</> : days ? `済んでから${num(days)}日、再発なし` : '今日済んだばかりです。効き目は、これから分かります'}</>}
    </>
  );
}

export default function Defect() {
  const { st } = useApp(), [days, setDays] = useState(7), from = days ? E.addDays(st.date, 1 - days) : '', span = days ? `この${days}日間` : 'これまで', D = E.defectSum(st, from), max = D.why[0]?.n || 1;
  const none = st.defects.filter(x => !x.fix && E.ownBad(x)).length;
  const mName = id => E.byId(st.machines, id).name;
  return (
    <>
      <h1>{D.n ? `${span}の不良は${num(D.n)}本${D.rate === null ? 'です' : `、不良率は${num(D.rate * 100, 1)}%です`}` : `${span}に、${D.other ? '工場の不良' : '不良の記録'}はありません`}</h1>
      <p>不良を記録すると、その本数だけ作り直しに足し、材料と終わる見込みも計算し直します。出荷したあとに現場で見つかった不良は、記録だけを残します。</p>
      {D.n > 0 && D.rate === null && <p className="sub">期間の中で切った本数より不良が多いので、不良率は出せません。前に作った物の不良が、現場で見つかったためです。</p>}
      {D.other > 0 && <p>{D.n > 0 && 'ほかに、'}工場の不良ではないとした物が{num(D.other)}本あります。不良率には入れていません。</p>}
      {none > 0 && <p><b>対策が決まっていない不良が{num(none)}件あります</b>{none > D.none && `（${D.none ? `うち${num(none - D.none)}件は、` : ''}${days}日以上前）`}。{D.none > 0 && '下の「記録」から、対策を書けます。'}{none > D.none && <button className="lk" onClick={() => setDays(0)}>これまで全部を見る</button>}</p>}
      {D.again > 0 && <p className="bad">対策が済んだあとに、また出た不良が{num(D.again)}件あります。</p>}
      <div className="row">
        {(canMark(st).length > 0 || canSite(st).length > 0) && <button className="go" onClick={() => openDlg('defect')}>不良を記録する</button>}
        <div className="pick" role="group" aria-label="見る期間" style={{ margin: 0 }}>
          {[7, 30, 0].map(d => <button key={d} aria-pressed={d === days} onClick={() => setDays(d)}>{d ? `${d}日間` : 'これまで全部'}</button>)}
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
          <p className="sub">率は、その機械や担当者が作った本数のうち、不良として見つかった割合です。機械と担当者は、不良を見つけた工程で数えます。原因の工程とは限りません。現場で見つかった不良は、記録したときに選んだ工程で数えます。</p>
          <ul className="ll" style={{ maxWidth: 560 }}>
            {[...D.mid.map(x => ({ ...x, t: mName(x.k) })), ...D.op.map(x => ({ ...x, t: x.k + 'さん' }))].map(x => (
              <li key={x.k}><b>{x.t}</b><span className="n">{num(x.n)}本{x.rate !== null && `（${num(x.rate * 100, 1)}%）`}</span></li>
            ))}
          </ul>
        </>
      )}
      {D.list.length > 0 && (
        <>
          <h2>記録</h2>
          <ul className="ll">
            {[...D.list].reverse().slice(0, 100).map(x => {
              const j = E.byId(st.jobs, x.jobId);
              return (
                <li key={x.id}>
                  <div>
                    <b>{x.why} {num(x.n)}本</b>　{E.FOUND[x.at]}、{mName(x.mid)}{x.op && `（${x.op}さん）`}
                    <br />
                    {nS(site(j))} {j.part}、絵符 {E.tagNo(j)}
                    <br />
                    <span className="sub">{spec(j)}、ヒート番号 {x.heat || '不明'}、{x.at === 'site' ? `${md(site(j).shippedOn)}に出荷、${md(x.madeOn)}に加工` : x.to === 'cut' ? `${num(x.len)}mmに切って端材へ` : x.to === 'scrap' ? 'くず' : x.to === 'part' ? '切った物は残っていた' : x.to ? '材料は残っていた' : '材料も残っていない'}</span>
                    {x.at === 'site' && [['ours', '工場の不良か', E.OURS], ['fee', '費用の負担', E.FEE]].map(([k, t, L]) => <label key={k} className="fee">{t}<select value={x[k]} onChange={e => tryToast(c => E.setSiteBad(c, x.id, k, e.target.value), `${t}を「${L[e.target.value]}」にしました`)}>{Object.entries(L).map(([v, n]) => <option key={v} value={v}>{n}</option>)}</select></label>)}
                  </div>
                  <div className="n">{md(x.d)} {hm(x.t)}<br /><span className="sub">約{yenR(E.defectYen(st, x))}</span><br /><button onClick={() => openDlg('trace', { jobs: [j.id] })} aria-label={`${E.tagNo(j)} ${j.part}をたどる`}>この束をたどる</button></div>
                  {(x.fix || E.ownBad(x)) && <div className="fxl"><p><Fix st={st} x={x} /></p><button onClick={() => openDlg('fix', { id: x.id })} aria-label={`${md(x.d)}の${x.why} ${E.tagNo(j)}の${x.fix ? '対策を直す' : '対策を書く'}`}>{x.fix ? '対策を直す' : '対策を書く'}</button></div>}
                </li>
              );
            })}
          </ul>
        </>
      )}
      <Details summary="計算のしかた">
        <p className="sub">不良率 ＝ 不良の本数 ÷ 切った本数。切った本数には、不良と作り直しの分も入ります。現場で見つかった不良は、見つけた日で数えます。工場の不良ではないとした分は入れません。</p>
        <p className="sub">できた本数は、機械が数えた本数から不良を引いた数です。曲げで不良が出たときは、切断からやり直します。</p>
        <p className="sub">金額は、使った材料（端材にした分は引く）と、見つけた工程までの機械と人の時間から出した目安です。原価には、作り直しに実際に使った材料と時間が入るので、原価の増えた分とは合わないことがあります。現場で見つかった不良の金額は、同じ物を作ったときの目安で、出荷した現場の原価には入れません。</p>
        <p className="sub">仕入れた材料そのものの不良は、「在庫を動かす」の「不良・曲がり」で記録します。ここには入りません。</p>
        <p className="sub">再発は、対策が済んだあとに、同じ機械で同じ理由の不良が出た件数です。見つけた工程の機械で数えるので、原因の工程がちがうと、当てはまらないことがあります。現場で見つかった不良は、対策が済んだ日よりあとに作った物だけを数えます。</p>
      </Details>
    </>
  );
}
