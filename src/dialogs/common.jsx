// 確認・書類・翌日・通信断・係数の小窓
import { useRef, useEffect, useState } from 'react';
import { printNow, go } from '../actions.js';
import { E } from '../lib/engine.js';
import { EMB } from '../lib/env.js';
import { siteJobs, nS, mc } from '../lib/factory.js';
import { today, md, hm, clk, mins, num } from '../lib/format.js';
import { Paper } from '../papers/papers.jsx';
import { lostName, lostOk } from '../plc.js';
import { closeDlg, useApp, app, commit } from '../store.js';
import { Dialog } from '../ui/Dialog.jsx';
import { Err, Pick } from '../ui/bits.jsx';

export function AskDialog({ text: [title, body, yes, danger], run }) {
  return (
    <Dialog name="ask" id="askD" role="alertdialog" aria-labelledby="askH" aria-describedby="askB">
      <h2 id="askH">{title}</h2>
      <p id="askB">{body}</p>
      <div className="row"><button className={danger ? 'del' : 'go'} onClick={() => { closeDlg('ask'); run(); }}>{yes}</button><button data-focus onClick={() => closeDlg('ask')}>やめる</button></div>
    </Dialog>
  );
}

// 書類を画面で見せる。ここから印刷もできる
export function PaperDialog() {
  const { st, tour, paper } = useApp(), box = useRef(null);
  const done = paper.shipped ? `✓ ${E.byId(st.sites, paper.id).name}を出荷しました。納品書ができました。` : '';
  const why = EMB ? 'この表示では印刷できません。パソコンに保存したタバネを開くと印刷できます。' : tour ? '体験中は、印刷せずに画面で見せています。' : '';
  useEffect(() => { box.current.parentElement.scrollTop = 0; }, []);
  return (
    <Dialog name="paper" id="noteD" className="wide" aria-label="印刷する書類">
      {(done || why) && <p className="sub">{done + why}</p>}
      <div id="noteB" className="nt" ref={box}><Paper {...paper} /></div>
      <p className="row">{!EMB && !tour && <button onClick={() => printNow(paper)}>印刷する</button>}<button onClick={() => closeDlg('paper')}>閉じる</button></p>
    </Dialog>
  );
}

// 1日を締める前に、残っているものを知らせる
export function NextDayDialog() {
  const { st } = useApp(), next = E.addDays(st.date, 1), [date, setDate] = useState(() => { const t = today(); return t > next ? t : E.nextWorkDay(st); }), [er, setEr] = useState('');
  const h = E.hoursOf(st, date || next), left = st.jobs.filter(j => !E.jobDone(j)).length, late = st.sites.filter(s => !s.shippedAt && s.date <= st.date && siteJobs(st, s.id).length), stop = st.machines.filter(m => m.stop);
  const run = () => {
    const c = structuredClone(st);
    try { E.nextDay(c, date); } catch (x) { return setEr(x.message); }
    app.rday = '';
    closeDlg('nextDay');
    go('board'); // 知らせを移った先で見せるため、先に移る
    commit(c, `${md(c.date)}の${hm(c.now)}になりました`);
  };
  return (
    <Dialog name="nextDay" aria-labelledby="ndH">
      <h2 id="ndH">1日を締めて、次の日に進みます</h2>
      {late.length > 0 && <p className="bad">今日までの出荷がまだです：{late.map(nS).join('、')}</p>}
      <p>{left ? `残っている加工${left}件は、次の日に続きから始まります。` : '残っている加工はありません。'}{st.orders.length > 0 && `発注中の${st.orders.length}件も引き継ぎます。`}{stop.length > 0 && `${stop.map(m => m.name).join('、')}は止まったままです。`}</p>
      {er && <Err>{er}</Err>}
      <label style={{ maxWidth: 240 }}>進む日<input type="date" min={next} value={date} onChange={e => { setEr(''); setDate(e.target.value); }} /></label>
      <p className="sub" style={{ marginTop: 8 }}>休みの日をとばすときは、日付を変えてください。{h.off ? 'この日は休みです。進むと' : hm(h.open)}から始まります。</p>
      <div className="row"><button className="go" onClick={run}>この日に進む</button><button onClick={() => closeDlg('nextDay')}>やめる</button></div>
    </Dialog>
  );
}

export function LostDialog() {
  const { lost } = useApp(), keys = Object.keys(lost);
  return (
    <Dialog name="lost" role="alertdialog" aria-labelledby="lostH" aria-describedby="lostB">
      <h2 id="lostH" className="bad">{lost.gw ? '中継プログラムとの通信が切れました' : `${keys.length > 1 ? keys.length + '台の' : lostName(keys[0]) + 'の'}PLCと通信できません`}</h2>
      <div id="lostB">
        <ul>{keys.map(k => <li key={k}><b>{lostName(k)}</b>{mc(k)?.maker && `（${mc(k).maker}）`}：{clk(lost[k])}から</li>)}</ul>
        <p>{lost.gw ? 'start-plc.bat の黒い画面が閉じていないか確かめてください。この間は、通知先にも送れません。' : 'PLCの電源とLANケーブルを確かめてください。'}本数は止まったままになり、通信が戻ると追いつきます。</p>
      </div>
      <button className="go" onClick={lostOk}>確認した</button>
    </Dialog>
  );
}

// 担当できるかどうかと、係数
export function SkillDialog({ m, o }) {
  const { st } = useApp(), x = mc(m), r = E.measured(st, m, o), [can, setCan] = useState(() => !!E.canDo(st, o, m)), [k, setRaw] = useState(() => E.coef(st, o, m));
  const setK = v => setRaw(Math.min(3, Math.max(0.5, Math.round(v * 100) / 100))), t = n => mins(n * x.sec * 100);
  const save = () => {
    const c = structuredClone(st);
    E.setSkill(c, o, m, { can, k });
    closeDlg('skill');
    commit(c, `${o}さんの${x.name}を保存しました`);
  };
  return (
    <Dialog name="skill" aria-labelledby="kH">
      <h2 id="kH">{o}さんの{x.name}</h2>
      <Pick label="担当できるか" items={[[true, 'できる'], [false, '担当外']]} value={can} onPick={setCan} />
      {can && <div>
        <div className="row" style={{ flexWrap: 'nowrap' }}><button onClick={() => setK(k - 0.05)} aria-label="係数を下げる">−</button><input type="range" min="0.5" max="3" step="0.01" value={k} onChange={e => setK(+e.target.value)} aria-label="係数" /><button onClick={() => setK(k + 0.05)} aria-label="係数を上げる">＋</button><b style={{ fontSize: 26, minWidth: 64 }}>{k.toFixed(2)}</b></div>
        <p style={{ marginTop: 10 }} aria-live="polite">{Math.abs(k - 1) < 0.005 ? `標準どおり、100本を${t(1)}で加工します。` : `標準なら${t(1)}の100本に、${t(k)}かかります。`}</p>
        <p className="sub row">{r.k != null ? <><span>実績は {r.k.toFixed(2)}（{num(r.act / 3600, 1)}時間分）</span>{Math.abs(r.k - k) >= 0.005 && <button onClick={() => setK(r.k)}>実績に合わせる</button>}</> : '実績は、30分ほど加工すると出ます。'}</p>
      </div>}
      <div className="row"><button className="go" onClick={save}>保存する</button><button onClick={() => closeDlg('skill')}>やめる</button></div>
    </Dialog>
  );
}
