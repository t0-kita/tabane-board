// 取引先。自社・出荷先・仕入れ先（扱う材料と単価）
import { useState, useRef } from 'react';
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { mt, nS, nextG, stockLens, matKey } from '../lib/factory.js';
import { accTxt, dueTxt, md, readNum, num, yen } from '../lib/format.js';
import { tryToast, useApp, app } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { WeekPick } from './Holiday.jsx';
import { Details } from '../ui/Details.jsx';
import { Field } from '../ui/Field.jsx';
import { DiaOptions, GradeOptions, LenOptions, orElse } from '../ui/bits.jsx';

const setParty = (kind, p, f, v) => tryToast(c => E.setParty(c, kind, p.id, { [f]: v }), `${p.name}を変えました`);
const setOwn = (k, v) => tryToast(c => E.setOwn(c, { [k]: v }), '自社の情報を変えました');
const PartyField = ({ kind, p, f, label, width, max = 30, ...rest }) => (
  <Field
    value={p[f]}
    onCommit={v => setParty(kind, p, f, v)}
    maxLength={max}
    style={{ width, maxWidth: '100%' }}
    autoComplete="off"
    aria-label={`${p.name}の${label}`}
    {...rest}
  />
);
// 名前・住所・担当者・電話・メール。出荷先と仕入れ先で同じ並び
const Contact = ({ kind, p, children }) => (
  <div className="row">
    {[
      ['name', '名前', 220, 30],
      ['person', '担当者', 150, 30],
      ['tel', '電話', 170, 30, { type: 'tel' }],
      ['mail', 'メール', 240, 80, { type: 'text', inputMode: 'email' }],
      ['addr', '住所', 360, 60],
    ].map(([f, label, width, max, rest]) => (
      <label key={f}>
        {label}
        <PartyField kind={kind} p={p} f={f} label={label} width={width} max={max} {...rest} />
      </label>
    ))}
    {children}
    <button onClick={() => act.ptDel(kind, p.id)} aria-label={`${p.name}を削除`}>
      削除
    </button>
  </div>
);
// 締め日と支払条件
const TermPick = ({ kind = 'clients', p, f, items }) => (
  <select value={p[f]} onChange={e => tryToast(c => E.setParty(c, kind, p.id, { [f]: +e.target.value }), `${p.name}は、${E.termsTxt({ ...p, [f]: +e.target.value })}にしました`)}>
    {items.map(([v, t]) => (
      <option key={v} value={v}>
        {t}
      </option>
    ))}
  </select>
);
const Terms = ({ kind, p }) => (
  <>
    <label>
      締め日
      <TermPick kind={kind} p={p} f="close" items={E.PAY_DAYS.map(d => [d, E.dayTxt(d)])} />
    </label>
    <label>
      支払う月
      <TermPick kind={kind} p={p} f="payM" items={E.PAY_M.map((t, i) => [i, t])} />
    </label>
    <label>
      支払日
      <TermPick kind={kind} p={p} f="payD" items={E.PAY_DAYS.map(d => [d, E.dayTxt(d)])} />
    </label>
  </>
);
// 口座。who＝仕入れ先のid、空なら自社の振り込み元
function Acc({ who, a, name, v }) {
  const own = !who, miss = E.accMiss(a, own), save = (k, v) => tryToast(c => E.setAcc(c, who, { [k]: v }), `${name}の口座を変えました`);
  const box = (k, label, width, max, digits) => (
    <label key={k}>
      {label}
      <Field value={a[k]} onCommit={v => save(k, v)} maxLength={max} style={{ width, maxWidth: '100%' }} autoComplete="off" aria-label={`${name}の口座の${label}`} {...(digits && { inputMode: 'numeric' })} />
    </label>
  );
  return (
    <Details
      summary={
        <>
          {own ? '仕入れ先への振り込み元の口座' : '振込先の口座'}
          {miss.length ? <span className="bad">（空の欄があります）</span> : null}
          {v && E.accAsk(v) ? <span className="bad">（{md(v.accNew.d)}に変更。まだ確かめていません）</span> : null}
        </>
      }
    >
      <p className="sub">「在庫・発注」の「支払い」で作る、銀行に渡すファイルに使います。銀行名・支店名・名義はカナで入れます。銀行で使える半角の文字に直して保存します。</p>
      <div className="row">
        {own && box('code', '依頼人コード（銀行から届く番号）', 200, 10, true)}
        {box('bank', '銀行の番号（4けた）', 150, 4, true)}
        {box('bankName', '銀行名（カナ）', 170, 15)}
        {box('branch', '支店の番号（3けた）', 150, 3, true)}
        {box('branchName', '支店名（カナ）', 170, 15)}
        <label>
          種類
          <select value={a.kind} onChange={e => save('kind', e.target.value)} aria-label={`${name}の口座の種類`}>
            {Object.entries(E.ACC_KIND)
              .filter(([k]) => !own || k !== '4')
              .map(([k, t]) => (
                <option key={k} value={k}>
                  {t}
                </option>
              ))}
          </select>
        </label>
        {box('num', '口座番号', 130, 7, true)}
        {box('holder', '名義（カナ）', 280, own ? 40 : 30)}
        {own ? (
          <label>
            振込手数料（円、1件）
            <Field type="number" inputMode="numeric" min="0" style={{ width: 130 }} value={a.fee} onCommit={x => save('fee', readNum(x))} />
          </label>
        ) : (
          <label>
            振込手数料
            <select value={v.cutFee ? 1 : ''} onChange={e => tryToast(c => E.setParty(c, 'vendors', v.id, { cutFee: !!e.target.value }), `${name}への振込手数料を変えました`)} aria-label={`${name}への振込手数料`}>
              <option value="">こちらが払う</option>
              <option value="1">支払う額から引く</option>
            </select>
          </label>
        )}
      </div>
      {v?.cutFee && <p className="sub">引く約束があるときだけ選んでください。加工などを頼んでいる相手からは、約束があっても引けないことがあります（取適法）。</p>}
      {v?.accNew && (
        <p className={v.accNew.ok ? 'sub' : 'bad'}>
          {md(v.accNew.d)}に口座を変えました。前は {accTxt(v.accNew.old)} {v.accNew.old.holder}。{' '}
          {v.accNew.ok ? `${md(v.accNew.ok)}に電話で確かめました。` : <button type="button" onClick={() => act.accOk(v)}>電話で確かめた</button>}
        </p>
      )}
    </Details>
  );
}
function AddParty({ kind, label }) {
  const [name, setName] = useState('');
  const submit = e => {
    e.preventDefault();
    if (tryToast(c => E.addParty(c, kind, name), `「${name.trim()}」を追加しました`)) setName('');
  };
  return (
    <form className="row padd" noValidate onSubmit={submit}>
      <label style={{ flex: '0 1 300px' }}>
        {label}
        <input maxLength={30} autoComplete="off" value={name} onChange={e => setName(e.target.value)} />
      </label>
      <button style={{ alignSelf: 'end' }}>追加する</button>
    </form>
  );
}
function AddItem({ p, lens }) {
  const [f, setF] = useState({ dia: E.DIAS[0], g: E.GRADES[0], len: lens[0], price: '' }),
    len = useRef(null),
    on = k => ({ value: f[k], onChange: e => setF({ ...f, [k]: e.target.value }) });
  const submit = e => {
    e.preventDefault();
    const x = { dia: +f.dia, len: +f.len, g: f.g },
      i = e.target.elements.price,
      price = i.validity.badInput ? NaN : i.value === '' ? null : +i.value;
    if (!tryToast(c => E.addItem(c, p.id, x.dia, x.len, price, x.g), `${mt(x)}を追加しました`)) return;
    setF({ ...f, price: '' });
    len.current.focus();
  };
  return (
    <form className="row padd" noValidate onSubmit={submit}>
      <label>
        太さ
        <select value={f.dia} onChange={e => setF({ ...f, dia: e.target.value, g: nextG(f.dia, e.target.value, f.g) })}>
          <DiaOptions />
        </select>
      </label>
      <label>
        鋼種
        <select {...on('g')}>
          <GradeOptions />
        </select>
      </label>
      <label>
        長さ
        <select ref={len} {...on('len')}>
          <LenOptions list={lens} />
        </select>
      </label>
      <label>
        単価（円/t）
        <input name="price" type="number" inputMode="numeric" min="1" style={{ width: 130 }} placeholder="未定" {...on('price')} />
      </label>
      <button>材料を追加する</button>
    </form>
  );
}
export default function Party() {
  const { st } = useApp();
  return (
    <>
      <h1>取引先</h1>
      <p>変えるとすぐに保存されます。</p>
      <h2>自社</h2>
      <p className="sub">納品書・発注書・請求書に印刷します。登録番号と振込先は、請求書だけに載ります。</p>
      <Own />
      <h2>出荷先</h2>
      <p className="sub">
        注文をくれる会社です。住所と担当者は、見積書・納品書・請求書の宛名に載ります。締め日と支払日から、請求書の請求日と支払期限が決まります。<br />
        材料を降ろす現場の住所と連絡先は、「ダッシュボード」の「詳しく」→「出荷日や届け先を変える」で入れます。売値は、<a href="#price">単価</a>で決めます。
      </p>
      <Clients />
      <AddParty kind="clients" label="新しい出荷先" />
      <h2>仕入れ先</h2>
      <p className="sub">
        仕入れ先を追加してから、扱う材料と単価を登録します。住所と担当者は、発注書の宛名に載ります。発注のときに、ここから仕入れ先・金額・入荷予定日が決まります。締め日と支払日は、こちらが代金を払う条件です。
      </p>
      <Vendors list={st.vendors} />
      <AddParty kind="vendors" label="新しい仕入れ先" />
    </>
  );
}
function Own() {
  const { st } = useApp();
  return (
    <div id="ownB" className="vend" style={{ border: 0, padding: 0 }}>
      <div className="row">
        <label>
          名前
          <Field value={st.own.name} onCommit={v => setOwn('name', v)} maxLength="60" style={{ width: 240 }} autoComplete="off" />
        </label>
        <label>
          住所
          <Field value={st.own.addr} onCommit={v => setOwn('addr', v)} maxLength="60" style={{ width: 300 }} autoComplete="off" />
        </label>
        <label>
          電話
          <Field value={st.own.tel} onCommit={v => setOwn('tel', v)} maxLength="30" style={{ width: 170 }} autoComplete="off" />
        </label>
        <label>
          登録番号（インボイス）
          <Field
            value={st.own.reg}
            onCommit={v => setOwn('reg', v)}
            maxLength="20"
            style={{ width: 200 }}
            autoComplete="off"
            placeholder="例 T＋13けた"
          />
        </label>
        <label>
          振込先
          <Field
            value={st.own.bank}
            onCommit={v => setOwn('bank', v)}
            maxLength="100"
            style={{ width: 420, maxWidth: '100%' }}
            autoComplete="off"
          />
        </label>
      </div>
      <Acc who="" a={st.payer} name="自社" />
    </div>
  );
}

