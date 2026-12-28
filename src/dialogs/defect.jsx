// 不良を記録する小窓。入れている途中の内容で、作り直しが出荷と材料にどう響くかをその場で出す
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { mc, mt, nS, site } from '../lib/factory.js';
import { md, num, readNum, when } from '../lib/format.js';
import { app, closeDlg, tryDo, useApp } from '../store.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Err, Pick } from '../ui/bits.jsx';

// 記録できる加工：1本でもできているもの。出荷ずみは新しい順で、現場で見つかった不良だけ
export const canMark = st => st.jobs.filter(j => !site(j).shippedAt && j.steps.some(s => s.done > 0));
export const canSite = st => st.jobs.filter(j => site(j).shippedAt && E.siteLeft(st, j) > 0).sort((a, b) => (site(a).shippedOn > site(b).shippedOn ? -1 : site(a).shippedOn < site(b).shippedOn ? 1 : 0));

const siteEnd = (st, id, fc) => {
  const l = st.jobs.filter(j => j.siteId === id).map(j => fc[j.id]);
  return l.some(x => x == null) ? null : Math.max(...l);
};

export function DefectDialog({ id, mid, at = 'work' }) {
  const { st } = useApp(), first = at === 'first', L = canMark(st), S = canSite(st), [er, setEr] = useState('');
  const init = (jobId, m) => {
    const j = E.byId(app.st.jobs, jobId), last = j.steps.findLast(s => s.done > 0) || j.steps[0], heats = E.heatsOf(app.st, j).heats;
    return { jobId, mid: m || last.machineId, heat: heats.length === 1 ? heats[0] : '' };
  };
  const [f, setF] = useState(() => ({ ...init(id || (L[0] || S[0]).id, mid), n: '1', why: '', at, ours: 'tbd', fee: 'tbd', to: 'scrap', rest: null, len: '' }));
  const change = p => { setEr(''); setF({ ...f, ...p }); };
  const j = E.byId(st.jobs, f.jobId), out = !!site(j).shippedAt, heats = E.heatsOf(st, j).heats, most = Math.floor(j.len / 100) * 100, none = !out && f.why === '本数ちがい', mid2 = j.steps.findIndex(s => s.machineId === f.mid) > 0, rest = mid2 ? (f.rest ?? 'part') : f.rest === 'part' ? 'keep' : (f.rest ?? 'keep'); // 曲げなら、切った物が残っているのが普通
  const value = { jobId: f.jobId, mid: f.mid, n: readNum(f.n), why: f.why, at: out ? 'site' : f.at, ours: f.ours, fee: f.fee, heat: f.heat, to: none ? rest : f.to, len: readNum(f.len), plc: !!app.plc };
  const done = out ? E.siteLeft(st, j) : E.stepOf(j, mc(f.mid)).done, step = d => change({ n: String(Math.min(done, Math.max(1, Math.round(value.n || 0) + d))) }); // 手袋でも押しやすい、−1と＋1
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.addDefect(c, value), out ? `現場で見つかった不良${f.n}本を記録しました` : `不良${f.n}本を記録し、作り直しに足しました`);
    if (er) setEr(er); else closeDlg('defect');
  };
  let see = null;
  if (!out) try {
    const c = structuredClone(st);
    E.addDefect(c, { ...value, why: value.why || '寸法' });
    // 後ろの加工もずれるので、ほかの現場も見る
    const fa = E.forecast(st), fb = E.forecast(c);
    see = {
      lack: E.shortages(c).find(x => x.jobId === j.id),
      moved: st.sites.filter(s => !s.shippedAt && st.jobs.some(x => x.siteId === s.id)).map(s => ({ s, a: siteEnd(st, s.id, fa), b: siteEnd(c, s.id, fb) })).filter(x => x.b != null && x.a !== x.b && (x.a == null || when(x.a) !== when(x.b))).map(x => ({ ...x, late: x.b > E.readyAt(c, x.s) })),
    };
  } catch {}
  return (
    <Dialog name="defect" aria-labelledby="dfH">
      <form className="dff" noValidate onSubmit={submit}>
        <h2 id="dfH">{first ? '初品の不良を記録する' : '不良を記録する'}</h2>
        {id ? (
          <p><b>{nS(site(j))}</b> {j.part}、絵符 {E.tagNo(j)}{f.at === 'check' ? '' : `（${mc(f.mid).name}）`}</p>
        ) : (
          <label>加工<select value={f.jobId} onChange={e => change(init(e.target.value))}>{[['出荷前', L], ['出荷ずみ（現場で見つかった不良）', S]].map(([k, l]) => l.length > 0 && <optgroup key={k} label={k}>{l.map(x => <option key={x.id} value={x.id}>{E.tagNo(x)} {x.part}（{nS(site(x))}{site(x).shippedAt ? `、${md(site(x).shippedOn)}出荷` : ''}）</option>)}</optgroup>)}</select></label>
        )}
        {!first && (
          <div>
            <label htmlFor="dfN">不良の本数</label>
            <div className="pm">
              <button type="button" aria-label="1本減らす" disabled={!(value.n > 1)} onClick={() => step(-1)}>−1</button>
              <input id="dfN" type="number" inputMode="numeric" min="1" max={done} value={f.n} onChange={e => change({ n: e.target.value })} />
              <button type="button" aria-label="1本増やす" disabled={value.n >= done} onClick={() => step(1)}>＋1</button>
            </div>
          </div>
        )}
        <fieldset>
          <legend>理由</legend>
          <Pick label="理由" items={E.DEFECT.map(x => [x, x])} value={f.why} onPick={why => change({ why })} />
        </fieldset>
        {out && (
          <>
            {j.steps.length > 1 && <label>原因と思う工程（分からなければ、このまま）<select value={f.mid} onChange={e => change({ mid: e.target.value })}>{j.steps.map(s => <option key={s.machineId} value={s.machineId}>{mc(s.machineId).name}</option>)}</select></label>}
            <fieldset>
              <legend>工場の不良ですか</legend>
              <Pick label="工場の不良ですか" items={Object.entries(E.OURS)} value={f.ours} onPick={ours => change({ ours })} />
              <p className="sub">{f.ours === 'no' ? '運び込んだあとの曲がりや、先方の図面のまちがいなど。不良率に入れません。' : f.ours === 'yes' ? '不良率に入れます。' : '分かるまでは工場の不良として、不良率に入れます。'}</p>
            </fieldset>
            <fieldset>
              <legend>費用の負担</legend>
              <Pick label="費用の負担" items={Object.entries(E.FEE)} value={f.fee} onPick={fee => change({ fee })} />
              <p className="sub">どちらも、あとから「不良の記録」で変えられます。費用の負担は、不良率には関係しません。</p>
            </fieldset>
          </>
        )}
        {!first && !out && (
          <fieldset>
            <legend>見つけた所</legend>
            <Pick label="見つけた所" items={['work', 'check'].map(k => [k, E.FOUND[k]])} value={f.at} onPick={at => change({ at, mid: at === 'check' ? init(f.jobId).mid : mid || f.mid })} />
            {!mid && j.steps.length > 1 && <label>見つけた工程<select value={f.mid} onChange={e => change({ mid: e.target.value })}>{j.steps.filter(s => s.done > 0).map(s => <option key={s.machineId} value={s.machineId}>{mc(s.machineId).name}</option>)}</select></label>}
          </fieldset>
        )}
        {none && (
          <fieldset>
            <legend>足りない分の材料</legend>
            <Pick label="足りない分の材料" items={[...(mid2 ? [['part', '切った物が残っている（この工程だけやり直す）']] : []), ['keep', '切っていない材料が残っている'], ['', '何も残っていない']]} value={rest} onPick={rest => change({ rest })} />
            <p className="sub">{rest === 'part' ? '切断は済んでいて、この工程だけが足りないとき。切り直しも、追加の出庫もしません。' : rest ? `${mid2 ? '切断からやり直します。' : ''}追加の出庫はしません。` : '足りない分の材料を、在庫から追加で出します。'}</p>
          </fieldset>
        )}
        {!none && !out && (
          <fieldset>
            <legend>不良になった物</legend>
            <Pick label="不良になった物" items={[['scrap', 'くずにする'], ['cut', '短く切って端材にする']]} value={f.to} onPick={to => change({ to, len: to === 'cut' && !f.len ? String(most >= st.keep ? Math.max(st.keep, Math.floor(most / 200) * 100) : '') : f.len })} />
            {f.to === 'cut' && (most >= st.keep ? <label>端材の長さ（mm、100mm単位）<input type="number" inputMode="numeric" step="100" min={st.keep} max={most} value={f.len} onChange={e => change({ len: e.target.value })} /></label> : <p className="bad">切断長が{num(j.len)}mmなので、端材として残せる長さ（{num(st.keep)}mm以上）が取れません。</p>)}
          </fieldset>
        )}
        <label>ヒート番号（分かれば）{heats.length > 1 ? <select value={f.heat} onChange={e => change({ heat: e.target.value })}><option value="">分からない</option>{heats.map(h => <option key={h}>{h}</option>)}</select> : <input maxLength={20} autoComplete="off" value={f.heat} onChange={e => change({ heat: e.target.value })} />}</label>
        <div aria-live="polite">
          {see && (
            <>
              <b>作り直したときの、終わる見込み</b>
              {see.lack && <p className="bad" style={{ margin: '4px 0' }}>作り直しの材料（{mt(see.lack)}）が{num(see.lack.bars)}本足りません。{nS(site(j))}は、入荷するまで終わる時刻が決まりません。</p>}
              {see.moved.map(x => <p key={x.s.id} className={x.late ? 'bad' : undefined} style={{ margin: '4px 0' }}>{nS(x.s)}　{x.a != null && `${when(x.a)} → `}{when(x.b)}{x.late && '（出荷に遅れます）'}</p>)}
              {!see.lack && !see.moved.length && <p style={{ margin: '4px 0' }}>どの現場も変わりません。</p>}
            </>
          )}
        </div>
        <p className="sub">{out ? '見つけた所は「現場」です。記録だけを残します。出荷の記録・納品書・請求書・在庫は変わりません。作り直して届けるところは、このデモでは扱いません。' : '納品書と請求書の本数は変わりません。'}</p>
        <div className="dfoot"><Err>{er}</Err><div className="row"><button className="go">記録する</button><button type="button" onClick={() => closeDlg('defect')}>やめる</button></div></div>
      </form>
    </Dialog>
  );
}

