// PLCとの通信。三菱・キーエンス＝MCプロトコル（3Eフレーム・バイナリ）、オムロン＝FINS/TCP。
// 連続したワードの読み書きと、ON/OFF（ビット）1点の書き込み。番地の種類は番号で渡し、省くとデータ（D / DM）。
// ON/OFFを読むときも、16点まとめてワードで読む。外部ライブラリなし
'use strict';
const net = require('net');
const hex = s => Buffer.from(s.replace(/\s/g, ''), 'hex');
const u16 = (v, le) => { const b = Buffer.alloc(2); le ? b.writeUInt16LE(v) : b.writeUInt16BE(v); return b; };
const u32 = v => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; };
const pack = (w, le) => Buffer.concat(w.map(v => u16(v, le)));
const unpack = (b, le) => Array.from({ length: b.length / 2 }, (_, i) => le ? b.readUInt16LE(i * 2) : b.readUInt16BE(i * 2));
const code = n => n.toString(16).toUpperCase().padStart(4, '0');

// ---- MCプロトコル 3E ----（数値は下位バイトが先）
const MC = {
  size: b => b.length < 9 ? 0 : 9 + b.readUInt16LE(7),
  head: (sub, body) => Buffer.concat([hex(sub + '00 FF FF03 00'), u16(body.length, true), body]),
  req(cmd, addr, n, data, dc = 0xA8, sub = 0) { // A8 = D（キーエンスではDM）
    const dev = Buffer.from([addr & 255, addr >> 8 & 255, addr >> 16 & 255, dc]);
    return MC.head('5000', Buffer.concat([u16(0x10, true), u16(cmd, true), u16(sub, true), dev, u16(n, true), data || Buffer.alloc(0)]));
  },
  read: (addr, n, s, dc) => MC.req(0x0401, addr, n, null, dc),
  write: (addr, w) => MC.req(0x1401, addr, w.length, pack(w, true)),
  bit: (addr, bit, on, s, dc) => MC.req(0x1401, addr, 1, Buffer.from([on ? 0x10 : 0]), dc, 1), // 1点は4ビット。先の点が上の4ビット
  parse(b) {
    if (b.readUInt16BE(0) !== 0xD000) throw new Error('MCプロトコルの応答ではありません');
    const end = b.readUInt16LE(9);
    if (end) throw new Error('PLCの終了コード ' + code(end));
    return unpack(b.subarray(11), true);
  },
  // PLC側
  answer(b, s, mem) {
    const res = (end, d = Buffer.alloc(0)) => MC.head('D000', Buffer.concat([u16(end, true), d]));
    if (b.readUInt16BE(0) !== 0x5000 || b.length < 21) return null;
    const cmd = b.readUInt16LE(11), addr = b.readUIntLE(15, 3), n = b.readUInt16LE(19);
    const sub = b.readUInt16LE(13), dc = b[18];
    if (sub === 1 && cmd === 0x1401 && n === 1 && b.length === 22) return res(mem.bit?.(dc, addr, 0, b[21] >> 4) ? 0 : 0xC056);
    if (sub !== 0) return res(0xC059);
    if (cmd === 0x0401) { const w = mem.read(addr, n, dc); return w ? res(0, pack(w, true)) : res(0xC056); }
    if (cmd === 0x1401) {
      if (b.length !== 21 + n * 2) return res(0xC061);
      return res(mem.write(addr, unpack(b.subarray(21), true), dc) ? 0 : 0xC056);
    }
    return res(0xC059);
  },
};

// ---- FINS/TCP ----（数値は上位バイトが先。最初に局番のやりとりがある）
const FINS = {
  size: b => b.length < 8 ? 0 : 8 + b.readUInt32BE(4),
  wrap: (cmd, body, err = 0) => Buffer.concat([Buffer.from('FINS'), u32(8 + body.length), u32(cmd), u32(err), body]),
  hello: () => FINS.wrap(0, u32(0)),               // 局番は自動で割り当ててもらう
  welcome(b, s) {
    if (b.readUInt32BE(8) !== 1 || b.readUInt32BE(12) || b.length < 24) throw new Error('FINSの接続を断られました');
    s.me = b[19]; s.plc = b[23]; s.sid = 0;
  },
  req(mrsrc, addr, n, s, data, dc = 0x82, bit = 0) { // 82 = DM
    s.sid = s.sid + 1 & 255;
    return FINS.wrap(2, Buffer.concat([Buffer.from([0x80, 0, 2, 0, s.plc, 0, 0, s.me, 0, s.sid]), u16(mrsrc), Buffer.from([dc]), u16(addr), Buffer.from([bit]), u16(n), data || Buffer.alloc(0)]));
  },
  read: (addr, n, s, dc) => FINS.req(0x0101, addr, n, s, null, dc),
  bit: (addr, bit, on, s, dc) => FINS.req(0x0102, addr, 1, s, Buffer.from([on ? 1 : 0]), dc, bit), // 1点は1バイト
  write: (addr, w, s) => FINS.req(0x0102, addr, w.length, s, pack(w)),
  parse(b, s) {
    if (b.readUInt32BE(12) || b.length < 30) throw new Error('FINS/TCPのエラー ' + b.readUInt32BE(12));
    if (b[25] !== s.sid) throw new Error('FINSの応答の番号が合いません');
    const end = b.readUInt16BE(28);
    if (end) throw new Error('PLCの終了コード ' + code(end));
    return unpack(b.subarray(30));
  },
  answer(b, s, mem) {
    if (b.toString('latin1', 0, 4) !== 'FINS' || b.length < 16) return null;
    const cmd = b.readUInt32BE(8);
    if (cmd === 0) { s.node = b.length >= 20 && b[19] || 239; s.ok = true; return FINS.wrap(1, Buffer.concat([u32(s.node), u32(1)])); }
    if (cmd !== 2 || !s.ok || b.length < 34) return null;
    const f = b.subarray(16), h = Buffer.from([0xC0, 0, 2, f[6], f[7], f[8], f[3], f[4], f[5], f[9]]);
    const res = (end, d = Buffer.alloc(0)) => FINS.wrap(2, Buffer.concat([h, f.subarray(10, 12), u16(end), d]));
    const c = f.readUInt16BE(10), addr = f.readUInt16BE(13), n = f.readUInt16BE(16);
    const dc = f[12];
    if (dc < 0x80) return res(c === 0x0102 && n === 1 && f.length === 19 && mem.bit?.(dc, addr, f[15], f[18]) ? 0 : 0x1101);
    if (c === 0x0101) { const w = mem.read(addr, n, dc); return w ? res(0, pack(w)) : res(0x1103); }
    if (c === 0x0102) {
      if (f.length !== 18 + n * 2) return res(0x1003);
      return res(mem.write(addr, unpack(f.subarray(18)), dc) ? 0 : 0x1103);
    }
    return res(0x0401);
  },
};

