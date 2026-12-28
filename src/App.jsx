// 画面の全体：上の帯、タブ、いまの画面、下の帯、小窓
import { Component, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { act, go } from './actions.js';
import Signal from './screens/Signal.jsx';
import { SkillDialog, NextDayDialog, PaperDialog, LostDialog, AskDialog } from './dialogs/common.jsx';
import { ArriveDialog, MoveDialog, ScrapDialog, OrderDialog } from './dialogs/material.jsx';
import { DefectDialog, FixDialog } from './dialogs/defect.jsx';
import { TraceDialog } from './dialogs/trace.jsx';
import Defect from './screens/Defect.jsx';
import Stops from './screens/Stops.jsx';
import Oee from './screens/Oee.jsx';
import { RunDialog, JobDialog, GroupDialog, EventDialog, IcsDialog } from './dialogs/plan.jsx';
import { SiteDialog, SplitDialog, LoadDialog, BillDialog, BillNgDialog, PayDialog, SellDialog } from './dialogs/ship.jsx';
import About from './help/About.jsx';
import { IntroDialog } from './help/Intro.jsx';
import { WhyDialog } from './help/Why.jsx';
import Word from './help/Word.jsx';
import { E } from './lib/engine.js';
import { md, youbi, hm } from './lib/format.js';
import { tabOf, TABS, TOP, VN } from './nav.js';
import { Paper } from './papers/papers.jsx';
import Backup from './screens/Backup.jsx';
import Bills from './screens/Bills.jsx';
import Board from './screens/Board.jsx';
import Buy from './screens/Buy.jsx';
import Calendar from './screens/Calendar.jsx';
import Cost from './screens/Cost.jsx';
import { Flow } from './screens/Flow.jsx';
import Dues, { DueDialog, SendDialog, SkipDialog } from './screens/Dues.jsx';
import Import from './screens/Import.jsx';
import Load from './screens/Load.jsx';
import Log from './screens/Log.jsx';
import Lots from './screens/Lots.jsx';
import Machine from './screens/Machine.jsx';
import Member from './screens/Member.jsx';
import Notes from './screens/Notes.jsx';
import Notify from './screens/Notify.jsx';
import Order from './screens/Order.jsx';
import Party from './screens/Party.jsx';
import Plan from './screens/Plan.jsx';
import Price from './screens/Price.jsx';
import Process from './screens/Process.jsx';
import Quote, { QuoteOkDialog, QuoteNgDialog } from './screens/Quote.jsx';
import Reply, { AgreeDialog, ReplyDialog, ToldDialog } from './screens/Reply.jsx';
import Revise from './screens/Revise.jsx';
import Result from './screens/Result.jsx';
import Stock from './screens/Stock.jsx';
import Tags, { RetagDialog } from './screens/Tags.jsx';
import Truck from './screens/Truck.jsx';
import Yield from './screens/Yield.jsx';
import { useApp, openDlg, set } from './store.js';
import { tourAt, tourAct, tourEnd } from './tour.js';

const SCREENS = { board: Board, quote: Quote, order: Order, import: Import, reply: Reply, revise: Revise, tags: Tags, stock: Stock, buy: Buy, lots: Lots, dues: Dues, log: Log, machine: Machine, defect: Defect, stops: Stops, oee: Oee, plan: Plan, cars: Plan, load: Load, notes: Notes, bills: Bills, result: Result, cost: Cost, yield: Yield, member: Member, process: Process, signal: Signal, truck: Truck, party: Party, price: Price, calendar: Calendar, notify: Notify, backup: Backup, word: Word, about: About };
const DIALOGS = { defect: DefectDialog, fix: FixDialog, trace: TraceDialog, reply: ReplyDialog, agree: AgreeDialog, told: ToldDialog, retag: RetagDialog, site: SiteDialog, split: SplitDialog, load: LoadDialog, bill: BillDialog, billNg: BillNgDialog, pay: PayDialog, skip: SkipDialog, due: DueDialog, send: SendDialog, sell: SellDialog, quoteOk: QuoteOkDialog, quoteNg: QuoteNgDialog, run: RunDialog, job: JobDialog, group: GroupDialog, event: EventDialog, ics: IcsDialog, move: MoveDialog, order: OrderDialog, scrap: ScrapDialog, arrive: ArriveDialog, skill: SkillDialog, nextDay: NextDayDialog, paper: PaperDialog, why: WhyDialog, intro: IntroDialog, lost: LostDialog, ask: AskDialog };

export function App() {
  const { st, view, dlg, plc, saveFailed } = useApp(), busy = plc === 'busy', off = !!plc && plc !== 'wait';
  return <>
    <Header busy={busy} />
    <Tabs />
    {saveFailed && <p id="noSave" className="w bad" role="alert">データを保存できていません。閉じると、変えた内容が消えます。<a href="#backup">バックアップする</a></p>}
    <Tour />
    <Flow />
    <main className="w" inert={busy}>
      {view !== 'word' && view !== 'about' && <button id="why" onClick={() => openDlg('why')}>言葉の説明</button>}
      <Safe key={view}><Screen view={view} /></Safe>
    </main>
    <footer className="w">
      <p className="sub">現場・担当者・機械の速さ・在庫・単価はすべて見本です。{off ? '本数・運転・異常は、PLCから届いた値です。' : '機械からの信号の代わりに、時計に合わせて本数が進みます。'}切断長は中心線での計算値なので、実際の加工には自社の伸び値を使ってください。</p>
      <div className="row" style={{ gap: '12px 28px' }} inert={busy}>
        <Speed />
        <button onClick={() => act.reset()}>全部を見本に戻す</button>
        {!off && <button onClick={() => act.intro()}>はじめての方へ</button>}
      </div>
    </footer>
    <datalist id="cNames">{st.clients.map(p => <option key={p.id} value={p.name} />)}</datalist>
    {Object.entries(dlg).map(([k, p]) => { const D = DIALOGS[k]; return <D key={k} {...p} />; })}
    <Toast />
    <Print />
  </>;
}
export function Screen({ view }) {
  const S = SCREENS[view];
  return <section id={`v-${view}`}><S /></section>;
}
// 1つの画面が計算できなくても、ほかの画面とバックアップは使えるようにする
class Safe extends Component {
  state = { bad: false };
  static getDerivedStateFromError() {
    return { bad: true };
  }
  render() {
    if (!this.state.bad) return this.props.children;
    return <><h1>この画面を表示できませんでした</h1><p>ほかの画面は使えます。データは残っています。<a href="#backup">バックアップする</a></p></>;
  }
}

const Badge = ({ n, label }) => n > 0 && <i className="bdg" role="img" aria-label={`${label} ${n}`}>{n}</i>;

function Header({ busy }) {
  const { st, tour } = useApp();
  return (
    <header><div className="w">
      <div className="br">
        <svg viewBox="0 0 44 44" aria-hidden="true"><g stroke="#fff" strokeWidth="4" strokeLinecap="round"><path d="M3 9H41M3 17H41M3 25H41" /></g><path d="M18 5V29" stroke="#8fa4ff" strokeWidth="4" /><path d="M18 27L10 33V43H34V33L26 27Z" fill="#ffd64f" /><circle cx="22" cy="33" r="2" fill="#20306e" /></svg>
        <div><b>タバネ</b><span className="tgl">鉄筋加工場の見積〜請求管理デモ</span></div>
      </div>
      <a className="ab" href="#about">このアプリについて</a>
      <PlcState />
      <span className="clock" id="clock">{tour && <i className="tnow">体験中</i>}{md(st.date)}（{youbi(st.date)}）{hm(st.now)}{st.hours.off ? ' 休み' : st.now >= st.hours.close ? ' 終業' : ''}</span>
      <button className="nd" inert={busy} onClick={() => act.nextDay()}>翌日に進む</button>
    </div></header>
  );
}
function PlcState() {
  const { st, plc } = useApp(), lost = st.machines.filter(m => m.status === 'lost').length, n = st.machines.filter(m => m.kind !== 'hand' && !m.gone).length;
  if (!plc || plc === 'wait') return null;
  return <span id="plc" className={plc === 'ok' && !lost ? '' : 'ng'}>{plc === 'busy' ? '別の画面で使用中（ここでは操作できません）' : plc === 'down' ? 'PLC通信断' : lost ? `PLC ${n - lost}/${n}台 接続` : `PLC ${n}台 接続中`}</span>;
}
function Tabs() {
  const { st, view, plc } = useApp(), tab = tabOf(view), list = (TABS[tab] || []).filter(x => x[0] !== 'notify' || plc);
  const short = E.stockRows(st).filter(r => r.short > r.ordered).length, noCar = st.trucks.length ? E.undispatched(st, st.date).length : 0;
  const top = { stock: [short, '足りない材料'], machine: [st.machines.filter(m => m.stop || m.status === 'lost').length, '止まっている機械'], cars: [noCar, '配車が決まっていない現場'] }, sub = { buy: short, cars: noCar };
  return <>
    <nav aria-label="画面"><div className="w">{TOP.map(([v, t]) => <a key={v} href={`#${v}`} className={v === 'word' ? 'set' : undefined} aria-current={v === tab ? 'page' : undefined}>{t}{top[v] && <Badge n={top[v][0]} label={top[v][1]} />}</a>)}</div></nav>
    {list.length > 0 && <nav id="sub" className="w" aria-label="この画面の中の仕事">{list.map(([v, t]) => <a key={v} href={`#${v}`} aria-current={v === view ? 'page' : undefined}>{t}<Badge n={sub[v]} label="対応が必要" /></a>)}</nav>}
  </>;
}
function Speed() {
  const { speed, pcTime } = useApp();
  if (pcTime) return <span>時計は、このパソコンの時刻です。</span>;
  return <><div className="seg" role="group" aria-label="見本の時計の速さ"><span className="sl">見本の時計</span>{[[0, '一時停止'], [10, '10倍'], [60, '60倍']].map(([v, t]) => <button key={v} aria-pressed={v === speed} onClick={() => set({ speed: v })}>{t}</button>)}</div><button onClick={() => act.rewind()}>時間だけ最初に戻す</button></>;
}
function Toast() {
  const { toast: t } = useApp();
  const press = f => () => { if (Date.now() - t.at > 500) f(); }; // 出た直後は受け付けない。画面の下のボタンを二度押ししたときに、元に戻してしまわないように
  return (
    <div id="toast" role="status" hidden={!t} className={t?.tone}>
      {t && <><span>{t.msg}</span>{t.next && <button onClick={press(() => go(t.next[1]))}>{t.next[0]}</button>}{t.canUndo && <button onClick={press(() => act.undo())}>元に戻す</button>}<button className="x" onClick={() => set({ toast: null })} aria-label="知らせを閉じる">✕</button></>}
    </div>
  );
}

// 体験の案内。次に押すボタンに枠を付け、見える所まで動かす
function Tour() {
  const { tour, view } = useApp(), x = tour && tourAt(), end = !!x && (x.n === 4 || x.n === 9), here = !!x && (end || !!x.run || view === x.v), step = x && [x.n, x.v, x.q, view].join();
  useEffect(() => {
    if (!step) return;
    // 画面と表の組み立てが終わってから合わせる
    const t = setTimeout(() => {
      const el = here && x.q && document.querySelector(x.q);
      if (!el) {
        if (!end && !x.run) return;
        scrollTo(0, 0);
        // 一番先にすることのボタンが下の知らせに隠れるときは、その分だけ送る。上の案内が隠れないところまで
        const b = document.querySelector('#v-board .todo button, #v-board .todo a'), n = document.getElementById('toast');
        if (b && n.offsetHeight) scrollBy(0, Math.max(0, Math.min(document.getElementById('tour').offsetTop, b.getBoundingClientRect().bottom + 12 - n.getBoundingClientRect().top)));
        return;
      }
      el.scrollIntoView({ block: 'center' }); // 横に動く表や小窓の中でも、見える所まで出す
      if (el.closest('dialog')) return;
      // 案内の帯の下に、画面の見出しも見えるようにする。両方は入らないときは、ボタンが下の知らせに隠れないところまで
      const h = document.querySelector('main h1'), bar = document.getElementById('tour').offsetHeight, note = document.getElementById('toast').offsetHeight;
      if (h) scrollBy(0, Math.max(h.getBoundingClientRect().top - bar - 12, el.getBoundingClientRect().bottom + 36 + note - innerHeight));
    }, 30);
    return () => clearTimeout(t);
  }, [step]);
  if (!x) return null;
  return <>
    {x.q && <style>{`${x.q}{outline:4px solid var(--tag);outline-offset:3px;box-shadow:0 0 0 9px var(--tagink)}`}</style>}
    <div id="tour" role="region" aria-label="体験の案内" aria-live="polite"><div className="w">
      <p><b>{!end && `${tour.on && x.of ? '続き ' : ''}${x.n}/3　`}{x.t}</b>{here ? x.s : '次の画面へ進んでください。'}</p>
      {x.ok && <ul className="tdone" aria-label="できたこと">{x.ok.map(t => <li key={t}>{t}</li>)}</ul>}
      <div className="row">
        {end && <><button className="go" onClick={() => tourAct.end('quote')}>見積で「受けてよいか」を試す</button><button onClick={() => tourAct.end('about')}>このアプリについて</button></>}
        {x.trace && <button onClick={() => openDlg('trace', { jobs: x.trace })}>この束をたどる</button>}
        {x.n === 4 && <button onClick={() => tourAct.more()}>続き：トラックで送り出す</button>}
        {x.run && <button className="go" onClick={() => tourAct.run()}>{hm(tourEnd())}まで時計を進める</button>}
        {!here && <button className="go" onClick={() => go(x.v)}>次へ：{VN[x.v]}</button>}
        <button onClick={() => tourAct.end()}>{end ? '体験を終わる' : '体験をやめる'}</button>
      </div>
    </div></div>
  </>;
}

// 紙に出す中身。印刷のときだけ見える（styles.css の @media print）
function Print() {
  const { print } = useApp(), tags = print?.kind === 'tags', [c, r] = print?.size?.split(',') || [];
  return createPortal(<div id="print" className={tags ? 'tags' : 'nt'} style={tags ? { '--c': c, '--r': r } : undefined}>{print && <Paper {...print} />}</div>, document.body);
}
