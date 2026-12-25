// 工程の設定。変えるとすぐに保存し、まだ始めていない加工にも反映する
import { Fragment, useState, useRef } from 'react';
import { setProcToast, act, setProc } from '../actions.js';
import { E } from '../lib/engine.js';
import { logTime, mc, machs, nS } from '../lib/factory.js';
import { readNum, num } from '../lib/format.js';
import { useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Field } from '../ui/Field.jsx';
import { Pick, ShapeBoxes, joinBr, Err } from '../ui/bits.jsx';

const KIND = Object.fromEntries(Object.entries(E.KINDS).map(([k, x]) => [k, x.name]));
const change = (m, key, value) => setProcToast({ do: key, id: m.id, value }, `${m.name}の設定を変えました`);
// 機械を動かすPLCのメーカー。「機械の信号」でも使う
export const Maker = ({ m }) => (
  <select value={m.maker} onChange={e => setProcToast({ do: 'maker', id: m.id, value: e.target.value }, `${m.name}のPLCを${e.target.value}に変えました`)} aria-label={`${m.name}のPLCのメーカー`}>
    {E.MAKERS.map(x => <option key={x}>{x}</option>)}
  </select>
);
export default function Process() {
  const { st, plc } = useApp();
  const pFlow = (
    <CardTable>
        <tr>
          <th>形</th>
          <th>切曲機で加工する太さ</th>
          <th>通る順番</th>
        </tr>
        {Object.keys(E.SHAPES).map(k => (
          <tr key={k}>
            <td>
              <b>{E.SHAPES[k].name}</b>
            </td>
            <td>
              <select
                value={st.proc.auto[k] || 0}
                onChange={e => setProcToast({ do: 'auto', shape: k, max: +e.target.value }, `${E.SHAPES[k].name}の通し方を変えました`)}
                aria-label={`${E.SHAPES[k].name}を切曲機で加工する太さ`}
              >
                <option value="0">使わない</option>
                {E.DIAS.map((d, i) => (
                  <option key={i} value={d}>
                    D{d}まで
                  </option>
                ))}
              </select>
            </td>
            <td>
              <Path sh={k} />
            </td>
          </tr>
        ))}
      </CardTable>
  );
  const use = m => (
      <span className="chk">
        <label>
          <input type="checkbox" checked={!!m.on} onChange={e => change(m, 'on', e.target.checked)} />
          使う
        </label>
      </span>
    ),
    sec = m => (
      <>
        <Field
          type="number"
          inputMode="numeric"
          min="1"
          max="600"
          value={m.sec}
          onCommit={v => change(m, 'sec', readNum(v))}
          aria-label={`${m.name}の1本あたりの秒数`}
        />{' '}
        秒
      </>
    );
  const pMach = (
    <CardTable>
        <tr>
          <th>機械</th>
          <th>種類</th>
          <th>PLC</th>
          <th>1本あたり（基本）</th>
          <th>段取り替え</th>
          <th>太さの上限</th>
          <th />
        </tr>
        {machs()
          .map(m => (
            <tr key={m.id}>
              <td>
                <Field className="mnm" value={m.name} maxLength={20} autoComplete="off" onCommit={v => change(m, 'name', v)} aria-label={`${m.name}の名前`} />
              </td>
              <td>{KIND[m.kind]}</td>
              <td>
                <Maker m={m} />
              </td>
              <td>{sec(m)}</td>
              <td>
                <div className="chg">
                  {[['setup', 'dia'], ['setShape', 'shape'], ['setSame', 'same']].filter(([, k]) => m.kind !== 'cut' || k !== 'shape').map(([key, k]) => (
                    <label key={key}>
                      {E.CHANGE[k]}
                      <span>
                        <Field type="number" inputMode="numeric" min="0" max="120" value={m[key] / 60} onCommit={v => change(m, key, readNum(v))} aria-label={`${m.name}の${E.CHANGE[k]}の分数`} /> 分
                      </span>
                    </label>
                  ))}
                </div>
              </td>
              <td>
                <select value={m.max} onChange={e => change(m, 'max', +e.target.value)} aria-label={`${m.name}の太さの上限`}>
                  {E.DIAS.map((d, i) => (
                    <option key={i} value={d}>
                      D{d}
                    </option>
                  ))}
                </select>
              </td>
              <td>
                <div className="row">
                  {use(m)}
                  <button onClick={() => act.pDel(m.id)} aria-label={`${m.name}を削除`}>削除</button>
                </div>
              </td>
            </tr>
          ))}
      </CardTable>
  );
  const tm = E.totals(st, 'machineId', st.date),
    real = machs()
      .filter(m => (tm.get(m.id)?.n || 0) >= 20)
      .map(m => `${m.name} ${num(logTime(m, s => s === 'run') / tm.get(m.id).n, 0)}秒`);
  const measured =
    (real.length ? `今日の実測（1本あたり、掛け持ちで延びた分も含む）：${real.join('、')}。` : '') +
    (plc ? '速さと段取りは、次に始める加工からPLCに伝わります。' : '');
  const hs = st.machines.filter(m => m.kind === 'hand');
  const pHand = hs.length ? (
    <CardTable>
        <tr>
          <th>工程</th>
          <th>1本あたり</th>
          <th>対象の形</th>
          <th />
        </tr>
        {hs.map(m => (
          <tr key={m.id}>
            <td>
              <b>{m.name}</b>
            </td>
            <td>{sec(m)}</td>
            <td>
              <span className="chk">
                <ShapeBoxes on={m.shapes} onChange={v => change(m, 'shapes', v)} />
              </span>
            </td>
            <td>
              <div className="row">
                {use(m)}
                <button onClick={() => act.pDel(m.id)}>削除</button>
              </div>
            </td>
          </tr>
        ))}
      </CardTable>
  ) : (
    <p>まだありません。</p>
  );

  return (
    <>
      <h1>工程の設定</h1>
      <p>変えるとすぐに保存され、まだ始めていない加工にも反映します。始めた加工は、元の工程のまま最後まで進みます。</p>
      <h2>形ごとの通し方</h2>
      <p className="sub">選んだ太さまでは切曲機1台で切って曲げ、それより太いものは切断機と曲げ機に通します。</p>
      <div className="scroll">{pFlow}</div>
      <h2>機械</h2>
      <p className="sub">
        1時間あたりの金額は、<a href="#price">単価</a>で決めます。
      </p>
      <div className="scroll">{pMach}</div>
      <p className="sub" style={{ marginTop: 8 }}>
        {measured}
      </p>
      <AddMachine />
      <Std />
      <h2>初品の確認</h2>
      <p>
        <label className="il"><input type="checkbox" checked={st.first.on} onChange={e => setProcToast({ do: 'first', key: 'on', value: e.target.checked }, e.target.checked ? '初品の確認を使います' : '初品の確認を使わないようにしました')} /> 段取りのあと、最初の1本を確かめてから加工を始める</label>
      </p>
      {st.first.on && (
        <p>
          <label className="il"><input type="checkbox" checked={st.first.auto} onChange={e => setProcToast({ do: 'first', key: 'auto', value: e.target.checked }, e.target.checked ? '見本の時計では、自動で確認ずみにします' : '押すまで、加工を始めません')} /> 見本の時計では、自動で確認ずみにする</label>
        </p>
      )}
      <p className="sub">確認の時間は、段取りに{E.FIRST / 60}分（仮の値）足して計算します。次に始める加工から変わります。{plc ? 'PLCにつないだ機械は待たせられないので、確認の記録だけを残します。' : ''}</p>
      <h2>出荷の前の準備</h2>
      <p>
        <label className="il">
          どの現場も{' '}
          <Field type="number" inputMode="numeric" min="0" max="480" value={st.prep / 60} onCommit={v => setProcToast({ do: 'prep', value: readNum(v) }, '出荷の前の準備の時間を変えました')} aria-label="結束と積み込みの分数" />{' '}
          分
        </label>{' '}
        <label className="il">
          と、1束ごとに{' '}
          <Field type="number" inputMode="decimal" min="0" max="30" step="0.5" value={st.prepPer / 60} onCommit={v => setProcToast({ do: 'prepPer', value: readNum(v) }, '1束ごとの準備の時間を変えました')} aria-label="1束ごとの分数" />{' '}
          分
        </label>
      </p>
      <p className="sub">出荷時刻のこの分だけ前に加工が終わらないと、「遅れ」として知らせます。{st.sites.filter(s => !s.shippedAt).slice(0, 3).map(s => `${nS(s)}は${num(E.prepOf(st, s) / 60)}分`).join('、')}です。</p>
      <h2>手作業の工程</h2>
      <div className="scroll">{pHand}</div>
      <AddHand />
    </>
  );
}

