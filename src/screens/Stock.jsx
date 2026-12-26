// 在庫一覧。残りと発注点を1本の帯で見せ、発注点は線を左右に動かすか、数字を書き換えて変える
import { useState } from 'react';
import { act } from '../actions.js';
import { openMove } from '../dialogs/material.jsx';
import { E } from '../lib/engine.js';
import { mt, matKey } from '../lib/factory.js';
import { md, num, readNum } from '../lib/format.js';
import { openDlg, tryToast, useApp, set } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Field } from '../ui/Field.jsx';
import { joinBr, Pick } from '../ui/bits.jsx';
import { track } from '../ui/drag.js';

const setMin = (r, n) => n !== r.min && tryToast(c => E.setMin(c, r.dia, r.len, n, r.g), `${mt(r)}の発注点を${num(n || 0)}本にしました`);
export default function Stock() {
  const { st, loc: want } = useApp(),
    loc = want === '' || st.places.some(p => p.id === want) ? want : 'all';
  const rows = E.stockRows(st),
    sh = rows.filter(r => r.short > r.ordered),
    need = rows.filter(r => r.need > 0),
    std = rows.filter(r => !r.off),
    off = rows.filter(r => r.off),
    wt = l => l.reduce((a, r) => a + ((r.qty * r.len) / 1000) * E.WEIGHT[r.dia], 0);
  const state = r =>
    r.short > r.ordered ? (
      <span className="bad">{num(r.short - r.ordered)}本足りない</span>
    ) : r.need ? (
      <span className="bad">発注点を下回る</span>
    ) : r.ordered ? (
      `発注中 ${num(r.ordered)}本`
    ) : (
      '足りている'
    );
  const wOff = wt(off);
  const sttl = (
    <>
      <h1>
        在庫は定尺{num(wt(std) / 1000, 1)}t、端材{num(wOff)}kgです
      </h1>
      {need.length ? (
        <p>
          {sh.length ? <span className="bad">{sh.length}種類が、加工に足りません。</span> : null}
          {need.length}種類が発注点を下回っています。<a href="#buy">発注する</a>
        </p>
      ) : null}
      <p className="row">
        <button className="go" onClick={() => act.recvO()}>
          在庫を動かす
        </button>
        <span className="sub">入庫、出庫、移動、棚卸</span>
      </p>
    </>
  );

  const inPlace = id => rows.reduce((a, r) => a + (r.at.find(x => x.id === id)?.qty || 0), 0),
    where = r => (r.at.length > 1 ? joinBr(r.at.map(x => `${x.name} ${num(x.qty)}本`)) : (r.at[0]?.name ?? E.placeName(st, r.home)));
  const chips = [['all', 'すべて'], ...st.places.map(p => [p.id, p.name]), ...(inPlace('') ? [['', '未定']] : [])];
  let list;
  if (loc !== 'all') {
    const here = rows.map(r => ({ r, n: r.at.find(x => x.id === loc)?.qty || 0 })).filter(x => x.n);
    list = (
      <>
        <h2 style={{ marginTop: 0 }}>
          {E.placeName(st, loc)}の在庫 {num(here.reduce((a, x) => a + x.n, 0))}本、
          {num(here.reduce((a, x) => a + ((x.n * x.r.len) / 1000) * E.WEIGHT[x.r.dia], 0))}kg
        </h2>
        {here.length ? (
          <table>
            <tbody>
              <tr>
                <th>材料</th>
                <th>種類</th>
                <th className="n">ここの本数</th>
                <th className="n">全体</th>
                <th />
              </tr>
              {here.map(({ r, n }, i) => (
                <tr key={i}>
                  <td>
                    <b>{mt(r)}</b>
                  </td>
                  <td>{r.off ? '端材' : '定尺'}</td>
                  <td className="n">
                    <b>{num(n)}</b>
                  </td>
                  <td className="n">{num(r.qty)}</td>
                  <td className="n">
                    <button onClick={() => openMove(r, loc)} aria-label={`${mt(r)}を動かす`}>
                      動かす
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p>ここには何も置いていません。</p>
        )}
      </>
    );
  } else
    list = (
      <>
        <h2 style={{ marginTop: 0 }}>定尺</h2>
        <div className="key">
          <span>
            <i className="run" />
            残り
          </span>
          <span>
            <i className="stop" />
            残り（発注が必要）
          </span>
          <span>
            <i className="setup" />
            使う予定
          </span>
          <span>
            <i className="mk" />
            発注点（線を左右に動かすか、数字を書き換えて変えられます）
          </span>
        </div>
        <div className="scroll">
          <CardTable className="mid" style={{ minWidth: 680 }}>
            <tr>
              <th>材料</th>
              <th>置き場</th>
              <th style={{ width: '38%' }}>量</th>
              <th className="n">残り</th>
              <th style={{ paddingLeft: 20 }}>状態</th>
              <th />
            </tr>
            {std.map(r => (
              <tr key={matKey(r)}>
                <td>
                  <b>{mt(r)}</b>
                </td>
                <td>{where(r)}</td>
                <td>
                  <Meter r={r} />
                </td>
                <td className="n">
                  <b style={{ fontSize: 18 }}>{num(r.free)}</b>
                </td>
                <td style={{ paddingLeft: 20 }}>{state(r)}</td>
                <td className="n">
                  <button onClick={() => openMove(r)} aria-label={`${mt(r)}を動かす`}>
                    動かす
                  </button>
                </td>
              </tr>
            ))}
          </CardTable>
        </div>
      </>
    );

  return (
    <>
      {sttl}
      <Pick label="置き場で絞る" items={chips} value={loc} onPick={v => set({ loc: v })} />
      {list}
      {loc === 'all' ? <Offcuts where={where} rows={off} /> : null}
    </>
  );
}

// 端材。戻した日ごとに1行にし、古い順に並べる
function Offcuts({ rows, where }) {
  const { st } = useApp(),
    [by, setBy] = useState('age');
  const L = E.offAges(st),
    old = L.filter(x => x.old),
    kg = l => l.reduce((a, x) => a + x.kg, 0),
    none = L.filter(x => !x.d);
  if (by === 'dia') L.sort((a, b) => a.dia - b.dia || a.len - b.len || (a.d < b.d ? -1 : 1));
  return (
    <>
      <h2 id="offcut-part">端材</h2>
      <p className="sub">
        加工で残った長さは、切り終わると自動で入ります。次の加工では端材から先に使い、同じ長さの中では古いものから使ったとみなします。
      </p>
      {L.length ? (
        <>
          <p className="ofd">
            <label>
              <Field
                type="number"
                inputMode="numeric"
                min="1"
                max="365"
                value={st.offDays}
                onCommit={v => tryToast(c => E.setOffDays(c, readNum(v)), `${v}日以上使っていない端材を目立たせます`)}
                aria-label="古いとみなす日数（日）"
              />
              日以上使っていない端材は
            </label>
            {old.length ? <b>{num(kg(old), 1)}kg</b> : 'ありません'}
            {none.length ? `（ほかに、戻した日の記録がないもの ${num(kg(none), 1)}kg）` : ''}
          </p>
          <Pick label="並べ方" items={[['age', '古い順'], ['dia', '太さ順']]} value={by} onPick={setBy} />
          <CardTable className="mid">
            <tr>
              <th>材料</th>
              <th>戻した日</th>
              <th>置き場</th>
              <th className="n">在庫</th>
              <th className="n">重さ</th>
              <th className="n">使う予定</th>
              <th />
            </tr>
            {L.map(x => {
              const r = rows.find(y => matKey(y) === matKey(x));
              return (
                <tr key={matKey(x) + x.d}>
                  <td>
                    <b>{mt(x)}</b>
                  </td>
                  <td>{!x.d ? '記録なし' : <>{md(x.d)}（{x.old ? <b>{x.days}日前</b> : x.days ? `${x.days}日前` : '今日'}）</>}</td>
                  <td>{where(r)}</td>
                  <td className="n">{num(x.qty)}本</td>
                  <td className="n">{num(x.kg, 1)}kg</td>
                  <td className="n">{num(x.use)}本</td>
                  <td className="n">
                    <span className="row" style={{ justifyContent: 'flex-end', flexWrap: 'nowrap', margin: 0 }}>
                      <button onClick={() => openMove(r)} aria-label={`${mt(x)}の端材を動かす`}>
                        動かす
                      </button>
                      <button onClick={() => openDlg('scrap', { r: x })} aria-label={`${mt(x)}、${x.d ? `${md(x.d)}に戻した` : '戻した日の記録がない'}端材をくずにする`}>
                        くずにする
                      </button>
                    </span>
                  </td>
                </tr>
              );
            })}
          </CardTable>
          <p className="sub">
            端材が増え続けていないかは、<a href="#yield">歩留まり</a>で見られます。
          </p>
        </>
      ) : (
        <p>端材はありません。</p>
      )}
    </>
  );
}

function Meter({ r }) {
  const [move, setMove] = useState(null),
    min = move ?? r.min;
  const mx = Math.max(r.qty, r.min * 1.5, 40),
    p = n => Math.min(100, (n / mx) * 100),
    f = Math.max(0, r.qty - r.use);
  const grab = e => {
    if (e.button) return;
    e.preventDefault();
    document.activeElement.blur();
    const b = e.currentTarget.parentElement.getBoundingClientRect(),
      step = mx > 400 ? 10 : mx > 100 ? 5 : 1;
    let n = null;
    track(
      ev => {
        n = Math.round((Math.min(1, Math.max(0, (ev.clientX - b.left) / b.width)) * mx) / step) * step;
        setMove(n);
      },
      ok => {
        setMove(null);
        if (ok && n != null) setMin(r, n);
      },
    );
  };
  return (
    <>
      <div className="mt" role="group" aria-label={`残り${num(r.free)}本、発注点${num(r.min)}本`}>
        <i className={r.need || r.short > r.ordered ? 'stop' : 'run'} style={{ left: 0, width: `${p(f)}%` }} />
        <i className="setup" style={{ left: `${p(f)}%`, width: `${p(Math.min(r.use, r.qty))}%` }} />
        <u
          className={move == null ? 'mh' : 'mh on'}
          style={{ left: `${p(min)}%` }}
          onPointerDown={grab}
          title="左右に動かすと、発注点が変わります"
        />
      </div>
      <span className="sub mn">
        在庫 {num(r.qty)}、使う予定 {num(r.use)}
        <label>
          発注点
          <Field
            type="number"
            inputMode="numeric"
            min="0"
            max="99999"
            value={min}
            onCommit={v => setMin(r, readNum(v))}
            aria-label={`${mt(r)}の発注点（本）`}
          />
          本
        </label>
      </span>
    </>
  );
}
