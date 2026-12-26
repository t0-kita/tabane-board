// アプリの状態の置き場。工場のデータは st、それ以外は画面の状態。
// 計算（engine.js）は時計が進むたびに st を直接書き換えるので、中身の比較ではなく「版の番号」で変化を知らせる。
import { useSyncExternalStore } from 'react';
import { E } from './lib/engine.js';
import { today } from './lib/format.js';
import { load, KEY, PLAN, store } from './lib/storage.js';

const listeners = new Set();
let version = 0;

// 古いデータや壊れたデータで計算が止まるときも、必ず起動する。読めないデータは消さずに残す
function boot() {
  let st = load(KEY, null);
  const fresh = !st;
  try {
    if (!st || st.v !== 1) throw 0;
    st.date ||= today();
    E.upgrade(st);
    E.forecast(st);
    E.stockRows(st);
    return { st, fresh, broken: false };
  } catch {
    let broken = false;
    try {
      const x = localStorage.getItem(KEY);
      if (x) {
        localStorage.setItem(KEY + '-broken', x);
        broken = true;
      }
    } catch {}
    st = E.sample(today());
    E.upgrade(st);
    return { st, fresh, broken };
  }
}

export const app = {
  ...boot(), // st：工場のデータ、fresh：初めて開いた、broken：保存データを読めなかった
  saveFailed: false,
  undo: null, // 1つ前の st
  stuck: null, // 組み直しても遅れが減らないと分かったときの様子 { key, at }。人が何か変えたら null に戻す
  undoStop: '', // 元に戻すとき、PLCにも指示を出し直す機械
  toast: null, // { msg, canUndo, next, tone, hash：出した画面（移ったら nav.js の route() が消す） }
  dlg: {}, // 開いている小窓。名前 → 渡す値
  paper: null, // 小窓で見せている書類
  print: null, // 紙に出す中身
  view: 'board',
  speed: 10, // 見本の時計の速さ
  tour: null, // 体験 { keep：元のデータ（初めてなら null）, speed, on：続き（出荷まで）をしているか }
  // 各画面で選んでいるもの
  machine: 'b1',
  asking: false, // 止める理由を選んでいる途中
  loc: 'all', // 在庫を絞る置き場
  rday: '', // 実績を見る日
  planDate: '',
  planMode: load(PLAN, innerWidth < 760 ? 'day' : 'week'),
  wkMon: '',
  wkM: 'all',
  draft: {},
  move: { kind: 'in', dia: E.DIAS[0], g: E.GRADES[0], len: 0, off: '', why: '不良・曲がり' },
  // PLC連携。null＝なし、'wait'＝確かめている途中、'ok'／'down'／'busy'
  plc: null,
  lost: {}, // 通信が切れている機械 → 切れた時刻
  note: null, // 通知先の設定
  sig: null, // 機械の信号の割り付けと、いまの値（中継から）
  sigDemo: {}, // つないでいないときに見せる、見本の割り付け
  ro: {}, // 読むだけの機械
  pcTime: false, // 見本の時計でなく、中継のパソコンの時刻で動いているか
};

export const emit = () => {
  version++;
  listeners.forEach(f => f());
};
const subscribe = f => {
  listeners.add(f);
  return () => listeners.delete(f);
};
// 部品の中で使う。状態が変わると、使っている部品が描き直される
export function useApp() {
  useSyncExternalStore(subscribe, () => version);
  return app;
}
export function set(patch) {
  Object.assign(app, patch);
  emit();
}
// 体験で元のデータを預かっている間は、保存しない
export function saveSt() {
  if (app.tour?.keep) return;
  app.saveFailed = !store(KEY, app.st);
}
export function snapshot() {
  app.undo = structuredClone(app.st);
  app.undoStop = '';
  app.stuck = null;
}
// 状態を入れ替えて、保存して、知らせる
export function commit(st, msg, next) {
  snapshot();
  app.st = st;
  saveSt();
  if (msg) toast(typeof msg === 'function' ? msg() : msg, true, next); // 文を作る関数は、入れ替えた後の状態を見て文を返す
  emit();
}
// 写しで試し、うまくいったら反映する。だめなら理由の文を返す
export function tryDo(change, msg, next) {
  const c = structuredClone(app.st);
  try {
    change(c);
  } catch (x) {
    return x.message;
  }
  commit(c, msg, next);
  return '';
}
// 小窓を出さない操作用。だめなら理由をトーストで出す
export function tryToast(change, msg) {
  const er = tryDo(change, msg);
  if (er) fail(er);
  return !er;
}

let timer;
// next＝[ボタンの名前, 画面]。終わったあとに続けてすること
// 知らせは、出した画面だけで見せる。移った先で見せたいときは、go() を先に呼んでから出す
export function toast(msg, canUndo = true, next, bad = false) {
  const ng = bad || (/ません|できません|ください。$/.test(msg) && !/ました/.test(msg)) || /ませんでした/.test(msg);
  const ok = !ng && /ました/.test(msg);
  clearTimeout(timer);
  if (!ng) timer = setTimeout(() => set({ toast: null }), 8000); // うまくいかなかった知らせは、✕を押すか、次の知らせが出るか、画面を移るまで残す
  set({ toast: { msg, canUndo, next: app.tour ? null : next, tone: ng ? 'ng' : ok ? 'ok' : '', at: Date.now(), hash: location.hash } });
}

// うまくいかなかった知らせ。文の形にたよらず赤くする。8秒では消さない
export const fail = msg => toast(msg, false, undefined, true);

// 画面の中で見る機械を替える。前の機械の知らせは、画面を移ったときと同じように消す
export const pickMachine = id => set({ machine: id, asking: false, ...(id !== app.machine && { toast: null }) });

export const openDlg = (name, props = {}) => set({ dlg: { ...app.dlg, [name]: props } });
export function closeDlg(name) {
  if (!(name in app.dlg)) return;
  const { [name]: _, ...rest } = app.dlg;
  set({ dlg: rest });
}

// 数字の欄を選んだまま車輪を回すと、ブラウザが数字を変えてしまう。画面が動くだけになるよう、欄から離れる
if (typeof document !== 'undefined') document.addEventListener('wheel', e => { if (e.target === document.activeElement && e.target.type === 'number') e.target.blur(); }, { passive: true });
