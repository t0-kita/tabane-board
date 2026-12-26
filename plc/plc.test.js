// 実行: node --test efu-board/plc/plc.test.js
const test = require('node:test');
const { before, after } = test;
const assert = require('node:assert/strict');
const net = require('node:net');
const http = require('node:http');
const R = require('../engine.js');
// 掛け持ち・準備・休みを入れない見本で、信号のやりとりだけを確かめる
const PLAIN = { due1: 14 * 3600, close: 22 * 3600, multi: 1, prep: 0, cal: { week: [], hol: false, ex: {} } };
const E = { ...R, CLOSE: PLAIN.close, sample: d => R.sample(d, structuredClone(PLAIN)) };
const M = require('./map.js');
const S = require('./signals.js');
const { MC, FINS, Client } = require('./protocols.js');
const { Plc, start: startPlc } = require('./plc-sim.js');
const { start: startGateway } = require('./gateway.js');
const h = b => b.toString('hex').toUpperCase().match(/../g).join(' ');
const until = async (f, ms = 5000) => { for (const t = Date.now(); Date.now() - t < ms;) { const v = await f(); if (v) return v; await new Promise(r => setTimeout(r, 30)); } throw new Error('時間切れ: ' + f); };
// ポートは100番ずつの区切りを1つ取って使う。別の場所で同じテストが動いていても、ぶつからない（最後の番号を開けておくのが、使っている印）
const PORTS = {}, NET = {};
let hold;
before(async () => {
  for (let i = 0; i < 120 && !hold; i++) {
    const n = 20000 + (process.pid + i) % 120 * 100;
    hold = await new Promise(ok => { const s = net.createServer().on('error', () => ok(null)).listen(n + 99, '127.0.0.1', () => ok(s)); });
    if (hold) { Object.assign(PORTS, { a1: n + 10, a2: n + 1, c1: n + 2, b1: n + 3 }); Object.assign(NET, { gw: n + 38, panel: n + 39, panel2: n + 40, other: { a1: n + 41, a2: n + 42, c1: n + 43, b1: n + 44 }, none: n + 60 }); }
  }
  assert.ok(hold, '空いているポートの区切りがありません');
});
after(() => hold?.close());

test('MCプロトコル：D100から3ワードの読み書きの電文', () => {
  assert.equal(h(MC.read(100, 3)), '50 00 00 FF FF 03 00 0C 00 10 00 01 04 00 00 64 00 00 A8 03 00');
  assert.equal(h(MC.write(100, [0x1995, 0x1202])), '50 00 00 FF FF 03 00 10 00 10 00 01 14 00 00 64 00 00 A8 02 00 95 19 02 12');
  assert.deepEqual(MC.parse(Buffer.from('D00000FFFF030006000000341202 00'.replace(/ /g, ''), 'hex')), [0x1234, 2]);
  assert.throws(() => MC.parse(Buffer.from('D00000FFFF0300020051C0', 'hex')), /C051/);
});

test('FINS/TCP：局番のやりとりと、DM100から2ワードの読み出しの電文', () => {
  assert.equal(h(FINS.hello()), '46 49 4E 53 00 00 00 0C 00 00 00 00 00 00 00 00 00 00 00 00');
  const s = {};
  FINS.welcome(Buffer.from('46494E530000001000000001000000000000000A00000001', 'hex'), s);
  assert.deepEqual([s.me, s.plc], [10, 1]);
  assert.equal(h(FINS.read(100, 2, s)), '46 49 4E 53 00 00 00 1A 00 00 00 02 00 00 00 00 80 00 02 00 01 00 00 0A 00 01 01 01 82 00 64 00 00 02');
  assert.deepEqual(FINS.parse(Buffer.from('46494E530000001A0000000200000000C0000200' + '0A0000010001' + '01010000' + '12340002', 'hex'), s), [0x1234, 2]);
});

test('3社のPLCと読み書きできる。範囲外の番地は終了コードで断られる', async t => {
  const sim = startPlc({ ports: PORTS, panelPort: NET.panel });
  t.after(() => sim.stop());
  for (const id in M.PLC) {
    const c = new Client({ ...M.PLC[id], port: PORTS[id] });
    t.after(() => c.close());
    sim.plc.request(id, { kind: 'reqStart', words: M.encode(S.DATA, { work: 7, target: 50, start: 5, setup: 0, cycle: 300 }) });
    sim.plc.scan(60);
    const m = M.decode(M.IN, await c.read(M.ADDR.IN, M.IN.length));
    assert.deepEqual([m.work, m.count, m.target], [7, 7, 50], id);
    await assert.rejects(c.read(9000, 2), /終了コード (C056|1103)/);
    // 同時に頼んでも順番に処理される
    const r = await Promise.all([1, 2, 3].map(() => c.read(M.ADDR.IN, 4)));
    assert.ok(r.every(w => w[3] === 7));
  }
});

test('分割されて届いた電文も読める', async t => {
  const sim = startPlc({ ports: PORTS, panelPort: NET.panel });
  t.after(() => sim.stop());
  const s = net.connect(PORTS.a1, '127.0.0.1');
  t.after(() => s.destroy());
  let got = Buffer.alloc(0);
  s.on('data', d => { got = Buffer.concat([got, d]); });
  for (const b of MC.read(100, 1)) { s.write(Buffer.from([b])); await new Promise(r => setTimeout(r, 2)); }
  await until(() => got.length === 13);
});

// PLCの値を直接アプリの計算へ渡して1日分進める
const snap = plc => ({ ...plc.sys, m: Object.fromEntries(Object.keys(plc.m).map(id => [id, M.decode(M.IN, plc.read(id, M.ADDR.IN, M.IN.length))])) });
const { encodeCommand } = require('./gateway.js');
const apply = (plc, cmds) => cmds.forEach(c => { const e = encodeCommand(c); e.m ? plc.request(e.m, e) : plc.write('a1', M.ADDR.SYS_OUT, e.words); });

