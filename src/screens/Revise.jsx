// 設計変更。受注した現場の加工帳を直し、確定する前に、出荷日・材料・金額・ほかの現場への影響を見せる
import { useState } from 'react';
import { go, setDraft } from '../actions.js';
import { csv, howTxt } from '../csv.js';
import { E } from '../lib/engine.js';
import { mt, nS, siteJobs, spec } from '../lib/factory.js';
import { dueTxt, hm, md, mins, num, readNum, when, yenR } from '../lib/format.js';
import { app, tryDo, useApp } from '../store.js';
import { tm } from '../teams.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';
import { Shape } from '../ui/Shape.jsx';
import { Err, joinBr, Pick } from '../ui/bits.jsx';
import { firstRow, Row, toItem, toRow } from './Quote.jsx';

const INFO = { why: '', got: '', person: '', draw: '', ono: '', sellOn: '', sellBy: '' };
const EMPTY = { edit: {}, void: {}, add: [], day: false, sum: '', v: '', info: INFO };
// 途中の内容。別のデータに入れ替えたあとは使わない
const draftOf = st => {
  const d = app.draft.rev, live = st.sites.filter(s => !s.shippedAt && siteJobs(st, s.id).length);
  const site = live.some(s => s.id === d?.site) ? d.site : live[0]?.id || '';
  return { live, d: d && d.sid === st.sid && d.site === site ? d : { ...EMPTY, sid: st.sid, site } };
};
const change = p => setDraft({ rev: { ...draftOf(app.st).d, done: 0, ...p } });
const toEdit = r => (r.del ? { del: true } : toItem(r));
// 画面の下書きを、engine.js に渡す形にする
const toDraft = (st, d) => ({
  edit: Object.fromEntries(Object.entries(d.edit).map(([k, r]) => [k, toEdit(r)])),
  void: Object.fromEntries(Object.entries(d.void).map(([k, x]) => [k, { n: readNum(x.n), to: x.to, len: x.to === 'cut' ? readNum(x.len) : 0 }])),
  add: d.add.map(toItem),
  day: d.day,
  v: d.sum === 'new' && E.byId(st.sites, d.site)?.sell?.kind === 'sum' ? readNum(d.v) : null,
});
const sg = (n, f) => `${n > 0 ? '+' : n < 0 ? '−' : '±'}${f(Math.abs(n))}`;
const gr = n => (n < 0 ? `${yenR(-n)}の赤字` : yenR(n));
const kg1 = n => `${num(n, 1)}kg`;
const NAME = { add: '増えた', del: '減った', chg: '変わった', void: '要らなくなった' };
// 変わった所だけを「前→後」で書く
const diffTxt = (a, b) =>
  [
    a.part !== b.part && `${a.part} → ${b.part}`,
    a.dia !== b.dia || a.g !== b.g ? `D${a.dia} ${a.g} → D${b.dia} ${b.g}` : '',
    a.dims.join() !== b.dims.join() && `寸法 ${a.dims.map(x => num(x)).join('×')} → ${b.dims.map(x => num(x)).join('×')}`,
    a.count !== b.count && `${num(a.count)}本 → ${num(b.count)}本`,
  ].filter(Boolean).join('、');
const What = ({ x }) => {
  const s = x.now || x.was;
  return (
    <li>
      <b>{NAME[x.k]}</b> {x.tag} {x.k === 'chg' ? x.was.part : s.part}
      <br />
      <span className="sub">
        {x.k === 'chg' ? diffTxt(x.was, x.now) : x.k === 'void' ? `${num(x.n)}本。${x.to === 'cut' ? `${num(x.len)}mmの端材に戻す` : 'くずにする'}` : `${spec(s)}、${num(s.count)}本`}
      </span>
    </li>
  );
};

