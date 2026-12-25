// 使い方と用語
import { useState, Fragment } from 'react';
import { act } from '../actions.js';
import { wordMap, GUIDE, WordList, Steps } from './guide.jsx';
import { VN } from '../nav.js';
import { useApp } from '../store.js';
import { orElse } from '../ui/bits.jsx';

const kana = t =>
  t
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
export default function Word() {
  const { plc } = useApp(),
    [text, setText] = useState(''),
    k = kana(text.trim()),
    W = wordMap(),
    hit = w => !k || kana(w.slice(0, 4).join(' ')).includes(k);
  let no = 0;
  // 探しているときは、見つかった言葉だけを出す
  const list = orElse(
    GUIDE.map(([t, v, flow, how, ws], i) => {
      const l = ws.map(w => W.get(w)).filter(hit),
        n = flow ? ++no + '. ' : '';
      return k ? (
        l.length ? (
          <Fragment key={i}>
            <h2>
              {n}
              {t}
            </h2>
            <WordList list={l} />
          </Fragment>
        ) : null
      ) : (
        <div className="gd" key={t}>
          <h2>
            {n}
            {t}
          </h2>
          <Steps list={how} />
          {flow || v === 'board' ? (
            <p>
              <a href={`#${v}`}>「{VN[v]}」を開く</a>
            </p>
          ) : null}
          <details id={`gd-${i}`}>
            <summary>ここで使う言葉（{l.length}）</summary>
            <WordList list={l} />
          </details>
        </div>
      );
    }),
    <p>見つかりません。ひらがなや、短い言葉でも探せます。</p>,
  );
  return (
    <>
      <h1>使い方と用語</h1>
      {!plc || plc === 'wait' ? (
        <p className="row">
          <button className="go" onClick={() => act.intro()}>
            はじめての方へ
          </button>
          <span className="sub">鉄筋の仕事を知らなくても、3つの問題を解決する体験ができます</span>
        </p>
      ) : null}
      <p>まず「ダッシュボード」の見かた、そのあとは仕事の流れの順です。言葉の意味は、使う場面ごとにまとめています。</p>
      <p>
        <label style={{ maxWidth: 340 }}>
          言葉を探す
          <input type="search" autoComplete="off" placeholder="例 絵符、段取り" value={text} onChange={e => setText(e.target.value)} />
        </label>
      </p>
      <div aria-live="polite">{list}</div>
    </>
  );
}
