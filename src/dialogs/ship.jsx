// 出荷を変える・分納・積み込み・請求書・売値
import { useState, useRef } from 'react';
import { act, showPaper, go, setDraft } from '../actions.js';
import { E } from '../lib/engine.js';
import { SEE } from '../lib/env.js';
import { haulTxt, siteJobs, lastFinish, nS, spec } from '../lib/factory.js';
import { timeValue, readTime, mins, dueTxt, num, hm, md, yenR, when, lateTxt } from '../lib/format.js';
import { useApp, tryDo, closeDlg, app, toast, openDlg, set } from '../store.js';
import { tourAt } from '../tour.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Err } from '../ui/bits.jsx';
import { SitePlace } from '../ui/SitePlace.jsx';

const top = { marginTop: 12 };

export function SiteDialog({ id }) {
  const { st } = useApp(), s = E.byId(st.sites, id);
  const [f, setF] = useState({ name: s.name, client: s.client ? E.partyOf(st, 'clients', s.client) : '', date: s.date, due: timeValue(s.due), truck: s.truck, addr: s.addr, tel: s.tel }), [er, setEr] = useState('');
  const on = k => ({ value: f[k], onChange: e => { setEr(''); setF({ ...f, [k]: e.target.value }); } });
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.setSite(c, id, { name: f.name, client: E.clientFor(c, f.client), date: f.date, due: readTime(f.due), truck: f.truck, addr: f.addr, tel: f.tel }), `${f.name.trim()}の出荷を変えました`);
    setEr(er);
    if (!er) closeDlg('site');
  };
  const best = E.haulFor(st, s, ''), load = E.loadOf(st, id);
  return (
    <Dialog name="site" aria-labelledby="siteH">
      <form noValidate onSubmit={submit}>
        <h2 id="siteH">出荷を変える</h2>
        <label>現場の名前<input maxLength={24} autoComplete="off" {...on('name')} /></label>
        <label style={top}>出荷先（新しい名前を入れると登録します）<input list="cNames" maxLength={30} autoComplete="off" placeholder="未定" {...on('client')} /></label>
        <div className="hrs" style={top}><label>出荷日<input type="date" min={st.date} {...on('date')} /></label><label>出荷時刻<input type="time" {...on('due')} /></label></div>
        <label style={top}>現場の住所<input maxLength={60} autoComplete="off" placeholder="トラックが向かう場所" {...on('addr')} /></label>
        <label style={top}>現場の連絡先<input maxLength={40} autoComplete="off" placeholder="例 現場事務所 000-0000-0000" {...on('tel')} /></label>
        {best && !E.runsOf(st, id).length && (
          <label style={top}>トラック<select {...on('truck')}><option value="">おすすめ（{best.truck.name}：{haulTxt(best)}）</option>{st.trucks.map(t => <option key={t.id} value={t.id}>{t.name}：{haulTxt(E.haul(load, t))}</option>)}</select></label>
        )}
        <p aria-live="polite"><SiteEffect id={id} date={f.date} due={E.parseTime(f.due)} /></p>
        <Err>{er}</Err>
        <div className="row"><button className="go">保存する</button><button type="button" onClick={() => closeDlg('site')}>やめる</button></div>
        {st.jobs.some(j => j.siteId === id && j.count) && <p className="sub">加工の本数や寸法が変わったときは、<a href="#revise" onClick={() => app.draft.rev?.site !== id && setDraft({ rev: { site: id } })}>設計変更</a>で直します。</p>}
      </form>
    </Dialog>
  );
}
// その日時なら間に合うか
function SiteEffect({ id, date, due }) {
  const { st } = app, l = siteJobs(st, id);
  if (due == null || !E.validDate(date) || !l.length) return null;
  if (E.hoursOf(st, date).off) return <span className="bad">{md(date)}は工場が休みです。</span>;
  const fc = E.forecast(st), end = lastFinish(l, fc), at = E.readyAt(st, { date, due });
  if (end == null) return '材料待ちのため、終わる時刻はまだ分かりません。';
  if (l.every(E.jobDone)) return '加工は終わっています。';
  return end > at ? <><span className="bad">{mins(end - at)}遅れます</span>（{when(end)}に終わる見込み）</> : `間に合います（${when(end)}に終わる見込み。${when(at)}から結束と積み込み）`;
}

