// 押したあとに困りやすい操作は、先に確かめる：[問い, 起きること, ボタンの名前, 消す操作か]
import { E } from './lib/engine.js';
import { nS, mt, mc } from './lib/factory.js';
import { md, num } from './lib/format.js';
import { app, openDlg, fail } from './store.js';

const del = (n, t = '') => [`${n.startsWith('この') ? n : `「${n}」`}を削除しますか？`, t || '登録した内容が消えます。', '削除する', true];
export const ASK = {
  reset: () => ['全部を見本に戻しますか？', '設定や追加した現場も含めて、すべて見本のデータに置きかわります。時間だけを戻すときは「時間だけ最初に戻す」を使ってください。直後なら「元に戻す」で取り消せます。', '全部を見本に戻す', true],
  rewind: () => ['時間だけ最初に戻しますか？', `${md(app.st.start)}の、見本の始まり（始業の約2時間後。曲げ機が止まったところ）に戻ります。加工の進み、在庫、発注と入荷の記録（ヒート番号とミルシート）、配車、出荷、請求書、実績は最初の状態になり、納品書・発注書・請求書の番号も最初から振り直します。設定、見積、追加した現場と加工は残ります。Teamsの予定表とつないでいるときは、予定表も書き換わります。直後なら「元に戻す」で取り消せます。`, '時間を戻す', true],
  ship: () => {
    const { st } = app, s = E.byId(st.sites, app.dlg.load.id), l = E.loadState(st, s);
    return [`「${nS(s)}」を出荷しますか？`, `${l.units.length}束、${num(l.units.reduce((a, u) => a + u.kg, 0))}kgです。${l.runs.length ? '' : s.truck ? '配車はまだ決まっていません。' : '配車が決まっていないので、納品書のトラックは空欄になります。先に決めるなら「配車」で便を作ってください。'}出荷すると納品書の番号が決まり、加工や束は変えられなくなります。`, '出荷する'];
  },
  cancel: id => {
    const o = E.byId(app.st.orders, id);
    return ['この発注を取り消しますか？', `${mt(o)}、${num(o.qty)}本です。${o.po ? `発注書 ${o.po} を渡していたら、仕入れ先への連絡も必要です。` : ''}`, '発注を取り消す', true];
  },
  ptDel: (kind, id) => del(E.partyOf(app.st, kind, id)),
  tkDel: id => del(E.byId(app.st.trucks, id).name),
  pDel: id => del(mc(id).name, mc(id).kind === 'hand' ? '' : 'まだ始めていない加工は、ほかの機械に移します。過去の実績は残ります。'),
  plDel: id => del(E.placeName(app.st, id)),
  itDel: (id, x) => del(mt(x), `${E.partyOf(app.st, 'vendors', id)}の扱う材料と単価から消えます。`),
  runDel: () => del('この便', '載せる予定の現場は、配車が決まっていない状態に戻ります。'),
  evDel: () => del('この予定'),
};
// 消せないものは、確かめる前に理由を出す
const CAN = { ptDel: E.removeParty, tkDel: E.removeTruck, plDel: E.removePlace, pDel: (c, id) => E.setProcess(c, { do: 'remove', id }) };

// 体験中は案内があるので、確かめずに実行する
export function withAsk(name, run) {
  return (...args) => {
    if (app.tour) return run(...args);
    if (CAN[name])
      try {
        CAN[name](structuredClone(app.st), ...args);
      } catch (x) {
        return fail(x.message);
      }
    openDlg('ask', { text: ASK[name](...args), run: () => run(...args) });
  };
}
