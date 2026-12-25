// 読み込んだデータで、すべての画面が描けるかを先に確かめる。見えない場所で描き、元の状態に戻す
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { Screen } from './App.jsx';
import { TABS } from './nav.js';
import { app } from './store.js';

export function canShow(st) {
  const was = { st: app.st, view: app.view };
  let ok = true;
  const root = createRoot(document.createElement('div'), { onUncaughtError: () => { ok = false; } });
  try {
    for (const [view] of [['board'], ...Object.values(TABS).flat()].filter(([v]) => v !== 'notify' && v !== 'calendar')) {
      Object.assign(app, { st: structuredClone(st), view });
      flushSync(() => root.render(<Screen key={view} view={view} />));
    }
  } catch {
    ok = false;
  } finally {
    Object.assign(app, was);
    root.unmount();
  }
  return ok;
}
