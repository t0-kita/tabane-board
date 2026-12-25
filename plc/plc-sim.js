// PLC役の模擬プログラム。機械（最初は4台）の動きをまね、三菱・キーエンス・オムロンの方式で値を出す。
// 操作盤の画面（http://localhost:8839）から異常を起こしたり、復旧したりできる
'use strict';
const http = require('http');
const { serve } = require('./protocols.js');
const M = require('./map.js');
const E = require('../engine.js');
const S = require('./signals.js');
const { STATE, CMD } = M;

class Plc {
  constructor() {
    this.sys = { sid: 0, day: 0, clock: E.OPEN, speed: 0, lunchA: 720, lunchB: 780, close: E.CLOSE / 60 }; // 昼休みと終業は分
    this.m = {}; this.mem = {}; this.offline = {}; this.maker = {};
    // データ（D・DM）と内部リレー（三菱はM、オムロンはW）。リレーは16点で1語
    for (const id in M.PLC) this.add(id, M.PLC[id].maker);
  }
  add(id, maker) { this.maker[id] = maker; this.m[id] = this.blank(); this.mem[id] = { d: new Uint16Array(8000), r: new Uint16Array(512) }; }
  remove(id) { for (const k of ['maker', 'm', 'mem', 'offline']) delete this[k][id]; }
  blank() { return { beat: 0, state: 0, alarm: 0, work: 0, count: 0, target: 0, setup: 0, cycle: 0, acc: 0, pulse: 0, ack: 0, permit: 1, data: null }; }

  // dt：進める秒数（倍速後）
  scan(dt) {
    dt = Math.max(0, Math.min(dt, this.sys.close * 60 - this.sys.clock));
    const lunch = this.sys.clock >= this.sys.lunchA * 60 && this.sys.clock < this.sys.lunchB * 60;
    this.sys.clock += dt;
    for (const id in this.m) {
      const m = this.m[id];
      this.listen(id);
      m.pulse = Math.max(0, m.pulse - 1);
      m.beat = (m.beat + 1) & 0xffff;
      if (m.alarm) m.state = STATE.ALARM;
      else if (lunch) m.state = STATE.REST;
      else if (!m.work) m.state = STATE.IDLE;
      else if (m.count >= m.target) m.state = STATE.DONE;
      else {
        let t = dt;
        if (m.setup > 0) { const x = Math.min(m.setup, t); m.setup -= x; t -= x; }
        m.state = m.setup > 0 ? STATE.SETUP : STATE.RUN;
        m.acc += t / m.cycle;
        const n = Math.floor(m.acc + 1e-9);
        m.acc -= n;
        m.count = Math.min(m.target, m.count + n);
        if (n > 0) m.pulse = 5; // 「1本できた」は5回分（0.5秒）ONにする
        if (m.count >= m.target) m.state = STATE.DONE;
      }
    }
  }

  // いまの値を、割り付けの最初の番地に写す
  refresh(id) {
    const maker = this.maker[id], cfg = S.initial(maker);
    for (const [t, , v, on] of S.simCells(maker, this.m[id])) this.poke(id, S.parse(cfg, on ? 'run' : 'code', t), v);
    M.encode(M.SYS_IN, { ...this.sys, ...M.splitClock(this.sys.clock) }).forEach((v, i) => { this.mem[id].d[M.ADDR.SYS_IN + i] = v; });
  }
  poke(id, p, v) {
    const { d, r } = this.mem[id];
    if (p.bit == null) d[p.unit] = v;
    else r[p.unit] = v ? r[p.unit] | 1 << p.bit : r[p.unit] & ~(1 << p.bit);
  }
  peek(id, key) {
    const cfg = S.initial(this.maker[id]), p = S.parse(cfg, key, cfg.sig[key]), { d, r } = this.mem[id];
    return p.bit == null ? d[p.unit] : r[p.unit] >> p.bit & 1;
  }