test('PLCが数えた本数で加工が進み、見込みとほぼ一致して終わる', () => {
  const plc = new Plc(), st = E.sample('2026-12-25');
  E.orderAll(st); [...st.orders].forEach(o => E.arrive(st, o.id));
  st.machines.forEach(m => E.resume(st, m.id));
  const fc = E.forecast(st);
  while (st.now < E.CLOSE) { apply(plc, E.plcApply(st, snap(plc))); plc.scan(5); if (plc.sys.clock >= E.CLOSE) break; }
  apply(plc, E.plcApply(st, snap(plc)));
  for (const j of st.jobs) { assert.ok(E.jobDone(j), j.part); assert.ok(Math.abs(j.doneAt - fc[j.id]) < 300, `${j.part} ${j.doneAt - fc[j.id]}`); }
  const made = st.jobs.reduce((a, j) => a + j.count * j.steps.length, 0);
  assert.equal([...E.totals(st, 'machineId').values()].reduce((a, t) => a + t.n, 0), made);
  assert.ok(st.stock.every(s => s.qty >= 0));
});

test('機械側の異常は記録され、アプリからは解除できない', () => {
  const plc = new Plc(), st = E.sample('2026-12-25'), m = st.machines[0], step = () => { apply(plc, E.plcApply(st, snap(plc))); plc.scan(1); };
  for (let i = 0; i < 5; i++) step();
  assert.equal(st.machines[3].stop.reason, '部品の交換');  // 画面で止めてあった機械は、PLCも止まる
  assert.equal(plc.m.b1.alarm, 2);
  plc.m.a1.alarm = 10; step(); step();
  assert.equal(m.stop.reason, '非常停止');
  const n = plc.m.a1.count;
  E.resume(st, 'a1'); m.want = 'run';
  for (let i = 0; i < 100; i++) step();
  assert.equal(m.stop.reason, '非常停止');
  assert.equal(plc.m.a1.count, n);
  plc.m.a1.alarm = 0; step(); step();
  assert.equal(m.stop, null);
  // 画面から止めて、再開する
  E.stop(st, 'a1', '点検'); m.want = 'stop'; step(); step(); step();
  assert.equal(plc.m.a1.alarm, 5);
  E.resume(st, 'a1'); m.want = 'run'; step(); step(); step();
  assert.deepEqual([plc.m.a1.alarm, m.stop, m.want], [0, null, undefined]);
});

test('PLCの再起動、1台だけの通信断、翌日に進む', () => {
  let plc = new Plc();
  const st = E.sample('2026-12-25'), m = st.machines[0], job = st.jobs[0], lost = {};
  const step = () => { const s = snap(plc); for (const id in lost) s.m[id] = null; apply(plc, E.plcApply(st, s)); plc.scan(10); };
  for (let i = 0; i < 20; i++) step();
  const n = job.steps[0].done;
  assert.ok(n > 254);
  plc = new Plc();                               // 電源を入れ直した
  for (let i = 0; i < 4; i++) step();
  assert.ok(plc.m.a1.count >= n);                // 続きの本数から数える
  lost.a1 = true;
  const d = job.steps[0].done, other = st.jobs[3].steps[0].done;
  for (let i = 0; i < 20; i++) step();
  assert.deepEqual([m.status, job.steps[0].done], ['lost', d]);
  assert.ok(st.jobs[3].steps[0].done > other);   // ほかの機械は進む
  delete lost.a1; step();
  assert.ok(job.steps[0].done > d);              // 切れていた間の分に追いつく
  const before = st.jobs.map(j => j.steps.map(s => s.done));
  E.nextDay(st); step(); step();
  assert.ok(st.now < E.OPEN + 60);
  assert.equal(st.date, '2026-12-26');
  st.jobs.forEach((j, i) => j.steps.forEach((s, k) => assert.ok(s.done >= before[i][k])));
});

test('中継：値が届き、2つ目の画面と外部サイトからは操作できない', async t => {
  const sim = startPlc({ ports: PORTS, panelPort: NET.panel }), gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file: tmp(t) } }), base = `http://127.0.0.1:${NET.gw}`;
  t.after(() => { gw.stop(); sim.stop(); });
  const open = async () => {
    const msgs = [], ac = new AbortController(), r = await fetch(base + '/plc/stream', { signal: ac.signal });
    (async () => { let s = ''; try { for await (const d of r.body) { s += Buffer.from(d); let i; while ((i = s.indexOf('\n\n')) >= 0) { msgs.push(JSON.parse(s.slice(6, i))); s = s.slice(i + 2); } } } catch {} })();
    return { msgs, close: () => ac.abort() };
  };
  const a = await open();
  t.after(a.close);
  const full = await until(() => a.msgs.find(x => x.ok && Object.values(x.m).every(Boolean)));
  assert.equal(Object.keys(full.m).length, 4);
  const b = await open();
  t.after(b.close);
  await until(() => b.msgs.find(x => x.type === 'busy'));
  const post = (id, cmd, headers = {}) => fetch(base + '/plc/cmd', { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify({ id, cmd }) }).then(r => r.status);
  assert.equal(await post(a.msgs[0].id, { type: 'speed', speed: 60 }), 200);
  assert.equal(sim.plc.sys.speed, 60);
  assert.equal(await post(b.msgs[0].id, { type: 'speed', speed: 0 }), 409);
  assert.equal(await post(a.msgs[0].id, { type: 'stop', m: '__proto__', alarm: 1 }), 400);
  assert.equal(await post(a.msgs[0].id, { type: 'speed', speed: 0 }, { origin: 'http://evil.example' }), 403);
  const bad = await new Promise(ok => http.get({ port: NET.gw, host: '127.0.0.1', path: '/engine.js', headers: { host: 'evil.example' } }, r => { r.resume(); ok(r.statusCode); }));
  assert.equal(bad, 403);
  assert.equal((await fetch(base + '/plc/map.js')).status, 404);
  // 1台だけ通信を切る
  await fetch(`http://127.0.0.1:${NET.panel}/panel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ m: 'c1', offline: true }) });
  await until(() => { const x = a.msgs.at(-1); return x.ok && x.m.c1 === null && x.m.a1; });
  await fetch(`http://127.0.0.1:${NET.panel}/panel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ m: 'c1', offline: false }) });
  await until(() => a.msgs.at(-1).m?.c1);
  a.close();
  await until(() => b.msgs.find(x => x.type === 'promote'));
});

