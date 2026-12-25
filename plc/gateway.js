// 中継プログラム。PLCの値を0.25秒ごとに読んでブラウザへ送り、ブラウザの指示をPLCへ書く
'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { Client } = require('./protocols.js');
const M = require('./map.js');
const S = require('./signals.js');
const { local, readJson, page } = require('./web.js');
const { Watch, Notifier } = require('./notify.js');

// 画面の指示を、送る形にする。has：その機械があるか。{ words }＝模擬の時計へ、{ m, kind, words }＝機械への依頼と加工の内容
function encodeCommand(c, has = id => Object.hasOwn(M.PLC, id)) {
  const { CMD } = M;
  if (c.type === 'speed') return { words: M.encode(M.SYS_OUT, { cmd: CMD.SPEED, speed: c.speed }) };
  if (c.type === 'init') return { words: M.encode(M.SYS_OUT, { cmd: CMD.INIT, sid: c.sid, day: c.day, ...M.splitClock(c.clock), clear: c.clear ? 1 : 0, lunchA: c.lunchA, lunchB: c.lunchB, close: c.close }) };
  if (c.type === 'hours') return { words: M.encode(M.SYS_OUT, { cmd: CMD.HOURS, lunchA: c.lunchA, lunchB: c.lunchB, close: c.close }) };
  if (!has(c.m)) throw new Error('機械の指定が違います');
  if (c.type === 'stop') return { m: c.m, kind: 'reqStop', words: M.encode(S.DATA, { alarm: c.alarm }) };
  if (c.type === 'resume') return { m: c.m, kind: 'reqRun' };
  if (c.type === 'start') {
    const d = c.dims || [];
    return { m: c.m, kind: 'reqStart', words: M.encode(S.DATA, { work: c.work, target: c.target, start: c.start, setup: c.setup, cycle: Math.round(c.cycle * 10), dia: c.dia, shape: M.SHAPE[c.shape], d0: Math.round(d[0] || 0), d1: Math.round(d[1] || 0), d2: Math.round(d[2] || 0), cut: c.cut }) };
  }
  throw new Error('知らない指示です');
}

const wait = ms => new Promise(f => setTimeout(f, ms));
// 機械の一覧と、信号の割り付けの保管。
// p：id→{maker, name, port（模擬のPLCのポート）}、c：id→signals.js の形、old：削除したりメーカーを替えたりした機械の割り付け（戻したときに使う）
class Store {
  constructor({ file = path.join(os.homedir(), '.efu-board', 'signals.json') } = {}, ports = {}) {
    Object.assign(this, { file, ports });
    let x = {};
    try { x = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; }
    catch (e) { if (e.code !== 'ENOENT') { console.error('信号の割り付けを読めませんでした。元のファイルは signals.json.bad に残します'); try { fs.renameSync(file, file + '.bad'); } catch {} } }
    this.p = {}; this.c = {}; this.old = x._old && typeof x._old === 'object' ? x._old : {};
    let list = Object.entries(x).filter(([id, v]) => id !== '_old' && v?.maker).map(([id, v]) => [id, v.maker, v.name]);
    try { S.machineList(list); } catch { list = Object.entries(M.PLC).map(([id, p]) => [id, p.maker, p.name]); } // 一覧がなかった頃のファイルは、最初の4台
    this.set(list, x);
  }
  // 一覧を入れ替える。同じ機械の割り付けは残し、前にあった機械は許可を外して戻す
  set(list, from = this.c) {
    const p = {}, c = {}, old = { ...this.old }, used = new Set();
    for (const [id] of Object.entries(this.c)) old[id + '/' + this.p[id].maker] = { ...this.c[id], name: this.p[id].name };
    for (const [id, maker, name] of list) {
      const key = id + '/' + maker, keep = from === this.c ? this.p[id]?.maker === maker && this.c[id] : from[id], was = Object.hasOwn(old, key) && old[key];
      const x = keep || (was?.name === name ? { ...was, allow: was.allow && !was.to } : null);
      c[id] = S.clean(maker, S.firstModel(id, maker), x);
      let port = this.p[id]?.port ?? this.ports[id] ?? M.PLC[id]?.port ?? 0;
      if (!port || used.has(port)) for (port = (this.ports.a1 || 5007) + 10; used.has(port) || Object.values(this.p).some(y => y.port === port); port++);
      used.add(port);
      p[id] = { maker, name, port };
      delete old[key];
    }
    Object.assign(this, { p, c, old: Object.fromEntries(Object.entries(old).slice(-50)) });
  }
  setList(list) { const { p, c, old } = this; this.set(list); try { this.save(this.c); } catch (e) { Object.assign(this, { p, c, old }); throw e; } }
  save(c) {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify({ ...Object.fromEntries(Object.keys(c).map(id => [id, { ...c[id], maker: this.p[id].maker, name: this.p[id].name }])), _old: this.old }, null, 1));
      fs.renameSync(this.file + '.tmp', this.file);
    } catch { throw new Error('割り付けをファイルに保存できませんでした。'); }
  }
  change(id, b) {
    const { maker } = this.p[id], next = { ...this.c, [id]: S.change(maker, this.c[id], { ...b, model: S.firstModel(id, maker) }) };
    this.save(next);
    this.c = next;
  }
}

