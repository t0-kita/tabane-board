// 時計。PLCにつないでいないときは、見本の速さで本数を進める
import { E } from './lib/engine.js';
import { app, saveSt, emit } from './store.js';

let down = false, carry = 0;
// つまんでいる間は描き直さない
export const holding = () => down;
export function startClock() {
  addEventListener('pointerdown', () => { down = true; });
  for (const t of ['pointerup', 'pointercancel', 'blur']) addEventListener(t, () => setTimeout(() => { down = false; }, 50));
  setInterval(() => {
    if (app.plc || !app.speed || document.hidden) return;
    carry += app.speed / 2;
    const n = Math.floor(carry / E.DT);
    carry -= n * E.DT;
    if (!n) return;
    E.advance(app.st, n * E.DT);
    saveSt();
    if (!down) emit();
  }, 500);
}
