// 機械の信号の割り付け：機種ごとの番地の範囲、番地の読み取りと検査、読んだ値の意味づけ。
// 通信はしない。中継（gateway.js）と画面（src/）の両方が使う
'use strict';
const oct = n => n.toString(8), hex = n => n.toString(16).toUpperCase();
// 番地の種類。code：電文で使う番号、base：番号の書き方、w：アプリから書いてよいか、pts：点数で範囲が決まる
const X = { code: 0x9c, bit: true, base: 8, pts: 'in', name: '入力' };
const Y = { code: 0x9d, bit: true, base: 8, pts: 'out', name: '出力' };
const M = max => ({ code: 0x90, bit: true, base: 10, max, w: true, name: '内部リレー' });
const D = max => ({ code: 0xa8, base: 10, max, w: true, name: 'データ' });
const dot = (code, bitCode, max, name, w) => ({ code, bitCode, base: 10, max, name, w, dot: true });
const OMRON = (io, d) => ({
  CIO: dot(0xb0, 0x30, io, '入出力'),
  W: dot(0xb1, 0x31, 511, '内部リレー', true),
  H: dot(0xb2, 0x32, 511, '保持リレー', true),
  D: { code: 0x82, base: 10, max: d, w: true, name: 'データ' },
});
// 範囲は三菱の公開マニュアル（FX5 Ethernet通信編、交信相手ごとのデバイス範囲）、点数とCP1Lの範囲は公開の仕様で確かめたもの。
// 点数の内訳を確かめられない機種は null にして、人に入れてもらう
const MODELS = {
  'fx5u-32': { name: 'FX5U-32M', maker: '三菱', in: 16, out: 16, area: { X, Y, M: M(32767), D: D(7999) } },
  'fx5u-64': { name: 'FX5U-64M', maker: '三菱', in: 32, out: 32, area: { X, Y, M: M(32767), D: D(7999) } },
  'fx5u-80': { name: 'FX5U-80M', maker: '三菱', in: 40, out: 40, area: { X, Y, M: M(32767), D: D(7999) } },
  fx5uj: { name: 'FX5UJ', maker: '三菱', area: { X, Y, M: M(7679), D: D(7999) } },
  kv: { name: 'KVシリーズ', maker: 'キーエンス', area: { DM: D(65534) } },
  'cp1l-em': { name: 'CP1L-EM', maker: 'オムロン', area: OMRON(199, 32767) },
  'cp1l-el': { name: 'CP1L-EL', maker: 'オムロン', area: OMRON(199, 9999) },
  cj2m: { name: 'CJ2M', maker: 'オムロン', area: OMRON(6143, 32767) },
};
// 機械ごとのPLC（模擬プログラムの組み合わせ）
const MACHINES = { a1: { maker: '三菱', model: 'fx5u-32', port: 5007 }, a2: { maker: 'キーエンス', model: 'kv', port: 5000 }, c1: { maker: 'オムロン', model: 'cj2m', port: 9600 }, b1: { maker: '三菱', model: 'fx5uj', port: 5008 } };
const MAKERS = { 三菱: { proto: 'MC', port: 5007 }, キーエンス: { proto: 'MC', port: 5000 }, オムロン: { proto: 'FINS', port: 9600 } };
// 画面から届いた機械の一覧 [[id, メーカー, 名前]] を確かめる
function machineList(l) {
  if (!Array.isArray(l) || !l.length || l.length > 12) throw new Error('機械は1〜12台です。');
  const seen = new Set();
  for (const x of l) {
    if (!Array.isArray(x) || x.length !== 3 || !/^[a-z]\d{1,6}$/.test(x[0]) || seen.has(x[0]) || !Object.hasOwn(MAKERS, x[1]) || typeof x[2] !== 'string' || !x[2] || x[2].length > 20) throw new Error('機械の一覧の形が違います。');
    seen.add(x[0]);
  }
  return l;
}
const PTS = 1024; // X・Yの番号は 0〜1777（8進）
const usesPts = cfg => !!MODELS[cfg.model].area.X;