// ---- 通信断の知らせ ----
const { Watch, Notifier, KINDS, message, checkUrl } = require('./notify.js');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const tmp = t => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'efu-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return path.join(d, 'x', 'notify.json'); };
// 通知先の代わり。codes の順に返事をする
async function sink(t, codes = []) {
  const got = [], s = http.createServer(async (q, r) => { let b = ''; for await (const d of q) b += d; got.push(JSON.parse(b)); r.writeHead(codes.shift() || 200).end(); });
  await new Promise(ok => s.listen(0, '127.0.0.1', ok));
  t.after(() => { s.close(); s.closeAllConnections(); });
  return { got, url: `http://127.0.0.1:${s.address().port}/hook/secret-token-9876` };
}

test('見張り：一瞬の切断は知らせず、続いたら1回だけ。復旧は落ち着いてから', () => {
  const w = new Watch(), on = { a: true, b: true }, off = { a: false, b: true };
  assert.deepEqual(w.update(off, 1000, 10000), []);
  assert.deepEqual(w.update(on, 5000, 10000), []);
  assert.deepEqual(w.update(off, 20000, 10000), []);
  assert.deepEqual(w.update({ a: false, b: false }, 25000, 10000), []);
  const [d] = w.update({ a: false, b: false }, 30000, 10000);           // 同じころ切れた機械は1通にまとめる
  assert.deepEqual([d.type, d.items.map(i => i.id)], ['down', ['a', 'b']]);
  assert.deepEqual(w.update({ a: false, b: false }, 90000, 10000), []);
  assert.deepEqual(w.update(on, 100000, 10000), []);
  assert.deepEqual(w.update(off, 102000, 10000), []);                   // すぐまた切れたら、復旧と言わない
  const [u] = w.update(off, 105000, 10000);
  assert.deepEqual([u.type, u.items[0].id, u.items[0].until], ['up', 'b', 100000]);
  assert.deepEqual(Object.keys(w.out()), ['a']);
  w.update(on, 110000, 10000);
  assert.equal(w.update(on, 115000, 10000)[0].items[0].since, 20000);
  assert.deepEqual(w.out(), {});
});

test('通知先：URLの確認、保存と読み直し、画面にURL全体を返さない', async t => {
  for (const u of ['', 'abc', 'http://example.com/x', 'file:///c:/x', 'https://a:b@example.com/']) assert.throws(() => checkUrl(u), undefined, u);
  const file = tmp(t), n = new Notifier({ file }), url = 'https://hooks.example.com/services/T000/B000/secretXYZ9';
  await n.change({ do: 'add', name: '工場', kind: 'slack', url });
  await assert.rejects(n.change({ do: 'add', name: '別', kind: 'slack', url }), /同じURL/);
  await assert.rejects(n.change({ do: 'add', name: 'x', kind: 'constructor', url: url + '1' }), /種類/);
  await n.change({ do: 'set', wait: 30, up: false });
  await n.change({ do: 'set', wait: 7 });
  const v = new Notifier({ file }).view();
  assert.deepEqual([v.wait, v.up, v.dest.length], [30, false, 1]);
  assert.ok(!JSON.stringify(v).includes('secret'));
  await n.change({ do: 'remove', id: v.dest[0].id });
  assert.equal(new Notifier({ file }).view().dest.length, 0);
  fs.writeFileSync(file, '{こわれた');
  assert.equal(new Notifier({ file }).view().wait, 10);
  assert.ok(fs.existsSync(file + '.bad'));
});

test('通知先：種類ごとの本文と、失敗したときの送り直し', async t => {
  const a = await sink(t, [500]), b = await sink(t, [404, 404, 404]), n = new Notifier({ file: tmp(t), retry: [20, 20] });
  t.after(() => n.stop());
  await n.change({ do: 'add', name: 'A', kind: 'teams', url: a.url });
  await n.change({ do: 'add', name: 'B', kind: 'gchat', url: b.url });
  const ev = { type: 'down', items: [{ id: 'c1', since: Date.now() }] };
  n.handle(ev);
  await until(() => n.c.log[0].sent.every(s => s.state !== 'retry'));
  assert.deepEqual(n.c.log[0].sent.map(s => s.state), ['ok', 'ng']);
  assert.equal(a.got.length, 2);
  assert.equal(b.got.length, 3);
  assert.equal(a.got[1].attachments[0].contentType, 'application/vnd.microsoft.card.adaptive');
  assert.match(b.got[0].text, /切断機（オムロン）/);
  assert.equal(KINDS.slack.body('<!channel> & x').text, '&lt;!channel&gt; &amp; x');
  assert.match(message({ type: 'up', items: [{ id: 'a1', since: 0, until: 83000 }] }), /1分23秒/);
  await n.change({ do: 'on', id: 1, on: false });
  await n.change({ do: 'on', id: 2, on: false });
  await n.handle(ev);
  assert.equal(n.c.log[0].sent.length, 0);
});

