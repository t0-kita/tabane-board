// 紙に出す書類。小窓でも同じものを見せる
// スマホでは表の1行を1枚の札のように見せる。見出しは各欄に持たせる
import { Fragment, useRef, useLayoutEffect } from 'react';
import { E } from '../lib/engine.js';
import { spec, poSum, site } from '../lib/factory.js';
import { num, hm, jd, md, youbi, yenR, dueAbs } from '../lib/format.js';
import { app } from '../store.js';
import { Shape, Qr } from '../ui/Shape.jsx';

function PaperTable({ children }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const t = ref.current,
      h = [...t.querySelectorAll('th')].map(x => x.textContent);
    for (const r of t.tBodies[0].rows) {
      let i = 0;
      const total = !!r.querySelector('[colspan]');
      r.classList.toggle('tt', total);
      r.style.setProperty('--c', r.querySelectorAll('.n').length === 4 ? 4 : 3);
      for (const c of r.cells) {
        if (!total || (i && c.textContent)) c.dataset.l = h[i];
        i += c.colSpan;
      }
    }
  });
  return <table ref={ref}>{children}</table>;
}
// 宛名の下に出す、相手の住所と担当者。前に出した書類には入っていない
const To = ({ x }) => (
  <>
    {x?.addr ? <div>{x.addr}</div> : null}
    {x?.person ? <div>{x.person} 様</div> : null}
  </>
);
// 納品書と受領書

