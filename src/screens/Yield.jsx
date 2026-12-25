// 歩留まり。出庫した材料が、製品・在庫に戻した端材・くずのどれになったか
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { nS, site, spec } from '../lib/factory.js';
import { md, mm, num, yenR } from '../lib/format.js';
import { useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';

const pc = y => (y.rate === null ? '—' : `${num(y.rate * 100, 1)}%`);
const kg = n => `${num(n, n >= 0.05 && n < 10 ? 1 : 0)}kg`;

export default function Yield() {
  const { st } = useApp(), [days, setDays] = useState(7);
  const from = E.addDays(st.date, 1 - days), J = st.jobs.filter(j => j.issued && j.issuedOn >= from), T = E.yieldSum(st, J);
  const wait = st.jobs.filter(j => !j.issued), W = E.yieldSum(st, wait);
  const mj = st.jobs.filter(j => j.issued && j.issuedOn.slice(0, 7) === st.date.slice(0, 7)), month = E.yieldSum(st, mj), cost = E.scrapYen(st, mj), m1 = st.date.slice(0, 8) + '01', MF = E.offFlow(st, m1), V = E.revScrap(st, from), MV = E.revScrap(st, m1);
  const bad = J.map(j => ({ j, y: E.yieldSum(st, [j]), t: E.yieldTip(st, j) })).filter(x => x.y.scrap >= 0.1).sort((a, b) => b.y.scrap - a.y.scrap).slice(0, 5);
  const by = f => [...Map.groupBy(J, f)].map(([k, l]) => [k, E.yieldSum(st, l)]);
  const F = E.offFlow(st, from), grow = E.offGrow(st, days), sg = n => `${n >= 0.05 ? '+' : n <= -0.05 ? '−' : ''}${kg(Math.abs(n))}`;
  const table = (head, rows) => (
    <CardTable className="mid">
      <tr>
        <th>{head}</th>
        <th className="n">歩留まり</th>
        <th className="n">出庫した材料</th>
        <th className="n">戻した端材</th>
        <th className="n">差し引き</th>
        <th className="n">製品</th>
        <th className="n">くず</th>
      </tr>
      {rows.map(([k, y]) => (
        <tr key={k}>
          <td>
            <b>{k}</b>
          </td>
          <td className="n">
            <b>{pc(y)}</b>
          </td>
          <td className="n">{kg(y.used)}</td>
          <td className="n">{kg(y.back)}</td>
          <td className="n">{kg(y.net)}</td>
          <td className="n">{kg(y.made)}</td>
          <td className="n">{kg(y.scrap)}</td>
        </tr>
      ))}
    </CardTable>
  );
  return (
    <>
      <h1>{T.used ? `この${days}日間の歩留まりは${pc(T)}、くずは${kg(T.scrap + F.scrap + V.kg)}です` : F.scrap + V.kg ? `この${days}日間のくずは${kg(F.scrap + V.kg)}です` : `この${days}日間に出庫した材料はありません`}</h1>
      <p>歩留まりは、材料のうち製品になった割合です。在庫に戻した端材は、差し引いて数えます。</p>
      <div className="pick" role="group" aria-label="見る期間">
        {[7, 30].map(d => (
          <button key={d} aria-pressed={d === days} onClick={() => setDays(d)}>
            {d}日間
          </button>
        ))}
      </div>
      {F.scrap ? (
        <p>
          くずの内訳は、加工で出た分が{kg(T.scrap)}、くずにした端材が{kg(F.scrap)}（約{yenR(F.yen)}、くずにした時の仕入れ単価{F.miss.length ? `。${F.miss.join('、')}は未登録なので入っていません` : ''}）です。くずにした端材は、歩留まりの割合と、もとの加工には入れていません。
        </p>
      ) : null}
      {V.kg ? (
        <p>
          くずには、<a href="#revise">設計変更</a>で要らなくなった分の{kg(V.kg)}（材料費だけで約{yenR(V.yen)}、改訂した時の単価{V.miss ? '。単価が未登録の分は入っていません' : ''}）も入っています。切り方が悪かったわけではないので、歩留まりの割合には入れていません。
        </p>
      ) : null}
      {T.used ? (
        <>
          <div className="cb" style={{ marginTop: 14 }} role="img" aria-label={`製品${kg(T.made)}、戻した端材${kg(T.back)}、くず${kg(T.scrap)}`}>
            <i className="run" style={{ width: `${(T.made / T.used) * 100}%` }} />
            <i className="setup" style={{ width: `${(T.back / T.used) * 100}%` }} />
            <i className="fr" style={{ width: `${(T.scrap / T.used) * 100}%` }} />
          </div>
          <div className="key">
            <span>
              <i className="run" />
              製品 {kg(T.made)}
            </span>
            <span>
              <i className="setup" style={{ background: 'var(--soft)' }} />
              在庫に戻した端材 {kg(T.back)}
            </span>
            <span>
              <i className="fr" />
              {F.scrap + V.kg ? '加工で出たくず' : 'くず'} {kg(T.scrap)}
            </span>
          </div>
          <p className="sub">
            {md(from)}〜{md(st.date)}に在庫から出した{J.length}件の加工です。{+st.date.slice(5, 7)}月に加工で出たくずは、今日までで{kg(month.scrap)}、材料費にして約{yenR(cost.yen)}です（鉄くずを売った額は引いていません）{cost.miss.length ? `（${cost.miss.join('、')}は単価が未登録なので、入っていません）` : ''}。
          </p>
          {bad.length ? (
            <>
              <h2>くずが多い加工</h2>
              <ul className="ll">
                {bad.map(({ j, y, t }) => (
                  <li key={j.id}>
                    <div>
                      <b>
                        {E.tagNo(j)} {j.part}
                      </b>
                      <br />
                      <span className="sub">
                        {nS(site(j))}、{spec(j)}、{num(j.count)}本
                      </span>
                      <br />
                      {t.many ? '長さの違う材料を混ぜて使いました。くずが一番多いのは' : ''}{mm(t.len)}の材料{t.many ? 'で、' : ''}1本から切断長{num(j.len)}mmを{t.per}本取り、{num(t.rest)}mm残ります。
                      {t.best && (
                        <>
                          <br />
                          <b>
                            {mm(t.best.len)}の定尺だけで切れば、歩留まりは{num(t.best.rate * 100, 1)}%です
                          </b>
                          {t.best.stock ? '（いま在庫にあります）' : ''}
                        </>
                      )}
                    </div>
                    <div className="n">
                      <b>くず {kg(y.scrap)}</b>
                      <br />
                      <span className="sub">歩留まり {pc(y)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          <h2>現場ごと</h2>
          <p className="sub">歩留まり ＝ 製品 ÷ 差し引き（出庫した材料 − 戻した端材）</p>
          {table('現場', by(j => j.siteId).sort((a, b) => b[1].scrap - a[1].scrap).map(([id, y]) => [nS(E.byId(st.sites, id)), y]))}
          <h2>太さごと</h2>
          {table('太さ', by(j => j.dia).sort((a, b) => a[0] - b[0]).map(([d, y]) => [`D${d}`, y]))}
        </>
      ) : null}
      {MF.scrap + MV.kg ? (
        <p>
          <b>{+st.date.slice(5, 7)}月のくずの合計は{kg(month.scrap + MF.scrap + MV.kg)}です</b>（加工で出たくず {kg(month.scrap)}、約{yenR(cost.yen)}{MF.scrap ? <>　＋　くずにした端材 {kg(MF.scrap)}、約{yenR(MF.yen)}</> : null}{MV.kg ? <>　＋　設計変更で要らなくなった分 {kg(MV.kg)}、約{yenR(MV.yen)}</> : null}）。
        </p>
      ) : null}
      <h2>端材の増え方</h2>
      {grow ? (
        <p>
          <b>端材は、{days}日ごとに見て、{E.OFF_RUN}回続けて増えています。</b>
          古い順に{grow.kg.map(sg).join('、')}で、一番増えた置き場は{grow.p}です。<a href="#stock">端材を見る</a>
        </p>
      ) : null}
      <CardTable className="mid">
        <tr>
          <th>期間</th>
          <th className="n">戻した</th>
          <th className="n">使った</th>
          <th className="n">くずにした</th>
          <th className="n">出し入れと棚卸の差</th>
          <th className="n">増えた分</th>
        </tr>
        <tr>
          <td>
            <b>この{days}日間</b>
          </td>
          <td className="n">{kg(F.back)}</td>
          <td className="n">{kg(F.use)}</td>
          <td className="n">{kg(F.scrap)}</td>
          <td className="n">{sg(F.other)}{F.other <= -0.05 && F.otherYen >= 1 ? <><br /><span className="sub">約{yenR(F.otherYen)}</span></> : null}</td>
          <td className="n">
            <b>{sg(F.net)}</b>
          </td>
        </tr>
      </CardTable>
      {wait.length ? (
        <>
          <h2>これから加工する分の見込み</h2>
          <p>
            {wait.length}件で、歩留まりは{pc(W)}、くずは{kg(W.scrap)}の見込みです。上の数字には入れていません。
          </p>
        </>
      ) : null}
      <Details summary="計算のしかた">
        <p className="sub">歩留まり ＝ 製品の重さ ÷（在庫から出した材料 − 在庫に戻す端材）。原価の材料費と同じ数え方です。加工で出たくずの金額は、いま登録してある仕入れ単価で計算します。くずにした端材は、くずにした時の単価で決まり、あとで単価を変えても動きません。</p>
        <p className="sub">{mm(st.keep)}以上残ったものは端材として在庫に戻し、それより短いものをくずと数えます。端材は、切り終わる前でも戻す予定の分を引いています。</p>
        <p className="sub">「◯mの定尺だけで切れば」は、同じ本数で計算し直したものです。端材が増えるだけの長さは出しません。在庫にあるか、仕入れ先に登録してある長さから選びます。</p>
        <p className="sub">「端材の増え方」は、実際に在庫が動いた日で数えます。上の「戻した端材」は、これから戻す予定の分も入るので、同じ数字にはなりません。定尺と同じ長さに切り残った端材は、在庫では定尺の行に入るので、「端材の増え方」には出ません。見ている日数を1回として、{E.OFF_RUN}回続けて増えたときだけ知らせます。</p>
        <p className="sub">出庫した日を記録する前の加工は、終わった日（まだなら、このデータを開いた日）に出庫したとみなします。</p>
      </Details>
    </>
  );
}
