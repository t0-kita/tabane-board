// 対応が必要なこと。上ほど先に手を付ける。t 見出し、s 説明、b ボタン、do 押したときにすること、tour 体験で枠を付ける名前
import { act, go, goTo } from '../actions.js';
import { E } from './engine.js';
import { away, redoFirst, subFor, PRES, mt, nS, stuckKey, stuckTxt, waitStop } from './factory.js';
import { dayDiff, mins, num, md, youbi, mm, hm, dueTxt } from './format.js';
import { app, openDlg } from '../store.js';
import { tm, tmLogin } from '../teams.js';

export function todos(S) {
  const { st } = app;
  const T = [],
    on = st.now < st.hours.close;
  // その機械の加工が残っている現場。見込みは「今すぐ動き出す」とみなして出しているので、止まっている間はそう書く
  const wait = m => {
    const l = S.filter(x => ['ok', 'late'].includes(x.key) && st.jobs.some(j => j.siteId === x.s.id && j.steps.some(s => s.machineId === m.id && s.done < j.count)));
    return l.length ? nS(l[0].s) + (l.length > 1 ? `など${l.length}現場` : '') : '';
  };
  for (const m of st.machines) {
    if (m.status === 'lost')
      T.push({
        t: `${m.name}のPLCと通信できません`,
        s: '電源とLANケーブルを確かめてください',
        b: '機械を見る',
        do: () => act.goM(m.id),
        tour: `goM-${m.id}`,
      });
    else if (m.stop)
      T.push({
        t: `${m.name}が${mins(Math.max(60, st.now - m.stop.since))}止まっています`,
        s: m.stop.reason + (wait(m) ? `。${wait(m)}の終わる見込みは、すぐ再開した場合の時刻です` : ''),
        b: '機械を見る',
        do: () => act.goM(m.id),
        tour: `goM-${m.id}`,
      });
    else if (!st.first.auto && E.waitFirst(st, m) && !redoFirst(m))
      T.push({ t: `${m.name}が、初品の確認を${st.now - m.chkAt >= 60 && m.chkAt != null ? mins(st.now - m.chkAt) : ''}待っています`, s: '「初品確認OK」が押されていないので、機械が止まっています。最初の1本の寸法と角度を確かめてください', b: '機械を見る', do: () => act.goM(m.id), tour: `goM-${m.id}` });
    if (on && m.on && (m.cur || m.queue.length) && away(m.op)) {
      const o = subFor(m);
      T.push({
        t: `${m.name}の担当がいません`,
        s: `${m.op}さんは${PRES[E.presence(st, m.op)]}です`,
        ...(o ? { b: `${o}さんに代える`, do: () => act.opSub(m.id, o) } : { b: '担当者を選ぶ', do: () => act.goM(m.id) }),
      });
    }
  }
  const sh = E.stockRows(st).filter(r => r.short > r.ordered);
  if (sh.length)
    T.push({
      t: `${mt(sh[0])}が${num(sh[0].short - sh[0].ordered)}本足りません`,
      s: sh.length > 1 ? `ほかに${sh.length - 1}種類あります` : '発注が必要です',
      b: '発注を見る',
      do: () => go('buy'),
    });
  const od = st.orders.filter(o => o.due && o.due < st.date).sort((a, b) => (a.due < b.due ? -1 : 1));
  if (od.length) {
    const v = E.byId(st.vendors, od[0].vendor);
    T.push({
      t: `${v ? v.name + 'の' : ''}材料が届いていません`,
      s: `${mt(od[0])}${od.length > 1 ? ` ほか${od.length - 1}件` : ''}、${md(od[0].due)}の予定でした${v && v.tel ? `。連絡先 ${v.tel}` : ''}`,
      b: '発注を見る',
      do: () => go('buy'),
    });
  }
  // 発注はしたが、材料の入荷日が出荷日より後の現場
  for (const x of S)
    if (x.key === 'material') {
      const no = x.miss.find(m => m.got && !m.due);
      if (no)
        T.push({
          t: `${nS(x.s)}の材料は、入荷日が分かりません`,
          s: `発注中の${mt(no)}を${num(no.got)}本使います。${dueTxt(x.s)} 出荷なので、仕入れ先に確かめて入荷日を入れてください`,
          b: '入荷日を入れる',
          do: () => goTo('buy', `due-${st.orders.find(o => !o.due && o.dia === no.dia && o.len === no.len && o.g === no.g)?.id}`),
        });
      const d = x.miss
        .map(m => m.due)
        .filter(Boolean)
        .sort()
        .at(-1);
      if (d >= x.s.date)
        T.push({
          t: d > x.s.date ? `${nS(x.s)}は、材料が出荷に間に合いません` : `${nS(x.s)}は、材料の入荷が出荷当日です`,
          s: d > x.s.date ? `材料は${md(d)}に入荷予定、出荷は${md(x.s.date)}です` : `${md(d)}の朝に入荷しないと、${hm(x.s.due)}の出荷に遅れるおそれがあります`,
          b: '出荷を変える',
          do: () => openDlg('site', { id: x.s.id }),
        });
    }
  for (const x of S)
    if (!x.s.shippedAt) {
      const h = E.haulFor(st, x.s);
      if (h?.over)
        T.push({
          t: `${nS(x.s)}の加工が、トラックに載りません`,
          s: `${mm(h.over[0])}×${mm(h.over[1])}の加工があります。${h.truck.name}の荷台は${mm(h.truck.len)}×${mm(h.truck.wid)}です`,
          b: 'トラックを選び直す',
          do: () => openDlg('site', { id: x.s.id }),
        });
    }
  // 遅い日で回答したが、工場の出荷日は元のまま。話がつくまで変えないので、変え忘れないように出す
  for (const r of st.replies)
    if (!r.off)
      for (const y of r.rows) {
        const s = !y.done && E.byId(st.sites, y.site);
        if (s && !s.shippedAt && s.date < y.ans.d)
          T.push({
            t: `${nS(s)}は、${md(y.ans.d)}の出荷で回答ずみです`,
            s: `工場の予定は${md(s.date)}のままです。お客様と話がついたら、出荷日を変えてください。変えるまでは、元の日で計画します`,
            b: '出荷日を変える',
            do: () => openDlg('agree', { id: r.group, site: y.site }),
          });
      }
  const late = S.filter(x => x.key === 'late');
  const stuck = late.length > 0 && app.stuck?.key === stuckKey(st, late), w = stuck && waitStop(st, late), then = f => () => Date.now() - app.stuck.at > 500 && f(); // 「順番を組み直す」の二度押しで、次のボタンまで押さないように
  if (late.length)
    T.push({
      t: `${late[0].s.name}${late.length > 1 ? `など${late.length}現場` : ''}が、出荷に${mins(late[0].late || 0)}遅れます`,
      // 相談の行き先は「納期の回答」。いつなら出せるかの計算・回答書・了承の記録がそろっている
      ...(stuck
        ? { s: `組み直しても、遅れは減りません。${stuckTxt(w, late)}`, ...(w ? { b: '機械を見る', do: then(() => act.goM(w.m.id)) } : { b: '納期を回答する', do: then(() => openDlg('reply', { id: E.groupId(late[0].s) })) }) }
        : { s: 'まだ始めていない加工だけを並べ替えます', b: '順番を組み直す', do: () => act.replan(late), tour: 'replan' }),
    });
  if (st.trucks.length) {
    const u = E.undispatched(st, st.date),
      fc = st.runs.length ? E.forecast(st) : null,
      ng = st.runs
        .filter(r => r.date === st.date && !E.runDone(st, r))
        .flatMap(r =>
          E.runCheck(st, r, fc)
            .issues.filter(i => ['kg', 'area', 'clash', 'late', 'gone', 'truck'].includes(i.k))
            .map(i => ({ r, i })),
        );
    if (ng.length)
      T.push({
        t: `${hm(ng[0].r.t)}発の便を見直してください`,
        s: ng[0].i.text + (ng.length > 1 ? `。ほかに${num(ng.length - 1)}件あります` : ''),
        b: '配車を見る',
        do: () => act.carDay(st.date),
      });
    if (u.length)
      T.push({
        t: `${u[0].name}${u.length > 1 ? `など${u.length}現場` : ''}の配車が決まっていません`,
        s: `${dueTxt(u[0])} 出荷`,
        b: '配車を見る',
        do: () => act.carDay(st.date),
      });
  }
  for (const x of S)
    if (x.key === 'ready') {
      const l = E.loadState(st, x.s);
      T.push({
        t: l.done ? `${nS(x.s)}を積み終わりました` : l.on.length ? `${nS(x.s)}の積み込みが途中です` : `${nS(x.s)}の加工がそろいました`,
        s: l.on.length ? `${l.units.length}束のうち${l.on.length}束を積みました。${dueTxt(x.s)} 出荷` : `${dueTxt(x.s)} 出荷`,
        b: l.done ? '出荷する' : l.on.length ? '積み込みを続ける' : '積み込みを始める',
        do: () => act.loadO(x.s.id),
        tour: `loadO-${x.s.id}`,
        ok: true,
      });
    }
  // 出した納期回答書より遅れそうなもの。出し直すかは人が決める
  for (const { r, late, lost, more, rev, same } of E.replySlips(st)) {
    const w = r.rows.find(x => late[0] === x.site) || r.rows.find(x => lost[0] === x.site);
    T.push({
      t: `${r.to}への回答書${late.length ? 'より遅れる見込みです' : lost.length ? 'の日に出荷できるか分かりません' : more.length ? 'に入っていない出荷があります' : 'が、改訂する前の内容です'}`,
      s: `${r.name}。${r.no} 第${r.v}版${w ? `で、${md(w.ans.d)} ${hm(w.ans.t)}と答えています` : more.length ? `を出した後に、分納が${more.length}回増えました` : 'を出しています'}。${rev ? `加工帳は改訂${rev}になりました${same ? '。日付は変わりません' : ''}。` : ''}出し直しますか？`,
      b: same ? '納期の回答を見る' : '回答書を出し直す',
      do: () => (same ? go('reply') : openDlg('reply', { id: r.group })),
    });
  }
  // 期限を過ぎた、不良の対策
  const fx = E.lateFixes(st);
  if (fx.length)
    T.push({
      t: `${E.byId(st.machines, fx[0].mid).name}の不良（${fx[0].why}）の対策が、期限を${-dayDiff(fx[0].fix.due)}日過ぎています`,
      s: `${fx[0].fix.what}。担当：${fx[0].fix.who}、期限は${md(fx[0].fix.due)}でした${fx.length > 1 ? `。ほかに${fx.length - 1}件あります` : ''}`,
      b: '対策を見る',
      do: () => openDlg('fix', { id: fx[0].id }),
    });
  // 締め日を過ぎたのに、まだ請求していない出荷
  for (const c of st.clients) {
    const x = E.closings(st, c.id).find(x => x.d < st.date);
    if (x)
      T.push({
        t: `${c.name}の${md(x.d)}締めの分を、まだ請求していません`,
        s: `出荷${x.sites.length}件。${E.termsTxt(c)}です`,
        b: '請求書を作る',
        do: () => go('bills'),
      });
  }
  // 支払期限を過ぎた入金待ち
  const od2 = E.overdue(st);
  if (od2.length)
    T.push({
      t: `${od2[0].to}からの入金が、期限を${-dayDiff(od2[0].due)}日過ぎています`,
      s: `${od2[0].no}、残り${num(E.owed(od2[0]))}円。支払期限は${md(od2[0].due)}でした${od2.length > 1 ? `。ほかに${od2.length - 1}件あります` : ''}`,
      b: '入金を見る',
      do: () => goTo('bills', `pay-${od2[0].no}`),
    });
  // 仕入れ先への支払い。銀行に渡す日が近いもの（7日以内）
  const W = E.waiting(st).filter(p => E.sendDay(st, p.due) <= E.addDays(st.date, 7));
  if (W.length)
    T.push({
      t: `${W[0].to}${W.length > 1 ? `など${W.length}件` : ''}への支払日が${W[0].due < st.date ? '過ぎています' : '近づいています'}`,
      s: `合わせて${num(W.reduce((a, p) => a + p.total, 0))}円。支払日は${md(W[0].due)}です`,
      b: '支払いを見る',
      do: () => go('dues'),
    });
  const N = E.orphans(st);
  if (N.length)
    T.push({
      t: `仕入れ先が決まっていない入荷が${N.length}件あります`,
      s: 'このままだと、支払いの予定に入りません',
      b: '仕入れ先を決める',
      do: () => go('dues'),
    });
  // 締め日を過ぎたのに、請求書と照らしていない入荷
  for (const v of st.vendors) {
    const x = E.dueGroups(st, v.id).find(x => x.d < st.date);
    if (x)
      T.push({
        t: `${v.name}の${md(x.d)}締めの請求書を、まだ照らしていません`,
        s: `入荷${x.lots.length}件。${E.termsTxt(v)}です`,
        b: '支払いを見る',
        do: () => go('dues'),
      });
  }
  // 返事待ちの見積で、有効期限までの営業日が3日以内か、過ぎたもの
  for (const q of st.quotes)
    if (q.state === 'open' && E.quoteSoon(st, q))
      T.push({
        t: `「${q.name}」の見積の有効期限${q.until < st.date ? 'が過ぎました' : q.until === st.date ? 'は今日までです' : `は${md(q.until)}（${youbi(q.until)}）までです`}`,
        s: q.until < st.date ? `${q.to}に確かめて、受注か失注にするか、写して作り直してください` : `${q.to}の返事を待っています${q.until === st.date ? '' : E.quoteLeft(st, q) ? `。期限までの営業日は、今日のほかに${E.quoteLeft(st, q)}日です` : '。工場が開いているのは、今日が最後です'}`,
        b: '見積を見る',
        do: () => goTo('quote', `q-${q.id}`),
      });
  if (tm.on && !tm.token)
    T.push({
      t: 'Teamsの予定表への反映が止まっています',
      s: 'Microsoftへのログインが切れました',
      b: 'ログインし直す',
      do: () => tmLogin(false),
    });
  return T;
}