// 分納：束を選んで、別の回に移す。両方の回が間に合うかをその場で出す
export function SplitDialog({ id }) {
  const { st } = useApp(), s = E.byId(st.sites, id), jobs = siteJobs(st, id), others = E.groupOf(st, s).filter(x => x !== s && !x.shippedAt);
  const midway = j => E.started(st, j) && !E.jobDone(j);
  const [keys, setKeys] = useState(() => {
    // 加工か積み込みが進んでいるときは、残りの分を選んでおく
    const loaded = Object.keys(s.load).length, some = jobs.some(E.jobDone) || loaded;
    return jobs.flatMap(j => {
      const b = E.bundles(j), done = E.jobDone(j), on = u => some && (done ? loaded && !s.load[u.key] : !b.some(x => s.load[x.key]));
      if (midway(j) && b.length > 1) return on(b[0]) ? b.map(u => u.key) : [];
      return b.filter(u => !s.load[u.key] && on(u)).map(u => u.key);
    });
  });
  const [f, setF] = useState(() => {
    let d = E.addDays(s.date > st.date ? s.date : st.date, 1);
    for (let i = 0; i < 30 && E.hoursOf(st, d).off; i++) d = E.addDays(d, 1);
    return { to: others[0]?.id || '', date: d, due: timeValue(s.due) };
  });
  const [er, setEr] = useState(''), change = p => { setEr(''); setF({ ...f, ...p }); };
  const pick = (k, on) => { setEr(''); setKeys(on ? [...keys, ...k] : keys.filter(x => !k.includes(x))); };
  const split = c => E.splitSite(c, id, jobs.flatMap(j => E.bundles(j).map(u => u.key)).filter(k => keys.includes(k)), { to: f.to, date: f.date, due: readTime(f.due) });
  const submit = e => {
    e.preventDefault();
    let d;
    const er = tryDo(c => { d = split(c); });
    setEr(er);
    if (er) return;
    closeDlg('split');
    toast(`${keys.length}束を${dueTxt(d)} 出荷に回しました`);
  };
  return (
    <Dialog name="split" className="wide" aria-labelledby="splitH">
      <form noValidate onSubmit={submit}>
        <h2 id="splitH">分けて納める</h2>
        <p>{nS(s)}（{dueTxt(s)} 出荷）</p>
        <p><b>別の日に回す束を選んでください。</b></p>
        <ul className="ll">
          {jobs.map(j => {
            const b = E.bundles(j), mid = midway(j), all = b.map(u => u.key);
            return (
              <li key={j.id}><div>
                <b>{E.tagNo(j)} {j.part}</b>　{E.jobDone(j) ? '加工済み' : mid ? '加工の途中' : 'これから加工'}<br /><span className="sub">{spec(j)}、{num(j.count)}本、{num(E.jobWeight(j))}kg</span>
                <div className="chk">
                  {mid && b.length > 1 ? (
                    b.some(u => s.load[u.key]) ? <span className="sub">積み始めているので移せません</span> : <>
                      <label><input type="checkbox" checked={keys.includes(all[0])} onChange={e => pick(all, e.target.checked)} />全部（{b.length}束）</label>
                      <span className="sub" style={{ alignSelf: 'center' }}>加工の途中は、束に分けられません</span></>
                  ) : b.map(u => (
                    <label key={u.key}><input type="checkbox" checked={keys.includes(u.key)} disabled={!!s.load[u.key]} onChange={e => pick([u.key], e.target.checked)} />{b.length > 1 || j.nos ? u.no + '束目' : '1束'}（{num(u.count)}本）{s.load[u.key] ? '積み込み済み' : ''}</label>
                  ))}
                </div>
              </div></li>
            );
          })}
        </ul>
        {others.length > 0 && <label style={{ marginTop: 14, maxWidth: 360 }}>回す先<select value={f.to} onChange={e => change({ to: e.target.value })}>{others.map(x => <option key={x.id} value={x.id}>{dueTxt(x)} 出荷の回</option>)}<option value="">新しい回を作る</option></select></label>}
        {!f.to && <div className="hrs" style={{ marginTop: 12, maxWidth: 420 }}><label>出荷日<input type="date" min={st.date} value={f.date} onChange={e => change({ date: e.target.value })} /></label><label>出荷時刻<input type="time" value={f.due} onChange={e => change({ due: e.target.value })} /></label></div>}
        {s.sell?.kind === 'sum' && <p className="sub">この現場の売値は一式です。回ごとの額は、重さで割り振った目安になります（運賃や値引きも含みます）。</p>}
        <div id="splitI" aria-live="polite">{keys.length > 0 && <SplitEffect split={split} />}</div>
        <Err>{er}</Err>
        <div className="row"><button className="go" disabled={!keys.length}>分ける</button><button type="button" onClick={() => closeDlg('split')}>やめる</button></div>
      </form>
    </Dialog>
  );
}
function SplitEffect({ split }) {
  const c = structuredClone(app.st);
  let d;
  try { d = split(c); } catch (x) { return <p className="bad">{x.message}</p>; }
  const fc = E.forecast(c);
  return <>
    <h3 style={{ marginBottom: 0 }}>分けたあと</h3>
    <ul className="ll">
      {E.groupOf(c, d).filter(x => !x.shippedAt).map(x => {
        const l = siteJobs(c, x.id), end = lastFinish(l, fc), at = E.readyAt(c, x);
        return (
          <li key={x.id}>
            <div><b>{dueTxt(x)} 出荷</b><br /><span className="sub">{l.reduce((a, j) => a + E.bundleCount(j), 0)}束、{num(l.reduce((a, j) => a + E.jobWeight(j), 0))}kg</span></div>
            <span>{l.every(E.jobDone) ? '加工は終わっています' : end == null ? <span className="bad">材料待ち</span> : end > at ? <span className="bad">{mins(end - at)}遅れます</span> : `間に合います（${when(end)}に終わる）`}</span>
          </li>
        );
      })}
    </ul>
  </>;
}

