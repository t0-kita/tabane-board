// ボタンを押したときにすること。データを変えるものは、engine.js の関数を通して commit() する
// 登録の途中の内容。画面を移っても、閉じても残る
import { flushSync } from 'react-dom';
import { ASK, withAsk } from './ask.js';
import { openMove } from './dialogs/material.jsx';
import { E } from './lib/engine.js';
import { SEE } from './lib/env.js';
import { mc, machineId, mt, nextTxt, planDay, setupTxt, stuckKey, stuckTxt, waitStop } from './lib/factory.js';
import { hm, md, mondayOf, mins, num, today } from './lib/format.js';
import { store, DRAFT, PLAN } from './lib/storage.js';
import { app, emit, snapshot, saveSt, toast, commit, set, openDlg, tryToast, closeDlg, tryDo, fail } from './store.js';

export function setDraft(patch) {
  app.draft = { ...app.draft, ...patch };
  store(DRAFT, app.draft);
  emit();
}
export const go = view => { location.hash = '#' + view; };
// 画面を移り、その中の欄まで動かして、すぐ入れられるようにする
export const goTo = (view, id) => {
  go(view);
  setTimeout(() => {
    const el = document.getElementById(id);
    el?.scrollIntoView({ block: 'center' });
    el?.focus({ preventScroll: true });
  }, 100);
};

// いまの状態をそのまま書き換える操作（失敗しないもの）
function change(f, msg, next) {
  snapshot();
  const r = f(app.st);
  saveSt();
  const m = typeof msg === 'function' ? msg(r) : msg;
  if (m) toast(m, true, next);
  else emit();
  return r;
}
// 工程の設定を変える。だめなら理由を返す
export function setProc(ch, msg) {
  try {
    commit(E.setProcess(app.st, ch), msg);
    return '';
  } catch (x) {
    return x.message;
  }
}
export const setProcToast = (ch, msg) => { const er = setProc(ch, msg); if (er) fail(er); };
// PLCにつないでいるときは、機械への指示も残す
function want(id, w) {
  if (!app.plc || mc(id).kind === 'hand') return;
  mc(id).want = w;
  app.undoStop = id;
}
// 作った書類を見せる。スマホ・埋め込み・体験中は、まず画面で見せる
export function showPaper(paper) {
  if (SEE || app.tour) set({ paper, dlg: { ...app.dlg, paper: {} } });
  else printNow(paper);
}
export function printNow(paper) {
  flushSync(() => set({ print: paper }));
  window.print();
}

export const arrived = o => o && `${mt(o)}を${num(o.qty)}本、${E.placeName(app.st, E.lineOf(app.st, o.dia, o.len, o.g).home)}に入庫しました${o.left ? `。残り${num(o.left)}本は${o.due ? `${md(o.due)}に届く予定です` : '届く日が未定です'}` : ''}`;

