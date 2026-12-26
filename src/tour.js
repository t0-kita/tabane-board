// 体験。どこまで進んだかは、いまの状態から決める（元に戻しても、順番を変えても食い違わない）。
// 返す形：n 番目／of 個中、v 開く画面、q 枠を付けるボタン（data-tour）、t 見出し、s 説明、g 積み込みの小窓に出す案内
import { go } from './actions.js';
import { E } from './lib/engine.js';
import { siteJobs, nS, mc, machineId, mt, matKey } from './lib/factory.js';
import { hm, md, num, mins, today } from './lib/format.js';
import { app, saveSt, closeDlg, emit, set, toast } from './store.js';

export const SITE = 's1'; // 続きで出荷する現場（見本の、一番早い出荷）
const jobsDone = st => siteJobs(st, SITE).every(j => E.jobDone(j));
export const tourEnd = () => Math.max(...Object.entries(E.forecast(app.st)).filter(([id]) => E.byId(app.st.jobs, id)?.siteId === SITE).map(x => x[1]));

// 体験の裏でしていた計算
const BEHIND = '裏では、機械の速さ・段取り替え・担当者の掛け持ち・工場の休み・材料の届く日から加工が終わる時刻を見込み、出荷の時刻と比べています。';
function tourNext() {
  const { st } = app, s = E.byId(st.sites, SITE), n = s && nS(s);
  if (!s || s.shippedAt) return { n: 9, of: 3, trace: s && siteJobs(st, SITE).map(j => j.id), ok: s && ['トラックを決めた', '荷物を確かめて積んだ', '時間どおりに出荷', '納品書ができた'], t: s ? `${n}へ、${hm(s.due)}の約束に間に合う出荷ができました` : '体験はここまでです', s: '納品書もできています。機械の停止から出荷まで、同じデータでつながっていました。「この束をたどる」で、納めた束の材料と、加工のときの出来事もたどれます。' };
  if (!E.runsOf(st, SITE).length) return { n: 1, of: 3, v: 'cars', q: '[data-tour=runAuto]', t: 'どのトラックで運ぶかを決めます', s: '荷物の重さと荷台の広さから、載るトラックはもう計算されています。「おすすめで配車する」を押してください。' };
  if (!jobsDone(st)) return { n: 2, of: 3, run: true, t: `${n}の加工が終わるのを待ちます`, s: `${hm(tourEnd())}に終わる見込みです。体験なので、時計を進めて待ち時間を飛ばします。` };
  const l = E.loadState(st, s), open = app.dlg.load?.id === SITE;
  return {
    n: 3, of: 3, v: 'load', t: '絵符（荷札）を確かめながら、トラックに積みます', s: '違う現場の荷物を積む間違いを防ぐためです。枠の付いたボタンを押してください。',
    q: !open ? `#v-load [data-tour="loadO-${SITE}"]` : l.done ? '[data-tour=ship]' : `[data-tour="loadOne-${l.rest[0]?.tag}"]`,
    g: l.done ? '全部そろいました。枠の付いたボタンで出荷すると、納品書ができます。' : `本当は、束に付けた絵符のQRコードを読み取り機で読みます。体験では、枠の付いたボタンを順に押してください（あと${l.rest.length}束）。`,
  };
}
// 体験の始めより遅れが増えたときの理由。材料が届いた時に調べた結果（E.laterBy）を文にする
function laterTxt(late) {
  const { by, late: first } = app.tour;
  if (!by || late !== by.late || late <= first) return '';
  const { st } = app, j = E.byId(st.jobs, by.job), site = id => nS(E.byId(st.sites, id));
  const n = by.from ? `${site(by.site)}の遅れが${mins(by.from)}から${mins(by.to)}に増えました。` : `${site(by.site)}が${mins(by.to)}遅れるようになりました。`;
  const got = `材料が届いたので、待っていた${site(j.siteId)}の加工（D${j.dia}）${by.more ? 'など' : ''}が予定に入り`;
  return by.op ? `${got}ました。${mc(by.m).name}と${mc(by.m2).name}は同じ${by.op}さんが受け持つため、${n}` : `${got}、${n}`;
}
export function tourAt() {
  const { st, view } = app, sh = E.stockRows(st).filter(r => r.short), un = sh.find(r => r.short > r.ordered), late = E.lateness(st).late;
  if (mc('b1')?.stop)
    return view === 'machine' && machineId() === 'b1'
      ? { n: 1, v: 'machine', q: '[data-tour=resume]', t: '曲げ機の修理が終わったら、加工を再開します', s: '修理が終わったことにして、「加工を再開する」を押してください。' }
      : { n: 1, v: 'board', q: '#v-board .todo [data-tour="goM-b1"]', t: '鉄筋を曲げる機械が止まっています', s: '「機械を見る」を押してください。' };
  if (un) return { n: 2, v: 'buy', q: `[data-tour="order-${matKey(un)}"]`, t: `材料の鉄筋（${mt(un)}）が${num(un.short - un.ordered)}本足りません`, s: 'D19は太さ、SD345は強さの種類です。必要な本数はもう計算されています。枠の付いた「これだけ発注」を押してください。' };
  if (sh.length) {
    const o = st.orders.find(o => matKey(o) === matKey(sh[0]));
    return { n: 2, v: 'buy', q: `[data-tour="arrive-${o?.id}"]`, t: `${mt(sh[0])}が届くと、止まっていた加工を始められます`, s: '体験なので、今日届いたことにします。枠の付いた「届いた」を押してください。' };
  }
  if (app.tour.on) return tourNext();
  const why = laterTxt(late);
  if (late) return { n: 3, v: 'board', q: '#v-board [data-tour=replan]', t: `このままだと、出荷に${mins(late)}遅れます`, s: why ? `${why}「順番を組み直す」を押して、取り戻しましょう。` : '機械と材料がそろったので、終わる時刻を計算し直しました。まだ始めていない加工の順番を変えれば、間に合うかもしれません。「順番を組み直す」を押してください。' };
  return { n: 4, v: 'board', ok: ['機械を再開', '材料を入庫', '出荷に間に合う'], t: 'すべての現場が、出荷に間に合うようになりました', s: `「出荷に間に合うか」の赤い部分が消えました。${app.tour.set ? `段取り替えの時間は、約${mins(Math.abs(app.tour.set) * 60)}${app.tour.set < 0 ? '減りました' : '増えましたが、それも計算に入れています'}。` : ''}${BEHIND}` };
}