// 積み込みの照合。絵符を1束ずつ読み、全部そろうと出荷できる。msg はこの小窓の中に出す知らせ {t, bad}
export function LoadDialog({ id, msg }) {
  const { st, tour } = useApp(), s = E.byId(st.sites, id), l = E.loadState(st, s), [no, setNo] = useState(''), box = useRef(null), guide = tour && tourAt().g;
  // 絵符を読まずに積むときは、1束ごとに理由を聞く。読み取り機が使えないときだけは、この小窓を閉じるまで続けて使う
  const [by, setBy] = useState(''), [ask, setAsk] = useState('');
  const byHand = tag => (tour ? add(tag) : by ? add(tag, by) : setAsk(tag));
  const show = (t, bad = false) => openDlg('load', { id, msg: { t, bad } });
  const quiet = f => { const er = tryDo(f); set({ toast: null }); return er; };
  const focus = () => setTimeout(() => box.current?.focus());
  const add = (tag, why) => {
    setAsk('');
    let u;
    const er = quiet(c => { u = E.loadTag(c, id, tag, why); });
    if (er) { // 断られた文字は残して選んでおく。続けて読めば置きかわり、手でも直せる
      setTimeout(() => box.current?.select());
      return show(er, true);
    }
    setNo('');
    focus();
    const n = E.loadState(app.st, E.byId(app.st.sites, id)), heavy = n.kg > n.max;
    show(`${u.tag} ${u.j.part}を積みました${why ? '（絵符は読んでいません）' : ''}。${n.done ? '全部そろいました' : `あと${n.rest.length}束です`}${heavy ? `。この束だけで${n.truck.name}に積める重さを超えます` : ''}`, heavy);
  };
  const off = key => { quiet(c => E.unloadTag(c, id, key)); show('降ろしました'); };
  const turn = () => { const er = quiet(c => E.turnTrip(c, id)); show(er || `${E.byId(app.st.sites, id).trip}便目に積みます`, !!er); focus(); };
  const list = l.jobs.map(j => { const b = E.bundles(j); return { j, b, k: b.filter(u => s.load[u.key]).length }; }).sort((a, b) => (a.k === a.b.length) - (b.k === b.b.length));
  const btn = (u, one, text) => { const on = !!s.load[u.key]; return <button key={u.key} data-tour={on ? undefined : `loadOne-${u.tag}`} onClick={() => (on ? off(u.key) : byHand(u.tag))} aria-pressed={one ? undefined : on} aria-label={`${u.tag}を${on ? '降ろす' : '積んだことにする'}`}>{text}</button>; };
  return (
    <Dialog name="load" className="wide" aria-labelledby="loadH">
      <h2 id="loadH">{nS(s)}の積み込み</h2>
      {lateTxt(s) && <p className="bad">出荷は {dueTxt(s)} の予定です。{lateTxt(s)}。</p>}
      <SitePlace s={s} quiet />
      {guide && <p className="tg">{guide}</p>}
      <p style={{ margin: 0 }}><b>{l.units.length}束のうち{l.on.length}束を積みました</b></p>
      {l.plan && <div className="haul">
        <span><b>{l.run || s.truck ? l.truck.name : `トラック未定（${l.truck.name}の目安）`}</b>{((l.runs.length || l.plan.trips) > 1 || l.trip > 1) && `、${l.trip}便目`}{l.run && `、${hm(l.run.t)}発`}</span>
        <span className="hg">重さ<span className="bar"><i style={{ width: `${Math.min(1, l.kg / l.max) * 100}%` }} /></span><b>{num(l.kg)} / {num(l.max)}kg</b></span>
        {l.plan.over && <span className="bad">荷台からはみ出す加工があります</span>}
      </div>}
      {l.run && l.run.sites.length > 1 && <>
        <p className="sub" style={{ margin: '10px 0 4px' }}>同じ便に載せる現場（重さは合計です）</p>
        <div className="pick" style={{ margin: 0 }}>{l.run.sites.map(i => E.byId(st.sites, i)).map(x => <button key={x.id} type="button" aria-pressed={x.id === id} disabled={!!x.shippedAt} onClick={() => { openDlg('load', { id: x.id }); focus(); }}>{nS(x)}{x.shippedAt ? '（出荷済み）' : ''}</button>)}</div>
      </>}
      {!l.done && (
        <form className="row" style={{ marginTop: 14 }} noValidate onSubmit={e => { e.preventDefault(); add(no); }}>
          <label style={{ flex: '1 1 200px', maxWidth: 320 }}>絵符の番号（QRコードを読むか、番号を手で入れる）<input ref={box} data-focus autoComplete="off" placeholder="例 0003-1" value={no} onChange={e => setNo(e.target.value)} /></label>
          <button className="go" style={{ alignSelf: 'end' }}>積む</button>
        </form>
      )}
      {ask && <div className="lmsg" role="group" aria-label="絵符を読まない理由">
        <b>{ask}の絵符を読まずに積みます。理由は？</b>
        <p className="sub" style={{ margin: '4px 0 8px' }}>現物が{ask}か確かめてから選んでください。理由は記録に残ります。「読み取り機が使えない」は、続けて積む束にも使います。</p>
        <div className="row">{E.HAND.map(x => <button key={x} type="button" onClick={() => { setBy(x === E.HAND[2] ? x : ''); add(ask, x); }}>{x}</button>)}<button type="button" onClick={() => setAsk('')}>やめる</button></div>
      </div>}
      {by && !ask && !l.done && <p className="sub">絵符を読まない理由：{by} <button type="button" onClick={() => setBy('')}>選び直す</button></p>}
      {msg?.t && !ask && <p className={`lmsg${msg.bad ? ' ng' : ''}`} role="alert">{msg.t}</p>}
      {(l.full || (!l.own && l.trip > 1)) && <p><button onClick={turn}>{l.own || l.trip === 1 ? '次の便に積む' : '前の便に戻る'}</button></p>}
      <ul className="ll">
        {list.map(({ j, b, k }) => {
          const one = b.length === 1, on = s.load[b[0].key];
          return (
            <li key={j.id}>
              <span className="ck" aria-hidden="true">{k === b.length ? '✓' : '☐'}</span>
              <div><b>{E.tagNo(j)} {j.part}</b>{!one && `　${b.length}束のうち${k}束`}<br /><span className="sub">{spec(j)}、{num(j.count)}本、{num(E.jobWeight(j))}kg{one && on && l.trip > 1 && `、${on.trip}便目`}{b.some(u => s.load[u.key]?.by) && `、絵符を読まずに積んだ束 ${b.filter(u => s.load[u.key]?.by).length}束`}</span></div>
              {one ? btn(b[0], true, on ? '降ろす' : '積んだ') : <div className="bs">{b.map(u => { const o = s.load[u.key]; return btn(u, false, `${o ? '✓ ' : ''}${u.no}束目${o && l.trip > 1 ? `（${o.trip}便）` : ''}`); })}</div>}
            </li>
          );
        })}
      </ul>
      {l.done ? <>
        {!st.own.name && <p className="sub">納品書に入れる自社の名前は、「設定」の「取引先」で登録できます。</p>}
        <div className="row"><button className="go" data-tour="ship" onClick={() => act.ship(true)}>{SEE || tour ? '出荷して納品書を見る' : '出荷して納品書を印刷する'}</button><button onClick={() => act.ship(false)}>出荷だけする</button><button onClick={() => closeDlg('load')}>閉じる</button></div>
      </> : <div className="row"><button onClick={() => closeDlg('load')}>閉じる</button>{l.on.length > 0 && <button onClick={() => act.splitO(id)}>残りを別の日に納める</button>}</div>}
    </Dialog>
  );
}

