import { useSyncExternalStore, useRef, useState, useLayoutEffect } from 'react';

const THIN = matchMedia('(max-width:760px)');
const watch = f => {
  THIN.addEventListener('change', f);
  return () => THIN.removeEventListener('change', f);
};
export const useThin = () => useSyncExternalStore(watch, () => THIN.matches);

// 横に長い表。スマホでは、1行を1枚の札のように並べる。見出し（1行目）の言葉を各欄に持たせ、CSSで見せる
export function CardTable({ className = '', children, ...props }) {
  const ref = useRef(null), thin = useThin(), [cards, setCards] = useState(false);
  useLayoutEffect(() => {
    const [head, ...rows] = ref.current.rows, ok = thin && !!head && [...head.cells].every(c => c.tagName === 'TH');
    setCards(ok);
    if (!ok) return;
    const names = [...head.cells].map(c => (c.firstChild?.nodeType === 3 ? c.firstChild.textContent : c.firstElementChild?.textContent || ''));
    for (const r of rows) {
      let i = 0;
      for (const c of r.cells) {
        if (i && names[i] && (c.textContent.trim() || c.querySelector('input,select'))) c.dataset.l = names[i];
        else delete c.dataset.l;
        i += c.colSpan;
      }
    }
  });
  return (
    <table ref={ref} className={`${className}${cards ? ' cd' : ''}`.trim() || undefined} {...props}>
      <tbody>{children}</tbody>
    </table>
  );
}
