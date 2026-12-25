// 小さな部品
import { Fragment } from 'react';
import { E } from '../lib/engine.js';
import { tone, LABEL, statusName } from '../lib/factory.js';
import { per } from '../lib/format.js';

export const joinBr = list => list.map((x, i) => <Fragment key={i}>{i > 0 && <br />}{x}</Fragment>);
export const orElse = (list, alt) => (list.some(Boolean) ? list : alt);
export const Err = ({ children, ...p }) => <p className="bad" role="alert" {...p}>{children}</p>;

// 状態は、色だけでなく形でも見分けられるようにする
const ICON = { run: 'M5 3l9 5-9 5z', setup: 'M2 7h12v2H2zM4 3h2v10H4zM10 3h2v10h-2z', stop: 'M3 3h10v10H3z', material: 'M8 1l7 13H1zM7 6v4h2V6zm0 5v2h2v-2z', lost: 'M3 1l12 12-2 2L1 3zM13 1L1 13l2 2L15 3z', wait: 'M3 7h2v2H3zM7 7h2v2H7zM11 7h2v2h-2z' };
export const Icon = ({ k }) => (
  <svg className="ic" viewBox="0 0 16 16" aria-hidden="true">
    <path d={ICON[k] || ICON.wait} fillRule="evenodd" />
  </svg>
);
export const Stat = ({ m }) => (
  <span className={`stt ${tone(m)}`}>
    <Icon k={m.stop ? 'stop' : m.status} />
    {m.stop ? LABEL.stop : statusName(m)}
  </span>
);
// トラックの積み具合
export const Gauge = ({ label, v }) => (
  <span className="hg">
    {label}
    <span className="bar"><i style={{ width: `${Math.min(1, v) * 100}%` }} /></span>
    <b className={v > 1 + 1e-9 ? 'bad' : undefined}>{per(v)}</b>
  </span>
);
// 係数の帯。真ん中が標準で、右に伸びるほど長くかかる
export function KBar({ k }) {
  const w = Math.min(50, Math.abs(k - 1) * 50);
  return <span className="kb"><i style={{ left: `${k < 1 ? 50 - w : 50}%`, width: `${w}%` }} /></span>;
}
export const DiaOptions = () => E.DIAS.map(d => <option key={d} value={d}>D{d}</option>);
export const GradeOptions = () => E.GRADES.map(g => <option key={g}>{g}</option>);
export const LenOptions = ({ list }) => list.map(l => <option key={l} value={l}>{l / 1000}m</option>);
// 並んだボタンから1つ選ぶ。items は [値, 名前]
export const Pick = ({ label, items, value, onPick, ...p }) => (
  <div className="pick" role="group" aria-label={label} {...p}>
    {items.map(([v, t]) => <button key={v} type="button" aria-pressed={v === value} onClick={() => onPick(v)}>{t}</button>)}
  </div>
);
// 形の選択（いくつでも）
export const ShapeBoxes = ({ on, onChange }) => Object.keys(E.SHAPES).map(k => (
  <label key={k}>
    <input type="checkbox" checked={on.includes(k)} onChange={e => onChange(e.target.checked ? [...on, k] : on.filter(x => x !== k))} />
    {E.SHAPES[k].name}
  </label>
));