export function BillDialog({ id }) {
  const { st } = useApp(), list = E.unbilled(st).filter(s => s.client === id).sort((a, b) => (a.shippedOn < b.shippedOn ? -1 : a.shippedOn > b.shippedOn ? 1 : a.shippedAt - b.shippedAt));
  // 締め日を選ぶと、その日までの出荷・請求日・支払期限がまとめて決まる
  const c = E.byId(st.clients, id), cl = E.closings(st, id), upTo = d => list.filter(s => s.shippedOn <= d), of = d => ({ close: d, sites: upTo(d).filter(s => E.sellOf(st, s) !== null).map(s => s.id), date: d, due: E.payDue(c, d) });
  const [f, setF] = useState(() => of(cl[0]?.d || E.closeOf(c, st.date))), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); }, value = { ...f, sites: list.map(s => s.id).filter(x => f.sites.includes(x)) };
  const submit = e => {
    e.preventDefault();
    let b;
    const er = tryDo(c => { b = E.makeBill(c, id, value); }, '請求書を作りました');
    setEr(er);
    if (er) return;
    closeDlg('bill');
    showPaper({ kind: 'bill', no: b.no });
  };
  const same = st.bills.filter(x => !x.off && x.client === id && (x.close || E.closeOf(c, x.date)) === f.close);
  const miss = [!st.own.reg && '登録番号', !st.own.bank && '振込先'].filter(Boolean);
  let b;
  try { b = E.makeBill(structuredClone(st), id, value); } catch {}
  return (
    <Dialog name="bill" aria-labelledby="billH">
      <form noValidate onSubmit={submit}>
        <h2 id="billH">{E.partyOf(st, 'clients', id)}への請求書</h2>
        <p className="sub">{E.termsTxt(c)}の会社です。<button type="button" className="lk" onClick={() => { closeDlg('bill'); go('party'); }}>条件を変える</button></p>
        <label>どの締めの分<select value={f.close} onChange={e => change(of(e.target.value))}>{cl.map(x => <option key={x.d} value={x.d}>{md(x.d)}締め（{upTo(x.d).length}件）</option>)}</select></label>
        {same.length > 0 && <p className="bad">{md(f.close)}締めの請求書 {same.map(x => x.no).join('、')} が、もうあります。1枚にまとめるなら、先にそちらを取り消してください。</p>}
        {f.close > st.date && <p className="sub">締め日はこれからです。このあと出荷した分は、別の請求書になります。</p>}
        <fieldset>
          <legend>請求する出荷</legend>
          {list.map(s => { const y = E.sellOf(st, s); return <label key={s.id} className="ck2"><input type="checkbox" disabled={y === null} checked={f.sites.includes(s.id)} onChange={e => change({ sites: e.target.checked ? [...f.sites, s.id] : f.sites.filter(x => x !== s.id) })} /><span>{nS(s)}<br /><span className="sub">{md(s.shippedOn)} 出荷、{y === null ? '売値が未登録' : yenR(y)}</span></span></label>; })}
        </fieldset>
        <div className="hrs"><label>請求日<input type="date" value={f.date} onChange={e => change({ date: e.target.value })} /></label><label>支払期限<input type="date" value={f.due} onChange={e => change({ due: e.target.value })} /></label></div>
        <div aria-live="polite">{b && <p>{yenR(b.sum)} ＋ 消費税{b.rate}% {yenR(b.tax)}<br /><b>請求額 {yenR(b.total)}</b></p>}</div>
        {miss.length > 0 && <p className="bad">自社の{miss.join('と')}が空のままです。{!st.own.reg && '登録番号のない請求書は、相手から差し戻されることがあります。'}<button type="button" className="lk" onClick={() => { closeDlg('bill'); go('party'); }}>取引先で入れる</button></p>}
        <Err>{er}</Err>
        <div className="row"><button className="go">{SEE ? '請求書を作る' : '作って印刷する'}</button><button type="button" onClick={() => closeDlg('bill')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

// 入金の記録。残りの額が最初から入っているので、そのまま入っていれば押すだけ
export function PayDialog({ no }) {
  const { st } = useApp(), b = st.bills.find(x => x.no === no), left = E.owed(b);
  const [f, setF] = useState({ d: st.date, yen: String(left), gap: '', memo: '' }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); }, yen = f.yen.trim() === '' ? NaN : Number(f.yen), rest = left - yen;
  const gap = f.gap === E.PAY_GAP[0] && rest > E.FEE_MAX ? '' : f.gap; // 手数料の上限を超えたら「あとで入る」に戻す
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.addPay(c, no, { d: f.d, yen, gap: rest > 0 ? gap : '', memo: f.memo }), `${b.to}からの入金 ${yenR(yen || 0)}を記録しました`);
    setEr(er);
    if (!er) closeDlg('pay');
  };
  const drop = i => { const er = tryDo(c => E.dropPay(c, no, i), '入金の記録を消しました'); setEr(er); if (!er) closeDlg('pay'); };
  return (
    <Dialog name="pay" aria-labelledby="payH">
      <form noValidate onSubmit={submit}>
        <h2 id="payH">{b.to}からの入金</h2>
        <p>{no}、請求額 {yenR(b.total)}<br />支払期限 {md(b.due)}</p>
        {b.pays.length > 0 && <ul className="ll">{b.pays.map((x, i) => <li key={i}><div><b>{yenR(x.yen)}</b><br /><span className="sub">{md(x.d)}に入金{x.fee ? `、振込手数料 ${yenR(x.fee)}` : ''}{x.cut ? `、${x.why} ${yenR(x.cut)}` : ''}</span></div><button type="button" onClick={() => drop(i)} aria-label={`${md(x.d)}の入金の記録を消す`}>消す</button></li>)}</ul>}
        {left > 0 ? <>
          <div className="hrs"><label>入った金額（円）<input type="number" inputMode="numeric" min="1" value={f.yen} onChange={e => change({ yen: e.target.value })} /></label><label>入った日<input type="date" max={st.date} value={f.d} onChange={e => change({ d: e.target.value })} /></label></div>
          {f.d < b.date && f.d >= (b.made || b.date) && f.d <= st.date && <p className="pnote" role="status">請求日（{md(b.date)}）より前の日です。日付が合っていれば、<b>このまま記録できます</b>。</p>}
          {rest > 0 && <fieldset>
            <legend>足りない{yenR(rest)}は</legend>
            {['', ...E.PAY_GAP].map(g => { const no = g === E.PAY_GAP[0] && rest > E.FEE_MAX; return <label key={g} className="ck2"><input type="radio" name="payF" disabled={no} checked={gap === g} onChange={() => change({ gap: g })} /><span>{g ? `${g}${g === 'その他' ? 'の理由で' : 'として'}引かれた` : 'あとで入る'}{no && <span className="sub">（{num(E.FEE_MAX)}円まで）</span>}</span></label>; })}
            {gap === 'その他' && <label>理由（30文字まで）<input maxLength={30} autoComplete="off" value={f.memo} onChange={e => change({ memo: e.target.value })} /></label>}
          </fieldset>}
          <p aria-live="polite">{rest >= 0 ? <b>{rest === 0 || gap ? 'これで全額そろいます' : `記録したあとの残り ${yenR(rest)}`}</b> : ''}</p>
        </> : <p><b>全額そろいました</b></p>}
        <Err>{er}</Err>
        <div className="row">{left > 0 && <button className="go">入金を記録する</button>}<button type="button" onClick={() => closeDlg('pay')}>{left > 0 ? 'やめる' : '閉じる'}</button></div>
      </form>
    </Dialog>
  );
}