// 今を左端にした時間軸。働く時間だけをつなげるので、夜と休みの日は幅を取らない
export function axisFrom(maxT) {
  const { st } = app;
  const seg = [],
    ticks = [];
  let sum = 0;
  for (let d = 0; d < 30; d++) {
    const h = E.hoursOf(st, E.addDays(st.date, d)),
      a = d * E.DAY + (d ? h.open : Math.max(h.open, Math.min(st.now, h.close))),
      b = d * E.DAY + h.close;
    if (!h.off && b > a) {
      seg.push({ d, a, b, x: sum });
      sum += b - a;
    }
    if (b >= maxT && seg.length) break;
  }
  const pos = t => {
      for (const s of seg) if (t <= s.b) return ((s.x + Math.max(0, t - s.a)) / sum) * 100;
      return 100;
    },
    step = sum > 30 * 3600 ? 0 : sum > 12 * 3600 ? 4 : 2;
  let lab = -8; // 日付の文字は、重ならない間隔のときだけ出す。線は毎日引く
  for (const s of seg)
    if (s.d) {
      const x = (s.x / sum) * 100,
        ok = x - lab >= 14;
      if (ok) lab = x;
      ticks.push({ x, t: ok ? md(E.addDays(st.date, s.d)) : '' });
    } else if (step)
      for (let h = Math.ceil(s.a / 3600); h * 3600 <= s.b; h++)
        if (h % step === 0 && (h * 3600 - s.a) / sum > 0.08 && (s.b - h * 3600) / sum > 0.09) ticks.push({ x: pos(h * 3600), t: h + '時' });
  return { pos, ticks };
}
