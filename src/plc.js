// PLC連携：中継プログラム（plc/gateway.js）から開いたときだけ動く
import { holding } from './clock.js';
import { E } from './lib/engine.js';
import { mc, machs } from './lib/factory.js';
import { load, DESKTOP } from './lib/storage.js';
import { route } from './nav.js';
import { app, emit, set, saveSt, toast, closeDlg, openDlg, fail } from './store.js';

let id = 0, gwAt = 0;
const sent = {}, forget = () => { for (const k in sent) delete sent[k]; };
const allLost = () => app.st.machines.forEach(m => { if (m.kind !== 'hand' && !m.gone) m.status = 'lost'; });
const redraw = () => { if (!holding()) emit(); };

async function send(cmd, n) {
  const k = cmd.m || cmd.type;
  if (sent[k] >= n) return;
  sent[k] = Infinity; // 前の指示の結果が見えるまで、同じ機械へは送らない
  try {
    const r = await fetch('/plc/cmd', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, cmd }) });
    sent[k] = ((await r.json()).n ?? n) + 1;
  } catch {
    sent[k] = n + 4;
  }
}
// 機械の一覧（増減、名前、メーカー）が中継と違えば、画面の一覧を伝える
let telling = 0;
function tellList(got) {
  const list = machs().map(m => [m.id, m.maker, m.name]);
  if (Date.now() < telling || JSON.stringify(list) === JSON.stringify(got)) return;
  telling = Date.now() + 3000;
  fetch('/plc/machines', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, list }) })
    .then(async r => { if (r.ok) telling = 0; else fail((await r.json()).error || '機械の一覧を中継に伝えられませんでした。'); })
    .catch(() => {});
}
export function startPlc() {
  if (!/^(localhost|127\.0\.0\.1)$/.test(location.hostname)) return;
  set({ plc: 'wait' });
  const es = new EventSource('/plc/stream');
  es.onerror = () => {
    if (es.readyState === 2 && app.plc === 'wait') {
      app.plc = null;
      return route();
    }
    forget();
    if (app.plc === 'busy') return;
    gwAt ||= Date.now();
    app.plc = 'down';
    allLost();
    redraw();
  };
  es.onmessage = e => {
    const d = JSON.parse(e.data);
    if (d.type === 'promote') return location.reload();
    if (d.type === 'busy') return set({ plc: 'busy' });
    if (d.type === 'main') {
      id = d.id;
      return forget();
    }
    gwAt = 0;
    tellList(d.list);
    const first = app.plc === 'wait';
    app.plc = d.ok ? 'ok' : 'down';
    app.pcTime = !!d.pc;
    if (first) route(); // 「通知」の画面は、つながって初めて開ける
    showLost(d.out || {});
    if (!d.ok) allLost();
    else {
      app.ro = Object.fromEntries(Object.entries(d.m).map(([k, v]) => [k, !!v?.ro]));
      for (const c of E.plcApply(app.st, d)) send(c, d.n);
      if (d.speed !== app.speed) send({ type: 'speed', speed: app.speed }, d.n);
      saveSt();
    }
    redraw();
  };
  setInterval(() => { if (gwAt && Date.now() - gwAt >= 10000) showLost({ gw: gwAt }); }, 1000);
}

// 通信断のポップアップ。確認したものは、同じ通信断では二度と出さない
const seen = new Set();
export const lostName = k => (k === 'gw' ? '中継プログラム' : mc(k)?.name || k);
export const deskOn = () => 'Notification' in window && Notification.permission === 'granted' && load(DESKTOP, false);
function showLost(out) {
  const was = app.lost, keys = Object.keys(out), back = Object.keys(was).filter(k => !(k in out)), added = keys.filter(k => was[k] !== out[k]);
  app.lost = out;
  if (back.length) toast(`${back.map(lostName).join('、')}の通信が戻りました`, false);
  if (added.length && deskOn())
    try {
      new Notification('PLCの通信が切れました', { body: added.map(lostName).join('、') + '。電源とLANケーブルを確かめてください。', tag: 'efu-plc' });
    } catch {}
  if (!keys.some(k => !seen.has(k + out[k]))) closeDlg('lost');
  else if (!app.dlg.lost) openDlg('lost');
}
export function lostOk() {
  for (const k in app.lost) seen.add(k + app.lost[k]);
  closeDlg('lost');
}

// 通知先の設定。中継プログラムが持っている
export async function noteCall(b) {
  try {
    const r = await fetch('/plc/notify', b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) } : {}), d = await r.json();
    if (!r.ok) return d.error || '変更できませんでした';
    set({ note: d });
    return '';
  } catch {
    return '中継プログラムとつながっていません';
  }
}
// 機械の信号の割り付け。引数なしなら、いまの割り付けと値を読むだけ
export async function sigCall(b) {
  try {
    const r = await fetch('/plc/signals', b ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...b, id }) } : {}), d = await r.json();
    if (!r.ok) return d.error || '変更できませんでした。';
    set({ sig: d });
    return '';
  } catch {
    return '中継プログラムとつながっていません。';
  }
}
