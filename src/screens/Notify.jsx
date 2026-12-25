// PLCの通信が切れたときの知らせ方。設定は中継プログラムが持っている
import { useEffect, useState, Fragment, useRef } from 'react';
import { mc } from '../lib/factory.js';
import { clk, secs } from '../lib/format.js';
import { store, DESKTOP } from '../lib/storage.js';
import { noteCall, deskOn } from '../plc.js';
import { emit, useApp, toast, app, fail } from '../store.js';
import { orElse, joinBr, Pick, Err } from '../ui/bits.jsx';

const HELP = {
  slack: 'Slackの「Incoming Webhooks」で作ったURLを貼ります。',
  teams: 'Teamsの「ワークフロー」で、Webhookを受けてチャネルに投稿するものを作り、そのURLを貼ります。',
  gchat: 'Google Chatのスペースの「アプリと統合」で、Webhookを追加したURLを貼ります。',
};
const setDesk = async on => {
  if (on && Notification.permission !== 'granted') await Notification.requestPermission();
  store(DESKTOP, on);
  emit();
};
export default function Notify() {
  const { note } = useApp();
  useEffect(() => {
    noteCall();
    const t = setInterval(() => noteCall(), 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <>
      <h1>PLCの通信が切れたときの知らせ方</h1>
      <p>この画面にはポップアップを出します。下の通知先には、この画面を閉じていても送ります。</p>
      <h2>通知先</h2>
      {note ? (
        <>
          <Dests />
          <AddDest />
          <h2>知らせるタイミング</h2>
          <Settings />
          <h2>通信断の記録</h2>
          <History />
        </>
      ) : (
        <p className="sub">読み込んでいます。</p>
      )}
    </>
  );
}
function Dests() {
  const { note } = useApp(),
    [del, setDel] = useState(0);
  const remove = id => {
    if (del !== id) return setDel(id);
    setDel(0);
    noteCall({ do: 'remove', id }).then(e => (e ? fail(e) : toast('通知先を削除しました', false)));
  };
  const test = id => {
    setDel(0);
    toast('送信しています', false);
    noteCall({ do: 'test', id }).then(e => {
      const d = app.note.dest.find(d => d.id === id);
      (e || d.last.err ? fail : toast)(
        e || (d.last.err ? d.name + 'に送れませんでした。' + d.last.err : d.name + 'に送信しました。届いているか確かめてください'),
        false,
      );
    });
  };
  return (
    <>
      {note.unsaved ? <p className="bad">設定をファイルに保存できていません。中継プログラムを止めると、今の設定は消えます。</p> : null}
      {note.dest.length ? (
        <table>
          <tbody>
            {note.dest.map(d => (
              <tr key={d.id}>
                <td>
                  <b>{d.name}</b>
                  {d.on ? '' : '（休止中）'}
                  <br />
                  <span className="sub">
                    {note.kinds[d.kind]}、{d.url}
                  </span>
                  {d.last ? (
                    <>
                      <br />
                      <span className={d.last.err ? 'bad' : 'sub'}>
                        {clk(d.last.t)} {d.last.err || '送信しました'}
                      </span>
                    </>
                  ) : null}
                </td>
                <td>
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button onClick={() => test(d.id)}>テスト送信</button>
                    <button
                      onClick={() => {
                        setDel(0);
                        noteCall({ do: 'on', id: d.id, on: !d.on });
                      }}
                    >
                      {d.on ? '休止する' : '再開する'}
                    </button>
                    <button onClick={() => remove(d.id)}>{del === d.id ? '本当に削除する' : '削除'}</button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>まだありません。追加するまでは、この画面のポップアップだけで知らせます。</p>
      )}
    </>
  );
}

function Settings() {
  const { note } = useApp(),
    den = 'Notification' in window && Notification.permission === 'denied';
  return (
    <>
      <p>切れてから知らせるまで</p>
      <div className="pick" role="group" aria-label="切れてから知らせるまで">
        {note.waits.map((w, i) => (
          <button key={i} onClick={() => noteCall({ do: 'set', wait: w })} aria-pressed={w === note.wait}>
            {secs(w)}
          </button>
        ))}
      </div>
      <p style={{ marginTop: 20 }}>通信が戻ったとき</p>
      <div className="pick" role="group" aria-label="通信が戻ったとき">
        <button onClick={() => noteCall({ do: 'set', up: true })} aria-pressed={note.up}>
          通知先にも知らせる
        </button>
        <button onClick={() => noteCall({ do: 'set', up: false })} aria-pressed={!note.up}>
          知らせない
        </button>
      </div>
      <p style={{ marginTop: 20 }}>このパソコンの通知（ほかの画面を見ているとき用）</p>
      <div className="pick" role="group" aria-label="このパソコンの通知">
        <button onClick={() => setDesk(true)} aria-pressed={deskOn()} disabled={den}>
          出す
        </button>
        <button onClick={() => setDesk(false)} aria-pressed={!deskOn()}>
          出さない
        </button>
      </div>
      {den ? <p className="sub">ブラウザで通知が禁止されています。アドレス欄の左のマークから許可してください。</p> : null}
    </>
  );
}

function History() {
  const { note } = useApp();
  return note.log.length ? (
    <table>
      <tbody>
        {note.log.map((l, n) => (
          <tr key={n}>
            <td>
              {clk(l.type === 'down' ? l.items[0].since : l.items[0].until)}
              <br />
              <b className={l.type === 'down' ? 'bad' : ''}>{l.type === 'down' ? '通信断' : '復旧'}</b>{' '}
              {l.items.map(i => i.name || mc(i.id)?.name || i.id).join('、')}
            </td>
            <td>
              {orElse(
                joinBr(
                  l.sent.map((s, i) => (
                    <Fragment key={i}>
                      {s.name}：
                      {s.state === 'ok' ? (
                        '送信しました'
                      ) : (
                        <>
                          <span className="bad">{s.state === 'ng' ? '送れませんでした' : s.err ? '送り直しています' : '送信中'}</span>
                          {s.err ? (
                            <>
                              <br />
                              <span className="sub">{s.err}</span>
                            </>
                          ) : null}
                        </>
                      )}
                    </Fragment>
                  )),
                ),
                <span className="sub">通知先には送っていません</span>,
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  ) : (
    <p className="sub">まだありません。</p>
  );
}

function AddDest() {
  const { note } = useApp(),
    [f, setF] = useState({ kind: 'slack', name: '', url: '' }),
    [er, setEr] = useState(''),
    box = useRef(null);
  const submit = async e => {
    e.preventDefault();
    const er = await noteCall({ do: 'add', ...f });
    setEr(er);
    if (er) return;
    setF({ ...f, name: '', url: '' });
    box.current.open = false;
    toast('通知先を追加しました。テスト送信で届くか確かめてください', false);
  };
  return (
    <details ref={box}>
      <summary>通知先を追加する</summary>
      <form noValidate style={{ maxWidth: 560 }} onSubmit={submit}>
        <Pick label="種類" items={Object.entries(note.kinds)} value={f.kind} onPick={kind => setF({ ...f, kind })} />
        <p className="sub">{HELP[f.kind]}</p>
        <label>
          名前
          <input
            maxLength={40}
            autoComplete="off"
            placeholder="例 工場の連絡チャンネル"
            value={f.name}
            onChange={e => setF({ ...f, name: e.target.value })}
          />
        </label>
        <label style={{ marginTop: 12 }}>
          Webhook URL
          <input
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://"
            value={f.url}
            onChange={e => setF({ ...f, url: e.target.value })}
          />
        </label>
        <Err style={{ marginTop: 8 }}>{er}</Err>
        <button className="go">追加する</button>
      </form>
    </details>
  );
}
