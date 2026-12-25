// 入出庫の記録
import { csv } from '../csv.js';
import { E } from '../lib/engine.js';
import { mt } from '../lib/factory.js';
import { dt, num, yenR } from '../lib/format.js';
import { useApp } from '../store.js';

export default function Log() {
  const { st } = useApp();
  return (
    <>
      <h1>入出庫の記録</h1>
      <p className="sub">新しい順に20件まで出します。すべての記録はCSVでコピーできます。</p>
      <table>
        <tbody>
          <tr>
            <th>日時</th>
            <th>材料</th>
            <th className="n">増減</th>
            <th style={{ paddingLeft: 20 }}>内容</th>
          </tr>
          {st.moves
            .slice(-20)
            .reverse()
            .map((x, i) => (
              <tr key={i}>
                <td>{dt(x)}</td>
                <td>{mt(x)}</td>
                <td className="n">
                  {x.qty > 0 ? '+' : x.qty < 0 ? '−' : ''}
                  {num(Math.abs(x.qty))}
                </td>
                <td style={{ paddingLeft: 20 }}>
                  {x.why}
                  {x.k === 'scrap' ? `、${num((-x.qty * x.len) / 1000 * E.WEIGHT[x.dia], 1)}kg${E.scrapPrice(st, x) === null ? '' : `、約${yenR(E.scrapPrice(st, x))}`}` : ''}
                  {x.p ? (
                    <>
                      <br />
                      <span className="sub">{x.p}</span>
                    </>
                  ) : null}
                </td>
              </tr>
            ))}
        </tbody>
      </table>
      <p className="row" style={{ marginTop: 14 }}>
        <button onClick={csv.stock}>在庫一覧をCSVでコピーする</button>
        <button onClick={csv.moves}>入出庫の記録をCSVでコピーする</button>
      </p>
    </>
  );
}