export default function Revise() {
  const { st } = useApp(), { live, d } = draftOf(st), [er, setEr] = useState(''), [open, setOpen] = useState('');
  if (!live.length)
    return (
      <>
        <h1>設計変更</h1>
        <p>これから出荷する現場はありません。加工を登録するか、見積を受注にすると、ここで変えられます。</p>
        <Records />
      </>
    );
  const site = E.byId(st.sites, d.site), jobs = siteJobs(st, d.site).filter(j => j.count), no = (E.revsOf(st, E.groupId(site)).at(-1)?.no || 0) + 1, day = E.revDay(st, d.site);
  const touched = Object.keys(d.edit).length + Object.keys(d.void).length + d.add.length > 0;
  let k = null, bad = '';
  if (touched)
    try {
      k = E.revCheck(st, d.site, toDraft(st, d));
    } catch (x) {
      bad = x.message;
    }
  const ch = p => { setEr(''); change(p); };
  const set = (id, p) => {
    const j = E.byId(st.jobs, id), r = { ...(d.edit[id]?.del ? toRow(E.specOf(j), id) : d.edit[id] || toRow(E.specOf(j), id)), ...p }, edit = { ...d.edit };
    if (JSON.stringify(toItem(r)) === JSON.stringify(toItem(toRow(E.specOf(j), id)))) delete edit[id]; else edit[id] = r; // 元と同じに戻したら、変えていないことにする
    ch({ edit });
  };
  const undo = (key, id) => { const m = { ...d[key] }; delete m[id]; ch({ [key]: m }); };
  const add = () => { const n = Math.max(0, ...d.add.map(r => r.id)) + 1; setOpen('+' + n); ch({ add: [...d.add, { ...(d.add.at(-1) || firstRow()), id: n, part: '' }] }); };
  const submit = e => {
    e.preventDefault();
    let r;
    const er = tryDo(c => { r = E.revise(c, d.site, toDraft(c, d), { ...d.info, keep: d.sum === 'keep' }, k?.sig); }, `${nS(site)}の加工帳を、改訂${no}にしました`, ['絵符を印刷する', 'tags']);
    setEr(er);
    if (er) return;
    setOpen('');
    setDraft({ rev: { ...EMPTY, sid: st.sid, site: d.site, done: r.no } });
    scrollTo({ top: 0 });
  };
  return (
    <>
      <h1>設計変更</h1>
      <p>図面や数量が変わったら、ここで加工帳を直します。確定するまで、工場の予定は変わりません。</p>
      {d.done ? <Done st={st} site={site} no={d.done} /> : null}
      <form className="two" noValidate onSubmit={submit}>
        <div>
          <label className="rvs">
            変える現場
            <select value={d.site} onChange={e => { setOpen(''); setEr(''); setDraft({ rev: { ...EMPTY, sid: st.sid, site: e.target.value } }); }}>
              {live.map(s => (
                <option key={s.id} value={s.id}>{nS(s)}（{dueTxt(s)} 出荷）</option>
              ))}
            </select>
          </label>
          <ul className="rv">
            {jobs.map(j => {
              const lock = E.revLock(st, j), r = d.edit[j.id], v = d.void[j.id], name = `${E.tagNo(j)} ${j.part}`, now = r && !r.del ? toItem(r) : null;
              const more = now && now.count > j.count && now.shape === j.shape ? now.count - j.count : 0;
              return (
                <li key={j.id} className={r || v ? 'on' : undefined}>
                  <Shape sh={now ? now.shape : j.shape} dims={now ? now.dims : j.dims} cls="s" />
                  <div>
                    <b>{name}</b>
                    <br />
                    <span className="sub">{spec(j)}{lock && `、${num(j.count)}本`}</span>
                    {r?.del ? <p className="bad">この加工を消します</p> : null}
                    {lock ? <p className="sub">変えられません：{lock}</p> : null}
                  </div>
                  <div className="rva">
                    {lock ? (
                      E.canVoid(st, j) && (v ? <button type="button" onClick={() => undo('void', j.id)}>取り消す</button> : <button type="button" onClick={() => ch({ void: { ...d.void, [j.id]: { n: '', to: 'scrap', len: String(Math.floor(j.len / 100) * 100) } } })} aria-label={`${name}の要らなくなった本数を記録する`}>要らない分を記録する</button>)
                    ) : r?.del ? (
                      <button type="button" onClick={() => undo('edit', j.id)}>元に戻す</button>
                    ) : (
                      <>
                        <label>本数<input type="number" inputMode="numeric" min="1" max="5000" value={r ? r.count : j.count} onChange={e => set(j.id, { count: e.target.value })} aria-label={`${name}の本数`} /></label>
                        <button type="button" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? '' : j.id)} aria-label={`${name}の寸法などを変える`}>寸法など</button>
                        <button type="button" onClick={() => { setOpen(''); ch({ edit: { ...d.edit, [j.id]: { del: true } } }); }} aria-label={`${name}を消す`}>消す</button>
                      </>
                    )}
                  </div>
                  {more > 0 && <p className="sub rvw">増えた{num(more)}本は、新しい番号の加工として待ち順の最後に入ります。</p>}
                  {now && now.shape !== j.shape && <p className="sub rvw">形が変わると工程も変わるので、この加工を消して、新しい番号で足します。</p>}
                  {!lock && open === j.id && !r?.del && <ul className="qi rvw"><Row title="直す内容" r={r || toRow(E.specOf(j), j.id)} er={now && E.checkSpec(now)} set={p => set(j.id, p)} /></ul>}
                  {v && <Void j={j} v={v} keep={st.keep} set={p => ch({ void: { ...d.void, [j.id]: { ...v, ...p } } })} />}
                </li>
              );
            })}
          </ul>
          {d.add.length > 0 && <h2>足す加工</h2>}
          <ul className="qi">
            {d.add.map((r, i) => (
              <Row key={r.id} title={`足す${i + 1}件目`} focus={open === '+' + r.id} r={r} er={E.checkSpec(toItem(r))} set={p => ch({ add: d.add.map(x => (x.id === r.id ? { ...x, ...p } : x)) })} del={() => ch({ add: d.add.filter(x => x.id !== r.id) })} n={i + 1} />
            ))}
          </ul>
          <button type="button" className="qadd" onClick={add}>＋ 加工を足す</button>
          {day && k?.rows.some(x => x.k === 'add') && (
            <label className="ck2">
              <input type="checkbox" checked={d.day} onChange={e => ch({ day: e.target.checked })} />
              <span>足す加工も、この現場のほかの加工と同じ{md(day)}に始める</span>
            </label>
          )}
        </div>
        <div>
          <div className="panel" aria-live="polite">
            {!touched ? <p>左で本数や寸法を直すと、ここに、出荷日・材料・金額がどう変わるかが出ます。</p> : bad ? <p className="bad">{bad}</p> : <Effect k={k} d={d} site={site} ch={ch} />}
          </div>
          {k?.rows.length ? (
            <>
              <h2>変更の記録</h2>
              <Pick label="変わった理由" items={E.REV_WHY.map(w => [w, w])} value={d.info.why} onPick={why => ch({ info: { ...d.info, why } })} />
              <div className="hrs">
                <Info d={d} ch={ch} k="got" t="変更を受けた日" type="date" max={st.date} alt={st.date} />
                <Info d={d} ch={ch} k="person" t={d.info.why === E.REV_WHY[0] ? '連絡をくれた人（分からなければ「不明」）' : '連絡をくれた人（空でも可）'} />
                <Info d={d} ch={ch} k="draw" t="図面の番号（空でも可）" />
                <Info d={d} ch={ch} k="ono" t="お客様の注文番号（空でも可）" />
              </div>
            </>
          ) : null}
          <Err>{er}</Err>
          <div className="row">
            <button className="go" disabled={!k?.rows.length}>改訂{no}として確定する</button>
            {touched && <button type="button" onClick={() => { setOpen(''); setEr(''); setDraft({ rev: { ...EMPTY, sid: st.sid, site: d.site } }); }}>下書きを消す</button>}
          </div>
        </div>
      </form>
      <Records />
    </>
  );
}
const Info = ({ d, ch, k, t, alt = '', ...p }) => (
  <label>{t}<input maxLength={30} autoComplete="off" value={d.info[k] || alt} onChange={e => ch({ info: { ...d.info, [k]: e.target.value } })} {...p} /></label>
);
// 作ったあとで要らなくなった分。不良には入れない
const Void = ({ j, v, keep, set }) => (
  <div className="rvw">
    <p className="sub">作ったあとで要らなくなった本数です。不良には数えず、原価に「設計変更の分」として残します。</p>
    <div className="hrs">
      <label>要らなくなった本数（{num(j.count)}本まで）<input type="number" inputMode="numeric" min="1" max={j.count} autoFocus value={v.n} onChange={e => set({ n: e.target.value })} /></label>
      {v.to === 'cut' && <label>端材の長さ（mm、100mm単位）<input type="number" inputMode="numeric" step="100" min={keep} max={j.len} value={v.len} onChange={e => set({ len: e.target.value })} /></label>}
    </div>
    {j.len >= keep && <Pick label="要らなくなった物をどうするか" items={[['scrap', 'くずにする'], ['cut', '短く切って端材に戻す']]} value={v.to} onPick={to => set({ to })} />}
  </div>
);

