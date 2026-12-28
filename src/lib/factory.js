// 工場のデータを、画面で使いやすい形で引く。計算そのものは engine.js にある
import { E } from './engine.js';
import { num, mm, per, when, md, mins } from './format.js';
import { app } from '../store.js';

export const LABEL = { run: '加工中', setup: '段取り中', stop: '停止中', material: '材料待ち', wait: '前の工程待ち', idle: '空き', hold: '予定で停止', later: '予定の日まで待ち', deny: '機械側の許可待ち', rest: '昼休み', lost: '通信断' };
export const REASONS = ['材料の絡み', '部品の交換', '寸法の確認', '機械のエラー', '点検'];
export const PRES = { work: '出勤中', plan: '出勤の予定（打刻はまだ）', break: '休憩中', before: '出勤前', after: '退勤済み', off: '休み', none: '' };

export const mc = id => E.byId(app.st.machines, id);
// 機械の一覧。手作業の工程と、削除した機械は除く
export const machs = () => app.st.machines.filter(m => m.kind !== 'hand' && !m.gone);
export const site = j => E.byId(app.st.sites, j.siteId);
export const nS = s => E.siteName(app.st, s);
export const mt = E.matName;
export const matKey = r => `${r.dia},${r.len},${r.g}`;
export const readKey = k => {
  const [d, l, g] = k.split(',');
  return [+d, +l, g];
};
// 順番を組み直したとき、代わりに段取り替えがどう変わったか。more＝増えた
export const setupTxt = ({ before: a, after: b }) => {
  const d = Math.round((b.sec - a.sec) / 60), head = '。これからの加工の段取り替えは';
  if (a.n === b.n && !d) return { t: `${head}変わりません`, more: false };
  const more = d > 0 || (!d && b.n > a.n), tip = more ? '。「同じ太さをまとめる」で減らせるか見られます' : '';
  // 回数が同じで時間だけ変わるときは、「8回のまま（減ります）」と並べず、分けて書く
  if (a.n === b.n) return { t: `${head}${a.n}回のままですが、時間は約${mins(Math.abs(d) * 60)}${d > 0 ? '増えます（それも計算に入れています）' : '減ります'}${tip}`, more };
  const time = d > 0 ? `約${mins(d * 60)}増えますが、それも計算に入れています` : d < 0 ? `約${mins(-d * 60)}減ります` : '時間はほぼ同じです';
  return { t: `${head}${a.n}回→${b.n}回（${time}）${tip}`, more };
};
// 次の加工と、始められないときの理由（E.nextUp の結果を文にする）
export const nextTxt = n => {
  if (!n) return '次の加工はありません。';
  const { job, why, mat } = n, t = `次の${E.tagNo(job)} ${job.part}は、`;
  if (!why) return `次は、${E.tagNo(job)} ${job.part}（D${job.dia} ${job.g}、${num(job.count)}本）を始められます。`;
  if (why === 'later') return `${t}${md(job.day)}に始める予定です。`;
  if (why === 'wait') return `${t}${mc(n.on).name}の加工が終わると始まります。`;
  return `${t}${mt(mat)}が${num(mat.bars)}本足りないので始められません。${mat.left ? `${mat.got ? `発注中は${num(mat.got)}本です。あと` : ''}${num(mat.left)}本を発注してください。` : `発注中で、${mat.due ? `${md(mat.due)}に入荷予定です。` : '入荷日は未定です。'}`}`;
};
export const spec = j => `D${j.dia} ${j.g} ${E.SHAPES[j.shape].name} ${j.dims.map(d => num(d)).join('×')}`;
// 使っている機械と、使わない設定でも仕事が残っている機械
export const shown = () => app.st.machines.filter(m => m.on || m.cur || m.stop || m.queue.some(i => { const j = E.byId(app.st.jobs, i); return E.stepOf(j, m).done < j.count; }));
// いま見ている機械。見られなくなっていたら先頭の機械
export const machineId = () => { const l = shown(); return l.some(x => x.id === app.machine) ? app.machine : l[0].id; };
export const redoFirst = m => E.redoFirst(app.st, m);
export const statusName = m => (redoFirst(m) ? '初品の作り直し中' : E.waitFirst(app.st, m) ? '初品の確認待ち' : m.kind === 'hand' && (m.status === 'run' || m.status === 'setup') ? '作業中' : LABEL[m.status]);
export const tone = m => (m.stop || m.status === 'lost' ? 't-bad' : m.status === 'material' ? 't-warn' : m.status === 'run' || m.status === 'setup' ? 't-run' : 't-idle');
export function nowOf(m) {
  const j = m.cur && E.byId(app.st.jobs, m.cur);
  if (!j) return null;
  const d = E.stepOf(j, m).done;
  return { j, left: j.count - d, ratio: d / j.count };
}
export const away = o => ['off', 'after', 'before'].includes(E.presence(app.st, o));
export const opList = () => {
  const { st } = app, s = Object.keys(st.staff);
  return s.length ? st.ops.filter(o => s.includes(o) || st.machines.some(m => m.op === o)) : st.ops;
};
// 代わりに入れる人。その工程ができて今いる人のうち、受け持ちの機械が少ない人、次に係数が小さい人
export function subFor(m) {
  const { st } = app, load = o => st.machines.filter(x => x.on && x.op === o).length;
  return opList().filter(o => o !== m.op && !away(o) && E.canDo(st, o, m.id)).sort((a, b) => load(a) - load(b) || E.coef(st, a, m.id) - E.coef(st, b, m.id))[0];
}
// 記録から数えた時間と、休みを除いた稼働の割合
export const logTime = (m, f) => m.log.filter(l => l.s !== 'gap' && f(l.s)).reduce((a, l) => a + l.t1 - l.t0, 0);
export const rate = m => logTime(m, s => s === 'run') / (logTime(m, s => s !== 'rest') || 1);
// 単価が未定のものが混じっていたら、合計も未定
export const poSum = l => (l.some(o => o.price == null) ? null : l.reduce((a, o) => a + E.orderYen(o), 0));
export const haulTxt = h => (h.over ? `載らない（${mm(h.over[0])}×${mm(h.over[1])}の加工がはみ出す）` : `${h.trips}回、重さ ${per(h.kg)}、広さ ${per(h.area)}`);
export const issue = i => i.text + (i.finish ? `（${when(i.finish)}に終わる見込み）` : '');
// 予定を見る日。過ぎた日なら今日
export const planDay = () => (app.planDate < app.st.date ? app.st.date : app.planDate);
export const stockLens = extra => [...new Set([...E.LENS, ...extra])].sort((a, b) => a - b);
// 太さを変えたとき、鋼種がその太さのふだんのままだった場合だけ、新しい太さのふだんの鋼種に合わせる
export const nextG = (was, now, g) => (g === E.stdG(+was) ? E.stdG(+now) : g);
// 現場の一番遅い加工が終わる時刻。材料待ちがあれば null
export const lastFinish = (jobs, fc) => { const f = jobs.map(j => fc[j.id]); return f.some(t => t == null) ? null : Math.max(0, ...f); };
// 組み直しても減らない、と覚えておく様子：遅れている現場・止まっている機械・日付。時計が進むだけでは変わらない
export const stuckKey = (st, late) => [st.date, ...late.map(x => x.s.id).sort(), '|', ...st.machines.filter(m => m.stop).map(m => m.id)].join();
// いまも、組み直しても減らないと分かっている様子のままか。覚えていないときは計算しない
export const isStuck = st => {
  if (!app.stuck) return false;
  const fc = E.forecast(st), sh = E.shortages(st);
  return app.stuck.key === stuckKey(st, st.sites.filter(s => E.siteStatus(st, s, fc, sh).key === 'late').map(s => ({ s })));
};
// 遅れている現場が待っている、止まった機械 { m, s：待っている現場 }
export const waitStop = (st, late) => {
  for (const { s } of late) for (const m of st.machines) if (m.stop && st.jobs.some(j => j.siteId === s.id && j.steps.some(x => x.machineId === m.id && x.done < j.count))) return { m, s };
};
// 組み直しても遅れが減らないときに、次にすること。w は waitStop() の結果。待っているのが見出しの現場でないときは、どの現場の話かを書く
export const stuckTxt = (w, late) => w ? `${w.s.id === late[0].s.id ? `${w.m.name}が止まっていて、${nS(w.s)}の加工が待っています` : `遅れる${late.length}現場のうち、${nS(w.s)}は止まった${w.m.name}を待っています`}。いつ再開できるか確かめてください` : `いつなら出せるかを確かめて、${nS(late[0].s)}のお客様と相談してください`;
export const siteJobs = (st, id) => st.jobs.filter(j => j.siteId === id);