const plain = {
  // ---- 画面の行き来 ----
  go,
  goM: id => { set({ machine: id, asking: false }); go('machine'); },
  carDay: d => { set({ planDate: d }); go('cars'); },
  closeAll: () => set({ dlg: app.dlg.lost ? { lost: app.dlg.lost } : {} }),
  planMode: v => { set({ planMode: v }); store(PLAN, v); },
  wkDay: d => { set({ planDate: d, planMode: 'day' }); store(PLAN, 'day'); },
  wkGo: n => set({ wkMon: n ? E.addDays(app.wkMon || mondayOf(app.st.date), n) : '' }),

  // ---- 機械 ----
  ask: () => set({ asking: !app.asking }),
  stop: reason => {
    const id = machineId();
    app.asking = false;
    change(st => { E.stop(st, id, reason); want(id, 'stop'); }, `${mc(id).name}を止めました`);
  },
  resume: () => {
    const id = machineId();
    // 途中の加工がなければ、次に何を始められるかも知らせる
    if (mc(id).deny) return fail('機械側で「遠隔の起動を許可」が切れています。機械のそばで安全を確かめ、許可してから再開してください。');
    const m = mc(id), n = m.cur ? null : E.nextUp(app.st, id);
    change(st => { E.resume(st, id); want(id, 'run'); }, `${m.name}を再開しました${m.cur ? '' : `。${nextTxt(n)}`}`, n?.mat?.left ? ['発注を見る', 'buy'] : undefined);
  },
  op: name => { const m = mc(machineId()); change(() => { m.op = name; }, `担当者を${name}さんに変えました`); },
  opSub: (id, name) => change(() => { mc(id).op = name; }, `${mc(id).name}の担当を${name}さんに代えました`),
  first: jobId => change(st => E.moveFirst(st, machineId(), jobId), `${E.byId(app.st.jobs, jobId).part}を先にしました`),
  handAll: () => {
    const id = machineId(), j = E.byId(app.st.jobs, mc(id).cur);
    const n = E.capOf(j, E.stepOf(j, mc(id)));
    change(st => E.report(st, id, n), `${j.part}の${mc(id).name}を${n < j.count ? `${n}本まで` : ''}終わりにしました`);
  },
  // late：遅れている現場（todos.js から）。減らせないと分かったら、ダッシュボードの行を次にすることに替える（app.stuck）。
  // 押す前には調べない。止まった機械を待つ現場でも、ほとんどは組み直しで遅れが減るので、見ただけでは決められない
  replan: late => {
    const r = E.replan(app.st);
    if (!r) {
      app.stuck = { key: stuckKey(app.st, late), at: Date.now() };
      return fail(`遅れがこれより減る順番は見つかりません。${stuckTxt(waitStop(app.st, late), late)}。`);
    }
    if (app.tour) app.tour.set = Math.round((r.setup.after.sec - r.setup.before.sec) / 60); // 体験の最後の文に出す（分）
    // 遅れを減らす代わりに段取り替えが増えることがあるので、必ず一緒に知らせる
    const { t, more } = setupTxt(r.setup);
    commit(r.state, `${r.after ? `遅れを合計${mins(r.before)}から${mins(r.after)}に減らしました` : 'すべて間に合う順番に組み直しました'}${t}`, more ? ['加工の予定を見る', 'plan'] : undefined);
  },

  // ---- 材料 ----
  recvO: () => openMove(),
  orderOther: () => openDlg('order'),
  orderAll: () => change(st => E.orderAll(st), n => `${n}種類を発注中にしました`),
  // 体験中は、全部届いたことにしてすぐ入庫する。押した行は、知らせが出ている間は残す（次の行が上がってきて、二度押しで別の材料を入れないように）
  arrive: id => {
    if (!app.tour) return openDlg('arrive', { id });
    const o = E.byId(app.st.orders, id);
    change(st => E.arrive(st, id), arrived);
    app.tour.by = E.laterBy(app.undo, app.st); // 遅れが増えたら、その理由（体験の案内に出す）
    if (o) app.tour.got = { o, toast: app.toast };
    emit();
  },
  // 体験中は、小窓を出さずにその行の本数で発注する
  orderOne: r => {
    const x = { dia: r.dia, len: r.len, g: r.g, qty: E.askQty(app.st, r) };
    if (!app.tour) return openDlg('order', x);
    tryToast(c => E.order(c, { ...x, vendor: E.offerFor(c, r.dia, r.len, r.g).id }), `${mt(r)}を${num(x.qty)}本、発注中にしました`);
  },
  cancel: id => {
    const po = E.byId(app.st.orders, id)?.po;
    change(st => E.cancelOrder(st, id), po ? `発注を取り消しました。発注書${po}を渡していたら、仕入れ先にも連絡してください` : '発注を取り消しました');
  },
  poNew: vendor => {
    let p;
    if (tryToast(c => { p = E.issuePo(c, vendor); }, `${E.partyOf(app.st, 'vendors', vendor)}への発注書を作りました`)) showPaper({ kind: 'po', no: p.no });
  },
  plDel: id => tryToast(c => E.removePlace(c, id), `${E.placeName(app.st, id)}を削除しました`),

  // ---- 配車・出荷・請求 ----
  runAuto: () => {
    const c = structuredClone(app.st), n = E.autoRuns(c, planDay());
    if (!n) return fail('便を作れませんでした。トラックを登録してください。');
    commit(c, `${n}便を作りました`);
  },
  runDel: id => { if (tryToast(c => E.removeRun(c, id), '便を削除しました')) closeDlg('run'); },
  evDel: id => { if (tryToast(c => E.removeEvent(c, id), '予定を削除しました')) closeDlg('event'); },
  nextDay: () => openDlg('nextDay'),
  loadO: id => openDlg('load', { id }),
  splitO: id => { closeDlg('load'); openDlg('split', { id }); },
  ship: print => {
    const { id } = app.dlg.load, s = E.byId(app.st.sites, id), er = tryDo(c => E.ship(c, id));
    if (er) return openDlg('load', { id, msg: { t: er, bad: true } });
    closeDlg('load');
    toast(`${s.name}を出荷しました`, true, ['請求書を作る', 'bills']);
    if (print) showPaper({ kind: 'note', id, shipped: true });
  },

  quoteBack: id => tryToast(c => E.reopenQuote(c, id), '見積を返事待ちに戻しました'),

  // ---- 設定 ----
  pDel: id => setProcToast({ do: 'remove', id }, `「${mc(id).name}」を削除しました`),
  tkDel: id => tryToast(c => E.removeTruck(c, id), `「${E.byId(app.st.trucks, id).name}」を削除しました`),
  ptDel: (kind, id) => tryToast(c => E.removeParty(c, kind, id), `「${E.partyOf(app.st, kind, id)}」を削除しました`),
  accOk: v => tryToast(c => E.confirmAcc(c, v.id), `${v.name}の口座を、確かめたことにしました`),
  itDel: (id, x) => tryToast(c => E.removeItem(c, id, x.dia, x.len, x.g), `${mt(x)}を削除しました`),
  useAtt: on => change(st => { st.useAtt = on; E.syncHours(st); }, on ? '働く時間を勤怠に合わせました' : 'ふだんの時間に戻しました'),
  ovX: () => change(st => E.setOver(st, null), '今日の終業を元に戻しました'),
  kAdopt: () => {
    const c = structuredClone(app.st), n = E.adoptCoef(c);
    if (!n) return toast('変わる係数はありません', false);
    commit(c, `${n}件の係数を実績に合わせました`);
  },

  // ---- 体験・全体 ----
  intro: () => { if (!app.tour) openDlg('intro'); },
  reset: () => commit(E.sample(today()), '全部を見本に戻しました'),
  rewind: () => {
    let st;
    try {
      st = E.rewind(app.st);
    } catch (x) {
      return fail(x.message);
    }
    commit(st, `時間を${md(st.date)} ${hm(st.now)}に戻しました`);
  },
  undo: () => {
    if (app.undo) {
      app.st = app.undo;
      app.undo = null;
      app.stuck = null;
      for (const m of app.st.machines) m.want = app.plc && m.id === app.undoStop ? (m.stop ? 'stop' : 'run') : undefined;
      saveSt();
    }
    // 見せている書類は、元に戻すとなくなっていることがある
    const { paper, ...dlg } = app.dlg;
    set({ toast: null, print: null, dlg });
  },
};
export const act = Object.fromEntries(Object.entries(plain).map(([k, f]) => [k, ASK[k] ? withAsk(k, f) : f]));
