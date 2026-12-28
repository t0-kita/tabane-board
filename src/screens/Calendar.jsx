// Teamsの予定表とのつなぎ方
import { useState } from 'react';
import { copyText } from '../lib/files.js';
import { toast, useApp } from '../store.js';
import { tmBack, tm, tmOk, tmConnect, tmSync, tmLogin, tmKinds, tmOff } from '../teams.js';
import { Err } from '../ui/bits.jsx';

export const KINDS = [
  ['ship', '出荷と配車'],
  ['event', '点検などの予定'],
  ['arrive', '材料の入荷日'],
  [
    'work',
    <>
      機械ごとの加工
      <br />
      <span className="sub">時刻は見込みなので、進み具合でずれます。</span>
    </>,
  ],
];
export const KindBoxes = ({ on, onChange }) =>
  KINDS.map(([k, t]) => (
    <label key={k} className="ck2">
      <input
        type="checkbox"
        checked={on.includes(k)}
        onChange={e => onChange(KINDS.map(x => x[0]).filter(x => (x === k ? e.target.checked : on.includes(x))))}
      />
      <span>{t}</span>
    </label>
  ));
const copy = () => copyText(tmBack(), () => toast('URLをコピーしました', false), 'コピーできませんでした。URLを選んでコピーしてください。');
export default function Calendar() {
  useApp();
  const [f, setF] = useState({ client: tm.client || '', tenant: tm.tenant || '' }),
    ok = tmOk(),
    on = ok && tm.on,
    id = { autoComplete: 'off', spellCheck: false, placeholder: '00000000-0000-0000-0000-000000000000' };
  return (
    <>
      <h1>{!on ? 'Teamsの予定表とつなぐ' : tm.token ? 'Teamsの予定表とつながっています' : 'もう一度ログインしてください'}</h1>
      <p>
        {!ok
          ? 'この開き方では、つなげません。パソコンのタバネのフォルダーにある「start.bat」から開いてください。データは「設定」の「バックアップ」で移せます。'
          : !on
            ? '出荷や点検の予定が、Teamsの予定表に自動で入ります。変わった分も1分ほどで伝わります。この画面を開いている間だけ動きます。'
            : tm.token
              ? tm.busy
                ? '反映しています。'
                : tm.at
                  ? `最後に反映したのは ${tm.at} です。${tm.n}件の予定が入っています。`
                  : 'まだ反映していません。'
              : 'ログインは、画面を閉じるか、24時間ほどたつと切れます。'}
      </p>
      <Err>{ok ? tm.error : ''}</Err>
      {ok && !on && (
        <>
          <form
            noValidate
            style={{ maxWidth: 560 }}
            onSubmit={e => {
              e.preventDefault();
              tmConnect(f.client.trim(), f.tenant.trim());
            }}
          >
            <label>
              アプリケーション（クライアント）ID
              <input {...id} value={f.client} onChange={e => setF({ ...f, client: e.target.value })} />
            </label>
            <label style={{ marginTop: 12 }}>
              ディレクトリ（テナント）ID
              <input {...id} value={f.tenant} onChange={e => setF({ ...f, tenant: e.target.value })} />
            </label>
            <p className="row" style={{ marginTop: 14 }}>
              <button className="go">Microsoftにログインしてつなぐ</button>
            </p>
          </form>
          <HowTo />
        </>
      )}
      {on && (
        <>
          <p className="row">
            {tm.token ? (
              <button disabled={tm.busy} onClick={tmSync}>
                今すぐ反映する
              </button>
            ) : (
              <button className="go" disabled={tm.busy} onClick={() => tmLogin(false)}>
                Microsoftにログインする
              </button>
            )}
          </p>
          <h2>入れる予定</h2>
          <KindBoxes on={tm.kinds} onChange={tmKinds} />
          <h2>見る場所</h2>
          <p>
            Teamsの「予定表」を開き、左の予定表の一覧で「タバネ」にチェックを付けます。見当たらないときは、一覧をすべて表示してください。
          </p>
          <p className="sub">
            入るのは、ログインした人の予定表です。ほかの人にも見せるときは、Outlookで「タバネ」の予定表を共有します。招待のメールは送りません。Teamsの側で直した内容は、このアプリには戻りません。
          </p>
          <p>
            <button onClick={tmOff}>つなぐのをやめる</button>
          </p>
        </>
      )}
    </>
  );
}
const HowTo = () => (
  <details id="tmD">
    <summary>2つのIDの用意のしかた（会社のMicrosoft 365の管理者向け）</summary>
    <ol>
      <li>Microsoft Entra管理センターの「アプリの登録」で「新規登録」を選び、名前を「タバネ」にします。</li>
      <li>アカウントの種類は、自社の組織だけを選びます。</li>
      <li>
        リダイレクトURIの種類は「シングルページ アプリケーション (SPA)」にして、次のURLをそのまま入れます。
        <br />
        <b style={{ overflowWrap: 'anywhere' }}>{tmBack()}</b>{' '}
        <button type="button" onClick={copy}>
          コピーする
        </button>
      </li>
      <li>
        「APIのアクセス許可」で、Microsoft Graph の「委任されたアクセス許可」から Calendars.ReadWrite
        を追加します。会社の決まりによっては、管理者の同意も必要です。
      </li>
      <li>「概要」に出る2つのIDを、上の欄に入れます。シークレットは作りません。</li>
    </ol>
  </details>
);