// つなぐ相手。to が null なら見本用の模擬のPLC。工場の中だけで使う番号（と、このパソコン）に限り、外のサーバーにはつながせない
function address(host, port) {
  const s = String(host ?? '').normalize('NFKC').replace(/\s/g, ''), p = s.split('.').map(x => (/^\d{1,3}$/.test(x) ? +x : 999));
  if (p.length !== 4 || p.some(x => x > 255)) throw new Error('IPアドレスは「192.168.3.250」のように、0〜255の数字4つで入れてください。');
  const [a, b, c, d] = p, lan = a === 10 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168);
  if (!(lan && d !== 0 && d !== 255) && p.join('.') !== '127.0.0.1') throw new Error(lan ? '最後の数字が0と255のIPアドレスは使えません。' : '工場の中で使うIPアドレスを入れてください（192.168. か 10. か 172.16.〜172.31. で始まるもの）。');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('ポート番号は、1〜65535の整数で入れてください。');
  return { host: p.join('.'), port };
}

// 信号の使い道。k：bit＝ON/OFF、word＝数値、block＝続いた数値。w：アプリから書く
const DATA = ['work', 'target', 'start', 'setup', 'cycle', 'dia', 'shape', 'd0', 'd1', 'd2', 'cut', 'alarm'];
const USES = {
  run: { name: '運転中', k: 'bit' },
  alarm: { name: '異常で停止中', k: 'bit' },
  code: { name: '異常の番号', k: 'word' },
  count: { name: 'できた本数', k: 'word' },
  pulse: { name: '1本できた', k: 'bit' },
  work: { name: '加工中の絵符番号', k: 'word' },
  setup: { name: '段取りの残り（秒）', k: 'word' },
  beat: { name: '生存信号', k: 'word' },
  reqStart: { name: '起動の依頼', k: 'bit', w: true },
  reqStop: { name: '停止の依頼', k: 'bit', w: true },
  reqRun: { name: '再開の依頼', k: 'bit', w: true },
  data: { name: '加工の内容', k: 'block', w: true, len: DATA.length },
  ack: { name: '依頼を受け付けた', k: 'bit' },
  permit: { name: '遠隔の起動を許可', k: 'bit' },
};
const REQ = ['reqStart', 'reqStop', 'reqRun'];

function rangeOf(cfg, k) {
  const a = MODELS[cfg.model].area[k], n = cfg[a.pts];
  if (!a.pts) return `${k}0〜${k}${a.max}`;
  return n == null ? `${k}（点数を入れると決まります）` : n ? `${k}0〜${k}${oct(Math.ceil(n / 8) * 8 - 1)}` : `${k}なし`;
}

