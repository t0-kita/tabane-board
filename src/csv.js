// 表計算ソフトに貼り付けるためのコピー
import { E } from './lib/engine.js';
import { mc, site, opList, shown, siteJobs, nS } from './lib/factory.js';
import { copyCsv, csvText, saveFile } from './lib/files.js';
import { EMB } from './lib/env.js';
import { hm } from './lib/format.js';
import { app, toast } from './store.js';

// 会計ソフトへ渡す一覧。month は '2026-12'、空なら全部。売上は請求日、入金は入った日で分ける
// 取り消した請求書は、あとから気づけるよう行を残し、足し算が合うよう金額を空にする
const byDay = (a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
export const billRows = (st, month) => [['請求日', '請求書番号', '出荷先', '支払期限', '税抜き金額', '消費税率', '消費税額', '請求額', '入金額', '振込手数料', 'そのほかの差し引き', '残り', '状態', '取り消した日'], ...st.bills.filter(b => b.date.startsWith(month)).map(b => {
  const sum = k => b.pays.reduce((a, x) => a + x[k], 0), left = E.owed(b);
  if (b.off) return [b.date, b.no, b.to, b.due, '', '', '', '', '', '', '', '', '取り消し', b.offOn || ''];
  return [b.date, b.no, b.to, b.due, b.sum, b.rate + '%', b.tax, b.total, sum('yen'), sum('fee'), sum('cut'), left, !left ? '入金済み' : E.isLate(st, b) ? '期限過ぎ' : b.pays.length ? '一部入金' : '入金待ち', ''];
}).sort(byDay)];
export const payRows = (st, month) => [['入金日', '請求書番号', '出荷先', '入金額', '振込手数料', 'そのほかの差し引き', '差し引きの理由'], ...st.bills.flatMap(b => b.pays.filter(x => x.d.startsWith(month)).map(x => [x.d, b.no, b.to, x.yen, x.fee, x.cut, x.why])).sort(byDay)];
// Excelで文字化けしないよう、先頭に印（BOM）を付ける。ファイルを保存できない表示ではコピーにする
const out = (name, month, rows) => {
  if (EMB) copyCsv(rows);
  else if (saveFile(`${name}${month && '_' + month}.csv`, '\ufeff' + csvText(rows).replace(/\n/g, '\r\n'), 'text/csv')) toast(`${name} ${rows.length - 1}件をCSVに保存しました`, false);
};
export const howTxt = r => (!r.how ? '' : r.how.kind === 'ton' ? `1tあたり${r.how.v.toLocaleString('ja-JP')}円` : r.keep ? '一式、据え置き' : '一式');
export const csv = {
  bills: month => out('請求一覧', month, billRows(app.st, month)),
  pays: month => out('入金一覧', month, payRows(app.st, month)),
  records: () => copyCsv([['日付', '機械', '担当者', '絵符', '出荷先', '現場', '部位', '太さ', '鋼種', '切断長mm', '本数', '重さkg'], ...app.st.records.map(r => {
    const j = E.byId(app.st.jobs, r.jobId);
    return [r.d, mc(r.machineId).name, r.op, E.tagNo(j), E.partyOf(app.st, 'clients', site(j).client), site(j).name, j.part, 'D' + j.dia, j.g, j.len, r.n, ((r.n * j.len) / 1000 * E.WEIGHT[j.dia]).toFixed(1)];
  })]),
  coef: () => copyCsv([['担当者', '工程', '担当', '係数', '実績の係数', '実際の時間(h)', '標準の時間(h)'], ...opList().flatMap(o => shown().map(m => {
    const r = E.measured(app.st, m.id, o);
    return [o, m.name, m.op === o ? 'いま担当' : E.canDo(app.st, o, m.id) ? 'できる' : '担当外', E.coef(app.st, o, m.id).toFixed(2), r.k == null ? '' : r.k.toFixed(2), (r.act / 3600).toFixed(2), (r.std / 3600).toFixed(2)];
  }))]),
  cost: () => {
    const { st } = app, P = E.planPending(st).plans, R = Math.round;
    copyCsv([['現場', '出荷日', '状態', '重さkg', '材料費', '機械と人', '運賃', '見込みの合計', '実際', '売値', '粗利', '単価が未登録'], ...st.sites.filter(s => siteJobs(st, s.id).length).map(s => {
      const c = E.siteCost(st, s, P), g = E.grossOf(st, s, c);
      return [nS(s), s.shippedOn || s.date, s.shippedAt ? '出荷済み' : c.done ? '加工済み' : '途中', c.kg.toFixed(1), R(c.mat), R(c.work), R(c.fare), R(c.plan), R(c.real), g.sell ?? '', g.gross ?? '', c.miss.join('、')];
    })]);
  },
  stock: () => copyCsv([['種類', '太さ', '鋼種', '長さmm', '置き場', '在庫', '使う予定', '残り', '発注点', '発注中', '重さkg', '端材を戻した日'], ...E.stockRows(app.st).map(r => [r.off ? '端材' : '定尺', 'D' + r.dia, r.g, r.len, r.at.map(x => `${x.name}:${x.qty}`).join(' / '), r.qty, r.use, r.free, r.min, r.ordered, ((r.qty * r.len) / 1000 * E.WEIGHT[r.dia]).toFixed(1), r.off ? E.offAges(app.st).filter(x => x.dia === r.dia && x.len === r.len && x.g === r.g).map(x => `${x.d || '記録なし'}:${x.qty}`).join(' / ') : ''])]),
  lots: () => copyCsv([['入荷日', '仕入れ先', '発注書', '太さ', '鋼種', '長さmm', '本数', '残り', 'ヒート番号', 'ミルシート', 'ミルシートの番号'], ...app.st.lots.filter(x => !x.off).map(x => [x.d, x.vendor, x.po, 'D' + x.dia, x.g, x.len, x.qty, E.leftOf(app.st, x), x.heat, x.sheet ? '受け取った' : 'まだ', x.cert])]),
  heats: () => copyCsv([['現場', '出荷先', '出荷日', '絵符', '部位', '太さ', '鋼種', '本数', 'ヒート番号', '番号の決め方', 'ミルシート'], ...app.st.jobs.filter(j => j.issued).map(j => {
    const s = site(j), h = E.heatsOf(app.st, j);
    return [nS(s), E.partyOf(app.st, 'clients', s.client), s.shippedOn || s.date, E.tagNo(j), j.part, 'D' + j.dia, j.g, j.count, [...h.heats, ...(h.lack ? ['不明'] : [])].join('、'), h.own ? '人が入力' : '先入れ先出しの推定', h.sheet ? 'そろっている' : 'まだ'];
  })]),
  // 改訂ごとに1回だけの値（重さ・売値など）は、足し算が合うよう最初の行にだけ入れる
  rev: list => {
    const c = x => (x ? [x.part, E.SHAPES[x.shape].name, 'D' + x.dia, x.g, x.dims.join('×'), x.count] : ['', '', '', '', '', '']), H = ['部位', '形', '太さ', '鋼種', '寸法', '本数'];
    copyCsv([['現場', '改訂', '確定した日', '受けた日', '連絡をくれた人', '理由', '図面番号', '注文番号', '前の重さkg', '後の重さkg', '前の売値', '後の売値', '売値の決め方', '売値を決めた日', '売値を決めた相手', '番号', '変更', ...H.map(h => '前の' + h), ...H.map(h => '後の' + h)], ...list.flatMap(r => r.rows.map((x, i) => [r.name, r.no, r.d, r.got, r.person, r.why, r.draw, r.ono, ...(i ? Array(7).fill('') : [r.kg[0].toFixed(1), r.kg[1].toFixed(1), r.sell[0] ?? '', r.sell[1] ?? '', howTxt(r), r.sellBy?.d || '', r.sellBy?.person || '']), x.tag, { add: '増えた', del: '減った', chg: '変わった', void: '要らなくなった' }[x.k], ...c(x.was), ...c(x.now)]))]);
  },
  moves: () => copyCsv([['日付', '時刻', '太さ', '鋼種', '長さmm', '増減', '置き場', '内容', '重さkg', '端材を戻した日', 'くずにした理由', 'くずの材料費'], ...app.st.moves.map(m => [m.d || '', hm(m.t), 'D' + m.dia, m.g || '', m.len, m.qty, m.p || '', m.why, ((m.qty * m.len) / 1000 * E.WEIGHT[m.dia]).toFixed(1), m.from || '', m.k === 'scrap' ? m.why.replace(/^端材をくずにした（(.*)）$/, '$1') : '', m.k === 'scrap' ? Math.round(E.scrapPrice(app.st, m) ?? NaN) || '' : ''])]),
};
