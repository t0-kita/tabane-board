// 数・時刻・日付の見せ方。時刻は「今日の0時からの秒」
import { E } from './engine.js';
import { app } from '../store.js';

function pad(n) {
  return String(n).padStart(2, '0');
}
export const hm = t => Math.floor((t / 3600) % 24) + ':' + pad(Math.floor((t % 3600) / 60));
export const hm2 = t => (t >= E.DAY ? '翌' + hm(t - E.DAY) : hm(t));
export const timeValue = t => hm(t).padStart(5, '0'); // <input type="time"> に入れる形
export const readTime = v => E.parseTime(v) ?? NaN;
export const readNum = v => (v === '' ? NaN : +v);
export const num = (n, d = 0) => n.toLocaleString('ja-JP', { maximumFractionDigits: d, minimumFractionDigits: d });
export function mins(s) {
  const m = Math.ceil(s / 60);
  if (m >= 1440) {
    const h = Math.floor((m % 1440) / 60);
    return Math.floor(m / 1440) + '日' + (h ? 'と' + h + '時間' : '');
  }
  return m < 60 ? m + '分' : Math.floor(m / 60) + '時間' + (m % 60 ? (m % 60) + '分' : '');
}
// 働く時間の、だいたいの長さ。1時間までは10分、その先は30分に丸める（日には直さない）
export const about = s => {
  const m = s < 3600 ? Math.max(10, Math.round(s / 600) * 10) : Math.round(s / 1800) * 30, h = Math.floor(m / 60);
  return `約${h ? `${h}時間` : ''}${m % 60 ? `${m % 60}分` : ''}`;
};
// 余裕。働く時間だけを数えた秒から作る（日には直さない）
export const room = s => {
  const m = Math.floor(s / 60), h = Math.floor(m / 60);
  return m ? `余裕 働く時間で${h ? `${h}時間` : ''}${m % 60 ? `${m % 60}分` : ''}` : '余裕なし';
};
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function nowText() {
  const d = new Date();
  return `${today()} ${d.getHours()}:${pad(d.getMinutes())}`;
}
// 12/25。今年でなければ年も付ける
export function md(d) {
  const [y, m, x] = d.split('-');
  return `${y !== app.st.date.slice(0, 4) ? y + '/' : ''}${+m}/${+x}`;
}
export const dt = x => (x.d ? `${md(x.d)} ${hm(x.t)}` : `日付なし ${hm(x.t)}`);
export const jd = x => {
  const [y, m, d] = x.split('-').map(Number);
  return `${y}年${m}月${d}日`;
};
export const youbi = d => '日月火水木金土'[new Date(d + 'T00:00:00Z').getUTCDay()];
export const mondayOf = d => E.addDays(d, -((new Date(d + 'T00:00:00Z').getUTCDay() + 6) % 7));
export const dayDiff = d => Math.round((Date.parse(d) - Date.parse(app.st.date)) / 864e5);
// 出荷の時刻を過ぎていれば、その遅れ。過ぎていなければ空
export const lateTxt = s => (E.dueAt(app.st, s) >= app.st.now ? '' : s.date < app.st.date ? `${-dayDiff(s.date)}日遅れています` : '出荷の時刻を過ぎています');
export const dayOff = d => !!E.hoursOf(app.st, d).off;
export const dayName = d => (d === app.st.date ? '今日 ' : d === E.addDays(app.st.date, 1) ? '明日 ' : '') + `${md(d)}（${youbi(d)}）`;
// 「10:45」「明日 9:20」「12/28 9:20」
export function when(t) {
  const n = Math.floor(t / E.DAY), c = hm(t - n * E.DAY);
  return n === 0 ? c : n === 1 ? '明日 ' + c : md(E.addDays(app.st.date, n)) + ' ' + c;
}
export const dueAbs = s => md(s.date) + ' ' + hm(s.due);
export const dueTxt = s => (s.date === app.st.date ? '' : s.date === E.addDays(app.st.date, 1) ? '明日 ' : md(s.date) + ' ') + hm(s.due);
export const span2 = h => (h.off ? '休み' : `${hm(h.open)}〜${hm(h.close)}` + (h.lunch[1] ? `（昼休み ${hm(h.lunch[0])}〜${hm(h.lunch[1])}）` : '（全員そろう昼休みなし）'));
// 端末の時刻。通信断の記録に使う
export function clk(t) {
  const d = new Date(t);
  return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
export const secs = n => (n < 60 ? n + '秒' : n / 60 + '分');
export const yen = n => (n == null ? '未定' : num(n) + '円');
export const yenT = n => (n == null ? '単価は未定' : num(n) + '円/t');
export const yenR = n => num(Math.round(n)) + '円';
export const per = x => Math.max(1, Math.ceil(x * 100 - 1e-6)) + '%';
export const mm = x => num(x / 1000, 2) + 'm';
export const kTxt = k => (Math.abs(k - 1) < 0.005 ? '標準どおり' : Math.round(Math.abs(k - 1) * 100) + '%' + (k > 1 ? '長い' : '短い'));
export const accTxt = a => `${a.bankName} ${a.branchName} ${E.ACC_KIND[a.kind]} ${a.num}`; // 口座
