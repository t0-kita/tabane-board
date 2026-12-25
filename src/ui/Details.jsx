// 開け閉めできる明細。lazy なら、開いたときに初めて中身を作る（件数が多いと重いので）
import { useState } from 'react';

export function Details({ defaultOpen = false, lazy = false, summary, children, ...props }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <details open={open} onToggle={e => e.target === e.currentTarget && setOpen(e.currentTarget.open)} {...props}>
      <summary>{summary}</summary>
      {(!lazy || open) && (typeof children === 'function' ? children() : children)}
    </details>
  );
}
