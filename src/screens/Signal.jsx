// 機械の信号。PLCのどの番地に何が入っているかを、いまの値を見ながら決める
import { useEffect, useState } from 'react';
import { sigCall } from '../plc.js';
import { E } from '../lib/engine.js';
import { mc, machs } from '../lib/factory.js';
import { num } from '../lib/format.js';
import { ToScope } from '../help/Scope.jsx';
import { S, live, sigCfg, sigNow, sigSave } from '../lib/signals.js';
import { openDlg, set, pickMachine, toast, useApp } from '../store.js';
import { Err, Pick } from '../ui/bits.jsx';
import { CardTable } from '../ui/CardTable.jsx';
import { Field } from '../ui/Field.jsx';
import { Maker } from './Process.jsx';

const READ = ['run', 'alarm', 'code', 'count', 'pulse', 'work', 'setup', 'beat'];
const WRITE = ['reqStart', 'reqStop', 'reqRun', 'data', 'ack', 'permit'];
const NOTE = {
  code: '10以上は機械側の異常として扱い、画面からは解除できません。',
  pulse: '本数が読めないときに、ONになった回数を数えます。',
  work: '空なら、アプリの順番どおりに加工しているとみなします。',
  setup: '空なら、運転中はすべて加工とみなします。',
  beat: 'PLCが動いている間、増え続ける数。5秒止まったら通信断とみなします。',
  reqStart: '次の加工を始めてほしいとき',
  reqStop: '画面で「止める」を押したとき',
  reqRun: '画面で「再開する」を押したとき',
  permit: '機械のそばのスイッチで切り替える信号。ONのときだけ、起動と再開を頼みます。',
  data: '起動の依頼の前に、絵符番号・本数・寸法など12個を続けて書きます',
};
const ALARM = c => E.ALARMS[c] || '';

export default function Signal() {
  const { machine } = useApp(), on = live(), [err, setErr] = useState({});
  const ids = machs().map(m => m.id), id = ids.includes(machine) ? machine : ids[0], cfg = sigCfg(id);
  useEffect(() => {
    if (!on) return;
    sigCall();
    const t = setInterval(() => sigCall(), 500);
    return () => clearInterval(t);
  }, [on]);
  const save = async (key, b, msg) => {
    const e = await sigSave(id, b);
    setErr({ [key]: e });
    if (!e && msg) toast(msg, false);
  };
  return (
    <>
      <h1>機械の信号</h1>
      <p>機械を制御するPLCの、どの番地に何が入っているかを決めます。「いまの値」を機械の動きと見比べて、合っているかを確かめられます。</p>
      {on ? null : <p className="sub">ここでは、見本のPLCの値を見せています。変えた内容は、画面を閉じると元に戻ります。本物の機械にはつながりません。</p>}
      <Pick label="機械" items={ids.map(x => [x, mc(x).name])} value={id} onPick={x => { setErr({}); pickMachine(x); }} />
      <p className="sub">機械を増やす・減らすときは、<a href="#process">工程・機械</a>で変えます。</p>
      {cfg ? <Body key={id} id={id} cfg={cfg} err={err} save={save} /> : <p className="sub">読み込んでいます。</p>}
    </>
  );
}

