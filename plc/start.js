// PLC役と中継を、別々のプログラムとしてまとめて起動する
'use strict';
const { spawn } = require('child_process'), path = require('path');
const kids = ['plc-sim.js', 'gateway.js'].map(f => spawn(process.execPath, [path.join(__dirname, f)], { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] }));
const stop = () => { kids.forEach(k => k.kill()); process.exit(); };
// PLC役だけが止まったときは中継を残す（画面と通知先に通信断を知らせるため）
kids[1].on('exit', stop);
process.on('SIGINT', stop); process.on('SIGTERM', stop);
