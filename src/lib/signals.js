// 機械の信号の割り付け。PLC連携では中継プログラムが持ち、つないでいないときは見本の設定と値で見せる（保存しない）
import S from '../../plc/signals.js';
import { app, set } from '../store.js';
import { sigCall } from '../plc.js';
import { E } from './engine.js';
import { mc } from './factory.js';

export { S };
export const live = () => app.plc === 'ok' || app.plc === 'down';
// メーカーを変えた直後など、割り付けがまだ新しいメーカーのものでなければ undefined
const fits = (id, c) => (c && S.MODELS[c.model].maker === mc(id).maker ? c : undefined);
export const sigCfg = id => (live() ? fits(id, app.sig?.cfg[id]) : fits(id, app.sigDemo[id]) || (app.sigDemo[id] = S.initial(mc(id).maker, S.firstModel(id, mc(id).maker))));

// いま読めている値：{ v：使い道→値, pulses, err }
export function sigNow(id) {
  if (live()) return app.sig.now[id];
  if (sigCfg(id).to) return { v: {}, pulses: 0, err: 'この画面からは、本物のPLCにはつなげません。見本の値を見るには、模擬のPLCに戻してください。' };
  const { st } = app, m = mc(id), job = m.cur && E.byId(st.jobs, m.cur), step = job && E.stepOf(job, m), on = !m.stop && (m.status === 'run' || m.status === 'setup');
  const v = S.sampleValues(mc(id).maker, sigCfg(id), {
    beat: Math.floor(st.now) % 65536,
    state: m.stop ? 3 : !on ? 0 : m.status === 'setup' ? 2 : 1,
    alarm: m.stop?.code || 0,
    work: job ? +job.id.slice(1) : 0,
    count: step?.done || 0,
    target: job?.count || 0,
    setup: m.setupLeft || 0,
    pulse: m.status === 'run' && step?.prog % 1 < 0.4,
  });
  return { v, pulses: step?.done || 0, err: '' };
}

// 変えて、だめなら理由を返す
export async function sigSave(id, b) {
  if (live()) return sigCall({ m: id, ...b });
  try {
    set({ sigDemo: { ...app.sigDemo, [id]: S.change(mc(id).maker, sigCfg(id), { ...b, model: S.firstModel(id, mc(id).maker) }) } });
    return '';
  } catch (x) {
    return x.message;
  }
}