  // 番地の種類ごとに読む。範囲の外なら null。使っていない番地は 0（実機と同じ）
  read(id, addr, n, code = 0xA8) {
    this.refresh(id);
    const { d, r } = this.mem[id], cut = (w, i) => (n > 0 && i + n <= w.length ? [...w.slice(i, i + n)] : null);
    if (code === 0xA8 || code === 0x82) return cut(d, addr);
    if (code === 0x90) return addr % 16 ? null : cut(r, addr / 16);
    if (code === 0xB1) return cut(r, addr);
    return [0x9C, 0x9D, 0xB0, 0xB2].includes(code) && n > 0 && n < 100 ? Array(n).fill(0) : null;
  }

  // 書き込みは番地が正しければ成功する。入力・出力には書かせない
  write(id, addr, w, code = 0xA8) {
    const { d } = this.mem[id];
    if ((code !== 0xA8 && code !== 0x82) || addr + w.length > d.length) return false;
    d.set(w, addr);
    if (addr === M.ADDR.SYS_OUT && w.length === M.SYS_OUT.length) {
      const c = M.decode(M.SYS_OUT, w);
      if (c.cmd === CMD.SPEED) this.sys.speed = c.speed;
      if (c.cmd === CMD.INIT || c.cmd === CMD.HOURS) Object.assign(this.sys, { lunchA: c.lunchA, lunchB: c.lunchB, close: c.close });
      if (c.cmd === CMD.INIT) {
        Object.assign(this.sys, { sid: c.sid, day: c.day, clock: M.clock(c) });
        if (c.clear) for (const k in this.m) this.m[k] = { ...this.blank(), permit: this.m[k].permit };
      }
    }
    return true;
  }
  bit(id, code, addr, bit, on) {
    const mc = code === 0x90, unit = mc ? addr >> 4 : addr;
    if ((!mc && code !== 0x31) || unit >= 512 || bit > 15) return false;
    this.poke(id, { unit, bit: mc ? addr & 15 : bit }, on);
    return true;
  }

  // PLCのプログラムの役：依頼がONになったら1回だけ受け付け、「受け付けた」を返す。依頼が消えたら、それも消す
  listen(id) {
    const m = this.m[id], kind = ['reqStop', 'reqStart', 'reqRun'].find(k => this.peek(id, k));
    if (kind && kind !== 'reqStop' && !m.permit) { m.ack = 0; return; } // 機械側の許可がなければ、起動と再開は受け付けない
    if (kind && !m.ack) this.request(id, { kind, words: [...this.mem[id].d.slice(201, 201 + S.DATA.length)] });
    m.ack = +!!kind;
  }
  request(id, { kind, words }) {
    const m = this.m[id], c = words && M.decode(S.DATA, words);
    // 同じ絵符の依頼が2回届いても、やり直さない
    if (kind === 'reqStart' && c.work && c.target && c.cycle && m.work !== c.work)
      Object.assign(m, { work: c.work, target: c.target, count: Math.min(c.start, c.target), setup: c.setup, cycle: c.cycle / 10, acc: 0, data: c });
    else if (kind === 'reqStart' && c.cycle && m.work === c.work) { // 速さと、不良の作り直しで増えた本数だけは変わることがある
      m.cycle = c.cycle / 10;
      if (c.target !== m.target && c.target >= m.count) { if (m.count >= m.target) m.setup = c.setup; m.target = c.target; }
    }
    if (kind === 'reqStop' && !m.alarm) m.alarm = c.alarm || 5;
    if (kind === 'reqRun' && m.alarm < E.PLC_ALARM) m.alarm = 0; // 機械側の異常は操作盤でだけ復旧できる
  }
}