test('中継：画面を開いていなくても、通信断と復旧が通知先に届く', async t => {
  const s = await sink(t), sim = startPlc({ ports: PORTS, panelPort: NET.panel }), gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file: tmp(t) } });
  t.after(() => { gw.stop(); sim.stop(); });
  const post = (b, headers) => fetch(`http://127.0.0.1:${NET.gw}/plc/notify`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(b) });
  assert.equal((await post({ do: 'add', name: 'x', kind: 'slack', url: s.url }, { origin: 'http://evil.example' })).status, 403);
  assert.equal((await post({ do: 'add', name: 'x', kind: 'slack', url: s.url })).status, 200);
  await post({ do: 'set', wait: 5 });
  await new Promise(r => setTimeout(r, 800));
  const cut = offline => fetch(`http://127.0.0.1:${NET.panel}/panel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ m: 'c1', offline }) });
  await cut(true);
  await until(() => s.got.length === 1, 9000);
  assert.match(s.got[0].text, /通信が切れました\n切断機/);
  await cut(false);
  await until(() => s.got.length === 2, 9000);
  assert.match(s.got[1].text, /戻りました\n切断機/);
});

test('手作業の工程は、PLC連携中も通信断にならず、時計だけPLCに合わせて報告で進む', () => {
  const plc = new Plc();
  let st = E.setProcess(E.sample('2026-12-25'), { do: 'add', name: '検品', sec: 5, shapes: ['H'] });
  const run = n => { for (let i = 0; i < n; i++) { apply(plc, E.plcApply(st, snap(plc))); plc.scan(30); } };
  const job = st.jobs.find(j => j.part === '柱 帯筋'), h = st.machines.at(-1);
  st = E.setProcess(st, { do: 'sec', id: 'a1', value: 12 });
  const J = E.byId(st.jobs, job.id), H = E.byId(st.machines, h.id);
  while (st.now < 21 * 3600 && !H.cur) { run(1); assert.notEqual(H.status, 'lost'); }
  assert.equal(H.cur, J.id);
  assert.ok(Object.values(plc.m).some(m => m.cycle === 12));
  run(20);
  assert.equal(J.steps.at(-1).done, 0);
  E.report(st, h.id, J.count);
  assert.ok(E.jobDone(J));
});

test('働く時間を変えると、途中からでもPLC役の昼休みと終業が変わる', () => {
  const plc = new Plc(), h = (a, b = 0) => a * 3600 + b * 60;
  let st = E.sample('2026-12-25');
  const step = () => { const c = E.plcApply(st, snap(plc)); apply(plc, c); plc.scan(10); return c; };
  for (let i = 0; i < 5; i++) step();
  st = E.setProcess(st, { do: 'hours', open: h(8), close: h(15), lunch: [h(11), h(11, 30)] });
  assert.deepEqual(step().filter(c => c.type === 'hours').length, 1);
  assert.equal(step().filter(c => c.type === 'hours').length, 0);
  assert.equal(st.machines[0].cur && plc.m.a1.work, 1);   // 加工は途切れない
  while (plc.sys.clock < h(11, 10)) step();
  assert.equal(plc.m.a1.state, M.STATE.REST);
  while (plc.sys.clock < h(12, 10)) step();
  assert.notEqual(plc.m.a1.state, M.STATE.REST);
  for (let i = 0; i < 2000; i++) step();
  assert.equal(st.now, h(15));
  const again = new Plc();                                // PLC役を起動し直しても引き継ぐ
  apply(again, E.plcApply(st, snap(again)));
  assert.equal(again.sys.close, 900);
});

test('係数はPLC役にも伝わり、通信が切れていた間は実績の係数に入れない', () => {
  const plc = new Plc(), st = E.sample('2026-12-25'), lost = {};
  E.setSkill(st, '佐藤', 'a1', { k: 1.2 });
  st.effort = [];
  const step = () => { const s = snap(plc); for (const id in lost) s.m[id] = null; apply(plc, E.plcApply(st, s)); plc.scan(10); };
  for (let i = 0; i < 300; i++) step();
  assert.equal(plc.m.a1.cycle, 36);
  const k = E.measured(st, 'a1', '佐藤').k;
  assert.ok(Math.abs(k - 1.2) <= 0.03, k);
  lost.a1 = true;
  for (let i = 0; i < 150; i++) step();
  delete lost.a1;
  for (let i = 0; i < 30; i++) step();
  assert.ok(Math.abs(E.measured(st, 'a1', '佐藤').k - 1.2) <= 0.04, E.measured(st, 'a1', '佐藤').k);
});

test('掛け持ちが始まるか終わると、PLC役の速さも変わる。やり直しにはならない', () => {
  const plc = new Plc(), st = R.sample('2026-12-25'), seen = new Set(), a = st.machines[0]; a.secs = {}; // 時間は一律にして、倍率だけを見る
  let last = 0;
  for (let i = 0; i < 1500; i++) {
    apply(plc, E.plcApply(st, snap(plc))); plc.scan(10);
    if (plc.m.a1.work === 1) { assert.ok(plc.m.a1.count >= last); last = plc.m.a1.count; }
    if (i && a.cur && a.status === 'run') seen.add(plc.m.a1.cycle);
  }
  assert.deepEqual([...seen].sort(), [30, 45]);
  const k = E.measured(st, 'a1', '佐藤').k;
  assert.ok(Math.abs(k - 1) <= 0.06, k);
});

// ---- 信号の割り付け ----
test('電文：内部リレーの読み出しと、1点だけのON', () => {
  assert.equal(h(MC.read(96, 1, null, 0x90)), '50 00 00 FF FF 03 00 0C 00 10 00 01 04 00 00 60 00 00 90 01 00');
  assert.equal(h(MC.bit(200, 0, true, null, 0x90)), '50 00 00 FF FF 03 00 0D 00 10 00 01 14 01 00 C8 00 00 90 01 00 10');
  const s = { me: 10, plc: 1, sid: 0 };
  assert.ok(h(FINS.bit(20, 3, true, s, 0x31)).endsWith('01 02 31 00 14 03 00 01 01'));
});

test('番地：機種ごとの範囲・8進・点数・種類の違いを見分ける', () => {
  const mi = S.initial('三菱'), om = S.initial('オムロン'), kv = S.initial('キーエンス');
  const p = (c, k, t) => { const r = S.parse(c, k, t); return [r.text, r.unit, r.bit]; };
  assert.deepEqual(p(mi, 'run', 'ｘ１７'), ['X17', 0, 15]);            // 8進の17＝15番目
  assert.throws(() => S.parse(mi, 'run', 'X18'), /8進数/);
  assert.throws(() => S.parse(mi, 'run', 'X20'), /X0〜X17/);            // 16点の機種
  assert.deepEqual(p({ ...mi, model: 'fx5u-64', in: 32 }, 'run', 'X20'), ['X20', 1, 0]);
  assert.throws(() => S.parse({ ...mi, in: null }, 'run', 'X0'), /点数/);
  assert.deepEqual(p(mi, 'run', 'd100.a'), ['D100.A', 100, 10]);
  assert.throws(() => S.parse(mi, 'count', 'M100'), /数値/);
  assert.throws(() => S.parse(mi, 'count', 'D8000'), /範囲の外/);
  assert.throws(() => S.parse({ ...mi, two: true }, 'count', 'D7999'), /範囲の外/);
  assert.throws(() => S.parse(mi, 'data', 'D7990'), /12個/);
  assert.ok(S.parse(mi, 'run', 'M32767'));
  assert.throws(() => S.parse({ ...mi, model: 'fx5uj' }, 'run', 'M7680'), /範囲の外/);
  assert.deepEqual(p(om, 'run', 'w10.5'), ['W10.05', 10, 5]);
  assert.deepEqual(p(om, 'count', 'DM104'), ['D104', 104, null]);
  assert.throws(() => S.parse(om, 'run', 'W10'), /位置まで/);
  assert.throws(() => S.parse(om, 'run', 'W10.16'), /00〜15/);
  assert.throws(() => S.parse({ ...om, model: 'cp1l-el' }, 'count', 'D10000'), /範囲の外/);
  assert.throws(() => S.parse(kv, 'run', 'MR100'), /確かめられて/);
  for (const t of ['', 'D', 'D-1', 'D1.2.3', 'constructor', 'D99999999']) assert.throws(() => S.parse(mi, 'code', t), undefined, t);
});

test('番地：出力には書けない。重なりを断り、変えると「読むだけ」に戻る', () => {
  const c = S.initial('三菱'), om = S.initial('オムロン'), sig = (x, key, text) => S.change('三菱', x, { do: 'sig', key, text });
  assert.equal(S.cannot(c), '');
  assert.throws(() => sig(c, 'reqStart', 'Y0'), /出力には/);
  assert.throws(() => sig(c, 'reqStart', 'D300.1'), /まるごと/);
  assert.throws(() => S.change('オムロン', om, { do: 'sig', key: 'reqStart', text: '100.00' }), /始まる/);
  assert.throws(() => S.change('オムロン', om, { do: 'sig', key: 'reqStart', text: 'CIO100.00' }), /出力には/);
  assert.throws(() => sig(c, 'run', 'M101'), /重なって/);
  assert.throws(() => sig(c, 'code', 'D205'), /重なって/);              // 加工の内容（D201〜D212）の途中
  assert.throws(() => S.change('三菱', { ...c, sig: { ...c.sig, target: '' } }, { do: 'sig', key: '__proto__', text: 'D1' }), /知らない/);
  const n = sig(c, 'run', 'X0');
  assert.deepEqual([n.sig.run, n.allow, c.allow], ['X0', false, true]);
  assert.equal(S.change('三菱', n, { do: 'allow', on: true }).allow, true);
  assert.throws(() => S.change('三菱', sig(c, 'ack', ''), { do: 'allow', on: true }), /依頼を受け付けた/);
  // 機種を替えて範囲の外になった番地は、残して知らせる
  const j = S.change('三菱', sig(c, 'run', 'M9000'), { do: 'model', v: 'fx5uj' });
  assert.match(S.check(j).ng.run, /範囲の外/);
  assert.throws(() => S.change('三菱', j, { do: 'allow', on: true }), /直すところ/);
  assert.throws(() => S.change('三菱', c, { do: 'model', v: 'cj2m' }), /選べない/);
  // こわれた設定ファイル
  assert.deepEqual(S.clean('三菱', 'fx5u-32', { model: 'cj2m', in: 'x', sig: { run: 5 }, allow: true }).allow, false);
});

test('番地：読む所をまとめ、1語・2語・ON/OFFの値に直す', () => {
  const c = { ...S.initial('三菱'), two: true };
  c.sig = { ...c.sig, setup: '', count: 'D110', run: 'D50.3' };
  const { at, ng } = S.check(c), mem = { 'D/50': 8, 'D/110': 5, 'D/111': 1, 'M/6': 0b100000 };
  assert.deepEqual(ng, {});
  assert.deepEqual(S.plan(at).map(g => [g.k, g.addr, g.n]), [['D', 50, 1], ['D', 100, 12], ['M', 96, 1]]);
  const v = S.values(at, (k, u) => mem[k + '/' + u] ?? 0);
  assert.deepEqual([v.run, v.count, v.alarm], [1, 65541, 1]);
});

test('本数の数値がないとき：「1本できた」を数え、それも無ければ人が入れる', () => {
  const base = S.initial('三菱'), v = { run: 1, alarm: 0, code: 0, work: 1, setup: 0, pulse: 0 };
  assert.deepEqual((({ count, rel }) => [count, rel])(S.meaning(base, { ...v, count: 9 }, { pulses: 4 })), [9, false]);
  assert.deepEqual((({ count, rel }) => [count, rel])(S.meaning(base, v, { pulses: 4 })), [4, true]);
  const { pulse, ...none } = v;
  assert.equal(S.meaning(base, none).count, null);

  const st = E.sample('2026-12-25'), plc = new Plc(), m = st.machines[0], job = st.jobs[0];
  let val = { ...v }, pulses = 7;
  const step = () => { const s = snap(plc); s.m.a1 = S.meaning(base, val, { pulses }); apply(plc, E.plcApply(st, s)); plc.scan(1); };
  step(); step();
  const n = job.steps[0].done;
  pulses += 3; step();
  assert.equal(job.steps[0].done, n + 3);                               // 増えた分だけ
  pulses = 2; step();
  assert.equal(job.steps[0].done, n + 5);                               // 中継を起動し直して0から数え直した
  val = none; step();
  assert.equal(m.man, true);
  E.report(st, 'a1', n + 20);
  step();
  assert.equal(job.steps[0].done, n + 20);
});

test('読むだけの機械：指示を1つも出さず、PLCが知らせた絵符番号に合わせる', () => {
  const st = E.sample('2026-12-25'), plc = new Plc(), ro = { ...S.initial('三菱'), allow: false }, m = st.machines[0], other = m.queue.find(id => id !== m.cur && E.byId(st.jobs, id).steps[0].done === 0);
  let v = { run: 1, alarm: 0, code: 0, work: +other.slice(1), setup: 0, count: 3 };
  const all = [], step = () => { const s = snap(plc); s.m.a1 = S.meaning(ro, v); const c = E.plcApply(st, s); all.push(...c.filter(x => x.m === 'a1')); apply(plc, c); plc.scan(1); };
  step(); step(); step();
  assert.equal(m.cur, other);
  assert.equal(E.byId(st.jobs, other).steps[0].done, 3);
  m.want = 'stop'; step();
  assert.equal(m.want, undefined);
  v = { ...v, run: 0, alarm: 1 }; step();                               // 番号が読めない異常は、機械側の異常
  assert.deepEqual([m.stop.reason, m.stop.code], ['機械の異常', E.PLC_ALARM]);
  v = { ...v, alarm: 0 }; step(); step();
  assert.deepEqual([m.stop, m.status], [null, 'idle']);
  assert.deepEqual(all, []);
});

test('中継：依頼を書き、受け付けられたら消す。許可のない機械には何も書かない', async t => {
  const file = tmp(t), sim = startPlc({ ports: PORTS, panelPort: NET.panel }), gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file } }), base = `http://127.0.0.1:${NET.gw}`;
  t.after(() => { gw.stop(); sim.stop(); });
  const ac = new AbortController(), r = await fetch(base + '/plc/stream', { signal: ac.signal });
  t.after(() => ac.abort());
  const it = r.body[Symbol.asyncIterator](), id = JSON.parse(Buffer.from((await it.next()).value).toString().split('\n')[0].slice(6)).id;
  (async () => { try { for await (const _ of it); } catch {} })();
  const send = async (url, b) => { const x = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...b }) }); return [x.status, await x.json()]; };
  const go = m => send('/plc/cmd', { cmd: { type: 'start', m, work: 7, target: 50, start: 5, setup: 0, cycle: 30, dia: 13, shape: 'L', dims: [1, 2], cut: 900 } });
  const now = async m => (await (await fetch(base + '/plc/signals')).json()).now[m];
  for (const m in M.PLC) {
    assert.equal((await go(m))[0], 200, m);
    assert.deepEqual([sim.plc.m[m].work, sim.plc.m[m].count, sim.plc.m[m].data.cut], [7, 5, 900], m);
    assert.equal(sim.plc.peek(m, 'reqStart'), 0, m);                    // 依頼は残らない
    await until(async () => (await now(m)).v.run === 1);
  }
  // 割り付けを変えると「読むだけ」になり、指示は届かない
  const [ok, d] = await send('/plc/signals', { m: 'c1', do: 'sig', key: 'count', text: '' });
  assert.deepEqual([ok, d.cfg.c1.allow, JSON.parse(fs.readFileSync(file, 'utf8')).c1.sig.count], [200, false, '']);
  assert.equal((await send('/plc/cmd', { cmd: { type: 'stop', m: 'c1', alarm: 5 } }))[0], 502);
  assert.equal(sim.plc.m.c1.alarm, 0);
  assert.equal((await send('/plc/signals', { m: 'c1', do: 'allow', on: true, id: id + 1 }))[0], 409);
  assert.equal((await send('/plc/signals', { m: '__proto__', do: 'allow', on: true }))[0], 400);
  // 「受け付けた」を違う番地にすると、依頼は失敗として返り、書いた依頼は消える
  await send('/plc/signals', { m: 'a1', do: 'sig', key: 'ack', text: 'M150' });
  await send('/plc/signals', { m: 'a1', do: 'allow', on: true });
  const [ng, e] = await send('/plc/cmd', { cmd: { type: 'resume', m: 'a1' } });
  assert.deepEqual([ng, /受け付けません/.test(e.error), sim.plc.peek('a1', 'reqRun')], [502, true, 0]);
  // 生存信号の番地が違うと、つながっていても通信断として扱う
  await send('/plc/signals', { m: 'b1', do: 'sig', key: 'beat', text: 'D900' });
  await until(async () => /生存信号/.test((await now('b1')).err), 8000);
});