const revTxt = v => `加工帳 改訂${v.no}${v.draw ? `（図面番号 ${v.draw}）` : ''}`;
function Note({ id }) {
  const { st } = app,
    s = E.byId(st.sites, id),
    n = E.noteOf(st, s),
    kg = x => num(x, 1),
    d = (s.shippedOn || st.date).split('-').map(Number);
  return ['納品書', '受領書'].map((t, i) => (
    <section key={t}>
      <h1>{t}</h1>
      <div className="hd">
        <div>
          <div className="to">{i ? n.own.name : n.client || '　'}　御中</div>
          {i ? null : <To x={n.to} />}
          {i ? (
            <>
              納品先　{n.client || '　'}
              <br />
            </>
          ) : null}
          現場　{s.name}
          <br />
          {n.rev ? <>{revTxt(n.rev)}<br /></> : null}
          {n.addr ? <>届け先　{n.addr}<br /></> : null}
          {n.tel ? <>現場の連絡先　{n.tel}<br /></> : null}
          {n.part ? (
            <>
              分納　{n.part.no}回目（{n.part.bundles ? `残り ${n.part.bundles}束、${num(n.part.kg)}kgは後日` : 'これで全部です'}）<br />
            </>
          ) : null}
          トラック　{n.truck || '＿＿＿＿＿＿＿＿'}{n.trips > 1 ? `（${n.trips}便に分けて積載）` : ''}
        </div>
        <div>
          {n.no ? (
            <>
              番号　{n.no}
              <br />
            </>
          ) : null}
          出荷日　{d[0]}年{d[1]}月{d[2]}日<br />
          {i ? null : (
            <>
              <b>{n.own.name}</b>
              {n.own.addr ? (
                <>
                  <br />
                  {n.own.addr}
                </>
              ) : null}
              {n.own.tel ? (
                <>
                  <>
                    <br />
                    電話{' '}
                  </>
                  {n.own.tel}
                </>
              ) : null}
            </>
          )}
        </div>
      </div>
      <PaperTable>
        <thead>
          <tr>
            {n.trips > 1 ? <th>便</th> : null}
            <th>絵符</th>
            <th>部位</th>
            <th>加工</th>
            <th className="n">切断長(mm)</th>
            <th className="n">束</th>
            <th className="n">本数</th>
            <th className="n">重さ(kg)</th>
          </tr>
        </thead>
        <tbody>
          {n.rows.map(({ j, kg: w, trip, count, bundles: b }, r) => (
            <tr key={r}>
              {n.trips > 1 ? <td>{trip}</td> : null}
              <td>{E.tagNo(j)}</td>
              <td>{j.part}</td>
              <td>{spec(j)}</td>
              <td className="n">{num(j.len)}</td>
              <td className="n">{b}</td>
              <td className="n">{num(count)}</td>
              <td className="n">{kg(w)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan={n.trips > 1 ? 7 : 6}>
              合計（
              {Object.keys(n.by)
                .map(k => `${k} ${kg(n.by[k])}kg`)
                .join('、')}
              ）
            </td>
            <td className="n">
              <b>{kg(n.kg)}</b>
            </td>
          </tr>
        </tbody>
      </PaperTable>
      {i ? (
        <>
          <p>上記のとおり受け取りました。</p>
          <div className="sg">受取日・受取人のサインまたは印</div>
        </>
      ) : (
        <p>重さは、切断長と本数から計算した値です。</p>
      )}
    </section>
  ));
}

// 発注書。金額は税抜き、単価が未定のものは空欄にせず「未定」と出す

function Order({ no }) {
  const p = app.st.pos.find(x => x.no === no),
    kg10 = o => Math.round(((o.qty * o.len) / 100) * E.WEIGHT[o.dia]), // 0.1kg単位。行ごとに丸めてから足すので、各行を足すと合計になる
    sum = poSum(p.items);
  return (
    <section>
      <h1>発注書</h1>
      <div className="hd">
        <div>
          <div className="to">{p.vendor}　御中</div>
          <To x={p.toInfo} />
          次のとおり発注します。
        </div>
        <div>
          番号　{p.no}
          <br />
          発注日　{jd(p.d)}
          <br />
          <b>{p.own.name}</b>
          {p.own.addr ? (
            <>
              <br />
              {p.own.addr}
            </>
          ) : null}
          {p.own.tel ? (
            <>
              <>
                <br />
                電話{' '}
              </>
              {p.own.tel}
            </>
          ) : null}
        </div>
      </div>
      <PaperTable>
        <thead>
          <tr>
            <th>材料</th>
            <th className="n">長さ(m)</th>
            <th className="n">本数</th>
            <th className="n">重さ(kg)</th>
            <th className="n">単価(円/t)</th>
            <th className="n">金額(円)</th>
            <th>希望納期</th>
          </tr>
        </thead>
        <tbody>
          {p.items.map((o, i) => (
            <tr key={i}>
              <td>
                異形鉄筋 D{o.dia}
                {o.g ? ' ' + o.g : ''}
              </td>
              <td className="n">{o.len / 1000}</td>
              <td className="n">{num(o.qty)}</td>
              <td className="n">{num(kg10(o) / 10, 1)}</td>
              <td className="n">{o.price == null ? '未定' : num(o.price)}</td>
              <td className="n">{o.price == null ? '未定' : num(E.orderYen(o))}</td>
              <td>{o.due ? md(o.due) + '（' + youbi(o.due) + '）' : '未定'}</td>
            </tr>
          ))}
          <tr>
            <td colSpan="3">合計（税抜き）</td>
            <td className="n">
              <b>
                {num(
                  p.items.reduce((a, o) => a + kg10(o), 0) / 10,
                  1,
                )}
              </b>
            </td>
            <td />
            <td className="n">
              <b>{sum == null ? '未定' : num(sum)}</b>
            </td>
            <td />
          </tr>
        </tbody>
      </PaperTable>
      {p.own.addr ? <p>納入場所　{p.own.addr}</p> : null}
      <p>重さは、長さ・本数と1mあたりの重さから計算した値です。</p>
    </section>
  );
}

// 請求書

function Bill({ no }) {
  const b = app.st.bills.find(x => x.no === no);
  return (
    <section>
      <h1>請求書{b.re && '（訂正）'}</h1>
      {b.off && <p className="void">取り消した請求書です{b.offOn && `（${jd(b.offOn)}、${b.why}）`}</p>}
      <div className="hd">
        <div>
          <div className="to">{b.to}　御中</div>
          <To x={b.toInfo} />
          次のとおり請求いたします。
          <p style={{ fontSize: 18, margin: '4mm 0 0' }}>
            請求額（税込み）　<b>{yenR(b.total)}</b>
          </p>
          支払期限　{jd(b.due)}
        </div>
        <div>
          番号　{b.no}
          <br />
          {b.re && <>{E.reTxt(app.st, b)}<br /></>}
          請求日　{jd(b.date)}
          <br />
          <b>{b.own.name}</b>
          {b.own.reg ? (
            <>
              <>
                <br />
                登録番号{' '}
              </>
              {b.own.reg}
            </>
          ) : null}
          {b.own.addr ? (
            <>
              <br />
              {b.own.addr}
            </>
          ) : null}
          {b.own.tel ? (
            <>
              <>
                <br />
                電話{' '}
              </>
              {b.own.tel}
            </>
          ) : null}
        </div>
      </div>
      <PaperTable>
        <thead>
          <tr>
            <th>出荷日</th>
            <th>納品書</th>
            <th>内容</th>
            <th className="n">重さ(kg)</th>
            <th className="n">単価(円/t)</th>
            <th className="n">金額(円)</th>
          </tr>
        </thead>
        <tbody>
          {b.items.map((x, i) => (
            <tr key={i}>
              <td>{jd(x.d)}</td>
              <td>{x.note}</td>
              <td>{x.name}　鉄筋加工品{x.incl && `（${x.incl}を含む）`}{x.quote && <><br />見積 {x.quote}</>}</td>
              <td className="n">{num(x.kg, 1)}</td>
              <td className="n">{x.price == null ? '一式' : num(x.price)}</td>
              <td className="n">{num(x.yen)}</td>
            </tr>
          ))}
          <tr>
            <td colSpan="5">小計（{b.rate}%対象、税抜き）</td>
            <td className="n">{num(b.sum)}</td>
          </tr>
          <tr>
            <td colSpan="5">消費税（{b.rate}%）</td>
            <td className="n">{num(b.tax)}</td>
          </tr>
          <tr>
            <td colSpan="5">
              <b>合計（税込み）</b>
            </td>
            <td className="n">
              <b>{num(b.total)}</b>
            </td>
          </tr>
        </tbody>
      </PaperTable>
      {b.items.some(x => x.price != null) && <p>金額は、加工ごとに1円未満を四捨五入して足しています。</p>}
      {b.own.bank ? <p>振込先　{b.own.bank}</p> : null}
    </section>
  );
}

// 見積書。原価と粗利は載せない
function Quote({ no }) {
  const q = app.st.quotes.find(x => x.no === no), each = q.items.every(x => x.yen != null), one = q.items.every(x => x.v == null), fare = q.extras.some(x => x.fare || /運賃|運搬|送料|配送|回送|横持/.test(x.name)) ? '' : '運賃込み';
  const work = q.sum - q.extras.reduce((a, x) => a + x.yen, 0), note = [q.sell.kind === 'ton' && one && `${num(q.sell.v)}円/t`, fare].filter(Boolean).join('、');
  return (
    <section>
      <h1>見積書</h1>
      <div className="hd">
        <div>
          <div className="to">{q.to}　御中</div>
          <To x={q.toInfo} />
          次のとおりお見積りいたします。
          <p style={{ fontSize: 18, margin: '4mm 0 0' }}>
            見積金額（税込み）　<b>{yenR(q.total)}</b>
          </p>
          <b>有効期限　{jd(q.until)}まで</b>
          <br />
          現場　{q.name}
          <br />
          出荷の予定　{jd(q.date)} {hm(q.due)}
          {q.wait && <><br />{q.wait === '?' ? '（材料の入荷日を確認のうえ、出荷日を改めてご連絡いたします）' : `（材料が${md(q.wait)}に入荷する前提です）`}</>}
        </div>
        <div>
          番号　{q.no}
          <br />
          見積日　{jd(q.made)}
          <br />
          <b>{q.own.name}</b>
          {q.own.addr && <><br />{q.own.addr}</>}
          {q.own.tel && <><br />電話 {q.own.tel}</>}
        </div>
      </div>
      <PaperTable>
        <thead>
          <tr><th>部位</th><th>形・寸法</th><th>太さ</th><th className="n">切断長(mm)</th><th className="n">本数</th><th className="n">重さ(kg)</th>{each && <><th className="n">単価(円/t)</th><th className="n">金額(円)</th></>}</tr>
        </thead>
        <tbody>
          {q.items.map((x, i) => (
            <tr key={i}>
              <td>{x.part}</td>
              <td>{E.SHAPES[x.shape].name} {x.dims.map(d => num(d)).join('×')}</td>
              <td>D{x.dia} {x.g}</td>
              <td className="n">{num(x.len)}</td>
              <td className="n">{num(x.count)}</td>
              <td className="n">{num(E.jobWeight(x), 1)}</td>
              {each && <><td className="n">{num(x.v ?? q.sell.v)}</td><td className="n">{num(x.yen)}</td></>}
            </tr>
          ))}
          <tr><td colSpan="5">{each ? '合計' : '重さの合計'}</td><td className="n">{num(q.kg, 1)}</td>{each && <><td /><td className="n">{num(work)}</td></>}</tr>
        </tbody>
      </PaperTable>
      <dl className="qt">
        <dt>鉄筋加工品{q.sell.kind === 'sum' && ' 一式'}{note && `（${note}）`}</dt><dd>{yenR(work)}</dd>
        {q.extras.map((x, i) => <Fragment key={i}><dt>{x.name}</dt><dd>{x.yen < 0 && '−'}{yenR(Math.abs(x.yen))}</dd></Fragment>)}
        {q.extras.length > 0 && <><dt>小計（税抜き）</dt><dd>{yenR(q.sum)}</dd></>}
        <dt>消費税（{q.rate}%）</dt><dd>{yenR(q.tax)}</dd>
        <dt><b>合計（税込み）</b></dt><dd><b>{yenR(q.total)}</b></dd>
      </dl>
      <p>寸法は外寸（mm）です。数量・寸法に変更がある場合は、改めてお見積りいたします。</p>
    </section>
  );
}

// 納期回答書。1行＝出荷1回。金額と、機械・加工の順番など工場の中のことは載せない
function Reply({ no, v }) {
  const r = app.st.replies.find(x => x.no === no && x.v === v), day = x => `${md(x.d)}（${youbi(x.d)}）${hm(x.t)}`, same = x => x.ask.d === x.ans.d && x.ask.t === x.ans.t;
  const name = x => (x.of ? `${x.no}回目：` : ''), mat = r.rows.flatMap(x => x.cond.filter(c => c.k === 'mat').map(c => ({ x, c }))), why = r.rows.filter(x => x.why), was = r.rows.filter(x => x.was);
  const old = r.re && app.st.replies.find(x => x.no === no && x.v === r.re.v), kg = x => num(x.rows.reduce((a, y) => a + y.kg, 0), 1), rev = r.rev && old && old.rev?.no !== r.rev.no;
  return (
    <section>
      <h1>納期回答書</h1>
      {r.off > 0 && <p className="void">差し替え済み（第{r.off}版）</p>}
      <div className="hd">
        <div>
          <div className="to">{r.to}　御中</div>
          <To x={r.toInfo} />
          次のとおり、出荷の予定を回答いたします。
          <br />
          現場　<b>{r.name}</b>
          <br />
          {r.ono && <>ご注文番号　{r.ono}<br /></>}
          {r.quote && <>見積番号　{r.quote}<br /></>}
          {r.rev && <>{revTxt(r.rev)}にもとづく回答です<br /></>}
          {r.addr && <>届け先　{r.addr}<br /></>}
          {r.tel && <>現場の連絡先　{r.tel}</>}
        </div>
        <div>
          番号　{r.no}　<b>第{r.v}版</b>
          <br />
          発行日　{jd(r.made)}
          <br />
          {r.re && <>第{r.re.v}版（{jd(r.re.made)}発行）を差し替えます<br /></>}
          <b>{r.own.name}</b>
          {r.own.addr && <><br />{r.own.addr}</>}
          {r.own.tel && <><br />電話 {r.own.tel}</>}
          <br />
          営業担当　{r.sales}
          <br />
          工場の窓口　{r.desk}
        </div>
      </div>
      <PaperTable>
        <thead>
          <tr>{r.rows[0].of > 0 && <th>回</th>}<th>ご希望の出荷</th><th>回答の出荷</th><th>到着の目安</th><th>内容</th><th className="n">束</th><th className="n">重さ(kg)</th><th>トラック</th></tr>
        </thead>
        <tbody>
          {r.rows.map(x => (
            <tr key={x.site}>
              {x.of > 0 && <td>{x.no}/{x.of}</td>}
              <td>{day(x.ask)}</td>
              <td>{same(x) ? day(x.ans) : <b>{day(x.ans)}</b>}{x.done && ' 出荷済み'}</td>
              <td>{x.slot || '−'}</td>
              <td>{x.parts.map(p => p.part).join('、')}</td>
              <td className="n">{num(x.parts.reduce((a, p) => a + p.n, 0))}</td>
              <td className="n">{num(x.kg, 1)}</td>
              <td>{x.done ? '−' : x.truck || 'トラックは未定'}</td>
            </tr>
          ))}
        </tbody>
      </PaperTable>
      <div style={{ marginTop: '4mm' }} />
      {rev && <p><b>加工帳の改訂による変更</b><br />重さの合計 {kg(old)}kg → {kg(r)}kg。{was.length ? '' : '出荷の日付は変わりません。'}</p>}
      {was.length > 0 && <p><b>前回からの変更</b>{was.map(x => <Fragment key={x.site}><br />{name(x)}前回 {day(x.was)} → 今回 <b>{day(x.ans)}</b></Fragment>)}</p>}
      {why.length > 0 && <p><b>{r.v > 1 ? 'ご希望・前回' : 'ご希望'}より遅れる理由</b>{why.map(x => <Fragment key={x.site}><br />{name(x)}{x.why}{x.why === E.DELAY[3] ? 'により' : 'のため'}</Fragment>)}{r.rows.some(x => !x.done && (x.ans.d > x.ask.d || (x.ans.d === x.ask.d && x.ans.t > x.ask.t))) && <><br />ご希望に沿えず、申し訳ございません。</>}</p>}
      {mat.length > 0 && <p><b>この回答の前提</b>{mat.map(({ x, c }) => <Fragment key={x.site}><br />{name(x)}材料が{md(c.d)}（{youbi(c.d)}）に入荷すること</Fragment>)}</p>}
      <p>本回答は発行日時点の予定です。材料の入荷や天候、現場のご都合により、変更となる場合がございます。変更の際は、改めてご連絡いたします。</p>
    </section>
  );
}

// 絵符。束に1枚

// only＝出し直す束の番号（絵符1枚だけのとき）
function Tags({ ids, only }) {
  return ids
    .map(id => E.byId(app.st.jobs, id))
    .flatMap(j => E.bundles(j))
    .filter(u => !only || u.tag === only)
    .map(({ j, no, of, count, tag, kg }) => (
      <div key={tag}>
        <i>穴</i>
        <b>
          D{j.dia} {j.g} × {num(count)}本
        </b>
        <span className="tnm">
          <em>
            {dueAbs(site(j))}出荷{site(j).client && `　${E.partyOf(app.st, 'clients', site(j).client)}`}
          </em>
          <strong>{site(j).name}</strong>
          <strong>{j.part}</strong>
        </span>
        <Shape sh={j.shape} dims={j.dims} cls="s" />
        <span className="tft">
          <small>
            <u>切断 {num(j.len)}mm</u> <u>約{num(Math.max(1, Math.round(kg)))}kg</u>
          </small>
          <strong className="tno">{tag}{of > 1 && `　${no}/${of}束`}{j.rev ? `　改訂${j.rev}` : ''}</strong>
        </span>
        <Qr text={E.TAG + tag} />
      </div>
    ));
}

const KIND = { note: Note, po: Order, bill: Bill, quote: Quote, reply: Reply, tags: Tags };
// 元の物があるか。「元に戻す」や「時間だけ最初に戻す」のあとは、作った書類がなくなっていることがある
const HAS = {
  note: (st, p) => E.byId(st.sites, p.id),
  po: (st, p) => st.pos?.find(x => x.no === p.no),
  bill: (st, p) => st.bills.find(x => x.no === p.no),
  quote: (st, p) => st.quotes.find(x => x.no === p.no),
  reply: (st, p) => st.replies.find(x => x.no === p.no && x.v === p.v),
  tags: (st, p) => p.ids.every(id => E.byId(st.jobs, id)),
};
export function Paper({ kind, ...p }) {
  const Body = KIND[kind];
  if (!HAS[kind](app.st, p)) return null;
  return <Body {...p} />;
}
