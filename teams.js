// Teams（Outlook）の予定表とのやりとり。画面なし。ログインはMicrosoftの画面で行い、パスワードはこのアプリを通らない
(function (root) {
  'use strict';
  const LOGIN = 'https://login.microsoftonline.com/', GRAPH = 'https://graph.microsoft.com/v1.0', SCOPE = 'https://graph.microsoft.com/Calendars.ReadWrite offline_access';
  const NAME = 'タバネ', TZ = 'Tokyo Standard Time', MARK = 'efu:';
  const isId = s => /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(s);
  const b64 = u8 => btoa(String.fromCharCode(...u8)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const random = n => b64(crypto.getRandomValues(new Uint8Array(n)));
  const challenge = async v => b64(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(v))));
  const authUrl = ({ tenant, client, back, state, code, pick }) => `${LOGIN}${tenant}/oauth2/v2.0/authorize?` + new URLSearchParams({ client_id: client, response_type: 'code', redirect_uri: back, response_mode: 'query', scope: SCOPE, state, code_challenge: code, code_challenge_method: 'S256', ...(pick ? { prompt: 'select_account' } : {}) });
  const fail = (msg, x) => Object.assign(new Error(msg), x);
  const aad = s => (/AADSTS\d+/.exec(s || '') || [''])[0];

  // 引き換え（code と verifier）か、更新（refresh）
  async function token(fetch, { tenant, client, back, code, verifier, refresh }) {
    const r = await fetch(`${LOGIN}${tenant}/oauth2/v2.0/token`, { method: 'POST', body: new URLSearchParams({ client_id: client, scope: SCOPE, ...(refresh ? { grant_type: 'refresh_token', refresh_token: refresh } : { grant_type: 'authorization_code', code, redirect_uri: back, code_verifier: verifier }) }) });
    const o = await r.json().catch(() => ({}));
    if (!r.ok || !o.access_token) throw fail('ログインを確かめられませんでした。', { status: r.status, login: r.status >= 400 && r.status < 500, aad: aad(o.error_description) });
    return { access: o.access_token, refresh: o.refresh_token || refresh || '', exp: Date.now() + (o.expires_in || 3600) * 1000 };
  }

  const graph = (fetch, access, wait = ms => new Promise(r => setTimeout(r, ms))) => async function call(method, url, body) {
    const u = url.startsWith('/') ? GRAPH + url : url;
    if (!u.startsWith(GRAPH + '/')) throw new Error('知らない宛先には送りません。');
    for (let i = 0; ; i++) {
      const r = await fetch(u, { method, headers: { Authorization: 'Bearer ' + access, Prefer: `outlook.timezone="${TZ}"`, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) });
      if (r.status === 429 && i < 3) { await wait(Math.min(60, +r.headers.get('Retry-After') || 10) * 1000); continue; }
      if (!r.ok) throw fail(`予定表に書き込めませんでした（${r.status}）。`, { status: r.status });
      return r.status === 204 ? null : r.json();
    }
  };

  // 予定1件をGraphの形にする。招待は送らない。空き時間のまま、通知なし
  const toGraph = e => ({ subject: e.title, body: { contentType: 'text', content: e.desc || '' }, start: { dateTime: e.start, timeZone: TZ }, end: { dateTime: e.end, timeZone: TZ }, isAllDay: !!e.all, showAs: 'free', isReminderOn: false });
  const hash = s => { let h = 5381, g = 52711; for (let i = 0; i < s.length; i++) { h = (h * 33 ^ s.charCodeAt(i)) >>> 0; g = (g * 31 + s.charCodeAt(i)) >>> 0; } return h.toString(36) + g.toString(36); };

  // 専用の予定表を events と同じ中身にする。さわるのは、このアプリが入れた印（transactionId）のある予定だけ。
  // 今日より前の予定は記録として残す。memo＝{cal, h: {予定のid: 中身の印}} は次の呼び出しに渡す
  async function sync(call, events, memo, today) {
    let cal = memo.cal, list;
    const read = async () => {
      const out = [];
      for (let u = `/me/calendars/${encodeURIComponent(cal)}/events?$select=id,transactionId,start&$top=100`; u;) { const r = await call('GET', u); out.push(...r.value); u = r['@odata.nextLink']; }
      return out;
    };
    if (cal) try { list = await read(); } catch (e) { if (e.status !== 404) throw e; cal = ''; } // 予定表が消されていたら作り直す
    if (!cal) {
      for (let u = '/me/calendars?$select=id,name&$top=100'; u && !cal;) { const r = await call('GET', u); cal = r.value.find(c => c.name === NAME)?.id || ''; u = r['@odata.nextLink']; }
      cal ||= (await call('POST', '/me/calendars', { name: NAME })).id;
      list = await read();
    }
    const have = new Map(), extra = [], h = {}, n = { add: 0, change: 0, remove: 0 };
    for (const x of list) {
      if (!x.transactionId?.startsWith(MARK)) continue;
      const uid = x.transactionId.slice(MARK.length).split('~')[0];
      if (have.has(uid)) extra.push(x); else have.set(uid, x);
    }
    const url = id => '/me/events/' + encodeURIComponent(id);
    for (const e of events) {
      const g = toGraph(e), k = hash(JSON.stringify(g)), x = have.get(e.uid);
      have.delete(e.uid);
      if (x && memo.h?.[x.id] === k) { h[x.id] = k; continue; }
      if (x) { await call('PATCH', url(x.id), g); h[x.id] = k; n.change++; }
      else { const r = await call('POST', `/me/calendars/${encodeURIComponent(cal)}/events`, { ...g, transactionId: `${MARK}${e.uid}~${random(6)}` }); h[r.id] = k; n.add++; }
    }
    for (const x of [...have.values(), ...extra]) {
      if (x.start.dateTime.slice(0, 10) < today) continue;
      try { await call('DELETE', url(x.id)); } catch (e) { if (e.status !== 404) throw e; }
      n.remove++;
    }
    return { memo: { cal, h }, n };
  }

  const api = { NAME, isId, random, challenge, authUrl, token, aad, graph, toGraph, hash, sync };
  if (typeof module !== 'undefined') module.exports = api; else root.Teams = api;
})(this);
