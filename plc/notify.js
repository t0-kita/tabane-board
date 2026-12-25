// 通信断の見張りと、通知先への送信。画面が閉じていても、中継が動いていれば送る
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const M = require('./map.js');

// 送り先の種類ごとの本文の形
const KINDS = {
  slack: { name: 'Slack', body: t => ({ text: t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;') }) },
  teams: { name: 'Teams', body: t => ({ type: 'message', attachments: [{ contentType: 'application/vnd.microsoft.card.adaptive', contentUrl: null, content: { $schema: 'http://adaptivecards.io/schemas/adaptive-card.json', type: 'AdaptiveCard', version: '1.2', body: t.split('\n').map((x, i) => ({ type: 'TextBlock', text: x, wrap: true, ...(i ? {} : { weight: 'Bolder' }) })) } }] }) },
  gchat: { name: 'Google Chat', body: t => ({ text: t }) },
};
const WAITS = [5, 10, 30, 60, 180, 300];
const STABLE = 5000; // 戻ってから5秒続いたら、復旧とみなす

// 通信断の見張り。つながったり切れたりを繰り返しても、通知は1回にまとめる
class Watch {
  constructor() { this.m = {}; }
  // ok: 機械id→つながっているか。知らせることがあれば {type, items:[{id, since, until}]} を返す
  update(ok, now, wait) {
    for (const id in ok) {
      const s = this.m[id] ||= { since: 0, back: 0, told: false };
      if (!ok[id]) { s.since ||= now; s.back = 0; }
      else if (s.since) { if (s.told) s.back ||= now; else s.since = 0; }
    }
    const all = Object.entries(this.m), ev = [];
    if (all.some(([, s]) => s.since && !s.told && now - s.since >= wait)) {
      const hit = all.filter(([, s]) => s.since && !s.told);
      hit.forEach(([, s]) => { s.told = true; });
      ev.push({ type: 'down', items: hit.map(([id, s]) => ({ id, since: s.since })) });
    }
    if (all.some(([, s]) => s.back && now - s.back >= STABLE)) {
      const hit = all.filter(([, s]) => s.told && s.back);
      ev.push({ type: 'up', items: hit.map(([id, s]) => ({ id, since: s.since, until: s.back })) });
      hit.forEach(([, s]) => Object.assign(s, { since: 0, back: 0, told: false }));
    }
    return ev;
  }
  // つなぐ相手を変えた機械は、つながるまで見張らない（番号を入れている途中で知らせないように）
  drop(id) { delete this.m[id]; }
  // 知らせたあと、まだ戻っていない機械
  out() { return Object.fromEntries(Object.entries(this.m).filter(([, s]) => s.told).map(([id, s]) => [id, s.since])); }
}

const clock = t => { const d = new Date(t), p = n => String(n).padStart(2, '0'); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${p(d.getMinutes())}:${p(d.getSeconds())}`; };
const span = ms => { const s = Math.round(ms / 1000); return s < 60 ? `${s}秒` : s < 3600 ? `${Math.floor(s / 60)}分${s % 60 ? s % 60 + '秒' : ''}` : `${Math.floor(s / 3600)}時間${Math.floor(s % 3600 / 60)}分`; };
function message(ev) {
  const line = i => `${i.name || M.PLC[i.id].name}（${i.maker || M.PLC[i.id].maker}）`;
  return ev.type === 'down'
    ? ['【タバネ】PLCの通信が切れました', ...ev.items.map(i => `${line(i)}：${clock(i.since)}から`), 'PLCの電源とLANケーブルを確かめてください。'].join('\n')
    : ['【タバネ】PLCの通信が戻りました', ...ev.items.map(i => `${line(i)}：${clock(i.until)}に復旧（${span(i.until - i.since)}）`)].join('\n');
}

function checkUrl(s) {
  let u;
  try { u = new URL(String(s).trim()); } catch { throw new Error('URLの形が正しくありません'); }
  const here = u.hostname === 'localhost' || u.hostname === '127.0.0.1'; // 手元の試験用だけ http を認める
  if (u.protocol !== 'https:' && !(here && u.protocol === 'http:')) throw new Error('https:// で始まるURLを入れてください');
  if (u.username || u.password) throw new Error('URLの形が正しくありません');
  return u.href;
}

// 設定の保管と送信。URLを知っている人は誰でも投稿できるので、画面には末尾しか返さない
class Notifier {
  constructor({ file = path.join(os.homedir(), '.efu-board', 'notify.json'), retry = [5000, 30000] } = {}) {
    Object.assign(this, { file, retry, timers: new Set() });
    this.c = { wait: 10, up: true, seq: 0, dest: [], log: [] };
    try { Object.assign(this.c, JSON.parse(fs.readFileSync(file, 'utf8'))); }
    catch (e) { if (e.code !== 'ENOENT') { console.error('通知の設定を読めませんでした。元のファイルは notify.json.bad に残します'); try { fs.renameSync(file, file + '.bad'); } catch {} } }
  }
  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      fs.writeFileSync(this.file + '.tmp', JSON.stringify(this.c, null, 1), { mode: 0o600 });
      fs.renameSync(this.file + '.tmp', this.file);
    } catch (e) { console.error('通知の設定を保存できませんでした: ' + e.message); this.unsaved = true; return; }
    this.unsaved = false;
  }
  view() {
    return { wait: this.c.wait, up: this.c.up, waits: WAITS, unsaved: !!this.unsaved, kinds: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.name])),
      dest: this.c.dest.map(d => ({ id: d.id, name: d.name, kind: d.kind, on: d.on, url: new URL(d.url).host + '/…' + d.url.slice(-4), last: d.last })), log: this.c.log };
  }
  // 画面からの設定変更
  async change(b) {
    const d = this.c.dest.find(x => x.id === b.id);
    if (b.do === 'add') {
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name) throw new Error('名前を入れてください');
      if (!Object.hasOwn(KINDS, b.kind)) throw new Error('種類を選んでください');
      if (this.c.dest.length >= 10) throw new Error('通知先は10件までです');
      const url = checkUrl(b.url);
      if (this.c.dest.some(x => x.url === url)) throw new Error('同じURLがすでにあります');
      this.c.dest.push({ id: ++this.c.seq, name, kind: b.kind, url, on: true, last: null });
    } else if (b.do === 'set') {
      if (WAITS.includes(b.wait)) this.c.wait = b.wait;
      if (typeof b.up === 'boolean') this.c.up = b.up;
    } else if (!d) throw new Error('その通知先はありません');
    else if (b.do === 'on') d.on = !!b.on;
    else if (b.do === 'remove') this.c.dest = this.c.dest.filter(x => x !== d);
    else if (b.do === 'test') await this.post(d, '【タバネ】テスト送信です。この通知先に、PLCの通信断をお知らせします。');
    else throw new Error('知らない操作です');
    this.save();
  }
  async post(d, text) {
    let err = '';
    try {
      const r = await fetch(d.url, { method: 'POST', headers: { 'content-type': 'application/json; charset=UTF-8' }, body: JSON.stringify(KINDS[d.kind].body(text)), redirect: 'error', signal: AbortSignal.timeout(10000) });
      if (!r.ok) err = `相手が受け付けませんでした（${r.status}）`;
    } catch (e) { err = e.name === 'TimeoutError' ? '10秒待っても返事がありません' : '送信先につながりません'; }
    d.last = { t: Date.now(), err };
    return !err;
  }
  // 失敗したら間をあけて2回まで送り直す
  async deliver(d, text, entry, k = 0) {
    const ok = await this.post(d, text);
    const r = entry.sent.find(x => x.id === d.id);
    r.err = d.last.err;
    r.state = ok ? 'ok' : k < this.retry.length ? 'retry' : 'ng';
    this.save();
    if (r.state !== 'retry') return;
    const t = setTimeout(() => { this.timers.delete(t); if (this.c.dest.includes(d) && d.on) this.deliver(d, text, entry, k + 1); else { r.state = 'ng'; this.save(); } }, this.retry[k]);
    this.timers.add(t);
  }
  handle(ev) {
    const to = ev.type === 'up' && !this.c.up ? [] : this.c.dest.filter(d => d.on), text = message(ev);
    const entry = { t: Date.now(), type: ev.type, items: ev.items, sent: to.map(d => ({ id: d.id, name: d.name, state: 'retry', err: '' })) };
    this.c.log.unshift(entry);
    this.c.log.length = Math.min(this.c.log.length, 50);
    this.save();
    return Promise.all(to.map(d => this.deliver(d, text, entry)));
  }
  stop() { this.timers.forEach(clearTimeout); }
}
module.exports = { Watch, Notifier, KINDS, message, checkUrl };