const PROTO = { MC, FINS };

// 届いたバイト列を1通ずつに切り分ける
function frames(sock, p, onFrame) {
  let buf = Buffer.alloc(0);
  sock.on('data', d => {
    buf = Buffer.concat([buf, d]);
    for (let n; (n = p.size(buf)); ) {
      if (n > 4096) return sock.destroy();
      if (buf.length < n) return;
      const f = buf.subarray(0, n);
      buf = buf.subarray(n);
      onFrame(f);
    }
  });
}

// PLC側。mem.read(番地, 個数, 種類) → 配列か null、mem.write(番地, 配列, 種類) と mem.bit(種類, 番地, 位置, 値) → 真偽
function serve({ proto, port, host, mem }) {
  const p = PROTO[proto], socks = new Set();
  const server = net.createServer(sock => {
    if (mem.offline?.()) return sock.destroy();
    const s = {};
    socks.add(sock);
    sock.on('error', () => {}).on('close', () => socks.delete(sock));
    frames(sock, p, f => { const r = p.answer(f, s, mem); r ? sock.write(r) : sock.destroy(); });
  });
  server.listen(port, host);
  return { server, end() { return new Promise(f => { server.close(f); this.drop(); }); }, drop() { for (const s of socks) s.destroy(); }, close() { server.close(); this.drop(); } };
}

// アプリ側。1つの接続では、応答を待ってから次を送る
class Client {
  constructor({ proto, port, host, timeout = 1000 }) {
    Object.assign(this, { p: PROTO[proto], port, host, timeout, sock: null, wait: null, line: Promise.resolve() });
  }
  async connect() {
    if (this.gone) throw new Error('つなぐ相手が変わりました');
    this.met = false; // 相手の機器までは届いたか
    const s = net.connect(this.port, this.host);
    s.setNoDelay(true);
    await new Promise((ok, ng) => {
      const t = setTimeout(() => s.destroy(new Error('PLCに接続できません')), this.timeout);
      s.on('error', ng);
      s.once('connect', () => { clearTimeout(t); ok(); });
      s.on('close', () => {
        clearTimeout(t);
        if (this.sock === s) this.sock = null;
        ng(new Error('PLCに接続できません'));
        if (this.wait?.s === s) this.wait.ng(new Error('PLCとの接続が切れました'));
      });
    });
    if (this.gone) { s.destroy(); throw new Error('つなぐ相手が変わりました'); }
    this.met = true;
    this.sock = s; this.st = {};
    frames(s, this.p, f => { if (this.wait?.s === s) this.wait.ok(f); });
    if (this.p.hello) this.p.welcome(await this.swap(this.p.hello()), this.st);
  }
  swap(bytes) {
    return new Promise((ok, ng) => {
      const s = this.sock;
      if (!s) return ng(new Error('PLCにつながっていません'));
      const end = f => v => { clearTimeout(t); this.wait = null; f(v); };
      const t = setTimeout(() => { end(ng)(new Error('PLCの応答がありません')); this.close(); }, this.timeout);
      this.wait = { s, ok: end(ok), ng: end(ng) };
      s.write(bytes);
    });
  }
  queue(job) { const r = this.line.then(job); this.line = r.catch(() => {}); return r; }
  read(addr, n, dc) {
    return this.queue(async () => {
      if (!this.sock) await this.connect();
      const w = this.p.parse(await this.swap(this.p.read(addr, n, this.st, dc)), this.st);
      if (w.length !== n) throw new Error('PLCの応答の長さが違います');
      return w;
    });
  }
  write(addr, words) {
    return this.queue(async () => {
      if (!this.sock) await this.connect();
      this.p.parse(await this.swap(this.p.write(addr, words, this.st)), this.st);
    });
  }
  bit(addr, bit, on, dc) {
    return this.queue(async () => {
      if (!this.sock) await this.connect();
      this.p.parse(await this.swap(this.p.bit(addr, bit, on, this.st, dc)), this.st);
    });
  }
  end() { this.gone = true; this.close(); } // もう使わない
  close() { const s = this.sock; this.sock = null; s?.destroy(); }
}
module.exports = { serve, Client, MC, FINS };
