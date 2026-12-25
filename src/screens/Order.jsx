// 加工の登録。左で入れると、右に切断長・使う材料・終わる見込みがその場で出る
import { setDraft } from '../actions.js';
import { E } from '../lib/engine.js';
import { nS, nextG, mt } from '../lib/factory.js';
import { dueTxt, num, mins, when } from '../lib/format.js';
import { useApp, app, commit } from '../store.js';
import { Shape } from '../ui/Shape.jsx';
import { DiaOptions, GradeOptions, joinBr, orElse } from '../ui/bits.jsx';

const read = d => ({
  shape: d.shape,
  dia: +d.oDia,
  g: d.oG,
  dims: E.SHAPES[d.shape].dims.map((_, i) => parseFloat(d['d' + i])),
  count: Number(d.oCount),
  part: d.oPart.trim() || E.SHAPES[d.shape].name,
});
// 選んだ現場のid。新しい現場なら作る。入力が足りなければ null
function siteOf(c, d, pick) {
  if (pick !== 'new') return pick;
  const name = d.oName.trim(),
    due = E.parseTime(d.oDue);
  if (!name || due == null || !E.validDate(d.oDate) || d.oDate < c.date) return null;
  return E.siteFor(c, name, due, d.oDate, E.clientFor(c, d.oClient)).id;
}
export default function Order() {
  const { st, draft } = useApp(),
    sites = st.sites.filter(s => !s.shippedAt);
  const d = { ...draft, oDate: draft.oDate && draft.oDate >= st.date ? draft.oDate : st.date };
  const pick = d.oSite === 'new' || sites.some(s => s.id === d.oSite) ? d.oSite : (sites[0]?.id ?? 'new');
  const on = k => ({ value: d[k], onChange: e => setDraft({ [k]: e.target.value }) });
  const spec = read(d),
    c = structuredClone(st),
    id = siteOf(c, d, pick);
  const err = id ? E.checkSpec(spec) || E.routeError(st, spec) : '新しい現場の名前と、今日以降の出荷日時を入れてください。';
  const submit = e => {
    e.preventDefault();
    if (err) return;
    const c = structuredClone(app.st),
      id = siteOf(c, d, pick);
    E.addJob(c, { ...spec, siteId: id });
    setDraft({ oPart: '', oName: '', oClient: '', oSite: id });
    commit(c, `${spec.part}を登録し、加工に回しました`, ['絵符を印刷する', 'tags']);
  };
  return (
    <>
      <h1>加工を登録する</h1>
      <form className="two" onSubmit={submit}>
        <div>
          <fieldset>
            <legend>どこへ、いつまでに</legend>
            <div className="f" style={{ gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>
              <label>
                現場
                <select {...on('oSite')} value={pick}>
                  {sites.map(s => (
                    <option key={s.id} value={s.id}>
                      {nS(s)}（{dueTxt(s)} 出荷）
                    </option>
                  ))}
                  <option value="new">新しい現場</option>
                </select>
              </label>
              <label>
                部位
                <input maxLength={20} placeholder="例 柱 帯筋" {...on('oPart')} />
              </label>
              {pick === 'new' && (
                <>
                  <label>
                    現場の名前
                    <input maxLength={24} {...on('oName')} />
                  </label>
                  <label>
                    出荷先
                    <input list="cNames" maxLength={30} autoComplete="off" placeholder="未定" {...on('oClient')} />
                  </label>
                  <label>
                    出荷日
                    <input type="date" min={st.date} {...on('oDate')} />
                  </label>
                  <label>
                    出荷時刻
                    <input type="time" {...on('oDue')} />
                  </label>
                </>
              )}
            </div>
          </fieldset>
          <fieldset>
            <legend>形</legend>
            <div className="pick" id="oShape">
              {Object.keys(E.SHAPES).map(k => (
                <button key={k} type="button" aria-pressed={k === d.shape} onClick={() => setDraft({ shape: k })}>
                  <Shape sh={k} />
                  {E.SHAPES[k].name}
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>寸法と本数</legend>
            <div className="f">
              <label>
                太さ
                <select value={d.oDia} onChange={e => setDraft({ oDia: e.target.value, oG: nextG(d.oDia, e.target.value, d.oG) })}>
                  <DiaOptions />
                </select>
              </label>
              <label>
                鋼種
                <select {...on('oG')}>
                  <GradeOptions />
                </select>
              </label>
              {E.SHAPES[d.shape].dims.map((t, i) => (
                <label key={i}>
                  <span>{t}</span>
                  <input type="number" inputMode="numeric" min="1" {...on('d' + i)} />
                </label>
              ))}
              <label>
                本数
                <input type="number" inputMode="numeric" min="1" max="5000" {...on('oCount')} />
              </label>
            </div>
            <p className="sub">寸法は外側で測ったmmです。</p>
          </fieldset>
        </div>
        <div>
          <div className="panel" aria-live="polite">
            <Shape sh={d.shape} dims={spec.dims} />
            {err ? <p>{err}</p> : <Outcome s={spec} c={c} id={id} />}
          </div>
          <p style={{ marginTop: 14 }}>
            <button className="go" disabled={!!err}>
              加工に回す
            </button>
          </p>
        </div>
      </form>
    </>
  );
}
// 入れた加工をどう作るか。c は試しに登録する写し

function Outcome({ s, c, id }) {
  const { st } = app;
  const len = E.cutLength(s.shape, s.dia, s.dims, s.g),
    was = E.forecast(st),
    j = E.addJob(c, { ...s, siteId: id }),
    fc = E.forecast(c),
    real = E.planPending(c).plans[j.id],
    p = real.missing ? E.planBars(len, s.count, null, s.dia, st.keep, s.g) : real,
    me = E.byId(c.sites, id);
  const sh = E.shortages(c).find(x => x.jobId === j.id);
  const hurt = c.sites
    .filter(x => x.id !== id && !x.shippedAt)
    .filter(x => {
      const f = o => Math.max(0, ...st.jobs.filter(y => y.siteId === x.id).map(y => o[y.id] || 0));
      return f(fc) > E.readyAt(st, x) && f(was) <= E.readyAt(st, x);
    });
  return (
    <>
      <dl>
        <dt>切断長</dt>
        <dd>{num(len)}mm</dd>
        <dt>重さ</dt>
        <dd>{num(E.jobWeight(j))}kg</dd>
        <dt>{real.missing ? '向いている定尺' : '使う材料'}</dt>
        <dd>{joinBr(p.uses.map(u => `${u.off ? '端材 ' : ''}${u.len / 1000}m × ${num(u.bars)}本`))}</dd>
        <dt>残る端材</dt>
        <dd>{orElse(joinBr(p.offcuts.map(o => `${o.len / 1000}m × ${num(o.qty)}本`)), 'なし')}</dd>
        <dt>捨てる分</dt>
        <dd>{num(p.scrap * 100, 1)}%</dd>
        <dt>通る工程</dt>
        <dd>{j.steps.map(x => E.byId(c.machines, x.machineId).name).join('、次に')}</dd>
        <dt>終わる見込み</dt>
        <dd>
          {sh ? (
            <span className="bad">
              材料が足りません（{mt(sh)} {sh.bars}本）
            </span>
          ) : fc[j.id] > E.readyAt(c, me) ? (
            <span className="bad">
              {when(fc[j.id])}（出荷に{mins(fc[j.id] - E.readyAt(c, me))}遅れ）
            </span>
          ) : (
            `${when(fc[j.id])}（出荷に間に合う）`
          )}
        </dd>
      </dl>
      {hurt.length ? <p className="bad">この加工を入れると、{hurt.map(x => nS(x)).join('、')}が遅れます。</p> : null}
    </>
  );
}
