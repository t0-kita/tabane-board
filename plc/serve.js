// PLCなしでタバネを開くための小さなサーバー。Teamsの予定表とつなぐには、ファイルではなく http://localhost で開く必要がある
'use strict';
const http = require('http');
const { local, page } = require('./web.js');
// 204＝中継はない、という返事。画面はそれを見て時計で動く
const start = (port = 8840) => http.createServer((q, r) => (!local(q) ? r.writeHead(403).end() : q.url === '/plc/stream' ? r.writeHead(204).end() : page(q, r))).listen(port, '127.0.0.1');
module.exports = { start };
if (require.main === module) start().on('listening', () => console.log('タバネ: http://localhost:8840 （この窓を閉じると終わります）')).on('error', e => { console.log(e.code === 'EADDRINUSE' ? 'もう動いています。http://localhost:8840 を開いてください。' : e.message); process.exitCode = 1; });
