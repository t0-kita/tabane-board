// 単価。金額を変える欄は、すべてこの画面に置く
import { setProcToast } from '../actions.js';
import { E } from '../lib/engine.js';
import { mt, matKey } from '../lib/factory.js';
import { yen, num } from '../lib/format.js';
import { tryToast, useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Field } from '../ui/Field.jsx';

const setSell = (p, v) => tryToast(c => E.setParty(c, 'clients', p.id, { price: v }), `${p.name}への売値を変えました`);
const setItem = (p, x, v) => tryToast(c => E.setPrice(c, p.id, x.dia, x.len, v, x.g), `${mt(x)}の単価を変えました`);
const setFare = (t, v) => tryToast(c => E.setTruck(c, t.id, { fare: v }), `${t.name}の運賃を変えました`);
const setRate = (m, v) => setProcToast({ do: 'rate', id: m.id, value: v ?? NaN }, `${m.name}の単価を変えました`);
// 空にすると未登録（null）に戻る
const PriceField = ({ save, value, label }) => (
  <Field
    type="number"
    inputMode="numeric"
    min="0"
    style={{ width: 130 }}
    value={value ?? ''}
    onCommit={(v, el) => save(el.validity.badInput ? NaN : v === '' ? null : +v)}
    placeholder="未登録"
    aria-label={label}
  />
);
export default function Price() {
  const { st } = useApp(),
    ms = st.machines.filter(m => m.on);
  const no =
    st.clients.filter(c => c.price == null).length +
    st.vendors.flatMap(v => v.items).filter(x => x.price == null).length +
    ms.filter(m => m.rate == null).length +
    st.trucks.filter(t => t.fare == null).length;
  const tb = (head, l, none) =>
    l.length ? (
      <div className="scroll">
        <CardTable className="mid" style={{ maxWidth: 760 }}>
          <tr>{head}</tr>
          {l}
        </CardTable>
      </div>
    ) : (
      <p>{none}</p>
    );
  return (
    <>
      <h1>単価</h1>
      <p>原価と粗利の計算に使う金額は、すべてここで変えられます。どれも税抜きで、変えるとすぐに保存されます。</p>
      {no ? <p className="bad">未登録の単価が{num(no)}件あります。</p> : null}
      <h2>売値</h2>
      <p className="sub">
        1tあたりの金額です。現場ごとに決めた金額は、<a href="#cost">原価と粗利</a>で変えられます。
      </p>
      {tb(
        <>
          <th>出荷先</th>
          <th>円/t</th>
        </>,
        st.clients.map(c => (
          <tr key={c.id}>
            <td>
              <b>{c.name}</b>
            </td>
            <td>
              <PriceField save={v => setSell(c, v)} value={c.price} label={c.name + 'への売値（円/t）'} />
            </td>
          </tr>
        )),
        <>
          <a href="#party">取引先</a>で、出荷先を追加してください。
        </>,
      )}
      <h2>材料</h2>
      {tb(
        <>
          <th>仕入れ先</th>
          <th>材料</th>
          <th>円/t</th>
          <th className="n">1本あたり</th>
        </>,
        st.vendors.flatMap(v =>
          v.items.map((x, i) => (
            <tr key={v.id + matKey(x)}>
              <td>{i ? null : <b>{v.name}</b>}</td>
              <td>{mt(x)}</td>
              <td>
                <PriceField save={n => setItem(v, x, n)} value={x.price} label={`${v.name}の${mt(x)}の単価（円/t）`} />
              </td>
              <td className="n">{yen(E.barYen(x.dia, x.len, x.price))}</td>
            </tr>
          )),
        ),
        <>
          <a href="#party">取引先</a>で、仕入れ先と扱う材料を追加してください。
        </>,
      )}
      <h2>機械と人</h2>
      <p className="sub">機械と人を合わせた、1時間あたりの金額です。</p>
      {tb(
        <>
          <th>機械・工程</th>
          <th>円/時間</th>
        </>,
        ms.map(m => (
          <tr key={m.id}>
            <td>
              <b>{m.name}</b>
            </td>
            <td>
              <PriceField save={v => setRate(m, v)} value={m.rate} label={m.name + 'の1時間あたりの円'} />
            </td>
          </tr>
        )),
        '使っている機械がありません。',
      )}
      <h2>運賃</h2>
      <p className="sub">1便あたりの金額です。</p>
      {tb(
        <>
          <th>トラック</th>
          <th>円/便</th>
        </>,
        st.trucks.map(t => (
          <tr key={t.id}>
            <td>
              <b>{t.name}</b>
            </td>
            <td>
              <PriceField save={v => setFare(t, v)} value={t.fare} label={t.name + 'の1便の運賃（円）'} />
            </td>
          </tr>
        )),
        <>
          <a href="#truck">トラック</a>を追加してください。
        </>,
      )}
    </>
  );
}