const PAGE = `<!DOCTYPE html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>PLC役の操作盤</title><style>
body{margin:0;background:#dfe3e0;color:#16211c;font:16px/1.5 "BIZ UDPGothic","Yu Gothic UI",Meiryo,sans-serif}main{max-width:1100px;margin:auto;padding:16px}h1{font-size:22px;margin:0 0 4px}
.g{display:grid;grid-template-columns:repeat(auto-fit,minmax(250px,1fr));gap:14px;margin-top:16px}section{background:#f7f8f6;border:1px solid #9aa59f;border-radius:6px;padding:14px}h2{font-size:18px;margin:0;display:flex;justify-content:space-between}
.lamp{display:inline-block;padding:0 10px;border-radius:4px;background:#c9d0cc;font-size:15px}.lamp.s1{background:#1f8a4c;color:#fff}.lamp.s2,.lamp.s5{background:#f0c23a}.lamp.s3{background:#c22b23;color:#fff}
.big{font-size:28px;font-weight:700;margin:8px 0}button{font:inherit;min-height:44px;margin:4px 4px 0 0;border:1px solid #77837c;border-radius:6px;background:#fff;cursor:pointer}button.r{background:#16211c;color:#fff}table{font-size:14px;margin-top:10px;border-collapse:collapse;width:100%}td{border-top:1px solid #ccd3cf;padding:2px 0}td:last-child{text-align:right;font-variant-numeric:tabular-nums}</style>
<main><h1>PLC役の操作盤（模擬）</h1><div id="s"></div><div class="g" id="g"></div></main><script>
const S=['待機','加工中','段取り','異常停止','昼休み','加工完了'],A=ALARMS;let L='';
function build(N){g.textContent='';for(const [id,maker,name,port] of N){const e=document.createElement('section');e.innerHTML='<h2><span></span><span class="lamp"></span></h2><div>'+maker+'、'+(maker==='オムロン'?'FINS/TCP':'MCプロトコル')+'、'+port+'番</div><div class="big"></div><div class="a"></div>'+Object.keys(A).filter(c=>c>=10).map(c=>'<button data-m="'+id+'" data-c="'+c+'">'+A[c]+'</button>').join('')+'<button class="r" data-m="'+id+'" data-c="0">復旧する</button><button data-m="'+id+'" data-o="1"></button><button data-m="'+id+'" data-k="1"></button><table></table>';e.id=id;e.querySelector('span').textContent=name;g.append(e)}}
onclick=e=>{const b=e.target.closest('button');if(b)fetch('/panel',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(b.dataset.k?{m:b.dataset.m,permit:b.textContent.includes('許可する')}:b.dataset.o?{m:b.dataset.m,offline:b.textContent==='通信を切る'}:{m:b.dataset.m,alarm:+b.dataset.c})}).then(up)};
async function up(){try{const d=await(await fetch('/panel')).json(),c=d.sys.clock;s.textContent='PLCの時計 '+Math.floor(c/3600)+':'+String(Math.floor(c%3600/60)).padStart(2,'0')+'、速さ '+d.sys.speed+'倍';
if(L!==JSON.stringify(d.list))build(d.list),L=JSON.stringify(d.list);for(const [id] of d.list){const m=d.m[id],q=x=>document.querySelector('#'+id+' '+x);q('.lamp').textContent=S[m.state];q('.lamp').className='lamp s'+m.state;q('.big').textContent=m.count+' / '+m.target+' 本';q('.a').textContent=m.alarm?'異常 '+m.alarm+'：'+(A[m.alarm]||''):' ';
q('[data-k]').textContent=m.permit?'遠隔の起動を禁止する':'遠隔の起動を許可する';q('[data-o]').textContent=d.offline[id]?'通信を戻す':'通信を切る';q('table').innerHTML=d.cells[id].map(r=>'<tr><td>'+r[0]+' '+r[1]+'<td>'+r[2]).join('')}}catch{s.textContent='PLC役が止まっています'}}
setInterval(up,500);up()</script>`;