// 形と太さごとの、1本あたりの時間。空の欄は、機械の基本の時間を使う
function Std() {
  const { st, machine } = useApp(), ids = machs().map(m => m.id), [pick, setPick] = useState(ids.includes(machine) ? machine : ids[0]);
  const m = mc(ids.includes(pick) ? pick : ids[0]), cut = m.kind === 'cut', dias = E.DIAS.filter(d => d <= m.max), real = E.secReal(st, m), diff = real.filter(x => Math.abs(x.sec - x.now) > 1);
  const rows = cut ? ['I'] : Object.keys(E.SHAPES).filter(k => (m.kind === 'auto' ? st.proc.auto[k] : k !== 'I'));
  const save = (shape, dia, v) => setProcToast({ do: 'std', id: m.id, shape, dia, value: v.trim() === '' ? NaN : readNum(v) || 0 }, `${m.name}の時間を変えました`);
  return (
    <>
      <h3 style={{ marginTop: 32 }}>形と太さごとの、1本あたりの時間</h3>
      <p className="sub">空の欄は、上の「基本」の時間を使います。{cut ? '切断機は、形によらず太さで決まります。何本かまとめて切るときは、1本あたりに直した秒数を入れます。' : '曲げる所が多い形ほど長くなります。'}最初の値は見本です。</p>
      <Pick label="時間を決める機械" items={ids.map(x => [x, mc(x).name])} value={m.id} onPick={setPick} />
      {rows.length ? (
        <CardTable className="stdt">
          <tr>
            <th>{cut ? '工程' : '形'}</th>
            {dias.map(d => <th key={d}>{`D${d}（秒）`}</th>)}
          </tr>
          {rows.map(k => (
            <tr key={m.id + k}>
              <td>
                <b>{cut ? '切断' : E.SHAPES[k].name}</b>
              </td>
              {dias.map(d => (
                <td key={d}>
                  <Field type="number" inputMode="numeric" min="1" max="600" placeholder={String(m.sec)} value={m.secs?.[(cut ? '' : k) + d] ?? ''} onCommit={v => save(k, d, v)} aria-label={`${m.name}の${cut ? '' : E.SHAPES[k].name}D${d}の秒数`} />
                </td>
              ))}
            </tr>
          ))}
        </CardTable>
      ) : <p>この機械を通る形がありません。</p>}
      {diff.length ? (
        <p>
          実績では、{diff.map(x => `${cut ? '' : E.SHAPES[x.shape].name}D${x.dia}が${x.sec}秒（いまは${x.now}秒、${num(x.n)}本）`).join('、')}です。{' '}
          <button type="button" onClick={() => setProcToast({ do: 'stdReal', id: m.id }, `${m.name}の時間を、実績に合わせました`)}>実績に合わせる</button>
        </p>
      ) : <p className="sub">{real.length ? '決めた時間と実績は、ほぼ同じです。' : '20本以上・10分以上の実績がたまると、決めた時間とのずれをここに出します。'}</p>}
    </>
  );
}