function Body({ id, cfg, err, save }) {
  const { st } = useApp(), model = S.MODELS[cfg.model], { ng } = S.check(cfg), { v, pulses, err: down } = sigNow(id), why = S.cannot(cfg);
  const port = cfg.to?.port ?? S.MAKERS[model.maker].port, twin = cfg.to && machs().map(m => m.id).find(x => { const t = x !== id && sigCfg(x)?.to; return t && t.host === cfg.to.host && t.port === cfg.to.port; });
  const link = (host, port) => save('to', { do: 'to', host, port }, host.trim() ? 'つなぐ相手を変えました。いまは「読むだけ」です' : '模擬のPLCに戻しました');
  const row = key => <Row key={key} k={key} cfg={cfg} v={v[key]} bad={err[key] ? [err[key]] : ng[key] ? [ng[key]] : []} save={save} />;
  const allow = on => {
    const go = () => save('allow', { do: 'allow', on }, on ? `${mc(id).name}に指示を送れるようにしました` : `${mc(id).name}を「読むだけ」にしました`);
    if (!on || on === cfg.allow) return on === cfg.allow ? null : go();
    openDlg('ask', { text: [`${mc(id).name}に、指示を送れるようにしますか？`, '起動・停止・再開の依頼と加工の内容を、PLCに書き込みます。「いまの値」が機械の動きと合っているのを確かめてから、許可してください。', '指示を送る'], run: go });
  };
  return (
    <>
      <Reading id={id} v={v} pulses={pulses} down={down} cfg={cfg} st={st} />
      <h2>つなぐ相手</h2>
      <ol className="arc" aria-label="機械とのつなぎ方">
        <li><b>この画面</b><span>ブラウザは、機械と直接は話せません</span></li>
        <li><b>中継パソコン</b><span>PLCの値を読み、画面からの依頼を渡す</span></li>
        <li><b>機械のPLC</b><span>{mc(id).name}。動かすかどうかを決める</span></li>
      </ol>
      <p className="sub">機械のネットワークは事務所と分け、PLCと話すのは中継パソコンだけにする想定です。<ToScope /></p>
      <div className="row sgm">
        <label>
          IPアドレス
          <Field className="ip" value={cfg.to?.host ?? ''} placeholder="例 192.168.3.250" inputMode="decimal" maxLength={20} autoComplete="off" onCommit={x => link(x, port)} />
        </label>
        <label>
          ポート番号
          <Field type="number" inputMode="numeric" min="1" max="65535" step="1" value={port} disabled={!cfg.to} onCommit={x => link(cfg.to.host, x === '' ? NaN : +x)} />
        </label>
        {cfg.to ? <button type="button" onClick={() => link('')}>模擬のPLCに戻す</button> : null}
      </div>
      {err.to ? <Err>{err.to}</Err> : null}
      {twin ? <Err>{mc(twin).name}と同じ相手です。まちがいがないか確かめてください。</Err> : null}
      <p className="sub">{cfg.to ? 'ポート番号は、PLC側の通信の設定と同じにします。つなぐ相手を変えると「読むだけ」に戻ります。' : live() ? 'いまは、見本用の模擬のPLCです。IPアドレスを入れると、中継プログラムがその相手につなぎ替えます（実物のPLCでは未確認）。' : 'いまは中継プログラムが動いていないので、IPアドレスを入れても、どこにもつながりません。つなぎ替えられるのは、手元のパソコンで中継プログラムを動かしたときだけです。'}</p>
      <h2>機種</h2>
      <div className="row sgm">
        <label>
          メーカー
          <Maker m={mc(id)} />
        </label>
        <label>
          型式
          <select value={cfg.model} onChange={e => save('model', { do: 'model', v: e.target.value }, `機種を${S.MODELS[e.target.value].name}に変えました`)}>
            {Object.entries(S.MODELS).filter(([, m]) => m.maker === model.maker).map(([k, m]) => <option key={k} value={k}>{m.name}</option>)}
          </select>
        </label>
        {S.usesPts(cfg) ? [['in', '入力'], ['out', '出力']].map(([k, t]) => (
          <label key={k}>
            {t}の点数
            <Field type="number" inputMode="numeric" min="0" max="1024" step="1" placeholder="銘板を見る" value={cfg[k] ?? ''} onCommit={x => save('pts', { do: 'pts', k, v: x === '' ? NaN : +x }, `${t}を${x}点にしました`)} />
          </label>
        )) : null}
      </div>
      {err.model || err.pts ? <Err>{err.model || err.pts}</Err> : null}
      <p className="sub">メーカーを変えると、番地は最初の割り付けに、つなぐ相手は模擬のPLCに戻ります。</p>
      <p className="sub">使える番地：{Object.keys(model.area).map(k => `${model.area[k].name} ${S.rangeOf(cfg, k)}`).join('、')}{S.usesPts(cfg) ? '。XとYは8進数で、7の次は10です。増設したら点数を増やしてください。' : ''}</p>
      <h2>機械から読む信号</h2>
      <CardTable className="sgt">
        <tr><th>信号</th><th>番地</th><th>種類</th><th>いまの値</th></tr>
        {READ.map(row)}
      </CardTable>
      <h2>機械へ書く信号</h2>
      <div className="row">
        <div className="seg" role="group" aria-label="指示">
          {[[false, '読むだけ'], [true, '指示も送る']].map(([x, t]) => <button key={t} type="button" aria-pressed={x === cfg.allow} disabled={x && !cfg.allow && !!why} onClick={() => allow(x)}>{t}</button>)}
        </div>
        <span>{cfg.allow ? '起動・停止・再開を、PLCに頼めます。' : why || 'この機械には何も書き込みません。番地を確かめたら「指示も送る」を選びます。'}</span>
      </div>
      {err.allow ? <Err>{err.allow}</Err> : null}
      <CardTable className="sgt">
        <tr><th>信号</th><th>番地</th><th>種類</th><th>使うとき・いまの値</th></tr>
        {WRITE.map(row)}
      </CardTable>
      <ul className="flow">
        <li>機械の出力は、アプリから直接動かしません。「動かしてほしい」という依頼だけを書き、動かすかどうかはPLCが決めます。</li>
        <li>PLCが「受け付けた」を返したら、依頼を消します。2秒待っても返らなければ、送れなかったことにします。</li>
        <li>起動と再開は、機械側の「遠隔の起動を許可」がONのときだけ頼みます。OFFのとき、または読めないときは送りません。停止はいつでも頼めます。</li>
        <li>加工の内容は、決まった12個の数値です。曲げの位置や角度など、機種ごとに違う形式は、実際に使うときに機種の仕様に合わせて作る想定です。</li>
        <li>非常停止は、アプリでは扱いません。機械のボタンと回路で止めてください。</li>
      </ul>
      <button type="button" onClick={() => save('reset', { do: 'reset' }, '最初の割り付けに戻しました')}>最初の割り付けに戻す</button>
    </>
  );
}

