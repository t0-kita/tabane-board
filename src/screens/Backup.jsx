// バックアップと復元。作ったものが、そのまま戻せることを確かめてから渡す
import { useState, useMemo } from 'react';
import { canShow } from '../check.jsx';
import { E } from '../lib/engine.js';
import { EMB } from '../lib/env.js';
import { saveFile, copyText } from '../lib/files.js';
import { nowText, md } from '../lib/format.js';
import { store, BACKUP, load } from '../lib/storage.js';
import { ToScope } from '../help/Scope.jsx';
import { app, toast, useApp, commit, fail } from '../store.js';
import { Details } from '../ui/Details.jsx';

function make() {
  const t = E.makeBackup(app.st, nowText());
  try {
    E.readBackup(t);
    return t;
  } catch {
    fail('いまのデータに、戻せない内容が含まれています。保存できませんでした。');
  }
}
const saved = msg => {
  store(BACKUP, nowText());
  toast(msg, false);
};
const toFile = () => {
  const t = make();
  if (t && saveFile(`タバネ_${nowText().replace(' ', '_').replace(':', '')}.json`, t, 'application/json'))
    saved('バックアップを作りました。ダウンロードの中を確かめてください');
};
const toClip = () => {
  const t = make();
  if (t)
    copyText(
      t,
      () => saved('コピーしました。メモ帳などに貼り付けて残してください'),
      'コピーできませんでした。ブラウザのコピー許可を確認してください。',
    );
};
export default function Backup() {
  useApp();
  const [text, setText] = useState(''),
    [from, setFrom] = useState(''),
    [round, setRound] = useState(0),
    at = load(BACKUP, '');
  const read = (t, src) => {
      setText(t);
      setFrom(src);
    },
    clear = () => {
      read('', '');
      setRound(round + 1);
    };
  const [b, er] = useMemo(() => {
    if (!text.trim()) return [];
    try {
      return [E.readBackup(text)];
    } catch (x) {
      return [null, x.message];
    }
  }, [text]);
  const load2 = () => {
    clear();
    if (canShow(b.st)) commit(b.st, 'バックアップの内容に戻しました');
    else fail('このバックアップは画面に出せないため、元のままにしました。');
  };
  return (
    <>
      <h1>バックアップ</h1>
      <p>データは、このブラウザの中だけにあります。閲覧の履歴を消したり、パソコンを替えたりする前に保存してください。</p>
      <p className="sub">別の端末と同じデータを見る仕組みは、デモには入れていません。<ToScope />をまとめました。</p>
      <h2>保存する</h2>
      <p>{at ? `最後に保存したのは ${at} です。` : 'まだ一度も保存していません。'}</p>
      <p className="row">
        <button className="go" onClick={toFile}>
          ファイルに保存する
        </button>
      </p>
      <p className="sub">勤怠、取引先、金額も入っています。人に渡すときは気をつけてください。</p>
      <h2>元に戻す</h2>
      <p>
        <label style={{ maxWidth: 420 }}>
          バックアップのファイル
          <input
            key={round}
            type="file"
            accept=".json"
            onChange={async e => {
              const f = e.target.files[0];
              read(!f ? '' : f.size > 20e6 ? 'x' : await f.text(), 'file');
            }}
          />
        </label>
      </p>
      <div aria-live="polite">{er ? <p className="bad">{er}</p> : b && <Preview b={b} load={load2} clear={clear} />}</div>
      <Details defaultOpen={EMB} summary="ファイルを使えないとき">
        <p className="sub">内容をコピーして、メモ帳などに貼り付けて残せます。戻すときは、下の欄に貼り付けます。</p>
        <p className="row">
          <button onClick={toClip}>内容をコピーする</button>
        </p>
        <label>
          コピーした内容
          <textarea rows="4" value={from === 'paste' ? text : ''} onChange={e => read(e.target.value, 'paste')} />
        </label>
      </Details>
    </>
  );
}
function Preview({ b, load, clear }) {
  const { st } = useApp();
  const c = (n, s, f) => (
      <tr>
        <td>{n}</td>
        <td className="n">{f(st)}</td>
        <td className="n">
          <b>{f(s)}</b>
        </td>
      </tr>
    ),
    row = (n, f) => c(n, b.st, f);
  return (
    <>
      <p>
        <b>{b.at || '日時不明'} に保存したバックアップです。</b>
      </p>
      <table style={{ maxWidth: 560 }}>
        <tbody>
          <tr>
            <th />
            <th className="n">いま</th>
            <th className="n">戻したあと</th>
          </tr>
          {row('アプリの日付', s => md(s.date))}
          {row('現場', s => s.sites.length + '件')}
          {row('加工', s => s.jobs.length + '件')}
          {row('請求書', s => s.bills.length + '件')}
          {row('取引先', s => s.clients.length + s.vendors.length + '件')}
        </tbody>
      </table>
      <p>いまの内容は、すべて入れ替わります。残したいときは、先に「ファイルに保存する」を押してください。</p>
      <p className="row">
        <button className="go" onClick={load}>
          この内容に戻す
        </button>
        <button onClick={clear}>やめる</button>
      </p>
    </>
  );
}
