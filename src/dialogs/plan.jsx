// 配車・加工の日と機械・点検などの予定
import { Fragment, useState, useMemo } from 'react';
import { act } from '../actions.js';
import { E } from '../lib/engine.js';
import { planDay, siteJobs, nS, issue, mc, site, spec, lastFinish } from '../lib/factory.js';
import { saveFile } from '../lib/files.js';
import { timeValue, readTime, dayName, hm, num, dueTxt, dayDiff, md, mins, today, when } from '../lib/format.js';
import { KindBoxes } from '../screens/Calendar.jsx';
import { useApp, app, tryDo, closeDlg, set, saveSt, toast } from '../store.js';
import { Details } from '../ui/Details.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Gauge, Err } from '../ui/bits.jsx';

const later = { marginTop: 12 };

export function RunDialog({ id, site }) {
  const { st } = useApp(), run = id && E.byId(st.runs, id), first = site && E.byId(st.sites, site), day = planDay();
  const [f, setF] = useState(() => {
    if (run) return { sites: run.sites, truck: run.truck, a: timeValue(run.t), b: timeValue(run.back), driver: run.driver, gap: run.back - run.t };
    const a = first.date < st.date ? Math.min(E.DAY - 1200, Math.ceil(st.now / 600) * 600) : first.due, b = Math.min(E.DAY - 60, a + 7200);
    return { sites: [site], truck: E.haulFor(st, first)?.truck.id || st.trucks[0].id, a: timeValue(a), b: timeValue(b), driver: '', gap: b - a };
  });
  const [er, setEr] = useState(''), fc = useMemo(() => E.forecast(app.st), []), on = f.sites;
  const [list] = useState(() => st.sites.filter(s => on.includes(s.id) || (!s.shippedAt && E.dayOf(st, s) === day && siteJobs(st, s.id).length)).sort((x, y) => x.due - y.due).map(s => s.id));
  const change = p => { setEr(''); setF({ ...f, ...p }); };
  const value = () => ({ date: day, sites: list.filter(x => on.includes(x)), truck: f.truck, t: readTime(f.a), back: readTime(f.b), driver: f.driver });
  // 出発を動かしたら、戻りも同じだけ動かす
  const setA = v => { const t = E.parseTime(v); change(t != null && f.gap ? { a: v, b: timeValue(Math.min(E.DAY - 60, t + f.gap)) } : { a: v }); };
  const setB = v => { const a = E.parseTime(f.a), b = E.parseTime(v); change(a != null && b > a ? { b: v, gap: b - a } : { b: v }); };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.setRun(c, id || '', value()), id ? '便を変えました' : '便を作りました');
    setEr(er);
    if (!er) closeDlg('run');
  };
  // 入れている途中の内容で、積み具合と直すところをその場で出す
  let x = null;
  const c = structuredClone(st);
  try { x = E.runCheck(c, E.setRun(c, id || '', value()), fc); } catch {}
  return (
    <Dialog name="run" aria-labelledby="runH">
      <form noValidate onSubmit={submit}>
        <h2 id="runH">{dayName(day)}{id ? 'の便を変える' : 'の便を作る'}</h2>
        <fieldset>
          <legend>載せる現場</legend>
          {list.map(i => E.byId(st.sites, i)).filter(Boolean).map(s => {
            const o = E.runsOf(st, s.id).filter(r => r.id !== id);
            return (
              <label key={s.id} className="ck2">
                <input type="checkbox" checked={on.includes(s.id)} disabled={!!s.shippedAt} onChange={e => change({ sites: e.target.checked ? [...on, s.id] : on.filter(y => y !== s.id) })} />
                <span>{nS(s)}<br /><span className="sub">{hm(s.due)} 出荷、{num(E.loadOf(st, s.id).kg)}kg{o.length > 0 && `、${o.map(r => hm(r.t) + '発').join('と')}にも載せる`}{s.shippedAt ? '、出荷済み' : ''}</span></span>
              </label>
            );
          })}
        </fieldset>
        <label>トラック<select value={f.truck} onChange={e => change({ truck: e.target.value })}>{st.trucks.map(t => <option key={t.id} value={t.id}>{t.name}（{num(t.max)}kgまで）</option>)}</select></label>
        <div className="hrs" style={later}><label>出発<input type="time" value={f.a} onChange={e => setA(e.target.value)} /></label><label>戻り<input type="time" value={f.b} onChange={e => setB(e.target.value)} /></label></div>
        <label style={later}>運転する人（決まっていれば）<input maxLength={20} autoComplete="off" value={f.driver} onChange={e => change({ driver: e.target.value })} /></label>
        <div aria-live="polite">{x && <>
          <div className="haul"><Gauge label="重さ" v={x.kg} /><Gauge label="広さ" v={x.area} /></div>
          {x.issues.length ? x.issues.map((i, n) => <p key={n} className="bad" style={{ margin: '6px 0' }}>{issue(i)}</p>) : <p style={{ margin: '6px 0' }}>この便で運べます。</p>}
        </>}</div>
        <Err>{er}</Err>
        <div className="row"><button className="go">保存する</button>{id && <button type="button" onClick={() => act.runDel(id)}>この便を削除する</button>}<button type="button" onClick={() => closeDlg('run')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

const TIGHT = 3600; // 出荷までの余裕がこれより少ない加工は赤くする（秒。仮の値）
// 同じ太さをまとめる案。段取りの回数と時間、出荷までの余裕を、前と後で並べて見せてから決める
export function GroupDialog() {
  const { st } = useApp(), [p, setP] = useState(() => E.groupPlan(app.st)), [er, setEr] = useState('');
  const job = id => E.byId(st.jobs, id), close = () => closeDlg('group');
  const use = () => {
    const er = tryDo(c => E.useGroup(c, p.key), `同じ太さをまとめました。段取りは${mins(p.before.sec)}から${mins(p.after.sec)}になる見込みです`);
    if (!er) return close();
    setEr(er);
    setP(E.groupPlan(app.st));
  };
  if (!p)
    return (
      <Dialog name="group" aria-labelledby="grH">
        <h2 id="grH">まとめ直すところはありません</h2>
        <Err>{er && '進み具合が変わりました。'}</Err>
        <p>いまの順番より段取りが短くなり、出荷にも間に合う並べ方は見つかりませんでした。</p>
        <div className="row"><button onClick={close}>閉じる</button></div>
      </Dialog>
    );
  const line = l => (
    <span className="gq">{l.map((x, i) => <span key={x.id} className={i && x.k === 'dia' ? 'cut' : undefined}>D{job(x.id).dia}{x.mix && <b className="bad"> {job(x.id).g}</b>}</span>)}</span>
  );
  const rows = l => l.map(r => {
    const j = job(r.id), t = x => (x < 0 ? <span className="bad">遅れ {mins(-x)}</span> : <>余裕 {mins(x)}</>);
    return <li key={r.id}><div><b>{nS(site(j))}</b> {j.part}（D{j.dia}）<br />{t(r.was)} → <b className={r.room < TIGHT ? 'bad' : undefined}>{t(r.room)}{r.room >= 0 && r.room < TIGHT && '（1時間未満）'}</b>　<span className="sub" style={{ whiteSpace: 'nowrap' }}>終わる見込み {when(r.a)} → {when(r.b)}</span></div></li>;
  });
  const tight = p.rows.filter(r => r.room < TIGHT).length, N = Math.max(5, tight); // 余裕の少ない順なので、赤い行は必ず見える
  return (
    <Dialog name="group" aria-labelledby="grH">
      <h2 id="grH">同じ太さをまとめると、{p.saved.length > 0 && `${nS(E.byId(st.sites, p.saved[0]))}${p.saved.length > 1 ? `など${p.saved.length}現場` : ''}の遅れがなくなり、`}段取りが{mins(p.before.sec - p.after.sec)}減ります</h2>
      <Err>{er}</Err>
      <dl className="grs">
        <dt>段取りの合計</dt><dd>{mins(p.before.sec)} → <b>{mins(p.after.sec)}</b></dd>
        {['dia', 'shape', 'same'].map(k => <Fragment key={k}><dt>{E.CHANGE[k]}</dt><dd>{p.before[k]}回 → {p.after[k]}回</dd></Fragment>)}
      </dl>
      <p className="sub">空いた時間で、ほかの加工ができます。{p.yen > 0 && `原価の計算では、機械と人の分が約${num(Math.round(p.yen))}円少なくなります（担当者の係数を掛けない、標準の時間で計算。支払う給料などが減るわけではありません）。`}</p>
      <h3>加工の順番</h3>
      {p.machines.map(m => (
        <div key={m.id} className="gm"><b>{mc(m.id).name}</b><div><span className="sub">いま</span>{line(m.before)}</div><div><span className="sub">まとめた後</span>{line(m.after)}</div></div>
      ))}
      <p className="sub">縦の線が太さ替えです。加工する機械は変えません。始めた加工{p.lack ? `と、材料が足りない加工（${p.lack}件）` : ''}は動かしません。寸法だけの違いは数えていないので、替えなしでも、曲げの位置を直す時間がかかることがあります。</p>
      {p.mix > 0 && <p className="bad">同じ太さで鋼種の違う加工が続く所が{p.mix}か所あります。材料の取り違えに注意してください。</p>}
      <h3>出荷までの余裕（いま → まとめた後）</h3>
      {tight > 0 && <p className="bad">余裕が1時間より少ない加工が{tight}件あります。急ぎの割り込みや機械の停止があると、遅れるおそれがあります。</p>}
      <ul className="ll">{rows(p.rows.slice(0, N))}</ul>
      {p.rows.length > N && <Details summary={`ほかの${p.rows.length - N}件も見る`}><ul className="ll">{rows(p.rows.slice(N))}</ul></Details>}
      <p className="sub">余裕は、出荷の準備を始める時刻（便が先に出るなら、その準備の時刻）までの働く時間です。</p>
      <div className="row"><button className="go" onClick={use}>この順にする</button><button onClick={close}>やめる</button></div>
    </Dialog>
  );
}

export function JobDialog({ id }) {
  const { st } = useApp(), j = E.byId(st.jobs, id), names = w => w.map(x => mc(x).name).join('、次に');
  const now = j ? j.steps.map(x => x.machineId).filter(x => mc(x).kind !== 'hand') : [];
  const [f, setF] = useState({ day: j?.day || '', ways: j?.fixed ? now.join() : '', first: false }), [er, setEr] = useState(''), before = useMemo(() => E.forecast(app.st), []);
  if (!j) return null;
  const change = p => { setEr(''); setF({ ...f, ...p }); }, value = { day: f.day, ways: f.ways ? f.ways.split(',') : null, first: f.first };
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.setJob(c, id, value), `${E.tagNo(j)}の日と機械を決めました`);
    setEr(er);
    if (!er) closeDlg('job');
  };
  return (
    <Dialog name="job" aria-labelledby="jobH">
      <form noValidate onSubmit={submit}>
        <h2 id="jobH">加工する日と機械を決める</h2>
        <p><b>{E.tagNo(j)} {j.part}</b>（{nS(site(j))}、{dueTxt(site(j))} 出荷）<br /><span className="sub">{spec(j)}、{num(j.count)}本</span></p>
        <label>加工する日（空なら、おまかせ）<input type="date" min={st.date} value={f.day} onChange={e => change({ day: e.target.value })} /></label>
        <label style={later}>機械<select value={f.ways} onChange={e => change({ ways: e.target.value })}><option value="">おまかせ{j.fixed ? '' : `（今は${names(now)}）`}</option>{E.waysOf(st, j).map(w => <option key={w.join()} value={w.join()}>{names(w)}</option>)}</select></label>
        <label className="ck2" style={{ marginTop: 8 }}><input type="checkbox" checked={f.first} onChange={e => change({ first: e.target.checked })} /><span>待っている加工の中で、一番先にする</span></label>
        <div aria-live="polite"><JobEffect id={id} value={value} before={before} /></div>
        <Err>{er}</Err>
        <div className="row"><button className="go">保存する</button><button type="button" onClick={() => closeDlg('job')}>やめる</button></div>
      </form>
    </Dialog>
  );
}
// 決めた通りに進めたときの、始まりと終わり、ほかの現場への影響
function JobEffect({ id, value, before }) {
  const { st } = app, c = structuredClone(st), segs = [];
  let j;
  try { j = E.setJob(c, id, value); } catch { return null; }
  const fc = E.forecast(c, segs), a = segs.find(x => x.id === id)?.t0, z = fc[id], due = E.readyAt(st, site(j));
  if (z == null || a == null) return <p>材料待ちのため、始まる時刻はまだ分かりません。</p>;
  const hurt = st.sites.filter(s => !s.shippedAt && s.id !== j.siteId).filter(s => { const l = siteJobs(st, s.id), n = lastFinish(l, fc), w = lastFinish(l, before), d = E.readyAt(st, s); return n != null && n > d && (w == null || w <= d); });
  return <>
    <p><b>{when(a)}に始まり、{when(z)}に終わる見込み</b></p>
    {j.day && Math.floor(a / E.DAY) > dayDiff(j.day) && <p className="bad">先に待っている加工があるか、休みのため、{md(j.day)}には始まりません。</p>}
    {z > due && <p className="bad">出荷に{mins(z - due)}遅れます。</p>}
    {hurt.length > 0 && <p className="bad">{hurt.map(nS).join('、')}が、出荷に遅れるようになります。</p>}
  </>;
}