// 読めた値から、アプリがどう受け取っているか
function Reading({ id, v, pulses, down, cfg, st }) {
  if (down) return <p className="lmsg ng" role="status">{down}</p>;
  const p = S.meaning(cfg, v, { pulses }), job = p.work ? st.jobs.find(j => +j.id.slice(1) === p.work) : null;
  const state = p.state === 3 ? `異常で停止中${p.alarm ? `（${ALARM(p.alarm) || p.alarm}）` : ''}` : ['待機中', '運転中', '段取り中'][p.state];
  return (
    <div className="lmsg" role="status">
      {mc(id).name}の読み取り結果：{state}
      {job ? `、${job.part}（絵符 ${E.tagNo(job)}）` : p.work ? `、絵符番号 ${p.work}（登録にない番号）` : ''}
      {p.count != null && !p.rel ? `、${num(p.count)}本` : ''}
      <div className="sub">
        {p.count == null
          ? '本数を読める番地がないので、「機械の状況」で人が入れます。'
          : v.count != null
            ? '本数は、PLCが数えた値を使っています。'
            : '本数は、「1本できた」がONになった回数で数えています。1秒より短いONは見落とすことがあるので、PLCで数えた値を読むほうが確実です。'}
      </div>
    </div>
  );
}

function Row({ k, cfg, v, bad, save }) {
  const u = S.USES[k], write = !!u.w;
  return (
    <tr>
      <td>
        <b>{u.name}</b>
        {NOTE[k] && !write ? <div className="sub">{NOTE[k]}</div> : null}
      </td>
      <td>
        <Field className={bad.length ? 'ng' : undefined} value={cfg.sig[k]} placeholder="使わない" maxLength={12} aria-label={`${u.name}の番地`} aria-invalid={bad.length > 0} autoComplete="off" spellCheck={false} onCommit={text => save(k, { do: 'sig', key: k, text }, text.trim() ? `「${u.name}」の番地を変えました` : `「${u.name}」を使わないようにしました`)} />
        {bad.map(x => <Err key={x}>{x}</Err>)}
      </td>
      <td>
        {k === 'count' ? (
          <select aria-label="本数の大きさ" value={cfg.two ? 2 : 1} onChange={e => save(k, { do: 'two', on: e.target.value === '2' }, '本数の大きさを変えました')}>
            <option value={1}>数値（65,535まで）</option>
            <option value={2}>数値（番地2つ分）</option>
          </select>
        ) : u.k === 'bit' ? 'ON/OFF' : u.k === 'block' ? `数値 ${u.len}個` : '数値'}
      </td>
      <td>{write ? NOTE[k] : <Val u={u} k={k} v={v} set={!!cfg.sig[k]} />}</td>
    </tr>
  );
}
const Val = ({ u, k, v, set }) =>
  v == null ? <span className="sub">{set ? '読めません' : '使いません'}</span>
  : u.k === 'bit' ? <span className={`io${v ? ' on' : ''}`}>{v ? 'ON' : 'OFF'}</span>
  : <span className="ion"><b>{num(v)}</b>{k === 'code' && v ? ` ${ALARM(v)}` : ''}</span>;
