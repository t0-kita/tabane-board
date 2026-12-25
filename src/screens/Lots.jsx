// 入荷とミルシート。届いた材料のヒート番号と、どの現場に使ったか
import { useState } from 'react';
import { csv } from '../csv.js';
import { E } from '../lib/engine.js';
import { mt, nS, siteJobs } from '../lib/factory.js';
import { md, num } from '../lib/format.js';
import { tryToast, useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Field } from '../ui/Field.jsx';

const setLot = (x, ch, msg) => tryToast(c => E.setLot(c, x.id, ch), msg);

export default function Lots() {
  const { st } = useApp(), [q, setQ] = useState(''), key = E.heatText(q);
  const lots = st.lots.filter(x => !x.off).reverse(), no = lots.filter(x => !x.sheet).length, l = lots.filter(x => !key || x.heat.includes(key));
  const sites = st.sites
    .map(s => ({ s, all: siteJobs(st, s.id).length, jobs: siteJobs(st, s.id).filter(j => j.issued).map(j => ({ j, h: E.heatsOf(st, j) })).filter(x => !key || x.h.heats.some(h => h.includes(key))) }))
    .filter(x => x.jobs.length)
    .sort((a, b) => !!a.s.shippedAt - !!b.s.shippedAt || E.dueAt(st, a.s) - E.dueAt(st, b.s));
  return (
    <>
      <h1>{no ? `ミルシートを受け取っていない入荷が${no}件あります` : '入荷とミルシート'}</h1>
      <p>届いた材料のヒート番号と、それをどの現場に使ったかを記録します。</p>
      <label style={{ maxWidth: 320 }}>
        ヒート番号で探す
        <input type="search" autoComplete="off" value={q} onChange={e => setQ(e.target.value)} />
      </label>
      <h2>入荷の記録</h2>
      {l.length ? (
        <div className="scroll">
          <CardTable className="mid" style={{ minWidth: 820 }}>
            <tr>
              <th>入荷日</th>
              <th>材料</th>
              <th className="n">本数</th>
              <th style={{ paddingLeft: 20 }}>ヒート番号</th>
              <th>ミルシート</th>
              <th>ミルシートの番号</th>
            </tr>
            {l.slice(0, 100).map(x => (
              <tr key={x.id}>
                <td>{md(x.d)}</td>
                <td>
                  {mt(x)}
                  <br />
                  <span className="sub">
                    {x.vendor || '仕入れ先は未定'}
                    {x.po ? `、発注書 ${x.po}` : ''}
                  </span>
                </td>
                <td className="n">
                  {num(x.qty)}
                  <br />
                  <span className="sub">残り {num(E.leftOf(st, x))}</span>
                </td>
                <td style={{ paddingLeft: 20 }}>
                  <Field value={x.heat} maxLength={20} autoComplete="off" placeholder="未記入" style={{ width: 150 }} onCommit={v => setLot(x, { heat: v }, 'ヒート番号を変えました')} aria-label={`${md(x.d)}に届いた${mt(x)}のヒート番号`} />
                </td>
                <td>
                  <span className="chk">
                    <label>
                      <input type="checkbox" checked={x.sheet} onChange={e => setLot(x, { sheet: e.target.checked }, e.target.checked ? 'ミルシートを受け取ったことにしました' : 'ミルシートを「まだ」に戻しました')} />
                      {x.sheet ? '受け取った' : <span className="bad">まだ</span>}
                    </label>
                  </span>
                </td>
                <td>
                  <Field value={x.cert} maxLength={30} autoComplete="off" style={{ width: 150 }} onCommit={v => setLot(x, { cert: v }, 'ミルシートの番号を変えました')} aria-label={`${md(x.d)}に届いた${mt(x)}のミルシートの番号`} />
                </td>
              </tr>
            ))}
          </CardTable>
        </div>
      ) : (
        <p>{key ? 'その番号の入荷はありません。' : 'まだありません。「発注」で「届いた」を押すと、ここに残ります。'}</p>
      )}
      {l.length > 100 ? <p className="sub">新しい順に100件まで出しています。古いものは、ヒート番号で探してください。</p> : null}
      <h2>現場ごとの、使った材料</h2>
      <p className="sub">先に入荷した材料から使ったとみなして出しています。実際と違うときは、ヒート番号を書き換えてください（複数は「、」で区切ります。空にすると元に戻ります）。</p>
      {sites.length
        ? sites.slice(0, 50).map(({ s, all, jobs }) => {
            const rest = key ? 0 : all - jobs.length; // まだ材料を出していない加工
            const bad = jobs.filter(x => x.h.lack || !x.h.sheet).length;
            return (
              <Details
                key={s.id + !!key}
                defaultOpen={!!key}
                summary={
                  <>
                    <b>{nS(s)}</b>（{s.shippedAt ? `${md(s.shippedOn)}に出荷` : `${md(s.date)}に出荷の予定`}、{key ? `その番号を使った加工${jobs.length}件` : `加工${all}件のうち、始めた${jobs.length}件`}）{bad ? <span className="bad">確認が必要なもの {bad}件</span> : rest ? '始めた分のミルシートはそろっています' : 'ミルシートはそろっています'}{rest ? <span className="sub">。まだ始めていない{rest}件は、材料が決まっていません</span> : null}
                  </>
                }
              >
                <div className="scroll">
                  <CardTable className="mid" style={{ maxWidth: 760 }}>
                    <tr>
                      <th>加工</th>
                      <th>材料</th>
                      <th>ヒート番号</th>
                      <th>ミルシート</th>
                    </tr>
                    {jobs.map(({ j, h }) => (
                      <tr key={j.id}>
                        <td>
                          {E.tagNo(j)} {j.part}
                        </td>
                        <td>
                          D{j.dia} {j.g}
                        </td>
                        <td>
                          <Field value={h.heats.join('、')} maxLength={200} autoComplete="off" placeholder="不明" style={{ width: 220 }} onCommit={v => tryToast(c => E.setHeat(c, j.id, v), `${j.part}のヒート番号を変えました`)} aria-label={`${E.tagNo(j)} ${j.part}のヒート番号`} />
                          {h.own ? <span className="sub"> 人が入力</span> : h.lack && h.heats.length ? <span className="bad"> ほかに不明分あり</span> : null}
                        </td>
                        <td>{h.sheet ? 'そろっている' : <span className="bad">{h.lack ? '確認できません' : 'まだ'}</span>}</td>
                      </tr>
                    ))}
                  </CardTable>
                </div>
              </Details>
            );
          })
        : <p>{key ? 'その番号を使った現場はありません。' : '加工を始めると、ここに出ます。'}</p>}
      <p className="row" style={{ marginTop: 14 }}>
        <button onClick={csv.lots}>入荷の記録をCSVでコピーする</button>
        <button onClick={csv.heats}>現場ごとの材料をCSVでコピーする</button>
      </p>
    </>
  );
}
