// 小窓。openDlg(名前) で開き、Esc・closeDlg(名前) で閉じる。data-focus を付けた欄に最初のカーソルを置く
import { useRef, useLayoutEffect } from 'react';
import { closeDlg } from '../store.js';

export function Dialog({ name, children, ...props }) {
  const ref = useRef(null);
  useLayoutEffect(() => {
    const d = ref.current;
    d.showModal();
    d.querySelector('[data-focus]')?.focus();
    return () => d.close();
  }, []);
  // close の知らせは遅れて届くので、もう開き直していたら無視する
  return (
    <dialog ref={ref} onClose={e => e.target === ref.current && !ref.current.open && closeDlg(name)} {...props}>
      {children}
    </dialog>
  );
}
