// 見積。左で入れると、右に「受けてよいか」（納期・材料・ほかの現場・粗利）がその場で出る
import { useRef, useState } from 'react';
import { act, setDraft, showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { QUOTE, SEE } from '../lib/env.js';
import { mt, nS, nextG } from '../lib/factory.js';
import { about, dayDiff, dueAbs, hm, md, mins, num, readNum, readTime, room, timeValue, when, yenR } from '../lib/format.js';
import { app, closeDlg, openDlg, tryDo, useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Shape } from '../ui/Shape.jsx';
import { DiaOptions, Err, GradeOptions, joinBr } from '../ui/bits.jsx';

const example = st => ['柱 帯筋,フープ,D10 SD295,450×450,80', '柱 主筋,まっすぐ,D22 SD345,3800,24', 'ベース筋,コ曲げ,D13 SD295,250×1500×250,60'].map(x => `北町倉庫,${md(E.quoteDate(st))} 15:00,${x},見本建設`).join('\n');
export const firstRow = () => ({ id: 1, part: '', shape: 'L', dia: 13, g: E.stdG(13), d: ['2400', '300'], count: '300' });
export const toRow = (x, id) => ({ id, part: x.part, shape: x.shape, dia: x.dia, g: x.g, d: x.dims.map(String), count: String(x.count), v: x.v == null ? '' : String(x.v) });
// 運賃・値引きなどの行。off＝引く行。画面では、いつもプラスの数で入れる
const toExtra = x => ({ name: x.name, fare: x.fare, yen: (x.off ? -1 : 1) * readNum(x.v) });
export const toItem = r => ({ part: r.part.trim() || E.SHAPES[r.shape].name, shape: r.shape, dia: r.dia, g: r.g, dims: E.SHAPES[r.shape].dims.map((_, i) => parseFloat(r.d[i])), count: Number(r.count || NaN), v: r.v ? readNum(r.v) : null });
// 途中まで入れた見積。日付が過ぎていたら入れ直す
function draftOf(st) {
  const q = { client: st.clients[0]?.name || '', name: '', due: '15:00', kind: 'ton', v: '', rows: [firstRow()], ex: [], ...app.draft.q };
  const date = q.date && q.date >= st.date ? q.date : E.quoteDate(st), mine = !!q.mine && q.until >= st.date; // mine＝有効期限を人が決めた。まだなら、出荷日に合わせて動かす
  return { ...q, date, mine, until: mine ? q.until : E.quoteUntil(st, date, q.rows.map(toItem)) };
}
const nextId = rows => Math.max(0, ...rows.map(r => r.id)) + 1;

export default function Quote() {
  const { st } = useApp(), list = useRef(null), ans = useRef(null), q = draftOf(st), n = st.quotes.filter(x => x.state === 'open').length;
  const change = p => setDraft({ q: { ...draftOf(app.st), ...p } });
  const on = k => ({ value: q[k], onChange: e => change({ [k]: e.target.value }) });
  const setRow = (id, p) => change({ rows: q.rows.map(r => (r.id === id ? { ...r, ...p } : r)) });
  const extras = q.ex.map(toExtra), ton = q.kind === 'ton';
  const items = q.rows.map(toItem).map(x => (ton ? x : { ...x, v: null })), bad = items.map(x => E.checkSpec(x) || E.routeError(st, x)), due = readTime(q.due);
  const value = { name: q.name, date: q.date, due, until: q.until, items, extras, sell: q.v === '' ? null : { kind: q.kind, v: readNum(q.v) } };
  const c = structuredClone(st), saved = E.byId(st.clients, st.clients.find(x => x.name === q.client.trim())?.id);
  const price = saved?.price ?? null, sellOk = !value.sell || (Number.isInteger(value.sell.v) && value.sell.v > 0);
  const stop = !q.rows.length ? '加工を1件以上入れてください。' : bad.some(Boolean) ? '左の加工を直すと、ここに納期と粗利が出ます。' : !Number.isFinite(due) ? '希望の出荷時刻を入れてください。' : '';
  const r = stop ? null : E.checkQuote(c, { ...value, items: items.map(x => (x.v > 0 ? x : { ...x, v: null })), extras: extras.filter(x => x.yen), client: saved?.id || '', sell: sellOk ? value.sell || (price != null ? { kind: 'ton', v: price } : null) : null });
  const none = stop ? [] : E.quoteNeeds(st, items).none; // 仕入れ先が決まっていない材料
  const last = q.mine ? E.quoteLast(st, q.date, items) : null, fit = E.quoteUntil(st, q.date, items); // fit＝有効期限の目安
  const yens = ton ? r?.money?.rows : null;
  const [er, setEr] = useState(''), [fresh, setFresh] = useState(0);
  // 直前の加工を写して足し、すぐ書き換えられるように新しい行の「部位」へ移る
  const add = () => { const id = nextId(q.rows); setFresh(id); change({ rows: [...q.rows, { ...(q.rows.at(-1) || firstRow()), id, part: '' }] }); };
  const addEx = (name, off, fare) => { const id = nextId(q.ex); setFresh('x' + id); change({ ex: [...q.ex, { id, name, off, fare, v: '' }] }); };
  const setEx = (id, p) => change({ ex: q.ex.map(x => (x.id === id ? { ...x, ...p } : x)) });
  const submit = e => {
    e.preventDefault();
    let made;
    const er = tryDo(c => { made = E.makeQuote(c, { ...value, client: E.clientFor(c, q.client) }); }, '見積書を作りました');
    setEr(er);
    if (er) return;
    setDraft({ q: undefined });
    showPaper({ kind: 'quote', no: made.no });
  };
  return (
    <>
      <h1>見積を作る</h1>
      {n > 0 && <p>返事待ちの見積が{n}件あります。<button className="lk" onClick={() => list.current.scrollIntoView({ behavior: 'smooth' })}>作った見積を見る</button></p>}
      <form className="two" noValidate onSubmit={submit} onChange={() => er && setEr('')}>
        <div>
          <Top r={r} q={value} stop={stop} to={ans} />
          <fieldset>
            <legend>どこへ、いつまでに</legend>
            <div className="hrs">
              <label>出荷先<input list="cNames" maxLength={30} autoComplete="off" {...on('client')} /></label>
              <label>現場の名前<input maxLength={24} placeholder="例 北町倉庫" {...on('name')} /></label>
              <label>希望の出荷日<input type="date" min={st.date} {...on('date')} /></label>
              <label>希望の出荷時刻<input type="time" {...on('due')} /></label>
              <label>見積の有効期限<input type="date" min={st.date} value={q.until} onChange={e => change({ until: e.target.value, mine: !!e.target.value })} /></label>
            </div>
            <p className="sub">有効期限は、この金額と出荷日で注文を受ける最後の日です。見積書に載ります。{!q.mine && '初めは、注文の後で材料を取り寄せても間に合う日（長くても30日後）にしてあります。'}</p>
            {none.length > 0 && <p className="bad">{[...new Set(none.map(x => `D${x.dia} ${x.g}`))].join('、')}の仕入れ先が決まっていません。入荷日が分からないので、期限の目安は、{st.vendors.length ? '入荷日が一番遅くなる仕入れ先に合わせています' : '入荷までの日数を入れずに出しています'}。</p>}
            {q.mine && q.until > (last || st.date) && <p className="bad">
              {q.until >= q.date ? `有効期限が、希望の出荷日${q.until === q.date ? 'と同じ日' : 'より後'}です。` : '期限ぎりぎりの注文だと、材料を取り寄せる場合に間に合わないおそれがあります。'}
              {last ? `間に合う目安は${md(last)}までの注文です。` : '出荷まで日がないので、今日のうちに返事をもらってください。'}
              <button type="button" className="lk" onClick={() => change({ mine: false })}>{md(fit)}にする</button>
            </p>}
          </fieldset>
          <fieldset>
            <legend>加工の内容（{q.rows.length}件{bad.some(Boolean) || !items.length ? '' : `、合計${num(E.quoteKg(items.map(E.quoteItem)))}kg`}）</legend>
            <p className="sub" style={{ margin: 0 }}>1枚の見積書に、同じ現場の加工を何件でも入れられます。</p>
            <ul className="qi">{q.rows.map((r, i) => <Row key={r.id} n={i + 1} focus={r.id === fresh} base={ton ? value.sell?.v || price : undefined} yen={yens?.[i]} r={r} er={bad[i]} set={p => setRow(r.id, p)} del={q.rows.length > 1 ? () => change({ rows: q.rows.filter(x => x.id !== r.id) }) : null} />)}</ul>
            <button type="button" className="qadd" onClick={add}>＋ {q.rows.length + 1}件目の加工を追加する</button>
            <p className="sub">直前の加工を写して足します。寸法は外側で測ったmmです。</p>
            <Paste q={q} change={change} />
          </fieldset>
          <fieldset>
            <legend>運賃・値引きなど</legend>
            <ul className="qx">{q.ex.map(x => (
              <li key={x.id}>
                <label>名前<input maxLength={20} autoFocus={!x.name && fresh === 'x' + x.id} value={x.name} onChange={e => setEx(x.id, { name: e.target.value })} /></label>
                <label>{x.off ? '引く額（円、税抜き）' : '足す額（円、税抜き）'}<input type="number" inputMode="numeric" min="1" autoFocus={!!x.name && fresh === 'x' + x.id} value={x.v} onChange={e => setEx(x.id, { v: e.target.value })} /></label>
                <button type="button" onClick={() => change({ ex: q.ex.filter(y => y.id !== x.id) })} aria-label={`${x.name || '名前のない行'}を削除する`}>削除</button>
              </li>
            ))}</ul>
            {q.ex.length < E.EXTRAS && <div className="row"><button type="button" onClick={() => addEx('運賃', false, true)}>＋ 運賃</button><button type="button" onClick={() => addEx('値引き', true)}>− 値引き</button><button type="button" onClick={() => addEx('', false)}>＋ その他</button></div>}
          </fieldset>
        </div>
        <div>
          <div className="panel" aria-live="polite" ref={ans}>
            {stop ? <p>{stop}</p> : <><Verdict r={r} q={value} /><Price q={q} r={r} price={price} change={change} /></>}
          </div>
          <Err>{er}</Err>
          <button className="go" disabled={!!stop}>{SEE ? '見積書を作る' : '見積書を作って印刷する'}</button>
          <p className="sub" style={{ marginTop: 10 }}>見積書に、原価と粗利は載りません。加工も、受注にするまで始まりません。</p>
        </div>
      </form>
      <div ref={list}><Made change={change} /></div>
    </>
  );
}

// 加工1件。どの欄も、その場で書き換えられる
// base＝共通の単価（一式のときは undefined で、単価の欄を出さない）
export function Row({ n, title = `${n}件目`, focus, base, yen, r, er, set, del }) {
  const S = E.SHAPES[r.shape], name = r.part || S.name;
  return (
    <li>
      <div><b>{title}</b><Shape sh={r.shape} dims={toItem(r).dims} /></div>
      <div className="qf">
        <label>部位<input autoFocus={focus} maxLength={20} placeholder={S.name} value={r.part} onChange={e => set({ part: e.target.value })} /></label>
        <label>形<select value={r.shape} onChange={e => set({ shape: e.target.value, d: E.SHAPES[e.target.value].dims.map((_, i) => r.d[i] ?? '300') })}>{Object.keys(E.SHAPES).map(k => <option key={k} value={k}>{E.SHAPES[k].name}</option>)}</select></label>
        <label>太さ<select value={r.dia} onChange={e => set({ dia: +e.target.value, g: nextG(r.dia, e.target.value, r.g) })}><DiaOptions /></select></label>
        <label>鋼種<select value={r.g} onChange={e => set({ g: e.target.value })}><GradeOptions /></select></label>
        {S.dims.map((t, i) => <label key={i}><span>{t}</span><input type="number" inputMode="numeric" min="1" value={r.d[i] ?? ''} onChange={e => set({ d: S.dims.map((_, k) => (k === i ? e.target.value : r.d[k] ?? '')) })} /></label>)}
        <label>本数<input type="number" inputMode="numeric" min="1" max="5000" value={r.count} onChange={e => set({ count: e.target.value })} /></label>
        {base !== undefined && <label className="qv">この加工だけの単価（円/t）<input type="number" inputMode="numeric" min="1" placeholder="空なら共通の単価" value={r.v ?? ''} onChange={e => set({ v: e.target.value })} /></label>}
        {del && <button type="button" onClick={del} aria-label={`${title}の${name}を削除する`}>削除</button>}
      </div>
      {er ? <p className="bad">{er}</p> : yen != null && <p className="qy">{r.v ? 'この加工だけの単価' : '共通の単価'}で <b>{yenR(yen)}</b></p>}
    </li>
  );
}

// 加工帳の貼り付け。現場・出荷先・日時も、書いてあるものに合わせる
function Paste({ q, change }) {
  const { st } = useApp(), [text, setText] = useState(''), { rows, errors } = E.parseList(text, st.date), l = [...errors];
  if (new Set(rows.map(r => r.site)).size > 1) l.push('見積は、1つの現場ごとに作ります。1つの現場の行だけを貼り付けてください。');
  const noG = rows.filter(r => r.noG), ok = rows.length > 0 && !l.length, first = q.rows.length === 1 && JSON.stringify({ ...q.rows[0], id: 1 }) === JSON.stringify(firstRow());
  const take = () => {
    const old = first ? [] : q.rows, n = nextId(old), a = rows[0];
    change({ rows: [...old, ...rows.map((x, i) => toRow(x, n + i))], name: a.site, date: a.date, due: timeValue(a.due), ...(a.client && { client: a.client }) });
    setText('');
  };
  return (
    <Details summary="加工帳を貼り付けて入れる">
      <p className="sub">1行に「現場, 出荷, 部位, 形, 太さ, 寸法, 本数, 出荷先」の順です。Excelの表をそのまま貼り付けても読めます。</p>
      <textarea rows="4" aria-label="加工帳の内容" value={text} onChange={e => setText(e.target.value)} />
      <div aria-live="polite">
        {l.length > 0 && <p className="bad">{joinBr(l)}</p>}
        {ok && noG.length > 0 && <p className="bad">鋼種が書かれていない加工が{noG.length}件あります。{[...new Set(noG.map(r => `D${r.dia}は${r.g}`))].join('、')}として入れます。</p>}
      </div>
      <div className="row"><button type="button" disabled={!ok} onClick={take}>{ok ? `${rows.length}件を見積に入れる` : '見積に入れる'}</button><button type="button" onClick={() => setText(example(st))}>見本を入れる</button></div>
    </Details>
  );
}

// 受けてよいかの一言。材料が足りないときは、届くことが条件だと必ず書く
function answer(r, q) {
  const when1 = r.wait ? `材料が${md(r.wait)}に入荷すれば` : '', but = `${when1}間に合いますが`;
  const text = r.late === null ? '終わる時刻が分かりません' : r.late ? `希望の日時に${mins(r.by)}遅れます` : r.hurt.length ? `${but}、ほかの現場が遅れます` : r.over ? `${but}、載るトラックがありません` : r.off ? '希望の出荷日は、工場が休みです' : r.wait === q.date ? `材料の入荷は、出荷と同じ${md(r.wait)}です。朝に入荷しないと遅れます` : r.wait ? `${when1}、間に合います` : '希望の日時に間に合います';
  return { text, when1, ng: r.late !== false || r.hurt.length > 0 || r.over || r.off || r.wait === q.date };
}
// スマホだけ：答えが入力欄の下に隠れるので、上に1行で出しておく。押すと詳しい答えへ
function Top({ r, q, stop, to }) {
  const a = r && answer(r, q), g = r?.gross;
  return (
    <button type="button" className={`qans${a?.ng ? ' ng' : ''}`} onClick={() => to.current.scrollIntoView({ behavior: 'smooth' })}>
      <span>{a ? <><b>{a.text}</b>{g != null && <> <span className={g < 0 ? 'bad' : undefined} style={{ display: 'inline-block', fontWeight: g < 0 ? 700 : 400 }}>{g < 0 ? `${yenR(-g)}の赤字` : `粗利 ${yenR(g)}`}</span></>}</> : stop.replace('左の', '下の').replace('ここに', '')}</span><span aria-hidden="true">▼</span>
    </button>
  );
}

// 終わりを決めている所。どこの待ちで遅れるか（間に合うときは、どこで待つか）を1つだけ
function Slow({ r, q }) {
  const { st } = app, w = r.slow, nm = id => E.byId(st.machines, id).name;
  if (!w) return r.short.some(x => !x.arrive) ? '材料の入荷日が分からないので、出せません' : '—';
  if (w.why === 'none' && !r.late) return 'なし';
  const text = w.why === 'none' ? `待ちは少なく、加工の時間で決まっています（${nm(w.m)}で${about(w.work)}）` : w.why === 'mat' ? (r.late ? `主に材料の入荷日（${md(w.day)}）の待ちで遅れます` : `材料の入荷日（${md(w.day)}）まで待ちます`) : r.late ? `主に${nm(w.m)}の待ちで遅れます（夜と休みを除いて${about(w.sec)}）` : `${nm(w.m)}で${about(w.sec)}待ちます（夜と休みを除く）`;
  const why = w.why === 'hold' ? '機械を止める予定が入っています。' : w.why !== 'queue' ? '' : w.own ? 'この見積のほかの加工が先に入っています。' : w.site ? `「${nS(E.byId(st.sites, w.site))}」などの加工が先に入っています。` : '';
  // 足りない材料があるときは、上の「材料が入荷すれば」と別の話に見えないように、どの加工のことかを書く
  const after = r.short.some(x => x.jobId === w.last);
  return w.why === 'mat' ? text : <>{after && '材料が入荷したあと、'}{text}<br /><span className="sub">{r.short.length > 0 && !after && `材料を待たない${w.no}件目の「${q.items[w.no - 1].part}」の加工です。`}{why}{w.other?.length > 0 && `${w.other.map(nm).join('、')}でもできます。その間は空いています（機械は受注のあとに変えられます）。`}</span></>;
}
// 受けてよいか。間に合うか → 材料 → ほかの現場の順
export function Verdict({ r, q }) {
  const { st } = app, name = id => nS(E.byId(st.sites, id)), noBuy = r.short.filter(x => !x.arrive), { text, when1, ng } = answer(r, q);
  return (
    <>
      <p className={`lmsg${ng ? ' ng' : ''}`}>{text}</p>
      <dl>
        <dt>終わる見込み</dt>
        <dd>{r.finish == null ? '—' : <>{when(r.finish)}{!r.late && <span className="sub">（{r.wait ? '材料が入荷した日の朝から始めた場合。' : ''}{room(r.room)}）</span>}</>}</dd>
        <dt>希望の出荷</dt>
        <dd>{dueAbs(q)}{r.late && r.off ? <span className="bad">（工場が休みの日です）</span> : null}<br /><span className="sub">結束と積み込みに、その前の{mins(r.prep)}を取っています</span></dd>
        <dt>一番長い待ち</dt>
        <dd><Slow r={r} q={q} /></dd>
        {r.sorted && <><dt>順番の入れ替え</dt><dd>{when1 && `${when1}、`}加工の順番を組み直せば、すべて間に合います{r.less && `（${E.byId(st.machines, r.slow.m).name}の待ちが減ります）`}<br /><span className="sub">受注のあと、ダッシュボードから組み直せます</span></dd></>}
        {r.extra != null && <><dt>残業</dt><dd>毎日{hm(r.extra)}まで残業すれば、{when1 && `${when1}、`}間に合います</dd></>}
        <dt>足りない材料</dt>
        <dd>{r.short.length ? joinBr(r.short.map(x => <span key={x.jobId}>{mt(x)} {num(x.bars)}本<br /><span className="sub">{x.arrive ? `今日発注すると${md(x.arrive)}に入荷予定` : '扱う仕入れ先が未登録'}</span></span>)) : 'なし'}</dd>
      </dl>
      {noBuy.length > 0 && <p><a href="#party">取引先</a>で、この材料を扱う仕入れ先を登録すると、終わる見込みが出ます。</p>}
      {r.hurt.length > 0 && <p className="bad">受けると、{r.hurt.map(name).join('、')}が遅れます。</p>}
      {r.over && <p className="bad">荷台に載らない長さの加工があります。</p>}
      {r.finish != null && <p className="sub">機械の速さと段取りは仮の値です。</p>}
    </>
  );
}
// 粗利の1行。赤字だけ赤くする
export const Gross = ({ r }) => (r.gross == null ? <p className="bad">売値を入れると、粗利が出ます。</p> : r.gross < 0 ? <p className="qg bad"><b>{yenR(-r.gross)}の赤字</b></p> : <p className="qg"><b>粗利 {yenR(r.gross)}</b>（{num(r.rate * 100, 1)}%）</p>);
export const CostLines = ({ r }) => (
  <>
    <dl>
      <dt>重さ</dt><dd>{num(r.kg, 1)}kg</dd>
      <dt>材料費</dt><dd>{yenR(r.mat)}</dd>
      <dt>機械と人</dt><dd>{yenR(r.work)}</dd>
      <dt>運賃</dt><dd>{yenR(r.fare)}</dd>
      <dt>原価</dt><dd>{yenR(r.cost)}</dd>
      <dt>売値</dt><dd>{r.sell == null ? '未定' : yenR(r.sell)}</dd>
    </dl>
    {r.miss.length > 0 && <p className="bad">{r.miss.join('、')}の単価が未登録です。その分は原価に入っていません。<a href="#price">単価を登録する</a></p>}
  </>
);
// 売値。つまみを動かしても、数字を書き換えても変えられる
function Price({ q, r, price, change }) {
  // 単価を個別に決めてある加工の、重さ（kg）と金額
  const own = q.rows.filter(x => readNum(x.v || '') > 0).map(toItem).reduce((a, x) => { const kg = E.jobWeight({ ...x, len: E.cutLength(x.shape, x.dia, x.dims, x.g) }); return { kg: a.kg + kg, yen: a.yen + (x.v * kg) / 1000 }; }, { kg: 0, yen: 0 });
  // 赤字にならない売値。運賃・値引きの行と、単価を決めてある加工の分を除いて求める
  const ton = q.kind === 'ton', extra = r.money?.extra || 0, free = (r.kg - own.kg) / 1000, all = ton && free < 0.0005, base = Math.max(0, ton ? (all ? 0 : (r.cost - extra - own.yen) / free) : r.cost - extra), step = 1000, up = x => Math.max(step, Math.round(x / step) * step);
  const now = q.v !== '' ? readNum(q.v) : ton && price != null ? price : NaN, min = Math.min(up(base * 0.8), up(now || Infinity)), max = Math.max(up(base * 1.8), up(now || 0));
  // 一式にする前の単価を back に取っておき、一式の額を変えていなければ、そのまま戻す
  const kind = k => k !== q.kind && change({ kind: k, back: k === 'sum' && r.money ? { v: q.v, sum: String(r.money.work) } : null, v: k === 'ton' && q.back?.sum === q.v ? q.back.v : !r.money ? '' : k === 'sum' ? String(r.money.work) : q.v === '' || free < 0.0005 ? '' : String(Math.max(1, Math.round((r.money.work - own.yen) / free))) });
  const was = ton ? price : q.back ? Number(q.back.sum) : null, gap = was && Number.isFinite(now) ? now - was : 0; // 元の額からの差。触れただけで変わったときに気づけるように出す
  const label = ton ? `${own.kg ? 'ほかの加工の' : ''}1tあたりの売値（円、税抜き）` : '一式の売値（円、税抜き）';
  return (
    <div className="qp">
      <Gross r={r} />
      <div className="pick" role="group" aria-label="売値の決め方">{[['ton', '1tあたり'], ['sum', '一式']].map(([k, n]) => <button key={k} type="button" aria-pressed={q.kind === k} onClick={() => kind(k)}>{n}</button>)}</div>
      <label>{label}<input type="number" inputMode="numeric" min="1" value={Number.isFinite(now) ? now : ''} onChange={e => change({ v: e.target.value })} /></label>
      {gap !== 0 && <p style={{ margin: '8px 0 0' }}><b>{gap < 0 ? '▼' : '▲'} {ton ? '出荷先の単価' : '1tあたりで決めた額'}より{num(Math.abs(gap))}円{gap < 0 ? '下げて' : '上げて'}います</b></p>}
      <input type="range" aria-label={`${label}を動かして変える`} min={min} max={max} step={step} value={Number.isFinite(now) ? now : min} onChange={e => change({ v: e.target.value })} />
      <p className="sub">{all ? 'どの加工にも、個別の単価を入れてあります。' : base > 0 ? `${num(Math.ceil(base))}円${ton ? '/t' : ''}より下げると赤字です。` : ''}{ton && price != null && (q.v === '' || now === price ? '出荷先の単価を使っています。' : <button type="button" className="lk" onClick={() => change({ v: '' })}>出荷先の単価（{num(price)}円/t）に戻す</button>)}</p>
      {q.ex.some(x => x.v === '') && <p className="bad">運賃・値引きなどに、金額が空の行があります。</p>}
      {r.money && extra !== 0 && <dl><dt>加工</dt><dd>{yenR(r.money.work)}</dd><dt>運賃・値引きなど</dt><dd>{extra < 0 && '−'}{yenR(Math.abs(extra))}</dd><dt>見積の合計</dt><dd><b>{yenR(r.money.sum)}</b>（税抜き）</dd></dl>}
      <Details summary="原価の内訳"><CostLines r={r} /><p className="sub">段取りは、いまの待ち順の最後に入れたときの時間です。受注したあとに順番を変えると、原価も少し変わります。</p></Details>
    </div>
  );
}

function Made({ change }) {
  const { st } = useApp(), l = [...st.quotes].reverse().slice(0, 100);
  if (!l.length) return null;
  const copy = q => {
    change({ client: q.to, name: q.name, date: q.date, due: timeValue(q.due), mine: false, kind: q.sell.kind, v: String(q.sell.v), rows: q.items.map((x, i) => toRow(x, i + 1)), ex: q.extras.map((x, i) => ({ id: i + 1, name: x.name, off: x.yen < 0, fare: x.fare, v: String(Math.abs(x.yen)) })) });
    scrollTo({ top: 0, behavior: 'smooth' });
  };
  return (
    <>
      <h2>作った見積</h2>
      <div className="scroll">
        <CardTable className="mid qm" style={{ minWidth: 960 }}>
          <tr><th>番号</th><th>出荷先と現場</th><th>希望の出荷</th><th>有効期限</th><th className="n">金額（税込み）</th><th>結果</th><th /></tr>
          {l.map(q => (
            <tr key={q.id}>
              <td>{q.no}</td>
              <td><b>{q.name}</b><br /><span className="sub">{q.to}、{q.items.length}件、{num(q.kg)}kg</span></td>
              <td>{md(q.date)} {hm(q.due)}</td>
              <td>{md(q.until)}{q.state === 'open' && <><br />{q.until < st.date ? <span className="bad">期限切れ</span> : <span className="sub">{q.until === st.date ? '今日まで' : `あと${dayDiff(q.until)}日`}</span>}</>}</td>
              <td className="n">{yenR(q.total)}</td>
              <td>{q.state === 'won' ? '✓ 受注' : q.state === 'lost' ? `失注${q.why ? `（${q.why}）` : ''}` : '返事待ち'}</td>
              <td className="n"><div className="row">
                {q.state === 'open' && <><button className="go" id={`q-${q.id}`} onClick={() => openDlg('quoteOk', { id: q.id })} aria-label={`${q.name}を受注にする`}>受注にする</button><button onClick={() => openDlg('quoteNg', { id: q.id })} aria-label={`${q.name}を失注にする`}>失注にする</button></>}
                {q.state === 'lost' && <button onClick={() => act.quoteBack(q.id)}>返事待ちに戻す</button>}
                <button onClick={() => showPaper({ kind: 'quote', no: q.no })} aria-label={`${q.no}の${QUOTE}`}>{QUOTE}</button>
                <button onClick={() => copy(q)} aria-label={`${q.no}を写して作り直す`}>写して作り直す</button>
              </div></td>
            </tr>
          ))}
        </CardTable>
      </div>
    </>
  );
}

// 受注にする前に、いまの予定でもう一度確かめる
export function QuoteOkDialog({ id }) {
  const { st } = useApp(), q = E.byId(st.quotes, id), [f, setF] = useState({ date: q.date < st.date ? st.date : q.date, due: timeValue(q.due) }), [er, setEr] = useState('');
  const change = p => { setEr(''); setF({ ...f, ...p }); }, v = { ...q, date: f.date, due: readTime(f.due) }, ok = E.validDate(f.date) && f.date >= st.date && Number.isFinite(v.due);
  const bad = q.items.map(x => E.routeError(st, x)).find(Boolean), r = q.state === 'open' && ok && !bad ? E.checkQuote(st, v) : null;
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.acceptQuote(c, id, v), `「${q.name}」を受注にしました。${q.items.length}件を加工に回しました`, ['絵符を印刷する', 'tags']);
    setEr(er);
    if (!er) closeDlg('quoteOk');
  };
  return (
    <Dialog name="quoteOk" aria-labelledby="qokH">
      <form noValidate onSubmit={submit}>
        <h2 id="qokH">「{q.name}」を受注にする</h2>
        <p>{q.to}、見積の金額 {yenR(q.sum)}（税抜き）</p>
        {q.until < st.date && <p className="bad">見積の有効期限（{md(q.until)}）が過ぎています。金額がこのままでよいか確かめてください。</p>}
        <div className="hrs"><label>出荷日<input type="date" min={st.date} value={f.date} onChange={e => change({ date: e.target.value })} /></label><label>出荷時刻<input type="time" value={f.due} onChange={e => change({ due: e.target.value })} /></label></div>
        <div aria-live="polite">{bad ? <p className="bad">{bad}</p> : r ? <><Verdict r={r} q={v} /><Gross r={r} /></> : <p>出荷日時は、今日以降を入れてください。</p>}</div>
        <p className="sub">現場と{q.items.length}件の加工を登録し、見積の金額をこの現場の売値にします。</p>
        {/* 中身が長くても、ボタンと断られた理由はいつも見えるようにする */}
        <div className="dfoot"><Err>{er}</Err><div className="row"><button className="go">受注にする</button><button type="button" onClick={() => closeDlg('quoteOk')}>やめる</button></div></div>
      </form>
    </Dialog>
  );
}
export function QuoteNgDialog({ id }) {
  const { st } = useApp(), q = E.byId(st.quotes, id);
  const lose = why => { if (!tryDo(c => E.loseQuote(c, id, why), `「${q.name}」を失注にしました`)) closeDlg('quoteNg'); };
  return (
    <Dialog name="quoteNg" aria-labelledby="qngH">
      <h2 id="qngH">「{q.name}」を失注にする</h2>
      <p>理由を選んでください。見積は消えず、あとで返事待ちに戻せます。</p>
      <div className="pick">{['金額', '納期', '工事の取りやめ', 'その他'].map(w => <button key={w} onClick={() => lose(w)}>{w}</button>)}</div>
      <div className="row"><button onClick={() => closeDlg('quoteNg')}>やめる</button></div>
    </Dialog>
  );
}