test('つなぐ相手：工場の中の番号だけを受け付け、変えると「読むだけ」に戻る', () => {
  assert.deepEqual(S.address('１９２.168.003.250', 5007), { host: '192.168.3.250', port: 5007 });
  assert.deepEqual(S.address('172.31.0.9', 1).host, '172.31.0.9');
  for (const x of ['8.8.8.8', '172.32.0.1', '169.254.169.254', '0.0.0.0', '127.0.0.2', '192.168.1.255', '10.0.0.0', '192.168.1', '192.168.1.256', '1.2.3.4.5', 'plc.local', '192.168.1.5:80', '0x7f.0.0.1']) assert.throws(() => S.address(x, 5007), /IPアドレス/, x);
  for (const p of [0, 65536, 1.5, NaN, '5007', undefined]) assert.throws(() => S.address('192.168.3.250', p), /ポート番号/);
  const c = S.change('三菱', S.initial('三菱'), { do: 'to', host: '192.168.3.250', port: 5007 });
  assert.deepEqual([c.allow, c.to.host], [false, '192.168.3.250']);
  assert.deepEqual(S.clean('三菱', 'fx5u-32', JSON.parse(JSON.stringify({ ...c, allow: true }))), { ...c, allow: true });
  // 番地を最初に戻しても、本物のPLCへの許可は戻さない。こわれた相手先は模擬に戻し、許可も外す
  const r = S.change('三菱', { ...c, allow: true }, { do: 'reset' });
  assert.deepEqual([r.allow, r.to], [false, c.to]);
  const bad = S.clean('三菱', 'fx5u-32', { ...c, allow: true, to: { host: '8.8.8.8', port: 80 } });
  assert.deepEqual([bad.to, bad.allow], [null, false]);
  assert.equal(S.change('三菱', c, { do: 'to', host: '' }).to, null);
});