export const tourAct = {
  // 見本に差し替えて始める。元のデータは預かり、終わったら戻す
  start: () => {
    if (app.plc) return;
    const was = app.st, keep = app.fresh ? null : was;
    app.tour = { keep, speed: app.speed };
    Object.assign(app, { fresh: false, st: E.sample(today()), undo: null, speed: 0, machine: 'a1', toast: null, stuck: null });
    saveSt();
    closeDlg('intro');
    go('board');
    app.tour.late = E.lateness(app.st).late; // 始めの遅れ。途中で増えたら、その理由を案内に出す
    emit();
    // 初めての人は、もともと見本を見ているので、時計の表示が変わるときだけ知らせる
    if (keep) toast(`見本の工場に切り替えました。時計も見本の時刻（${hm(app.st.now)}）です。体験が終わると、元のデータに戻ります`, false);
    else if (hm(was.now) !== hm(app.st.now) || was.date !== app.st.date) toast(`見本の時計を、始まりの時刻（${hm(app.st.now)}）に戻しました`, false);
  },
  more: () => {
    app.tour.on = true;
    set({ planDate: app.st.date, undo: null, toast: null });
    go('cars');
  },
  // 待ち時間を飛ばす。1分ずつ進め、終わったところで止める
  run: () => {
    const c = structuredClone(app.st);
    for (let i = 0; i < 1440 && !jobsDone(c); i++) E.advance(c, 60);
    Object.assign(app, { st: c, undo: null });
    saveSt();
    if (jobsDone(c)) go('load'); // 知らせを移った先で見せるため、先に移る
    toast(jobsDone(c) ? `時間が進み、${hm(c.now)}になりました。加工は終わっています` : '加工がまだ終わりません。機械の状況を確かめてください', false);
  },
  end: view => {
    const { keep, speed } = app.tour;
    Object.assign(app, { tour: null, speed, undo: null });
    if (view) go(view); // 知らせを移った先で見せるため、先に移る
    if (keep) {
      app.st = keep;
      app.stuck = null;
      toast(`体験を終わり、元のデータと時計（${md(keep.date)} ${hm(keep.now)}）に戻しました`, false);
    } else if (!view) toast(`体験を終わりました。${speed ? '見本の時計が、また動き始めます' : '見本の時計は止まっています'}`, false);
    saveSt();
    emit();
    if (view === 'quote') toast(`${keep ? '元のデータに戻しました。' : ''}日付や本数を変えると、「受けてよいか」がその場で変わります`, false, ['このアプリについて', 'about']);
  },
};
