// 仕入れ先への支払い。届いた請求書を入荷の記録と照らし、支払う分を選んで銀行に渡す振込ファイルを作る
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { accTxt, md, num, yenR, youbi } from '../lib/format.js';
import { act } from '../actions.js';
import { closeDlg, openDlg, tryDo, tryToast, useApp } from '../store.js';
import { mt } from '../lib/factory.js';
import { saveFile } from '../lib/files.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Err } from '../ui/bits.jsx';

const add = l => l.reduce((a, p) => a + p.total, 0);

export default function Dues() {
  const { st } = useApp(), W = E.waiting(st);
  const G = st.vendors.flatMap(v => E.dueGroups(st, v.id).map(g => ({ v, ...g }))).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
  const N = E.orphans(st);
  const K = [...E.skipped(st)].reverse();
  const F = [...st.sends].reverse().slice(0, 50);
  return (
    <>
      <h1>{W.length ? `これから振り込む支払いが${W.length}件、${yenR(add(W))}あります` : 'これから振り込む支払いはありません'}</h1>
      {W.length ? <Pick key={W.map(p => p.no + !!E.accAsk(E.byId(st.vendors, p.vendor))).join()} W={W} /> : null}
      {N.length ? (
        <>
          <h2>仕入れ先が決まっていない入荷 {N.length}件</h2>
          <p className="sub">仕入れ先を選ぶと、下の「まだ請求書と照らしていない入荷」に入ります。</p>
          <ul className="ll">
            {N.slice(0, 50).map(x => (
              <li key={x.id}>
                <div>
                  <b>
                    {mt(x)} {num(x.qty)}本
                  </b>
                  <br />
                  <span className="sub">
                    {md(x.d)} 入荷{x.vendor ? `、${x.vendor}` : ''}
                  </span>
                  {x.old && <div className="bad">支払いを記録する前の入荷です。支払い済みなら、「支払わない」を押して外してください</div>}
                </div>
                <div className="row">
                  <label>
                    仕入れ先
                    <select value="" onChange={e => setVendor(st, x, e.target.value)} aria-label={`${md(x.d)}に届いた${mt(x)}の仕入れ先`}>
                      <option value="">選んでください</option>
                      {st.vendors.map(v => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button style={{ alignSelf: 'end' }} onClick={() => openDlg('skip', { ids: [x.id] })} aria-label={`${md(x.d)}に届いた${mt(x)}は支払わない`}>
                    支払わない
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <h2>まだ請求書と照らしていない入荷</h2>
      <p className="sub">仕入れ先から請求書が届いたら、入荷した分の金額と比べます。合っていれば、支払いの予定に入ります。</p>
      {G.length ? (
        <ul className="ll">
          {G.map(({ v, d, lots }) => {
            const c = E.dueCalc(lots), old = lots.filter(x => x.old).length;
            return (
              <li key={v.id + d}>
                <div>
                  <b>{v.name}</b>
                  <br />
                  <span className="sub">
                    {md(d)}締め、入荷{lots.length}件、{c.calc === null ? '単価が未定の材料があります' : `${yenR(c.calc)}（税込み）`}
                    <br />
                    {E.termsTxt(v)}
                  </span>
                  {d < st.date && <div className="bad">締め日を過ぎました</div>}
                  {old > 0 && <div className="bad">支払いを記録する前の入荷が{old}件あります。支払い済みなら、「支払わない」を押して外してください</div>}
                </div>
                <div className="row">
                  <button onClick={() => openDlg('due', { id: v.id, close: d })} aria-label={`${v.name}の${md(d)}締めの請求書と照らす`}>
                    請求書と照らす
                  </button>
                  <button onClick={() => openDlg('skip', { ids: lots.map(x => x.id) })} aria-label={`${v.name}の${md(d)}締めの入荷から、支払わないものを選ぶ`}>
                    支払わない
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>ありません。「発注」で「届いた」を押すと、ここに出ます。</p>
      )}
      {K.length ? (
        <Details summary={`支払わないことにした入荷 ${K.length}件`}>
          <ul className="ll">
            {K.slice(0, 50).map(x => (
              <li key={x.id}>
                <div>
                  <b>
                    {mt(x)} {num(x.qty)}本
                  </b>
                  <br />
                  <span className="sub">
                    {md(x.d)} 入荷。{md(x.noPay.d)}に決定：{x.noPay.why}
                  </span>
                </div>
                <button onClick={() => tryToast(c => E.unskipLot(c, x.id), `${mt(x)}を、支払いの対象に戻しました`)} aria-label={`${md(x.d)}に届いた${mt(x)}を支払いの対象に戻す`}>
                  支払いの対象に戻す
                </button>
              </li>
            ))}
          </ul>
        </Details>
      ) : null}
      {F.length ? (
        <>
          <h2>作った振込ファイル</h2>
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 640 }}>
              <tr>
                <th>番号</th>
                <th>振込日</th>
                <th>振込先</th>
                <th className="n">合計</th>
                <th />
              </tr>
              {F.map(f => (
                <tr key={f.no}>
                  <td>
                    {f.no}
                    {f.off && (
                      <>
                        <br />
                        <span className="bad">{md(f.offOn)}に取り消し済み</span>
                      </>
                    )}
                  </td>
                  <td>{md(f.on)}</td>
                  <td>{f.rows.map(r => r.to).join('、')}</td>
                  <td className="n">{yenR(f.total)}</td>
                  <td className="n">
                    <button onClick={() => openDlg('send', { no: f.no })} aria-label={`${f.no}の中身を見る`}>
                      中身を見る
                    </button>{' '}
                    {!f.off && (
                      <button onClick={() => tryToast(c => E.cancelSend(c, f.no), `${f.no} を取り消し、支払いの予定に戻しました。銀行に渡していたら、銀行での取り消しも必要です`)} aria-label={`${f.no}を取り消す`}>
                        取り消す
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </CardTable>
          </div>
        </>
      ) : null}
    </>
  );
}

// 支払う分を選ぶ。最初は、支払日が一番近いものに印が付いている。口座が変わってまだ確かめていない分には付けない
function Pick({ W }) {
  const { st } = useApp(), first = W.filter(p => p.due === W[0].due && !E.accAsk(E.byId(st.vendors, p.vendor))).map(p => p.no);
  const [on, setOn] = useState(first), [day, setDay] = useState(''), [er, setEr] = useState('');
  const l = W.filter(p => on.includes(p.no)), auto = E.sendDay(st, (l[0] || W[0]).due), date = day || auto, late = l.filter(p => p.due < date);
  const R = E.sendRows(st, l), sum = R.reduce((a, r) => a + r.yen, 0), cut = R.filter(r => r.fee);
  const submit = e => {
    e.preventDefault();
    let f;
    const er = tryDo(c => { f = E.makeSend(c, { dues: on, on: date }); }, '振込ファイルを作りました');
    setEr(er);
    if (!er) openDlg('send', { no: f.no });
  };
  return (
    <form noValidate onSubmit={submit}>
      <fieldset>
        <legend>振り込む支払い</legend>
        {W.map(p => {
          const v = E.byId(st.vendors, p.vendor), miss = E.accMiss(v.acc);
          return (
            <div key={p.no} className="due">
              <label className="ck2">
                <input type="checkbox" checked={on.includes(p.no)} onChange={e => { setEr(''); setOn(e.target.checked ? [...on, p.no] : on.filter(x => x !== p.no)); }} />
                <span>
                  <b>
                    {p.to}　{yenR(p.total)}
                  </b>
                  <br />
                  <span className="sub">
                    支払日 {md(p.due)}（{md(p.close)}締め）
                    {p.why ? `。${p.calc === null ? p.why : `入荷の計算と${yenR(Math.abs(p.total - p.calc))}違い：${p.why}`}` : ''}
                  </span>
                </span>
              </label>
              {miss.length > 0 && (
                <p className="bad">
                  振込先の{miss.join('・')}が空です。<a href="#party">取引先で入れる</a>
                </p>
              )}
              {E.accAsk(v) && (
                <p className="bad">
                  振込先の口座が{md(v.accNew.d)}に変わっています（前は {accTxt(v.accNew.old)} {v.accNew.old.holder}）。前から知っている番号に電話して確かめるまで、振込ファイルは作れません。{' '}
                  <button type="button" onClick={() => act.accOk(v)}>電話で確かめた</button>
                </p>
              )}
              <Details summary="明細">
                <span className="sub">
                  {p.items.map(x => `${md(x.d)} ${mt(x)} ${num(x.qty)}本 ${x.yen === null ? '単価が未定' : yenR(x.yen)}`).join('、')}。消費税 {yenR(p.tax)}
                </span>
                {st.lots.some(x => x.due === p.no) && (
                  <button type="button" className="lk" onClick={() => tryToast(c => E.dropDue(c, p.no), `${p.to}の分を「まだ照らしていない」に戻しました`)} aria-label={`${p.no}の照らし合わせをやり直す`}>
                    照らし合わせをやり直す
                  </button>
                )}
              </Details>
            </div>
          );
        })}
      </fieldset>
      <div className="row">
        <label>
          振込日
          <input type="date" min={st.date} value={date} onChange={e => { setEr(''); setDay(e.target.value); }} />
        </label>
        <button className="go" style={{ alignSelf: 'end' }}>
          {l.length ? `${yenR(sum)}の振込ファイルを作る` : '振込ファイルを作る'}
        </button>
      </div>
      {cut.length > 0 && <p className="sub">{cut.map(r => r.to).join('、')}からは、振込手数料 {yenR(cut[0].fee)}を引いて振り込みます。</p>}
      {date >= st.date && date <= E.payLimit(E.addDays(st.date, 1)) && <p className="bad">振込日が近いので、銀行の受付の締め切りを確かめてください。</p>}
      {l.length > 0 && date === auto && date < l[0].due && <p className="sub">支払日の{md(l[0].due)}（{youbi(l[0].due)}）は銀行が休みなので、前の営業日にしています。</p>}
      {late.length > 0 && <p className="bad">支払日を過ぎます：{[...new Set(late.map(p => p.due))].map(d => `${md(d)}（${[...new Set(late.filter(p => p.due === d).map(p => p.to))].join('、')}）`).join('、')}</p>}
      <Err>{er}</Err>
    </form>
  );
}

// 届いた請求書の額を、入荷の記録から計算した額と比べる
export function DueDialog({ id, close }) {
  const { st } = useApp(), v = E.byId(st.vendors, id), lots = E.dueGroups(st, id).filter(g => g.d <= close).flatMap(g => g.lots);
  const now = lots.filter(x => E.closeOf(v, x.d) === close && !x.old).map(x => x.id), sumOf = ids => E.dueCalc(lots.filter(x => ids.includes(x.id)));
  const [f, setF] = useState({ lots: now, total: String(sumOf(now).calc ?? ''), due: E.payDue(v, close), why: '', memo: '' }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); }, c = sumOf(f.lots), total = f.total.trim() === '' ? NaN : Number(f.total), gap = c.calc === null || Number.isNaN(total) ? 0 : total - c.calc;
  const pick = ids => change({ lots: ids, ...(f.total === String(c.calc ?? '') && { total: String(sumOf(ids).calc ?? '') }) }); // 額を打ち直していなければ、計算した額に合わせる
  const submit = e => {
    e.preventDefault();
    const er = tryDo(s => E.makeDue(s, id, { close, lots: f.lots, total, due: f.due, why: f.why, memo: f.memo }), `${v.name}への支払い ${yenR(total || 0)}を予定に入れました`);
    setEr(er);
    if (!er) closeDlg('due');
  };
  return (
    <Dialog name="due" aria-labelledby="dueH">
      <form noValidate onSubmit={submit}>
        <h2 id="dueH">{v.name}の請求書と照らす</h2>
        <p className="sub">{md(close)}締めの分です。請求書に載っている入荷を選びます。</p>
        <fieldset>
          <legend>入荷</legend>
          {lots.map(x => { const y = E.lotYen(x); return <label key={x.id} className="ck2"><input type="checkbox" checked={f.lots.includes(x.id)} onChange={e => pick(e.target.checked ? [...f.lots, x.id] : f.lots.filter(i => i !== x.id))} /><span>{mt(x)} {num(x.qty)}本<br /><span className="sub">{md(x.d)} 入荷、{y === null ? '単価が未定' : yenR(y)}{x.po ? `、発注書 ${x.po}` : ''}{x.old && <><br /><b className="bad">支払いを記録する前の入荷です。支払い済みでないか確かめてください</b></>}</span></span></label>; })}
        </fieldset>
        <p>{c.calc === null ? '単価が未定の材料があるので、計算できません。請求書の額を入れてください。' : <>入荷から計算した額 <b>{yenR(c.calc)}</b>（消費税 {yenR(c.tax)}を含む）</>}</p>
        <div className="hrs"><label>請求書の額（円、税込み）<input type="number" inputMode="numeric" min="1" value={f.total} onChange={e => change({ total: e.target.value })} /></label><label>支払日<input type="date" value={f.due} onChange={e => change({ due: e.target.value })} /></label></div>
        <div aria-live="polite">{c.calc !== null && !Number.isNaN(total) && (gap ? <p className="bad">請求書のほうが{yenR(Math.abs(gap))}{gap > 0 ? '多い' : '少ない'}です。</p> : f.lots.length > 0 && <p><b>計算した額と合っています</b></p>)}</div>
        {gap !== 0 && <fieldset>
          <legend>違う理由</legend>
          {E.DUE_NG.map(w => <label key={w} className="ck2"><input type="radio" name="dueW" checked={f.why === w} onChange={() => change({ why: w })} /><span>{w}</span></label>)}
          {f.why === '本数のちがい' && gap > 0 && <p className="bad">まだ届いていない分が、請求書に入っていないか確かめてください。</p>}
          {f.why === 'その他' && <label>理由（30文字まで）<input maxLength={30} autoComplete="off" value={f.memo} onChange={e => change({ memo: e.target.value })} /></label>}
        </fieldset>}
        <Err>{er}</Err>
        <div className="row"><button className="go">支払いの予定に入れる</button><button type="button" onClick={() => closeDlg('due')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

// 入荷の仕入れ先を決める。単価を今の登録から取ったときは、届いた月と違うことがあるので知らせる
function setVendor(st, x, vid) {
  const p = x.price ?? E.byId(st.vendors, vid)?.items.find(y => y.dia === x.dia && y.len === x.len && y.g === x.g)?.price ?? null;
  const how = x.price != null ? '' : p === null ? '。単価は未定です' : `。単価は、いまの登録の${num(p)}円/tです`;
  tryToast(c => E.setLotVendor(c, x.id, vid), `${mt(x)}の仕入れ先を${E.partyOf(st, 'vendors', vid)}にしました${how}`);
}

// 届いた材料にお金を払わないのは例外なので、理由を残す
export function SkipDialog({ ids }) {
  const { st } = useApp(), L = st.lots.filter(x => ids.includes(x.id)), x = L[0], one = L.length === 1;
  const [f, setF] = useState({ why: L.some(x => x.old) ? E.SKIP_WHY[2] : '', memo: '', ids: one ? ids : L.filter(x => x.old).map(x => x.id) }), [er, setEr] = useState('');
  if (!x) return null;
  const change = p => { setEr(''); setF({ ...f, ...p }); };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(s => E.skipLot(s, f.ids, f), `${one ? mt(x) : `入荷${f.ids.length}件`}を、支払わないことにしました`);
    setEr(er);
    if (!er) closeDlg('skip');
  };
  return (
    <Dialog name="skip" aria-labelledby="skipH">
      <form noValidate onSubmit={submit}>
        <h2 id="skipH">{one ? 'この入荷は支払わない' : '支払わない入荷を選ぶ'}</h2>
        <p>{one && `${md(x.d)}に届いた ${mt(x)} ${num(x.qty)}本。`}理由は記録に残り、あとで支払いの対象に戻せます。</p>
        {!one && (
          <fieldset>
            <legend>入荷</legend>
            {L.map(x => <label key={x.id} className="ck2"><input type="checkbox" checked={f.ids.includes(x.id)} onChange={e => change({ ids: e.target.checked ? [...f.ids, x.id] : f.ids.filter(i => i !== x.id) })} /><span>{mt(x)} {num(x.qty)}本<br /><span className="sub">{md(x.d)} 入荷{x.old && '、支払いを記録する前の入荷'}</span></span></label>)}
          </fieldset>
        )}
        <fieldset>
          <legend>理由</legend>
          {E.SKIP_WHY.map(w => <label key={w} className="ck2"><input type="radio" name="skipW" checked={f.why === w} onChange={() => change({ why: w })} /><span>{w}</span></label>)}
          {f.why === 'その他' && <label>理由（30文字まで）<input maxLength={30} autoComplete="off" value={f.memo} onChange={e => change({ memo: e.target.value })} /></label>}
        </fieldset>
        <Err>{er}</Err>
        <div className="row"><button className="go">支払わないことにする</button><button type="button" onClick={() => closeDlg('skip')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

// 振込ファイルの中身。人が読める形で確かめてから保存する
export function SendDialog({ no }) {
  const { st } = useApp(), f = st.sends.find(x => x.no === no);
  if (!f) return null;
  return (
    <Dialog name="send" aria-labelledby="sendH">
      <h2 id="sendH">振込ファイル {f.no}</h2>
      {f.off && <p className="bad">取り消し済みです。銀行には渡さないでください。</p>}
      <p>
        <b>{md(f.on)}（{youbi(f.on)}）に、{f.rows.length}件 {yenR(f.total)}</b>
        <br />
        <span className="sub">振り込み元 {accTxt(f.payer)}</span>
      </p>
      <ul className="ll">
        {f.rows.map(r => (
          <li key={r.vendor}>
            <div>
              <b>{r.to}</b>
              <br />
              <span className="sub">
                {accTxt(r.acc)}
                <br />
                {r.acc.holder}
              </span>
            </div>
            <div className="n"><b>{yenR(r.yen)}</b>{r.fee > 0 && <><br /><span className="sub">手数料 {yenR(r.fee)}を引いた額</span></>}</div>
          </li>
        ))}
      </ul>
      <Details summary="ファイルの文字をそのまま見る">
        <p className="sub">全銀協規定形式（総合振込）。1行120文字で、行の頭の1がヘッダー、2が振り込み、8が合計、9が終わりです。</p>
        <pre className="zen" tabIndex={0} aria-label="ファイルの文字">{E.zengin(f).join('\n')}</pre>
      </Details>
      <p className="sub">保存したファイルを、銀行のネットバンキングの「総合振込」で取り込みます。このアプリから銀行へは送りません。</p>
      <div className="row">
        {!f.off && <button className="go" onClick={() => saveFile(`総合振込_${f.no}.txt`, E.zenginBytes(f), 'text/plain')}>ファイルを保存する</button>}
        <button onClick={() => closeDlg('send')}>閉じる</button>
      </div>
    </Dialog>
  );
}
