// 原価と粗利
import { csv } from '../csv.js';
import { E } from '../lib/engine.js';
import { nS, spec } from '../lib/factory.js';
import { yenR, num, md, dueTxt } from '../lib/format.js';
import { useApp, openDlg } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';

export default function Cost() {
  const { st } = useApp();
  const P = E.planPending(st).plans,
    all = st.sites.filter(s => st.jobs.some(j => j.siteId === s.id)),
    open = all.filter(s => !s.shippedAt).sort((a, b) => E.dueAt(st, a) - E.dueAt(st, b)),
    past = all
      .filter(s => s.shippedAt)
      .sort((a, b) => (a.shippedOn < b.shippedOn ? 1 : a.shippedOn > b.shippedOn ? -1 : b.shippedAt - a.shippedAt))
      .slice(0, 20);
  const L = [...open, ...past].map(s => {
      const c = E.siteCost(st, s, P);
      return { s, c, g: E.grossOf(st, s, c) };
    }),
    mx = Math.max(1, ...L.map(x => x.c.plan)),
    miss = [...new Set(L.flatMap(x => x.c.miss))],
    OP = L.filter(x => !x.s.shippedAt),
    sum = OP.reduce((a, x) => a + x.g.cost, 0),
    noSell = OP.filter(x => x.g.sell === null).length,
    mon = st.date.slice(0, 7),
    M = all.filter(s => s.shippedAt && s.shippedOn.startsWith(mon)).map(s => E.grossOf(st, s)),
    add = (l, k) => l.reduce((a, x) => a + (x[k] || 0), 0);
  const gr = g =>
    g.gross < 0 ? (
      <b className="bad">{yenR(-g.gross)}の赤字</b>
    ) : (
      <b>
        粗利 {yenR(g.gross)}（{num(g.rate * 100, 1)}%）
      </b>
    );
  const diff = c => {
    const d = Math.round(c.real) - Math.round(c.plan);
    return d ? `見込みより${num(Math.abs(d))}円${d > 0 ? '多い' : '少ない'}` : '見込みどおり';
  };
  const one = ({ s, c, g }) => {
    const js = st.jobs.filter(j => j.siteId === s.id).map(j => ({ j, k: E.jobCost(st, j, P) }));
    return (
      <div className="site" key={s.id}>
        <div className="cst">
          <div>
            <h3>{nS(s)}</h3>
            <span className="sub">
              {s.shippedAt ? md(s.shippedOn) + ' 出荷済み' : dueTxt(s) + ' 出荷'}、{num(c.kg / 1000, 1)}t
            </span>
          </div>
          <div>
            <div className="cb" role="img" aria-label={`材料費${yenR(c.mat)}、機械と人${yenR(c.work)}、運賃${yenR(c.fare)}`}>
              <i className="run" style={{ width: `${(c.mat / mx) * 100}%` }} />
              <i className="setup" style={{ width: `${(c.work / mx) * 100}%` }} />
              <i className="fr" style={{ width: `${(c.fare / mx) * 100}%` }} />
            </div>
            <span className="sub">
              材料費 {yenR(c.mat)}、機械と人 {yenR(c.work)}、運賃 {yenR(c.fare)}
            </span>
          </div>
          <div className="cs">
            <span className="sub">原価の見込み</span> <b>{yenR(c.plan)}</b>
            <br />
            <span className="sub">1tあたり{yenR(c.plan / (c.kg / 1000 || 1))}</span>
          </div>
        </div>
        <div className="row" style={{ justifyContent: 'space-between', margin: '8px 0' }}>
          <span>
            {g.sell === null ? (
              <span className="bad">売値が未登録です</span>
            ) : (
              <>売値 {yenR(g.sell)} − {c.done ? '実際の原価' : '原価'} {yenR(g.cost)} ＝ {gr(g)}</>
            )}
          </span>
          <button onClick={() => openDlg('sell', { id: s.id })} aria-label={`${nS(s)}の売値を${g.sell === null ? '決める' : '変える'}`}>
            売値を{g.sell === null ? '決める' : '変える'}
          </button>
        </div>
        <p className="sub">
          {c.done ? (
            <>
              実際は<b>{yenR(c.real)}</b>（{diff(c)}）
            </>
          ) : (
            `ここまでに${yenR(c.real)}かかっています（運賃は、加工が終わってから入れます）`
          )}
          {c.ng > 0 && <>。うち<a href="#defect">不良</a>の分は約{yenR(c.ng)}</>}
          {c.chg > 0 && <>。うち<a href="#revise">設計変更</a>で要らなくなった分は、材料と加工で約{yenR(c.chg)}</>}
          {c.chgOwn > 0 && <>。うち<a href="#revise">こちらの誤り</a>で要らなくなった分は、材料と加工で約{yenR(c.chgOwn)}</>}
        </p>
        <Details summary={`加工ごとの原価（${js.length}件）`}>
          <div className="scroll">
            <CardTable className="mid" style={{ minWidth: 640 }}>
              <tr>
                <th>加工</th>
                <th className="n">材料費</th>
                <th className="n">機械と人</th>
                <th className="n">計</th>
                <th className="n">1本あたり</th>
                <th className="n">機械と人の実際</th>
              </tr>
              {js.map(({ j, k }) => (
                <tr key={j.id}>
                  <td>
                    <b>
                      {E.tagNo(j)} {j.part}
                    </b>
                    <br />
                    <span className="sub">
                      {spec(j)}、{num(j.count)}本
                    </span>
                  </td>
                  <td className="n">{yenR(k.mat)}</td>
                  <td className="n">{yenR(k.work)}</td>
                  <td className="n">{yenR(k.mat + k.work)}</td>
                  <td className="n">{num((k.mat + k.work) / j.count, 1)}円</td>
                  <td className="n">
                    {E.jobDone(j) ? (
                      yenR(k.real)
                    ) : k.real ? (
                      <>
                        {yenR(k.real)}
                        <br />
                        <span className="sub">途中</span>
                      </>
                    ) : (
                      'これから'
                    )}
                  </td>
                </tr>
              ))}
            </CardTable>
          </div>
          {s.cost ? <p className="sub">上の合計は出荷した時の単価、この表はいまの単価での計算です。</p> : null}
        </Details>
      </div>
    );
  };
  return (
    <>
      <h1>
        {open.length
          ? noSell
            ? `これから出荷する${open.length}現場の原価は、${yenR(sum)}の見込みです`
            : add(
                  OP.map(x => x.g),
                  'gross',
                ) < 0
              ? `これから出荷する${open.length}現場は、${yenR(
                  -add(
                    OP.map(x => x.g),
                    'gross',
                  ),
                )}の赤字の見込みです`
              : `これから出荷する${open.length}現場の粗利は、${yenR(
                  add(
                    OP.map(x => x.g),
                    'gross',
                  ),
                )}の見込みです`
          : 'これから出荷する現場はありません'}
      </h1>
      {noSell && noSell < open.length ? <p>売値が未登録の現場が{num(noSell)}件あるので、合計の粗利は出していません。</p> : null}
      {miss.length ? <p className="bad">単価が未登録のものは、0円で計算しています：{miss.join('、')}</p> : null}
      <p>
        金額は税抜きです。<a href="#price">単価を変える</a>
      </p>
      {L.length ? (
        <>
          <div className="key">
            <span>
              <i className="run" />
              材料費
            </span>
            <span>
              <i className="setup" />
              機械と人
            </span>
            <span>
              <i className="fr" />
              運賃
            </span>
          </div>
          {open.map(s => one(L.find(x => x.s === s)))}
          {past.length ? (
            <>
              <h2>出荷した現場</h2>
              {M.length ? (
                <p>
                  {+mon.slice(5)}月の出荷分（{M.length}件）：売値 {yenR(add(M, 'sell'))}、原価 {yenR(add(M, 'cost'))}
                  {M.some(x => x.sell === null)
                    ? `。売値が未登録のものが${M.filter(x => x.sell === null).length}件あります`
                    : <>、{gr({ gross: add(M, 'gross'), rate: add(M, 'gross') / (add(M, 'sell') || 1) })}</>}
                </p>
              ) : null}
              {past.map(s => one(L.find(x => x.s === s)))}
            </>
          ) : null}
          <p>
            <button onClick={csv.cost}>原価と粗利をCSVでコピーする</button>
          </p>
        </>
      ) : (
        <p>
          <a href="#order">加工を登録する</a>と、ここに原価の見込みが出ます。
        </p>
      )}
      <details>
        <summary>計算のしかた</summary>
        <p className="sub">
          材料費：使う定尺と端材の重さに、登録してある仕入れ単価を掛けます。在庫に戻す端材の分は引き、捨てる分は入れます。
        </p>
        <p className="sub">
          機械と人：見込みは標準の時間、実際は加工と段取りにかかった時間に、1時間あたりの金額を掛けます。止まっていた時間は入れません。これからの段取りは、いまの待ち順で太さや形が替わるかどうかで数えるので、順番を変えると見込みも変わります。不良を記録すると、作り直しの材料と時間も入ります。「うち不良の分」は標準の時間から出した目安なので、原価の増えた分とは合わないことがあります。
        </p>
        <p className="sub">
          運賃：便の数に、1便あたりの金額を掛けます。相乗りは重さで分けます。配車が決まるまでは、おすすめのトラックで計算します。
        </p>
        <p className="sub">
          売値：出荷先ごとの1tあたりの金額に、できあがりの重さを掛けます。現場ごとに、単価や一式の金額を決めることもできます。粗利は、売値から原価を引いた額です。
        </p>
        <p className="sub">出荷すると、原価と出荷先の売値の単価は、その時のもので固定します。現場の売値は後からでも変えられます。</p>
      </details>
    </>
  );
}