// 番地の文字を読む。だめなら理由を投げる。unit＝語（16ビット）の番号、bit＝語の中の位置（数値なら null）
function parse(cfg, key, text) {
  const u = USES[key], mod = MODELS[cfg.model], names = Object.keys(mod.area);
  let s = String(text).normalize('NFKC').replace(/\s/g, '').toUpperCase();
  if (mod.maker === 'オムロン') s = s.replace(/^DM/, 'D');
  if (mod.maker === 'キーエンス' && /^(R|MR|LR|CR|B)\d/.test(s)) throw new Error('この種類は、通信での番号の変わり方をまだ確かめられていません。DMに写した値の番地を入れてください。');
  const k = names.find(x => s.startsWith(x)), a = mod.area[k];
  if (!a) throw new Error(`${mod.name}では、${names.join('・')}で始まる番地を入れてください。`);
  const m = /^(\d{1,6})(?:\.([0-9A-F]{1,2}))?$/.exec(s.slice(k.length));
  if (!m || (a.bit && m[2])) throw new Error(`番地は「${k}${a.dot ? '10.00' : '100'}」のように入れてください。`);
  if (a.base === 8 && /[89]/.test(m[1])) throw new Error(`${k}は8進数なので、8と9は使えません（${k}7の次は${k}10）。`);
  if (u.w && !a.w) throw new Error('機械の入力や出力には、アプリから書けません。PLCの中の番地に依頼を書き、動かすかはPLCが決めます。');
  if (a.pts && cfg[a.pts] == null) throw new Error(`先に、${a.name}の点数を入れてください。`);
  const no = parseInt(m[1], a.base), len = u.len || (key === 'count' && cfg.two ? 2 : 1), max = a.pts ? Math.ceil(cfg[a.pts] / 8) * 8 - 1 : a.max;
  if (no + (a.bit ? 0 : len - 1) > max) throw new Error(`${mod.name}の範囲の外です。使えるのは${rangeOf(cfg, k)}です${len > 1 ? `（${len}個続けて使います）` : ''}。`);
  let bit = a.bit ? no % 16 : null;
  if (m[2]) {
    bit = mod.maker === '三菱' ? parseInt(m[2], 16) : /^\d+$/.test(m[2]) ? +m[2] : 99;
    if (bit > 15) throw new Error(`「.」の後は、${mod.maker === '三菱' ? '0〜F' : '00〜15'}です。`);
  }
  if (u.k !== 'bit' && bit != null) throw new Error(`「${u.name}」は数値なので、${names.filter(x => !mod.area[x].bit && !mod.area[x].dot).join('・')}の番地を入れてください。`);
  if (u.k === 'bit' && a.dot && bit == null) throw new Error(`ON/OFFは「${k}${no}.00」のように、位置まで入れてください。`);
  if (u.w && bit != null && !a.bit && !a.dot) throw new Error('書き込みには「.」の付いた番地を使えません。1つの番地をまるごと使ってください（1でON、0でOFF）。');
  const tail = a.bit || bit == null ? '' : '.' + (mod.maker === '三菱' ? hex(bit) : String(bit).padStart(2, '0'));
  return { k, a, no, unit: a.bit ? no >> 4 : no, bit, len, text: k + (a.base === 8 ? oct(no) : no) + tail };
}

// 使い道ごとの番地（at）と、直すところ（ng）
function check(cfg) {
  const at = {}, ng = {}, used = {};
  for (const key in USES) {
    if (!cfg.sig[key]) continue;
    let p;
    try { p = parse(cfg, key, cfg.sig[key]); } catch (e) { ng[key] = e.message; continue; }
    const mask = p.bit == null ? 0xffff : 1 << p.bit;
    for (let i = 0; i < p.len; i++) {
      const list = (used[`${p.k}/${p.unit + i}`] ||= []), hit = list.find(x => x.mask & mask);
      if (hit) ng[key] ||= `「${USES[hit.key].name}」と番地が重なっています。`;
      else list.push({ key, mask });
    }
    if (!ng[key]) at[key] = p;
  }
  return { at, ng };
}
// 指示を送る準備ができていなければ、その理由
function cannot(cfg) {
  const { at, ng } = check(cfg), miss = ['run', 'alarm', ...REQ, 'data', 'ack', 'permit'].filter(k => !at[k] && !ng[k]);
  if (Object.keys(ng).length) return '直すところがある番地が残っています。先に直してください。';
  return miss.length ? `${miss.map(k => `「${USES[k].name}」`).join('')}の番地を入れてください。` : '';
}

