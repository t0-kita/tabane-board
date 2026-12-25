// 機械ごとのPLCの最初の相手先（模擬プログラム）と、模擬プログラムとの取り決め。
// 本物のPLCの相手先と、機械の信号の番地は signals.js（画面の「設定」→「機械の信号」で変える）
'use strict';
// 機械ごとのPLC。三菱とキーエンスはMCプロトコル、オムロンはFINS/TCP
const { MACHINES } = require('./signals.js');
const PLC = {
  a1: { name: '切曲機 1号', ...MACHINES.a1, proto: 'MC', host: '127.0.0.1' },
  a2: { name: '切曲機 2号', ...MACHINES.a2, proto: 'MC', host: '127.0.0.1' },
  c1: { name: '切断機', ...MACHINES.c1, proto: 'FINS', host: '127.0.0.1' },
  b1: { name: '曲げ機', ...MACHINES.b1, proto: 'MC', host: '127.0.0.1' },
};
// 模擬プログラムが使う先頭の番地（三菱はD、キーエンスとオムロンはDM）。
// SYS_* は模擬の時計・倍速・働く時間（分）のためのもので、実機では使わない
const ADDR = { IN: 100, SYS_IN: 300, SYS_OUT: 400 };

// PLC → アプリ
const STATE = { IDLE: 0, RUN: 1, SETUP: 2, ALARM: 3, REST: 4, DONE: 5 };
const IN = ['beat', 'state', 'alarm', 'work', 'count', 'target', 'setup'];
const SYS_IN = ['sid', 'day', 'clockHi', 'clockLo', 'speed', 'lunchA', 'lunchB', 'close'];

// アプリ → 模擬の時計。先頭の番地に命令、続けて中身を1回で書く
const CMD = { INIT: 10, SPEED: 11, HOURS: 12 };
const SYS_OUT = ['cmd', 'sid', 'day', 'clockHi', 'clockLo', 'clear', 'speed', 'lunchA', 'lunchB', 'close'];
const SHAPE = { I: 1, L: 2, U: 3, H: 4, Z: 5, V: 6, M: 7, K: 8, W: 9, C: 10 };

const decode = (names, w) => Object.fromEntries(names.map((n, i) => [n, w[i]]));
function encode(names, o) {
  return names.map(n => {
    const v = o[n] ?? 0;
    if (!Number.isInteger(v) || v < 0 || v > 0xffff) throw new Error(`${n} の値が範囲外です`);
    return v;
  });
}
const clock = o => o.clockHi * 65536 + o.clockLo;
const splitClock = t => ({ clockHi: Math.floor(t / 65536), clockLo: Math.floor(t) % 65536 });

module.exports = { PLC, ADDR, STATE, IN, SYS_IN, CMD, SYS_OUT, SHAPE, decode, encode, clock, splitClock };
