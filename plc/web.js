'use strict';
// このPCからの、同じ画面からのアクセスだけを通す（ほかのサイトから操作されないように）
function local(q) {
  const host = q.headers.host || '', o = q.headers.origin;
  if (!/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host)) return false;
  if (o && o !== 'http://' + host) return false;
  return q.method !== 'POST' || /^application\/json/.test(q.headers['content-type'] || '');
}
async function readJson(q) {
  let s = '';
  for await (const d of q) { s += d; if (s.length > 10000) return null; }
  try { return JSON.parse(s); } catch { return null; }
}
const fs = require('fs'), path = require('path');
// できあがった画面（dist）だけを配る。フォルダーの外や、ほかの種類のファイルは出さない
const DIST = path.join(__dirname, '..', 'dist'), TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css' };
function page(q, r) {
  const url = q.url.split('?')[0], m = /^\/(?:index\.html|assets\/[\w-]+\.(?:js|css))?$/.test(url), f = path.join(DIST, url === '/' ? 'index.html' : url);
  if (!m || q.method !== 'GET' || !fs.existsSync(f)) return r.writeHead(404).end();
  r.writeHead(200, { 'content-type': TYPES[path.extname(f)] + '; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }).end(fs.readFileSync(f));
}
module.exports = { local, readJson, page };