export function EventDialog({ id }) {
  const { st } = useApp(), e = id && E.byId(st.events, id), day = planDay();
  const [f, setF] = useState(() => {
    const a = e ? e.a : Math.min(22 * 3600, day === st.date ? Math.ceil(st.now / 3600) * 3600 : E.hoursOf(st, day).open);
    return { title: e?.title || '', date: e?.date || day, a: timeValue(a), b: timeValue(e ? e.b : a + 3600), target: e?.target || '' };
  });
  const [er, setEr] = useState(''), on = k => ({ value: f[k], onChange: e => { setEr(''); setF({ ...f, [k]: e.target.value }); } });
  const submit = e => {
    e.preventDefault();
    const er = tryDo(c => E.setEvent(c, id || '', { title: f.title, date: f.date, a: readTime(f.a), b: readTime(f.b), target: f.target }), id ? '予定を変えました' : '予定を入れました');
    setEr(er);
    if (er) return;
    set({ planDate: f.date });
    closeDlg('event');
  };
  return (
    <Dialog name="event" aria-labelledby="evH">
      <form noValidate onSubmit={submit}>
        <h2 id="evH">{id ? '予定を変える' : '予定を入れる'}</h2>
        <label>内容<input data-focus maxLength={30} autoComplete="off" placeholder="例 切曲機の点検" {...on('title')} /></label>
        <label style={later}>日付<input type="date" min={st.date} {...on('date')} /></label>
        <div className="hrs" style={later}><label>始まり<input type="time" {...on('a')} /></label><label>終わり<input type="time" {...on('b')} /></label></div>
        <label style={later}>この時間に止める機械<select {...on('target')}><option value="">止めない</option><option value="all">すべての機械</option>{st.machines.filter(m => !m.gone).map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
        <p className="sub">機械を止めると、加工が終わる見込みも変わります。</p>
        <Err>{er}</Err>
        <div className="row"><button className="go">保存する</button>{id && <button type="button" onClick={() => act.evDel(id)}>この予定を削除する</button>}<button type="button" onClick={() => closeDlg('event')}>やめる</button></div>
      </form>
    </Dialog>
  );
}

export function IcsDialog() {
  const { st } = useApp(), [kinds, setKinds] = useState(['ship', 'event', 'arrive']), [er, setEr] = useState('');
  let count;
  try { count = E.makeIcs(structuredClone(st), kinds, new Date()).n + '件の予定が入ります。'; } catch (x) { count = x.message; }
  const submit = e => {
    e.preventDefault();
    let x;
    try { x = E.makeIcs(app.st, kinds, new Date()); } catch (er) { return setEr(er.message); }
    saveSt();
    closeDlg('ics');
    if (saveFile(`タバネの予定_${today()}.ics`, x.text, 'text/calendar')) toast(`${x.n}件の予定をファイルにしました。ダウンロードの中を確かめてください`, false);
  };
  return (
    <Dialog name="ics" aria-labelledby="icsH">
      <form noValidate onSubmit={submit}>
        <h2 id="icsH">カレンダーに入れる</h2>
        <p><a href="#calendar">Teamsの予定表とつなぐ</a>と、自動で入ります。</p>
        <p>つながずに、これからの予定をファイルにして取り込むこともできます。OutlookやGoogleカレンダーで使えます。</p>
        <fieldset><legend>入れる予定</legend><KindBoxes on={kinds} onChange={k => { setEr(''); setKinds(k); }} /></fieldset>
        <p aria-live="polite">{count}</p>
        <Err>{er}</Err>
        <div className="row"><button className="go">ファイルに保存する</button><button type="button" onClick={() => closeDlg('ics')}>やめる</button></div>
        <details>
          <summary>取り込み方</summary>
          <p className="sub">Outlook：予定表の「予定表を追加」から「ファイルからアップロード」を選びます。</p>
          <p className="sub">Googleカレンダー：パソコンで設定を開き、「インポート / エクスポート」を選びます。</p>
          <p className="sub">タバネ専用のカレンダーを作って入れると、あとでまとめて消せます。取り込んだあとの変更は自動では伝わらないので、変わったら入れ直してください。現場と出荷先の名前が入ります。</p>
        </details>
      </form>
    </Dialog>
  );
}