// 太さごとに通る機械の順番

function Path({ sh }) {
  const { st } = useApp();
  const g = [];
  for (const d of E.DIAS) {
    const r = E.routeFor(st, { shape: sh, dia: d }),
      t = r ? (
        [...r.kinds.map(k => KIND[k]), ...r.hands.map(i => mc(i).name)].join(' → ')
      ) : (
        <span className="bad">通せる機械がありません</span>
      ),
      l = g.at(-1);
    if (l && l.t === t) l.b = d;
    else g.push({ a: d, b: d, t });
  }
  return joinBr(
    g.map((x, i) => (
      <Fragment key={i}>
        <b>
          D{x.a}
          {x.b > x.a ? '〜D' + x.b : ''}
        </b>{' '}
        {x.t}
      </Fragment>
    )),
  );
}

function AddMachine() {
  const first = { name: '', kind: 'auto', maker: E.MAKERS[0] }, [f, setF] = useState(first), [er, setEr] = useState(''), box = useRef(null);
  const submit = e => {
    e.preventDefault();
    const name = f.name.trim(), er = setProc({ do: 'addM', ...f, name }, `「${name}」を追加しました`);
    setEr(er);
    if (er) return;
    setF(first);
    box.current.open = false;
  };
  return (
    <details ref={box}>
      <summary>機械を追加する</summary>
      <form noValidate style={{ maxWidth: 560 }} onSubmit={submit}>
        <label>
          機械の名前
          <input maxLength={20} autoComplete="off" placeholder="例 切曲機 3号" value={f.name} onChange={e => setF({ ...f, name: e.target.value })} />
        </label>
        <label style={{ marginTop: 12 }}>
          機械の種類
          <select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}>
            {Object.entries(KIND).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
          </select>
        </label>
        <label style={{ marginTop: 12 }}>
          PLCのメーカー
          <select value={f.maker} onChange={e => setF({ ...f, maker: e.target.value })}>
            {E.MAKERS.map(x => <option key={x}>{x}</option>)}
          </select>
        </label>
        <p className="sub">速さや段取りは、同じ種類の機械と同じ値で始まります。あとから表で変えられます。</p>
        <Err style={{ marginTop: 8 }}>{er}</Err>
        <button className="go">追加する</button>
      </form>
    </details>
  );
}

