// この束をたどる。絵符か納品書の番号から、使った材料と、加工の前後に変わったことを1枚で見る
import { useState } from 'react';
import { go } from '../actions.js';
import { E } from '../lib/engine.js';
import { nS, site, spec } from '../lib/factory.js';
import { hm, md, mins, num } from '../lib/format.js';
import { closeDlg, useApp } from '../store.js';
import { Details } from '../ui/Details.jsx';
import { Dialog } from '../ui/Dialog.jsx';
import { Err } from '../ui/bits.jsx';

const leave = v => { closeDlg('trace'); go(v); };

// 変化点1つの文
function What({ e, job }) {
  if (e.k === 'set') return <><b>{e.why === 'dia' ? '太さ替え' : '形替え'}</b>の段取り{e.from && (e.why === 'dia' ? `（D${e.from.dia} → D${job.dia}）` : `（${E.SHAPES[e.from.shape].name} → ${E.SHAPES[job.shape].name}）`)}</>;
  if (e.k === 'op') return <><b>担当が変わった</b>（{e.from}さん → {e.to}さん）</>;
  if (e.k === 'stop') return <><b>{e.before ? '加工の前に、機械が止まった' : '機械が止まった'}</b>（{e.why}、{e.sec === null ? 'まだ止まっています' : mins(e.sec)}）</>;
  return <><b>不良 {num(e.x.n)}本</b>（{e.x.why}、{E.FOUND[e.x.at]}{e.x.at === 'work' ? 'に' : 'で'}見つけた{e.x.heat && `、ヒート番号は ${e.x.heat} と記録`}）</>;
}

function Body({ job, tag }) {
  const { st } = useApp(), t = E.bundleTrace(st, job), s = site(job), u = E.bundles(job), n = u.length, of = u[0]?.of || n; // of＝分納で分ける前の束の数
  return (
    <>
      {s.note && <p>納品書 <b>{s.note.no}</b>、{md(s.shippedOn)} 出荷{s.note.client && `、${s.note.client} 様`}</p>}
      <h3>{tag || E.tagNo(job)} {job.part}</h3>
      <p className="sub">{nS(s)}、{spec(job)}、{num(job.count)}本{n > 1 && `（${n}束）`}{job.rev && <>。改訂{job.rev}で内容を直した加工です。<button type="button" className="lk" onClick={() => leave('revise')}>設計変更を見る</button></>}</p>
      {of > 1 && (job.issued || t.steps.some(x => x.from)) && <p>{tag ? `${+tag.split('-')[1]}束目を含む加工（全部で${of}束）の記録です。` : `${of}束をまとめた記録です。`}<b>束ごとには分けていません。</b></p>}
      <h3>使った材料{t.mats.length > 0 && <span className="est">{t.own ? '人が入力' : '推定'}</span>}</h3>
      {t.mats.length ? <>
        <ul className="ll trl">
          {t.mats.map((x, i) => (
            <li key={i}>
              <div>ヒート番号 <b>{x.heat || '不明'}</b>{x.heat && !t.own && '（推定）'}<br /><span className="sub">{x.lot ? `${md(x.lot.d)}に入荷、${x.lot.vendor || '仕入れ先は未定'}` : t.own ? '同じ番号の入荷の記録がありません' : '入荷を記録する前からあった材料です'}</span></div>
              <div className="n">{!x.lot ? <span className="sub">ミルシートは確認できません</span> : x.lot.sheet ? <>ミルシートあり{x.lot.cert && <><br /><span className="sub">{x.lot.cert}</span></>}</> : 'ミルシートはまだ'}</div>
            </li>
          ))}
        </ul>
        <p className="sub">{t.own ? '人が書き入れた番号です。' : 'お客様に答えるときは、推定であることを伝えてください。先に入荷した材料から使ったとみなした番号です。'}<button type="button" className="lk" onClick={() => leave('lots')}>入荷とミルシートを見る</button></p>
      </> : <p>まだ材料を出していません。</p>}
      <h3>加工した機械</h3>
      <ul className="ll trl">
        {t.steps.map(s => (
          <li key={s.m.id}>
            <div><b>{s.m.name}</b>{s.ops.length > 0 && `　${s.ops.map(x => x + 'さん').join('、')}`}<br /><span className="sub">{s.from ? `${md(s.from.d)} ${hm(s.from.t)}〜${s.to.d === s.from.d ? '' : md(s.to.d) + ' '}${hm(s.to.t)}` : s.done ? '時刻の記録はありません' : 'まだ始めていません'}</span></div>
            {s.m.kind !== 'hand' && (st.first.on || s.first) && (s.from || s.done > 0) && <div className="n sub">初品の確認<br />{!s.first ? '確認の記録なし' : s.first.auto ? `${md(s.first.d)} ${hm(s.first.t)} 自動で確認ずみ` : `${md(s.first.d)} ${hm(s.first.t)}${s.first.op ? ` ${s.first.op}さん` : ''}`}</div>}
          </li>
        ))}
      </ul>
      {!st.first.on && !t.steps.some(s => s.first) && <p className="sub">いまの設定では、初品の確認を使っていません。</p>}
      <h3>加工の前後で変わったこと</h3>
      {t.ev.length ? <>
        <ol className="ll trl">
          {t.ev.map((e, i) => <li key={i}><div><What e={e} job={job} /><br /><span className="sub">{e.m.name}</span></div><div className="n">{md(e.d)}{e.t === null ? <><br /><span className="sub">時刻の記録なし</span></> : ` ${hm(e.t)}`}</div></li>)}
        </ol>
        <p className="sub">記録を起きた順に並べたものです。不良の原因とは限りません。</p>
      </> : <p>段取り替え・担当の交代・停止・不良の記録はありません。</p>}
    </>
  );
}

