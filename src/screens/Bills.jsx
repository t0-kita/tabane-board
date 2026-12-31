// 請求書。まだ請求していない出荷を、出荷先ごとにまとめて作る
import { Fragment, useState } from 'react';
import { csv } from '../csv.js';
import { showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { BILL, EMB } from '../lib/env.js';
import { nS } from '../lib/factory.js';
import { md, yenR, dayDiff } from '../lib/format.js';
import { tryToast, useApp, openDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';

// 設計変更があった現場の、売値の移り変わり。お客様に額のわけを説明するときに見る
export function SellLog({ s }) {
  const { st } = useApp(), l = E.sellLog(st, E.groupId(s)), y = v => (v === null ? '未登録' : yenR(v)), d = (a, b) => (a === null || b === null ? '' : `（${b > a ? '+' : b < a ? '−' : '±'}${yenR(Math.abs(b - a))}）`);
  if (!l.length) return null;
  return (
    <span className="sub" style={{ display: 'block' }}>
      {s.name}の売値{s.group ? '（分納の全部の回）' : ''}：{l.map((x, i) => `${x.t} ${y(x.y)}${i ? d(l[i - 1].y, x.y) : ''}`).join(' → ')}　<a href="#revise">改訂の記録</a>
    </span>
  );
}
// 分納の回がいくつ並んでも、現場ごとに1回だけ出す
const once = l => l.filter((s, i) => l.findIndex(x => E.groupId(x) === E.groupId(s)) === i);
const setTo = (s, v) => v && tryToast(c => E.setBillTo(c, s.id, v), '請求先を決めました');
export default function Bills() {
  const { st } = useApp(),
    [month, setMonth] = useState('');
  const U = E.unbilled(st),
    no = U.filter(s => !s.client),
    g = st.clients.map(c => ({ c, l: U.filter(s => s.client === c.id) })).filter(x => x.l.length),
    B = [...st.bills].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)).slice(0, 100),
    W = E.unpaid(st),
    late = E.overdue(st),
    all = l => l.reduce((a, b) => a + E.owed(b), 0),
    months = [...new Set(st.bills.flatMap(b => [b.date, ...b.pays.map(x => x.d)]).map(d => d.slice(0, 7)))].sort().reverse();
  // 取り消した請求書の出荷が、いまどうなっているか。請求の漏れに気づけて、あとからたどれるように出す
  const again = b => {
    const { to, stop, left } = E.billAfter(st, b),
      n = x => (b.items.length > 1 ? `${x}件は、` : '');
    return (
      <>
        {to.map(x => (
          <span key={x.no} className="sub" style={{ display: 'block' }}>
            {n(x.n)}
            {x.no}（{x.to}）で請求し直し
          </span>
        ))}
        {stop.map(id => {
          const name = b.items.find(x => x.site === id).name;
          return (
            <span key={id} className="sub" style={{ display: 'block' }}>
              {b.items.length > 1 ? `${name}は、` : ''}もう請求しない{' '}
              <button className="lk" onClick={() => tryToast(c => E.billAgain(c, [id]), `${name}を「まだ請求していない」に戻しました`)} aria-label={`${b.no}の${name}を請求できるように戻す`}>
                請求できるように戻す
              </button>
            </span>
          );
        })}
        {left > 0 && (
          <span className="sub" style={{ display: 'block' }}>
            {n(left)}まだ請求し直していません
          </span>
        )}
      </>
    );
  };
  const own = [!st.own.reg && '登録番号', !st.own.bank && '振込先'].filter(Boolean);
  return (
    <>
      <h1>{U.length ? `まだ請求していない出荷が${U.length}件あります` : 'まだ請求していない出荷はありません'}</h1>
      {own.length && (U.length || B.length) ? (
        <p>
          自社の{own.join('と')}が空のままです。<a href="#party">取引先</a>で入れると、請求書に載ります。
        </p>
      ) : null}
      {no.length ? (
        <>
          <h2>出荷先が未定の出荷</h2>
          <ul className="ll">
            {no.map(s => (
              <li key={s.id}>
                <div>
                  <b>{nS(s)}</b>
                  <br />
                  <span className="sub">{md(s.shippedOn)} 出荷</span>
                </div>
                <label>
                  請求先
                  <select value="" onChange={e => setTo(s, e.target.value)}>
                    <option value="">選んでください</option>
                    {st.clients.map(c => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {g.length ? (
        <ul className="ll">
          {g.map(({ c, l }, i) => {
            const y = l.map(s => E.sellOf(st, s)),
              z = l.filter((s, i) => y[i] === null);
            return (
              <li key={c.id}>
                <div>
                  <b>{c.name}</b>
                  <br />
                  <span className="sub">
                    {l.length}件、{yenR(y.reduce((a, x) => a + (x || 0), 0))}（税抜き）
                    <br />
                    {E.termsTxt(c)}
                  </span>
                  {E.closings(st, c.id).map(x => (
                    <div key={x.d} className={x.d <= st.date ? 'bad' : 'sub'}>
                      {md(x.d)}締め：{x.sites.length}件{x.d < st.date ? '（締め日を過ぎました）' : x.d === st.date ? '（今日が締め日です）' : ''}
                    </div>
                  ))}
                  {once(l).map(s => <SellLog key={s.id} s={s} />)}
                  {l
                    .filter(s => E.rebill(st, s))
                    .map(s => (
                      <label key={s.id} style={{ marginTop: 8 }}>
                        {nS(s)}の請求先（取り消したので変えられます。額は変わりません）
                        <select value={s.client} onChange={e => setTo(s, e.target.value)}>
                          {st.clients.map(x => (
                            <option key={x.id} value={x.id}>
                              {x.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    ))}
                  {z.map(s => (
                    <Fragment key={s.id}>
                      <br />
                      <span className="bad">{nS(s)}の売値が未登録です</span>{' '}
                      <button className="lk" onClick={() => openDlg('sell', { id: s.id })} aria-label={`${nS(s)}の売値を決める`}>
                        売値を決める
                      </button>
                    </Fragment>
                  ))}
                </div>
                {z.length < l.length ? (
                  <button className={i ? '' : 'go'} onClick={() => openDlg('bill', { id: c.id })} aria-label={`${c.name}への請求書を作る`}>
                    請求書を作る
                  </button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : U.length ? null : (
        <p>「積み込み」で出荷すると、ここで請求書を作れます。</p>
      )}
      <h2>入金待ち{W.length ? ` ${yenR(all(W))}` : ''}</h2>
      {W.length ? (
        <>
          {late.length > 0 && <p className="bad">支払期限を過ぎたものが{late.length}件、{yenR(all(late))}あります。</p>}
          {W.length > new Set(W.map(b => b.client)).size && (
            <p>{[...new Set(W.map(b => b.client))].map(id => W.filter(b => b.client === id)).map(l => `${l[0].to} ${yenR(all(l))}`).join('、')}</p>
          )}
          <ul className="ll">
            {W.map(b => (
              <li key={b.no}>
                <div>
                  <b>
                    {b.to}　{b.pays.length ? '残り ' : ''}
                    {yenR(E.owed(b))}
                  </b>
                  <br />
                  <span className="sub">
                    {b.no}、支払期限 {md(b.due)}
                  </span>
                  {E.isLate(st, b) && <div className="bad">期限を{-dayDiff(b.due)}日過ぎています</div>}
                </div>
                <button id={`pay-${b.no}`} onClick={() => openDlg('pay', { no: b.no })} aria-label={`${b.no}の入金を記録する`}>
                  入金を記録する
                </button>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>入金待ちの請求書はありません。</p>
      )}
      {B.length ? (
        <>
          <h2>作った請求書</h2>
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 860 }}>
              <tr>
                <th>番号</th>
                <th>請求先</th>
                <th>請求日</th>
                <th>支払期限</th>
                <th className="n">金額（税込み）</th>
                <th>入金</th>
                <th />
              </tr>
              {B.map(b => (
                <tr key={b.no}>
                  <td>
                    {b.no}
                    {b.off && (
                      <>
                        <br />
                        <span className="bad">取り消し済み</span>
                        <br />
                        <span className="sub">{b.why ? `${md(b.offOn)}、${b.why}` : '理由の記録なし'}</span>
                        {again(b)}
                      </>
                    )}
                    {b.re && (
                      <span className="sub" style={{ display: 'block' }}>
                        {E.reTxt(st, b)}
                      </span>
                    )}
                  </td>
                  <td>
                    <b>{b.to}</b>
                    <br />
                    <span className="sub">{b.items.length}件</span>
                    {once(b.items.map(x => E.byId(st.sites, x.site)).filter(Boolean)).map(s => <SellLog key={s.id} s={s} />)}
                  </td>
                  <td>{md(b.date)}</td>
                  <td>{md(b.due)}</td>
                  <td className="n">{yenR(b.total)}</td>
                  <td>
                    {b.off ? (
                      ''
                    ) : b.pays.length ? (
                      <button className="lk" onClick={() => openDlg('pay', { no: b.no })} aria-label={`${b.no}の入金の記録を見る`}>
                        {E.owed(b) ? `一部入金、残り ${yenR(E.owed(b))}` : `${md(b.pays.at(-1).d)}に入金済み`}
                      </button>
                    ) : (
                      '入金待ち'
                    )}
                  </td>
                  <td className="n">
                        <button onClick={() => showPaper({ kind: 'bill', no: b.no })} aria-label={`${b.no}の${BILL}`}>
                          {BILL}
                        </button>{' '}
                        {!b.off && (
                          <button aria-label={`${b.no}を取り消す`} onClick={() => openDlg('billNg', { no: b.no })}>
                            取り消す
                          </button>
                        )}
                  </td>
                </tr>
              ))}
            </CardTable>
          </div>
          {months.length > 0 && (
            <>
              <h2>会計ソフトへ渡す</h2>
              <p className="sub">請求は請求日、入金は入った日の月で分けます。取り消した請求書は、金額を空にして残します。会計ソフトごとの決まった形には合わせていないので、取り込むときに列を選んでください。</p>
              <div className="row">
                <label>
                  月
                  <select value={month} onChange={e => setMonth(e.target.value)}>
                    <option value="">すべて</option>
                    {months.map(m => (
                      <option key={m} value={m}>
                        {+m.slice(0, 4)}年{+m.slice(5)}月
                      </option>
                    ))}
                  </select>
                </label>
                <button style={{ alignSelf: 'end' }} onClick={() => csv.bills(month)}>
                  {EMB ? '請求一覧をCSVでコピーする' : '請求一覧をCSVに保存する'}
                </button>
                <button style={{ alignSelf: 'end' }} onClick={() => csv.pays(month)}>
                  {EMB ? '入金一覧をCSVでコピーする' : '入金一覧をCSVに保存する'}
                </button>
              </div>
            </>
          )}
        </>
      ) : null}
    </>
  );
}
