// その場で書き換えられる欄。打っている途中は手元で持ち、確定したとき（Enter、欄を離れる、日付を選ぶ）だけ onCommit に渡す。
// onCommit が断ったとき（文を返したとき）は、元の値に戻る
import { useRef, useState, useEffect } from 'react';

export function Field({ value, onCommit, ...props }) {
  const ref = useRef(null), commit = useRef(onCommit), [text, setText] = useState(null);
  commit.current = onCommit;
  useEffect(() => {
    // React の onChange は1文字ごとに動くので、確定の合図はブラウザの change を直接聞く
    const el = ref.current, done = () => {
      commit.current(el.value, el);
      setText(null);
    };
    el.addEventListener('change', done);
    return () => el.removeEventListener('change', done);
  }, []);
  return <input ref={ref} {...props} value={text ?? value} onChange={e => setText(e.target.value)} onBlur={() => setText(null)} />;
}
