// 発注。足りない材料と、頼んだ材料が届くまで
import { act, showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { PO, SEE } from '../lib/env.js';
import { mt, matKey, poSum } from '../lib/factory.js';
import { num, md, yenT, yen, dt } from '../lib/format.js';
import { tryToast, app, useApp, openDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Field } from '../ui/Field.jsx';
import { joinBr } from '../ui/bits.jsx';

const setAsk = (r, v) =>
  tryToast(
    c => E.setAsk(c, r.dia, r.len, v === '' ? null : Number(v), r.g),
    `${mt(r)}の発注する本数を${v === '' ? '必要な分に戻しました' : num(+v) + '本にしました'}`,
  );
const setBuy = (r, v) =>
  tryToast(c => E.setBuy(c, r.dia, r.len, v, r.g), `${mt(r)}の仕入れ先を${E.partyOf(app.st, 'vendors', v)}にしました`);
const setDue = (o, v) =>
  tryToast(c => E.setArrival(c, o.id, v || null), v ? `届く予定日を${md(v)}にしました` : '届く予定日を未定にしました');
export default function Buy() {
  const { st, tour, toast } = useApp(),
    got = tour?.got && tour.got.toast === toast && !E.byId(st.orders, tour.got.o.id) ? tour.got.o : null, // 体験で、いま入庫した行
    list = got ? [...st.orders, got] : st.orders,
    iss = E.toIssue({ ...st, orders: list }),
    rows = E.stockRows(st),
    sh = rows.filter(r => r.short > r.ordered),
    need = rows.filter(r => r.need > 0).sort((a, b) => (b.short > b.ordered) - (a.short > a.ordered)); // 足りない材料を先に
  return (
    <>
      <h1>
        {sh.length
          ? `${mt(sh[0])}が、あと${num(sh[0].short - sh[0].ordered)}本いります`
          : need.length
            ? `${need.length}種類が発注点を下回っています`
            : st.orders.length
              ? '発注した材料が届くのを待っています'
              : '材料はそろっています'}
      </h1>
      {need.length ? (
        <>
          <p>本数は、必要な分が入っています。多めに頼むときは書き換えてください。</p>
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 680 }}>
              <tr>
                <th>材料</th>
                <th className="n">発注する本数</th>
                <th style={{ paddingLeft: 20 }}>仕入れ先</th>
                <th className="n">単価</th>
                <th className="n">金額</th>
                <th style={{ paddingLeft: 20 }}>今日発注すると</th>
                <th />
              </tr>
              {need.map(r => {
                const l = E.offers(st, r.dia, r.len, r.g),
                  f = E.offerFor(st, r.dia, r.len, r.g);
                return (
                  <tr key={matKey(r)}>
                    <td>
                      <b>{mt(r)}</b>
                    </td>
                    <td className="n">
                      <Field
                        type="number"
                        inputMode="numeric"
                        min="1"
                        max="99999"
                        style={{ width: 96, textAlign: 'right' }}
                        value={E.askQty(st, r)}
                        onCommit={v => setAsk(r, v.trim())}
                        aria-label={`${mt(r)}の発注する本数`}
                      />
                      <br />
                      <span className="sub why">
                        {joinBr([r.short && `足りない ${num(r.short)}本`, r.fill && `${r.short ? '＋ ' : ''}発注点まで ${num(r.fill)}本`, r.ordered && `− 発注中 ${num(r.ordered)}本`].filter(Boolean))}
                      </span>
                      {E.askQty(st, r) === r.need ? null : (
                        <>
                          <br />
                          <span className={E.askQty(st, r) < r.need ? 'bad' : 'sub'}>必要は{num(r.need)}本</span>
                        </>
                      )}
                    </td>
                    <td style={{ paddingLeft: 20 }}>
                      {l.length > 1 ? (
                        <select value={f.id} onChange={e => setBuy(r, e.target.value)} aria-label={`${mt(r)}の仕入れ先`}>
                          {l.map(v => (
                            <option key={v.id} value={v.id}>
                              {v.name}（{yenT(v.price)}、{md(E.arrivalDate(st, v.id))}着）
                            </option>
                          ))}
                        </select>
                      ) : f.id ? (
                        f.name
                      ) : (
                        <>
                          <span className="bad">未定</span> <a href="#party">仕入れ先に材料を登録する</a>
                        </>
                      )}
                    </td>
                    <td className="n">{f.id ? yenT(f.price) : ''}</td>
                    <td className="n">{f.id ? yen(E.orderYen({ ...r, qty: E.askQty(st, r), price: f.price })) : ''}</td>
                    <td style={{ paddingLeft: 20 }}>{f.id ? `${md(E.arrivalDate(st, f.id))}に届く予定` : ''}</td>
                    <td className="n">
                      <button
                        style={{ whiteSpace: 'nowrap' }}
                        data-tour={`order-${matKey(r)}`}
                        onClick={() => act.orderOne(r)}
                        aria-label={`${mt(r)}だけを発注する`}
                      >
                        これだけ発注
                      </button>
                    </td>
                  </tr>
                );
              })}
            </CardTable>
          </div>
          <p>
            <SumYen
              list={need.map(r => {
                const f = E.offerFor(st, r.dia, r.len, r.g);
                return { ...r, qty: E.askQty(st, r), vendor: f.id, price: f.price };
              })}
            />
          </p>
          <p className="row">
            <button className="go" data-tour="orderAll" onClick={() => act.orderAll()}>
              {need.length > 1 ? `${need.length}種類をまとめて発注中にする` : '発注中にする'}
            </button>
            <span className="sub">記録だけです。仕入れ先には送られません。発注書を印刷して渡してください</span>
          </p>
        </>
      ) : null}
      <p>
        <button onClick={() => act.orderOther()}>ほかの材料を発注する</button>
      </p>
      {list.length ? (
        <>
          <h2>発注中</h2>
          {iss.length ? (
            <ul className="ll">
              {iss.map((x, i) => (
                <li key={x.id}>
                  <div>
                    <b>{E.partyOf(st, 'vendors', x.id)}</b>
                    <br />
                    <span className="sub">
                      {x.items.length}種類、{yen(poSum(x.items))}
                    </span>
                  </div>
                  {x.id ? (
                    <button
                      className={i || need.length ? '' : 'go'}
                      aria-label={`${E.partyOf(st, 'vendors', x.id)}の${PO}`}
                      onClick={() => act.poNew(x.id)}
                    >
                      {PO}
                    </button>
                  ) : (
                    <span className="sub">仕入れ先が未定なので、発注書は作れません</span>
                  )}
                </li>
              ))}
            </ul>
          ) : null}
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 760 }}>
              <tr>
                <th>仕入れ先</th>
                <th>材料</th>
                <th className="n">本数</th>
                <th className="n">金額</th>
                <th style={{ paddingLeft: 20 }}>届く予定日</th>
                <th />
              </tr>
              {[...list]
                .sort((a, b) => ((a.due || '9') < (b.due || '9') ? -1 : (a.due || '9') > (b.due || '9') ? 1 : 0))
                .map(o => (
                  <tr key={o.id} className={o === got ? 'got' : undefined}>
                    <td>
                      <b>{E.partyOf(st, 'vendors', o.vendor)}</b>
                      <br />
                      <span className="sub">
                        {dt(o)}に発注
                        {o.po ? (
                          <>
                            <br />
                            発注書 {o.po}
                          </>
                        ) : null}
                      </span>
                    </td>
                    <td>{mt(o)}</td>
                    <td className="n">
                      {num(o.qty)}
                      {o.all ? (
                        <>
                          <br />
                          <span className="sub">
                            {num(o.all)}本のうち{num(o.all - o.qty)}本は届きました
                          </span>
                        </>
                      ) : null}
                    </td>
                    <td className="n">{yen(E.orderYen(o))}</td>
                    <td style={{ paddingLeft: 20 }}>
                      {o === got ? '届きました' : <Field
                        id={`due-${o.id}`}
                        type="date"
                        style={{ width: 170 }}
                        min={o.d}
                        value={o.due || ''}
                        onCommit={v => setDue(o, v)}
                        aria-label={`${mt(o)}の届く予定日`}
                      />}
                      {o !== got && o.due && o.due < st.date ? (
                        <>
                          <br />
                          <span className="bad">予定を過ぎています</span>
                        </>
                      ) : null}
                    </td>
                    <td className="n">
                      {o === got ? <><b>入庫しました</b>　<button onClick={() => act.undo()}>元に戻す</button></> : <><button
                        className={need.length || iss.some(x => x.id) ? '' : 'go'}
                        data-tour={`arrive-${o.id}`}
                        onClick={() => act.arrive(o.id)}
                      >
                        届いた
                      </button>{' '}
                      <button onClick={() => act.cancel(o.id)}>取り消す</button></>}
                    </td>
                  </tr>
                ))}
            </CardTable>
          </div>
        </>
      ) : null}
      {st.pos?.length ? (
        <details id="dPo">
          <summary>出した発注書（{st.pos.length}枚）</summary>
          <ul className="ll">
            {st.pos
              .slice(-30)
              .reverse()
              .map(p => (
                <li key={p.no}>
                  <div>
                    <b>{p.vendor}</b>
                    <br />
                    <span className="sub">
                      {p.no}、{md(p.d)}、{p.items.length}種類、{yen(poSum(p.items))}
                    </span>
                  </div>
                  <button
                    onClick={() => showPaper({ kind: 'po', no: p.no })}
                    aria-label={`発注書${p.no}を${SEE ? '見る' : 'もう一度印刷する'}`}
                  >
                    {SEE ? '見る' : 'もう一度印刷'}
                  </button>
                </li>
              ))}
          </ul>
        </details>
      ) : null}
    </>
  );
}

// 仕入れ先ごとの金額と合計。単価が未定のものは数だけ添える

function SumYen({ list: l }) {
  const g = {};
  let no = 0,
    t = 0;
  for (const o of l) {
    const y = E.orderYen(o);
    if (y == null) no++;
    else {
      g[o.vendor] = (g[o.vendor] || 0) + y;
      t += y;
    }
  }
  const k = Object.keys(g);
  return (
    <>
      {k.length ? (
        <>
          合計 <b>{yen(t)}</b>（税抜き{k.length > 1 ? '。' + k.map(v => E.partyOf(app.st, 'vendors', v) + ' ' + yen(g[v])).join('、') : ''}
          ）
        </>
      ) : null}
      {no ? <span className="bad">金額が出ていない材料が{no}種類あります</span> : null}
    </>
  );
}