// 操作盤に出す表：番地、名前、値
function panelCells(plc, id) {
  const maker = plc.maker[id], sig = S.initial(maker).sig, on = v => (v ? 'ON' : 'OFF');
  return [...S.simCells(maker, plc.m[id]).map(([a, t, v, b]) => [a, t, b ? on(v) : v]), ...S.REQ.map(k => [sig[k], S.USES[k].name, on(plc.peek(id, k))])];
}

function start({ ports = {}, panelPort = 8839 } = {}) {
  const plc = new Plc(), host = '127.0.0.1', lines = {};
  let list = Object.entries(M.PLC).map(([id, p]) => [id, p.maker, p.name, ports[id] || p.port]);
  const open = (id, port) => serve({
    proto: S.MAKERS[plc.maker[id]].proto, port, host,
    mem: { read: (a, n, c) => plc.read(id, a, n, c), write: (a, w, c) => plc.write(id, a, w, c), bit: (c, a, b, v) => plc.bit(id, c, a, b, v), offline: () => plc.offline[id] },
  });
  for (const [id, , , port] of list) lines[id] = open(id, port);
  // 中継から届いた機械の一覧に合わせて、機械を増やす・減らす・メーカーを替える
  let turn = Promise.resolve();
  const setList = next => (turn = turn.then(async () => {
    S.machineList(next.map(x => x.slice(0, 3)));
    if (!next.every(x => Number.isInteger(x[3]) && x[3] > 0 && x[3] < 65536)) throw new Error('ポート番号が違います。');
    if (JSON.stringify(next) === JSON.stringify(list)) return;
    const same = list.filter(([id, k, , p]) => next.some(x => x[0] === id && x[1] === k && x[3] === p)).map(x => x[0]);
    for (const [id] of list) if (!same.includes(id)) { const l = lines[id]; plc.remove(id); delete lines[id]; await l.end(); }
    for (const [id, maker, , port] of next) if (!same.includes(id)) {
      plc.add(id, maker);
      (lines[id] = open(id, port)).server.on('error', e => console.error(`模擬のPLCを${port}番で開けませんでした（${e.code}）`));
    }
    list = next;
  }).catch(e => { console.error(e.message); }));
  let last = Date.now();
  const timer = setInterval(() => { const n = Date.now(); plc.scan((n - last) / 1000 * plc.sys.speed); last = n; }, 100);
  const { local, readJson } = require('./web.js');
  const panel = http.createServer(async (q, r) => {
    if (!local(q)) { r.writeHead(403).end(); return; }
    if (q.url === '/panel' && q.method === 'POST') {
      const b = await readJson(q);
      if (Array.isArray(b?.list)) { await setList(b.list.filter(Array.isArray)); r.writeHead(204).end(); return; }
      const m = b && Object.hasOwn(plc.m, b.m) && plc.m[b.m];
      if (m && typeof b.offline === 'boolean') { plc.offline[b.m] = b.offline; if (b.offline) lines[b.m].drop(); }
      else if (m && typeof b.permit === 'boolean') m.permit = +b.permit;
      else if (m && (b.alarm === 0 || E.ALARMS[b.alarm])) m.alarm = b.alarm;
      else { r.writeHead(400).end(); return; }
      r.writeHead(204).end();
    } else if (q.url === '/panel') r.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ list, sys: plc.sys, m: plc.m, offline: plc.offline, cells: Object.fromEntries(Object.keys(plc.m).map(id => [id, panelCells(plc, id)])) }));
    else r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PAGE.replace('ALARMS', JSON.stringify(E.ALARMS)));
  }).listen(panelPort, host);
  return { plc, stop() { clearInterval(timer); Object.values(lines).forEach(l => l.close()); panel.close(); panel.closeAllConnections(); } };
}
module.exports = { Plc, start };
if (require.main === module) { start(); console.log('PLC役を起動しました。操作盤: http://localhost:8839'); if (process.send) process.on('disconnect', () => process.exit()); }
