// 起動：画面を描いてから、PLC連携・予定表・時計を動かす
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { App } from './App.jsx';
import { startClock } from './clock.js';
import { E } from './lib/engine.js';
import { load, DRAFT, INTRO } from './lib/storage.js';
import { route } from './nav.js';
import { startPlc } from './plc.js';
import { app, openDlg, fail } from './store.js';
import { startTeams } from './teams.js';
import './styles.css';

app.draft = { oDia: '13', d0: '900', d1: '250', d2: '300', oCount: '100', oDue: '16:00', shape: 'L', oSite: '', oPart: '', oName: '', oClient: '', oDate: '', iText: '', ...load(DRAFT, {}) };
if (!E.SHAPES[app.draft.shape]) app.draft.shape = 'L';
app.draft.oG ||= E.stdG(+app.draft.oDia);

const root = createRoot(document.getElementById('root'));
flushSync(() => root.render(<App />));
startPlc();
route();
addEventListener('hashchange', () => {
  scrollTo(0, 0);
  route();
});
startTeams();
startClock();

// 何のアプリかを先に見せる。「次からは表示しない」を選ぶまで、開くたびに出す。PLCとつなぐときは出さない
function first(n) {
  if (app.plc === 'wait' && n < 20) return setTimeout(first, 200, n + 1);
  if (!app.plc && !Object.keys(app.dlg).length) openDlg('intro');
}
if (load(INTRO, 0) !== 1 && !app.broken && app.view === 'board' && !location.search.includes('code=')) first(0);
if (app.broken) fail('保存していたデータを読めなかったので、見本で始めました。元のデータはこのブラウザに残してあります');