const T = ({ t }) => (t === null ? <span className="bad">分かりません</span> : when(t));
// 変えると、どうなるか。困ることは赤で先に出す
function Effect({ k, d, site, ch }) {
  const { st } = app, name = id => nS(E.byId(st.sites, id)), late = k.others.filter(x => x.fresh), dead = k.others.filter(x => x.now === null && x.was !== null), [a0, a1] = k.ans, said = k.said?.ans, was = said || a0;
  const already = k.can[0] !== null && k.can[0] > E.dueAt(st, site); // 変える前から間に合わない
  const moved = !!was && !!a1 && (was.d !== a1.d || was.t !== a1.t), dg = k.gross[0].gross !== null && k.gross[1].gross !== null, warn = k.late || late.length || k.over.length || dead.length;
  const print = k.tags.filter(x => x.k !== 'del' && x.now?.count), drop = k.tags.filter(x => !print.includes(x));
  const tell = x => (x.now === null ? '終わる時刻が分からなくなります' : `${x.was === null ? '分からない' : when(x.was)} → ${when(x.now)}`);
  if (!k.rows.length) return <><Blocked l={k.blocked} /><p>変わった加工はありません。</p></>;
  return (
    <>
      <Blocked l={k.blocked} />
      <p className={`lmsg${warn ? ' ng' : ''}`}>
        {k.can[1] === null ? '材料の入荷日が分からないので、出荷できる時刻を計算できません' : k.late ? (already ? `今の出荷日時には、変える前から間に合いません${k.can[1] > k.can[0] + 60 ? '。変えると、さらに遅れます' : k.can[1] < k.can[0] - 60 ? '。変えると、遅れは減ります' : ''}` : '変えると、今の出荷日時に間に合いません') : late.length || dead.length ? 'この現場は間に合いますが、ほかの現場が遅れます' : k.over.length ? 'ほかの現場が、回答した日に間に合いません' : '今の出荷日時に間に合います'}
      </p>
      <ul className="rks">{k.rows.map((x, i) => <What key={i} x={x} />)}</ul>
      <dl>
        <dt>重さ</dt>
        <dd>{kg1(k.kg[0])} → <b>{kg1(k.kg[1])}</b>（{sg(k.kg[1] - k.kg[0], kg1)}）</dd>
        <dt>出荷できる見込み</dt>
        <dd><T t={k.can[0]} /> → <b className={k.late ? 'bad' : undefined}><T t={k.can[1]} /></b><br /><span className="sub">今の出荷は{dueTxt(site)}</span></dd>
        <dt>{said ? '回答した日' : '回答できる日'}</dt>
        <dd>
          {!a1 ? <span className="bad">計算できません</span> : moved ? <>{md(was.d)} {hm(was.t)} → <b className="bad">{md(a1.d)} {hm(a1.t)}</b></> : <>日付は変わりません（{md(a1.d)} {hm(a1.t)}）</>}
          {k.said && <><br /><span className="sub">{k.said.no} 第{k.said.v}版を出してあります。確定すると、回答書の出し直しをダッシュボードで知らせます</span></>}
          {k.cond.some(c => c.k === 'tight') && <><br /><span className="sub">余裕が決めた日数より少ないので、回答するときに生産管理の確認が要ります</span></>}
        </dd>
        <dt>足りなくなる材料</dt>
        <dd>{k.short.length ? joinBr(k.short.map(x => <span key={mt(x)}>{mt(x)} {num(x.bars)}本<br /><span className="sub">{x.arrive ? `今日発注すると${md(x.arrive)}に入荷予定` : '扱う仕入れ先が未登録'}</span></span>)) : 'なし'}</dd>
        {k.spare.length > 0 && <><dt>余る発注中の材料</dt><dd>{joinBr(k.spare.map(x => <span key={mt(x)}>{mt(x)} {num(x.bars)}本</span>))}<br /><span className="sub">取り消すかは、<a href="#buy">発注</a>で決めてください</span></dd></>}
        <dt>売値</dt>
        <dd>{k.sell[1] === null ? '未定' : k.sum ? `一式 ${yenR(k.sell[0])}${d.sum === 'new' ? ` → ${yenR(k.sell[1])}` : '（変わりません）'}` : <>{yenR(k.sell[0] ?? 0)} → <b>{yenR(k.sell[1])}</b>（{sg(k.sell[1] - (k.sell[0] ?? 0), yenR)}）</>}</dd>
        {dg && <><dt>粗利</dt><dd>{gr(k.gross[0].gross)} → <b className={k.gross[1].gross < 0 ? 'bad' : undefined}>{gr(k.gross[1].gross)}</b>（{sg(Math.round(k.gross[1].gross - k.gross[0].gross), yenR)}）<br /><span className="sub">材料、段取り、加工の時間、運賃の差を入れています</span></dd></>}
        {Math.abs(k.set) >= 60 && <><dt>段取り替え</dt><dd>工場全体で{mins(Math.abs(k.set))}{k.set > 0 ? '増えます' : '減ります'}</dd></>}
        {Math.abs(k.prep[1] - k.prep[0]) >= 60 && <><dt>結束と積み込み</dt><dd>{mins(k.prep[0])} → {mins(k.prep[1])}</dd></>}
      </dl>
      {k.rows.some(x => x.k === 'void') && <p><b>作り終えた分の代金をどうするか、お客様と決めてください。</b>要らなくなった物には、材料と加工で約{yenR(k.lost)}かかっています。{!k.sum && '1tあたりの売値は、軽くなった分だけ自動で下がります。'}</p>}
      {k.sum && (
        <div>
          <p><b>一式の売値は、自動では変わりません。見直して、どちらかを選んでください。</b></p>
          <Pick label="一式の売値" items={[['keep', '据え置く'], ['new', '変える']]} value={d.sum} onPick={sum => ch({ sum, v: sum === 'new' ? d.v || String(site.sell.v) : '' })} />
          <div className="hrs">
            {d.sum === 'new' && <label>新しい一式の売値（円、税抜き）<input type="number" inputMode="numeric" min="1" value={d.v} onChange={e => ch({ v: e.target.value })} /></label>}
            {d.sum === 'new' && <><Info d={d} ch={ch} k="sellOn" t="お客様と決めた日" type="date" max={st.date} alt={st.date} /><Info d={d} ch={ch} k="sellBy" t="決めた相手（空でも可）" /></>}
          </div>
        </div>
      )}
      {(k.cars.length > 0 || k.tooBig || k.trips[1] > k.trips[0]) && <p className="bad">配車の見直しが要ります。{k.tooBig ? '荷台に載らない長さの加工があります。' : k.cars.length ? `${k.cars.join('、')}。` : `トラックが${k.trips[0]}回から${k.trips[1]}回になります。`}</p>}
      {k.lack.length > 0 && <p className="bad">{k.lack.map(name).join('、')}の材料が、新しく足りなくなります。</p>}
      {k.over.length > 0 && <p className="bad">{k.over.map(name).join('、')}は、お客様に回答した日より遅れる見込みになります。</p>}
      {k.others.length > 0 && (
        <Details summary={`ほかの現場の見込みの変化（${k.others.length}件）`} defaultOpen={warn}>
          <ul className="rks">{k.others.map(x => <li key={x.id} className={x.late || x.now === null ? 'bad' : undefined}>{name(x.id)}　{tell(x)}{x.late && '（出荷に遅れます）'}</li>)}</ul>
        </Details>
      )}
      {print.length > 0 && <p>印刷ずみの絵符の出し直しが要ります：{print.map(x => x.tag).join('、')}</p>}
      {drop.length > 0 && <p>捨てる絵符があります：{drop.map(x => x.tag).join('、')}</p>}
      {k.miss.length > 0 && <p className="sub">{k.miss.join('、')}の単価が未登録なので、粗利に入っていません。</p>}
      {tm.on && <p className="sub">確定すると、Teamsの予定表も書き換わります。</p>}
    </>
  );
}
const Blocked = ({ l }) => (l.length ? <p className="bad">下書きのあとに始まった加工などが{l.length}件あり、その行は変えられません：{l.map(x => `${x.tag} ${x.part}（${x.why}）`).join('、')}</p> : null);