function AddHand() {
  const [f, setF] = useState({ name: '', sec: '5', shapes: Object.keys(E.SHAPES) }),
    [er, setEr] = useState(''),
    box = useRef(null);
  const submit = e => {
    e.preventDefault();
    const name = f.name.trim(),
      er = setProc({ do: 'add', name, sec: Number(f.sec), shapes: f.shapes }, `「${name}」を追加しました`);
    setEr(er);
    if (er) return;
    setF({ ...f, name: '' });
    box.current.open = false;
  };
  return (
    <details ref={box}>
      <summary>手作業の工程を追加する</summary>
      <form noValidate style={{ maxWidth: 560 }} onSubmit={submit}>
        <p className="sub">検品や結束など、機械を使わない作業です。機械の加工が終わったあとに入ります。</p>
        <label>
          工程の名前
          <input
            maxLength={20}
            autoComplete="off"
            placeholder="例 検品"
            value={f.name}
            onChange={e => setF({ ...f, name: e.target.value })}
          />
        </label>
        <label style={{ marginTop: 12 }}>
          1本あたりの時間（秒）
          <input type="number" inputMode="numeric" min="1" max="600" value={f.sec} onChange={e => setF({ ...f, sec: e.target.value })} />
        </label>
        <div className="row" style={{ marginTop: 12 }} role="group" aria-label="対象の形">
          <span>対象の形</span>
          <span className="chk">
            <ShapeBoxes on={f.shapes} onChange={shapes => setF({ ...f, shapes })} />
          </span>
        </div>
        <Err style={{ marginTop: 8 }}>{er}</Err>
        <button className="go">追加する</button>
      </form>
    </details>
  );
}