// 最初の割り付け。模擬プログラムのPLCに合わせてある
const BASE = {
  三菱: { model: 'fx5u-32', d: 'D', bit: n => 'M' + (100 + n), req: n => 'M' + (200 + n) },
  キーエンス: { model: 'kv', d: 'DM', bit: n => 'DM' + (110 + n), req: n => 'DM' + (220 + n) },
  オムロン: { model: 'cj2m', d: 'D', bit: n => 'W10.0' + n, req: n => 'W20.0' + n },
};
// その機械の最初の機種
const firstModel = (id, maker) => (MACHINES[id]?.maker === maker ? MACHINES[id].model : BASE[maker].model);
function initial(maker, model = BASE[maker].model) {
  const b = BASE[maker], d = n => b.d + n, m = MODELS[model];
  return {
    model, to: null, in: m.in ?? null, out: m.out ?? null, two: false, allow: true,
    sig: { run: b.bit(0), alarm: b.bit(1), code: d(102), count: d(104), pulse: b.bit(2), work: d(103), setup: d(106), beat: d(100), reqStart: b.req(0), reqStop: b.req(1), reqRun: b.req(2), data: d(201), ack: b.bit(3), permit: b.bit(4) },
  };
}
// 模擬のPLCが出している値：[番地, 名前, 値, ON/OFFか]
function simCells(maker, m) {
  const b = BASE[maker], d = n => b.d + n;
  return [
    [d(100), '生存信号', m.beat], [d(101), '状態', m.state], [d(102), '異常の番号', m.alarm], [d(103), '絵符番号', m.work], [d(104), 'できた本数', m.count], [d(105), '予定の本数', m.target], [d(106), '段取りの残り（秒）', Math.ceil(m.setup)],
    [b.bit(0), '運転中', +(m.state === 1 || m.state === 2), 1], [b.bit(1), '異常で停止中', +(m.state === 3), 1], [b.bit(2), '1本できた', +!!m.pulse, 1], [b.bit(3), '依頼を受け付けた', +!!m.ack, 1], [b.bit(4), '遠隔の起動を許可', +(m.permit !== 0), 1],
  ];
}

// 割り付けを変えて、新しい設定を返す。だめなら理由を投げる。何か変えたら「読むだけ」に戻し、確かめてから許可し直してもらう
function change(maker, cfg, b) {
  const c = structuredClone(cfg);
  // 番地だけを戻す。本物のPLCにつないでいるときは、許可も戻さない
  if (b.do === 'reset') return { ...initial(maker, b.model), to: c.to, allow: !c.to };
  if (b.do === 'allow') {
    if (b.on && cannot(c)) throw new Error(cannot(c));
    c.allow = b.on === true;
    return c;
  }
  c.allow = false;
  if (b.do === 'to') { c.to = String(b.host ?? '').trim() ? address(b.host, b.port) : null; return c; }
  const was = check(c).ng;
  if (b.do === 'sig') {
    if (!Object.hasOwn(USES, b.key)) throw new Error('知らない信号です。');
    const t = String(b.text ?? '').trim();
    c.sig[b.key] = t && parse(c, b.key, t).text;
  } else if (b.do === 'two') c.two = b.on === true;
  else if (b.do === 'model') {
    if (!Object.hasOwn(MODELS, b.v) || MODELS[b.v].maker !== maker) throw new Error('この機械では選べない機種です。');
    const m = MODELS[b.v];
    return Object.assign(c, { model: b.v, in: m.in ?? null, out: m.out ?? null }); // 範囲の外になった番地は残し、画面で知らせる
  } else if (b.do === 'pts') {
    if (b.k !== 'in' && b.k !== 'out') throw new Error('入力か出力を選んでください。');
    if (!Number.isInteger(b.v) || b.v < 0 || b.v > PTS) throw new Error(`点数は、0〜${PTS}の整数で入れてください。`);
    c[b.k] = b.v;
    return c;
  } else throw new Error('知らない操作です。');
  const ng = check(c).ng, bad = Object.keys(ng).find(k => !was[k]);
  if (bad) throw new Error(bad === (b.key || 'count') ? ng[bad] : `「${USES[bad].name}」と番地が重なっています。`);
  return c;
}
// ファイルから読んだ設定は信用せず、形をそろえる
function clean(maker, model, x) {
  const c = initial(maker, model);
  if (!x || typeof x !== 'object') return c;
  if (!x.to && typeof x.sig?.run === 'string' && x.sig.permit === undefined) return { ...c, allow: x.allow === true }; // 「遠隔の起動を許可」がなかった頃の、模擬の割り付け
  if (Object.hasOwn(MODELS, x.model) && MODELS[x.model].maker === maker) c.model = x.model;
  for (const k of ['in', 'out']) c[k] = Number.isInteger(x[k]) && x[k] >= 0 && x[k] <= PTS ? x[k] : null;
  c.two = x.two === true;
  for (const k in USES) c.sig[k] = typeof x.sig?.[k] === 'string' ? x.sig[k].slice(0, 20) : '';
  c.allow = x.allow === true && !cannot(c);
  if (x.to) try { c.to = address(x.to.host, x.to.port); } catch { c.allow = false; }
  return c;
}

