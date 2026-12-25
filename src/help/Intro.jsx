// 初めて開いた人に、何のアプリかを先に見せる。「次からは表示しない」を選ぶまで、開くたびに出す
import { useState, useEffect } from 'react';
import { load, INTRO, store } from '../lib/storage.js';
import { app, closeDlg } from '../store.js';
import { tourAct } from '../tour.js';
import { Dialog } from '../ui/Dialog.jsx';

export function IntroDialog() {
  const [skip, setSkip] = useState(load(INTRO, 0) === 1);
  useEffect(
    () => () => {
      app.fresh = false;
    },
    [],
  );
  return (
    <Dialog name="intro" className="wide" aria-labelledby="introH">
      <h2 id="introH">鉄筋加工場の、見積から請求までを管理するデモアプリです</h2>
      <p>
        ビルや学校のコンクリートの中には、鉄筋が入っています。加工場は、図面どおりに切って曲げた鉄筋を、工事の現場へ届けます。遅れると、現場の工事が止まってしまいます。
      </p>
      <ol className="flow4">
        <li>
          <svg viewBox="0 0 110 70" aria-hidden="true">
            <g stroke="currentColor" strokeWidth="5">
              <path d="M8 24H102M8 38H58M70 38H102" />
            </g>
            <path d="M64 28V52" stroke="var(--run)" strokeWidth="3" strokeDasharray="4 3" />
          </svg>
          切る
        </li>
        <li>
          <svg viewBox="0 0 110 70" aria-hidden="true">
            <path d="M30 14H80V56H30Z" fill="none" stroke="currentColor" strokeWidth="5" strokeLinejoin="round" />
          </svg>
          曲げる
        </li>
        <li>
          <svg viewBox="0 0 110 70" aria-hidden="true">
            <path d="M8 20H102M8 28H102M8 36H102" stroke="currentColor" strokeWidth="5" />
            <path d="M42 14V42" stroke="var(--run)" strokeWidth="4" />
            <path d="M42 40L34 48V66H64V48L56 40Z" fill="var(--tag)" stroke="currentColor" strokeWidth="2" />
          </svg>
          束ねて荷札を付ける
        </li>
        <li>
          <svg viewBox="0 0 110 70" aria-hidden="true">
            <path d="M10 20H68V48H10ZM72 28H88L100 40V48H72Z" fill="none" stroke="currentColor" strokeWidth="4" strokeLinejoin="round" />
            <g fill="var(--bg)" stroke="currentColor" strokeWidth="4">
              <circle cx="28" cy="52" r="7" />
              <circle cx="84" cy="52" r="7" />
            </g>
          </svg>
          現場へ届ける
        </li>
      </ol>
      <p>
        見本の工場では今、<b>機械の停止・材料の不足・出荷の遅れ</b>の3つが同時に起きています。ボタンを順に押して、解決してみてください。
      </p>
      <div className="row">
        <button className="go" onClick={() => tourAct.start()}>
          3つの問題を解決してみる
        </button>
        <button onClick={() => closeDlg('intro')}>自分で見てまわる</button>
        <a href="#about">このアプリについて</a>
      </div>
      <div className="chk" style={{ marginTop: 10 }}>
        <label>
          <input
            type="checkbox"
            checked={skip}
            onChange={e => {
              setSkip(e.target.checked);
              store(INTRO, e.target.checked ? 1 : 0);
            }}
          />
          次からは表示しない
        </label>
      </div>
      <p className="sub" style={{ margin: '6px 0 0' }}>
        会社・現場・人・金額は、すべて架空の見本です。
      </p>
    </Dialog>
  );
}
