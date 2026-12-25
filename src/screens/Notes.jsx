// 納品書の一覧
import { showPaper } from '../actions.js';
import { E } from '../lib/engine.js';
import { NOTE } from '../lib/env.js';
import { nS } from '../lib/factory.js';
import { md, hm, num } from '../lib/format.js';
import { openDlg, useApp } from '../store.js';
import { CardTable } from '../ui/CardTable.jsx';
import { Details } from '../ui/Details.jsx';

export default function Notes() {
  const { st } = useApp();
  const l = st.sites
      .filter(s => s.shippedAt)
      .sort((a, b) => (a.shippedOn < b.shippedOn ? 1 : a.shippedOn > b.shippedOn ? -1 : b.shippedAt - a.shippedAt)),
    n = l.filter(s => s.shippedOn === st.date).length;
  return (
    <>
      <h1>{n ? `今日は${n}現場を出荷しました` : '今日の出荷はまだありません'}</h1>
      <p className="row"><button onClick={() => openDlg('trace')}>番号から束をたどる</button></p>
      {l.length ? (
        <div className="scroll">
          <CardTable className="mid" style={{ minWidth: 600 }}>
            <tr>
              <th>出荷した日時</th>
              <th>現場</th>
              <th>出荷先</th>
              <th className="n">重さ</th>
              <th />
            </tr>
            {l.slice(0, 100).map(s => {
              const n = E.noteOf(st, s);
              return (
                <tr key={s.id}>
                  <td>
                    {md(s.shippedOn)} {hm(s.shippedAt)}
                  </td>
                  <td>
                    <b>{nS(s)}</b>
                    {s.note?.hand ? (
                      <Details summary={`絵符を読まずに積んだ束 ${s.note.hand.length}束`}>
                        <span className="sub">{s.note.hand.map(x => `${x.tag}（${x.by}）`).join('、')}</span>
                      </Details>
                    ) : null}
                  </td>
                  <td>{n.client || '未定'}</td>
                  <td className="n">{num(n.kg)}kg</td>
                  <td className="n">
                    <button onClick={() => showPaper({ kind: 'note', id: s.id })} aria-label={`${s.name}の${NOTE}`}>
                      {NOTE}
                    </button>{' '}
                    <button onClick={() => openDlg('trace', { jobs: st.jobs.filter(j => j.siteId === s.id && j.count).map(j => j.id) })} aria-label={`${s.name}の束をたどる`}>束をたどる</button>
                  </td>
                </tr>
              );
            })}
          </CardTable>
        </div>
      ) : (
        <p>「積み込み」で出荷すると、ここから納品書を出せます。</p>
      )}
    </>
  );
}
