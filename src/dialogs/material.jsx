// 在庫を動かす・1種類だけ発注する
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { stockLens, mt, nextG, matKey } from '../lib/factory.js';
import { num, yenT, yen, md } from '../lib/format.js';
import { arrived } from '../actions.js';
import { app, openDlg, useApp, emit, closeDlg, commit, set, tryDo } from '../store.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Pick, DiaOptions, GradeOptions, LenOptions, Err } from '../ui/bits.jsx';

const KIND = { in: ['入庫', '入った本数', '入庫する', '入れる場所'], off: ['端材を足す', '端材の本数', '端材を足す', '入れる場所'], out: ['出庫', '出す本数', '出庫する', '出す場所'], move: ['移動', '移す本数', '移動する', '元の場所'], count: ['棚卸', '数えた本数', '在庫を合わせる', '数えた場所'], set: ['発注点と置き場', '発注点（本）', '保存する', 'いつもの置き場'] };
// 端材の傷みは「くずにする」で残すので、出庫の理由には出さない
const outWhys = s => ['不良・曲がり', '他の工場へ', '手作業で使用', '返品'].slice(s.off ? 1 : 0);
const outWhy = (m, s) => (outWhys(s).includes(m.why) ? m.why : outWhys(s)[0]);
const lineAt = m => app.st.stock.find(x => x.dia === +m.dia && x.len === +m.len && x.g === m.g) || { qty: 0, min: 0, at: {}, home: '' };

