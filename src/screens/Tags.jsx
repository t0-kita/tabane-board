// 絵符の印刷。束の分け方もここで変える
import { useState } from 'react';
import { printNow } from '../actions.js';
import { E } from '../lib/engine.js';
import { EMB } from '../lib/env.js';
import { site, nS, spec } from '../lib/factory.js';
import { readNum, num } from '../lib/format.js';
import { tryToast, useApp, app, saveSt, emit, openDlg, closeDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Field } from '../ui/Field.jsx';

const setPer = (j, v) =>
  tryToast(c => E.setPer(c, j.id, readNum(v)), '束を分け直しました' + (j.tagged ? '。前の絵符は捨てて、印刷し直してください' : ''));
const setKg = v => tryToast(c => E.setBundleKg(c, readNum(v)), '1束の重さの上限を変えました。印刷していない加工を分け直しました');
export default function Tags() {
  const { st } = useApp(),
    [size, setSize] = useState('3,6'),
    left = st.jobs.filter(j => j.count && !site(j).shippedAt),
    fresh = left.filter(j => !j.tagged),
    n = fresh.reduce((a, j) => a + E.bundleCount(j), 0);
  const print = jobs => {
    printNow({ kind: 'tags', ids: jobs.map(j => j.id), size });
    for (const j of jobs) {
      const x = E.byId(app.st.jobs, j.id);
      x.tagged = true;
      delete x.retag;
    }
    saveSt();
    emit();
  };
  return (
    <>
      <h1>{n ? `まだ印刷していない絵符が${n}枚あります` : left.length ? '絵符はすべて印刷しました' : '絵符を付ける加工がありません'}</h1>
      <p>絵符は、束に1枚ずつ付ける荷札です。</p>
      {EMB ? (
        <p className="sub">この表示では印刷できません。パソコンに保存したタバネを開くと印刷できます。</p>
      ) : (
        n > 0 && (
          <p>
            <button className="go" onClick={() => print(fresh)}>
              {n}枚を印刷する
            </button>
          </p>
        )
      )}
      <details>
        <summary>1束の重さと用紙を変える</summary>
        <div className="row">
          <label style={{ maxWidth: 220 }}>
            1束の重さの上限（kg）
            <Field type="number" inputMode="numeric" min="20" max="5000" value={st.bundleKg} onCommit={setKg} />
          </label>
          <label>
            用紙（A4）
            <select value={size} onChange={e => setSize(e.target.value)}>
              <option value="3,6">3列×6段</option>
              <option value="2,5">2列×5段</option>
              <option value="2,4">2列×4段</option>
            </select>
          </label>
        </div>
        <p className="sub">上限を変えると、まだ印刷していない加工を分け直します。</p>
      </details>
      <div id="tagList">
        <TagTable left={left} print={print} again={j => (E.bundleCount(j) > 1 ? openDlg('retag', { id: j.id, size }) : print([j]))} />
      </div>
    </>
  );
}
// 印刷し直し。汚れた1枚だけを出し直せる
export function RetagDialog({ id, size }) {
  const { st } = useApp(),
    j = E.byId(st.jobs, id),
    l = E.bundles(j);
  const run = only => {
    closeDlg('retag');
    printNow({ kind: 'tags', ids: [id], only, size });
  };
  return (
    <Dialog name="retag" aria-labelledby="rtH">
      <h2 id="rtH">{E.tagNo(j)}の絵符をもう一度印刷する</h2>
      <p>どの絵符を印刷しますか？　同じ番号の絵符が2枚残らないよう、前の絵符は捨ててください。</p>
      <div className="pick">
        {l.map(u => (
          <button key={u.tag} onClick={() => run(u.tag)} aria-label={`${u.tag}だけを印刷する`}>
            {u.tag}（{num(u.count)}本）
          </button>
        ))}
      </div>
      <div className="row">
        <button onClick={() => run()}>{l.length}枚とも印刷する</button>
        <button onClick={() => closeDlg('retag')}>やめる</button>
      </div>
    </Dialog>
  );
}
function TagTable({ left, print, again }) {
  return left.length ? (
    <div className="scroll">
      <CardTable style={{ minWidth: 680 }}>
        <tr>
          <th>番号</th>
          <th>現場と部位</th>
          <th>加工</th>
          <th className="n">本数</th>
          <th style={{ paddingLeft: 20 }}>1束の本数</th>
          <th className="n">束</th>
          <th />
        </tr>
        {left.map(j => (
          <tr key={j.id}>
            <td>
              <b>{E.tagNo(j)}</b>
              {j.rev ? <span className="sub"> 改訂{j.rev}</span> : null}
            </td>
            <td>
              {nS(site(j))}
              <br />
              {j.part}
              {j.retag ? <><br /><span className="bad">設計変更で変わりました。前の絵符は捨てて、出し直してください</span></> : null}
            </td>
            <td>{spec(j)}</td>
            <td className="n">{num(j.count)}</td>
            <td style={{ paddingLeft: 20 }}>
              {j.nos ? (
                <>
                  {num(j.per)}
                  <br />
                  <span className="sub">
                    分納（{j.nos.length}/{j.of}束）
                  </span>
                </>
              ) : (
                <Field
                  type="number"
                  inputMode="numeric"
                  min="1"
                  max={j.count}
                  style={{ width: 90 }}
                  value={j.per}
                  onCommit={v => setPer(j, v)}
                  aria-label={`${E.tagNo(j)}の1束の本数`}
                />
              )}
            </td>
            <td className="n">{E.bundleCount(j)}</td>
            <td className="n">
              {EMB ? null : (
                <button onClick={() => (j.tagged ? again(j) : print([j]))} aria-label={`${E.tagNo(j)}の絵符を印刷する`}>
                  {j.tagged ? 'もう一度印刷' : '印刷'}
                </button>
              )}
            </td>
          </tr>
        ))}
      </CardTable>
    </div>
  ) : (
    <p>絵符を付ける加工がありません。</p>
  );
}