test('中継：つなぐ相手を変える。本物のPLCには、許可するまで何も書かず、時計の番地も使わない', async t => {
  const P2 = NET.other;
  const file = tmp(t), sim = startPlc({ ports: PORTS, panelPort: NET.panel }), gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file } }), base = `http://127.0.0.1:${NET.gw}`;
  const other = startPlc({ ports: P2, panelPort: NET.panel2 }), wrote = [];
  for (const k of ['write', 'bit']) { const f = other.plc[k]; other.plc[k] = function (...a) { wrote.push([k, ...a]); return f.apply(this, a); }; }
  t.after(() => { gw.stop(); sim.stop(); other.stop(); });
  const ac = new AbortController(), r = await fetch(base + '/plc/stream', { signal: ac.signal });
  t.after(() => ac.abort());
  let id, last, buf = '';
  (async () => { try { for await (const x of r.body) { buf += Buffer.from(x); const l = buf.split('\n\n'); buf = l.pop(); for (const y of l) { const d = JSON.parse(y.slice(6)); if (d.type === 'main') id = d.id; else last = d; } } } catch {} })();
  await until(() => id && last?.ok);
  assert.equal(last.pc, false);
  const send = async (url, b) => { const x = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...b }) }); return [x.status, await x.json()]; };
  const to = (m, port, host = '127.0.0.1') => send('/plc/signals', { m, do: 'to', host, port });
  const now = async m => (await (await fetch(base + '/plc/signals')).json()).now[m];
  assert.equal((await to('a1', 5007, '8.8.8.8'))[0], 400);
  // だれもいない相手：理由が出て、入れている途中では通信断として知らせない
  await to('a1', NET.none);
  await until(async () => (await now('a1')).err.includes(`${NET.none}番につながりません`));
  await until(() => last.m.a1 === null); // 次の知らせで届く
  assert.equal(last.ok, true);
  other.plc.m.a1.count = 77;
  await to('a1', P2.a1);
  await until(async () => (await now('a1')).v.count === 77);
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).a1.to.port, P2.a1);
  // 時計への命令は、模擬のPLCにだけ届く
  const init = { type: 'init', sid: 9, day: 100, clock: 36000, clear: true, lunchA: 720, lunchB: 780, close: 1020 };
  assert.equal((await send('/plc/cmd', { cmd: init }))[0], 200);
  assert.deepEqual([sim.plc.sys.sid, wrote.length], [9, 0]);
  // 全部を本物にすると、このパソコンの時刻で動く
  for (const m of ['a2', 'c1', 'b1']) await to(m, P2[m]);
  const d = new Date(), day = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5;
  assert.equal((await send('/plc/cmd', { cmd: { ...init, day } }))[0], 200);
  await until(() => last.pc && last.day === day && Object.values(last.m).every(Boolean));
  const sec = d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds();
  assert.ok(last.clock - sec >= 0 && last.clock - sec < 10, String(last.clock - sec));
  assert.deepEqual([last.sid, last.close, wrote.length], [9, 1020, 0]);
  // 許可して初めて、依頼が届く
  assert.equal((await send('/plc/cmd', { cmd: { type: 'stop', m: 'a1', alarm: 5 } }))[0], 502);
  assert.equal(wrote.length, 0);
  await send('/plc/signals', { m: 'a1', do: 'allow', on: true });
  assert.equal((await send('/plc/cmd', { cmd: { type: 'stop', m: 'a1', alarm: 5 } }))[0], 200);
  assert.deepEqual([other.plc.m.a1.alarm, sim.plc.m.a1.alarm], [5, 0]);
  // 模擬に戻す
  await send('/plc/signals', { m: 'a1', do: 'to', host: '' });
  await until(() => last.pc === false && last.m.a1?.ro);
});