// panel：模擬のPLCの操作盤のポート。機械の一覧をここへ伝える
function start({ port = 8838, ports = {}, panel = port + 1, notify, signals } = {}) {
  // 本物のPLCには模擬の時計がない。模擬が1台もなければ、このパソコンの時刻を使う
  const own = { sid: 0, day: 0, speed: 0, lunchA: 0, lunchB: 0, close: 0 };
  const plc = {}, mem = {}, fresh = {}, clients = [], alive = {}, latest = {}, busy = {}, retry = {};
  // 機械ごとに覚えておくこと。pulses：数えた「1本できた」、asked：受け付けられた絵符番号、beatAt：生存信号が最後に変わった時、line：依頼の順番待ち
  const sig = new Store(signals, ports);
  const target = id => sig.c[id].to || { host: '127.0.0.1', port: sig.p[id].port };
  const link = id => {
    plc[id]?.end();
    plc[id] = new Client({ proto: S.MAKERS[sig.p[id].maker].proto, ...target(id) });
    mem[id] = { line: Promise.resolve(), ...mem[id], pulses: 0, last: null, asked: 0, beat: null, beatAt: Date.now(), raw: {}, err: 'つないでいます。' };
    latest[id] = null; alive[id] = false; retry[id] = 0;
  };
  const list = () => Object.entries(sig.p).map(([id, p]) => [id, p.maker, p.name]);
  // 模擬のPLCに、いまの機械の一覧を伝える。模擬があとから動いたときのため、つながらない間も伝え直す
  let told = 0;
  const tell = () => {
    if (Date.now() - told < 1000) return;
    told = Date.now();
    fetch(`http://127.0.0.1:${panel}/panel`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ list: Object.entries(sig.p).map(([id, p]) => [id, p.maker, p.name, p.port]) }), signal: AbortSignal.timeout(1000) }).catch(() => {});
  };
  // 送っている途中の依頼が終わるのを待つ
  const idle = async id => { const k = mem[id]; for (let l; k && l !== k.line;) { l = k.line; await l.catch(() => {}); } };
  const watch = new Watch(), note = new Notifier(notify);
  for (const id in sig.p) link(id);
  let n = 0, stopped = false, nextId = 0;
  const emit = (c, d) => c.res.write(`data: ${JSON.stringify(d)}\n\n`);

  // 1台がつながらなくても、ほかの機械は読み続ける
  async function readOne(id) {
    const cfg = sig.c[id], p = plc[id], { at } = S.check(cfg), k = mem[id], got = {};
    try {
      if (!alive[id] && cfg.allow) await clear(p, at); // 前に消しそこねた依頼を残さない
      let err = '';
      for (const g of S.plan(at)) {
        // 番地を断られても、ほかの番地は読む。通信が切れたときだけ外へ出る
        try { (await p.read(g.addr, g.n, g.code)).forEach((v, i) => { got[g.k + '/' + (g.from + i)] = v; }); }
        catch (e) { if (!/終了コード/.test(e.message)) throw e; err = `${g.k}の番地を読めません（${e.message}）。`; }
      }
      const s = cfg.to ? null : await p.read(M.ADDR.SYS_IN, M.SYS_IN.length), now = Date.now();
      if (cfg !== sig.c[id]) return latest[id]; // 読んでいる間に割り付けが変わった
      const v = S.values(at, (a, u) => got[a + '/' + u] ?? null);
      if (v.pulse && k.last === 0) k.pulses++; // OFFからONに変わったときだけ数える
      k.last = v.pulse ?? null;
      if (v.beat == null || v.beat !== k.beat) { k.beat = v.beat; k.beatAt = now; }
      const dead = now - k.beatAt > 5000;
      if (dead) err = '生存信号が5秒より長く変わりません。PLCが止まっているか、番地が違います。';
      Object.assign(k, { raw: v, err });
      alive[id] = true;
      return dead ? null : { m: S.meaning(cfg, v, k), sys: s && M.decode(M.SYS_IN, s) };
    } catch (e) {
      p.close();
      if (cfg !== sig.c[id]) return latest[id];
      const err = !cfg.to ? '模擬のPLCとつながっていません。' : p.met ? `${cfg.to.host}の${cfg.to.port}番には届きましたが、${sig.p[id].maker}のPLCとして応答しません（${e.message}）。ポート番号と、PLC側の通信の設定を確かめてください。` : `${cfg.to.host}の${cfg.to.port}番につながりません。IPアドレス、ポート番号、PLCの電源、LANケーブルを確かめてください。`;
      Object.assign(k, { raw: {}, err, last: null });
      alive[id] = false;
      if (!cfg.to) tell();
      return null;
    }
  }
  // 書き込みは、相手（to）を受け取って行う。途中でつなぐ相手が変わっても、新しい相手には書かない
  const put = (to, p, on) => p.bit == null ? to.write(p.no, [on ? 1 : 0]) : p.a.bit ? to.bit(p.no, 0, on, p.a.code) : to.bit(p.unit, p.bit, on, p.a.bitCode);
  const clear = async (to, at) => { for (const k of S.REQ) if (at[k]) await put(to, at[k], false); };
  // 依頼を1つ書き、PLCが「受け付けた」を返すのを待って、依頼を消す。動かすかどうかはPLCが決める
  async function ask(id, { kind, words }) {
    const cfg = sig.c[id], to = plc[id], { at } = S.check(cfg);
    if (!cfg.allow) throw new Error('この機械は「読むだけ」です。指示は送りません。');
    const acked = async on => {
      for (const end = Date.now() + 2000; ; await wait(50)) {
        const p = at.ack, [w] = await to.read(p.a.bit ? p.unit * 16 : p.unit, 1, p.a.code);
        if (!!(p.bit == null ? w : w >> p.bit & 1) === on) return true;
        if (Date.now() > end) return false;
      }
    };
    // 起動と再開は、機械側のスイッチが「許可」のときだけ頼む。直前にもう一度読む
    if (kind !== 'reqStop') {
      const p = at.permit, [w] = await to.read(p.a.bit ? p.unit * 16 : p.unit, 1, p.a.code);
      if (!(p.bit == null ? w : w >> p.bit & 1)) throw new Error('機械側で「遠隔の起動を許可」が切れています。機械のそばで許可してください。');
    }
    await clear(to, at);
    if (!await acked(false)) throw new Error('前の依頼の「受け付けた」が消えません。');
    if (kind === 'reqStart') await to.write(at.data.unit, words);
    if (kind === 'reqStop') await to.write(at.data.unit + words.length - 1, words.slice(-1)); // 止める理由だけ
    let ok;
    try { await put(to, at[kind], true); ok = await acked(true); } finally { await put(to, at[kind], false); }
    if (!ok) throw new Error('PLCが依頼を受け付けませんでした。');
    if (kind === 'reqStart') mem[id].asked = words[0];
  }
  // つながらない機械は1秒ごとに試す。待つ間も、つながっている機械の値は送る
  let sys = null; // 最後に読めた模擬の時計
  const real = () => Object.values(sig.c).every(c => c.to);
  // 時刻は、アプリの日付の0時からの秒。アプリの日付が先に進んでいる間は0のまま待つ
  const pcClock = () => { const d = new Date(); return Math.max(0, (Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 864e5 - own.day) * 86400 + d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()); };
  async function poll() {
    await Promise.all(Object.keys(plc).map(id => {
      if (busy[id] || Date.now() < (retry[id] || 0)) return;
      const p = plc[id];
      busy[id] = true;
      const r = readOne(id).then(v => { busy[id] = false; if (p !== plc[id]) return; latest[id] = v; if (v) delete fresh[id]; else retry[id] = Date.now() + 1000; });
      return alive[id] ? r : Promise.race([r, new Promise(f => setTimeout(f, 200))]);
    }));
    const live = Object.values(latest).filter(Boolean);
    sys = live.map(v => v.sys).filter(Boolean).sort((a, b) => M.clock(b) - M.clock(a))[0] || sys;
    const pc = real(), snap = { type: 'plc', ok: live.length > 0 && (pc || !!sys), n: ++n, pc, list: list() };
    if (snap.ok) {
      const s = pc ? own : sys;
      Object.assign(snap, { sid: s.sid, day: s.day, clock: pc ? pcClock() : M.clock(s), speed: s.speed, lunchA: s.lunchA, lunchB: s.lunchB, close: s.close, m: {} });
      for (const id in plc) snap.m[id] = latest[id] ? latest[id].m : null;
    }
    for (const ev of watch.update(Object.fromEntries(Object.keys(plc).filter(id => !fresh[id]).map(id => [id, !!latest[id]])), Date.now(), note.c.wait * 1000)) {
      ev.items = ev.items.map(i => ({ ...i, name: sig.p[i.id]?.name, maker: sig.p[i.id]?.maker }));
      note.handle(ev);
    }
    snap.out = watch.out();
    if (clients[0]) emit(clients[0], snap);
    if (!stopped) setTimeout(poll, 250);
  }
  poll();

  const server = http.createServer(async (q, r) => {
    const url = q.url.split('?')[0], json = (code, o) => r.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    if (!local(q)) return r.writeHead(403).end();
    if (url === '/plc/stream') {
      // 指示がぶつからないよう、PLCを動かせる画面は1つだけにする
      r.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      const c = { id: ++nextId, res: r };
      clients.push(c);
      emit(c, { type: clients[0] === c ? 'main' : 'busy', id: c.id });
      return q.on('close', () => {
        const was = clients[0] === c;
        clients.splice(clients.indexOf(c), 1);
        if (was && clients[0]) emit(clients[0], { type: 'promote' });
      });
    }
    if (url === '/plc/cmd' && q.method === 'POST') {
      const b = await readJson(q);
      if (!b || !clients[0] || b.id !== clients[0].id) return json(409, { error: 'この画面からは操作できません' });
      let cmd;
      try { cmd = encodeCommand(b.cmd || {}, id => Object.hasOwn(plc, id)); } catch (e) { return json(400, { error: e.message, n }); }
      if (!cmd.m && real()) {
        for (const k of { speed: ['speed'], hours: ['lunchA', 'lunchB', 'close'], init: ['sid', 'day', 'lunchA', 'lunchB', 'close'] }[b.cmd.type]) own[k] = b.cmd[k];
        return json(200, { n });
      }
      const id = cmd.m || Object.keys(plc).find(k => alive[k] && !sig.c[k].to); // 模擬の時計への命令は、本物のPLCには書かない
      if (!id) return json(502, { error: 'PLCにつながっていません', n });
      try {
        if (!cmd.m) await plc[id].write(M.ADDR.SYS_OUT, cmd.words);
        else await (mem[id].line = mem[id].line.catch(() => {}).then(() => ask(id, cmd)));
        return json(200, { n });
      } catch (e) { return json(502, { error: e.message, n }); }
    }
    const sigView = () => ({ cfg: sig.c, now: Object.fromEntries(Object.keys(plc).map(id => [id, { v: mem[id].raw, pulses: mem[id].pulses, err: mem[id].err }])) });
    if (url === '/plc/signals' && q.method === 'GET') return json(200, sigView());
    if (url === '/plc/signals' && q.method === 'POST') {
      const b = await readJson(q);
      if (!b || !clients[0] || b.id !== clients[0].id) return json(409, { error: 'この画面からは変えられません。' });
      if (!Object.hasOwn(plc, b.m)) return json(400, { error: '機械の指定が違います。' });
      try {
        const was = JSON.stringify(target(b.m));
        await idle(b.m);
        if (!Object.hasOwn(plc, b.m)) throw new Error('その機械はもうありません。');
        sig.change(b.m, b);
        Object.assign(mem[b.m], { pulses: 0, last: null, beatAt: Date.now() });
        if (JSON.stringify(target(b.m)) !== was) { link(b.m); fresh[b.m] = true; watch.drop(b.m); }
        return json(200, sigView());
      } catch (e) { return json(400, { error: e.message }); }
    }
    // 機械の増減、名前、メーカー。画面（主）の一覧に合わせる
    if (url === '/plc/machines' && q.method === 'POST') {
      const b = await readJson(q);
      if (!b || !clients[0] || b.id !== clients[0].id) return json(409, { error: 'この画面からは変えられません。' });
      try {
        S.machineList(b.list);
        await Promise.all(Object.keys(plc).map(idle));
        const was = Object.fromEntries(Object.keys(plc).map(id => [id, sig.p[id].maker]));
        sig.setList(b.list);
        for (const id in was) if (!sig.p[id]) { plc[id].end(); watch.drop(id); for (const o of [plc, mem, fresh, alive, latest, retry]) delete o[id]; }
        for (const id in sig.p) if (was[id] !== sig.p[id].maker) { link(id); fresh[id] = true; watch.drop(id); }
        told = 0; tell();
        return json(200, {});
      } catch (e) { return json(400, { error: e.message }); }
    }
    if (url === '/plc/notify' && q.method === 'GET') return json(200, note.view());
    if (url === '/plc/notify' && q.method === 'POST') {
      try { await note.change(await readJson(q) || {}); return json(200, note.view()); } catch (e) { return json(400, { error: e.message }); }
    }
    page(q, r);
  }).listen(port, '127.0.0.1');
  return { server, stop() { stopped = true; note.stop(); Object.values(plc).forEach(p => p.end()); server.close(); server.closeAllConnections(); } };
}
module.exports = { start, encodeCommand, Store };
if (require.main === module) { start(); console.log('中継を起動しました。タバネ: http://localhost:8838'); if (process.send) process.on('disconnect', () => process.exit()); }
