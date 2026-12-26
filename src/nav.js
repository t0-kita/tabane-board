// 画面の一覧と行き来。画面はアドレスの #以降 で決まる
// 上のタブは仕事の順。2段目は、その中の仕事を1つずつ
import { flushSync } from 'react-dom';
import { set, app } from './store.js';

export const TOP = [['board', 'ダッシュボード'], ['quote', '受注・絵符'], ['stock', '在庫・発注'], ['machine', '加工'], ['cars', '出荷・請求'], ['result', '実績・原価'], ['word', '使い方'], ['member', '設定']];
export const TABS = {
  quote: [['quote', '見積'], ['order', '加工の登録'], ['import', 'まとめて取り込む'], ['reply', '納期の回答'], ['revise', '設計変更'], ['tags', '絵符（荷札）の印刷']],
  machine: [['machine', '機械の状況'], ['plan', '加工の予定'], ['defect', '不良の記録']],
  cars: [['cars', '配車'], ['load', '積み込み'], ['notes', '納品書'], ['bills', '請求と入金']],
  result: [['result', '日ごとの実績'], ['cost', '原価と粗利'], ['yield', '歩留まり'], ['stops', '止まった理由'], ['oee', '設備総合効率']],
  stock: [['stock', '在庫一覧'], ['buy', '発注'], ['lots', '入荷とミルシート'], ['dues', '支払い'], ['log', '入出庫の記録']],
  member: [['member', '担当者・勤怠'], ['process', '工程・機械'], ['signal', '機械の信号'], ['truck', '置き場・トラック'], ['party', '取引先'], ['price', '単価'], ['calendar', 'Teamsの予定表'], ['notify', '通知'], ['backup', 'バックアップ']],
  word: [['word', '使い方と用語'], ['about', 'このアプリについて']],
};
// 文の中で画面を呼ぶときの名前
export const VN = { board: 'ダッシュボード', machine: '機械の状況', defect: '不良の記録', quote: '見積', order: '加工の登録', reply: '納期の回答', revise: '設計変更', tags: '絵符（荷札）の印刷', stock: '在庫一覧', buy: '発注', lots: '入荷とミルシート', dues: '支払い', plan: '加工の予定', cars: '配車', load: '積み込み', notes: '納品書', bills: '請求と入金', result: '日ごとの実績', cost: '原価と粗利', yield: '歩留まり', stops: '止まった理由', oee: '設備総合効率', price: '単価', member: '担当者・勤怠', staff: '担当者・勤怠', process: '工程・機械', signal: '機械の信号', party: '取引先', truck: '置き場・トラック' };
const ALIAS = { staff: ['member', 'staff-part'], place: ['truck', 'place-part'], scope: ['about', 'scope-part'], offcut: ['stock', 'offcut-part'] }; // まとめた画面の途中を開く
const VIEWS = new Set(['board', ...Object.values(TABS).flat().map(x => x[0])]);
export const tabOf = v => Object.keys(TABS).find(g => TABS[g].some(x => x[0] === v)) || v;

// アドレスの #以降 → [画面, 画面の中の場所]
const at = hash => {
  const [h, part] = ALIAS[hash.slice(1)] || [hash.slice(1)];
  return [VIEWS.has(h) && (h !== 'notify' || app.plc) ? h : 'board', part];
};
export function route() {
  const [view, part] = at(location.hash);
  flushSync(() => set({ view, asking: false, ...(app.toast && at(app.toast.hash)[0] !== view && { toast: null }), // 前の画面で出した知らせは消す。見えていない画面の操作を「元に戻す」で取り消さないように
    ...(part === 'offcut-part' && { loc: 'all' }), dlg: app.dlg.lost ? { lost: app.dlg.lost } : {} }));
  const el = part && document.getElementById(part);
  if (!el) return;
  el.scrollIntoView();
  scrollBy(0, Math.min(0, el.getBoundingClientRect().top - (document.getElementById('tour')?.offsetHeight || 0))); // 体験の案内の帯に隠れない所まで
}