test('中継：機械の一覧を画面に合わせ、模擬のPLCも同じ台数とメーカーになる', async t => {
  const file = tmp(t), sim = startPlc({ ports: PORTS, panelPort: NET.panel });
  let gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file } });
  const base = `http://127.0.0.1:${NET.gw}`, acs = [];
  t.after(() => { acs.forEach(a => a.abort()); gw.stop(); sim.stop(); });
  let id, last;
  const open = async () => {
    // 前の中継とつながったままの古い接続が残っていると、最初の1回だけ失敗することがある
    const ac = new AbortController(), r = await until(() => fetch(base + '/plc/stream', { signal: ac.signal }).catch(() => null));
    acs.push(ac); id = last = null;
    let buf = '';
    (async () => { try { for await (const x of r.body) { buf += Buffer.from(x); const l = buf.split('\n\n'); buf = l.pop(); for (const y of l) { const d = JSON.parse(y.slice(6)); if (d.type === 'main') id = d.id; else last = d; } } } catch {} })();
    await until(() => id && last?.ok);
  };
  await open();
  const send = async (url, b) => { const x = await fetch(base + url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id, ...b }) }); return [x.status, await x.json()]; };
  const list = l => send('/plc/machines', { list: l }), all = (n, has = 'c1') => until(() => last.list.length === n && last.m[has] !== undefined && Object.keys(last.m).length === n && Object.values(last.m).every(Boolean), 8000);
  await all(4);
  const L = structuredClone(last.list);
  for (const bad of [[], [['a1', '他社', 'x']], [['__proto__', '三菱', 'x']], [L[0], L[0]], 'x', Array(13).fill(0).map((_, i) => ['m' + i, '三菱', 'x' + i])]) assert.equal((await list(bad))[0], 400);
  assert.equal((await send('/plc/machines', { list: L, id: -1 }))[0], 409);
  // 1台増やし、1台のメーカーを変え、1台減らす
  await send('/plc/signals', { m: 'a2', do: 'sig', key: 'count', text: 'DM500' });
  const next = [['a1', 'オムロン', '切曲機 1号'], L[2], L[3], ['m1', 'キーエンス', '<b>切曲機</b>']];
  assert.equal((await list(next))[0], 200);
  await all(4, 'm1');
  assert.deepEqual([Object.keys(sim.plc.m).sort(), sim.plc.maker.a1], [['a1', 'b1', 'c1', 'm1'], 'オムロン']);
  const go = m => send('/plc/cmd', { cmd: { type: 'start', m, work: 3, target: 50, start: 0, setup: 0, cycle: 30, dia: 13, shape: 'L', dims: [1, 2], cut: 900 } });
  for (const m of ['a1', 'm1']) assert.deepEqual([(await go(m))[0], sim.plc.m[m].work], [200, 3], m);
  assert.equal((await go('a2'))[0], 400);
  assert.deepEqual(last.out, {});                  // 入れ替えは通信断として知らせない
  // 戻した機械は、前の割り付けのまま
  await list([...next, L[1]]); await all(5);
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.deepEqual([c.a2.sig.count, c.a2.allow, c.a1.model], ['DM500', false, 'cj2m']);
  // 中継を開き直しても同じ一覧で動く
  gw.stop(); acs.pop().abort();
  gw = startGateway({ port: NET.gw, ports: PORTS, notify: { file: tmp(t) }, signals: { file } });
  await open(); await all(5);
  assert.deepEqual(last.list, [...next, L[1]]);
});

