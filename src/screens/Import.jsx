// 加工帳（表計算の表）をまとめて取り込む
import { useMemo } from 'react';
import { setDraft } from '../actions.js';
import { E } from '../lib/engine.js';
import { readText } from '../lib/files.js';
import { useApp, app, commit } from '../store.js';
import { joinBr } from '../ui/bits.jsx';

const EXAMPLE =
  '現場,出荷時刻,部位,形,太さ,寸法,本数,出荷先\n北町倉庫,17:30,柱 帯筋,フープ,D10 SD295,450×450,80,見本建設\n北町倉庫,17:30,柱 主筋,まっすぐ,D22 SD345,3800,24,見本建設\n北町倉庫,17:30,ベース筋,コ曲げ,D13 SD295,250×1500×250,60,見本建設';
function readList(st, text) {
  const { rows, errors } = E.parseList(text, st.date);
  for (const r of rows) {
    const e = E.routeError(st, r);
    if (e) errors.push(`${r.part}：${e}`);
  }
  return { rows, errors };
}
export default function Import() {
  const { st, draft } = useApp(),
    text = draft.iText,
    { rows, errors } = useMemo(() => readList(app.st, text), [text, st.date]),
    ok = !!rows.length && !errors.length;
  const setText = iText => setDraft({ iText });
  const take = () => {
    const c = structuredClone(app.st),
      l = readList(c, text);
    if (!l.rows.length || l.errors.length) return;
    for (const r of l.rows) E.addJob(c, { ...r, siteId: E.siteFor(c, r.site, r.due, r.date, E.clientFor(c, r.client)).id });
    setText('');
    commit(c, `${l.rows.length}件を取り込みました`, ['絵符を印刷する', 'tags']);
  };
  const noG = rows.filter(r => r.noG);
  return (
    <>
      <h1>加工帳をまとめて取り込む</h1>
      <p className="sub">
        1行に「現場, 出荷, 部位, 形, 太さ, 寸法, 本数」の順で入れます。8つ目に出荷先を足せます。鋼種は、太さの欄に「D22
        SD345」のように続けて書きます。出荷は「15:30」なら今日、「12/26 15:30」なら日付の指定です。Excelの表をそのまま貼り付けても読めます。
      </p>
      <label>
        CSVファイル
        <input
          type="file"
          accept=".csv,.txt"
          onChange={async e => {
            const f = e.target.files[0];
            if (f) setText(await readText(f));
          }}
        />
      </label>
      <p style={{ marginTop: 10 }}>
        <textarea
          rows="5"
          aria-label="加工帳の内容"
          placeholder="北町倉庫,17:30,柱 帯筋,フープ,D10 SD295,450×450,80"
          value={text}
          onChange={e => setText(e.target.value)}
        />
      </p>
      <div aria-live="polite">
        {errors.length ? (
          <p className="bad">{joinBr(errors)}</p>
        ) : rows.length ? (
          <>
            <p>
              {rows.length}件、{new Set(rows.map(r => r.site)).size}現場を読み取りました。
            </p>
            {noG.length > 0 && (
              <p className="bad">
                鋼種が書かれていない加工が{noG.length}件あります。{[...new Set(noG.map(r => `D${r.dia}は${r.g}`))].join('、')}
                として取り込みます。違うときは、太さの欄に書き足してください。
              </p>
            )}
          </>
        ) : null}
      </div>
      <div className="row">
        <button className="go" disabled={!ok} onClick={take}>
          {ok ? `${rows.length}件を取り込む` : '取り込む'}
        </button>
        <button onClick={() => setText(EXAMPLE)}>見本を入れる</button>
      </div>
    </>
  );
}
