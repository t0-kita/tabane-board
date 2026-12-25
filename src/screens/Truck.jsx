// 置き場とトラック
import { useState } from 'react';
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { tryToast, app, useApp } from '../store.js';
import { Field } from '../ui/Field.jsx';
import { orElse } from '../ui/bits.jsx';

const readTruck = (k, v) => (k === 'name' ? v : v === '' ? NaN : Math.round(+v * (k === 'max' || k === 'n' ? 1 : 1000)));
const TruckField = ({ t, f, label, width }) => (
  <label>
    {label}
    <Field
      value={['name', 'max', 'n'].includes(f) ? t[f] : t[f] / 1000}
      onCommit={v => tryToast(c => E.setTruck(c, t.id, { [f]: readTruck(f, v) }), `${t.name}を変えました`)}
      {...(f === 'name' ? { maxLength: 20, autoComplete: 'off' } : { type: 'number', step: 'any', inputMode: 'decimal' })}
      style={{ width }}
    />
  </label>
);
const setOffHome = id =>
  tryToast(
    c => {
      c.offHome = id;
    },
    `これから出る端材は、${E.placeName(app.st, id)}に入れます`,
  );
const setKeep = v =>
  tryToast(
    c => {
      c.keep = +v;
    },
    `これから切る分は、${v / 1000}m以上を端材として残します`,
  );
function AddPlace() {
  const [name, setName] = useState('');
  const add = () => {
    if (tryToast(c => E.addPlace(c, name), `${name.trim()}を登録しました`)) setName('');
  };
  return (
    <div className="row" style={{ marginBottom: 14 }}>
      <input
        maxLength={16}
        style={{ maxWidth: 240 }}
        placeholder="例 第2ヤード"
        aria-label="新しい置き場の名前"
        value={name}
        onChange={e => setName(e.target.value)}
      />
      <button onClick={add}>置き場を追加する</button>
    </div>
  );
}
function PlaceRow({ p }) {
  const [edit, setEdit] = useState(null),
    name = edit ?? p.name;
  const save = () => {
    if (tryToast(c => E.renamePlace(c, p.id, name), '置き場の名前を変えました')) setEdit(null);
  };
  return (
    <div className="row" style={{ marginBottom: 8 }}>
      <input maxLength={16} style={{ maxWidth: 240 }} value={name} onChange={e => setEdit(e.target.value)} aria-label={`${p.name}の名前`} />
      <button onClick={save}>名前を変える</button>
      <button onClick={() => act.plDel(p.id)}>削除</button>
    </div>
  );
}
function AddTruck() {
  const submit = e => {
    e.preventDefault();
    const t = e.target,
      ch = {};
    for (const k of ['name', 'max', 'len', 'wid', 'hgt']) ch[k] = readTruck(k, t.elements[k].value);
    if (tryToast(c => E.setTruck(c, '', ch), `「${ch.name.trim()}」を追加しました`)) t.reset();
  };
  const n = { type: 'number', inputMode: 'decimal', step: 'any', style: { width: 120 } };
  return (
    <form className="vend" style={{ border: 0, padding: 0 }} noValidate onSubmit={submit}>
      <div className="row">
        <label>
          名前
          <input name="name" maxLength={20} style={{ width: 160 }} autoComplete="off" />
        </label>
        <label>
          積める重さ（kg）
          <input name="max" {...n} />
        </label>
        <label>
          荷台の長さ（m）
          <input name="len" {...n} />
        </label>
        <label>
          荷台の幅（m）
          <input name="wid" {...n} />
        </label>
        <label>
          積む高さ（m）
          <input name="hgt" {...n} />
        </label>
        <button>追加する</button>
      </div>
    </form>
  );
}
export default function Truck() {
  const { st } = useApp();
  return (
    <>
      <h1>置き場とトラック</h1>
      <div id="place-part">
        <Places />
        <label style={{ maxWidth: 300, marginTop: 14 }}>
          取っておく端材の長さ
          <select value={st.keep} onChange={e => setKeep(e.target.value)}>
            {[500, 1000, 1500, 2000, 3000].map(l => (
              <option key={l} value={l}>
                {l / 1000}m以上
              </option>
            ))}
          </select>
        </label>
      </div>
      <h2>トラック</h2>
      <p>
        積める重さと荷台の広さから、現場ごとに必要なトラックと回数を出します。変えるとすぐに保存されます。運賃は、<a href="#price">単価</a>
        で決めます。
      </p>
      <p className="sub">初めから入っている数字は目安です。車検証と実際の荷台に合わせてください。</p>
      <Trucks />
      <h2>トラックを追加する</h2>
      <AddTruck />
    </>
  );
}
function Places() {
  const { st } = useApp();
  return (
    <>
      <h2>置き場（{st.places.length}か所）</h2>
      <AddPlace />
      {st.places.map(p => (
        <PlaceRow key={p.id} p={p} />
      ))}
      <h2>端材</h2>
      <label style={{ maxWidth: 300 }}>
        加工で出た端材を入れる場所
        <select value={st.offHome} onChange={e => setOffHome(e.target.value)}>
          {[{ id: '', name: '未定' }, ...st.places].map(p => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
    </>
  );
}

function Trucks() {
  const { st } = useApp();
  return orElse(
    st.trucks.map(t => (
      <div key={t.id} className="vend">
        <div className="row">
          <TruckField t={t} f="name" label="名前" width={160} />
          <TruckField t={t} f="n" label="台数" width={80} />
          <TruckField t={t} f="max" label="積める重さ（kg）" width={120} />
          <TruckField t={t} f="len" label="荷台の長さ（m）" width={120} />
          <TruckField t={t} f="wid" label="荷台の幅（m）" width={120} />
          <TruckField t={t} f="hgt" label="積む高さ（m）" width={120} />
          <button onClick={() => act.tkDel(t.id)} aria-label={`${t.name}を削除`}>
            削除
          </button>
        </div>
      </div>
    )),
    <p>まだありません。追加すると、現場ごとの積み具合が出ます。</p>,
  );
}
