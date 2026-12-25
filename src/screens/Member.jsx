// 担当者ごとの工程と係数。下に勤怠と働く時間が続く
import { csv } from '../csv.js';
import { E } from '../lib/engine.js';
import { act, setProcToast } from '../actions.js';
import { opList, shown } from '../lib/factory.js';
import { kTxt, num } from '../lib/format.js';
import { Staff } from './Staff.jsx';
import { useApp, openDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { KBar } from '../ui/bits.jsx';

export default function Member() {
  return (
    <>
      <h1>担当者ごとの工程と係数</h1>
      <p>マスを押すと、担当できるかどうかと係数を変えられます。係数は標準の時間に掛ける倍率で、1.20なら2割長くかかります。</p>
      <Skills />
      <details>
        <summary>実績の係数の出し方</summary>
        <p className="sub">
          加工と段取りにかかった時間を、標準の時間で割ったものです。止まっていた時間と通信が切れていた時間は入れません。
        </p>
      </details>
      <p className="row">
        <button className="go" onClick={() => act.kAdopt()}>
          全員の係数を実績に合わせる
        </button>
        <button onClick={csv.coef}>CSVでコピーする</button>
      </p>
      <Multi />
      <Staff />
    </>
  );
}
// 1人で2台以上を持つときの倍率。いま持っている人もその場で見せる
function Multi() {
  const { st } = useApp(), v = st.multi, save = x => setProcToast({ do: 'multi', value: x }, `掛け持ちの倍率を${num(Math.round(x * 10) / 10, 1)}倍にしました`);
  const l = opList().map(o => [o, st.machines.filter(m => m.on && m.op === o)]).filter(x => x[1].length > 1);
  return (
    <section id="multi">
      <h2>1人で2台を動かすとき</h2>
      <p>
        2台を同時に動かしている間は、どちらも時間が<b>{num(v, 1)}倍</b>かかるとして計算します{v === 1 ? '（延びない）' : v === 2 ? '（交代で1台ずつ動かすのと同じ）' : ''}。
      </p>
      <div className="row">
        <button onClick={() => save(v - 0.1)} disabled={v <= 1} aria-label="掛け持ちの倍率を下げる">−</button>
        <b className="big">{num(v, 1)}倍</b>
        <button onClick={() => save(v + 0.1)} disabled={v >= 3} aria-label="掛け持ちの倍率を上げる">＋</button>
      </div>
      <p style={{ marginTop: 12 }}>{l.length ? `いま掛け持ちの人：${l.map(([o, m]) => `${o}（${m.map(x => x.name).join('と')}）`).join('、')}。上の表で担当を分けると、早く終わります。` : 'いま、掛け持ちの人はいません。'}</p>
    </section>
  );
}
function Skills() {
  const { st } = useApp();
  const cell = (o, m) => {
    const c = E.canDo(st, o, m.id),
      now = m.op === o,
      k = E.coef(st, o, m.id),
      r = E.measured(st, m.id, o);
    return (
      <td key={m.id}>
        <button
          className={`kc ${now ? 'now' : c ? '' : 'no'}`}
          onClick={() => openDlg('skill', { m: m.id, o })}
          aria-label={`${o}の${m.name}、${now ? 'いま担当、' : ''}${c ? `できる、係数${k.toFixed(2)}` : '担当外'}`}
        >
          {c || now ? (
            <>
              <span className="kh">
                <b>{k.toFixed(2)}</b>
                {now ? <span className="pill">いま担当</span> : null}
              </span>
              <KBar k={k} />
              <span className="sub">
                {!c ? (
                  <span className="bad">担当外の設定です</span>
                ) : r.k != null && Math.abs(r.k - k) >= 0.03 ? (
                  `実績は ${r.k.toFixed(2)}`
                ) : (
                  kTxt(k)
                )}
              </span>
            </>
          ) : (
            <span className="sub">担当外</span>
          )}
        </button>
      </td>
    );
  };
  const head = m => {
    const n = opList().filter(o => E.canDo(st, o, m.id));
    return (
      <th key={m.id}>
        <b>{m.name}</b>
        <br />
        {n.length > 1 ? `できる人 ${n.length}人` : <span className="bad">{n.length ? 'できる人が1人だけ' : 'できる人がいません'}</span>}
      </th>
    );
  };
  return (
    <div id="kTbl" className="scroll">
      <CardTable>
        <tr>
          <th>名前</th>
          {shown().map(head)}
        </tr>
        {opList().map(o => (
          <tr key={o}>
            <td>
              <b>{o}</b>
            </td>
            {shown().map(m => cell(o, m))}
          </tr>
        ))}
      </CardTable>
    </div>
  );
}
