// Teamsの予定表への反映。2つのIDと予定表のidはこのブラウザに、ログインの鍵はこのタブにだけ持つ（閉じると消える）。どちらもバックアップには入れない
import { holding } from './clock.js';
import { E } from './lib/engine.js';
import { EMB } from './lib/env.js';
import { Teams } from './lib/graph.js';
import { load, TEAMS, session, store } from './lib/storage.js';
import { route } from './nav.js';
import { emit, app, saveSt, toast } from './store.js';

const LOGIN = 'efu-board-teams-login', GOING = 'efu-board-teams-go';
export const tm = { kinds: ['ship', 'event', 'arrive'], on: false, cal: '', h: {}, ...load(TEAMS, {}), token: session(LOGIN), busy: false, error: '' };
let sig = '', last = 0;
const net = (...a) => fetch(...a);
const saveTm = () => { const { token, busy, error, ...keep } = tm; store(TEAMS, keep); };
const setToken = t => { tm.token = t; session(LOGIN, t); };
const put = patch => { Object.assign(tm, patch); emit(); };
const events = () => E.planEvents(app.st, tm.kinds, true), sign = ev => Teams.hash(app.st.date + JSON.stringify(ev));
export const tmBack = () => location.origin + location.pathname.replace(/index\.html$/, '');
export const tmOk = () => !EMB && /^https?:$/.test(location.protocol) && isSecureContext;

export async function tmLogin(pick) {
  const v = Teams.random(48), s = Teams.random(16);
  saveSt();
  session(GOING, { v, s });
  location.assign(Teams.authUrl({ tenant: tm.tenant, client: tm.client, back: tmBack(), state: s, code: await Teams.challenge(v), pick }));
}
export function tmConnect(client, tenant) {
  if (!Teams.isId(client) || !Teams.isId(tenant)) return put({ error: 'IDは、8-4-4-4-12けたの英数字です。2つとも確かめてください。' });
  if (client !== tm.client || tenant !== tm.tenant) Object.assign(tm, { cal: '', h: {} });
  put({ client, tenant, error: '' });
  saveTm();
  tmLogin(true);
}
export function tmKinds(kinds) {
  put({ kinds });
  saveTm();
  tmSync();
}
export function tmOff() {
  tm.on = false;
  saveTm();
  setToken(null);
  tm.error = '';
  toast('つなぐのをやめました。入れた予定は残ります。消すときは、Outlookで「タバネ」の予定表を削除してください', false);
}
const why = a => (a ? `Microsoftの番号は ${a} です。` : '');
// ログインの画面から戻ってきたとき
async function tmReturn() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return;
  const going = session(GOING), a = Teams.aad(q.get('error_description'));
  session(GOING, null);
  history.replaceState(null, '', location.pathname + '#calendar');
  if (!going || going.s !== q.get('state')) tm.error = 'ログインの途中で画面が変わったため、やり直してください。';
  else if (q.has('error')) tm.error = (q.get('error') === 'access_denied' || /^AADSTS(65001|90094|90095)$/.test(a) ? '予定表に書き込む許可が得られませんでした。会社の管理者の同意が必要かもしれません。' : 'ログインできませんでした。IDとリダイレクトURIを確かめてください。') + why(a);
  else
    try {
      setToken(await Teams.token(net, { tenant: tm.tenant, client: tm.client, back: tmBack(), code: q.get('code'), verifier: going.v }));
      Object.assign(tm, { on: true, error: '' });
      saveTm();
    } catch (x) {
      tm.error = 'ログインを確かめられませんでした。リダイレクトURIの種類が「シングルページ アプリケーション」か確かめてください。' + why(x.aad);
    }
  route();
  if (tm.token && tm.on) tmSync();
}
export async function tmSync() {
  if (app.tour || tm.busy || !tm.on || !tm.token || app.plc === 'busy') return;
  last = Date.now();
  put({ busy: true });
  let error = '';
  try {
    if (tm.token.exp < Date.now() + 12e4)
      try {
        setToken(await Teams.token(net, { tenant: tm.tenant, client: tm.client, refresh: tm.token.refresh }));
      } catch (x) {
        if (x.login) setToken(null);
        throw x;
      }
    const ev = events(), run = () => Teams.sync(Teams.graph(net, tm.token.access), ev, tm, app.st.date);
    const x = navigator.locks ? await navigator.locks.request('efu-board-teams', run) : await run();
    if (tm.on) {
      const d = new Date();
      Object.assign(tm, x.memo, { n: ev.length, at: `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}` });
      saveTm();
      sig = sign(ev);
    }
  } catch (x) {
    if (x.status === 401) setToken(null);
    error = !tm.token ? '' : x.status === 403 ? '予定表に書き込む許可がありません。会社の管理者に確かめてください。' : x.status ? `予定表に反映できませんでした（${x.status}）。1分後にもう一度試します。` : 'Microsoftにつながりません。インターネットの接続を確かめてください。1分後にもう一度試します。';
  }
  Object.assign(tm, { busy: false, error });
  if (!holding()) emit();
}
export function startTeams() {
  setInterval(() => {
    if (!app.tour && tm.on && tm.token && !tm.busy && Date.now() - last >= 55e3 && (tm.error || sig !== sign(events()))) tmSync();
  }, 5000);
  tmReturn();
}