// 確定したあとに、続けてすること
function Done({ st, site, no }) {
  const r = E.revsOf(st, E.groupId(site)).find(x => x.no === no);
  if (!r) return null;
  const retag = r.rows.some(x => x.k !== 'del' && x.now?.count), add = r.rows.some(x => x.k === 'add'), old = r.rows.filter(x => x.tagged).map(x => x.tag);
  return (
    <div className="lmsg" role="status">
      {nS(site)}の加工帳を、改訂{no}にしました
      <p className="sub">{old.length > 0 && `前に印刷した絵符（${old.join('、')}）は捨ててください。`}{add && '足した加工は、待ち順の最後に入っています。'}</p>
      <div className="row">
        {retag && <button type="button" onClick={() => go('tags')}>絵符を印刷する</button>}
        {add && <button type="button" onClick={() => go('plan')}>同じ太さをまとめる</button>}
        {add && <button type="button" onClick={() => go('board')}>遅れと順番を見る</button>}
      </div>
    </div>
  );
}

// 前の改訂のあとで単価などを変えると、前の「後」と今回の「前」がつながらない。その差を書く
function Gap({ r, l }) {
  const p = l.find(x => x.group === r.group && x.no === r.no - 1);
  if (!p || p.sell[1] === null || r.sell[0] === null || p.sell[1] === r.sell[0]) return null;
  return <><br /><span className="sub">改訂{p.no}のあとに、単価などの変更で売値が{sg(r.sell[0] - p.sell[1], yenR)}変わっています（{yenR(p.sell[1])} → {yenR(r.sell[0])}）</span></>;
}
// 確定した改訂の一覧。前の加工帳も見られる
function Records() {
  const { st } = useApp(), l = [...st.revs].reverse();
  if (!l.length) return null;
  return (
    <>
      <h2>改訂の記録</h2>
      <p><button onClick={() => csv.rev(st.revs)}>全部の改訂をCSVでコピー</button></p>
      <ul className="ll">
        {l.map(r => (
          <li key={r.group + '/' + r.no}>
            <div>
              <b>{r.name}　改訂{r.no}</b>　{md(r.d)}に確定
              <br />
              <span className="sub">
                {r.why}（{md(r.got)}に{r.person && r.person !== '不明' ? `${r.person} 様から` : ''}受けました{r.person === '不明' && '、相手は不明'}）{r.draw && `、図面 ${r.draw}`}{r.ono && `、注文番号 ${r.ono}`}
              </span>
              <br />
              重さ {kg1(r.kg[0])} → {kg1(r.kg[1])}
              {r.sell[0] !== null && r.sell[1] !== null && <>、売値 {yenR(r.sell[0])} → {yenR(r.sell[1])}（{sg(r.sell[1] - r.sell[0], yenR)}）</>}
              {r.how && <><br /><span className="sub">売値の決め方：{howTxt(r)}</span></>}
              <Gap r={r} l={st.revs} />
              {r.sellBy && <><br /><span className="sub">売値は{md(r.sellBy.d)}に{r.sellBy.person ? `${r.sellBy.person} 様と` : ''}決めました</span></>}
              <Details lazy summary={`変わった所（${r.rows.length}件）と、前の加工帳（${r.before.length}件）`}>
                <ul className="rks">{r.rows.map((x, i) => <What key={i} x={x} />)}</ul>
                <div className="scroll">
                  <CardTable className="mid" style={{ minWidth: 480 }}>
                    <tr><th>前の番号</th><th>部位</th><th>加工</th><th className="n">本数</th></tr>
                    {r.before.map((x, i) => <tr key={i}><td>{x.tag}</td><td>{x.part}</td><td>{spec(x)}</td><td className="n">{num(x.count)}</td></tr>)}
                  </CardTable>
                </div>
              </Details>
            </div>
            <button onClick={() => csv.rev([r])} aria-label={`${r.name} 改訂${r.no}の変わった所をCSVでコピーする`}>CSVでコピー</button>
          </li>
        ))}
      </ul>
    </>
  );
}
