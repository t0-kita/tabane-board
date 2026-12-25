// 工場の休み。曜日でまとめて決め、月の表の日を押して1日ずつ入れ替える
import { useState } from 'react';
import { E } from '../lib/engine.js';
import { md, mondayOf, youbi } from '../lib/format.js';
import { app, tryToast, useApp } from '../store.js';

// 休みの曜日。0＝日曜。仕入れ先の休みでも使う
export const WeekPick = ({ label, on, onPick }) => (
  <div className="wkpick" role="group" aria-label={label}>
    {[1, 2, 3, 4, 5, 6, 0].map(d => (
      <button key={d} type="button" aria-pressed={on.includes(d)} aria-label={`${'日月火水木金土'[d]}曜日を休みにする`} onClick={() => onPick(on.includes(d) ? on.filter(x => x !== d) : [...on, d])}>
        {'日月火水木金土'[d]}
      </button>
    ))}
  </div>
);

const flip = d => {
  const off = !E.isOff(app.st, d);
  tryToast(c => E.setCal(c, { date: d }), `${md(d)}（${youbi(d)}）を${off ? '休み' : '働く日'}にしました`);
};
const addMonth = (ym, n) => {
  const [y, m] = ym.split('-').map(Number), k = y * 12 + m - 1 + n;
  return `${Math.floor(k / 12)}-${String((k % 12) + 1).padStart(2, '0')}`;
};

function Month({ ym }) {
  const { st } = useApp(), first = ym + '-01', from = mondayOf(first), [y, m] = ym.split('-').map(Number), last = E.addDays(addMonth(ym, 1) + '-01', -1);
  const days = [];
  for (let d = from; d <= last; d = E.addDays(d, 1)) days.push(d);
  return (
    <div className="cal">
      <h3>{y}年{m}月</h3>
      <div className="cg">
        {[...'月火水木金土日'].map(x => <span key={x} className="sub" aria-hidden="true">{x}</span>)}
        {days.map(d => {
          if (d < first) return <span key={d} />;
          const off = E.isOff(st, d), h = E.holiday(d), n = +d.slice(8), one = d in st.cal.ex;
          return (
            <button key={d} type="button" className={`${off ? 'off' : ''}${d === st.date ? ' now' : ''}`} disabled={d < st.date} aria-pressed={off} title={h} aria-label={`${m}月${n}日（${youbi(d)}）${h ? `、${h}` : ''}、${off ? '休み' : '働く日'}${one ? '、この日だけ変更' : ''}`} onClick={() => flip(d)}>
              <b>{n}</b>
              <small>{off ? '休み' : one ? '出勤' : h ? '祝日' : ''}</small>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 年末年始やお盆を、まとめて休みにする
function Span() {
  const { st } = useApp(), y = +st.date.slice(0, 4) - (st.date.slice(5) <= '01-03' ? 1 : 0), first = `${y}-12-29`;
  const [f, setF] = useState({ from: first < st.date ? st.date : first, to: `${y + 1}-01-03`, vendors: true }), on = k => ({ min: st.date, value: f[k], onChange: e => setF({ ...f, [k]: e.target.value }) });
  const save = off => tryToast(c => E.setSpan(c, { ...f, off }), `${md(f.from)}〜${md(f.to)}を${off ? '休みにしました' : 'いつもの休みに戻しました'}`);
  return (
    <>
      <h3 style={{ marginTop: 20 }}>まとめて休みにする</h3>
      <div className="spanf">
        <label>始まり<input type="date" {...on('from')} /></label>
        <label>終わり<input type="date" {...on('to')} /></label>
        <label className="ck"><input type="checkbox" checked={f.vendors} onChange={e => setF({ ...f, vendors: e.target.checked })} />仕入れ先も同じにする</label>
        <button type="button" onClick={() => save(true)}>休みにする</button>
        <button type="button" onClick={() => save(false)}>いつもどおりに戻す</button>
      </div>
    </>
  );
}

export function Holidays() {
  const { st } = useApp(), [n, setN] = useState(0), now = st.date.slice(0, 7), save = (ch, msg) => tryToast(c => E.setCal(c, ch), msg);
  return (
    <section id="holiday">
      <h2>工場の休み</h2>
      <p>毎週の休みを選び、違う日だけ表の日付を押して入れ替えます。終わる見込みも、材料が届く日も、休みをとばして計算します。</p>
      <div className="row">
        <b>毎週の休み</b>
        <WeekPick label="毎週の休み" on={st.cal.week} onPick={week => save({ week }, '毎週の休みを変えました')} />
        <span className="chk"><label><input type="checkbox" checked={st.cal.hol} onChange={e => save({ hol: e.target.checked }, e.target.checked ? '祝日を休みにしました' : '祝日も働く日にしました')} />祝日も休み</label></span>
      </div>
      <Span />
      <div className="cals">
        <Month ym={addMonth(now, n)} />
        <Month ym={addMonth(now, n + 1)} />
      </div>
      <div className="row">
        <button type="button" disabled={!n} onClick={() => setN(n - 1)}>前の月</button>
        <button type="button" disabled={n >= 22} onClick={() => setN(n + 1)}>次の月</button>
      </div>
      <p className="sub" style={{ marginTop: 12 }}>勤怠を取り込んだ日は、勤怠のほうを使います。来年より先の春分の日と秋分の日は見込みです。</p>
    </section>
  );
}