function Clients() {
  const { st } = useApp();
  return orElse(
    st.clients.map(p => {
      const l = st.sites.filter(s => s.client === p.id && !s.shippedAt).sort((a, b) => E.dueAt(st, a) - E.dueAt(st, b));
      return (
        <div key={p.id} className="vend">
          <Contact kind="clients" p={p}>
            <Terms kind="clients" p={p} />
            <label>
              納期の余裕（営業日）
              <Field type="number" inputMode="numeric" min="0" max="30" style={{ width: 110 }} value={p.slack} onCommit={v => setParty('clients', p, 'slack', readNum(v))} />
            </label>
          </Contact>
          <p className="sub">これからの出荷：{l.length ? l.map(s => `${nS(s)}（${dueTxt(s)}）`).join('、') : 'なし'}</p>
        </div>
      );
    }),
    <p>まだありません。</p>,
  );
}

function Vendors({ list }) {
  const lens = stockLens(app.st.stock.filter(x => !x.off).map(x => x.len));
  return orElse(
    list.map(p => (
      <div key={p.id} className="vend">
        <Contact kind="vendors" p={p}>
          <label>
            入荷までの日数（営業日）
            <Field
              type="number"
              inputMode="numeric"
              min="0"
              max="60"
              style={{ width: 110 }}
              value={p.lead}
              onCommit={v => setParty('vendors', p, 'lead', readNum(v))}
            />
          </label>
          <Terms kind="vendors" p={p} />
        </Contact>
        <div className="row vh">
          <span>休み</span>
          <WeekPick label={`${p.name}の休み`} on={p.off} onPick={v => setParty('vendors', p, 'off', v)} />
          <span className="chk">
            <label>
              <input type="checkbox" checked={p.hol} onChange={e => setParty('vendors', p, 'hol', e.target.checked)} />
              祝日も休み
            </label>
          </span>
          {p.ex.some(d => d >= app.st.date) ? <span>ほかの休み {p.ex.filter(d => d >= app.st.date).sort().map(md).join('、')} <button type="button" aria-label={`${p.name}のほかの休みをなくす`} onClick={() => setParty('vendors', p, 'ex', [])}>なくす</button></span> : null}
          <span className="sub">今日発注すると、{md(E.arrivalDate(app.st, p.id))}に入荷予定</span>
        </div>
        <Acc who={p.id} a={p.acc} name={p.name} v={p} />
        <Details
          defaultOpen={!p.items.length}
          summary={
            <>
              扱う材料と単価 {p.items.length}種類
              {p.items.some(x => x.price == null) ? <span className="bad">（単価が未定のものがあります）</span> : null}
            </>
          }
        >
          {p.items.length ? (
            <>
              <div className="scroll">
                <CardTable className="mid">
                  <tr>
                    <th>材料</th>
                    <th className="n">単価（円/t）</th>
                    <th className="n">1本あたり</th>
                    <th />
                  </tr>
                  {p.items.map(x => (
                    <tr key={matKey(x)}>
                      <td>{mt(x)}</td>
                      <td className="n">{x.price == null ? '未定' : num(x.price)}</td>
                      <td className="n">{yen(E.barYen(x.dia, x.len, x.price))}</td>
                      <td className="n">
                        <button onClick={() => act.itDel(p.id, x)} aria-label={`${p.name}の${mt(x)}を削除`}>
                          削除
                        </button>
                      </td>
                    </tr>
                  ))}
                </CardTable>
              </div>
              <p className="sub">
                登録した単価は、<a href="#price">単価</a>で変えられます。
              </p>
            </>
          ) : null}
          <AddItem p={p} lens={lens} />
        </Details>
      </div>
    )),
    <p>まだありません。</p>,
  );
}