test('遠隔の起動：機械側の許可がなければ、起動と再開を頼まない。停止は頼める', () => {
  const plc = new Plc(), st = R.sample('2026-12-25'), run = n => { const out = []; for (let i = 0; i < n; i++) { const s = snap(plc); for (const id in s.m) s.m[id].deny = !plc.m[id].permit; const c = E.plcApply(st, s); out.push(...c); apply(plc, c); plc.scan(10); } return out; };
  run(20);
  const a = st.machines[0], work = plc.m.a1.work;
  assert.ok(work);
  plc.m.a1.permit = 0;
  E.stop(st, 'a1', '点検'); a.want = 'stop';
  run(5);
  assert.equal(plc.m.a1.state, M.STATE.ALARM);          // 停止は届く
  E.resume(st, 'a1'); a.want = 'run';
  assert.ok(!run(5).some(c => c.m === 'a1'));         // 再開は出さず、後から勝手に動き出すこともない
  assert.deepEqual([a.deny, a.want, !!a.stop], [true, undefined, true]);
  plc.m.a1.permit = 1;
  assert.ok(!run(5).some(c => c.m === 'a1' && c.type === 'resume'));
  assert.equal(plc.m.a1.state, M.STATE.ALARM);
  E.resume(st, 'a1'); a.want = 'run';
  run(5);
  assert.equal(plc.m.a1.state === M.STATE.ALARM, false);
  // 次の加工も、許可がない間は始めない。材料も出さない
  plc.m.b1.permit = 0; plc.m.c1.permit = 0;
  assert.ok(!run(50).some(c => c.type === 'start' && (c.m === 'b1' || c.m === 'c1')));
  // PLCも、許可がなければ依頼を受け付けない
  const cfg = S.initial('三菱');
  plc.m.a1.permit = 0;
  plc.poke('a1', S.parse(cfg, 'reqStart', cfg.sig.reqStart), 1); plc.scan(0.1);
  assert.equal(plc.m.a1.ack, 0);
  assert.throws(() => S.change('三菱', S.change('三菱', cfg, { do: 'sig', key: 'permit', text: '' }), { do: 'allow', on: true }), /遠隔の起動を許可/);
});

test('不良：PLCの本数は不良も数えたまま。良品は引いた本数になり、作る本数を増やして頼み直す', () => {
  const plc = new Plc(), st = E.sample('2026-12-25'), id = 'a1';
  for (const m of st.machines) if (m.stop) E.resume(st, m.id);
  st.sid = 5; Object.assign(plc.sys, { clock: st.now });
  const step = () => {
    plc.scan(5);
    const s = { sid: st.sid, day: Math.round(Date.parse(st.date) / 864e5) % 65536, clock: plc.sys.clock, lunchA: st.hours.lunch[0] / 60, lunchB: st.hours.lunch[1] / 60, close: st.hours.close / 60, m: Object.fromEntries(Object.entries(plc.m).map(([k, m]) => [k, { state: m.state, alarm: m.alarm, work: m.work, count: m.count, setup: m.setup }])) };
    for (const c of E.plcApply(st, s)) if (c.type === 'start') plc.request(c.m, { kind: 'reqStart', words: M.encode(S.DATA, { work: c.work, target: c.target, start: c.start, setup: c.setup, cycle: Math.round(c.cycle * 10), dia: c.dia, cut: c.cut }) });
  };
  for (let i = 0; i < 20; i++) step();
  const m = E.byId(st.machines, id), j = E.byId(st.jobs, m.cur), s = E.stepOf(j, m);
  assert.ok(plc.m[id].work === +j.id.slice(1) && s.done > 5);
  const raw = plc.m[id].count;
  E.addDefect(st, { jobId: j.id, mid: id, n: 3, why: '寸法', at: 'work', to: 'scrap' });
  assert.equal(s.done, raw - 3);
  step(); step();
  assert.equal(plc.m[id].target, j.count + 3);
  assert.ok(s.done >= raw - 3 && s.done === plc.m[id].count - 3);
  for (let i = 0; i < 6000 && s.done < j.count; i++) step();
  assert.equal(s.done, j.count);
  assert.equal(plc.m[id].work === +j.id.slice(1) ? plc.m[id].count : j.count + 3, j.count + 3);
});

test('初品がだめ：PLCの本数に入っていてもいなくても、最後に良品がそろう', () => {
  for (const wait of [false, true]) {
    let st = E.sample('2026-12-25');
    const plc = new Plc(), id = 'a1';
    for (const m of st.machines) if (m.stop) E.resume(st, m.id);
    st = E.setProcess(st, { do: 'first', key: 'on', value: true });
    apply(plc, E.plcApply(st, snap(plc)));
    const step = () => { plc.scan(5); apply(plc, E.plcApply(st, snap(plc))); };
    const m = E.byId(st.machines, id), was = m.cur;
    for (let i = 0; i < 9000 && (!m.cur || m.cur === was); i++) step();
    const j = E.byId(st.jobs, m.cur), s = E.stepOf(j, m);
    assert.ok(m.cur !== was && s.set.chk);
    if (wait) for (let i = 0; i < 9000 && s.done < 2; i++) step();
    E.addDefect(st, { jobId: j.id, mid: id, n: 1, why: '寸法', at: 'first', plc: true });
    for (let i = 0; i < 20000 && !E.jobDone(j); i++) step();
    assert.equal(s.done, j.count);
    assert.equal(s.ng, 1);
    // 機械が作った本数は、良品＋だめだった1本
    assert.equal(st.records.filter(r => r.jobId === j.id).reduce((a, r) => a + r.n, 0) + (st.defects[0].extra ? 1 : 0), j.count + 1);
  }
});
