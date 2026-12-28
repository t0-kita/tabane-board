// 納期の回答。受注した現場ごとに「いつ出せるか」を計算し、お客様に渡す納期回答書を作る
import { useState } from 'react';
import { goTo, showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { REPLY, SEE } from '../lib/env.js';
import { isStuck } from '../lib/factory.js';
import { hm, md, num, when, youbi } from '../lib/format.js';
import { app, closeDlg, openDlg, tryDo, tryToast, useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Err, Pick } from '../ui/bits.jsx';

const day = x => `${md(x.d)}（${youbi(x.d)}）${hm(x.t)}`;
const Day = ({ x, bad }) => <b className={bad ? 'bad' : undefined} style={{ whiteSpace: 'nowrap' }}>{day(x)}</b>;
const same = (a, b) => a.d === b.d && a.t === b.t;
const Round = ({ r }) => (r.of ? `${r.no}回目　` : '');
const plan = (st, id) => E.byId(st.sites, id).date;
const agreeTxt = a => `${md(a.d)}に${a.person ? `${a.person} 様` : 'お客様'}の了承で、出荷日を${md(a.from.d)}から${md(a.to.d)}に変更`;
const skipTxt = a => `改訂${a.no}は、${md(a.d)}に${a.person === '不明' ? '伝え（相手は不明）' : `${a.person} 様へ伝え`}、回答書は出し直していません`;
// 見込みの前提。社内だけで見る言葉で書く（お客様の紙には、材料の入荷日だけが載る）
const condTxt = (c, slack) =>
  ({
    mat: c.d ? `${c.name}が${md(c.d)}に入荷すれば${c.buy ? '（今日発注した場合）' : ''}` : `${c.name}の入荷日が分かりません`,
    over: `今日、${hm(c.t)}まで残業すれば`,
    stop: `止まっている${c.name}が、すぐ動き出せば`,
    tight: `余裕が、決めた${slack}営業日より少ない日です`,
    car: 'この日のトラックが決まれば',
  })[c.k];

export default function Reply() {
  const { st } = useApp(), x = E.replyCtx(st);
  const slip = new Map(E.replySlips(st, x).map(s => [s.r.group, s]));
  const G = [...new Set(st.sites.filter(s => !s.shippedAt && st.jobs.some(j => j.siteId === s.id)).sort((a, b) => E.dueAt(st, a) - E.dueAt(st, b)).map(E.groupId))].map(g => E.replyPlan(st, g, x));
  const todo = G.filter(p => !p.prev).length, L = [...st.replies].reverse();
  return (
    <>
      <h1>{todo ? `まだ納期を回答していない現場が${todo}件あります` : G.length ? 'これから出荷する現場は、すべて回答ずみです' : 'これから出荷する現場はありません'}</h1>
      {G.length ? (
        <ul className="ll">
          {G.map(p => {
            const s = p.sites[0], bad = slip.get(p.group), open = p.rows.filter(r => !r.done);
            return (
              <li key={p.group}>
                <div>
                  <b>{s.name}</b>　<span className="sub">{s.client ? E.partyOf(st, 'clients', s.client) : '出荷先は未定'}</span>
                  {open.map(r => (
                    <div key={r.site}>
                      <Round r={r} />
                      <span style={{ whiteSpace: 'nowrap' }}>ご希望 {day(r.ask)}</span> <span style={{ whiteSpace: 'nowrap' }}>→ 回答の案 {r.ans ? <Day x={r.ans} bad={r.late} /> : <span className="bad">計算できません</span>}</span>
                    </div>
                  ))}
                  {p.prev && (
                    <span className={bad ? 'bad' : 'sub'}>
                      {p.prev.no} 第{p.prev.v}版を{md(p.prev.made)}に出しました
                      {bad ? (bad.late.length ? '。回答より遅れる見込みです' : bad.lost.length ? '。回答の日に出せるか分かりません' : bad.more.length ? '。後から増えた分納が入っていません' : '') : ''}
                      {bad?.rev ? `。加工帳は、そのあと改訂${bad.rev}になりました${bad.same ? '（日付は変わりません）' : ''}` : ''}
                    </span>
                  )}
                  {bad?.same && (
                    <div>
                      <button onClick={() => openDlg('told', { id: p.group })} aria-label={`${s.name}の回答書は出し直さない`}>出し直さない（電話などで伝えた）</button>
                    </div>
                  )}
                  {p.prev?.skips?.map((a, i) => <div key={'s' + i} className="sub">{skipTxt(a)}</div>)}
                  {p.prev?.agree.map((a, i) => <div key={i} className="sub">{agreeTxt(a)}</div>)}
                  {open.filter(r => r.was && plan(st, r.site) < r.was.d).map(r => (
                    <div key={r.site}>
                      <Round r={r} />
                      工場の予定は{md(plan(st, r.site))}出荷のままです。お客様と話がついたら、変えてください。
                      <br />
                      <button className="go" onClick={() => openDlg('agree', { id: p.group, site: r.site })} aria-label={`${s.name}の出荷日を、回答した${md(r.was.d)}に変える`}>
                        出荷日を{md(r.was.d)}に変える
                      </button>
                    </div>
                  ))}
                </div>
                <button className={!p.prev || bad ? 'go' : undefined} onClick={() => openDlg('reply', { id: p.group })} aria-label={`${s.name}の納期を${p.prev ? '回答し直す' : '回答する'}`}>
                  {p.prev ? '回答し直す' : '回答する'}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>加工を登録するか、見積を受注にすると、ここに出ます。</p>
      )}
      {L.length ? (
        <>
          <h2>出した納期回答書</h2>
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 640 }}>
              <tr>
                <th>番号</th>
                <th>発行日</th>
                <th>現場</th>
                <th>回答の出荷</th>
                <th />
              </tr>
              {L.slice(0, 100).map(r => (
                <tr key={r.no + r.v}>
                  <td>
                    {r.no} 第{r.v}版
                    {r.off > 0 && (
                      <>
                        <br />
                        <span className="bad">差し替え済み（第{r.off}版）</span>
                      </>
                    )}
                  </td>
                  <td>{md(r.made)}</td>
                  <td>
                    <b>{r.name}</b>
                    <br />
                    <span className="sub">{r.to}</span>
                    {(r.ok || r.agree.length > 0 || r.skips?.length > 0 || r.rows.some(x => x.cond.length)) && (
                      <Details summary="社内の記録">
                        <span className="sub">
                          {r.rows.flatMap(x => x.cond.map((c, i) => <span key={x.site + i} style={{ display: 'block' }}><Round r={x} />{c.k === 'tight' ? '余裕が足りない日で回答' : condTxt(c)}</span>))}
                          {r.ok && `${md(r.ok.d)} ${hm(r.ok.t)}に「この日で出してよい」を確認`}
                          {r.skips?.map((a, i) => <span key={'s' + i} style={{ display: 'block' }}>{skipTxt(a)}</span>)}
                          {r.agree.map((a, i) => <span key={i} style={{ display: 'block' }}>{agreeTxt(a)}</span>)}
                        </span>
                      </Details>
                    )}
                  </td>
                  <td>{r.rows.map(x => <span key={x.site} style={{ display: 'block' }}>{day(x.ans)}{x.done && ' 出荷済み'}</span>)}</td>
                  <td className="n">
                    <button onClick={() => showPaper({ kind: 'reply', no: r.no, v: r.v })} aria-label={`${r.no} 第${r.v}版の${REPLY}`}>
                      {REPLY}
                    </button>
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

// 回答を1枚作る。上から、日付を確かめる → 担当者を入れる → 作る
export function ReplyDialog({ id }) {
  const { st } = useApp(), [fast, setFast] = useState(st.replyOk[id]?.fast || []), p = E.replyPlan(st, id, undefined, fast), last = p.prev || st.replies.at(-1);
  const [f, setF] = useState({ sales: last?.sales || '', desk: last?.desk || '', ono: p.prev?.ono || '', whys: {} }), [er, setEr] = useState('');
  const s = p.sites[0], rev = E.revNow(st, id), tried = isStuck(st);
  if (!s) return null;
  const change = q => { setEr(''); setF({ ...f, ...q }); }, on = k => ({ value: f[k], onChange: e => change({ [k]: e.target.value }) });
  const c = E.byId(st.clients, s.client), wait = p.need && !p.ok;
  // 入荷日の分からない材料と、その発注（日付がないか、過ぎても届いていないもの）
  const no = [...new Set(p.rows.flatMap(r => r.cond.filter(c => c.k === 'mat' && !c.d).flatMap(c => c.name.split('、'))))], ask = st.orders.find(o => (!o.due || o.due < st.date) && no.includes(E.matName(o)));
  const submit = e => {
    e.preventDefault();
    let r;
    const er = tryDo(c => { r = E.makeReply(c, id, { ...f, fast }, p.sig); }, `${s.name}の納期回答書を作りました`);
    setEr(er);
    if (er) return;
    closeDlg('reply');
    showPaper({ kind: 'reply', no: r.no, v: r.v });
  };
  return (
    <Dialog name="reply" className="wide" aria-labelledby="replyH">
      <form noValidate onSubmit={submit}>
        <h2 id="replyH" tabIndex={-1} data-focus style={{ outline: 'none' }}>{s.name}の納期を回答する</h2>
        <p className="sub">
          {c ? c.name : '出荷先は未定'}。{p.prev ? `${p.prev.no} 第${p.prev.v}版（${md(p.prev.made)}発行）を差し替えて、第${p.prev.v + 1}版にします。` : ''}
          {rev && `加工帳の改訂${rev.no}${rev.draw ? `（図面番号 ${rev.draw}）` : ''}の内容で回答します。`}
        </p>
        <ul className="ll">
          {p.rows.map(r => (
            <li key={r.site}>
              <div>
                <Round r={r} />
                {r.done ? (
                  <>{day(r.ans)}に出荷済み</>
                ) : (
                  <>
                    ご希望 {day(r.ask)}
                    <br />
                    回答 {r.ans ? <span style={{ fontSize: 20 }}><Day x={r.ans} bad={r.late} /></span> : <b className="bad">計算できません</b>}
                    {r.ans && (r.late ? <span className="bad"> ご希望より遅れます</span> : ' ご希望どおり')}
                    <br />
                    <span className="sub">
                      {r.est !== null && `社内の見込み：${r.est <= st.now ? '加工が終わり、もう出荷できます' : `${when(r.est)}に出荷できる`}`}
                      {r.was && !same(r.was, r.ans || {}) && `　前回の回答 ${day(r.was)}`}
                    </span>
                    {r.alt && (
                      <Pick
                        label="回答する日"
                        value={fast.includes(r.site)}
                        items={[[false, `余裕込み ${md(r.alt[1].d)}（${youbi(r.alt[1].d)}）`], [true, `最短 ${md(r.alt[0].d)}（${youbi(r.alt[0].d)}）`]]}
                        onPick={v => { setEr(''); setFast(v ? [...fast, r.site] : fast.filter(x => x !== r.site)); }}
                      />
                    )}
                    {r.ans && (['土', '日'].includes(youbi(r.ans.d)) || E.holiday(r.ans.d)) && <div className="bad">土日か祝日です。現場が受け取れるか確かめてください</div>}
                    {r.cond.map(c => <div key={c.k} className="bad">{condTxt(c, E.byId(st.clients, s.client)?.slack)}</div>)}
                    {r.why && !r.cond.some(c => c.k === 'mat') && <div className="sub">{tried ? '同じ太さの加工をまとめる' : '加工の順番を組み直す'}と、早くなることがあります。回答する前に、<a href="#plan">加工の予定</a>の「同じ太さをまとめる」{!tried && <>か、<a href="#board">ダッシュボード</a>の「順番を組み直す」</>}を試してください。</div>}
                  </>
                )}
                {r.why && (
                  <label style={{ display: 'block', maxWidth: 280, marginTop: 8 }}>
                    お客様に伝える、遅れの理由
                    <select value={f.whys[r.site] || r.why} onChange={e => change({ whys: { ...f.whys, [r.site]: e.target.value } })}>
                      {E.DELAY.map(w => <option key={w}>{w}</option>)}
                    </select>
                    {!f.whys[r.site] && <span className="sub">自動で選んだ理由です。違えば選び直してください。</span>}
                  </label>
                )}
              </div>
            </li>
          ))}
        </ul>
        {p.bad ? (
          <p className="bad">
            {p.bad}
            {!c ? (
              <button type="button" onClick={() => openDlg('site', { id: s.id })}>出荷先を決める</button>
            ) : no.length > 0 && (
              <>
                {ask ? `仕入れ先に${E.matName(ask)}${no.length > 1 ? `（ほかに${no.length - 1}種類）` : ''}の入荷日を確かめて、発注に入れてください。` : `${no.join('、')}を扱う仕入れ先が登録されていません。発注の画面で決めてください。`}{' '}
                <button type="button" onClick={() => goTo('buy', ask ? `due-${ask.id}` : 'buy')}>{ask ? '入荷日を入れる' : '発注を見る'}</button>
              </>
            )}
          </p>
        ) : (
          <>
            {c.slack > 0 && <p className="sub">ご希望に間に合わないときは、見込みに最大{c.slack}営業日の余裕を足して回答します（<a href="#party">取引先</a>で変えられます）。</p>}
            {p.need && (wait ? (
              <div className="panel" style={{ marginBottom: 12 }}>
                <p style={{ marginTop: 0 }}>前提のある日付です。生産管理の人が確かめるまで、回答書は作れません。</p>
                <button type="button" onClick={() => tryToast(c => E.okReply(c, id, p.sig, fast), 'この日で出してよいことを確認しました')}>この日で出してよい</button>
              </div>
            ) : (
              <p><b>「この日で出してよい」を確認しました</b></p>
            ))}
            <div className="hrs">
              <label>営業の担当者<input maxLength={20} autoComplete="off" {...on('sales')} /></label>
              <label>工場の窓口（生産管理）<input maxLength={20} autoComplete="off" {...on('desk')} /></label>
              <label>お客様の注文番号<input maxLength={30} autoComplete="off" placeholder="なければ空のまま" {...on('ono')} /></label>
            </div>
          </>
        )}
        <Err>{er}</Err>
        <div className="row">
          <button className="go" disabled={!!p.bad || wait}>{SEE ? '回答書を作る' : '回答書を作って印刷する'}</button>
          <button type="button" onClick={() => closeDlg('reply')}>やめる</button>
        </div>
      </form>
    </Dialog>
  );
}

// 日付の変わらない改訂を、電話などで伝えて、回答書は出し直さない
export function ToldDialog({ id }) {
  const { st } = useApp(), r = E.lastReply(st, id), v = E.revNow(st, id), [f, setF] = useState({ d: st.date, person: r?.toInfo.person || '' }), [er, setEr] = useState('');
  if (!r || !v) return null;
  const change = q => { setEr(''); setF({ ...f, ...q }); };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.skipReply(c, id, f), `改訂${v.no}を伝えたことを記録しました`);
    setEr(er);
    if (!er) closeDlg('told');
  };
  return (
    <Dialog name="told" aria-labelledby="skipH">
      <form noValidate onSubmit={submit}>
        <h2 id="skipH" tabIndex={-1} data-focus style={{ outline: 'none' }}>{r.name}の改訂{v.no}は、もう伝えましたか？</h2>
        <p>回答した出荷の日付は変わりません。いつ誰に伝えたかを残して、出し直しの知らせを消します。次の改訂では、また知らせます。</p>
        <div className="hrs">
          <label>伝えた日<input type="date" min={r.made} max={st.date} value={f.d} onChange={e => change({ d: e.target.value })} /></label>
          <label>伝えた相手（分からなければ「不明」）<input maxLength={30} autoComplete="off" value={f.person} onChange={e => change({ person: e.target.value })} /></label>
        </div>
        <Err>{er}</Err>
        <div className="row">
          <button className="go">伝えたので、出し直さない</button>
          <button type="button" onClick={() => closeDlg('told')}>やめる</button>
        </div>
      </form>
    </Dialog>
  );
}

// 回答した日で話がついたときだけ、工場の出荷日を動かす。いつ誰に了承をもらったかを残す
export function AgreeDialog({ id, site }) {
  const { st } = useApp(), r = E.lastReply(st, id), x = r?.rows.find(x => x.site === site), [f, setF] = useState({ d: st.date, person: r?.toInfo.person || '' }), [er, setEr] = useState('');
  if (!x) return null;
  const change = q => { setEr(''); setF({ ...f, ...q }); };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.agreeReply(c, id, site, f), `${r.name}の出荷日を${md(x.ans.d)}に変えました`);
    setEr(er);
    if (!er) closeDlg('agree');
  };
  return (
    <Dialog name="agree" aria-labelledby="agreeH">
      <form noValidate onSubmit={submit}>
        <h2 id="agreeH" tabIndex={-1} data-focus style={{ outline: 'none' }}>{r.to}と、{day(x.ans)}の出荷で話がつきましたか？</h2>
        <p>{r.name}の工場の出荷日を、{md(plan(st, site))}から{md(x.ans.d)}に変えます。配車が決まっていれば、決め直しになります。</p>
        <div className="hrs">
          <label>了承をもらった日<input type="date" min={r.made} max={st.date} value={f.d} onChange={e => change({ d: e.target.value })} /></label>
          <label>相手の担当者<input maxLength={30} autoComplete="off" placeholder="分からなければ空のまま" value={f.person} onChange={e => change({ person: e.target.value })} /></label>
        </div>
        <Err>{er}</Err>
        <div className="row">
          <button className="go">出荷日を{md(x.ans.d)}に変える</button>
          <button type="button" onClick={() => closeDlg('agree')}>やめる</button>
        </div>
      </form>
    </Dialog>
  );
}