// 再発を防ぐ対策を書く小窓。同じ理由・同じ機械の、対策のない不良にもまとめて付けられる
export function FixDialog({ id }) {
  const { st } = useApp(), x = E.byId(st.defects, id), old = x?.fix, [er, setEr] = useState('');
  const [f, setF] = useState(() => ({ m4: '', cause: '', what: '', who: '', due: E.addDays(st.date, 7), done: '', all: false, ...old }));
  if (!x) return null;
  const change = p => { setEr(''); setF({ ...f, ...p }); }, name = `${mc(x.mid).name}の「${x.why}」`;
  const mates = E.fixMates(st, id), same = old?.done ? [] : E.fixSame(st, id).filter(y => !mates.includes(y));
  const save = (fix, msg) => { const e = tryDo(c => E.setFix(c, [id, ...(fix && f.all ? same.map(y => y.id) : [])], fix), msg); if (e) setEr(e); else closeDlg('fix'); };
  return (
    <Dialog name="fix" aria-labelledby="fxH">
      <form className="fxf" noValidate onSubmit={e => { e.preventDefault(); save(f, f.done && !old?.done ? '対策を済みにしました' : '対策を記録しました'); }}>
        <h2 id="fxH">{old ? '対策を直す' : '対策を書く'}</h2>
        <p><b>{name} {num(x.n)}本</b>、{md(x.d)}{mates.length > 1 && <><br />同じ対策を付けた{num(mates.length)}件を、まとめて直します。</>}</p>
        <fieldset>
          <legend>原因は、どこにありましたか</legend>
          <Pick label="原因" items={E.M4.map(k => [k, k])} value={f.m4} onPick={m4 => change({ m4 })} />
          <p className="sub">人＝思い違い・慣れ、機械＝調子・設定、材料＝材料そのもの、方法＝手順・図面・決まりごと</p>
          <label>どんな原因か（分かれば）<textarea rows={2} maxLength={60} value={f.cause} onChange={e => change({ cause: e.target.value })} /></label>
        </fieldset>
        <label>対策（次から何を変えるか）<textarea rows={2} maxLength={100} value={f.what} onChange={e => change({ what: e.target.value })} /></label>
        <div className="hrs">
          <label>担当<input maxLength={20} autoComplete="off" list="fxOps" value={f.who} onChange={e => change({ who: e.target.value })} /></label>
          <label>期限<input type="date" value={f.due} onChange={e => change({ due: e.target.value })} /></label>
        </div>
        <datalist id="fxOps">{st.ops.map(o => <option key={o} value={o} />)}</datalist>
        <div>
          <label className="ck2"><input type="checkbox" checked={!!f.done} onChange={e => change({ done: e.target.checked ? st.date : '' })} /><span>対策が済んだ</span></label>
          {f.done && <label>済んだ日<input type="date" max={st.date} value={f.done} onChange={e => e.target.value && change({ done: e.target.value })} /></label>}
          {same.length > 0 && <label className="ck2"><input type="checkbox" checked={f.all} onChange={e => change({ all: e.target.checked })} /><span>{name}で、対策のないほかの{num(same.length)}件にも付ける</span></label>}
        </div>
        <Err>{er}</Err>
        <div className="row"><button className="go">記録する</button><button type="button" onClick={() => closeDlg('fix')}>やめる</button>{old && <button type="button" onClick={() => save(null, mates.length > 1 ? `${num(mates.length)}件から対策を消しました` : '対策を消しました')}>{mates.length > 1 ? `対策を消す（${num(mates.length)}件とも）` : '対策を消す'}</button>}</div>
      </form>
    </Dialog>
  );
}