// 前に選んだ材料と操作は app.move に覚えておく。place は、その置き場から動かすとき
export function openMove(r, place) {
  const m = { ...app.move, ...(r && { dia: r.dia, len: r.len, g: r.g }) };
  if (r && m.kind === 'off') m.kind = 'out';
  if (!m.len) m.len = stockLens(app.st.stock.filter(s => !s.off || s.qty > 0).map(s => s.len))[0];
  app.move = m;
  openDlg('move', { place, focus: !!r });
}
// 材料や操作を選び直したら、本数は空に、置き場はありそうな所にする
function guess(m) {
  const s = lineAt(m), { st } = app, has = Object.keys(s.at).sort((a, b) => s.at[b] - s.at[a]);
  const place = m.kind === 'off' ? st.offHome : m.kind === 'in' || m.kind === 'set' || s.at[s.home] ? s.home : (has[0] ?? s.home);
  return { qty: m.kind === 'set' ? s.min : '', place, to: (st.places.find(p => p.id !== place) || { id: '' }).id };
}
export function MoveDialog({ place, focus }) {
  const { st, move: m } = useApp(), [f, setF] = useState(() => ({ ...guess(m), ...(place !== undefined && { place }) })), [er, setEr] = useState('');
  const pick = p => { app.move = { ...m, ...p }; setEr(''); setF(guess(app.move)); emit(); };
  const s = lineAt(m), off = m.kind === 'off', [, qtyL, goL, placeL] = KIND[m.kind], at = Object.keys(s.at), places = [{ id: '', name: '未定' }, ...st.places];
  const lens = stockLens(st.stock.filter(x => !x.off || x.qty > 0).map(x => x.len));
  const submit = e => {
    e.preventDefault();
    const { kind, g } = app.move, why = outWhy(app.move, lineAt(app.move)), v = f.qty, q = Number(v), d = +m.dia, l = +m.len, n = mt({ dia: d, len: l, g }), pid = f.place, pn = E.placeName(app.st, pid), min = kind === 'count' || kind === 'set' ? 0 : 1;
    if (v === '' || !Number.isInteger(q) || q < min || q > 99999) return setEr(`本数は${min}〜99999の整数で入れてください。`);
    const c = structuredClone(app.st), x = Number(m.off);
    const run = {
      off: () => {
        if (!Number.isInteger(x) || x < 100 || x > 11999) throw Error('長さは100〜11999mmの整数で入れてください。');
        E.addOffcut(c, d, x, q, '端材を追加', pid, g);
        return `${mt({ dia: d, len: x, g })}の端材を${q}本、${pn}に足しました`;
      },
      in: () => { E.receive(c, d, l, q, pid, undefined, g); return `${n}を${q}本、${pn}に入庫しました`; },
      out: () => { E.takeOut(c, d, l, q, why, pid, g); return `${n}を${pn}から${q}本出庫しました`; },
      move: () => { E.transfer(c, d, l, q, pid, f.to, g); return `${n}を${q}本、${pn}から${E.placeName(app.st, f.to)}へ移しました`; },
      count: () => { const x = E.countStock(c, d, l, q, pid, g); return x ? `${pn}の${n}を${q}本に合わせました（${x > 0 ? '+' : '−'}${Math.abs(x)}本）` : `${pn}の${n}は帳簿と同じ${q}本でした`; },
      set: () => {
        if (q > 0 && E.lineOf(c, d, l, g).off) throw Error('端材には発注点を付けられません。0のまま置き場だけ保存できます。');
        E.setMin(c, d, l, q, g);
        E.lineOf(c, d, l, g).home = pid;
        return `${n}の発注点と置き場を保存しました`;
      },
    };
    let msg;
    try { msg = run[kind](); } catch (x) { return setEr(x.message); }
    closeDlg('move');
    commit(c, msg);
  };
  return (
    <Dialog name="move" className="wide" aria-labelledby="recvH">
      <form noValidate onSubmit={submit}>
        <h2 id="recvH">在庫を動かす</h2>
        <Pick label="すること" items={Object.entries(KIND).map(([k, v]) => [k, v[0]])} value={m.kind} onPick={kind => pick({ kind })} />
        <div className="f" style={{ maxWidth: 720 }}>
          <label>太さ<select value={m.dia} onChange={e => pick({ dia: e.target.value, g: nextG(m.dia, e.target.value, m.g) })}><DiaOptions /></select></label>
          <label>鋼種<select value={m.g} onChange={e => pick({ g: e.target.value })}><GradeOptions /></select></label>
          {off ? <label>長さ（mm）<input type="number" inputMode="numeric" min="100" max="11999" value={m.off} onChange={e => set({ move: { ...m, off: e.target.value } })} /></label> : <label>長さ<select value={m.len} onChange={e => pick({ len: e.target.value })}><LenOptions list={lens} /></select></label>}
          <label><span>{qtyL}</span><input data-focus={focus || undefined} type="number" inputMode="numeric" min="0" max="99999" value={f.qty} onChange={e => setF({ ...f, qty: e.target.value })} /></label>
          {m.kind === 'out' && <label>理由<select value={outWhy(m, s)} onChange={e => set({ move: { ...m, why: e.target.value } })}>{outWhys(s).map(x => <option key={x}>{x}</option>)}</select></label>}
          <label><span>{placeL}</span><select value={f.place} onChange={e => setF({ ...f, place: e.target.value })}>{places.map(p => <option key={p.id} value={p.id}>{p.name}{!off && s.at[p.id] ? `（${num(s.at[p.id])}本）` : ''}</option>)}</select></label>
          {m.kind === 'move' && <label>移す先<select value={f.to} onChange={e => setF({ ...f, to: e.target.value })}>{places.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
        </div>
        {!off && <p className="sub">いまの在庫は{num(s.qty)}本です{at.length > 0 && `（${at.map(k => `${E.placeName(st, k)} ${num(s.at[k])}本`).join('、')}）`}。</p>}
        {m.kind === 'out' && s.off && <p className="sub">端材を捨てるときは、<a href="#stock" onClick={() => closeDlg('move')}>在庫一覧</a>の端材の「くずにする」を使うと、歩留まりのくずに入ります。</p>}
        {m.kind === 'out' && !s.off && m.why === '不良・曲がり' && <p className="sub">ここは、仕入れた材料そのものの不良に使います。加工した物の不良は、<a href="#defect">不良の記録</a>で入れると、作り直しの材料も出庫します。</p>}
        <Err>{er}</Err>
        <div className="row"><button className="go">{goL}</button><button type="button" onClick={() => closeDlg('move')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

// 端材をくずにする。r は E.offAges() の1行（同じ日に戻した分）
export function ScrapDialog({ r }) {
  const { st } = useApp(), s = lineAt(r), at = Object.keys(s.at).sort((a, b) => s.at[b] - s.at[a]);
  const [f, setF] = useState({ qty: r.qty, pid: at[0], why: '', memo: '' }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); };
  const q = Number(f.qty), ok = Number.isInteger(q) && q > 0 && q <= r.qty, over = ok ? q - (r.qty - r.use) : 0;
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.scrapOff(c, { ...r, ...f, qty: f.qty === '' ? NaN : q }), `${mt(r)}の端材${num(q)}本を、くずにしました`);
    setEr(er);
    if (!er) closeDlg('scrap');
  };
  return (
    <Dialog name="scrap" aria-labelledby="scrapH">
      <form noValidate onSubmit={submit}>
        <h2 id="scrapH">端材をくずにする</h2>
        <p><b>{mt(r)}</b>（{r.d ? `${md(r.d)}に戻した分` : '戻した日の記録がない分'}、{num(r.qty)}本）</p>
        <div className="hrs">
          <label>くずにする本数<input data-focus type="number" inputMode="numeric" min="1" max={r.qty} value={f.qty} onChange={e => change({ qty: e.target.value })} /></label>
          {at.length > 1 && <label>出す場所<select value={f.pid} onChange={e => change({ pid: e.target.value })}>{at.map(k => <option key={k} value={k}>{E.placeName(st, k)}（{num(s.at[k])}本）</option>)}</select></label>}
        </div>
        <div aria-live="polite">
          {ok && <p className="sub">重さは{num(q * r.kg / r.qty, 1)}kgです。</p>}
          {over > 0 && <p className="bad">このうち{num(over)}本は、これからの加工で使う予定です。くずにすると、代わりに定尺を使います。</p>}
        </div>
        <fieldset>
          <legend>理由</legend>
          {E.SCRAP_WHY.map(w => <label key={w} className="ck2"><input type="radio" name="scrapW" checked={f.why === w} onChange={() => change({ why: w })} /><span>{w}</span></label>)}
          {f.why === 'その他' && <label>理由（30文字まで）<input maxLength={30} autoComplete="off" value={f.memo} onChange={e => change({ memo: e.target.value })} /></label>}
        </fieldset>
        <p className="sub">今日の「くず」に入ります。この端材が出た加工の原価と歩留まりは変わりません。</p>
        <Err>{er}</Err>
        <div className="row"><button className="go">くずにする</button><button type="button" onClick={() => closeDlg('scrap')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

export function OrderDialog({ dia, len, g, qty }) {
  const { st } = useApp(), lens = stockLens([...st.stock.filter(s => !s.off).map(s => s.len), ...st.vendors.flatMap(v => v.items.map(x => x.len))]);
  const best = f => E.offerFor(st, +f.dia, +f.len, f.g).id;
  const [f, setF] = useState(() => { const x = { dia: dia || E.DIAS[0], len: len || lens[0], g: g || E.stdG(E.DIAS[0]), qty: qty || '' }; return { ...x, vendor: best(x) }; }), [er, setEr] = useState('');
  // 材料を変えたら、仕入れ先もおすすめに戻す
  const change = p => { setEr(''); const n = { ...f, ...p }; setF('qty' in p || 'vendor' in p ? n : { ...n, vendor: best(n) }); };
  const o = { dia: +f.dia, len: +f.len, g: f.g, qty: Number(f.qty), vendor: f.vendor }, offers = E.offers(st, o.dia, o.len, o.g), offer = offers.find(x => x.id === f.vendor), r = E.stockRows(st).find(x => matKey(x) === matKey(o));
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.order(c, o), `${mt(o)}を${num(o.qty)}本、発注中にしました`);
    setEr(er);
    if (!er) closeDlg('order');
  };
  return (
    <Dialog name="order" aria-labelledby="ordH">
      <form noValidate onSubmit={submit}>
        <h2 id="ordH">材料を発注する</h2>
        <div className="hrs"><label>太さ<select value={f.dia} onChange={e => change({ dia: e.target.value, g: nextG(f.dia, e.target.value, f.g) })}><DiaOptions /></select></label><label>長さ<select value={f.len} onChange={e => change({ len: e.target.value })}><LenOptions list={lens} /></select></label></div>
        <label style={{ marginTop: 12 }}>鋼種<select value={f.g} onChange={e => change({ g: e.target.value })}><GradeOptions /></select></label>
        <label style={{ marginTop: 12 }}>本数<input data-focus type="number" inputMode="numeric" min="1" max="99999" value={f.qty} onChange={e => change({ qty: e.target.value })} /></label>
        <label style={{ marginTop: 12 }}>仕入れ先<select value={f.vendor} onChange={e => change({ vendor: e.target.value })}>{offers.map(x => <option key={x.id} value={x.id}>{x.name}（{yenT(x.price)}）</option>)}<option value="">未定</option></select></label>
        <div aria-live="polite">
          <p className="sub">在庫 {num(r?.qty || 0)}本、使う予定 {num(r?.use || 0)}本、発注中 {num(r?.ordered || 0)}本{r?.need ? `。あと${num(r.need)}本の発注が必要です` : ''}</p>
          {offer && <p><b>{offer.price != null && o.qty > 0 && yen(E.orderYen({ ...o, price: offer.price })) + '、'}{md(E.arrivalDate(st, f.vendor))}に届く予定</b></p>}
        </div>
        <Err>{er}</Err>
        <div className="row"><button className="go">発注中にする</button><button type="button" onClick={() => closeDlg('order')}>やめる</button></div>
        <p className="sub">記録だけです。仕入れ先には送られません。発注書を印刷して渡してください。</p>
      </form>
    </Dialog>
  );
}

// 届いた材料の記録。何も変えずに「入庫する」を押せば、全部届いたことになる
export function ArriveDialog({ id }) {
  const { st } = useApp(), [o] = useState(() => ({ ...E.byId(st.orders, id) }));
  const [rows, setRows] = useState([{ heat: '', qty: o.qty }]), [f, setF] = useState({ sheet: false, rest: 'wait', due: '' }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); }, row = (i, p) => { setEr(''); setRows(rows.map((r, n) => (n === i ? { ...r, ...p } : r))); };
  const n = rows.reduce((a, r) => a + (Number(r.qty) || 0), 0), left = o.qty - n;
  const submit = e => {
    e.preventDefault();
    let r;
    const er = tryDo(c => { r = E.arrive(c, id, { rows: rows.map(x => ({ heat: x.heat, qty: Number(x.qty), cert: x.cert || '' })), sheet: f.sheet, rest: f.rest, due: f.due || null }); }, () => arrived(r));
    setEr(er);
    if (!er) closeDlg('arrive');
  };
  return (
    <Dialog name="arrive" aria-labelledby="arrH">
      <form noValidate onSubmit={submit}>
        <h2 id="arrH">届いた材料を記録する</h2>
        <p><b>{mt(o)}</b>（{E.partyOf(st, 'vendors', o.vendor)}、{o.all ? '残り' : '発注'} {num(o.qty)}本）</p>
        {rows.map((r, i) => (
          <div key={i} className="hrs" style={{ marginTop: i ? 8 : 0, alignItems: 'end' }}>
            <label>{i ? `ヒート番号（${i + 1}行目）` : 'ヒート番号'}<input data-focus={i ? undefined : true} maxLength={20} autoComplete="off" placeholder="後からでも可" value={r.heat} onChange={e => row(i, { heat: e.target.value })} /></label>
            <label>届いた本数<input type="number" inputMode="numeric" min="1" max="99999" value={r.qty} onChange={e => row(i, { qty: e.target.value })} /></label>
          </div>
        ))}
        <p className="row" style={{ marginTop: 8 }}>
          <button type="button" onClick={() => { setEr(''); setRows([...rows, { heat: '', qty: Math.max(0, left) || '' }]); }}>別のヒート番号を足す</button>
          {rows.length > 1 && <button type="button" onClick={() => { setEr(''); setRows(rows.slice(0, -1)); }}>最後の行を消す</button>}
        </p>
        <div aria-live="polite">
          {left > 0 && n > 0 && (
            <>
              <p style={{ margin: '12px 0 0' }}><b>発注より{num(left)}本少なく届きました。残りは？</b></p>
              <Pick label="残りの本数" items={[['wait', 'あとで届く'], ['end', 'もう届かない']]} value={f.rest} onPick={rest => change({ rest })} />
              {f.rest === 'wait' ? <label>残りが届く日（分からなければ空のまま）<input type="date" min={st.date} value={f.due} onChange={e => change({ due: e.target.value })} /></label> : <p className="sub">残りの発注は取り消します。足りなければ、発注の画面にまた出ます。</p>}
            </>
          )}
          {left < 0 && <p className="bad">発注より{num(-left)}本多い本数です。そのまま入庫できます。</p>}
        </div>
        <div className="chk" style={{ marginTop: 12 }}><label><input type="checkbox" checked={f.sheet} onChange={e => change({ sheet: e.target.checked })} />ミルシートを受け取った</label></div>
        {f.sheet && rows.length > 1 && <p className="sub" style={{ margin: '4px 0 0' }}>どの行も「受け取った」になります。一部だけのときは、入庫したあと「入荷とミルシート」で行ごとに直せます。</p>}
        {f.sheet && rows.map((r, i) => <label key={i} style={{ marginTop: 8 }}>{rows.length > 1 ? `${r.heat.trim() || `${i + 1}行目`}のミルシートの番号（あれば）` : 'ミルシートの番号（あれば）'}<input maxLength={30} autoComplete="off" value={r.cert || ''} onChange={e => row(i, { cert: e.target.value })} /></label>)}
        <Err>{er}</Err>
        <div className="row"><button className="go">入庫する</button><button type="button" onClick={() => closeDlg('arrive')}>やめる</button></div>
      </form>
    </Dialog>
  );
}
