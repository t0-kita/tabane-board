// 鉄筋の形。節を破線で重ねて描く。L は寸法を書く位置 [x, y, 寄せ]
import { E } from '../lib/engine.js';
import { num } from '../lib/format.js';
import { qr } from '../lib/qr.js';

const LINE = { I: 'M20 60H220', L: 'M20 90H220V35', U: 'M30 25V95H210V25', H: 'M58 30H182V96H58Z', Z: 'M20 95H120V30H220', V: 'M20 95H135L200 30', M: 'M15 95H70V30H170V95H225', K: 'M220 85H50A20 20 0 0 1 50 45H85', W: 'M85 45H50A20 20 0 0 0 50 85H190A20 20 0 0 0 190 45H155', C: 'M56 31L31 56A20 20 0 0 0 45 90H195A20 20 0 0 0 209 56L184 31' };
const TEXT = { I: [[120, 42]], L: [[110, 78], [200, 65, 'end']], U: [[42, 62, 'start'], [120, 84], [198, 62, 'end']], H: [[104, 86], [172, 62, 'end']], Z: [[65, 83], [130, 82, 'start'], [180, 52]], V: [[75, 83], [158, 52, 'end']], M: [[33, 115], [80, 84, 'start'], [120, 52]], K: [[145, 73]], W: [[120, 73]], C: [[120, 78]] };
export const Shape = ({ sh, dims, cls }) => (
  <svg className={cls} viewBox="0 0 240 120" role="img" aria-label={E.SHAPES[sh].name}>
    <g fill="none" stroke="currentColor" strokeLinejoin="round">
      <path d={LINE[sh]} strokeWidth="5" />
      <path d={LINE[sh]} strokeWidth="9" strokeDasharray="2 6" />
      {sh === 'H' && <path d="M58 42L78 58M70 30L90 46" strokeWidth="5" />}
    </g>
    {dims && TEXT[sh].map(([x, y, a], i) => (
      <text key={i} x={x} y={y} textAnchor={a || 'middle'} fontSize="17" fontWeight="700" fill="currentColor">{dims[i] > 0 ? num(dims[i]) : ''}</text>
    ))}
  </svg>
);

// 絵符のQRコード。まわりの白（4マス）も読み取りに要る
export function Qr({ text }) {
  const d = qr(text).flatMap((r, y) => r.map((v, x) => (v ? `M${x + 4} ${y + 4}h1v1h-1z` : ''))).join('');
  return <svg className="c" viewBox="0 0 29 29" shapeRendering="crispEdges" role="img" aria-label={`${text}のQRコード`}><path fill="#fff" d="M0 0h29v29H0z" /><path fill="#000" d={d} /></svg>;
}