// 読む番地を、近いものどうしまとめる
function plan(at) {
  const by = {};
  for (const key in at) if (!USES[key].w) for (let i = 0; i < at[key].len; i++) (by[at[key].k] ||= { a: at[key].a, set: new Set() }).set.add(at[key].unit + i);
  return Object.entries(by).flatMap(([k, { a, set }]) => {
    const out = [];
    for (const u of [...set].sort((x, y) => x - y)) {
      const g = out.at(-1);
      if (g && u - g.from - g.n < 16 && u - g.from < 64) g.n = u - g.from + 1;
      else out.push({ k, code: a.code, from: u, n: 1, addr: a.bit ? u * 16 : u });
    }
    return out;
  });
}
// 読んだ語から、使い道ごとの値にする。get(種類, 語の番号) → 値か null
function values(at, get) {
  const v = {};
  for (const key in at) {
    const p = at[key], w = USES[key].w ? null : get(p.k, p.unit);
    if (USES[key].w) continue;
    if (w == null) v[key] = null;
    else if (USES[key].k === 'bit') v[key] = p.bit == null ? +(w !== 0) : (w >> p.bit) & 1;
    else if (p.len === 2) { const h = get(p.k, p.unit + 1); v[key] = h == null ? null : w + h * 65536; } // 下の桁が先
    else v[key] = w;
  }
  return v;
}
// アプリの計算（plcApply）に渡す形にする。pulses：中継が数えた「1本できた」、asked：最後に受け付けられた絵符番号。
// 本数は、PLCが数えた値 → 「1本できた」を数えた値 → なし（人が入れる）の順に使う
function meaning(cfg, v, { pulses = 0, asked = 0 } = {}) {
  const ro = !cfg.allow, setup = v.setup ?? null, byPulse = v.count == null && v.pulse != null, work = v.work ?? (ro ? null : asked);
  return { state: v.alarm ? 3 : v.run ? (setup > 0 ? 2 : 1) : 0, alarm: v.code ?? null, work, count: v.count ?? (byPulse ? pulses : null), rel: byPulse || work == null, setup, ro, deny: !ro && !v.permit };
}
// 公開サイトで見せる見本の値。割り付けを変えると、模擬のPLCと同じように、使っていない番地は0になる
function sampleValues(maker, cfg, m) {
  const w = {}, base = initial(maker);
  for (const [t, , v, on] of simCells(maker, m)) {
    const p = parse(base, on ? 'run' : 'code', t), c = p.k + '/' + p.unit;
    w[c] = p.bit == null ? v : (w[c] || 0) | (v << p.bit);
  }
  return values(check(cfg).at, (k, u) => w[k + '/' + u] ?? 0);
}
module.exports = { MACHINES, MAKERS, machineList, firstModel, MODELS, USES, REQ, DATA, address, usesPts, rangeOf, parse, check, cannot, initial, simCells, change, clean, plan, values, meaning, sampleValues };