// 請求書の取り消し。理由を選んでから、赤いボタンで取り消す
export function BillNgDialog({ no }) {
  const { st } = useApp(), b = st.bills.find(x => x.no === no), its = b.items.filter(x => E.byId(st.sites, x.site)), has = its.length > 0, [f, setF] = useState({ why: '', memo: '', stop: [] }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.cancelBill(c, no, f.why, f.memo, f.stop), `請求書 ${no} を取り消しました。${!has ? 'もとの出荷の記録は残っていません' : f.stop.length === its.length ? '出荷は、もう請求しない扱いです' : f.stop.length ? `${f.stop.length}件は、もう請求しない扱いです。ほかの出荷は「まだ請求していない」に戻ります` : '出荷は「まだ請求していない」に戻ります'}`);
    setEr(er);
    if (!er) closeDlg('billNg');
  };
  return (
    <Dialog name="billNg" aria-labelledby="bngH">
      <form noValidate onSubmit={submit}>
        <h2 id="bngH">請求書 {no} を取り消しますか？</h2>
        <p>{b.to}、{yenR(b.total)}（税込み）です。相手に渡していたら、連絡も必要です。番号と中身は、理由と一緒に残ります。</p>
        <fieldset>
          <legend>取り消す理由</legend>
          {E.BILL_NG.map(w => <label key={w} className="ck2"><input type="radio" name="bngW" checked={f.why === w} onChange={() => change({ why: w, stop: w === '二重に請求した' ? its.map(x => x.site) : [] })} /><span>{w}{w === '宛先のまちがい' && f.why === w && <><br /><span className="sub">取り消したあと、請求先を変えて作り直せます。</span></>}</span></label>)}
        </fieldset>
        <label>ひとこと（{f.why === 'その他' ? '必須' : 'なくてもよい'}、30文字まで）<input maxLength={30} autoComplete="off" value={f.memo} onChange={e => change({ memo: e.target.value })} /></label>
        {has && <fieldset>
          {its.length > 1 && <legend>もう請求しない出荷</legend>}
          {its.map(x => <label key={x.site} className="ck2"><input type="checkbox" checked={f.stop.includes(x.site)} onChange={e => change({ stop: e.target.checked ? [...f.stop, x.site] : f.stop.filter(i => i !== x.site) })} /><span>{its.length > 1 ? <>{x.name}<br /><span className="sub">{md(x.d)} 出荷、{yenR(x.yen)}</span></> : 'この出荷は、もう請求しない'}</span></label>)}
          <p className="sub">ほかで請求済みのときなどに選びます（あとで戻せます）。選ばなければ、「まだ請求していない」に戻ります。</p>
        </fieldset>}
        <Err>{er}</Err>
        <div className="row"><button className="del">請求書を取り消す</button><button type="button" onClick={() => closeDlg('billNg')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

export function SellDialog({ id }) {
  const { st } = useApp(), s = E.byId(st.sites, id), p = E.byId(st.clients, s.client);
  const [f, setF] = useState({ kind: s.sell ? s.sell.kind : p?.price != null ? '' : 'ton', v: s.sell ? s.sell.v : '' }), [er, setEr] = useState('');
  const change = x => { setEr(''); setF({ ...f, ...x }); }, value = f.kind ? { kind: f.kind, v: f.v === '' ? NaN : +f.v } : null;
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.setSell(c, id, value), `${nS(s)}の売値を変えました`);
    setEr(er);
    if (!er) closeDlg('sell');
  };
  let g;
  const c = structuredClone(st);
  try { E.setSell(c, id, value); g = E.grossOf(c, E.byId(c.sites, id)); } catch {}
  return (
    <Dialog name="sell" aria-labelledby="sellH">
      <form noValidate onSubmit={submit}>
        <h2 id="sellH">売値を決める</h2>
        <p><b>{nS(s)}</b>{E.groupOf(st, s).length > 1 && <><br /><span className="sub">分納のすべての回に使います。一式の金額は、重さで分けます。</span></>}</p>
        <label>決め方<select value={f.kind} onChange={e => change({ kind: e.target.value })}><option value="">出荷先の単価を使う（{p ? `${p.name}、${p.price != null ? num(p.price) + '円/t' : '未登録'}` : '出荷先が未定'}）</option><option value="ton">この現場の1tあたりの単価を決める</option><option value="sum">この現場の金額を決める（一式）</option></select></label>
        {f.kind && <label style={top}><span>{f.kind === 'sum' ? '金額（円、税抜き）' : '1tあたり（円、税抜き）'}</span><input data-focus type="number" inputMode="numeric" min="1" value={f.v} onChange={e => change({ v: e.target.value })} /></label>}
        <div aria-live="polite">{g && (g.sell === null ? <p className="sub">出荷先の単価が未登録なので、売値は出ません。</p> : <p>売値 {yenR(g.sell)}、原価 {yenR(g.cost)}<br />{g.gross < 0 ? <b className="bad">{yenR(-g.gross)}の赤字</b> : <b>粗利 {yenR(g.gross)}（{num(g.rate * 100, 1)}%）</b>}</p>)}</div>
        <Err>{er}</Err>
        <div className="row"><button className="go">保存する</button><button type="button" onClick={() => closeDlg('sell')}>やめる</button></div>
      </form>
    </Dialog>
  );
}