// jobs＝見る加工のid。いくつかあるときは、変わったことが一番多い加工から見せる
export function TraceDialog({ jobs = [], tag = '' }) {
  const { st } = useApp(), most = l => [...l].sort((a, b) => E.bundleTrace(st, E.byId(st.jobs, b)).ev.length - E.bundleTrace(st, E.byId(st.jobs, a)).ev.length)[0];
  const [f, setF] = useState(() => ({ jobs, tag, id: most(jobs) })), [no, setNo] = useState(''), [er, setEr] = useState('');
  const l = f.jobs.map(id => E.byId(st.jobs, id)).filter(Boolean), job = l.find(j => j.id === f.id) || l[0];
  const find = e => {
    e.preventDefault();
    try { const x = E.findTrace(st, no); setF({ ...x, id: most(x.jobs) }); setEr(''); } catch (x) { setEr(x.message); }
  };
  return (
    <Dialog name="trace" className="wide" aria-labelledby="traceH">
      <h2 id="traceH" tabIndex={-1} data-focus={job ? '' : undefined}>この束をたどる</h2>
      <p>束を、どの材料から、どの機械で、だれが作ったか。不具合の連絡が来たら、ここから調べ始めます。</p>
      <Details summary="言葉の意味">
        <p><b>ヒート番号</b>：鉄を溶かした回ごとに付く番号。</p>
        <p><b>ミルシート</b>：製鋼所が出す、材料の成分や強さの証明書。</p>
        <p><b>段取り</b>：太さや形が変わるときに、機械の道具を替える準備。</p>
        <p><b>初品の確認</b>：段取りのあと、最初の1本の寸法と角度を確かめること。</p>
      </Details>
      {l.length > 1 && <div className="pick" role="group" aria-label="見る加工">{l.map(j => <button key={j.id} type="button" aria-pressed={j === job} onClick={() => setF({ ...f, id: j.id })}>{E.tagNo(j)} {j.part}</button>)}</div>}
      {job && <Body key={job.id} job={job} tag={f.tag} />}
      <form noValidate onSubmit={find}>
        <label>{job ? '別の番号でたどる' : '絵符か納品書の番号'}<input autoComplete="off" maxLength={30} data-focus={job ? undefined : ''} placeholder="例 0003-1、20261226-1" value={no} onChange={e => { setNo(e.target.value); setEr(''); }} /></label>
        <Err>{er}</Err>
        <div className="row"><button className={job ? undefined : 'go'}>たどる</button><button type="button" onClick={() => closeDlg('trace')}>閉じる</button></div>
      </form>
    </Dialog>
  );
}
