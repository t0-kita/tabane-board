// 実行: node --test efu-board/engine.test.js
const test = require('node:test');
const assert = require('node:assert/strict'); // 緩いほうの deepEqual は、配列の中の null を何とでも同じとみなす
const R = require('./engine.js');
// 前からあるテストは、掛け持ち・出荷前の準備・工場の休みを入れない見本で確かめる。新しい決まりは R.sample（画面と同じ見本）で確かめる
const PLAIN = { due1: 14 * 3600, close: 22 * 3600, multi: 1, prep: 0, cal: { week: [], hol: false, ex: {} } };
const E = { ...R, CLOSE: PLAIN.close, sample: d => R.sample(d, structuredClone(PLAIN)) };

test('切断長：直はそのまま、曲げは差し引く', () => {
  assert.equal(E.cutLength('I', 13, [5400]), 5400);
  // D13 90度: 2*(1.5+1)*13 - π/2*2*13 = 65 - 40.84 = 24.16 → 1150-24.16=1125.84 → 1130
  assert.equal(E.cutLength('L', 13, [900, 250]), 1130);
  assert.equal(E.cutLength('U', 16, [300, 1800, 300]), 2350); // 2400 - 2*29.73
  // D10フープ: 2000 - 3*18.58 - 50 + 2*47.12 + 120 = 2108.5 → 2110
  assert.equal(E.cutLength('H', 10, [500, 500]), 2110);
});

test('入力チェック', () => {
  const s = { shape: 'L', dia: 13, dims: [900, 250], count: 10 };
  assert.equal(E.checkSpec(s), '');
  assert.match(E.checkSpec({ ...s, dims: [900, 20] }), /以上/);
  assert.match(E.checkSpec({ ...s, dims: [900, NaN] }), /寸法/);
  assert.match(E.checkSpec({ ...s, count: 1.5 }), /本数/);
  assert.match(E.checkSpec({ ...s, shape: 'I', dims: [12500] }), /12,000/);
});

test('材料取り：端材の少ない定尺から使い、足りない分を返す', () => {
  const stock = [{ dia: 13, g: 'SD295', len: 6000, qty: 100 }, { dia: 13, g: 'SD295', len: 11000, qty: 2 }];
  const p = E.planBars(5400, 10, stock, 13);
  assert.deepEqual(p.uses.map(u => [u.len, u.bars]), [[11000, 2], [6000, 6]]);
  assert.equal(p.missing, 0);
  assert.equal(E.planBars(5400, 200, stock, 13).missing, 96);
});

test('材料が入ると、材料待ちの加工が最後まで終わる', () => {
  const st = E.sample();
  const short = E.shortages(st);
  assert.equal(short.length, 1);
  assert.equal(short[0].dia, 19);
  assert.equal(E.forecast(st)[short[0].jobId], null);
  E.receive(st, 19, short[0].len, short[0].bars);
  assert.equal(E.shortages(st).length, 0);
  assert.ok(E.forecast(st)[short[0].jobId] > st.now);
});

test('見込みは実際に進めた結果と一致する', () => {
  const st = E.sample();
  E.receive(st, 19, 6000, 200);
  st.machines.forEach(m => { m.stop = null; });
  const fc = E.forecast(st);
  E.advance(st, 14 * 3600);
  for (const j of st.jobs) { assert.ok(E.jobDone(j), j.part); assert.equal(j.doneAt, fc[j.id]); }
  assert.ok(st.stock.every(s => s.qty >= 0));
});

test('順番を先にすると、遅れていた現場が間に合う', () => {
  const st = E.sample();
  const look = () => E.siteStatus(st, st.sites[0], E.forecast(st), E.shortages(st)).key;
  assert.equal(look(), 'late');
  E.moveFirst(st, 'a1', st.jobs.find(j => j.part === '柱 帯筋').id);
  assert.equal(look(), 'ok');
});

test('止めた機械は本数が増えない', () => {
  const st = E.sample(), m = st.machines[0], job = E.byId(st.jobs, m.cur), before = E.stepOf(job, m).done;
  m.stop = { reason: '点検', since: st.now };
  E.advance(st, 1800);
  assert.equal(E.stepOf(job, m).done, before);
});

test('出荷時刻から組み直すと遅れが減り、始めた加工は動かない', () => {
  const st = E.sample(), r = E.replan(st);
  assert.ok(r.after < r.before);
  st.machines.forEach((m, i) => { if (m.cur) assert.ok(r.state.machines[i].queue.includes(m.cur)); });
  assert.equal(E.lateness(r.state).late, r.after);
  for (const j of r.state.jobs) for (const s of j.steps) assert.ok(E.byId(r.state.machines, s.machineId).queue.includes(j.id));
  assert.equal(E.replan(r.state), null);
});

test('加工帳の取り込み：正しい行は読み、間違いは行番号つきで返す', () => {
  const p = E.parseList('現場,出荷時刻,部位,形,径,寸法,本数\n北町倉庫,１５:30,帯筋,フープ,D10,450×450,80\n北町倉庫,15:30,主筋,まっすぐ,D22,3800,24');
  assert.equal(p.errors.length, 0);
  assert.deepEqual(p.rows[0], { site: '北町倉庫', client: '', date: '2026-01-01', due: 55800, part: '帯筋', shape: 'H', dia: 10, g: 'SD295', noG: true, dims: [450, 450], count: 80 });
  const bad = E.parseList('A,25:00,x,L曲げ,D13,900×250,5\nA,15:00,x,丸,D13,900,5\nA,15:00');
  assert.deepEqual(bad.errors.map(e => e.slice(0, 3)), ['1行目', '2行目', '3行目']);
});

test('実績の本数は、進んだ本数と一致する。止めた記録も残る', () => {
  const st = E.sample();
  const all = st.jobs.flatMap(j => j.steps).reduce((a, s) => a + s.done, 0);
  for (const k of ['machineId', 'op']) assert.equal([...E.totals(st, k).values()].reduce((a, t) => a + t.n, 0), all);
  assert.deepEqual(st.errors.map(e => (e.t1 - e.t0) / 60), [14]);
});

test('在庫表：使う予定を引いた残りと、発注する本数', () => {
  const st = E.sample(), rows = E.stockRows(st);
  const d19 = rows.filter(r => r.dia === 19);
  assert.equal(d19.length, 1);                  // 普段置いている5.5mで発注する
  const [r19] = d19;
  assert.deepEqual([r19.len, r19.use, r19.free, r19.short], [5500, 40, 0, 56]); // 96本−在庫40本
  assert.equal(r19.need, 56 + r19.min);
  rows.forEach(r => { assert.equal(r.free, r.qty - r.use); assert.ok(r.free >= 0); });
});

test('発注→到着で不足がなくなり、二重に発注しない', () => {
  const st = E.sample(), before = E.stockRows(st);
  assert.ok(E.orderAll(st) > 0);
  assert.equal(E.orderAll(st), 0);
  assert.equal(E.shortages(st).length, 1);      // 届くまでは足りないまま
  const o = st.orders[0], had = before.find(r => r.dia === o.dia && r.len === o.len).qty;
  E.arrive(st, o.id);
  assert.equal(E.stockRows(st).find(r => r.dia === o.dia && r.len === o.len).qty, had + o.qty);
  [...st.orders].forEach(x => E.arrive(st, x.id));
  assert.equal(st.orders.length, 0);
  assert.equal(E.shortages(st).length, 0);
  assert.equal(E.orderAll(st), 0);
});

test('出庫は在庫を超えられない。棚卸は差を記録する', () => {
  const st = E.sample(), q = () => st.stock.find(s => s.dia === 25 && s.len === 6000).qty, a = q();
  assert.throws(() => E.takeOut(st, 25, 6000, a + 1, '返品'), /在庫は/);
  assert.throws(() => E.takeOut(st, 25, 4000, 1, '返品'), /在庫は0本/);
  E.takeOut(st, 25, 6000, 2, '返品');
  assert.equal(E.countStock(st, 25, 6000, a - 5), -3);
  assert.equal(q(), a - 5);
  assert.deepEqual(st.moves.slice(-2).map(m => m.qty), [-2, -3]);
});

test('前の版で保存したデータも読める', () => {
  const st = E.sample();
  delete st.orders; st.stock.forEach(s => { delete s.min; delete s.place; });
  E.upgrade(st);
  assert.ok(E.stockRows(st).every(r => Number.isFinite(r.need)));
});

test('端材：残りを長さごとに数え、短い残りは捨てる', () => {
  // 11m から 2350 を4本 → 1600残り。10本なら最後の1本は2本取りで 6300残り
  const p = E.planBars(2350, 10, [{ dia: 13, g: 'SD295', len: 11000, qty: 9 }], 13);
  assert.deepEqual(p.uses.map(u => u.bars), [3]);
  assert.deepEqual(p.offcuts, [{ len: 1600, qty: 2 }, { len: 6300, qty: 1 }]);
  assert.ok(Math.abs(p.scrap) < 1e-9);
  assert.deepEqual(E.planBars(2350, 10, [{ dia: 13, g: 'SD295', len: 11000, qty: 9 }], 13, 2000).offcuts, [{ len: 6300, qty: 1 }]);
});

test('端材を定尺より先に使う', () => {
  const p = E.planBars(1130, 5, [{ dia: 13, g: 'SD295', len: 8000, qty: 9 }, { dia: 13, g: 'SD295', len: 1600, qty: 2, off: true }], 13);
  assert.deepEqual(p.uses.map(u => [u.len, u.bars]), [[1600, 2], [8000, 1]]);
});

test('材料の長さの収支が合う（使った分＋端材＋捨てた分＝出庫）', () => {
  for (const [cut, n] of [[1130, 37], [2350, 81], [5400, 7], [590, 300]]) {
    const stock = [{ dia: 13, g: 'SD295', len: 6000, qty: 5 }, { dia: 13, g: 'SD295', len: 11000, qty: 500 }, { dia: 13, g: 'SD295', len: 2900, qty: 4, off: true }];
    const p = E.planBars(cut, n, stock, 13), sum = (l, k) => l.reduce((a, x) => a + x.len * x[k], 0);
    const out = sum(p.uses, 'bars'), kept = sum(p.offcuts, 'qty');
    assert.equal(p.missing, 0);
    assert.ok(Math.abs(out * (1 - p.scrap) - (n * cut + kept)) < 1e-6);
    assert.ok(p.scrap >= -1e-9);
  }
});

test('端材は切り終わった時に在庫へ入り、発注の候補にはならない', () => {
  const st = E.sample(), job = st.jobs.find(j => j.part === '梁 あばら筋'), before = structuredClone(st.stock);
  const o = job.offcuts[0], qty = s => (s.find(x => x.dia === 13 && x.len === o.len) || { qty: 0 }).qty;
  while (!E.stepOf(job, st.machines[0]).done || job.steps[0].done < job.count) E.advance(st, 15);
  assert.equal(qty(st.stock), qty(before) + o.qty);
  E.addOffcut(st, 19, 5200, 1, '端材を追加');
  assert.equal(E.shortages(st)[0].len, 5500);
  assert.equal(E.shortages(st)[0].bars, 55);    // 端材1本ぶん減る
  E.receive(st, 13, o.len, 1);
  assert.equal(E.stockRows(st).find(r => r.dia === 13 && r.len === o.len).off, false);
});

test('入出庫と発注の記録に、その時の日付が付く', () => {
  const st = E.sample('2026-12-25');
  assert.ok(st.moves.length && st.moves.every(m => m.d === '2026-12-25'));
  st.date = '2026-12-26';
  const n = st.moves.length;
  E.receive(st, 25, 6000, 1);
  E.takeOut(st, 25, 6000, 1, '返品');
  E.countStock(st, 25, 6000, 3);
  E.addOffcut(st, 25, 1500, 1, '端材を追加');
  E.orderAll(st);
  assert.ok(st.orders.every(o => o.d === '2026-12-26'));
  E.arrive(st, st.orders[0].id);
  assert.equal(st.moves.length, n + 5);
  assert.ok(st.moves.slice(n).every(m => m.d === '2026-12-26'));
});

const okAt = st => st.stock.forEach(s => {
  assert.equal(Object.values(s.at).reduce((a, n) => a + n, 0), s.qty, `D${s.dia} ${s.len}`);
  assert.ok(Object.values(s.at).every(n => n > 0));
});
const pid = (st, name) => st.places.find(p => p.name === name).id;

test('置き場：一日動かしても、場所ごとの合計が在庫と一致する', () => {
  const st = E.sample('2026-12-25');
  okAt(st);
  E.orderAll(st);
  [...st.orders].forEach(o => E.arrive(st, o.id));
  st.machines.forEach(m => E.resume(st, m.id));
  E.advance(st, 14 * 3600);
  assert.ok(st.jobs.every(E.jobDone));
  okAt(st);
  assert.ok(st.moves.every(m => m.p));
  const off = st.stock.find(s => s.dia === 13 && s.len === 1600);
  assert.equal(off.home, pid(st, 'D-1'));       // 端材は決めた場所へ
});

test('置き場：移動しても合計は同じ。その場所にある分しか出せない', () => {
  const st = E.sample(), a = pid(st, 'C-2'), b = pid(st, 'A-1'), s = st.stock.find(x => x.dia === 25 && x.len === 6000);
  const q = s.qty;
  E.transfer(st, 25, 6000, 5, a, b);
  assert.deepEqual([s.qty, s.at[a], s.at[b]], [q, q - 5, 5]);
  assert.throws(() => E.takeOut(st, 25, 6000, 6, '返品', b), /A-1の在庫は5本/);
  assert.throws(() => E.transfer(st, 25, 6000, 1, a, a), /違う置き場/);
  assert.equal(E.countStock(st, 25, 6000, 3, b), -2);
  assert.equal(s.at[a], q - 5);                 // 数えていない場所は変わらない
  // 場所を指定しなければ、いつもの置き場から先に出る
  E.takeOut(st, 25, 6000, q - 5 + 1, '返品');
  assert.deepEqual(s.at, { [b]: 2 });
  okAt(st);
});

test('置き場：同じ名前は登録できず、在庫があるうちは消せない', () => {
  const st = E.sample(), p = E.addPlace(st, ' 第2ヤード ');
  assert.equal(p.name, '第2ヤード');
  assert.throws(() => E.addPlace(st, '第2ヤード'), /もう登録/);
  assert.throws(() => E.addPlace(st, ' '), /名前/);
  assert.throws(() => E.removePlace(st, pid(st, 'C-2')), /15本あります/);
  E.renamePlace(st, p.id, '東ヤード');
  E.lineOf(st, 25, 6000).home = p.id;
  E.removePlace(st, p.id);
  assert.equal(E.lineOf(st, 25, 6000).home, '');
});

test('文字だけの置き場で保存した前の版を引き継ぐ', () => {
  const st = E.sample();
  st.stock.forEach(s => { s.place = s.home ? E.placeName(st, s.home) : ''; delete s.at; delete s.home; });
  delete st.places; delete st.offHome; delete st.placeSeq;
  E.upgrade(st);
  okAt(st);
  assert.equal(E.placeName(st, E.lineOf(st, 22, 9000).home), 'C-1');
  const once = JSON.stringify(st);
  assert.equal(JSON.stringify(E.upgrade(st)), once);
});

test('翌日に進む：加工の続き・在庫・発注を持ち越し、その日の実績を残す', () => {
  const st = E.sample('2026-12-31'), stock = JSON.stringify(st.stock), done = st.jobs.map(j => j.steps.map(s => s.done));
  const n = [...E.totals(st, 'machineId', '2026-12-31').values()].reduce((a, t) => a + t.n, 0);
  E.orderAll(st);
  const orders = st.orders.length;
  E.nextDay(st);
  assert.deepEqual([st.date, st.now], ['2027-01-01', 8 * 3600]);
  assert.equal(JSON.stringify(st.stock), stock);
  assert.deepEqual(st.jobs.map(j => j.steps.map(s => s.done)), done);
  assert.equal(st.orders.length, orders);
  assert.equal(E.totals(st, 'machineId', '2027-01-01').size, 0);
  assert.equal([...E.totals(st, 'machineId', '2026-12-31').values()].reduce((a, t) => a + t.n, 0), n);
  assert.ok(st.days[0].work.a1.run > 0);
  // 止まったままの曲げ機：前日分が区切られ、翌朝から数え直す
  const b = st.machines.find(m => m.id === 'b1');
  assert.equal(b.stop.since, 8 * 3600);
  assert.equal(st.errors.filter(e => e.machineId === 'b1' && e.d === '2026-12-31').length, 1);
  assert.throws(() => E.nextDay(st, '2027-01-01'), /後の日/);
  assert.throws(() => E.nextDay(st, '2027-02-30'), /後の日/);
  E.nextDay(st, '2027-01-04');
  assert.equal(st.date, '2027-01-04');
});

test('見込みは夜をまたいでも、実際に進めた結果と一致する', () => {
  const st = E.sample('2026-12-25');
  E.orderAll(st); [...st.orders].forEach(o => E.arrive(st, o.id));
  st.machines.forEach(m => E.resume(st, m.id));
  const big = E.addJob(st, { siteId: 's3', part: '大口', shape: 'H', dia: 10, dims: [300, 300], count: 2600 });
  E.receive(st, 10, 6000, 3000);
  const fc = E.forecast(st);
  assert.ok(fc[big.id] > E.DAY);
  let days = 0;
  while (!E.jobDone(big) && days < 9) { E.advance(st, 24 * 3600); if (!E.jobDone(big)) { E.nextDay(st); days++; } }
  assert.equal(big.doneAt + days * E.DAY, fc[big.id]);
});

test('昨日までの出荷は遅れ、明日の出荷は間に合う', () => {
  const st = E.sample('2026-12-25');
  E.nextDay(st);
  const s = st.sites[0], look = () => E.siteStatus(st, s, E.forecast(st), E.shortages(st)).key;
  assert.equal(E.dueAt(st, s), 14 * 3600 - E.DAY);
  assert.equal(look(), 'late');
  s.date = '2026-12-27';
  assert.equal(look(), 'ok');
});

test('出荷日時の読み取り', () => {
  const p = s => E.parseDue(s, '2026-12-25');
  assert.deepEqual(p('15:30'), { date: '2026-12-25', due: 55800 });
  assert.deepEqual(p('１２/２６ 9:00'.replace('／', '/')), { date: '2026-12-26', due: 32400 });
  assert.deepEqual(p('1/8 9:00'), { date: '2027-01-08', due: 32400 });
  assert.deepEqual(p('2026-12-28 09:00:00'), { date: '2026-12-28', due: 32400 });
  assert.equal(p('2/30 9:00'), null);
  assert.equal(p('12/26'), null);
  assert.match(E.parseList('A,12/24 9:00,x,まっすぐ,D13,900,5', '2026-12-25').errors[0], /過ぎて/);
});

// ---- 工程の設定 ----
const kindsOf = (st, j) => j.steps.map(s => E.byId(st.machines, s.machineId).kind);
const inSync = st => st.jobs.forEach(j => st.machines.forEach(m => {
  if (E.jobDone(j)) return;
  assert.equal(m.queue.filter(id => id === j.id).length, j.steps.some(s => s.machineId === m.id) ? 1 : 0, `${j.part} ${m.name}`);
}));

test('工程：形ごとの太さの境目で、通る機械が変わる', () => {
  let st = E.sample('2026-12-25');
  assert.deepEqual(E.routeFor(st, { shape: 'L', dia: 16 }).kinds, ['auto']);
  assert.deepEqual(E.routeFor(st, { shape: 'L', dia: 19 }).kinds, ['cut', 'bend']);
  assert.deepEqual(E.routeFor(st, { shape: 'I', dia: 13 }).kinds, ['cut']);
  st = E.setProcess(st, { do: 'auto', shape: 'I', max: 13 });
  assert.deepEqual(E.routeFor(st, { shape: 'I', dia: 13 }).kinds, ['auto']);
  const hoop = st.jobs.find(j => j.part === '柱 帯筋'), run = st.jobs.find(j => j.part === '梁 あばら筋');
  st = E.setProcess(st, { do: 'auto', shape: 'H', max: 0 });
  assert.deepEqual(kindsOf(st, E.byId(st.jobs, hoop.id)), ['cut', 'bend']); // 始めていない加工には反映
  assert.deepEqual(kindsOf(st, E.byId(st.jobs, run.id)), ['auto']);         // 始めた加工はそのまま
  inSync(st);
});

test('工程：機械の速さ・段取り・使う/使わないが見込みと割り当てに効く', () => {
  const st = E.sample('2026-12-25'), id = st.jobs.find(j => j.part === '柱 帯筋').id;
  const fast = E.setProcess(st, { do: 'sec', id: 'a1', value: 10 });
  assert.ok(E.forecast(fast)[id] < E.forecast(st)[id]);
  assert.ok(E.forecast(E.setProcess(st, { do: 'setup', id: 'a1', value: 30 }))[id] > E.forecast(st)[id]);
  const j2 = st.jobs.find(j => j.part === '幅止め筋').id, off = E.setProcess(st, { do: 'on', id: 'a2', value: false });
  assert.equal(E.byId(off.jobs, j2).steps[0].machineId, 'a1');
  assert.ok(E.byId(off.machines, 'a2').cur);                                // 加工中の分は最後までやる
  inSync(off);
  assert.throws(() => E.setProcess(st, { do: 'on', id: 'b1', value: false }), /地中梁 主筋/);
  assert.throws(() => E.setProcess(st, { do: 'max', id: 'c1', value: 16 }), /地中梁 主筋/);
  for (const v of [0, 1.5, NaN, 601]) assert.throws(() => E.setProcess(st, { do: 'sec', id: 'a1', value: v }), /600秒/);
  const low = E.setProcess(st, { do: 'max', id: 'b1', value: 22 });
  assert.throws(() => E.addJob(low, { siteId: 's1', part: 'x', shape: 'L', dia: 25, dims: [3000, 400], count: 1 }), /通せる機械がありません/);
  assert.equal(st.machines[0].sec, 30);                                     // 元の状態は変えない
});

test('工程：手作業は報告した分だけ進み、終わるまで完了にならない', () => {
  let st = E.sample('2026-12-25');
  st = E.setProcess(st, { do: 'add', name: '検品', sec: 5, shapes: ['L', 'U', 'H'] });
  inSync(st);
  const h = () => E.byId(st.machines, 'h1'), job = E.byId(st.jobs, st.jobs.find(j => j.part === '幅止め筋').id);
  assert.deepEqual(kindsOf(st, job), ['auto', 'hand']);
  assert.ok(E.forecast(st)[job.id] > 0);
  while (st.now < E.CLOSE && h().cur !== job.id) {
    if (h().cur) E.report(st, 'h1', E.byId(st.jobs, h().cur).count); // 先に来た絵符は終わりにする
    E.advance(st, 60);
  }
  assert.equal(h().cur, job.id);
  E.advance(st, 1800);
  assert.equal(job.steps[1].done, 0);
  assert.throws(() => E.report(st, 'h1', 301), /1〜300/);
  E.report(st, 'h1', 100);
  assert.throws(() => E.report(st, 'h1', 100), /101〜300/);
  assert.equal(E.jobDone(job), false);
  const fc = E.forecast(st)[job.id];
  assert.ok(Math.abs(fc - st.now - 200 * 5) <= 60 + 3600, fc);
  assert.throws(() => E.setProcess(st, { do: 'remove', id: 'h1' }), /削除できません/);
  E.report(st, 'h1', 300);
  assert.ok(E.jobDone(job));
  assert.equal(job.doneOn, st.date);
  assert.equal(st.records.filter(r => r.machineId === 'h1' && r.jobId === job.id).reduce((a, r) => a + r.n, 0), 300);
  assert.throws(() => E.report(st, 'a1', 1), /作業中の絵符はありません/);
});

test('工程：手作業の追加の入力チェックと削除、古い保存データ', () => {
  const st = E.sample('2026-12-25'), add = o => E.setProcess(st, { do: 'add', name: '結束', sec: 5, shapes: ['H'], ...o });
  assert.throws(() => add({ name: ' ' }), /名前/);
  assert.throws(() => add({ name: '切断機' }), /同じ名前/);
  assert.throws(() => add({ shapes: [] }), /形/);
  assert.throws(() => add({ shapes: ['constructor'] }), /形/);
  const c = E.setProcess(add({}), { do: 'remove', id: 'h1' });
  assert.equal(c.machines.length, 4);
  inSync(c);
  assert.equal(E.setProcess(c, { do: 'add', name: '別', sec: 1, shapes: ['I'] }).machines.at(-1).id, 'h2');
  const old = structuredClone(st);
  delete old.proc; delete old.handSeq; old.machines.forEach(m => { delete m.setup; delete m.on; });
  assert.deepEqual(E.upgrade(old), st);
});

// ---- 働く時間 ----
const H = (a, b = 0) => a * 3600 + b * 60;
const hours = (st, open, close, lunch) => E.setProcess(st, { do: 'hours', open, close, lunch });

test('働く時間：終業で止まり、翌日の始業から続き、見込みとも一致する', () => {
  let st = E.sample('2026-12-25');
  E.orderAll(st); [...st.orders].forEach(o => E.arrive(st, o.id));
  st.machines.forEach(m => E.resume(st, m.id));
  st = hours(st, H(9), H(14, 30), [H(11, 30), H(12, 15)]);
  const fc = E.forecast(st);
  E.advance(st, H(20));
  assert.equal(st.now, H(14, 30));
  const rest = st.machines[0].log.filter(l => l.s === 'rest');
  assert.deepEqual([rest[0].t0, rest.at(-1).t1], [H(11, 30), H(12, 15)]);
  const left = st.jobs.filter(j => !E.jobDone(j)).map(j => j.id);
  assert.ok(left.length > 0);
  E.nextDay(st);
  assert.equal(st.now, H(9));
  E.advance(st, H(20));
  for (const id of left) {
    const j = E.byId(st.jobs, id);
    assert.ok(E.jobDone(j), j.part);
    assert.ok(Math.abs(j.doneAt + E.DAY - fc[id]) <= 60, `${j.part} ${j.doneAt + E.DAY - fc[id]}`);
  }
});

test('働く時間：昼休みなし、残業、入力の間違い、古い保存データ', () => {
  const st = E.sample('2026-12-25'), no = hours(st, H(8), H(12, 30), [0, 0]);
  E.advance(no, H(20));
  assert.equal(no.now, H(12, 30));
  assert.ok(!no.machines[0].log.some(l => l.s === 'rest'));
  const more = hours(no, H(8), H(15), [0, 0]);       // 終業を遅くすると続きが動く
  E.advance(more, H(20));
  assert.equal(more.now, H(15));
  const early = hours(st, H(8), H(9, 30), [0, 0]);   // もう過ぎた時刻を終業にしたら、そこで終わり
  E.advance(early, 600);
  assert.equal(early.now, st.now);
  assert.ok(Object.values(E.forecast(early)).filter(t => t > st.now).every(t => t > E.DAY));
  for (const a of [[H(8), H(8, 30), [0, 0]], [H(17), H(8), [0, 0]], [H(8), H(17), [H(13), H(12)]], [H(8), H(17), [H(7), H(9)]], [H(8), H(17), [H(16), H(18)]], [H(8), H(17), [H(12), NaN]], [NaN, H(17), [0, 0]], [H(8), H(24), [0, 0]], [H(8), H(17), [H(8), H(17)]]])
    assert.throws(() => hours(st, ...a), undefined, JSON.stringify(a));
  const old = structuredClone(st);
  delete old.hours; delete old.base; delete old.att; delete old.staff; delete old.useAtt; delete old.over;
  assert.deepEqual(E.upgrade(old), st);
  // 取引先がない頃のデータ
  E.orderAll(old);
  for (const k of ['clients', 'vendors', 'buy', 'partySeq']) delete old[k];
  for (const s of old.sites) { delete s.client; delete s.truck; delete s.load; delete s.trip; delete s.note; }
  delete old.own;
  delete old.trucks; delete old.truckSeq;
  for (const o of old.orders) { delete o.vendor; delete o.due; delete o.price; }
  E.upgrade(old);
  assert.deepEqual([old.clients, old.vendors, old.buy, old.sites[0].client, old.orders[0].vendor, old.orders[0].due], [[], [], {}, '', '', null]);
  assert.deepEqual([old.own.name, old.sites[0].load, old.sites[0].trip, old.sites[0].note], ['', {}, 1, null]);
  assert.deepEqual([old.trucks, old.truckSeq, old.sites[0].truck], [st.trucks, 3, '']);
  E.arrive(old, old.orders[0].id);
});

// ---- 勤怠 ----
const SHIFT = '従業員番号,苗字,名前,日付,勤怠区分,勤務パターン,開始時刻,終了時刻,休憩開始時刻,休憩終了時刻\r\n';
const shiftCsv = rows => SHIFT + rows.map(r => r.join(',')).join('\r\n');
const people = [['001', '佐藤', '太郎'], ['002', '田中', '花子'], ['003', '鈴木', '一郎']];
const week = (days, a = '8:00', b = '17:00', x = '12:00', y = '13:00') => shiftCsv(days.flatMap(d => people.map(p => [...p, d, a ? '平日' : '所定休日', a ? '通常' : '', a, b, x, y])));
const all = p => p.people.map(x => x.id);
const load = (st, csv, ids) => { const p = E.parseAttendance(csv); return E.importAttendance(st, p, ids || all(p)); };

test('勤怠：シフトのCSVから働く時間と休みの日が決まり、見込みが休みをとばす', () => {
  let st = E.sample('2026-12-25');
  E.orderAll(st); [...st.orders].forEach(o => E.arrive(st, o.id));
  st.machines.forEach(m => E.resume(st, m.id));
  const p = E.parseAttendance(week(['2026/12/25'], '8:00', '11:00', '', '') + '\r\n' + week(['2026/12/26', '2026/12/27'], '', '', '', '').slice(SHIFT.length) + '\r\n' + week(['2026/12/28'], '7:30', '19:30').slice(SHIFT.length));
  assert.deepEqual([p.kind, p.people.length, p.errors.length], ['shift', 3, 0]);
  st = E.importAttendance(st, p, all(p));
  assert.deepEqual(st.ops, ['佐藤', '田中', '鈴木']);             // 苗字で今の担当者と結び付く
  assert.deepEqual(st.hours, { open: H(8), close: H(11), lunch: [0, 0] });
  assert.ok(E.hoursOf(st, '2026-12-26').off);
  assert.deepEqual({ ...E.hoursOf(st, '2026-12-29'), extra: 7200 }, st.base);         // 勤怠がない日はふだんの時間
  assert.equal(E.nextWorkDay(st), '2026-12-28');
  const fc = E.forecast(st), late = st.jobs.filter(j => fc[j.id] > E.DAY);
  assert.ok(late.length && late.every(j => fc[j.id] >= 3 * E.DAY + H(7, 30)));
  E.advance(st, H(20)); assert.equal(st.now, H(11));
  E.nextDay(st, '2026-12-28');
  assert.equal(st.now, H(7, 30));
  E.advance(st, H(20));
  for (const j of late) assert.ok(Math.abs(E.byId(st.jobs, j.id).doneAt + 3 * E.DAY - fc[j.id]) <= 60, j.part);
  const off = structuredClone(st); off.useAtt = false; E.syncHours(off);
  assert.deepEqual({ ...off.hours, extra: 7200 }, off.base);
});

test('勤怠：打刻のCSV（1件ごと・出勤簿）と、今いるかどうか', () => {
  let st = load(E.sample('2026-12-25'), week(['2026/12/25']));
  const head = '従業員番号,苗字,名前,打刻所属日,打刻日,打刻時刻,打刻種別\n', d = '2026/12/25';
  const log = head + [['001', '佐藤', '太郎', d, d, '07:55', '出勤'], ['001', '佐藤', '太郎', d, d, '10:05', '休憩開始'], ['002', '田中', '花子', d, d, '08:00', '出勤'], ['002', '田中', '花子', d, d, '09:30', '退勤']].map(r => r.join(',')).join('\n');
  assert.equal(E.presence(st, '佐藤'), 'plan');
  st = load(st, log);
  assert.deepEqual(['佐藤', '田中', '鈴木'].map(o => E.presence(st, o)), ['break', 'after', 'plan']);
  assert.equal(st.hours.open, H(7, 55));
  assert.equal(st.hours.close, H(17));                            // 退勤前の人はシフトの終わりまで
  const book = '"従業員番号","氏名","日付","出勤","退勤","出勤（実打刻）","休憩入り","休憩戻り"\n"003","鈴木　一郎","2026/12/25(金)","09:00","","08:52","",""\n"003","鈴木　一郎","2026/12/26(土)","","","","",""\n"合計","","","","","","",""';
  const p = E.parseAttendance(book);
  assert.equal(p.errors.length, 1);
  st = E.importAttendance(st, p, all(p));
  assert.equal(E.presence(st, '鈴木'), 'work');
  assert.equal(E.personDay(st, '鈴木', '2026-12-25').in, H(9));
  assert.equal(E.personDay(st, '鈴木', '2026-12-26'), null);      // 打刻がない日を休みと決めつけない
  // 日をまたぐ打刻
  const night = E.parseAttendance(head + '001,佐藤,太郎,2026/12/25,2026/12/25,20:00,出勤\n001,佐藤,太郎,2026/12/25,2026/12/26,05:00,退勤');
  assert.equal(night.people[0].days['2026-12-25'].out, H(29));
});

test('勤怠：休憩が交代なら止めない、残業、人の選び方、読めないCSV', () => {
  let st = E.sample('2026-12-25');
  const d = '2026/12/25', csv = shiftCsv([['001', '佐藤', '太郎', d, '平日', '早', '7:00', '16:00', '11:30', '12:30'], ['002', '田中', '花子', d, '平日', '通常', '8:00', '17:00', '12:00', '13:00'], ['009', '山本', '次郎', d, '平日', '事務', '6:00', '29:00', '12:30', '13:00']]);
  let c = load(st, csv, ['001', '002']);
  assert.deepEqual(c.hours, { open: H(7), close: H(17), lunch: [H(12), H(12, 30)] });
  assert.ok(!c.ops.includes('山本'));
  c = load(st, csv);
  assert.deepEqual(c.hours, { open: H(6), close: H(23, 59), lunch: [0, 0] });
  assert.ok(c.ops.includes('山本'));
  assert.equal(load(c, csv).ops.length, c.ops.length);           // もう一度取り込んでも増えない
  c = load(st, csv, ['001']);
  E.setOver(c, H(18));
  assert.equal(c.hours.close, H(18));
  assert.throws(() => E.setOver(c, H(5)), /始業/);
  E.nextDay(c);
  assert.equal(c.hours.close, H(22));
  assert.throws(() => load(st, csv, []), /1人以上/);
  const twin = load(st, shiftCsv([['001', '佐藤', '太郎', d, '', '', '8:00', '17:00'], ['005', '佐藤', '次郎', d, '', '', '8:00', '17:00']]));
  assert.deepEqual(twin.ops.slice(3), ['佐藤 太郎', '佐藤 次郎']); // 同じ苗字は氏名で分ける
  for (const t of ['', 'a,b\n1,2', '日付,苗字,名前\n2026/12/25,佐藤,太郎', '日付,開始時刻,終了時刻\n2026/12/25,8:00,17:00']) assert.ok(E.parseAttendance(t).errors.length, t);
  assert.match(E.parseAttendance(shiftCsv([['001', '佐藤', '太郎', '2026/13/40', '', '', '8:00', '17:00'], ['001', '佐藤', '太郎', d, '', '', '8時', '17:00'], ['001', '佐藤', '太郎', d, '', '', '17:00', '8:00']])).errors.join(), /2行目.*3行目.*4行目/);
  assert.equal(st.ops.length, 3);
});

test('勤怠：早く帰った人がいても、残っている人の昼休みはなくならない', () => {
  const st = load(E.sample('2026-12-25'), week(['2026/12/25'])), d = '2026/12/25';
  const c = load(st, `従業員番号,苗字,名前,打刻所属日,打刻日,打刻時刻,打刻種別\n003,鈴木,一郎,${d},${d},08:00,出勤\n003,鈴木,一郎,${d},${d},10:00,退勤`);
  assert.deepEqual(c.hours, { open: H(8), close: H(17), lunch: [H(12), H(13)] });
});

test('係数：設定した係数で加工と段取りの時間が変わり、実績の係数がそれに近づく', () => {
  const st = E.sample('2026-12-25'), id = st.jobs.find(j => j.part === '柱 帯筋').id;
  assert.ok(Math.abs(E.measured(st, 'a1', '佐藤').k - 1) <= 0.01);
  const slow = structuredClone(st);
  E.setSkill(slow, '佐藤', 'a1', { k: 1.5 });
  const fc = E.forecast(slow);
  assert.ok(fc[id] > E.forecast(st)[id] + 3600);
  E.nextDay(slow);
  const j = E.byId(slow.jobs, id);
  slow.effort = [];
  E.advance(slow, H(20));
  assert.ok(E.jobDone(j));
  assert.ok(Math.abs(E.measured(slow, 'a1', '佐藤').k - 1.5) <= 0.02, E.measured(slow, 'a1', '佐藤').k);
  E.setSkill(slow, '佐藤', 'a1', { k: 1 });
  assert.ok(E.adoptCoef(slow) >= 1);
  assert.ok(E.coef(slow, '佐藤', 'a1') > 1.45);
  assert.equal(E.coef(slow, '田中', 'a1'), 1);
  for (const k of [NaN, 0.4, 3.1]) assert.throws(() => E.setSkill(st, '佐藤', 'a1', { k }), /係数/);
  assert.throws(() => E.setSkill(st, 'だれか', 'a1', { k: 1 }), /ありません/);
});

test('係数：手作業は報告までの時間で測り、止めた時間は入れない。担当者ごとに分かれる', () => {
  let st = E.setProcess(E.sample('2026-12-25'), { do: 'add', name: '検品', sec: 10, shapes: ['H'] });
  while (!E.byId(st.machines, 'h1').cur) E.advance(st, 60);
  const m = E.byId(st.machines, 'h1'), job = E.byId(st.jobs, m.cur), t = st.now;
  m.op = '田中';
  const before = E.measured(st, 'h1').act;
  while (st.now < t + 1800) E.advance(st, 60);
  E.stop(st, 'h1', '点検'); E.advance(st, 1200); E.resume(st, 'h1');
  E.advance(st, 600);
  const act = E.measured(st, 'h1', '田中').act;
  assert.ok(act <= 2400 + 60 && before <= 60);
  E.report(st, 'h1', job.count);
  assert.equal(E.measured(st, 'h1', '田中').std, job.count * 10);
  assert.equal(E.measured(st, 'h1', '佐藤').std, 0);
  assert.equal(E.canDo(st, '鈴木', 'a1'), false);
  assert.equal(E.canDo(st, '鈴木', 'h1'), true);
});

test('並べ替え：始めた加工は動かさず、渡した順になる', () => {
  const st = E.sample('2026-12-25'), m = st.machines.find(x => x.queue.filter(i => i !== x.cur).length >= 2);
  const rest = m.queue.filter(i => i !== m.cur), at = m.queue.indexOf(m.cur), size = m.queue.length;
  const want = [...rest].reverse();
  E.reorder(st, m.id, [...want, 'nai', m.cur, want[0]]);
  assert.deepEqual(m.queue.filter(i => i !== m.cur), want);
  assert.equal(m.queue.indexOf(m.cur), at);
  assert.equal(m.queue.length, size);
});

test('係数：段取りの途中でも、実績の係数は速く出ない', () => {
  const st = E.sample('2026-12-25');
  let seen = 0;
  for (let i = 0; i < 400; i++) {
    E.advance(st, 60);
    for (const m of st.machines) {
      const k = E.measured(st, m.id).k;
      if (m.cur && m.setupLeft > 0) seen++;
      if (k != null) assert.ok(Math.abs(k - 1) <= 0.02, m.id + ' ' + k);
    }
  }
  assert.ok(seen > 0);
});

test('出荷の設定：日時・名前・出荷先を変えると、遅れの判定も変わる', () => {
  const st = E.sample('2026-12-25'), s = E.byId(st.sites, 's1');
  const key = () => E.siteStatus(st, s, E.forecast(st), E.shortages(st)).key;
  assert.equal(key(), 'late');
  const v = { name: '第二小学校 増築', client: E.clientFor(st, ' 新しい会社 '), date: '2026-12-26', due: H(9) };
  E.setSite(st, 's1', v);
  assert.equal(key(), 'ok');
  assert.equal(E.partyOf(st, 'clients', s.client), '新しい会社');
  assert.equal(E.clientFor(st, '新しい会社'), s.client);            // 2回目は増えない
  assert.equal(E.clientFor(st, ''), '');
  for (const [ch, re] of [[{ date: '2026-12-24' }, /今日以降/], [{ due: NaN }, /時刻/], [{ name: ' ' }, /名前/], [{ client: 'k99' }, /登録/]]) assert.throws(() => E.setSite(st, 's1', { ...v, ...ch }), re);
  s.shippedAt = st.now;
  assert.throws(() => E.setSite(st, 's1', v), /出荷が終わった/);
});

test('取引先：重なる名前や使用中の削除を断り、現場は企業ごとに分かれる', () => {
  const st = E.sample('2026-12-25');
  assert.throws(() => E.addParty(st, 'clients', '見本建設'), /もう登録/);
  assert.throws(() => E.addParty(st, 'vendors', ' '), /名前/);
  assert.throws(() => E.removeParty(st, 'clients', 'k1'), /削除できません/);
  const a = E.siteFor(st, '倉庫', H(17), '2026-12-25', 'k1'), b = E.siteFor(st, '倉庫', H(17), '2026-12-25', 'k2');
  assert.notEqual(a.id, b.id);
  assert.equal(E.siteFor(st, '倉庫', H(17), '2026-12-25', 'k1').id, a.id);
  const k = E.addParty(st, 'clients', 'テスト社');
  E.removeParty(st, 'clients', k.id);
  assert.notEqual(E.addParty(st, 'clients', 'テスト社2').id, k.id); // 消したidを使い回さない
  const p = E.parseList('A,15:00,x,まっすぐ,D13,900,5,B社\nA,15:00,x,まっすぐ,D13,900,5', '2026-12-25');
  assert.deepEqual([p.errors.length, p.rows.map(r => r.client)], [0, ['B社', '']]);
});

test('仕入れ先：太さごとに発注先と入荷予定日が決まる。休みの日には届かない', () => {
  let st = load(E.sample('2026-12-25'), week(['2026/12/25']) + '\r\n' + week(['2026/12/26', '2026/12/27'], '', '', '', '').slice(SHIFT.length) + '\r\n' + week(['2026/12/28']).slice(SHIFT.length));
  E.removeItem(st, 'v4', 25, 6000);
  E.orderAll(st);
  const o = d => st.orders.find(x => x.dia === d);
  assert.deepEqual([o(13).vendor, o(13).due], ['v3', '2026-12-28']);
  assert.deepEqual([o(19).vendor, o(19).due], ['v4', '2026-12-28']);
  assert.deepEqual([o(25).vendor, o(25).due], ['', null]);
  assert.throws(() => E.removeParty(st, 'vendors', 'v4'), /発注中/);
  assert.throws(() => E.setArrival(st, o(19).id, '2026-12-24'), /入荷予定日/);
  E.setArrival(st, o(19).id, '2026-12-29');
  assert.equal(o(19).due, '2026-12-29');
  st.orders.filter(x => x.vendor === 'v4').forEach(x => E.arrive(st, x.id));
  assert.match(st.moves.at(-1).why, /見本スチール/);
  assert.throws(() => E.removeParty(st, 'vendors', 'v4'), /支払い/);
  st.lots = st.lots.filter(x => x.vid !== 'v4'); st.dues = st.dues.filter(p => p.vendor !== 'v4');
  E.removeParty(st, 'vendors', 'v4');
  assert.deepEqual(E.offers(st, 19, 5500), []);
  for (const lead of [-1, 1.5, 61, NaN]) assert.throws(() => E.setParty(st, 'vendors', 'v3', { lead }), /日数/);
});

test('仕入れ先の材料と単価：安い方から発注し、選び直せる。発注後に単価を変えても金額はそのまま', () => {
  const st = E.sample('2026-12-25');
  assert.deepEqual(E.offers(st, 13, 6000).map(o => o.id), ['v3', 'v4']);
  assert.equal(E.offerFor(st, 13, 6000).id, 'v3');
  assert.equal(E.barYen(13, 6000, 108000), 645);              // 0.995kg/m × 6m × 108円/kg = 644.76
  E.setBuy(st, 13, 6000, 'v4');
  E.orderAll(st);
  const o = st.orders.find(x => x.dia === 13 && x.len === 6000), y = E.orderYen(o);
  assert.deepEqual([o.vendor, o.price, o.due, y], ['v4', 114000, '2026-12-26', Math.round(0.995 * 6 * o.qty * 114)]); // 重さkg × 114円/kg を1回だけ丸める
  E.setPrice(st, 'v4', 13, 6000, 200000);
  assert.equal(E.orderYen(o), y);
  E.removeItem(st, 'v4', 13, 6000);
  assert.equal(E.offerFor(st, 13, 6000).id, 'v3');             // 選んでいた先がやめたら、残った先に戻る
  E.setPrice(st, 'v3', 13, 6000, null);
  E.addItem(st, 'v4', 13, 6000, 300000);
  assert.equal(E.offerFor(st, 13, 6000).id, 'v4');             // 単価が未定の先は後ろ
  assert.throws(() => E.addItem(st, 'v4', 13, 6000, 1), /もう登録/);
  for (const p of [0, -1, 1.5, NaN, 1e7]) assert.throws(() => E.setPrice(st, 'v3', 13, 6000, p), /単価/);
  assert.throws(() => E.addItem(st, 'v4', 12, 6000), /太さと長さ/);
});

test('太さごとに仕入れ先を決めていた保存データは、扱う材料に置きかわる', () => {
  const st = E.sample('2026-12-25');
  for (const v of st.vendors) delete v.items;
  st.buy = { 10: 'v3', 19: 'v4' };
  E.upgrade(st);
  assert.deepEqual(st.vendors.map(v => v.items), [[{ dia: 10, len: 6000, price: null, g: 'SD295' }, { dia: 10, len: 8000, price: null, g: 'SD295' }], [{ dia: 19, len: 5500, price: null, g: 'SD345' }]]);
  assert.deepEqual(st.buy, {});
});

test('トラック：重さ・広さ・長さから、おすすめの車と回数が決まる', () => {
  const st = E.sample('2026-12-25'), site = id => E.byId(st.sites, id), h = id => E.haulFor(st, site(id));
  assert.deepEqual(['s1', 's2', 's3'].map(id => [h(id).truck.name, h(id).trips]), [['4t車', 1], ['10t車', 1], ['4t車', 1]]); // s1は軽いが4.2mの筋が2t車に載らない
  const l = E.loadOf(st, 's1');
  assert.deepEqual(E.haul(l, st.trucks[0]).over, [4200, 22]);
  const x = E.haul({ sizes: [[1000, 1000]], kg: 9000, vol: 1 }, st.trucks[1]);
  assert.deepEqual([x.trips, x.kg], [3, 0.75]);                                          // 重さで3回
  const t = { max: 1000, len: 2000, wid: 1000, hgt: 500 };
  const y = E.haul({ sizes: [[1000, 1000]], kg: 10, vol: 2 * 0.7e9 }, t);
  assert.deepEqual([y.trips, y.area], [2, 1]);                                           // 軽くてもかさで2回
  assert.equal(E.haul({ sizes: [[1500, 1200]], kg: 1, vol: 1 }, t).over[1], 1200);       // 幅がはみ出す
  E.setSite(st, 's1', { ...site('s1'), truck: 't1' });
  assert.ok(h('s1').over);
  E.setSite(st, 's1', { name: 'x', client: '', date: '2026-12-25', due: H(14) });
  assert.equal(site('s1').truck, 't1');                                                  // 渡さなければそのまま
  E.removeTruck(st, 't1');
  assert.equal(site('s1').truck, '');
  assert.throws(() => E.setSite(st, 's1', { ...site('s1'), truck: 't1' }), /トラック/);
  const ok = { name: '増トン', max: 8000, len: 6200, wid: 2300, hgt: 400 };
  assert.equal(E.setTruck(st, '', ok).id, 't4');
  for (const ch of [{ name: '' }, { name: '4t車' }, { name: 'a', max: NaN }, { name: 'a', len: 6.2 }, { name: 'a', wid: 9000 }, { name: 'a', hgt: 0 }]) assert.throws(() => E.setTruck(st, '', { ...ok, ...ch }));
  assert.equal(st.trucks.length, 3);
  st.trucks = [];
  assert.equal(h('s1'), null);
});

const finish = (st, id) => { for (const j of st.jobs.filter(j => j.siteId === id)) for (const x of j.steps) x.done = j.count; };
const tagsOf = (st, id) => st.jobs.filter(j => j.siteId === id).flatMap(E.bundles);

test('束：重さの上限で分け、本数と重さの合計は変わらない。印刷や積み込みの後は勝手に変わらない', () => {
  const st = E.sample('2026-12-25');
  for (const j of st.jobs) {
    const b = E.bundles(j);
    assert.equal(b.reduce((a, u) => a + u.count, 0), j.count);
    assert.ok(Math.abs(b.reduce((a, u) => a + u.kg, 0) - E.jobWeight(j)) < 1e-6);
    assert.ok(b.every(u => u.count > 0 && u.kg <= 500 + 1e-6));
    assert.equal(new Set(b.map(u => u.tag)).size, b.length);
  }
  const [a, c] = st.jobs.filter(j => j.siteId === 's2'), n = E.bundleCount(a);
  assert.deepEqual([E.bundles(a).map(u => u.tag), E.bundles(c).map(u => u.tag)], [['0001-1', '0001-2'], ['0005']]);
  a.tagged = true;
  E.setBundleKg(st, 50);
  assert.equal(E.bundleCount(a), n);          // 印刷済みはそのまま
  assert.ok(E.bundleCount(c) > 1);
  E.setPer(st, a.id, 100);
  assert.deepEqual([E.bundles(a).map(u => u.count), a.tagged], [[100, 100, 100, 20], false]);
  for (const v of [0, 321, 1.5, NaN, 1]) assert.throws(() => E.setPer(st, a.id, v));
  for (const v of [19, 5001, NaN]) assert.throws(() => E.setBundleKg(st, v), /1束の重さ/);
  finish(st, 's2');
  E.loadTag(st, 's2', '0001-1');
  assert.throws(() => E.setPer(st, a.id, 50), /積み込みを始めている/);
  E.setBundleKg(st, 20);
  assert.equal(E.bundleCount(a), 4);
  const big = { ...a, count: 3, per: 3 };     // 1本で上限を超えても1本ずつにはなる
  assert.equal(E.bundles(big).length, 1);
});

test('束：絵符が加工1件に1枚だった保存データを引き継ぐ', () => {
  const st = E.sample('2026-12-25');
  finish(st, 's1');
  const [a, b] = st.jobs.filter(j => j.siteId === 's1'), open = st.jobs.find(j => j.siteId === 's3');
  for (const j of st.jobs) { delete j.per; delete j.tagged; }
  delete st.bundleKg;
  E.byId(st.sites, 's1').load = { [a.id]: { d: st.date, t: 1, trip: 1 } };
  E.upgrade(st);
  assert.deepEqual([E.bundleCount(a), E.bundleCount(b), Object.keys(E.byId(st.sites, 's1').load)], [1, 1, [a.id + '-1']]);
  assert.ok(E.bundleCount(open) > 1);
});

test('積み込み：違う絵符を断り、全部の束を積むまで出荷できない。納品書は出荷時の内容で残る', () => {
  const st = E.sample('2026-12-25'), s = E.byId(st.sites, 's1');
  const j6 = st.jobs.find(j => E.tagNo(j) === '0006');
  j6.steps.at(-1).done = 0;
  assert.throws(() => E.loadTag(st, 's1', '0006-1'), /終わっていません/);
  j6.steps.at(-1).done = j6.per;                                        // 1束目だけ終わった
  E.loadTag(st, 's1', '0006-1'); assert.throws(() => E.loadTag(st, 's1', '0006-2'), /終わっていません/);
  finish(st, 's1');
  assert.throws(() => E.loadTag(st, 's1', '0001-1'), /積まないで.*駅前マンション/);
  assert.throws(() => E.loadTag(st, 's1', '0006'), /2束あります/);
  assert.throws(() => E.loadTag(st, 's1', '0006-3'), /3束目はありません/);
  for (const v of ['', 'abc', '9999', '0006-', '6-1-1']) assert.throws(() => E.loadTag(st, 's1', v), /見つかりません|タバネの絵符の番号ではありません/);
  assert.equal(E.loadTag(st, 's1', '*0003*').tag, '0003');
  assert.throws(() => E.loadTag(st, 's1', '0003-1'), /もう積んで/);
  assert.throws(() => E.ship(st, 's1'), /1束.*0006-2/);
  assert.equal(E.loadTag(st, 's1', '０００６－２').tag, '0006-2');            // 全角でも読む
  E.unloadTag(st, 's1', 'j3-1');
  assert.throws(() => E.ship(st, 's1'), /積んでいない/);
  E.loadTag(st, 's1', '0003');
  E.ship(st, 's1');
  E.setParty(st, 'clients', 'k1', { name: '改名' });
  E.setOwn(st, { name: '別の名前' });
  const n = E.noteOf(st, s);
  assert.deepEqual([n.no, n.client, n.own.name, n.truck, n.trips, n.rows.map(r => [r.count, r.bundles])], ['20261225-1', '見本建設', '見本鉄筋加工', '', 1, [[220, 1], [60, 2]]]);
  assert.ok(Math.abs(n.kg - n.rows.reduce((a, r) => a + r.kg, 0)) < 1e-6);
  assert.throws(() => E.ship(st, 's1'), /終わって/);
  assert.throws(() => E.loadTag(st, 's1', '0003'), /終わって/);
  finish(st, 's2');
  for (const u of tagsOf(st, 's2')) E.loadTag(st, 's2', u.tag);
  assert.equal(E.ship(st, 's2').note.no, '20261225-2');
});

test('積み込み：重さを超える束は次の便へ。空の便は戻せて、便の番号は詰める', () => {
  const st = E.sample('2026-12-25'), s = E.byId(st.sites, 's2');
  finish(st, 's2');
  s.truck = 't2'; // 4t車。全部で4.4t
  let stuck = 0;
  assert.throws(() => E.turnTrip(st, 's2'), /まだ何も/);
  for (const u of tagsOf(st, 's2')) try { E.loadTag(st, 's2', u.tag); } catch (e) {
    assert.match(e.message, /次の便/);
    stuck++; assert.equal(E.loadState(st, s).full, true);
    E.turnTrip(st, 's2'); E.turnTrip(st, 's2'); assert.equal(s.trip, 1); // 空の2便目から戻る
    E.turnTrip(st, 's2');
    E.loadTag(st, 's2', u.tag);
  }
  assert.equal(stuck, 1);
  s.trip = 5; for (const k in s.load) if (s.load[k].trip === 2) s.load[k].trip = 5;
  E.ship(st, 's2');
  const n = E.noteOf(st, s);
  assert.deepEqual([n.trips, [...new Set(n.rows.map(r => r.trip))]], [2, [1, 2]]);
  assert.equal(n.rows.reduce((a, r) => a + r.count, 0), 1000);           // 便で分けた行の本数を足すと元に戻る
  // 1束だけで重さを超えるものは、空の荷台になら積める
  const b = E.sample('2026-12-25'), t = E.byId(b.sites, 's2');
  finish(b, 's2'); t.truck = 't2'; b.trucks[1].max = 100;
  E.loadTag(b, 's2', '0001-1');
  assert.ok(E.loadState(b, t).kg > 100);
});

const HR = h => h * 3600;

test('配車：おすすめは出荷時刻に合わせて便を作り、同じ車を重ねない', () => {
  const st = E.sample('2026-12-25');
  assert.equal(E.undispatched(st, '2026-12-25').length, 3);
  assert.ok(E.autoRuns(st, '2026-12-25') >= 3);
  assert.equal(E.undispatched(st, '2026-12-25').length, 0);
  assert.equal(E.autoRuns(st, '2026-12-25'), 0);
  const fc = E.forecast(st);
  for (const r of st.runs) {
    const c = E.runCheck(st, r, fc);
    assert.ok(c.kg <= 1 && !c.issues.some(i => ['kg', 'area', 'over', 'clash', 'late'].includes(i.k)), JSON.stringify(c.issues));
  }
  assert.equal(E.runsOf(st, 's1')[0].t, HR(14));
  // 2t車しかなければ何回かに分け、最後の便が出荷時刻に出る
  const b = E.sample('2026-12-25');
  E.removeTruck(b, 't2'); E.removeTruck(b, 't3'); b.trucks[0].len = 7000; b.trucks[0].wid = 2100; b.trucks[0].hgt = 2000;
  E.setSite(b, 's2', { name: '駅前', client: '', date: '2026-12-26', due: HR(16) });
  E.autoRuns(b, '2026-12-26');
  assert.deepEqual(b.runs.map(r => r.t), [HR(12), HR(14), HR(16)]);
  assert.ok(Math.abs(b.runs.reduce((a, r) => a + E.runCheck(b, r).weight, 0) - E.loadOf(b, 's2').kg) < 1e-6);
});

test('配車：入力の誤りを断り、重さ・時間の重なり・遅れを知らせる', () => {
  const st = E.sample('2026-12-25'), d = '2026-12-25', ok = { date: d, t: HR(14), back: HR(16), truck: 't2', sites: ['s1'] };
  for (const bad of [{ sites: [] }, { truck: 'x' }, { t: NaN }, { back: HR(14) }, { back: HR(25) }, { date: '2026-12-24' }, { date: '2026-12-26' }, { sites: ['zz'] }]) assert.throws(() => E.setRun(st, '', { ...ok, ...bad }));
  assert.deepEqual([st.runs.length, st.runSeq], [0, 0]);
  const a = E.setRun(st, '', ok), k = r => E.runCheck(st, r).issues.map(i => i.k);
  const b = E.setRun(st, '', { ...ok, t: HR(15), back: HR(17), sites: ['s2', 's2'] });
  assert.deepEqual(b.sites, ['s2']);
  assert.ok(k(a).includes('clash') && k(b).includes('clash') && k(b).includes('kg'));
  E.setTruck(st, 't2', { n: 2 });
  assert.ok(!k(a).includes('clash'));
  E.setRun(st, a.id, { t: HR(16), back: HR(17) });
  assert.ok(k(E.runsOf(st, 's1')[0]).includes('late'));
  assert.throws(() => E.setTruck(st, 't2', { n: 0 }), /台数/);
  assert.throws(() => E.removeTruck(st, 't2'), /便がある/);
  // 出荷日を変えると便から外れる。空になった便は消える
  E.setSite(st, 's1', { name: 'x', client: '', date: '2026-12-26', due: HR(10) });
  assert.deepEqual(st.runs.map(r => r.sites), [['s2']]);
  E.removeRun(st, b.id);
  assert.equal(st.runs.length, 0);
});

test('配車：相乗りは重さを合わせて数え、積み始めた便は組み替えられない', () => {
  const st = E.sample('2026-12-25'), d = '2026-12-25';
  finish(st, 's1'); finish(st, 's2');
  const r = E.setRun(st, '', { date: d, t: HR(14), back: HR(16), truck: 't2', sites: ['s1', 's2'] }), s1 = E.byId(st.sites, 's1'), s2 = E.byId(st.sites, 's2');
  assert.throws(() => E.loadTag(st, 's1', '0001-1'), /同じ便に載せる/);
  assert.throws(() => E.loadTag(st, 's1', '0002-1'), /積まないで/);
  for (const u of tagsOf(st, 's1')) E.loadTag(st, 's1', u.tag);
  const kg = E.loadState(st, s1).kg;
  assert.ok(Math.abs(E.loadState(st, s2).kg - kg) < 1e-6 && E.loadState(st, s2).own === 0);
  assert.throws(() => E.setRun(st, r.id, { truck: 't3' }), /積み始めている/);
  assert.throws(() => E.setRun(st, r.id, { sites: ['s2'] }), /積み込みを始めている/);
  assert.throws(() => E.removeRun(st, r.id), /積み込みを始めている/);
  assert.equal(st.runs.length, 1);
  E.setRun(st, r.id, { t: HR(13), driver: ' 山田 ' });
  assert.equal(st.runs[0].driver, '山田');
  // 載りきらない分は、便を足すまで積めない
  let full = null;
  for (const u of tagsOf(st, 's2')) if (!full) try { E.loadTag(st, 's2', u.tag); } catch (e) { full = u; assert.match(e.message, /次の便/); }
  assert.ok(full);
  assert.throws(() => E.turnTrip(st, 's2'), /便を足す/);
  assert.throws(() => E.setRun(st, '', { date: d, t: HR(12), back: HR(13), truck: 't3', sites: ['s2'] }), /順番/); // 前に割り込む便
  E.setRun(st, '', { date: d, t: HR(16), back: HR(18), truck: 't3', sites: ['s2'] });
  E.setRun(st, '', { date: d, t: HR(19), back: HR(20), truck: 't3', sites: ['s2'] });
  E.turnTrip(st, 's2');
  assert.equal(E.loadState(st, s2).truck.id, 't3');
  for (const u of tagsOf(st, 's2')) if (!s2.load[u.key]) E.loadTag(st, 's2', u.tag);
  E.ship(st, 's2');
  assert.deepEqual([s2.note.truck, s2.note.trips, E.runsOf(st, 's2').length, st.runs.length], ['4t車、10t車', 2, 2, 2]); // 使わなかった便は消える
  E.ship(st, 's1');
  assert.ok(st.runs.every(x => E.runDone(st, x)));
  assert.throws(() => E.setRun(st, r.id, { t: HR(15) }), /終わった便/);
  assert.throws(() => E.removeRun(st, r.id), /終わっている/);
  E.removeTruck(st, 't2');
});

test('配車：出荷できなかった便は次の日へ持ち越す', () => {
  const st = E.sample('2026-12-25');
  E.autoRuns(st, '2026-12-25');
  const n = st.runs.length;
  E.nextDay(st);
  assert.ok(st.runs.length === n && st.runs.every(r => r.date === '2026-12-26'));
  assert.equal(E.undispatched(st, '2026-12-26').length, 0);
  assert.ok(E.runCheck(st, st.runs[0]).issues.some(i => i.k === 'late'));
});

test('予定：機械を止める予定は見込みと実際の両方に効き、稼働率には入れない', () => {
  const st = E.sample('2026-12-25'), sum = f => Object.values(f).reduce((a, b) => a + (b || 0), 0), before = E.forecast(st);
  E.setEvent(st, '', { title: '来客', date: st.date, a: HR(11), b: HR(15) });
  assert.deepEqual(E.forecast(st), before);
  const e = E.setEvent(st, '', { title: '定期点検', date: st.date, a: HR(11), b: HR(12), target: 'a1' }), segs = [];
  const after = E.forecast(st, segs);
  assert.ok(sum(after) > sum(before));
  assert.ok(segs.length && !segs.some(x => x.m === 'a1' && x.t0 < HR(12) && x.t1 > HR(11)));
  for (const j of st.jobs) if (after[j.id] > st.now) assert.equal(Math.max(...segs.filter(x => x.id === j.id).map(x => x.t1)), after[j.id]);
  const c = E.byId(st.machines, 'a1'), a2 = E.byId(st.machines, 'a2');
  E.advance(st, HR(11) - st.now); const n = () => st.jobs.flatMap(j => j.steps).filter(x => x.machineId === 'a1').reduce((a, x) => a + x.done, 0), was = n();
  E.advance(st, 1800);
  assert.deepEqual([c.status, n(), c.log.at(-1).s], ['hold', was, 'rest']);
  assert.notEqual(a2.status, 'hold');
  E.advance(st, 1900);
  assert.notEqual(c.status, 'hold');
  for (const bad of [{ title: '' }, { a: NaN }, { b: HR(11) }, { target: 'zz' }, { date: '2026-12-24' }]) assert.throws(() => E.setEvent(st, e.id, bad));
  E.setEvent(st, e.id, { target: 'all', date: '2026-12-27' });
  E.nextDay(st);
  assert.deepEqual(st.events.map(x => x.title), ['定期点検']);
  E.removeEvent(st, e.id);
  assert.equal(st.events.length, 0);
});

test('予定：PLC連携では、予定の時間に新しい加工を始めない', () => {
  const run = hold => {
    const st = E.sample('2026-12-25'), day = Date.parse('2026-12-25T00:00:00Z') / 864e5 % 65536;
    for (const m of st.machines) { m.cur = null; m.stop = null; }
    if (hold) E.setEvent(st, '', { title: '点検', date: st.date, a: HR(10), b: HR(12), target: 'a1' });
    const m = Object.fromEntries(st.machines.map(x => [x.id, { work: 0, count: 0, setup: 0, state: 0, alarm: 0 }]));
    const cmds = E.plcApply(st, { sid: st.sid, day, clock: st.now + 10, m });
    return { ids: cmds.filter(c => c.type === 'start').map(c => c.m), status: E.byId(st.machines, 'a1').status };
  };
  assert.ok(run(false).ids.includes('a1'));
  const r = run(true);
  assert.ok(!r.ids.includes('a1') && r.ids.includes('a2') && r.status === 'hold');
});

test('加工する日と機械：指定した日まで始めず、機械を移しても加工は失われない', () => {
  const st = E.sample('2026-12-25'), id = 'j3', j = E.byId(st.jobs, id), q = x => E.byId(st.machines, x).queue;
  assert.deepEqual(E.waysOf(st, j), [['a1'], ['a2'], ['c1', 'b1']]);
  E.setJob(st, id, { day: '2026-12-26', ways: ['a2'] });
  assert.ok(!q('a1').includes(id) && q('a2').filter(x => x === id).length === 1);
  const segs = [], fc = E.forecast(st, segs), s = segs.filter(x => x.id === id);
  assert.ok(s.length && s.every(x => x.m === 'a2' && x.t0 >= E.DAY) && fc[id] > E.DAY);
  // 実際に進めても、その日まで始まらない
  const r = structuredClone(st);
  E.advance(r, E.DAY);
  assert.equal(E.byId(r.jobs, id).steps[0].done, 0);
  assert.equal(E.byId(r.machines, 'a2').status, 'later');
  E.nextDay(r); E.advance(r, HR(8));
  assert.ok(E.byId(r.jobs, id).steps[0].done > 0);
  // 組み直しても、決めた機械から動かない
  E.setJob(st, id, { ways: ['a2'] });
  const p = E.replan(st);
  assert.equal(E.byId((p ? p.state : st).jobs, id).steps[0].machineId, 'a2');
  // 切断機と曲げ機に回す。一番先にする
  E.setJob(st, id, { ways: ['c1', 'b1'], first: true });
  assert.deepEqual([j.steps.map(x => x.machineId), q('c1')[0], q('b1')[0], q('a2').includes(id), j.via], [['c1', 'b1'], id, id, false, 'cut']);
  // 工程の設定を変えても、決めた通し方は残る。使えなくなれば外れる
  const c = E.setProcess(st, { do: 'sec', id: 'a1', value: 31 });
  assert.deepEqual(E.byId(c.jobs, id).steps.map(x => x.machineId), ['c1', 'b1']);
  // おまかせに戻す
  E.setJob(st, id, {});
  assert.deepEqual([j.fixed, j.via, j.day, j.steps.length, ['a1', 'a2'].filter(x => q(x).includes(id)).length, q('c1').includes(id)], [false, '', '', 1, 1, false]);
  const off = E.setProcess((E.setJob(st, id, { ways: ['a2'] }), st), { do: 'on', id: 'a2', value: false }), k = E.byId(off.jobs, id);
  assert.deepEqual([k.fixed, k.steps[0].machineId], [false, 'a1']);
  for (const bad of [{ day: '2026-12-24' }, { day: 'x' }, { day: '2027-03-01' }, { ways: ['b1'] }, { ways: ['zz'] }]) assert.throws(() => E.setJob(st, id, bad));
  assert.throws(() => E.setJob(st, st.machines[0].cur, {}), /もう始めている/);
  // 「先にする」と日の指定は外れる
  E.setJob(st, id, { day: '2026-12-28', ways: ['a2'] });
  E.moveFirst(st, 'a2', id);
  assert.equal(j.day, '');
});

test('分納：終わった加工と始めていない加工を束で分け、番号を保ち、元に戻せる', () => {
  const st = E.sample('2026-12-25'), kg0 = st.jobs.reduce((a, j) => a + E.jobWeight(j), 0), tags = l => l.flatMap(E.bundles).map(u => u.tag).sort();
  const on = id => st.jobs.filter(j => j.siteId === id), all = tags(on('s2')), done = on('s2').find(j => E.jobDone(j) && E.bundleCount(j) > 2), b = E.bundles(done), n0 = st.sites.length;
  const last = b.at(-1), d = E.splitSite(st, 's2', [b[1].key, last.key], { date: E.addDays(st.date, 1), due: 36000 });
  const x = on(d.id)[0];
  assert.deepEqual([E.bundles(x).map(u => u.tag), x.count, E.jobDone(x), E.jobDone(done)], [[b[1].tag, last.tag], b[1].count + last.count, true, true]);
  assert.deepEqual(tags([...on('s2'), ...on(d.id)]), all);
  assert.ok(Math.abs(st.jobs.reduce((a, j) => a + E.jobWeight(j), 0) - kg0) < 1e-6);
  assert.deepEqual([E.siteName(st, E.byId(st.sites, 's2')), E.siteName(st, d)], ['駅前マンション 3階（分納1/2）', '駅前マンション 3階（分納2/2）']);
  assert.throws(() => E.setPer(st, x.id, 1), /分納/);
  assert.throws(() => E.loadTag(st, 's2', last.tag), /積まないで.*分納2\/2/);
  assert.equal(E.loadTag(st, d.id, last.tag).key, x.id + '-' + last.no);
  assert.throws(() => E.splitSite(st, d.id, E.bundles(x).map(u => u.key), { to: 's2' }), /もう積んで/);
  E.unloadTag(st, d.id, x.id + '-' + last.no);
  E.splitSite(st, d.id, E.bundles(x).map(u => u.key), { to: 's2' }); // 全部戻すと、回も束も元どおり
  assert.deepEqual([st.sites.length, tags(on('s2')), done.nos, E.siteName(st, E.byId(st.sites, 's2'))], [n0, all, undefined, '駅前マンション 3階']);
  assert.ok(E.forecast(st));
});
test('分納：要らなくなって0本の加工があっても、全部の束は新しい回に回せない。ほかの回へは移せる', () => {
  const st = E.sample('2026-12-25'), on = id => st.jobs.filter(j => j.siteId === id), keys = id => on(id).flatMap(E.bundles).map(u => u.key), next = { date: E.addDays(st.date, 1), due: 36000 };
  for (let i = 0; i < 600 && !on('s1').every(E.jobDone); i++) E.advance(st, 60);
  const [a, b] = on('s1');
  assert.ok(E.jobDone(a) && E.jobDone(b) && E.bundles(b).length > 1);
  E.revise(st, 's1', { void: { [a.id]: { n: a.count, to: 'scrap' } } }, { why: 'お客様の設計変更', person: '見本' });
  const was = JSON.stringify(st), chg = E.siteCost(st, E.byId(st.sites, 's1')).chg;
  assert.throws(() => E.splitSite(st, 's1', keys('s1'), next), /全部の束を選んでいます/);
  assert.equal(JSON.stringify(st), was);
  const d = E.splitSite(st, 's1', [keys('s1')[0]], next);
  E.splitSite(st, 's1', keys('s1'), { to: d.id }); // 残りも移すと元の回は無くなり、0本の加工にかかった額も付いていく
  assert.deepEqual([E.byId(st.sites, 's1'), on(d.id).length, on('s1').length, st.revs[0].site], [undefined, 2, 0, d.id]);
  assert.ok(chg > 0 && Math.abs(E.siteCost(st, d).chg - chg) < 1);
  E.readBackup(E.makeBackup(st));
  for (const u of on(d.id).flatMap(E.bundles)) E.loadTag(st, d.id, u.tag);
  E.ship(st, d.id);
});
test('分納：元の回の束を全部移しても、バックアップでき、見積の番号が請求書と納期回答書に付く', () => {
  const st = E.sample('2026-12-25'), next = { date: E.addDays(st.date, 1), due: 36000 };
  const q = st.quotes.find(q => q.state === 'open') || E.makeQuote(st, { name: '見本ビル', client: 'k1', date: next.date, due: 30000, items: [] }), s = E.acceptQuote(st, q.id, { date: '2026-12-28', due: 30000 });
  if (st.jobs.filter(j => j.siteId === s.id).length < 2) E.addJob(st, { siteId: s.id, part: '補強', shape: 'I', dia: 13, g: 'SD295', dims: [2000], count: 6 });
  s.sell = { kind: 'sum', v: q.sum };
  const on = id => st.jobs.filter(j => j.siteId === id), keys = l => l.flatMap(E.bundles).map(u => u.key), [a, b] = on(s.id);
  const d = E.splitSite(st, s.id, keys([a]), { date: '2026-12-29', due: 36000 });
  E.revise(st, s.id, { edit: { [b.id]: { ...E.specOf(b), part: '名前だけ' } } }, { why: 'お客様の設計変更', person: '見本', keep: true });
  const old = structuredClone(st.revs);
  E.splitSite(st, s.id, keys(on(s.id)), { to: d.id });
  assert.deepEqual([E.byId(st.sites, s.id), st.revs[0].site], [undefined, d.id]);
  E.readBackup(E.makeBackup(st));
  const c = structuredClone(st); c.revs = old; // 前の版で、無くなった回を指したまま残ったデータも、開けば直る
  assert.equal(E.readBackup(E.makeBackup(c)).st.revs[0].site, d.id);
  const p = E.replyPlan(st, E.groupId(d)); if (p.need) E.okReply(st, E.groupId(d), p.sig);
  assert.equal(E.makeReply(st, E.groupId(d), { sales: '見本A', desk: '見本B' }).quote, q.no);
  Object.assign(d, { shippedAt: 40000, shippedOn: st.date });
  assert.equal(E.makeBill(st, d.client, { sites: [d.id], date: st.date, due: '2027-01-31' }).items[0].quote, q.no);
});
test('分納：始めていない加工は待ち順の後ろに回り、前の回だけ先に出荷できる', () => {
  const st = E.sample('2026-12-25'), site = E.byId(st.sites, 's3'), j = st.jobs.find(x => x.siteId === 's3' && !E.started(st, x) && E.bundleCount(x) > 1), b = E.bundles(j), run = st.jobs.find(x => x.siteId === 's3' && E.started(st, x) && !E.jobDone(x));
  if (E.bundleCount(run) > 1) assert.throws(() => E.splitSite(st, 's3', [E.bundles(run)[0].key], { date: '2099-01-01', due: 0 }), /途中/);
  const tomorrow = E.addDays(st.date, 1), d = E.splitSite(st, 's3', [b[1].key], { date: tomorrow, due: 36000 }), x = st.jobs.at(-1);
  for (const s of x.steps) { const q = E.byId(st.machines, s.machineId).queue; assert.equal(q.at(-1), x.id); assert.ok(q.includes(j.id)); }
  assert.deepEqual([x.count + j.count, x.steps.every(s => s.done === 0)], [260, true]);
  assert.throws(() => E.splitSite(st, 's3', st.jobs.filter(y => y.siteId === 's3').flatMap(E.bundles).map(u => u.key), { date: tomorrow, due: 40000 }), /全部/);
  assert.throws(() => E.splitSite(st, 's3', [b[0].key], { date: tomorrow, due: 36000 }), /同じ日時/);
  for (const y of st.jobs.filter(y => y.siteId === 's3')) for (const s of y.steps) s.done = y.count;
  for (const u of st.jobs.filter(y => y.siteId === 's3').flatMap(E.bundles)) E.loadTag(st, 's3', u.tag);
  E.ship(st, 's3');
  assert.deepEqual([site.note.part.no, site.note.part.bundles], [1, 1]);
  for (const s of x.steps) s.done = x.count;
  E.loadTag(st, d.id, b[1].tag); E.ship(st, d.id);
  assert.deepEqual([d.note.part.no, d.note.part.bundles, E.noteOf(st, d).rows.length], [2, 0, 1]);
});
test('発注書：仕入れ先ごとにまとめ、出した内容は後で変わらない', () => {
  const st = E.sample('2026-12-25');
  E.orderAll(st);
  const [a, b] = E.toIssue(st), p = E.issuePo(st, a.id), q = E.issuePo(st, b.id);
  assert.deepEqual([p.no, q.no, p.items.length + q.items.length, E.toIssue(st).length], ['P20261225-1', 'P20261225-2', st.orders.length, 0]);
  assert.throws(() => E.issuePo(st, a.id), /ありません/);
  const was = JSON.stringify(p), it = p.items[0];
  E.setPrice(st, a.id, it.dia, it.len, 1);
  for (const o of [...st.orders]) E.arrive(st, o.id);
  assert.equal(JSON.stringify(st.pos[0]), was);
  E.order(st, { dia: 10, len: 12000, qty: 1 });
  assert.throws(() => E.issuePo(st, ''), /未定/);
  E.order(st, { dia: it.dia, len: it.len, qty: 2, vendor: a.id });
  assert.deepEqual([E.issuePo(st, a.id).no, st.pos.at(-1).items.length], ['P20261225-3', 1]); // 追加の発注は別の1枚
});
test('発注する本数を多めに変えると、まとめて発注にも効く', () => {
  const st = E.sample('2026-12-25'), r = E.stockRows(st).find(x => x.need > 0);
  E.setAsk(st, r.dia, r.len, r.need + 50);
  for (const bad of [0, 1.5, NaN]) assert.throws(() => E.setAsk(st, r.dia, r.len, bad));
  E.orderAll(st);
  assert.equal(st.orders.find(o => o.dia === r.dia && o.len === r.len).qty, r.need + 50);
  assert.deepEqual([st.ask, E.stockRows(st).filter(x => x.need > 0).length], [{}, 0]);
});
test('原価：材料・機械と人・運賃を足し、出荷した後は単価を変えても動かない', () => {
  const st = E.sample('2026-12-25'), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, a + ' ' + b);
  // 材料費は、使った長さから端材に戻した長さを引いた分
  const j = st.jobs.find(x => x.part === 'スラブ筋'), c = E.jobCost(st, j), t = j.issued.reduce((a, u) => a + u.len * u.bars, 0) - j.offcuts.reduce((a, u) => a + u.len * u.qty, 0);
  near(c.mat, t / 1e6 * E.WEIGHT[13] * 108000);
  near(c.work, (300 + 300 * 12) * 4000 / 3600);
  assert.ok(Math.abs(c.real - c.work) < 15); // 標準どおりに動いた。時計の刻みの分だけずれる
  const s2 = E.byId(st.sites, 's2'), a = E.siteCost(st, s2);
  near(a.plan, a.mat + a.work + a.fare);
  assert.deepEqual([a.fare, a.done, a.miss], [30000, false, []]);
  // 遅い担当者なら、見込みは変わらず実際だけ増える
  const slow = E.sample('2026-12-25'), k = slow.jobs.find(x => x.part === '梁 あばら筋');
  E.setSkill(slow, '佐藤', 'a1', { k: 2 });
  E.advance(slow, 5400);
  const w = E.jobCost(slow, k);
  assert.ok(E.jobDone(k) && w.real > w.work * 1.1);
  // 相乗りは重さで分け、合わせて1便分
  E.setRun(st, '', { date: st.date, t: 50000, back: 57200, truck: 't3', driver: '', sites: ['s1', 's2'] });
  near(E.siteCost(st, E.byId(st.sites, 's1')).fare + E.siteCost(st, s2).fare, 30000);
  // 分納で分けても、材料と機械の合計は同じ
  const sum = () => st.jobs.reduce((x, y) => { const q = E.jobCost(st, y); return x + q.mat + q.work + q.real; }, 0), was = sum(), big = st.jobs.find(x => x.part === '梁 主筋');
  const d = E.splitSite(st, 's2', [E.bundles(big)[0].key], { date: '2026-12-26', due: 36000 });
  near(sum(), was);
  E.splitSite(st, d.id, st.jobs.filter(x => x.siteId === d.id).flatMap(E.bundles).map(u => u.key), { to: 's2' });
  near(sum(), was);
  // 出荷した時の額で固定
  for (const y of st.jobs.filter(x => x.siteId === 's2')) for (const s of y.steps) s.done = y.count;
  for (const u of tagsOf(st, 's2')) E.loadTag(st, 's2', u.tag);
  E.ship(st, 's2');
  const end = E.siteCost(st, s2).plan, st2 = E.setProcess(st, { do: 'rate', id: 'a1', value: 9999 });
  assert.equal(E.siteCost(st2, E.byId(st2.sites, 's2')).plan, end);
  // 未登録は0円で計算して知らせる
  const st3 = E.setProcess(st, { do: 'rate', id: 'c1', value: NaN });
  assert.ok(E.siteCost(st3, E.byId(st3.sites, 's3')).miss.includes('切断機'));
  assert.throws(() => E.setProcess(st, { do: 'rate', id: 'c1', value: -1 }));
});
test('粗利：出荷先の単価と現場だけの売値。分納の一式は重さで分け、出荷後は出荷先の単価を変えても動かない', () => {
  const st = E.sample('2026-12-25'), s = E.byId(st.sites, 's2'), kg = () => tagsOf(st, 's2').reduce((a, u) => a + u.kg, 0);
  let g = E.grossOf(st, s);
  assert.deepEqual([g.sell, g.gross], [Math.round(170000 * Math.round(kg() * 10) / 10000), Math.round(170000 * Math.round(kg() * 10) / 10000) - Math.round(E.siteCost(st, s).plan)]);
  E.setParty(st, 'clients', s.client, { price: null });
  assert.deepEqual([E.grossOf(st, s).sell, E.grossOf(st, s).gross], [null, null]);
  E.setSell(st, 's2', { kind: 'sum', v: 600000 });
  assert.equal(E.sellOf(st, s), 600000);
  const d = E.splitSite(st, 's2', [E.bundles(st.jobs.find(x => x.part === '梁 主筋'))[0].key], { date: '2026-12-26', due: 36000 });
  assert.ok(E.sellOf(st, d) > 0 && Math.abs(E.sellOf(st, d) + E.sellOf(st, s) - 600000) <= 1);
  E.setSell(st, d.id, null); // どの回から変えても、全部の回に効く
  assert.deepEqual([s.sell, E.sellOf(st, d)], [null, null]);
  E.setParty(st, 'clients', s.client, { price: 200000 });
  for (const y of st.jobs.filter(x => x.siteId === 's2')) for (const p of y.steps) p.done = y.count;
  for (const u of tagsOf(st, 's2')) E.loadTag(st, 's2', u.tag);
  E.ship(st, 's2');
  const was = E.sellOf(st, s);
  E.setParty(st, 'clients', s.client, { price: 1 });
  assert.deepEqual([E.sellOf(st, s), E.grossOf(st, d).gross < 0], [was, true]);
  for (const v of [0, -1, 1.5, NaN]) assert.throws(() => E.setSell(st, 's2', { kind: 'ton', v }));
  assert.throws(() => E.setParty(st, 'clients', s.client, { price: 0 }), /売値/);
});
test('請求書：出荷先ごとにまとめ、税は1枚に1回だけ切り捨て、二重に請求しない', () => {
  const st = E.sample('2026-12-25'), go = id => {
    for (const y of st.jobs.filter(x => x.siteId === id)) for (const p of y.steps) p.done = y.count;
    for (const u of tagsOf(st, id)) E.loadTag(st, id, u.tag);
    E.ship(st, id);
  };
  const o = { sites: ['s1', 's3'], date: '2026-12-31', due: '2027-01-31' };
  assert.throws(() => E.makeBill(st, 'k1', o), /選んで/); // まだ出荷していない
  go('s1'); go('s3');
  assert.throws(() => E.makeBill(st, 'k2', o), /選んで/); // 別の会社の分
  assert.throws(() => E.makeBill(st, 'k1', { ...o, date: '2026-12-24' }), /請求日/);
  assert.throws(() => E.makeBill(st, 'k1', { ...o, due: '2026-12-30' }), /支払期限/);
  assert.throws(() => E.makeBill(st, 'k1', { ...o, date: '2026-02-31' }), /請求日/);
  E.setSell(st, 's3', { kind: 'sum', v: 333333 });
  const b = E.makeBill(st, 'k1', o), s1 = E.byId(st.sites, 's1');
  assert.deepEqual([b.no, b.items.length, b.items[1].price, b.items[1].yen], ['S20261231-1', 2, null, 333333]);
  assert.equal(b.items[0].yen, Math.round(b.items[0].kg * b.items[0].price / 1000));
  assert.deepEqual([b.sum, b.tax, b.total], [b.items[0].yen + 333333, Math.floor(b.sum / 10), b.sum + b.tax]);
  assert.equal(E.unbilled(st).length, 0);
  assert.throws(() => E.makeBill(st, 'k1', o), /選んで/);
  assert.throws(() => E.setSell(st, 's1', null), /取り消して/);
  assert.throws(() => E.cancelBill(st, b.no), /理由/);
  E.cancelBill(st, b.no, '金額のまちがい');
  assert.deepEqual([b.off, b.offOn, b.why], [true, '2026-12-25', '金額のまちがい']);
  assert.throws(() => E.cancelBill(st, b.no, 'その他'), /もう取り消し/);
  assert.equal(E.unbilled(st).length, 2);
  const b2 = E.makeBill(st, 'k1', { ...o, sites: ['s1'] });
  assert.deepEqual([b2.no, b2.re], ['S20261231-2', [b.no]]);
  assert.throws(() => E.cancelBill(st, b2.no, 'その他'), /ひとこと/);
  E.cancelBill(st, b2.no, 'その他', ' 先方の<指示> ');
  assert.equal(b2.why, 'その他（先方の<指示>）');
  assert.deepEqual(E.makeBill(st, 'k1', { ...o, sites: ['s1'] }).re, [b2.no]); // 直前の番号だけ
  // 分納の一式は、先に請求した分を除いた残りになり、合計がずれない
  const s2 = E.byId(st.sites, 's2');
  E.setSell(st, 's2', { kind: 'sum', v: 100001 });
  const d = E.splitSite(st, 's2', [E.bundles(st.jobs.find(x => x.part === '梁 主筋'))[0].key], { date: '2026-12-26', due: 36000 });
  go('s2');
  const c = E.makeBill(st, 'k2', { ...o, sites: ['s2'] });
  assert.equal(c.sum + E.sellOf(st, d), 100001);
  assert.equal(E.sellOf(st, s2), c.sum);
  assert.deepEqual([E.monthEnd('2026-12-25', 0), E.monthEnd('2026-12-25', 1), E.monthEnd('2027-01-31', 1)], ['2026-12-31', '2027-01-31', '2027-02-28']);
  E.setOwn(st, { reg: 'ｔ1234567890123' });
  assert.equal(st.own.reg, 'T1234567890123');
  assert.throws(() => E.setOwn(st, { reg: 'T123' }), /13/);
});
test('バックアップ：保存したものがそのまま戻り、壊れたものや作り変えたものは断る', () => {
  const st = E.sample('2026-12-25');
  E.setParty(st, 'clients', 'k1', { name: '見本<b>"建設"' }); // 人が入れる欄には記号が入ることがある
  E.setRun(st, '', { date: st.date, t: 50000, back: 57200, truck: 't3', driver: '<鈴木>', sites: ['s1', 's2'] });
  const t = E.makeBackup(st, '2026-12-25 10:00'), b = E.readBackup(t), same = structuredClone(st);
  same.sid = b.st.sid;
  assert.deepEqual(b.st, same);
  assert.equal(b.at, '2026-12-25 10:00');
  E.advance(b.st, 3600); // 戻したデータで続きが動く
  for (const x of ['', '{}', 'null', t.slice(0, 500), JSON.stringify({ app: 'efu-board', state: { v: 1 } })]) assert.throws(() => E.readBackup(x), /バックアップ/);
  const broken = f => { const o = JSON.parse(t); f(o.state); assert.throws(() => E.readBackup(JSON.stringify(o)), /壊れて/); };
  broken(s => { s.clients[0].id = '"><img src=x onerror=alert(1)>'; });
  broken(s => { s.jobs[0].len = '<img>'; });
  broken(s => { s.jobs[0].siteId = 's99'; });
  broken(s => { s.orders = [{ id: 'o1', vendor: '"><b>', dia: 13, len: 6000, qty: 1 }]; });
  broken(s => { delete s.jobs; });
});
test('加工した時間帯の記録：止まった時間を含まず、見込みの計算では増えない', () => {
  const st = E.sample('2026-12-25'), n = JSON.stringify(st.trace);
  E.forecast(st, []);
  assert.equal(JSON.stringify(st.trace), n);
  for (const m of st.machines) {
    const l = st.trace.filter(x => x.m === m.id);
    assert.ok(l.every((x, i) => x.t1 > x.t0 && (!i || l[i - 1].t1 <= x.t0)), m.name); // 重ならない
    assert.equal(l.reduce((a, x) => a + x.t1 - x.t0, 0), m.log.filter(x => x.s === 'run' || x.s === 'setup').reduce((a, x) => a + x.t1 - x.t0, 0));
    for (const x of l) assert.ok(E.stepOf(E.byId(st.jobs, x.id), m));
  }
  E.nextDay(st, '2027-03-31');
  assert.equal(st.trace.length, 0);
});
test('カレンダー：日本時間をUTCに直し、記号を逃がし、1行75バイト以内にする', () => {
  const st = E.sample('2026-12-25'), now = new Date('2026-12-25T01:00:00Z');
  E.setRun(st, '', { date: st.date, t: 50400, back: 57600, truck: 't3', driver: '鈴木', sites: ['s1', 's2'] });
  E.setEvent(st, '', { title: '点検; 1号, 2号', date: '2026-12-28', a: 32400, b: 36000, target: 'a1' });
  E.order(st, { dia: 13, g: 'SD295', len: 6000, qty: 10, vendor: 'v3' });
  const x = E.makeIcs(st, ['ship', 'event', 'arrive'], now), un = x.text.replace(/\r\n /g, '');
  assert.equal(x.n, 4); // 相乗り1便、配車していない現場1、点検1、到着1
  assert.equal((x.text.match(/BEGIN:VEVENT/g) || []).length, 4);
  assert.ok(un.includes('DTSTART:20261225T050000Z\r\nDTEND:20261225T070000Z')); // 14時〜16時
  assert.ok(un.includes('SUMMARY:点検\\; 1号\\, 2号'));
  assert.ok(un.includes('DTSTART:20261228T000000Z'));
  assert.ok(/DTSTART;VALUE=DATE:\d{8}\r\n/.test(un));
  assert.ok(x.text.split('\r\n').every(l => Buffer.byteLength(l) <= 75));
  const uid = t => t.match(/UID:.*/g).join();
  assert.equal(uid(E.makeIcs(st, ['ship', 'event', 'arrive'], new Date(+now + 6e5)).text), uid(x.text));
  assert.ok(E.makeIcs(st, ['work'], now).n > 0);
  assert.throws(() => E.makeIcs(st, [], now), /予定がありません/);
});
test('発注点を変えると、発注する本数が変わる', () => {
  const st = E.sample('2026-12-25'), r = E.stockRows(st).find(r => !r.off && !r.short && !r.ordered && r.free > 0), need = () => E.stockRows(st).find(x => x.dia === r.dia && x.len === r.len).need;
  E.setMin(st, r.dia, r.len, r.free + 7);
  assert.equal(need(), 7);
  E.setMin(st, r.dia, r.len, 0);
  assert.equal(need(), 0);
  for (const n of [-1, 1.5, NaN, 100000]) assert.throws(() => E.setMin(st, r.dia, r.len, n), /発注点/);
});
test('週の表で動かす：順番、日、機械', () => {
  const st = E.sample('2026-12-25'), segs = [];
  E.forecast(st, segs);
  const free = st.machines.flatMap(m => m.queue.filter(id => m.kind === 'auto' && !E.started(st, E.byId(st.jobs, id)) && segs.some(x => x.id === id)).map(id => ({ m, id })));
  const m = free.find(x => free.filter(y => y.m === x.m).length > 1).m, [a, b] = free.filter(x => x.m === m).map(x => x.id), t0 = segs.find(x => x.id === a).t0;
  let c = structuredClone(st);
  E.dropJob(c, b, { from: m.id, mid: m.id, day: '', at: t0 - 60 }); // 前の加工より上に置く
  const q = E.byId(c.machines, m.id).queue;
  assert.ok(q.indexOf(b) < q.indexOf(a));
  assert.deepEqual([...q].sort(), [...m.queue].sort());
  E.dropJob(c, a, { from: m.id, mid: m.id, day: '2026-12-28', at: 3 * E.DAY + 36000 });
  assert.equal(E.byId(c.jobs, a).day, '2026-12-28');
  assert.equal(!!E.byId(c.jobs, a).fixed, !!E.byId(st.jobs, a).fixed); // 日だけ動かしたときは、機械を固定しない
  E.dropJob(c, a, { from: m.id, mid: m.id, day: '2026-12-25', at: 0 });
  assert.equal(E.byId(c.jobs, a).day, '');
  const other = E.waysOf(st, E.byId(st.jobs, a)).find(w => !w.includes(m.id));
  c = structuredClone(st);
  E.dropJob(c, a, { from: m.id, mid: other[0], day: '', at: 0 });
  assert.ok(E.byId(c.jobs, a).steps.some(s => s.machineId === other[0]) && !E.byId(c.machines, m.id).queue.includes(a));
  assert.throws(() => E.dropJob(structuredClone(st), m.cur, { from: m.id, mid: m.id, day: '2026-12-28', at: 0 }), /始めている/);
});
// 予定表の相手役。決まった形の呼び出しだけに答える
function fakeGraph() {
  const S = { cals: [{ id: 'own', name: '予定表' }], ev: {}, seq: 0 };
  S.call = async (method, url, body) => {
    const p = decodeURIComponent(url.replace(/^https:..graph.microsoft.com.v1.0/, '')), nf = () => { throw Object.assign(new Error('x'), { status: 404 }); }, m = /^\/me\/calendars\/([^/]+)\/events/.exec(p), id = /^\/me\/events\/(.+)$/.exec(p)?.[1];
    if (m) {
      if (!S.cals.some(c => c.id === m[1])) nf();
      if (method === 'POST') { const e = { ...body, id: 'e/' + ++S.seq, cal: m[1] }; S.ev[e.id] = e; return e; }
      const l = Object.values(S.ev).filter(e => e.cal === m[1]), i = +(/skip=(\d+)/.exec(p)?.[1] || 0);
      return { value: l.slice(i, i + 2), ...(i + 2 < l.length ? { '@odata.nextLink': `https://graph.microsoft.com/v1.0/me/calendars/${m[1]}/events?skip=${i + 2}` } : {}) };
    }
    if (id) { if (!S.ev[id]) nf(); if (method === 'DELETE') { delete S.ev[id]; return null; } return Object.assign(S.ev[id], body); }
    if (method === 'POST') { const c = { id: 'c' + ++S.seq, name: body.name }; S.cals.push(c); return c; }
    return { value: S.cals };
  };
  return S;
}
test('Teamsの予定表：変わった分だけ直し、自分が入れた予定だけを消す', async () => {
  const T = require('./teams.js'), G = fakeGraph(), ev = (uid, d = '2026-12-25', title = uid) => ({ uid, title, desc: '', start: d + 'T10:00:00', end: d + 'T11:00:00', all: false });
  let r = await T.sync(G.call, ['a', 'b', 'c', 'd', 'e'].map(x => ev(x)), { cal: '', h: {} }, '2026-12-25');
  assert.deepEqual(r.n, { add: 5, change: 0, remove: 0 });
  assert.equal(G.cals.length, 2);
  assert.ok(Object.values(G.ev).every(e => e.cal !== 'own' && !e.attendees && !e.isReminderOn));
  G.ev.hand = { id: 'hand', cal: r.memo.cal, subject: '人が入れた予定', start: { dateTime: '2026-12-26T09:00:00' } };
  r = await T.sync(G.call, [ev('a'), ev('b', '2026-12-25', '変えた'), ev('c'), ev('d')], r.memo, '2026-12-25');
  assert.deepEqual(r.n, { add: 0, change: 1, remove: 1 });
  assert.ok(G.ev.hand);
  // 覚えが消えても、二重に入れない
  r = await T.sync(G.call, [ev('a'), ev('b'), ev('c'), ev('d')], { cal: '', h: {} }, '2026-12-25');
  assert.deepEqual(r.n, { add: 0, change: 4, remove: 0 });
  // 過ぎた日の予定は残す
  r = await T.sync(G.call, [], r.memo, '2026-12-26');
  assert.equal(r.n.remove, 0);
  // 予定表ごと消されたら、作り直す
  G.cals.pop();
  r = await T.sync(G.call, [ev('z', '2026-12-26')], r.memo, '2026-12-26');
  assert.equal(r.n.add, 1);
  assert.equal(G.cals.length, 2);
});
test('Teamsの予定表：混んでいるときは待ち、知らない宛先には鍵を送らない', async () => {
  const T = require('./teams.js'), waits = [];
  let n = 0;
  const call = T.graph(async () => (n++ ? { ok: true, status: 200, json: async () => ({ value: [] }) } : { ok: false, status: 429, headers: { get: () => '3' } }), 'x', async ms => waits.push(ms));
  await call('GET', '/me/calendars');
  assert.deepEqual(waits, [3000]);
  await assert.rejects(call('GET', 'https://example.com/v1.0/x'), /知らない宛先/);
  await assert.rejects(T.token(async () => ({ ok: false, status: 400, json: async () => ({ error_description: 'AADSTS700082: expired' }) }), { tenant: 't', client: 'c', refresh: 'r' }), e => e.login && e.aad === 'AADSTS700082');
  // RFC 7636 の付録Bの例
  assert.equal(await T.challenge('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});
test('カレンダーの予定：出荷が済んでも、Teamsには出荷済みとして残す', () => {
  const st = E.sample('2026-12-25'), s = st.sites.find(x => !x.shippedAt && st.jobs.some(j => j.siteId === x.id)), n = E.planEvents(st, ['ship']).length;
  s.shippedAt = 50000; s.shippedOn = st.date;
  assert.equal(E.planEvents(st, ['ship']).length, n - 1);
  const x = E.planEvents(st, ['ship'], true);
  assert.equal(x.length, n);
  assert.ok(x.some(e => e.title.startsWith('出荷済み')));
});
test('1種類だけ発注する', () => {
  const st = E.sample('2026-12-25'), r = E.stockRows(st).find(x => x.need > 3), v = E.offerFor(st, r.dia, r.len);
  const o = E.order(st, { dia: r.dia, len: r.len, qty: r.need - 3, vendor: v.id }), now = E.stockRows(st).find(x => x.dia === r.dia && x.len === r.len);
  assert.deepEqual([st.orders.length, o.price, now.need, now.ordered], [1, v.price, 3, r.need - 3]);
  E.order(st, { dia: 10, len: 12000, qty: 5 }); // 仕入れ先が未定でも、在庫にない材料でも発注できる
  E.arrive(st, st.orders.at(-1).id);
  assert.equal(st.stock.find(s => s.dia === 10 && s.len === 12000).qty, 5);
  for (const bad of [{ qty: 0 }, { qty: 1.5 }, { dia: 11 }, { vendor: 'zz' }]) assert.throws(() => E.order(st, { dia: r.dia, len: r.len, qty: 1, ...bad }));
});

test('鋼種：違う鋼種の材料は使わず、在庫・発注・単価も分ける', () => {
  const st = E.sample('2026-12-25'), qty = g => E.stockRows(st).find(r => r.dia === 25 && r.len === 6000 && r.g === g);
  const was = qty('SD345'), t = E.stockRows(st).length;
  const j = E.addJob(st, { siteId: 's3', part: '柱 主筋', shape: 'I', dia: 25, g: 'SD390', dims: [5000], count: 100 });
  // SD345 が余っていても、SD390 の30本しか使わず、残りは不足になる
  assert.deepEqual(E.shortages(st).filter(x => x.jobId === j.id).map(x => [x.g, x.len, x.bars]), [['SD390', 6000, 70]]);
  assert.deepEqual([qty('SD390').use, qty('SD390').short, qty('SD345').use, E.stockRows(st).length], [30, 70, was.use, t]);
  const need = qty('SD390').need, a = qty('SD345').qty;
  E.orderAll(st);
  const o = st.orders.find(x => x.g === 'SD390');
  assert.deepEqual([o.dia, o.len, o.qty, o.price], [25, 6000, need, 114000]);
  E.arrive(st, o.id);
  assert.deepEqual([qty('SD390').qty, qty('SD345').qty], [30 + need, a]);
  assert.equal(st.moves.at(-1).g, 'SD390');
  assert.throws(() => E.takeOut(st, 25, 6000, 1, '返品', undefined, 'SD490'), /在庫は0本/);
  E.addOffcut(st, 25, 6000, 2, '端材', undefined, 'SD490');
  assert.deepEqual([qty('SD490').qty, qty('SD345').qty], [2, a]);
  // 取り出しと端材も同じ鋼種のまま
  E.byId(st.machines, 'c1').queue = [j.id]; E.byId(st.machines, 'c1').cur = null;
  E.advance(st, 3600 * 2);
  assert.ok(j.issued && j.from.every(x => x.len === 6000));
  assert.equal(st.moves.filter(x => x.why === '柱 主筋' && x.dia === 25).every(x => x.g === 'SD390'), true);
});

test('鋼種：曲げの大きさが切断長に反映され、SD490のフープは断る', () => {
  assert.equal(E.cutLength('U', 25, [1000, 1000, 1000], 'SD345'), E.cutLength('U', 25, [1000, 1000, 1000]));
  assert.ok(E.cutLength('U', 25, [1000, 1000, 1000], 'SD390') < E.cutLength('U', 25, [1000, 1000, 1000], 'SD345'));
  const s = { shape: 'H', dia: 13, dims: [400, 400], count: 1 };
  assert.equal(E.checkSpec({ ...s, g: 'SD390' }), '');
  assert.match(E.checkSpec({ ...s, g: 'SD490' }), /曲げ試験/);
  assert.match(E.checkSpec({ ...s, g: 'SS400' }), /鋼種/);
});

test('鋼種：加工帳の径の欄から読み、書かれていなければ知らせる', () => {
  const p = d => E.parseList('A,15:00,x,まっすぐ,' + d + ',900,5');
  for (const d of ['D22 SD390', 'SD390 D22', 'D22（SD390）', 'Ｄ２２ ＳＤ３９０', 'SD390-D22']) assert.deepEqual([p(d).rows[0]?.dia, p(d).rows[0]?.g, p(d).rows[0]?.noG], [22, 'SD390', false], d);
  assert.equal(p('D13 SD295A').rows[0].g, 'SD295');
  assert.deepEqual([p('D22').rows[0].g, p('D22').rows[0].noG], ['SD345', true]);
  for (const d of ['D22 SD999', 'D22 SR235', 'SD345 D22 SD390']) assert.match(p(d).errors[0], /鋼種/, d);
  assert.match(p('D12').errors[0], /太さは/);
});

test('鋼種を足す前の保存データは、ふだんの鋼種として引き継ぐ', () => {
  const st = E.sample('2026-12-25');
  st.stock = st.stock.filter(s => s.g !== 'SD390');
  for (const v of st.vendors) v.items = v.items.filter(x => x.g !== 'SD390');
  const want = E.stockRows(st), len = st.jobs.map(j => j.len);
  st.buy = { '13-6000': 'v4' }; st.ask = { '19-5500': 99 };
  for (const x of [...st.stock, ...st.orders, ...st.jobs, ...st.moves, ...st.vendors.flatMap(v => v.items)]) delete x.g;
  E.upgrade(st); E.upgrade(st);
  assert.deepEqual(E.stockRows(st), want);
  assert.deepEqual(st.jobs.map(j => j.len), len);
  assert.deepEqual([st.buy, st.ask], [{ '13-6000-SD295': 'v4' }, { '19-5500-SD345': 99 }]);
  assert.equal(st.moves[0].g, undefined);                                  // 過去の記録は書き換えない
  assert.equal(E.readBackup(E.makeBackup(st, 'x')).st.jobs[0].g, 'SD295');
  st.jobs[0].g = 'SD999';
  assert.throws(() => E.readBackup(E.makeBackup(st, 'x')), /壊れている/);
});

test('体験の流れ：見本の3つの問題は、画面の案内の順に押すと必ず解決する', () => {
  let st = E.sample('2026-12-25');
  const short = () => E.stockRows(st).filter(r => r.short);
  assert.ok(E.byId(st.machines, 'b1').stop);
  assert.equal(short().length, 1);
  assert.ok(E.lateness(st).late > 0);
  E.resume(st, 'b1');
  const r = short()[0];
  E.orderAll(st);
  assert.equal(short().some(x => x.short > x.ordered), false);
  E.arrive(st, st.orders.find(o => o.dia === r.dia && o.len === r.len && o.g === r.g).id);
  assert.equal(short().length, 0);
  assert.ok(E.lateness(st).late > 0);                       // 順番を組み直す理由が残っている
  st = E.replan(st).state;
  assert.equal(E.lateness(st).late, 0);
});

test('曲げの形：増やした6つの切断長が、手計算と合う', () => {
  // D13 SD295：内半径19.5、角から曲げ始めまで32.5、中心の半径26
  assert.equal(E.cutLength('Z', 13, [500, 300, 500]), E.cutLength('U', 13, [500, 300, 500]));
  assert.equal(E.cutLength('M', 13, [100, 200, 300]), 810);   // 900 − 4×(65−40.84)＝803.4
  assert.equal(E.cutLength('V', 13, [1000, 500]), 1500);      // 1500 − 26.92 ＋ 20.42＝1493.5
  assert.equal(E.cutLength('K', 13, [2000]), 2110);           // 2000 − 32.5 ＋ 81.68 ＋ 52＝2101.2
  assert.equal(E.cutLength('W', 13, [2000]), 2210);           // 2202.4
  assert.equal(E.cutLength('C', 13, [600]), 820);             // 600 ＋ 2×(61.26−32.5＋78)＝813.5
});

test('曲げの形：どれも登録から印刷・トラック・バックアップまで通り、角度の大きい形はSD490を断る', () => {
  const st = E.sample('2026-12-25'), M = require('./plc/map.js');
  for (const [k, v] of Object.entries(E.SHAPES)) {
    const dims = v.dims.map(() => 600), s = { shape: k, dia: 13, g: 'SD295', dims, count: 20, siteId: 's3', part: 'x' };
    assert.equal(E.checkSpec(s), '', k);
    const j = E.addJob(st, s);
    assert.equal(E.bundles(j).reduce((a, b) => a + b.count, 0), 20);
    assert.ok(M.SHAPE[k] > 0, k);
    assert.equal(E.parseList(`A,15:00,x,${v.name},D13 SD295,${dims.join('×')},5`).rows[0]?.shape, k, v.name);
    assert.equal(/曲げ試験/.test(E.checkSpec({ ...s, g: 'SD490' })), 'KWCH'.includes(k), k);
  }
  assert.equal(new Set(Object.values(M.SHAPE)).size, Object.keys(E.SHAPES).length);
  const load = E.haul(E.loadOf(st, 's3'), st.trucks[0]);
  assert.ok(load.area > 0 && load.kg > 0);
  assert.equal(E.readBackup(E.makeBackup(st)).st.jobs.length, st.jobs.length);
});

test('曲げの形：前の保存データにも、増えた形の通し方が入る', () => {
  const st = E.sample('2026-12-25');
  st.proc.auto = { I: 0, L: 13, U: 16, H: 0 };
  E.upgrade(st);
  assert.deepEqual([st.proc.auto.L, st.proc.auto.H, st.proc.auto.Z, st.proc.auto.C], [13, 0, 16, 16]);
});

test('体験の続き：配車→時計を進める→積み込み→出荷まで、遅れずに終わる', () => {
  let st = E.sample('2026-12-25');
  E.resume(st, 'b1');
  const r = E.stockRows(st).find(x => x.short);
  E.orderAll(st);
  E.arrive(st, st.orders.find(o => o.dia === r.dia && o.len === r.len && o.g === r.g).id);
  st = E.replan(st).state;
  const s = E.byId(st.sites, 's1');
  assert.equal(s, [...st.sites].sort((a, b) => E.dueAt(st, a) - E.dueAt(st, b))[0]); // 画面は s1 を一番早い出荷として案内する
  E.autoRuns(st, st.date);
  assert.equal(E.runsOf(st, 's1').length, 1);
  for (let i = 0; i < 1440 && !st.jobs.every(j => j.siteId !== 's1' || E.jobDone(j)); i++) E.advance(st, 60);
  assert.ok(st.now <= s.due);
  assert.equal(E.lateness(st).late, 0);
  const l = E.loadState(st, s);
  assert.ok(l.units.length <= 5);       // 体験で押す回数を増やしすぎない
  for (const u of l.units) E.loadTag(st, 's1', u.tag);
  E.ship(st, 's1');
  assert.ok(s.shippedAt <= s.due && s.note.no);
});

test('見込みの計算は、まとめて進めても1刻みずつと同じ結果になる', () => {
  const st = E.sample('2026-12-25'), D = [10, 13, 16, 19, 22, 25];
  E.resume(st, 'b1');
  for (let i = 0; i < 60; i++) {
    const s = E.siteFor(st, '現場' + (i >> 3), (13 + i % 5) * 3600, E.addDays('2026-12-25', i >> 4));
    E.addJob(st, { siteId: s.id, part: 'p' + i, shape: i % 2 ? 'L' : 'I', dia: D[i % 6], dims: i % 2 ? [1500 + i * 10, 400] : [3000 + i * 50], count: 20 + i });
  }
  E.setEvent(st, '', { title: '点検', date: '2026-12-25', a: 14 * 3600 + 420, b: 15 * 3600, target: 'all' });
  const same = () => {
    const a = [], b = [];
    assert.deepStrictEqual(E.forecast(st, a), E.forecast(st, b, true));
    assert.deepStrictEqual(a, b);
  };
  same();                                                    // 材料が足りないとき
  E.orderAll(st);
  for (const o of [...st.orders]) E.arrive(st, o.id);
  same();                                                    // 材料がそろったとき
  E.advance(st, 5000);
  same();                                                    // 加工の途中
});

// ---- 見積 ----
const Q0 = { name: '市民ホール 改修', client: 'k1', date: '2026-12-28', due: 16 * 3600, until: '2027-01-24', sell: null, items: [{ part: '柱 帯筋', shape: 'H', dia: 10, g: 'SD295', dims: [450, 450], count: 80 }, { part: 'ベース筋', shape: 'U', dia: 13, g: 'SD295', dims: [250, 1500, 250], count: 60 }] };

test('見積：金額を写して残し、受注にすると同じ金額が売値になる', () => {
  const st = E.sample('2026-12-25'), n = st.quotes.length, jobs = st.jobs.length;
  const q = E.makeQuote(st, Q0);
  assert.match(q.no, /^Q20261225-\d+$/);
  assert.deepEqual([st.quotes.length, st.jobs.length, q.state, q.to], [n + 1, jobs, 'open', '見本建設']); // 見積だけでは加工を始めない
  assert.deepEqual(q.sell, { kind: 'ton', v: 180000 });
  assert.equal(q.sum, Math.round(q.kg * 180));
  assert.deepEqual([q.tax, q.total], [Math.floor(q.sum / 10), q.sum + q.tax]);
  // 後で単価を変えても、出した見積は動かない
  E.setParty(st, 'clients', 'k1', { price: 999999 });
  const s = E.acceptQuote(st, q.id);
  assert.equal(st.jobs.length, jobs + 2);
  assert.deepEqual([s.name, s.client, s.date, s.due, E.sellOf(st, s)], [Q0.name, 'k1', Q0.date, Q0.due, q.sum]);
  assert.deepEqual([q.state, q.site], ['won', s.id]);
  assert.throws(() => E.acceptQuote(st, q.id), /受注/); // 二重に登録しない
  // 一式の金額もそのまま渡る。同じ名前と日時の現場があっても混ぜない
  const q2 = E.makeQuote(st, { ...Q0, sell: { kind: 'sum', v: 123457 } }), s2 = E.acceptQuote(st, q2.id, { date: '2026-12-29', due: 36000 });
  assert.notEqual(s2.id, s.id);
  assert.deepEqual([q2.sum, E.sellOf(st, s2), s2.date, s2.due], [123457, 123457, '2026-12-29', 36000]);
});

test('見積：足りない入力は理由を出して断る', () => {
  const st = E.sample('2026-12-25'), bad = (ch, re) => assert.throws(() => E.makeQuote(st, { ...Q0, ...ch }), re);
  bad({ name: ' ' }, /現場/); bad({ client: '' }, /出荷先/); bad({ date: '2026-12-24' }, /出荷日/); bad({ due: NaN }, /時刻/);
  bad({ until: '2026-12-24' }, /有効期限/); bad({ items: [] }, /加工/); bad({ sell: { kind: 'sum', v: 0 } }, /1円以上/);
  bad({ items: [{ ...Q0.items[0], count: 0 }] }, /本数/);
  E.setParty(st, 'clients', 'k1', { price: null });
  bad({}, /売値/);
});

test('見積：失注にして戻せる。見積中の出荷先は消せない', () => {
  const st = E.sample('2026-12-25'), k = E.addParty(st, 'clients', '見本ハウス').id, q = E.makeQuote(st, { ...Q0, client: k, sell: { kind: 'ton', v: 150000 } });
  assert.throws(() => E.removeParty(st, 'clients', k), /見積/);
  E.loseQuote(st, q.id, '価格');
  assert.deepEqual([q.state, q.why], ['lost', '価格']);
  assert.throws(() => E.acceptQuote(st, q.id), /見積中/);
  E.reopenQuote(st, q.id);
  assert.equal(q.state, 'open');
  E.loseQuote(st, q.id, '');
  E.removeParty(st, 'clients', k);
  assert.throws(() => E.reopenQuote(st, q.id), /出荷先/);
});

test('見積の判断：今の予定に入れて、間に合うか・足りない材料・粗利を出す。元の状態は変えない', () => {
  const st = E.sample('2026-12-25'), was = JSON.stringify(st), r = E.checkQuote(st, Q0);
  assert.equal(JSON.stringify(st), was);
  assert.ok(r.finish > st.now && r.late === false && !r.short.length);
  assert.equal(r.gross, r.sell - r.cost);
  // 今日の早い時刻を希望されたら遅れる
  assert.equal(E.checkQuote(st, { ...Q0, date: '2026-12-25', due: 11 * 3600 }).late, true);
  // 在庫にない鋼種は、今日発注して入荷日から始める
  E.addItem(st, 'v3', 13, 6000, 130000, 'SD345');
  const m = E.checkQuote(st, { ...Q0, items: [{ ...Q0.items[1], g: 'SD345' }] });
  assert.equal(m.short.length, 1);
  assert.deepEqual([m.short[0].vendor, m.short[0].arrive], ['v3', E.arrivalDate(st, 'v3')]);
  assert.ok(m.finish > (Date.parse(m.short[0].arrive) - Date.parse(st.date)) / 1000); // 入荷日より前には始めない
  // 仕入れ先が決まらない材料は、終わる時刻を出さない
  const x = E.checkQuote(st, { ...Q0, items: [{ part: 'a', shape: 'I', dia: 16, g: 'SD490', dims: [3000], count: 10 }] });
  assert.deepEqual([x.short[0].arrive, x.finish, x.late], [null, null, null]);
  // 金額がまだ決まっていなくても、納期と原価は出る
  E.setParty(st, 'clients', 'k1', { price: null });
  const y = E.checkQuote(st, Q0);
  assert.ok(y.sell === null && y.gross === null && y.cost > 0 && y.finish > 0);
});

test('見積の判断：受けると、ほかの現場が遅れることも知らせる', () => {
  const st = E.sample('2026-12-25');
  for (const m of st.machines) if (m.stop) E.resume(st, m.id);
  E.orderAll(st); for (const o of [...st.orders]) E.arrive(st, o.id);
  // 明日始めると決めた加工がある現場。見込みどおりなら間に合う
  const j = st.jobs.find(x => x.siteId === 's3' && !E.started(st, x)), s = E.byId(st.sites, 's3');
  E.setJob(st, j.id, { day: '2026-12-26' });
  const fc = E.forecast(st), end = Math.max(...st.jobs.filter(x => x.siteId === 's3').map(x => fc[x.id]));
  Object.assign(s, { date: '2026-12-26', due: end - 86400 + 600 });
  const small = E.checkQuote(st, { ...Q0, date: '2027-01-20', items: [{ ...Q0.items[0], count: 5 }] });
  assert.deepEqual(small.hurt, []);
  // 今日のうちに大きな加工が入り、明日までかかる
  E.receive(st, 10, 6000, 9000, ''); // 材料は足りている
  const big = { ...Q0.items[0], count: 4000 }, r = E.checkQuote(st, { ...Q0, date: '2027-01-20', items: [big, big] });
  assert.deepEqual([r.late, r.hurt], [false, ['s3']]);
});

test('見積の判断：終わりを決めている待ちを1つ出す。夜や休みは待ちに数えない', () => {
  const one = (x, date = '2026-12-25', due = 11 * 3600) => ({ ...Q0, date, due, items: [{ part: 'a', shape: 'I', dia: 16, g: 'SD295', dims: [3000], count: 60, ...x }] });
  const empty = () => { const st = E.sample('2026-12-25'); for (const m of st.machines) { m.queue = []; m.cur = null; m.setupLeft = 0; m.stop = null; } st.jobs = []; st.events = []; E.receive(st, 16, 6000, 9000, '', '入庫', 'SD295'); return st; };
  const step = (st, r) => E.byId(st.machines, r.slow.m).kind;
  // 混んでいなければ、機械を名指しで責めず、加工の時間を出す
  const st = empty(), a = E.checkQuote(st, one({ count: 2000 }));
  assert.deepEqual([a.late, a.slow.why, step(st, a), a.slow.sec], [true, 'none', 'cut', 0]);
  assert.ok(a.slow.work > 1800);
  // 加工の途中で機械を止める予定があっても、その間は加工の時間に入れない
  const off = empty();
  E.setEvent(off, null, { title: '点検', date: off.date, a: 14 * 3600, b: 15 * 3600, target: 'c1' });
  const o = E.checkQuote(off, one({ count: 2000 }));
  assert.ok(o.finish >= a.finish + 3500 && Math.abs(o.slow.work - a.slow.work) <= 60);
  // 前の加工が詰まっている。その現場と、働く時間での待ちを出す
  const s = st.sites.find(x => !x.shippedAt), big = E.addJob(st, { siteId: s.id, part: 'b', shape: 'I', dia: 16, g: 'SD295', dims: [3000], count: 5000 });
  const b = E.checkQuote(st, one({})), t = E.forecast(st)[big.id];
  assert.deepEqual([b.late, b.slow.why, step(st, b), b.slow.site, b.slow.own, b.slow.other], [true, 'queue', 'cut', s.id, false, []]);
  assert.ok(t > 86400, '前の加工は翌日までかかる');
  assert.ok(Math.abs(b.slow.sec - E.workBetween(st, st.now, t)) <= 60);
  assert.ok(b.slow.sec <= t - st.now - (86400 - st.hours.close + st.base.open), '夜の分は入らない');
  // 同じ見積の中の、先に入れた加工を待つ
  const own = empty(), q = one({ count: 5000 }), c = E.checkQuote(own, { ...q, items: [q.items[0], one({}).items[0]] });
  assert.deepEqual([c.slow.why, c.slow.own], ['queue', true]);
  assert.equal(c.slow.no, 2);
  // 同じ工程ができる機械が空いていれば添える。担当者ができない機械は出さない
  const two = empty(), ring = { siteId: s.id, part: 'b', shape: 'L', dia: 13, g: 'SD295', dims: [2400, 300], count: 1500 };
  E.receive(two, 13, 6000, 9000, '', '入庫', 'SD295');
  E.addJob(two, ring, 'a1');
  const me = E.addJob(two, { ...ring, count: 60 }, 'a1'), slow = () => { const segs = [], f = E.forecast(two, segs); return E.quoteWait(two, [me], f, segs); };
  assert.deepEqual([slow().why, slow().m, slow().other], ['queue', 'a1', ['a2']]);
  E.setSkill(two, E.byId(two.machines, 'a2').op, 'a2', { can: false });
  assert.deepEqual(slow().other, []);
  // 材料の入荷日で決まる／入荷日が分からない
  const m = empty();
  m.stock = []; m.orders = [];
  const v = E.checkQuote(m, one({ dia: 13, dims: [2500] }));
  assert.deepEqual([v.late, v.slow.why, v.slow.day, v.slow.last], [true, 'mat', v.short[0].arrive, v.short[0].jobId]);
  assert.equal(E.checkQuote(m, one({ g: 'SD490' })).slow, null);
});

test('見積：古いデータにも足され、バックアップから戻せる。壊れた見積は断る', () => {
  const st = E.sample('2026-12-25');
  E.makeQuote(st, { ...Q0, name: 'A<b>"棟' });
  const b = E.readBackup(E.makeBackup(st, 'x')).st;
  assert.equal(b.quotes.at(-1).name, 'A<b>"棟');
  const z = JSON.parse(E.makeBackup(st, 'x')); z.state.quotes.at(-1).items[0].shape = 'Q';
  assert.throws(() => E.readBackup(JSON.stringify(z)), /壊れている/);
  delete st.quotes; E.upgrade(st);
  assert.deepEqual(st.quotes, []);
});

// ---- 計画の正しさ（掛け持ち・休み・出荷前の準備・発注の内訳） ----
test('祝日：振替休日と国民の休日も出る', () => {
  const l = [];
  for (let d = '2026-01-01'; d <= '2026-12-31'; d = E.addDays(d, 1)) if (E.holiday(d)) l.push(d.slice(5) + E.holiday(d));
  assert.deepEqual(l, ['01-01元日', '01-12成人の日', '02-11建国記念の日', '02-23天皇誕生日', '03-20春分の日', '04-29昭和の日', '05-03憲法記念日', '05-04みどりの日', '05-05こどもの日', '05-06振替休日', '07-20海の日', '08-11山の日', '09-21敬老の日', '09-22国民の休日', '09-23秋分の日', '10-12スポーツの日', '11-03文化の日', '11-23勤労感謝の日']);
});

test('休み：見込み・翌日に進む・入荷日が、工場と仕入れ先の休みをとばす', () => {
  const st = E.sample('2026-12-25'); // 金曜
  E.setCal(st, { week: [6, 0], hol: true });
  assert.deepEqual(['2026-12-25', '2026-12-26', '2026-12-28', '2027-01-01'].map(d => E.isOff(st, d)), [false, true, false, true]);
  assert.equal(E.nextWorkDay(st), '2026-12-28');
  E.setCal(st, { date: '2026-12-26' });                       // この土曜だけ働く
  assert.equal(E.nextWorkDay(st), '2026-12-26');
  E.setCal(st, { date: '2026-12-26' });                       // もう一度押すと、いつもの休みに戻る
  assert.deepEqual([E.isOff(st, '2026-12-26'), st.cal.ex], [true, {}]);
  // 夜までかかる加工は、休みのあいだ進まない
  const j = E.addJob(st, { siteId: 's3', part: 'x', shape: 'H', dia: 10, dims: [500, 500], count: 2500 });
  E.receive(st, 10, 6000, 5000, '');
  assert.ok(E.forecast(st)[j.id] > 3 * 86400);
  assert.throws(() => E.setCal(st, { week: [0, 1, 2, 3, 4, 5, 6] }), /1つ以上/);
  // 仕入れ先：営業日で数える
  E.setParty(st, 'vendors', 'v3', { lead: 2, off: [0, 6], hol: true });
  assert.equal(E.arrivalDate(st, 'v3'), '2026-12-29');
  E.setParty(st, 'vendors', 'v3', { off: [], hol: false });
  assert.equal(E.arrivalDate(st, 'v3'), '2026-12-28');        // 27日は工場が休みなので、次に開く日
  // 勤怠で出る人がいる日は、休みの日でも働く
  E.setCal(st, { week: [5] });
  assert.equal(st.hours.off, true);
  st.att = { [st.date]: { 佐藤: { shift: { in: 8 * 3600, out: 12 * 3600, breaks: [] } } } }; E.syncHours(st);
  assert.ok(!st.hours.off);
});

test('掛け持ち：1人で2台を動かす間は時間が延びる。別の人に替えると元に戻る。係数の実績と原価は動かない', () => {
  const end = (multi, op) => {
    const st = E.sample('2026-12-25');
    st.jobs = []; for (const m of st.machines) Object.assign(m, { queue: [], cur: null, status: 'idle', stop: null });
    st.multi = multi; st.stock.forEach(s => { s.at = { [s.home]: 5000 }; s.qty = 5000; });
    E.byId(st.machines, 'c1').op = op;
    const a = E.addJob(st, { siteId: 's1', part: 'a', shape: 'H', dia: 10, dims: [500, 500], count: 100 }, 'a1'), b = E.addJob(st, { siteId: 's1', part: 'b', shape: 'I', dia: 22, dims: [4200], count: 500 });
    const t = st.now, z = E.forecast(st)[a.id] - t;
    while (!E.jobDone(a)) E.advance(st, 60);
    return { z, act: Math.round(a.time.a1.s), st, b };
  };
  const one = end(1, '佐藤'), two = end(1.5, '佐藤'), other = end(1.5, '田中');
  assert.ok(Math.abs(two.z / one.z - 1.5) < 0.02, two.z / one.z);
  assert.equal(other.z, one.z);
  assert.ok(Math.abs(two.act - one.act) < 60, `${two.act} ${one.act}`);
  assert.equal(E.shareOf(two.st, two.st.machines[0]), 1.5);
  assert.throws(() => E.setProcess(one.st, { do: 'multi', value: 0.5 }), /倍率/);
});

test('掛け持ちと休みがあっても、まとめて進めた見込みは1刻みずつと同じになる', () => {
  for (const multi of [1.5, 1.3]) {
    const st = R.sample('2026-12-25'); st.multi = multi; E.resume(st, 'b1');
    for (let i = 0; i < 30; i++) E.addJob(st, { siteId: 's3', part: 'p' + i, shape: i % 2 ? 'L' : 'I', dia: [10, 13, 16, 19, 22, 25][i % 6], dims: i % 2 ? [1500 + i * 10, 400] : [3000 + i * 50], count: 20 + i * 3 });
    E.orderAll(st); for (const o of [...st.orders]) E.arrive(st, o.id);
    E.setProcess(st, { do: 'multi', value: multi });
    const a = [], b = [];
    assert.deepStrictEqual(E.forecast(st, a), E.forecast(st, b, true));
    assert.deepStrictEqual(a, b);
  }
});

test('出荷前の準備：結束と積み込みの時間に食い込むと、遅れとして数える', () => {
  const st = R.sample('2026-12-25', { prep: 1800 }), s = E.byId(st.sites, 's2'), end = Math.max(...st.jobs.filter(j => j.siteId === 's2').map(j => E.forecast(st)[j.id]));
  s.due = end + 1200;                                        // 加工のあと20分
  const key = () => E.siteStatus(st, s, E.forecast(st), E.shortages(st));
  assert.deepEqual([key().key, key().late], ['late', 600]);
  const st2 = E.setProcess(st, { do: 'prep', value: 20 });
  assert.equal(E.siteStatus(st2, E.byId(st2.sites, 's2'), E.forecast(st2), E.shortages(st2)).key, 'ok');
});

test('残業：上限を超える終業は断る。見積では、上限まで残業すれば間に合うかも出す', () => {
  let st = R.sample('2026-12-25');
  assert.throws(() => E.setOver(st, 19 * 3600 + 60), /19:00まで/);
  E.setOver(st, 19 * 3600);
  E.setOver(st, null);
  st = E.setProcess(st, { do: 'hours', open: 8 * 3600, close: 17 * 3600, lunch: [43200, 46800], extra: 3600 });
  assert.throws(() => E.setOver(st, 19 * 3600), /18:00まで/);
  const q = n => E.checkQuote(st, { ...Q0, date: '2026-12-26', due: 11 * 3600, items: [{ ...Q0.items[0], count: n }] });
  const l = [...Array(60)].map((_, i) => q(20 + i * 20)), hit = l.filter(r => r.extra);
  assert.ok(hit.length && hit.every(r => r.late && r.extra === 18 * 3600));
  assert.ok(l.at(-1).late && l.at(-1).extra === null);
});

test('発注の本数は、足りない分と発注点の分に分けられる', () => {
  const st = R.sample('2026-12-25'), r = E.stockRows(st).find(x => x.short);
  assert.deepEqual([r.short, r.fill, r.ordered, r.need], [56, 30, 0, 86]);
  for (const x of E.stockRows(st)) assert.equal(x.need, Math.max(0, x.short + x.fill - x.ordered));
});

test('体験は、どの日に開いても最後まで進む', () => {
  for (let i = 0, d = '2026-12-20'; i < 30; i++, d = E.addDays(d, 1)) {
    let st = R.sample(d);
    assert.ok(E.lateness(st).late > 0, d);
    E.resume(st, 'b1'); E.orderAll(st);
    const was = structuredClone(st); for (const o of [...st.orders]) E.arrive(st, o.id);
    // 入庫すると遅れが増える。体験の案内に出す理由：切断機と切曲機 1号を同じ人が受け持つため
    const by = E.laterBy(was, st);
    assert.deepEqual([E.tagNo(E.byId(st.jobs, by.job)), by.site, by.op, by.m, by.m2, Math.round(by.sec / 60), by.more], ['0009', 's1', '佐藤', 'c1', 'a1', 11, false], d);
    assert.equal(by.sec, E.lateness(st).late - E.lateness(was).late, d);
    st = E.replan(st).state;
    assert.equal(E.lateness(st).late, 0, d);
    E.autoRuns(st, st.date);
    assert.equal(E.runsOf(st, 's1').length, 1, d);
    for (let k = 0; k < 600 && !st.jobs.every(j => j.siteId !== 's1' || E.jobDone(j)); k++) E.advance(st, 60);
    const s = E.byId(st.sites, 's1');
    for (const u of E.loadState(st, s).units) E.loadTag(st, 's1', u.tag);
    E.ship(st, 's1');
    assert.ok(s.shippedAt <= s.due, d);
  }
});

test('待っていた加工が予定に入って遅れが増えた理由：掛け持ちと言うのは、確かめたときだけ', () => {
  const mk = f => { const a = R.sample('2026-12-26'); E.resume(a, 'b1'); f(a); const b = structuredClone(a); E.receive(b, 19, 5500, 56, '', '入庫', 'SD345'); assert.ok(!E.shortages(b).length); return [a, b]; };
  // 切断機を別の人が受け持てば、遅れは増えない
  const [a, b] = mk(st => { E.byId(st.machines, 'c1').op = '鈴木'; });
  assert.ok(E.lateness(b).late <= E.lateness(a).late);
  assert.equal(E.laterBy(a, b), null);
  // 同じ機械を取り合って遅れたときは、担当者のせいにしない
  const [c, d] = mk(st => { st.multi = 1; const w = st.jobs.find(j => E.tagNo(j) === '0009'), m = E.byId(st.machines, 'a1'); w.steps = [{ machineId: 'a1', done: 0, prog: 0 }]; st.machines.forEach(x => { x.queue = x.queue.filter(id => id !== w.id); }); m.queue.splice(1, 0, w.id); });
  const r = E.laterBy(c, d);
  assert.ok(r.sec > 60);
  assert.deepEqual([r.job, r.site, r.op], [c.jobs.find(j => E.tagNo(j) === '0009').id, 's1', undefined]);
});

test('古い保存データ：休みは増えず、新しい設定は初めの値になる', () => {
  const st = E.sample('2026-12-25');
  for (const k of ['cal', 'multi', 'prep']) delete st[k];
  delete st.base.extra; for (const v of st.vendors) { delete v.off; delete v.hol; }
  E.upgrade(st);
  assert.deepEqual([st.cal.week, st.multi, st.prep, st.base.extra, st.vendors[0].off], [[], 1.5, 1800, 7200, []]);
  st.cal.ex['2026-12-31'] = true;
  assert.equal(E.isOff(E.readBackup(E.makeBackup(st)).st, '2026-12-31'), true);
});

test('機械を増やす・減らす・メーカーを変える', () => {
  const st = E.sample('2026-12-25'), add = (c, x = {}) => E.setProcess(c, { do: 'addM', name: '切曲機 3号', kind: 'auto', maker: 'オムロン', ...x });
  assert.deepEqual(st.machines.map(m => m.maker), ['三菱', 'キーエンス', 'オムロン', '三菱']);
  let c = add(E.setProcess(st, { do: 'add', name: '検品', sec: 5, shapes: ['I'] }));
  const m = c.machines[4], like = c.machines[0];
  assert.deepEqual([m.id, m.maker, m.sec, m.max, m.rate, c.machines[5].kind], ['m1', 'オムロン', like.sec, like.max, like.rate, 'hand']);
  assert.throws(() => add(c), /同じ名前/);
  for (const [x, e] of [[{ name: ' ' }, /名前/], [{ name: 'x', kind: 'hand' }, /種類/], [{ name: 'x', kind: 'constructor' }, /種類/], [{ name: 'x', maker: '他社' }, /メーカー/]]) assert.throws(() => add(c, x), e);
  // 増やした機械に加工を移すと、実際に進む
  const j = c.jobs.find(j => j.dia <= 16 && j.shape !== 'I' && !j.issued);
  E.setJob(c, j.id, { ways: ['m1'] });
  E.advance(c, 7200);
  assert.ok(E.stepOf(j, m).done > 0);
  assert.throws(() => E.setProcess(c, { do: 'remove', id: 'm1' }), /残っています/);
  // 記録のない機械はそのまま消え、番号は使い回さない
  c = add(E.setProcess(add(st), { do: 'remove', id: 'm1' }));
  assert.deepEqual(c.machines.map(m => m.id), ['a1', 'a2', 'c1', 'b1', 'm2']);
  // 記録のある機械は一覧から外すだけで、過去の実績と原価は変わらない。名前は使い直せる
  let d = E.sample('2026-12-25');
  while (d.now < 21 * 3600) E.advance(d, 3600);
  E.nextDay(d); 
  d.jobs = d.jobs.filter(j => E.jobDone(j) || !E.stepOf(j, d.machines[1])); d.machines[1].queue = [];
  d.machines[1].cur = null;
  const cost = d.sites.map(s => E.siteCost(d, s).real), days = JSON.stringify(E.totals(d, 'machineId', '2026-12-25').get('a2'));
  d = E.setProcess(d, { do: 'remove', id: 'a2' });
  assert.equal(E.byId(d.machines, 'a2').gone, true);
  assert.deepEqual([d.sites.map(s => E.siteCost(d, s).real), JSON.stringify(E.totals(d, 'machineId', '2026-12-25').get('a2'))], [cost, days]);
  assert.throws(() => E.setProcess(d, { do: 'on', id: 'a2', value: true }), /ありません/);
  assert.equal(add(d, { name: '切曲機 2号' }).machines.at(-1).name, '切曲機 2号');
  E.forecast(d); E.readBackup(E.makeBackup(d, 0));
  // 1台も残らなくなる変更は断る
  const one = structuredClone(st); one.jobs = []; one.machines = one.machines.slice(0, 1).map(m => ({ ...m, queue: [], cur: null }));
  for (const x of [{ do: 'remove', id: 'a1' }, { do: 'on', id: 'a1', value: false }]) assert.throws(() => E.setProcess(one, x), /1台以上/);
  // 名前とメーカー
  c = E.setProcess(E.setProcess(st, { do: 'maker', id: 'a1', value: 'キーエンス' }), { do: 'name', id: 'a1', value: ' 主力機 ' });
  assert.deepEqual([c.machines[0].maker, c.machines[0].name], ['キーエンス', '主力機']);
  assert.throws(() => E.setProcess(st, { do: 'name', id: 'a1', value: '切断機' }), /同じ名前/);
  // 一覧に合わない機械が混じったバックアップは断る
  for (const bad of [{ maker: 'x' }, { id: 'a b' }, { kind: 'x' }]) { const b = structuredClone(st); Object.assign(b.machines[1], bad); assert.throws(() => E.readBackup(E.makeBackup(b, 0)), /壊れて/); }
});

test('取引先と現場の住所・連絡先が、書類に写る', () => {
  let st = E.sample('2026-12-25');
  const info = { addr: '見本県 1-1 <A棟>', person: '見本 "担当"', tel: '000-1', mail: 'a＠example.com' };
  E.setParty(st, 'clients', 'k1', info);
  const p = E.byId(st.clients, 'k1');
  assert.deepEqual([p.addr, p.person, p.tel, p.mail], [info.addr, info.person, '000-1', 'a@example.com']);
  for (const mail of ['abc', 'a b@x.jp', 'a@b', '<a@b.jp>']) assert.throws(() => E.setParty(st, 'clients', 'k1', { mail }), /メールアドレス/);
  E.setParty(st, 'clients', 'k1', { mail: '' });
  // 現場の届け先。分けた回にもそろえ、同じ現場を次に登録したときは写す
  const s = st.sites[0], same = { name: s.name, client: s.client, date: s.date, due: s.due };
  E.setSite(st, s.id, { ...same, addr: ' 現場1-2 ', tel: '000-2' });
  assert.deepEqual([s.addr, s.tel], ['現場1-2', '000-2']);
  E.setSite(st, s.id, same);
  assert.equal(s.addr, '現場1-2');
  const next = E.siteFor(st, s.name, s.due, '2026-12-28', s.client), other = E.siteFor(st, s.name, s.due, '2026-12-28', 'k2');
  assert.deepEqual([next.addr, next.tel, other === next ? '' : other.addr], ['現場1-2', '000-2', '']);
  // 発注書は出した時の内容で固定
  const v = st.vendors[0], x = v.items[0];
  E.order(st, { dia: x.dia, len: x.len, qty: 10, vendor: v.id, g: x.g });
  const o = st.orders.at(-1), po = E.issuePo(st, o.vendor), was = structuredClone(po.toInfo);
  assert.ok(was.addr && was.person);
  E.setParty(st, 'vendors', o.vendor, { addr: '移転先' });
  assert.deepEqual(po.toInfo, was);
  const n = E.noteOf(st, s);
  assert.deepEqual([n.to.addr, n.to.person, n.addr, n.tel], [info.addr, info.person, '現場1-2', '000-2']);
  E.readBackup(E.makeBackup(st, 0));
  // 住所がなかった頃のデータ
  for (const y of [...st.clients, ...st.vendors]) { delete y.addr; delete y.person; delete y.mail; }
  for (const y of st.sites) { delete y.addr; delete y.tel; }
  E.upgrade(st);
  assert.deepEqual([st.clients[0].addr, st.vendors[0].mail, st.sites[0].addr], ['', '', '']);
});

test('余裕は働く時間だけで数える', () => {
  const st = E.sample('2026-12-25'), H = 3600, D = 86400;
  Object.assign(st, { useAtt: false });
  st.base = { ...st.base, open: 8 * H, close: 17 * H, lunch: [12 * H, 13 * H] };
  E.setCal(st, { week: [0], hol: true });
  E.syncHours(st);
  const w = (a, b) => E.workBetween(st, a, b) / H;
  assert.deepEqual([w(9 * H, 11 * H), w(11 * H, 14 * H), w(16 * H, 20 * H), w(18 * H, 23 * H), w(14 * H, 10 * H), w(12.5 * H, 12.6 * H)], [2, 2, 1, 0, 0, 0]);
  assert.equal(w(16 * H, D + 9 * H), 2);                 // 夜をはさむ
  assert.equal(w(D + 16 * H, 3 * D + 9 * H), 2);         // 12/27（日）の休みをはさむ
});

test('足りない材料に、発注中の分を出荷の早い順に割り当てる', () => {
  const st = E.sample('2026-12-25'), add = (name, date) => { const s = E.siteFor(st, name, 61200, date, 'k1'); E.addJob(st, { siteId: s.id, part: '柱', shape: 'I', dia: 22, g: 'SD345', dims: [8800], count: 30 }); return s; };
  const late = add('あと', '2027-01-08'), soon = add('先', '2026-12-28'), miss = s => E.siteStatus(st, s, E.forecast(st), E.shortages(st)).miss.map(x => [x.bars, x.got, x.left, x.due]);
  const total = E.stockRows(st).find(r => r.dia === 22 && r.len === 9000).short, n = [soon, late].map(s => miss(s)[0]);
  assert.equal(n[0][0] + n[1][0], total);
  assert.deepEqual(n.map(x => x.slice(1)), [[0, n[0][0], null], [0, n[1][0], null]]);
  const o = q => E.order(st, { dia: 22, len: 9000, qty: q, vendor: 'v4', g: 'SD345' });
  o(5);
  const due = st.orders[0].due;
  assert.deepEqual([miss(soon)[0], miss(late)[0]], [[n[0][0], 5, n[0][0] - 5, due], [n[1][0], 0, n[1][0], null]]);
  o(total - 5);
  assert.deepEqual([miss(soon)[0][2], miss(late)[0][2]], [0, 0]);
  // 別の鋼種の発注は数えない
  st.orders = [{ ...st.orders[0], g: 'SD390' }];
  assert.equal(miss(soon)[0][1], 0);
});

test('材料が足りない見積は、入荷日を条件として返す', () => {
  const st = E.sample('2026-12-25'), q = (date, count) => E.checkQuote(st, { name: 'x', client: 'k1', date, due: 61200, items: [{ part: '柱', shape: 'I', dia: 22, g: 'SD345', dims: [8800], count }] });
  const r = q('2026-12-26', 60), few = q('2026-12-29', 1);
  assert.deepEqual([r.late, r.wait, r.short[0].arrive], [false, '2026-12-26', '2026-12-26']);
  assert.ok(r.room > 0 && r.room <= 9 * 3600);
  assert.deepEqual([few.wait, few.short.length], [null, 0]);
});

test('手が空いた機械の、次の加工と始められない理由', () => {
  const st = E.sample('2026-12-25');
  E.advance(st, 600);
  E.resume(st, 'b1'); E.advance(st, 600);
  let n = E.nextUp(st, 'b1');
  assert.deepEqual([E.tagNo(n.job), n.why, n.mat.dia, n.mat.got, n.mat.left > 0], ['0009', 'material', 19, 0, true]);
  E.order(st, { dia: 19, len: n.mat.len, qty: n.mat.bars, vendor: 'v4', g: 'SD345' });
  n = E.nextUp(st, 'b1');
  assert.deepEqual([n.why, n.mat.left, n.mat.due], ['material', 0, st.orders[0].due]);
  E.arrive(st, st.orders[0].id);
  n = E.nextUp(st, 'b1');
  assert.deepEqual([n.why, n.on], ['wait', 'c1']);        // 材料はそろい、切断を待つ
  n.job.day = '2026-12-28';
  assert.equal(E.nextUp(st, 'b1').why, 'later');
  E.byId(st.machines, 'b1').queue = [];
  assert.equal(E.nextUp(st, 'b1'), null);
});

// ---- 入荷とヒート番号 ----
const lotSt = () => { const st = E.sample('2026-12-25'); st.orders = []; E.order(st, { dia: 22, len: 9000, qty: 40, vendor: 'v4', g: 'SD345' }); return [st, st.orders[0]]; };

test('入荷：一部だけ届くと残りは発注中のまま、打ち切ると消える', () => {
  const [st, o] = lotSt(), q = () => E.lineOf(st, 22, 9000, 'SD345').qty, was = q(), n0 = st.lots.length;
  const r = E.arrive(st, o.id, { rows: [{ heat: ' ａ-1 ', qty: 10 }, { heat: 'A-2', qty: 5 }], sheet: true, cert: 'M1', due: '2026-12-28' });
  assert.deepEqual([r.qty, r.left, q() - was], [15, 25, 15]);
  assert.deepEqual([st.orders[0].qty, st.orders[0].all, st.orders[0].due], [25, 40, '2026-12-28']);
  assert.deepEqual(st.lots.slice(n0).map(x => [x.heat, x.qty, x.left, x.sheet, x.cert]), [['A-1', 10, 10, true, 'M1'], ['A-2', 5, 5, true, 'M1']]);
  assert.equal(E.stockRows(st).find(x => x.dia === 22 && x.len === 9000 && x.g === 'SD345').ordered, 25);
  E.arrive(st, o.id, { rows: [{ heat: '', qty: 20 }], rest: 'end' });
  assert.deepEqual([st.orders.length, q() - was], [0, 35]);
  const bad = (x, re) => { const [s, o] = lotSt(); assert.throws(() => E.arrive(s, o.id, x), re); assert.equal(s.orders.length, 1); };
  bad({ rows: [{ heat: '', qty: 0 }] }, /整数/);
  bad({ rows: [{ heat: 'A', qty: 1 }, { heat: '', qty: 1 }] }, /どの行にも/);
  bad({ rows: [{ heat: 'A', qty: 1 }, { heat: 'a', qty: 1 }] }, /同じヒート番号/);
  bad({ rows: [{ heat: 'A', qty: 1 }], due: '2026-12-01' }, /今日以降/);
  E.readBackup(E.makeBackup(st)); // 保存して戻せる
});

test('ヒート番号：先に入ったものから使い、端材は元の入荷までたどる', () => {
  const [st, o] = lotSt(), l = E.lineOf(st, 22, 9000, 'SD345');
  if (l.qty) E.takeOut(st, 22, 9000, l.qty, '出庫', undefined, 'SD345');
  E.arrive(st, o.id, { rows: [{ heat: 'A', qty: 2 }, { heat: 'B', qty: 38 }] });
  const s = E.siteFor(st, '駅', 61200, '2027-01-08', 'k1'), add = (n, len) => E.addJob(st, { siteId: s.id, part: '柱', shape: 'I', dia: 22, g: 'SD345', dims: [len], count: n });
  const a = add(3, 7000);
  for (const m of st.machines) m.queue = m.queue.filter(x => x === a.id);
  for (const m of st.machines) if (!m.queue.length) m.cur = null;
  for (let i = 0; i < 200 && !E.jobDone(a); i++) E.advance(st, 60);
  assert.ok(E.jobDone(a));
  assert.deepEqual(E.heatsOf(st, a), { heats: ['A', 'B'], own: false, lack: false, sheet: false });
  assert.deepEqual(a.lots.map(x => x.bars), [2, 1]);
  const off = st.lots.at(-1);
  assert.deepEqual([off.off, off.src.length, off.qty], [true, 2, 3]);
  // ミルシートは、使った分が全部そろったときだけ「そろっている」
  for (const x of st.lots.filter(x => x.heat === 'A')) E.setLot(st, x.id, { sheet: true });
  assert.equal(E.heatsOf(st, a).sheet, false);
  for (const x of st.lots.filter(x => x.heat === 'B')) E.setLot(st, x.id, { cert: 'M' });
  assert.equal(E.heatsOf(st, a).sheet, true);
  // 端材だけで作る加工も、元の番号が分かる
  const b = add(1, off.len - 100);
  const m = E.byId(st.machines, b.steps[0].machineId);
  m.queue = [b.id];
  for (let i = 0; i < 200 && !b.issued; i++) E.advance(st, 10);
  assert.deepEqual(b.issued.map(x => x.len), [off.len]);
  assert.deepEqual(E.heatsOf(st, b).heats, ['A', 'B']);
  // 人の書き換えが優先。空にすると戻る
  E.setHeat(st, a.id, 'b、x9 B');
  assert.deepEqual([E.heatsOf(st, a).heats, E.heatsOf(st, a).own, E.heatsOf(st, a).sheet], [['B', 'X9'], true, false]);
  E.setHeat(st, a.id, '');
  assert.deepEqual(E.heatsOf(st, a).heats, ['A', 'B']);
  E.readBackup(E.makeBackup(st));
});

test('ヒート番号：記録の前からの在庫は「不明」、棚卸で減った分は古い行から減る', () => {
  const st = E.sample('2026-12-25'), old = structuredClone(st);
  delete old.lots; delete old.lotSeq;
  E.upgrade(old);
  E.advance(old, 600); E.advance(st, 600);
  const j = old.jobs.find(x => x.issued), h = E.heatsOf(old, j);
  assert.deepEqual([h.heats, h.lack, h.sheet], [[], true, false]);
  assert.equal(E.heatsOf(st, E.byId(st.jobs, j.id)).lack, false);
  const [c, o] = lotSt(), l = E.lineOf(c, 22, 9000, 'SD345');
  E.arrive(c, o.id, { rows: [{ heat: 'NEW', qty: 40 }] });
  E.countStock(c, 22, 9000, 30, undefined, 'SD345');
  const x = c.lots.filter(x => x.dia === 22 && x.len === 9000);
  assert.equal(x.reduce((a, y) => a + E.leftOf(c, y), 0), 30);
  assert.equal(l.qty, 30);
});

// ---- 形と太さごとの時間、束ごとの準備、まとめた休み、絵符を読まない理由 ----
test('1本あたりの時間：形と太さで決め、空なら基本の時間。見込み・原価・PLCへの指示にも効く', () => {
  let st = E.sample('2026-12-25');
  const m = id => E.byId(st.machines, id), j = st.jobs.find(x => x.steps[0].machineId === 'a2' && !x.issued) || st.jobs.find(x => x.steps[0].machineId === 'a2'), was = E.forecast(st)[j.id], cost = E.jobCost(st, j).work;
  assert.equal(E.stdOf(m('a2'), j), m('a2').sec);
  st = E.setProcess(st, { do: 'std', id: 'a2', shape: j.shape, dia: j.dia, value: 60 });
  const k = E.byId(st.jobs, j.id);
  assert.equal(E.stdOf(m('a2'), k), 60);
  assert.ok(E.forecast(st)[j.id] > was && E.jobCost(st, k).work > cost);
  st = E.setProcess(st, { do: 'std', id: 'a2', shape: j.shape, dia: j.dia, value: NaN });
  assert.equal(E.forecast(st)[j.id], was);
  // 切断機は形によらない
  st = E.setProcess(st, { do: 'std', id: 'c1', shape: 'L', dia: 25, value: 9 });
  assert.equal(E.stdOf(m('c1'), { shape: 'I', dia: 25 }), 9);
  for (const x of [{ shape: 'Q', dia: 25, value: 9 }, { shape: 'L', dia: 25, value: 0 }]) assert.throws(() => E.setProcess(st, { do: 'std', id: 'c1', ...x }));
  E.readBackup(E.makeBackup(st));
  m('c1').secs['<'] = 1;
  assert.throws(() => E.readBackup(E.makeBackup(st)), /壊れて/);
});

test('1本あたりの時間：実績とのずれを出し、係数の分は除いて合わせる', () => {
  let st = R.sample('2026-12-25');
  E.advance(st, 7200);
  const a = E.byId(st.machines, 'a1'), l = E.secReal(st, a);
  assert.ok(l.length && l.every(x => Math.abs(x.sec - x.now) <= 1), JSON.stringify(l));
  for (const j of st.jobs) if (j.time?.a1?.r) j.time.a1.r *= 1.5;
  st = E.setProcess(st, { do: 'stdReal', id: 'a1' });
  const b = E.byId(st.machines, 'a1');
  for (const x of l) assert.ok(Math.abs(b.secs[x.shape + x.dia] - x.now * 1.5) <= 2);
  assert.ok(E.secReal(st, b).every(x => x.sec === x.now));
});

test('出荷前の準備：束の数だけ長くなる。前からのデータは、どの現場も同じまま', () => {
  const st = R.sample('2026-12-25'), s = st.sites[0], n = st.jobs.filter(j => j.siteId === s.id).reduce((a, j) => a + E.bundleCount(j), 0);
  assert.equal(E.prepOf(st, s), 900 + 120 * n);
  assert.equal(E.readyAt(st, s), E.dueAt(st, s) - 900 - 120 * n);
  const q = c => E.checkQuote(st, { name: 'x', client: 'k1', date: '2027-01-08', due: 61200, items: [{ part: '柱', shape: 'L', dia: 13, g: 'SD295', dims: [900, 250], count: c }] }).prep;
  assert.ok(q(5000) > q(10));
  delete st.prep; delete st.prepPer;
  E.upgrade(st);
  assert.equal(E.prepOf(st, s), 1800);
});

test('まとめた休み：工場と仕入れ先を休みにし、いつもどおりにも戻せる', () => {
  const st = R.sample('2026-12-25'), days = ['2026-12-28', '2026-12-29', '2026-12-31', '2027-01-02', '2027-01-04'];
  assert.deepEqual(days.map(d => E.isOff(st, d)), [false, true, true, true, false]);   // 見本の年末年始
  assert.equal(E.arrivalDate(st, 'v3'), '2027-01-04');                                  // 2営業日後が休みに当たる
  E.setSpan(st, { from: '2026-12-29', to: '2027-01-03', off: false, vendors: true });
  assert.deepEqual([E.isOff(st, '2026-12-29'), E.isOff(st, '2027-01-01'), E.isOff(st, '2027-01-03')], [false, true, true]); // 祝日と日曜は休みのまま
  assert.equal(E.arrivalDate(st, 'v3'), '2026-12-29');
  E.setSpan(st, { from: '2027-08-12', to: '2027-08-16' });
  assert.deepEqual([E.isOff(st, '2027-08-13'), st.vendors[0].ex.length], [true, 0]);
  for (const x of [{ from: '2027-01-03', to: '2027-01-01' }, { from: '2026-12-01', to: '2026-12-30' }, { from: '2027-01-01', to: '2027-03-01' }, { from: '', to: '' }]) assert.throws(() => E.setSpan(st, x));
  E.readBackup(E.makeBackup(st));
});

test('積み込み：絵符を読まずに積んだ理由が残り、出荷の記録に写る', () => {
  const st = E.sample('2026-12-25');
  for (let i = 0; i < 200 && !st.jobs.filter(j => j.siteId === 's1').every(E.jobDone); i++) E.advance(st, 600);
  const s = st.sites[0], tags = st.jobs.filter(j => j.siteId === 's1').flatMap(E.bundles).map(u => u.tag);
  assert.throws(() => E.loadTag(st, 's1', tags[0], 'めんどう'), /理由/);
  tags.forEach((t, i) => E.loadTag(st, 's1', t, i ? undefined : E.HAND[0]));
  E.ship(st, 's1');
  assert.deepEqual(s.note.hand, [{ tag: tags[0], by: E.HAND[0] }]);
  E.readBackup(E.makeBackup(st));
});

test('入荷：ミルシートの番号は、ヒート番号ごとに入れられる', () => {
  const st = R.sample('2026-12-25');
  E.orderAll(st);
  const o = st.orders.find(x => x.qty > 10);
  E.arrive(st, o.id, { rows: [{ heat: 'A', qty: 3, cert: 'M1' }, { heat: 'B', qty: 4, cert: 'M2' }], sheet: true });
  assert.deepEqual(st.lots.slice(-2).map(x => [x.heat, x.cert, x.sheet]), [['A', 'M1', true], ['B', 'M2', true]]);
});

test('見本の1本あたりの時間：空欄がなく、太いほど、曲げる所が多いほど長い', () => {
  const st = R.sample('2026-12-25');
  for (const m of st.machines) {
    const dias = E.DIAS.filter(d => d <= m.max), t = (shape, dia) => E.stdOf(m, { shape, dia });
    for (const s of ['L', 'U', 'H']) assert.ok(dias.every((d, i) => !i || t(s, d) > t(s, dias[i - 1])), m.id + s);
    if (m.kind !== 'cut') assert.ok(dias.every(d => t('L', d) < t('U', d) && t('U', d) < t('H', d)), m.id);
  }
});

test('時間だけ最初に戻す：見本の出来事で止まる機械を削除していても戻せる', () => {
  const st = E.sample('2026-12-25'), m = E.byId(st.machines, 'a2'), busy = () => st.jobs.some(j => { const s = E.stepOf(j, m); return s && E.started(st, j) && s.done < j.count; });
  for (let i = 0; i < 600 && busy(); i++) { E.advance(st, 60); if (m.stop) E.resume(st, 'a2'); }
  const c = E.rewind(E.setProcess(st, { do: 'remove', id: 'a2' }));
  assert.deepEqual([c.date, c.now, E.byId(c.machines, 'a2'), c.machines.some(x => x.stop)], [st.start, E.rewind(E.sample('2026-12-25')).now, undefined, true]);
  E.readBackup(E.makeBackup(c));
});
test('時間だけ最初に戻す：見本のままなら、作り直した見本と同じになる', () => {
  // seq は、番号を使い回さないために進んだまま残す
  const strip = ({ sid, icsId, seq, ...x }) => JSON.parse(JSON.stringify(x));
  for (const d of ['2026-12-25', '2026-12-30', '2027-01-05']) {
    const st = R.sample(d), fresh = strip(R.sample(d));
    assert.deepEqual(strip(E.rewind(st)), fresh);
    // 組み直し・発注・入荷・配車・出荷・請求・翌日のあとでも同じ
    let c = E.replan(st).state;
    E.orderAll(c);
    for (const o of [...c.orders]) E.arrive(c, o.id);
    E.resume(c, 'b1');
    for (let i = 0; i < 300 && !c.jobs.every(E.jobDone); i++) { E.advance(c, 600); if (c.now >= c.hours.close) E.nextDay(c); }
    for (const id of ['s1', 's2']) {
      for (const u of c.jobs.filter(j => j.siteId === id).flatMap(E.bundles)) { try { E.loadTag(c, id, u.tag); } catch { E.turnTrip(c, id); E.loadTag(c, id, u.tag); } }
      E.ship(c, id);
    }
    const bad = c.jobs.find(j => j.siteId === 's1');
    E.addDefect(c, { jobId: bad.id, mid: bad.steps[0].machineId, n: 1, why: '寸法', at: 'site', fee: 'own' }); // 出荷したあとに見つかった不良
    E.makeBill(c, 'k1', { sites: ['s1'], date: c.date, due: E.addDays(c.date, 30) });
    c = E.readBackup(E.makeBackup(c)).st;
    assert.deepEqual(strip(E.rewind(c)), fresh);
  }
});

test('時間だけ最初に戻す：設定、見積、足した現場と加工は残り、進み具合だけが戻る', () => {
  let st = R.sample('2026-12-25');
  st = E.setProcess(st, { do: 'std', id: 'a1', shape: 'L', dia: 13, value: 55 });
  st = E.setProcess(st, { do: 'addM', kind: 'auto', name: '切曲機 3号', maker: '三菱' });
  E.setMin(st, 13, 6000, 77);
  const site = E.acceptQuote(st, st.quotes[0].id), id = site?.id ?? st.sites.at(-1).id, n = st.jobs.length;
  E.advance(st, 14000);
  E.nextDay(st);
  const c = E.rewind(st);
  assert.deepEqual([c.date, c.now, c.jobs.length, c.machines.length, c.quotes[0].state], ['2026-12-25', 36720, n, st.machines.length, 'won']);
  assert.equal(E.byId(c.machines, 'a1').secs.L13, 55);
  assert.equal(c.stock.find(s => s.dia === 13 && s.len === 6000).min, 77);
  assert.ok(c.jobs.some(j => j.siteId === id));
  assert.equal(st.date > c.date, true); // 元のデータは書き換えない
  E.readBackup(E.makeBackup(c));
});

test('見積：加工ごとの単価と、運賃・値引きの行が合計と粗利に入る', () => {
  const st = R.sample('2026-12-25'), extras = [{ name: '運賃', yen: 20000 }, { name: '値引き', yen: -3000 }];
  const items = [Q0.items[0], { ...Q0.items[1], v: 200000 }], v = { ...Q0, items, extras };
  const q = E.makeQuote(st, v), yen = (x, p) => Math.round(p * Math.round(E.jobWeight(x) * 10) / 10000);
  assert.deepEqual(q.items.map(x => x.yen), [yen(q.items[0], 180000), yen(q.items[1], 200000)]);
  assert.equal(q.sum, q.items[0].yen + q.items[1].yen + 17000);
  const r = E.checkQuote(st, { ...v, sell: q.sell });
  assert.deepEqual([r.sell, r.gross], [q.sum, q.sum - r.cost]);
  E.readBackup(E.makeBackup(st));
  assert.equal(E.sellOf(st, E.acceptQuote(st, q.id)), q.sum);
  // 一式は、加工ごとの単価を使わない
  const s = E.makeQuote(st, { ...v, sell: { kind: 'sum', v: 100000 } });
  assert.deepEqual([s.sum, s.items.some(x => 'yen' in x || 'v' in x)], [117000, false]);
  assert.equal(E.sellOf(st, E.acceptQuote(st, s.id)), 117000);
  const bad = (ch, re) => assert.throws(() => E.makeQuote(st, { ...v, ...ch }), re);
  bad({ extras: [{ name: '', yen: 1 }] }, /名前/); bad({ extras: [{ name: '運賃', yen: NaN }] }, /金額/); bad({ extras: [{ name: '値引き', yen: -9999999 }] }, /0円以下/);
  bad({ extras: Array(11).fill(extras[0]) }, /10行/); bad({ items: [{ ...Q0.items[0], v: 0 }] }, /単価/);
});

test('見積と受注後の額がいつも合い、共通の単価だけなら1tあたりのまま。書類の重さは各行の合計', () => {
  const st = R.sample('2026-12-25'), sum = l => Math.round(l.reduce((a, x) => a + x, 0) * 10) / 10, r1 = x => Math.round(x * 10) / 10;
  for (let i = 0; i < 60; i++) {
    const items = [0, 1, 2].map(k => ({ part: 'a', shape: 'L', dia: [10, 13, 16][k], g: 'SD295', dims: [700 + 37 * i + 11 * k, 210], count: 31 + 7 * i + k }));
    const q = E.makeQuote(st, { ...Q0, name: 'n' + i, items, sell: { kind: 'ton', v: 98765 } });
    assert.equal(q.kg, sum(q.items.map(x => r1(E.jobWeight(x)))));
    const s = E.acceptQuote(st, q.id);
    assert.deepEqual([s.sell, E.sellOf(st, s)], [{ kind: 'ton', v: 98765 }, q.sum]);
    const n = E.noteOf(st, s);
    assert.deepEqual([n.kg, sum(n.rows.map(x => x.kg)), sum(Object.values(n.by))], [q.kg, q.kg, q.kg]);
  }
});

test('見積の有効期限の初めの値は、出荷日より前で、長くても30日後', () => {
  const st = R.sample('2026-12-25');
  assert.deepEqual([E.quoteDate(st), E.quoteUntil(st, '2027-01-08')], ['2027-01-08', '2027-01-07']);
  assert.equal(E.quoteUntil(st, '2027-01-04'), '2026-12-28'); // 年末年始の休みをとばす
  assert.equal(E.quoteUntil(st, '2027-03-31'), '2027-01-24');
  assert.equal(E.quoteUntil(st, '2026-12-25'), '2026-12-25'); // 今日より前にはしない
  for (let i = 0, d = '2026-01-01'; i < 370; i += 5, d = E.addDays(d, 5)) { const q = R.sample(d).quotes[0]; assert.ok(q.until < q.date && !E.quoteSoon(R.sample(d), q), d); }
});

test('請求書に、元の見積の番号と、運賃や値引きを含むことを書く', () => {
  const run = (ch, after) => {
    const st = R.sample('2026-12-25'), q = E.makeQuote(st, { ...Q0, ...ch }), s = E.acceptQuote(st, q.id);
    after?.(st, s);
    Object.assign(s, { shippedAt: 40000, shippedOn: st.date });
    const x = E.makeBill(st, 'k1', { sites: [s.id], date: st.date, due: '2027-01-31' }).items[0];
    E.readBackup(E.makeBackup(st));
    return [x.quote === q.no, x.incl, x.yen === q.sum];
  };
  const extras = [{ name: '運賃', yen: 15000, fare: true }, { name: '値引き<特>', yen: -5000 }];
  assert.deepEqual(run({ extras }), [true, '運賃・値引き<特>', true]);
  assert.deepEqual(run({}), [true, undefined, true]);
  assert.deepEqual(run({ extras }, (st, s) => E.setSell(st, s.id, { kind: 'sum', v: 100000 })), [false, undefined, false]);
});

test('見積の有効期限は、材料を取り寄せて加工する日数を引いて決める', () => {
  const st = R.sample('2026-12-25'), q = st.quotes[0], arr = [];
  // 期限の日に受注して発注しても、材料は出荷の前の日までに届く
  assert.ok(q.until < '2027-01-07', q.until);
  const c = structuredClone(st); c.date = q.until; c.orders = []; for (const s of c.stock) s.qty = 0;
  for (const x of E.checkQuote(c, { ...q, sell: null }).short) arr.push(x.arrive);
  assert.ok(arr.length && arr.every(d => d < q.date), arr.join());
  // 本数が多いほど早くなる。今日でも遅ければ null で、初めの値は今日
  const one = n => [{ part: 'x', shape: 'I', dia: 22, g: 'SD345', dims: [4000], count: n }];
  assert.ok(E.quoteLast(st, '2027-02-26', one(3000)) < E.quoteLast(st, '2027-02-26', one(10)));
  assert.deepEqual([E.quoteLast(st, st.date, one(10)), E.quoteUntil(st, st.date, one(10))], [null, st.date]);
  // 連休の前は、カレンダーで3日より前でも知らせる
  assert.deepEqual(['2026-12-24', '2026-12-28', '2027-01-04', '2027-01-05', '2027-01-20'].map(until => E.quoteSoon(st, { until })), [true, true, true, false, false]);
  assert.deepEqual(['2026-12-25', '2026-12-28', '2027-01-03', '2027-01-04'].map(until => E.quoteLeft(st, { until })), [0, 2, 2, 3]);
});

test('仕入れ先が決まっていない材料は、一番遅い仕入れ先に合わせて有効期限を出す', () => {
  const st = R.sample('2026-12-25'), it = (dia, g) => [{ part: 'x', shape: 'I', dia, g, dims: [4000], count: 40 }];
  assert.deepEqual(E.quoteNeeds(st, it(25, 'SD490')).none.map(x => x.g), ['SD490']);
  assert.equal(E.quoteNeeds(st, it(22, 'SD345')).none.length, 0);
  assert.ok(E.quoteUntil(st, '2027-01-08', it(25, 'SD490')) <= E.quoteUntil(st, '2027-01-08', it(22, 'SD345')));
  assert.ok(E.quoteUntil(st, '2027-01-08', it(25, 'SD490')) < '2027-01-07');
});

test('時間を戻しても、見積から受注した現場の売値は消さず、請求書に見積の番号が付く', () => {
  let st = R.sample('2026-12-25');
  const q = E.makeQuote(st, { ...Q0 }), id = E.acceptQuote(st, q.id).id;
  const ship = () => Object.assign(E.byId(st.sites, id), { shippedAt: 40000, shippedOn: st.date });
  ship();
  st = E.rewind(st) || st;
  assert.equal(E.byId(st.sites, id).shippedAt, null);
  assert.deepEqual(E.byId(st.sites, id).sell, q.sell);
  ship();
  assert.equal(E.makeBill(st, 'k1', { sites: [id], date: st.date, due: '2027-01-31' }).items[0].quote, q.no);
});

// 絵符のQRコード。作る側とは別の書き方で読み取って、元の番号に戻るかを確かめる
function readQr(m) {
  const N = 21, A = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';
  const eye = ['1111111', '1000001', '1011101', '1011101', '1011101', '1000001', '1111111'];
  for (const [oy, ox] of [[0, 0], [0, 14], [14, 0]]) eye.forEach((r, y) => assert.equal(m[oy + y].slice(ox, ox + 7).join(''), r));
  for (let i = 0; i < 8; i++) for (const [y, x] of [[7, i], [i, 7], [7, 20 - i], [i, 13], [13, i], [20 - i, 7]]) assert.equal(m[y][x], 0, `まわりの白 ${y},${x}`);
  for (let i = 8; i < 13; i++) assert.deepEqual([m[6][i], m[i][6]], [1 - i % 2, 1 - i % 2]);
  assert.equal(m[13][8], 1);
  const f1 = [0, 1, 2, 3, 4, 5, 7, 8].map(x => m[8][x]).concat([7, 5, 4, 3, 2, 1, 0].map(y => m[y][8])).join('');
  const f2 = [20, 19, 18, 17, 16, 15, 14].map(y => m[y][8]).concat([13, 14, 15, 16, 17, 18, 19, 20].map(x => m[8][x])).join('');
  assert.equal(f1, f2);
  const mask = ['011010101011111', '011000001101000', '011111100110001', '011101000000110', '010010010110100', '010000110000011', '010111011011010', '010101111101101'].indexOf(f1); // 規格の表（誤り訂正Q）
  assert.ok(mask >= 0, f1);
  const flip = (i, j) => [(i + j) % 2, i % 2, j % 3, (i + j) % 3, (Math.floor(i / 2) + Math.floor(j / 3)) % 2, (i * j) % 2 + (i * j) % 3, ((i * j) % 2 + (i * j) % 3) % 2, ((i + j) % 2 + (i * j) % 3) % 2][mask] === 0;
  const fixed = (y, x) => y === 6 || x === 6 || (y < 9 && (x < 9 || x > 12)) || (y > 12 && x < 9);
  let s = '';
  [20, 18, 16, 14, 12, 10, 8, 5, 3, 1].forEach((c, k) => { for (let i = 0; i < N; i++) for (const x of [c, c - 1]) { const y = k % 2 ? i : 20 - i; if (!fixed(y, x)) s += m[y][x] ^ flip(y, x); } });
  assert.equal(s.length, 208);
  const w = s.match(/.{8}/g).map(x => parseInt(x, 2));
  // 誤り訂正の確かめ：正しい符号なら、αの0〜12乗を入れた値がすべて0になる
  const ex = [1]; for (let i = 1; i < 255; i++) ex.push(ex[i - 1] * 2 > 255 ? ex[i - 1] * 2 ^ 285 : ex[i - 1] * 2);
  for (let r = 0; r < 13; r++) assert.equal(w.reduce((a, x) => (a ? ex[(ex.indexOf(a) + r) % 255] : 0) ^ x, 0), 0, 'αの' + r + '乗');
  assert.equal(s.slice(0, 4), '0010');
  let n = parseInt(s.slice(4, 13), 2), p = 13, out = '';
  for (; n > 1; n -= 2, p += 11) { const v = parseInt(s.slice(p, p + 11), 2); out += A[Math.floor(v / 45)] + A[v % 45]; }
  return n ? out + A[parseInt(s.slice(p, p + 6), 2)] : out;
}
test('絵符のQRコードを読むと、元の番号に戻る', async () => {
  const { qr, ecc } = await import('./src/lib/qr.js');
  // よく知られた例（HELLO WORLD、型番1-M）の誤り訂正と同じになる
  assert.deepEqual(ecc([32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17], 10), [196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
  const seen = R.sample('2026-12-25');
  for (const t of [...seen.jobs.flatMap(R.bundles).map(u => u.tag), '0001', '0003-1', '9999-99', '12345-12', 'ABC-123 $%*+./:', '1234567890123456']) assert.equal(readQr(qr(t)), t);
  for (let i = 1; i < 10000; i += 37) { const t = String(i).padStart(4, '0') + '-' + (i % 99 + 1); assert.equal(readQr(qr(t)), t); }
  for (const t of ['', 'あ', '12345678901234567']) assert.throws(() => qr(t));
});

test('絵符の番号：QRコードの頭文字と4けたで、ほかの札の数字と見分ける', () => {
  const st = R.sample('2026-12-25'), f = x => { const r = R.parseTag(st, x); return [r.job?.id, r.bundle]; }, id = st.jobs[0].id;
  for (const x of ['TB-0001-2', 'tb-0001-2', 'ＴＢ－０００１－２', '0001-2', ' 0001ー2 ']) assert.deepEqual(f(x), [id, 2], x);
  assert.deepEqual(f('TB-0001'), [id, null]);
  assert.match(R.parseTag(st, '1-2').bad, /0001-2 のように4けた/);
  assert.match(R.parseTag(st, 'XTB-0001').bad, /「XTB-0001」は/); // 読んだ文字をそのまま出す
  for (const x of ['0001TB-', 'TB-TB-0001', 'https://example.com/1', 'EF-0001-1', 'ABC']) { assert.equal(f(x)[0], undefined); assert.match(R.parseTag(st, x).bad, /タバネの絵符の番号ではありません/); }
  assert.throws(() => R.loadTag(st, st.sites[0].id, 'LOT 12345'), /タバネの絵符の番号ではありません/);
  assert.equal(R.parseTag(st, '').bad, '');
});

test('取り消した請求書：出荷ごとに直前の番号へ差し替え、宛先のまちがいなら請求先を変えられる', () => {
  const st = E.sample('2026-12-25'), o = { date: '2026-12-31', due: '2027-01-31' };
  for (const id of ['s1', 's3']) { const s = E.byId(st.sites, id); s.shippedAt = 40000; s.shippedOn = st.date; }
  const first = E.makeBill(st, 'k1', { ...o, sites: ['s1', 's3'] });
  assert.throws(() => E.setBillTo(st, 's1', 'k2'), /選んで/); // 請求済みは変えられない
  E.cancelBill(st, first.no, '宛先のまちがい');
  assert.deepEqual(E.makeBill(st, 'k1', { ...o, sites: ['s1'] }).re, [first.no]);
  E.setBillTo(st, 's3', 'k2');
  assert.equal(E.makeBill(st, 'k2', { ...o, sites: ['s3'] }).re, undefined); // 別の会社に出した番号は載せない
  E.readBackup(E.makeBackup(st));
  const b = E.sample('2026-12-25');
  for (const id of ['s1', 's3']) { const s = E.byId(b.sites, id); s.shippedAt = 40000; s.shippedOn = b.date; }
  const x = E.makeBill(b, 'k1', { ...o, sites: ['s1', 's3'] });
  E.cancelBill(b, x.no, '出荷の選びまちがい');
  const [p, q] = [['s1'], ['s3']].map(sites => E.makeBill(b, 'k1', { ...o, sites }));
  assert.deepEqual([p.re, q.re], [[x.no], [x.no]]); // 分けて作り直しても、両方に載る
  assert.equal(E.reTxt(b, q), `${x.no} の一部（${q.items[0].name}）の差し替え`);
  assert.equal(E.reTxt(st, st.bills.find(b => b.re)).includes('一部'), true);
  const c = E.sample('2026-12-25'), s = E.byId(c.sites, 's1'); s.shippedAt = 40000; s.shippedOn = c.date;
  assert.throws(() => E.setBillTo(c, 's1', 'k2'), /選んで/); // 取り消したことがない出荷は変えられない
});

test('取り消した出荷：請求先を変えても額はそのまま、もう請求しないことも選べる', () => {
  const st = E.sample('2026-12-25'), o = { date: '2026-12-31', due: '2027-01-31' };
  for (const id of ['s1', 's3']) { const s = E.byId(st.sites, id); s.shippedAt = 40000; s.shippedOn = st.date; }
  const s1 = E.byId(st.sites, 's1'), yen = E.sellOf(st, s1), a = E.makeBill(st, 'k1', { ...o, sites: ['s1', 's3'] });
  E.cancelBill(st, a.no, '宛先のまちがい');
  assert.equal(E.billAfter(st, a).left, 2);
  E.setBillTo(st, 's1', 'k2');
  assert.equal(E.sellOf(st, s1), yen); // 単価の違う会社に変えても、額は動かない
  const b = E.makeBill(st, 'k2', { ...o, sites: ['s1'] });
  assert.deepEqual(E.billAfter(st, a), { to: [{ no: b.no, to: b.to, n: 1 }], stop: [], left: 1 });
  E.cancelBill(st, b.no, '二重に請求した', '', ['s1']);
  assert.deepEqual(E.unbilled(st).map(s => s.id), ['s3']);
  assert.throws(() => E.makeBill(st, 'k2', { ...o, sites: ['s1'] }), /選んで/);
  assert.throws(() => E.setBillTo(st, 's1', 'k1'), /選んで/);
  const r = E.readBackup(E.makeBackup(st)), back = r.st || r;
  assert.deepEqual(E.billAfter(back, back.bills.find(b => b.no === a.no)).stop, ['s1']); // 控えから戻しても残る
  assert.equal(E.byId(E.rewind(st).sites, 's1').noBill, undefined);
  E.billAgain(st, ['s1']);
  assert.equal(E.unbilled(st).length, 2);
});
test('見積の番号は、見積と同じ会社あての請求書だけに載せる', () => {
  const st = E.sample('2026-12-25'), s = E.acceptQuote(st, st.quotes[0].id), o = { date: st.date, due: '2027-01-31', sites: [s.id] };
  s.shippedAt = 40000; s.shippedOn = st.date;
  const a = E.makeBill(st, s.client, o);
  assert.equal(a.items[0].quote, st.quotes[0].no);
  E.cancelBill(st, a.no, '宛先のまちがい');
  const other = st.clients.find(c => c.id !== s.client).id;
  E.setBillTo(st, s.id, other);
  const b = E.makeBill(st, other, o);
  assert.deepEqual([b.items[0].quote, b.items[0].incl, b.sum], [undefined, undefined, a.sum]);
});

test('締め日と支払条件：出荷日から締め日、締め日から支払期限が決まる', () => {
  const c = (close, payM, payD) => ({ close, payM, payD });
  assert.deepEqual(['2026-12-20', '2026-12-21', '2027-01-31'].map(d => E.closeOf(c(20, 1, 31), d)), ['2026-12-20', '2027-01-20', '2027-02-20']);
  assert.deepEqual([E.closeOf(c(31, 1, 31), '2027-02-10'), E.payDue(c(31, 1, 31), '2027-01-31'), E.payDue(c(20, 2, 10), '2026-12-20'), E.payDue(c(10, 0, 25), '2026-12-10')], ['2027-02-28', '2027-02-28', '2027-02-10', '2026-12-25']);
  assert.equal(E.termsTxt(c(20, 2, 10)), '20日締め、翌々月10日払い');
  const st = E.sample('2026-12-25');
  assert.equal(E.termsTxt(st.clients[0]), '月末締め、翌月末払い');
  assert.throws(() => E.setParty(st, 'clients', 'k1', { payM: 0 }), /当月払い/);
  assert.throws(() => E.setParty(st, 'clients', 'k1', { close: 7 }), /選んで/);
  E.setParty(st, 'clients', 'k1', { close: 20 });
  for (const [id, d] of [['s1', '2026-12-18'], ['s3', '2026-12-22']]) Object.assign(E.byId(st.sites, id), { shippedAt: 40000, shippedOn: d });
  assert.deepEqual(E.closings(st, 'k1'), [{ d: '2026-12-20', sites: ['s1'] }, { d: '2027-01-20', sites: ['s3'] }]);
});
test('入金：一部、手数料、入れすぎ、期限すぎ、取り消し', () => {
  const st = E.sample('2026-12-25'), [a] = E.overdue(st), t = a.total;
  assert.deepEqual([E.overdue(st).length, E.unpaid(st).length, a.due], [1, 2, '2026-11-30']);
  assert.throws(() => E.removeParty(st, 'clients', a.client), /削除できません/);
  assert.throws(() => E.addPay(st, a.no, { d: '2026-12-26', yen: 1 }), /今日まで/);
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: t + 1 }), /多くなって/);
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: 0 }), /1円以上/);
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: 1000, gap: '振込手数料' }), /手数料にはできません/);
  E.addPay(st, a.no, { d: st.date, yen: 100000 });
  assert.equal(E.owed(a), t - 100000);
  assert.throws(() => E.cancelBill(st, a.no, '金額のまちがい'), /入金の記録/);
  E.addPay(st, a.no, { d: st.date, yen: t - 100000 - 660, gap: '振込手数料' });
  assert.deepEqual([E.owed(a), a.pays[1].fee, E.overdue(st).length], [0, 660, 0]);
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: 1 }), /もう全額/);
  E.readBackup(E.makeBackup(st));
  assert.equal(E.owed(E.rewind(st).bills.find(b => b.no === a.no)), t); // 時間を戻すと、その間の入金も戻る
  E.dropPay(st, a.no, 1); E.dropPay(st, a.no, 0);
  E.cancelBill(st, a.no, '金額のまちがい');
  assert.equal(E.owed(a), 0);
  const x = E.sample('2026-12-25'); x.bills[0].pays = [{ d: '2026-12-01', yen: 9e9, fee: 0, cut: 0, why: '' }];
  assert.throws(() => E.readBackup(E.makeBackup(x)), /壊れて/);
  const old = E.sample('2026-12-25'); for (const c of old.clients) delete c.close; for (const b of old.bills) delete b.pays;
  E.readBackup(E.makeBackup(old)); // 前の形のデータも読める
});

test('もう請求しない出荷は、請求書の中の出荷ごとに選べる', () => {
  const st = E.sample('2026-12-25');
  for (const id of ['s1', 's3']) Object.assign(E.byId(st.sites, id), { shippedAt: 40000, shippedOn: st.date });
  const b = E.makeBill(st, 'k1', { date: st.date, due: '2027-01-31', sites: ['s1', 's3'] });
  E.cancelBill(st, b.no, '二重に請求した', '', ['s3']);
  assert.deepEqual(E.billAfter(st, b), { to: [], stop: ['s3'], left: 1 });
  assert.deepEqual(E.unbilled(st).map(s => s.id), ['s1']);
});

test('入金：手数料のほかの差し引きと、銀行の休みをはさむ支払期限', () => {
  const st = E.sample('2026-12-25'), [a] = E.overdue(st), t = a.total;
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: t - 5000, gap: 'その他' }), /理由/);
  assert.throws(() => E.addPay(st, a.no, { d: st.date, yen: t - 5000, gap: 'なぞ' }), /選んで/);
  E.addPay(st, a.no, { d: st.date, yen: t - 5000, gap: '協力会費など' });
  assert.deepEqual([E.owed(a), a.pays[0].fee, a.pays[0].cut, a.pays[0].why], [0, 0, 5000, '協力会費など']);
  E.dropPay(st, a.no, 0);
  E.addPay(st, a.no, { d: st.date, yen: t, gap: '振込手数料' });
  assert.deepEqual([a.pays[0].fee, a.pays[0].cut, a.pays[0].why], [0, 0, '']);
  E.readBackup(E.makeBackup(st));
  assert.deepEqual(['2026-12-31', '2027-01-31', '2026-11-30', '2027-05-01'].map(E.payLimit), ['2027-01-04', '2027-02-01', '2026-11-30', '2027-05-06']);
  const w = E.unpaid(st)[0]; // 12/31期限
  assert.deepEqual(['2027-01-04', '2027-01-05'].map(date => E.isLate({ ...st, date }, w)), [false, true]);
  E.setParty(st, 'clients', 'k1', { payM: 3 });
  assert.equal(E.termsTxt(st.clients[0]), '月末締め、3か月後の末払い');
});

test('この束をたどる：使った材料と、加工の前後に変わったことを記録から集める', () => {
  const st = R.sample('2026-12-26'), j7 = E.byId(st.jobs, 'j7');
  assert.deepEqual([E.bundleTrace(st, E.byId(st.jobs, 'j9')).mats, E.bundleTrace(st, E.byId(st.jobs, 'j9')).ev], [[], []]); // 始めていない加工
  for (let i = 0; i < 4; i++) E.advance(st, 3600);
  const kinds = j => E.bundleTrace(st, j).ev.map(e => e.k);
  assert.deepEqual(kinds(j7), ['set', 'set', 'stop']);
  assert.equal(E.bundleTrace(st, j7).ev[2].sec, null); // まだ止まっている
  E.resume(st, 'b1');
  assert.ok(E.bundleTrace(st, j7).ev[2].sec > 0);
  E.addDefect(st, { jobId: 'j7', mid: 'b1', n: 1, why: '角度', at: 'work' });
  assert.equal(kinds(j7).at(-1), 'bad');
  assert.ok(!kinds(E.byId(st.jobs, 'j6')).includes('stop')); // ほかの機械の停止は入れない
  let t = E.bundleTrace(st, j7);
  assert.deepEqual([t.own, t.mats.map(x => x.heat), t.steps[0].first], [false, ['H25-010'], null]);
  E.setHeat(st, 'j7', 'X-1');
  t = E.bundleTrace(st, j7);
  assert.deepEqual([t.own, t.mats], [true, [{ heat: 'X-1', lot: null }]]);
  // 間に入った別の加工の停止は、この加工には入れない
  const n = kinds(j7).filter(k => k === 'stop').length, z = st.trace.filter(r => r.m === 'b1').at(-1).t1;
  st.trace.push({ d: st.date, m: 'b1', id: 'j9', t0: z + 900, t1: z + 1200 }, { d: st.date, m: 'b1', id: 'j7', t0: z + 1200, t1: z + 1500 });
  st.errors.push({ d: st.date, machineId: 'b1', reason: '材料の絡み', t0: z + 300, t1: z + 600 });
  assert.equal(kinds(j7).filter(k => k === 'stop').length, n);
  // 前の日に直して、次の日の最初に動いたのがこの加工なら入れる
  const y = R.sample('2026-12-26'), j9 = E.byId(y.jobs, 'j9');
  y.trace.push({ d: '2026-12-25', m: 'c1', id: 'j6', t0: 50000, t1: 51000 }, { d: '2026-12-26', m: 'c1', id: 'j9', t0: 28800, t1: 30000 });
  y.trace = y.trace.filter(r => r.m !== 'c1' || r.id === 'j9' || r.d < '2026-12-26');
  y.errors.push({ d: '2026-12-25', machineId: 'c1', reason: '部品の交換', t0: 51000, t1: 52000 });
  assert.deepEqual(E.bundleTrace(y, j9).ev.filter(e => e.k === 'stop').map(e => [e.d, e.before]), [['2026-12-25', true]]);
  assert.ok(!E.bundleTrace(y, E.byId(y.jobs, 'j6')).ev.some(e => e.k === 'stop'));
  // 担当が途中で変わった。日だけが分かる
  st.records.push({ d: st.date, machineId: 'b1', op: '高橋', jobId: 'j7', n: 1, tags: 0 });
  const op = E.bundleTrace(st, j7).ev.find(e => e.k === 'op');
  assert.deepEqual([op.from, op.to, op.t], ['鈴木', '高橋', null]);
});
test('この束をたどる：絵符と納品書の番号から探し、分納した加工は分ける前の記録を見る', () => {
  const st = R.sample('2026-12-26');
  for (let i = 0; i < 9; i++) E.advance(st, 3600);
  assert.deepEqual(E.findTrace(st, 'TB-0007-2'), { site: 's2', jobs: ['j7'], tag: '0007-2' });
  for (const [no, re] of [['', /入れてください/], ['7', /形が違います/], ['N20261226-1', /納品書なら/], ['0007-9', /絵符はありません/], ['9999', /絵符はありません/], ['20261226-1', /納品書はありません/]]) assert.throws(() => E.findTrace(st, no), re);
  for (const u of st.jobs.filter(j => j.siteId === 's1').flatMap(E.bundles)) E.loadTag(st, 's1', u.tag);
  E.ship(st, 's1');
  assert.deepEqual(E.findTrace(st, E.byId(st.sites, 's1').note.no).jobs, st.jobs.filter(j => j.siteId === 's1').map(j => j.id));
  const j = E.byId(st.jobs, 'j1'), was = E.bundleTrace(st, j), key = E.bundles(j)[1].key;
  E.splitSite(st, j.siteId, [key], { date: '2026-12-28', due: 36000 });
  const x = st.jobs.find(y => y.root === 'j1');
  assert.deepEqual([E.bundleTrace(st, x).ev, E.bundleTrace(st, x).mats], [was.ev, was.mats]);
});
test('入金の日付は、請求書より前にできない', () => {
  const st = E.sample('2026-12-25'), [a] = E.overdue(st);
  assert.throws(() => E.addPay(st, a.no, { d: '2026-10-30', yen: 1 }), /請求書より前/);
  E.addPay(st, a.no, { d: '2026-10-31', yen: 1 });
  Object.assign(E.byId(st.sites, 's1'), { shippedAt: 40000, shippedOn: st.date });
  const b = E.makeBill(st, 'k1', { sites: ['s1'], date: '2026-12-31', due: '2027-01-31', close: '2026-12-31' });
  assert.equal(b.close, '2026-12-31');
  E.addPay(st, b.no, { d: st.date, yen: 1 }); // 先の日付の請求書でも、作った日からは記録できる
});

test('銀行で使える文字：全角やひらがなは直し、漢字は断る', () => {
  const k = v => E.bankKana(v, 30, '名義');
  assert.equal(k('カ）みほんスチール　ショップ'), 'ｶ)ﾐﾎﾝｽﾁ-ﾙ ｼﾖﾂﾌﾟ');
  assert.equal(k('ｶ)ｶﾞｷﾞ abc'), 'ｶ)ｶﾞｷﾞ ABC');
  assert.throws(() => k('見本'), /使えません/);
  assert.throws(() => k('A「B'), /使えません/);
  assert.throws(() => E.bankKana('ガ'.repeat(8), 15, '銀行名'), /15文字/);
});
test('仕入れ先への支払い：入荷を締め日でまとめ、請求書の額と照らす', () => {
  const st = E.sample('2026-12-25'), [g] = E.dueGroups(st, 'v4'), { calc } = E.dueCalc(g.lots), o = { close: g.d, lots: g.lots.map(x => x.id), due: '2027-01-31' };
  assert.equal(g.d, '2026-12-31');
  assert.equal(E.lotYen(g.lots[0]), E.orderYen(g.lots[0]));
  assert.throws(() => E.makeDue(st, 'v4', { ...o, total: calc + 1 }), /理由/);
  assert.throws(() => E.makeDue(st, 'v4', { ...o, total: calc + 1, why: 'その他' }), /理由/);
  assert.throws(() => E.makeDue(st, 'v4', { ...o, total: 0 }), /1円以上/);
  const p = E.makeDue(st, 'v4', { ...o, total: calc, why: '値引き' });
  assert.deepEqual([p.why, E.dueGroups(st, 'v4').length], ['', 0]);
  assert.throws(() => E.makeDue(st, 'v4', { ...o, total: calc }), /選んで/); // 二重に払わない
  E.dropDue(st, p.no);
  assert.equal(E.dueGroups(st, 'v4').length, 1);
  st.lots.find(x => x.vid === 'v4').price = null;
  assert.equal(E.dueCalc(E.dueGroups(st, 'v4')[0].lots).calc, null);
  assert.equal(E.makeDue(st, 'v4', { ...o, total: 500 }).why, '単価が未定');
  // 届いた材料は、発注した時の単価で残る
  const n = st.lots.length, ord = E.order(st, { dia: 13, len: 6000, qty: 10, vendor: 'v3' });
  E.setPrice?.(st, 'v3', 13, 6000, 999999, 'SD295');
  E.arrive(st, ord.id);
  assert.deepEqual([st.lots[n].vid, st.lots[n].price], ['v3', ord.price]);
});
test('振込ファイル：全銀協規定形式の120文字の行になり、合計が合う', () => {
  const st = E.sample('2026-12-25'), W = E.waiting(st), nos = W.map(p => p.no);
  assert.deepEqual([W.length, W[0].due, E.sendDay(st, W[0].due)], [2, '2026-12-31', '2026-12-30']); // 12/31は銀行の休み
  assert.throws(() => E.makeSend(st, { dues: nos, on: '2026-12-31' }), /休み/);
  assert.throws(() => E.makeSend(st, { dues: nos, on: '2026-12-24' }), /今日以降/);
  assert.throws(() => E.makeSend(st, { dues: [], on: '2026-12-30' }), /選んで/);
  const c = structuredClone(st); E.setAcc(c, 'v3', { num: '' });
  assert.throws(() => E.makeSend(c, { dues: nos, on: '2026-12-30' }), /見本鋼材の振込先の口座番号/);
  assert.equal(c.sends.length, 0);
  st.dues.push({ ...W[0], no: 'R9' }); // 同じ仕入れ先は1件にまとめる
  const f = E.makeSend(st, { dues: [...nos, 'R9'], on: '2026-12-30' }), l = E.zengin(f), cut = (s, a, b) => s.slice(a - 1, b);
  assert.deepEqual(l.map(x => [x.length, x[0]]), [[120, '1'], [120, '2'], [120, '2'], [120, '8'], [120, '9']]);
  // 位置は、公開されている銀行の仕様書のとおり（1から数える）
  assert.deepEqual([cut(l[0], 2, 3), cut(l[0], 5, 14), cut(l[0], 15, 54).trim(), cut(l[0], 55, 58), cut(l[0], 59, 62), cut(l[0], 78, 80), cut(l[0], 96, 96), cut(l[0], 97, 103)], ['21', '0000000001', 'ｶ)ﾐﾎﾝﾃﾂｷﾝｶｺｳ', '1230', '9999', '009', '2', '0000009']);
  const r = f.rows[0];
  assert.deepEqual([cut(l[1], 2, 5), cut(l[1], 6, 20).trim(), cut(l[1], 21, 23), cut(l[1], 24, 38).trim(), cut(l[1], 43, 43), cut(l[1], 44, 50), cut(l[1], 51, 80).trim(), +cut(l[1], 81, 90), cut(l[1], 91, 91) + cut(l[1], 112, 112)], ['9999', 'ﾐﾎﾝ', '001', 'ﾋｶﾞｼ', '2', '0000001', 'ｶ)ﾐﾎﾝｺｳｻﾞｲ', r.yen, '07']);
  assert.equal(r.yen, W[0].total * 2);
  assert.deepEqual([+cut(l[3], 2, 7), +cut(l[3], 8, 19)], [2, st.dues.reduce((a, p) => a + p.total, 0)]);
  const b = E.zenginBytes(f);
  assert.equal(b.length, 122 * 5);
  assert.equal(new TextDecoder('shift_jis').decode(b), l.join('\r\n') + '\r\n');
  assert.equal(E.waiting(st).length, 0);
  assert.throws(() => E.makeSend(st, { dues: nos, on: '2026-12-30' }), /選んで/); // 二重に振り込まない
  E.setAcc(st, 'v3', { holder: 'ベツ' });
  assert.deepEqual(E.zengin(f), l); // 作った時の口座のまま
  const back = E.readBackup(E.makeBackup(st)).st;
  assert.deepEqual(back.sends, st.sends);
  const re = E.rewind(st);
  assert.deepEqual([re.sends.length, E.waiting(re).length], [0, 3]);
  E.cancelSend(st, f.no);
  assert.throws(() => E.makeSend(st, { dues: nos, on: '2026-12-30' }), /電話/); // 口座が変わったら、確かめるまで作れない
  assert.equal(E.waiting(st).length, 3);
  E.confirmAcc(st, 'v3');
  assert.notEqual(E.makeSend(st, { dues: nos, on: '2026-12-30' }).no, f.no);
});
test('振込先の口座：けた数をそろえ、違う形は断る', () => {
  const st = E.sample('2026-12-25');
  E.setAcc(st, 'v3', { num: '１２３', bank: '0999', holder: 'かぶ' });
  assert.deepEqual([st.vendors[0].acc.num, st.vendors[0].acc.holder], ['0000123', 'ｶﾌﾞ']);
  for (const ch of [{ bank: '99' }, { branch: '12a' }, { num: '12345678' }, { kind: '3' }]) assert.throws(() => E.setAcc(st, 'v3', ch));
  assert.throws(() => E.setAcc(st, '', { kind: '4' }));
  const bad = structuredClone(st); bad.vendors[0].acc.holder = '見本';
  assert.throws(() => E.readBackup(E.makeBackup(bad)), /壊れている/);
});

test('振込手数料：引く約束の仕入れ先だけ、1件につき1回引く', () => {
  const st = E.sample('2026-12-25'), W = E.waiting(st), [a, b] = W;
  E.setParty(st, 'vendors', a.vendor, { cutFee: true });
  st.dues.push({ ...a, no: 'R9' });
  const f = E.makeSend(st, { dues: [a.no, b.no, 'R9'], on: '2026-12-30' });
  assert.deepEqual(f.rows.map(r => [r.yen, r.fee]), [[a.total * 2 - 660, 660], [b.total, 0]]);
  assert.equal(+E.zengin(f)[3].slice(7, 19), a.total * 2 - 660 + b.total);
  E.cancelSend(st, f.no);
  st.dues.find(p => p.no === a.no).total = 660;
  assert.throws(() => E.makeSend(st, { dues: [a.no], on: '2026-12-30' }), /0円以下/);
  assert.throws(() => E.setAcc(st, '', { fee: -1 }), /手数料/);
});
test('口座の変更：前の口座を残し、確かめるまで知らせる', () => {
  const st = E.sample('2026-12-25'), v = st.vendors[0], was = { ...v.acc };
  E.setAcc(st, v.id, { num: '7777777' }); E.setAcc(st, v.id, { holder: 'ベツノカイシヤ' });
  assert.deepEqual([E.accAsk(v).old, v.accNew.d], [was, st.date]); // 続けて変えても、残るのは変える前の口座
  E.readBackup(E.makeBackup(st));
  E.setAcc(st, v.id, was);
  assert.equal(E.accAsk(v), null); // 元に戻したら、変わっていない
  E.setAcc(st, v.id, { num: '7777777' }); E.confirmAcc(st, v.id);
  assert.equal(E.accAsk(v), null);
  E.setAcc(st, v.id, { num: '8888888' });
  assert.equal(E.accAsk(v).old.num, '7777777');
  const n = E.addParty(st, 'vendors', '見本メタル');
  E.setAcc(st, n.id, { bank: '9999', num: '1' });
  assert.equal(E.accAsk(n), null); // 初めて入れるときは知らせない
});

test('仕入れ先が未定の入荷：支払いから漏れないよう知らせ、決めると締め日の分に入る', () => {
  const st = E.sample('2026-12-25'), n = E.dueGroups(st, 'v3')[0].lots.length;
  for (const qty of [20, 5]) { const o = E.order(st, { dia: 10, len: 6000, qty }); E.arrive(st, o.id); }
  const [a, b] = E.orphans(st);
  assert.deepEqual([a.vid, a.price, E.orphans(st).length], ['', null, 2]);
  assert.throws(() => E.setLotVendor(st, a.id, ''), /選んで/);
  E.setLotVendor(st, a.id, 'v3');
  assert.throws(() => E.skipLot(st, b.id), /理由/);
  assert.throws(() => E.skipLot(st, b.id, { why: 'その他' }), /30文字/);
  E.skipLot(st, b.id, { why: 'その他', memo: 'サンプル "A"' });
  assert.deepEqual([b.noPay, E.skipped(st).length], [{ d: '2026-12-25', why: 'サンプル "A"' }, 1]);
  E.readBackup(E.makeBackup(st));
  E.unskipLot(st, b.id); assert.equal(E.orphans(st).length, 1);
  b.noPay = true; E.upgrade(st); assert.equal(E.orphans(st).length, 1); // 理由の無い古い記録は、決め直す
  E.skipLot(st, b.id, { why: '返品した' });
  assert.deepEqual([a.vendor, a.price, E.orphans(st).length, E.dueGroups(st, 'v3')[0].lots.length], ['見本鋼材', 112000, 0, n + 1]);
  // 支払いを扱う前のデータは、名前からつなぐ
  const old = E.sample('2026-12-25');
  for (const x of old.lots) { delete x.vid; delete x.price; }
  old.lots[0].vendor = 'もうない会社'; delete old.dues; delete old.sends;
  E.upgrade(old);
  assert.equal(E.orphans(old)[0].old, true); // 名前が合わない入荷も、払ったか分からない
  assert.deepEqual([E.orphans(old).length, E.dueGroups(old, 'v3')[0].lots.length], [1, n - 1]);
  E.setLotVendor(old, old.lots[0].id, 'v3');
  assert.ok(E.dueGroups(old, 'v3')[0].lots.every(x => x.old));
});
test('バックアップ：支払いと入荷とファイルのつながりが切れていたら断る', () => {
  const st = E.sample('2026-12-25'), [g] = E.dueGroups(st, 'v3');
  const p = E.makeDue(st, 'v3', { close: g.d, lots: g.lots.map(x => x.id), due: '2027-01-31', total: E.dueCalc(g.lots).calc });
  E.makeSend(st, { dues: [p.no], on: '2027-01-29' });
  E.readBackup(E.makeBackup(st));
  for (const f of [s => { s.dues.pop(); }, s => { delete s.lots.find(x => x.due).due; }, s => { s.sends.pop(); }, s => { delete s.dues.at(-1).send; }]) {
    const c = structuredClone(st); f(c);
    assert.throws(() => E.readBackup(E.makeBackup(c)), /壊れている/);
  }
});

test('歩留まり：分母は原価と同じ（出庫−戻した端材）。製品・端材・くずに分かれる', () => {
  const st = E.sample('2026-12-25'), j = structuredClone(st.jobs[0]);
  Object.assign(j, { dia: 13, g: 'SD295', len: 2500, count: 4, issued: [{ len: 6000, bars: 2 }], offcuts: [], siteId: st.jobs[0].siteId });
  let y = E.yieldSum(st, [j]);
  assert.deepEqual([+y.used.toFixed(2), y.back, +y.made.toFixed(1), +y.rate.toFixed(3)], [11.94, 0, 10, 0.838]);
  const t = E.yieldTip(st, j);
  assert.deepEqual([t.len, t.per, t.rest], [6000, 2, 1000]);
  assert.ok(!t.best || t.best.rate > y.rate);
  st.vendors[0].items.push({ dia: 13, g: 'SD295', len: 5000, price: 1 });
  assert.deepEqual([E.yieldTip(st, j).best.len, E.yieldTip(st, j).best.stock], [5000, false]);
  j.offcuts = [{ len: 1000, qty: 2 }]; // 端材を戻せば、くずは出ない
  y = E.yieldSum(st, [j]);
  assert.ok(y.scrap < 0.1 && y.rate > 0.99);
  j.offcuts = []; y = E.yieldSum(st, [j]);
  const c = E.scrapYen(st, [j]), mat = E.jobCost(st, j).mat;
  assert.ok(mat > 0 && Math.abs(c.yen - mat * (1 - y.rate)) < 1 && !c.miss.length); // 原価の材料費のうち、製品にならなかった分
  for (const v of st.vendors) v.items = [];
  assert.deepEqual(E.scrapYen(st, [j]), { yen: 0, miss: ['D13 SD295の材料'] });
  assert.equal(E.yieldSum(st, []).rate, null);
});
test('歩留まり：出庫した日を残す。前からのデータは、終わった日か今日とみなす', () => {
  const st = E.sample('2026-12-25'), l = st.jobs.filter(j => j.issued);
  assert.ok(l.length && l.every(j => j.issuedOn === '2026-12-25') && st.jobs.every(j => j.issued || !j.issuedOn));
  const y = E.yieldSum(st, l);
  assert.ok(Math.abs(y.used - y.made - y.back - y.scrap) < 0.1);
  for (const j of l) delete j.issuedOn;
  l[0].doneOn = '2026-12-24'; E.upgrade(st);
  assert.deepEqual([l[0].issuedOn, l[1].issuedOn], ['2026-12-24', '2026-12-25']);
  assert.ok(E.rewind(st).jobs.every(j => !j.issued === !j.issuedOn));
});

test('歩留まりのよい定尺：端材が増えるだけの長さは勧めない。わけは、くずを一番出した長さで出す', () => {
  const st = E.sample('2026-12-25'), j = { ...structuredClone(st.jobs[0]), dia: 13, g: 'SD295', len: 5400, count: 10, issued: [{ len: 11000, bars: 4 }, { len: 6000, bars: 2 }], offcuts: [] };
  st.stock = [7000, 11000].map(len => ({ dia: 13, g: 'SD295', len, qty: 99 })); st.vendors.forEach(v => { v.items = []; });
  const t = E.yieldTip(st, j);
  assert.deepEqual([t.len, t.per, t.rest, t.many], [6000, 1, 600, true]);
  assert.equal(t.best.len, 11000); // 7mは1.6mの端材が10本残るだけなので出さない
});

test('納期回答書：余裕を足した日で答える。間に合えばご希望どおり、前提があれば確認するまで作れない', () => {
  const st = E.sample('2026-12-23'), who = { sales: 'A', desk: 'B' };
  st.replies = [];
  E.replan(st); for (const m of st.machines) if (m.stop) E.resume(st, m.id);
  const s = st.sites[0];
  E.setSite(st, 's1', { ...s, date: '2027-01-12' });
  let p = E.replyPlan(st, 's1');
  assert.deepEqual([p.bad, p.need, p.rows[0].ans, p.rows[0].late], ['', false, { d: '2027-01-12', t: s.due }, false]);
  E.makeReply(st, 's1', who);
  // 余裕が足りないとき：ご希望の日で答えるが、確認が要る
  E.setSite(st, 's1', { ...s, date: '2026-12-24' });
  p = E.replyPlan(st, 's1');
  assert.deepEqual([p.rows[0].ans.d, p.rows[0].cond.map(c => c.k), p.need, !!p.ok], ['2026-12-24', ['tight'], true, false]);
  assert.throws(() => E.makeReply(st, 's1', who), /この日で出してよい/);
  assert.throws(() => E.okReply(st, 's1', 'x'), /変わりました/);
  E.okReply(st, 's1', p.sig);
  assert.ok(E.replyPlan(st, 's1').ok);
  E.setParty(st, 'clients', s.client, { slack: 0 }); // 余裕を0にすれば、前提なしで出せる
  assert.equal(E.replyPlan(st, 's1').need, false);
  assert.throws(() => E.setParty(st, 'clients', s.client, { slack: 1.5 }), /余裕/);
});
test('納期回答書：間に合わないときは見込みに営業日の余裕を足す。版を上げると前の版に印が付き、中身は動かない', () => {
  const st = R.sample('2026-12-25'), who = { sales: 'A', desk: 'B', ono: '<1>' };
  let p = E.replyPlan(st, 's3');
  const r = p.rows[0], old = structuredClone(st.replies[0]);
  assert.deepEqual([r.late, r.why, r.cond[0].k], [true, '材料の入荷待ち', 'mat']);
  assert.ok(!E.isOff(st, r.ans.d) && r.ans.t === st.sites[2].due && r.ans.d > r.cond[0].d);
  assert.deepEqual(E.replySlips(st).map(x => [x.r.group, x.late]), [['s3', ['s3']]]); // 見本は、前の営業日にご希望どおりと答えている
  E.okReply(st, 's3', p.sig);
  assert.throws(() => E.makeReply(st, 's3', { sales: 'A' }), /窓口/);
  const n = E.makeReply(st, 's3', who, p.sig);
  assert.deepEqual([n.no, n.v, n.re.v, st.replies[0].off, n.rows[0].was], [old.no, 2, 1, 2, old.rows[0].ans]);
  assert.deepEqual({ ...st.replies[0], off: 0 }, old);
  assert.ok(!E.replyPlan(st, 's3').ok); // 確認は1回ごと
  assert.equal(E.replySlips(st).length, 0);
  // 工場の出荷日を回答に合わせても、もとのご希望は残る
  assert.throws(() => E.agreeReply(st, 's3', 's3', { d: '2026-12-26' }), /了承/);
  E.agreeReply(st, 's3', 's3', { d: '2026-12-25', person: '<担当>' });
  assert.deepEqual([st.sites[2].date, n.agree[0].from, n.agree[0].to], [r.ans.d, r.ask, r.ans]);
  p = E.replyPlan(st, 's3');
  assert.deepEqual([p.rows[0].ask, p.rows[0].ans, p.rows[0].diff], [r.ask, r.ans, false]);
  // 工場の都合でさらに後ろにずらすと、知らせる
  E.setSite(st, 's3', { ...st.sites[2], date: E.addDays(r.ans.d, 1) });
  assert.deepEqual(E.replySlips(st).map(x => x.late), [['s3']]);
  const b = JSON.parse(E.makeBackup(st, 'x'));
  assert.deepEqual(E.readBackup(JSON.stringify(b)).st.replies, st.replies);
  for (const r of b.state.replies) delete r.agree; // 了承の記録が無かった頃の形
  E.readBackup(JSON.stringify(b));
  b.state.replies[0].off = 0; // 同じ現場に、生きている回答が2つ
  assert.throws(() => E.readBackup(JSON.stringify(b)), /壊れて/);
  assert.deepEqual(E.rewind(st).replies.map(x => [x.v, x.off]), [[1, 0]]);
});
test('納期回答書：分納は回ごとに1行。後から増えた回と、入荷日の分からない材料を知らせる。見積書には材料の前提が残る', () => {
  const st = E.sample('2026-12-25'), j = st.jobs.find(j => j.siteId === 's3' && !E.started(st, j));
  st.replies[0].rows[0].ans.d = '2027-02-01';
  const s = E.splitSite(st, 's3', [E.bundles(j)[0].key], { date: '2027-01-20', due: 36000 });
  assert.deepEqual(E.replyPlan(st, 's3').rows.map(r => [r.site, r.no, r.of]), [['s3', 1, 2], [s.id, 2, 2]]);
  assert.deepEqual(E.replySlips(st)[0].more, [s.id]);
  for (const v of st.vendors) v.items = [];
  const p = E.replyPlan(st, 's3');
  assert.match(p.bad, /材料の入荷日/);
  assert.ok(p.rows.some(r => r.cond.some(c => c.k === 'mat' && !c.d && c.name === 'D19 SD345 5.5m')));
  assert.ok(E.replySlips(st)[0].lost.length);
  assert.throws(() => E.makeReply(st, 's3', { sales: 'A', desk: 'B' }), /材料の入荷日/);
  const q = E.makeQuote(st, { name: 'x', client: 'k1', date: '2027-02-10', due: 36000, until: '2027-01-10', items: [{ part: 'a', shape: 'I', dia: 25, g: 'SD345', dims: [5000], count: 900 }] });
  assert.equal(q.wait, '?');
});
test('納期回答書：余裕は残りの加工の日数まで。最短の日も選べ、確認が要る。終わった現場はトラックの前提だけ', () => {
  const st = R.sample('2026-12-25');
  let p = E.replyPlan(st, 's1'), r = p.rows[0];
  assert.deepEqual([r.ans.d, r.alt.map(x => x.d), p.need], ['2026-12-28', ['2026-12-26', '2026-12-28'], false]); // 今日終わるので、余裕は1日
  p = E.replyPlan(st, 's1', undefined, ['s1']);
  assert.deepEqual([p.rows[0].ans.d, p.need], ['2026-12-26', true]);
  const who = { sales: 'A', desk: 'B', fast: ['s1'] };
  assert.throws(() => E.makeReply(st, 's1', who), /この日で出してよい/);
  E.okReply(st, 's1', p.sig, ['s1']);
  assert.ok(!E.replyPlan(st, 's1', undefined, []).ok); // 日を選び直したら、確認し直し
  E.readBackup(E.makeBackup(st, 'x'));
  const m = E.makeReply(st, 's1', who);
  assert.deepEqual([m.rows[0].ans.d, 'alt' in m.rows[0]], ['2026-12-26', false]);
  for (const j of st.jobs) if (j.siteId === 's2') for (const s of j.steps) { s.done = s.prog = j.count; }
  for (const j of st.jobs) if (j.siteId === 's2') { j.doneAt = st.now; j.doneOn = st.date; }
  for (const m of st.machines) Object.assign(m, { cur: null, queue: [] });
  p = E.replyPlan(st, 's2');
  assert.deepEqual([p.rows[0].cond.map(c => c.k), p.rows[0].ans.d, p.rows[0].alt], [['car'], st.date, null]);
});

test('束の分け方の1行：最後の束だけ違うとき、1束だけのとき、分納で番号が飛ぶとき', () => {
  const t = o => E.bundleTxt({ id: 'j7', len: 1000, dia: 13, ...o });
  assert.equal(t({ count: 60, per: 20 }), '20本×3束（0007-1〜0007-3）');
  assert.equal(t({ count: 52, per: 20 }), '20本×2束と、端数12本×1束（0007-1〜0007-3）');
  assert.equal(t({ count: 60, per: 39 }), '39本×1束と、端数21本×1束（0007-1〜0007-2）');
  assert.equal(t({ count: 60, per: 60 }), '60本×1束（0007）');
  assert.equal(t({ count: 1200 }), '1,200本×1束（0007）');
  assert.equal(t({ count: 32, per: 20, nos: [1, 3], of: 3 }), '20本×1束と、端数12本×1束（0007-1、0007-3）');
  assert.equal(t({ count: 12, per: 20, nos: [3], of: 3 }), '12本×1束（0007-3）');
  for (const j of E.sample('2026-12-25').jobs) assert.ok(E.bundleTxt(j).includes(E.bundles(j)[0].tag));
});

test('曲げの内法直径：鋼種と太さで決まり、倍率が変わる鋼種替えだけに印を付ける', () => {
  const k = g => E.DIAS.map(d => E.bendOf(d, g).k), at = (kind, a, b) => E.changeOf({ kind, setup: 300, setShape: 180, setSame: 60 }, a, b).pin, j = (dia, shape, g) => ({ dia, shape, g });
  assert.deepEqual(E.DIAS, [10, 13, 16, 19, 22, 25]); // D29以上を足すときは、SD490 の6dも足す
  for (const g of ['SD295', 'SD345']) assert.deepEqual(k(g), [3, 3, 3, 4, 4, 4]);
  for (const g of ['SD390', 'SD490']) assert.deepEqual(k(g), [5, 5, 5, 5, 5, 5]);
  assert.equal(E.bendOf(13, 'SD295').mm, 39);
  assert.deepEqual(at('bend', j(22, 'L', 'SD345'), j(22, 'U', 'SD390')), [4, 5]);
  assert.equal(at('bend', j(13, 'L', 'SD295'), j(13, 'L', 'SD345')), undefined); // 倍率は同じ
  assert.equal(at('bend', j(19, 'L', 'SD345'), j(22, 'L', 'SD390')), undefined); // 太さが違えば、鋼種の注意は出さない
  assert.equal(at('cut', j(22, 'L', 'SD345'), j(22, 'L', 'SD390')), undefined);
  assert.equal(at('auto', j(13, 'I', 'SD345'), j(13, 'L', 'SD390')), undefined);
});

test('段取り替え：前の加工と比べて、太さ替え・形替え・替えなしの時間を使い分ける', () => {
  const m = { kind: 'bend', setup: 300, setShape: 180, setSame: 60 }, j = (dia, shape, g = 'SD295') => ({ dia, shape, g }), at = (m, a, b) => { const x = E.changeOf(m, a, b); return [x.k, x.sec, x.mix]; };
  assert.deepEqual(at(m, null, j(13, 'L')), ['dia', 300, false]);
  assert.deepEqual(at(m, j(10, 'L'), j(13, 'L')), ['dia', 300, false]);
  assert.deepEqual(at(m, j(13, 'U'), j(13, 'L')), ['shape', 180, false]);
  assert.deepEqual(at(m, j(13, 'L'), j(13, 'L')), ['same', 60, false]);
  assert.deepEqual(at(m, j(13, 'L', 'SD345'), j(13, 'L')), ['same', 60, true]);
  assert.deepEqual(at({ ...m, kind: 'cut' }, j(13, 'U'), j(13, 'L')), ['same', 60, false]); // 切断機は形によらない
  // 前からあるデータは、いまの段取りを超えない値で始める
  const old = R.sample('2026-12-25');
  for (const x of old.machines) { x.setup = 120; delete x.setShape; delete x.setSame; delete x.last; }
  E.upgrade(old);
  assert.deepEqual([old.machines[0].setShape, old.machines[0].setSame, old.machines[0].last], [120, 60, null]);
});

test('段取り替え：同じ太さをまとめる案は、段取りを減らし、どの現場の出荷も遅らせない', () => {
  const st = R.sample('2026-12-25'), before = structuredClone(st), p = E.groupPlan(st);
  assert.deepEqual(st, before); // 案を作るだけでは変わらない
  assert.ok(p.after.sec < p.before.sec && p.after.dia < p.before.dia);
  const c = structuredClone(st);
  E.useGroup(c, p.key);
  for (const m of c.machines) {
    const o = E.byId(st.machines, m.id);
    assert.deepEqual([...m.queue].sort(), [...o.queue].sort()); // 機械は変えない
    if (o.cur) assert.equal(m.cur, o.cur);
  }
  const a = E.forecast(st), sets = [], b = E.forecast(c, null, false, sets);
  assert.equal(sets.reduce((x, s) => x + s.sec * E.coef(c, s.op, s.m), 0), p.after.sec);
  for (const s of st.sites) {
    const end = f => Math.max(...st.jobs.filter(j => j.siteId === s.id).map(j => f[j.id] ?? 0));
    assert.ok(end(b) <= Math.max(E.readyAt(st, s), end(a)));
  }
  // 見せたあとに順番が変わったら、断る
  const d = structuredClone(st);
  E.setJob(d, 'j14', { first: true });
  assert.throws(() => E.useGroup(d, 'x'), /案を作り直しました/);
});

test('段取り替え：材料が足りない加工と、先の日に決めた加工は動かさない', () => {
  const st = R.sample('2026-12-25'), q = st.machines.find(m => m.id === 'a2').queue, id = q.at(-1);
  E.byId(st.jobs, id).day = '2026-12-28';
  const p = E.groupPlan(st), after = p.queues.find(([m]) => m === 'a2')?.[1] || q;
  assert.equal(after.indexOf(id), q.indexOf(id));
  for (const x of E.shortages(st)) for (const [m, l] of p.queues) assert.equal(l.indexOf(x.jobId), E.byId(st.machines, m).queue.indexOf(x.jobId));
});

test('段取り替え：原価の見込みは、待ち順で決まる種類の時間で数え、始めたあとは変わらない', () => {
  const st = R.sample('2026-12-25'), s = st.sites.at(-1), was = E.siteCost(st, s).work, p = E.groupPlan(st), c = structuredClone(st);
  E.useGroup(c, p.key);
  assert.ok(E.siteCost(c, s).work < was);
  const j = c.jobs.find(j => j.steps[0].set && !E.jobDone(j)), w = E.jobCost(c, j).work;
  E.byId(c.machines, j.steps[0].machineId).last = null;
  assert.equal(E.jobCost(c, j).work, w);
});

const run = (st, f, max = 5000) => { for (let i = 0; i < max && !f(st); i++) { if (st.now >= st.hours.close) E.nextDay(st); E.advance(st, 60); } assert.ok(f(st)); };
const ready = () => { const st = R.sample('2026-12-25'); for (const m of st.machines) if (m.stop) E.resume(st, m.id); for (const x of E.shortages(st)) E.receive(st, x.dia, x.len, x.bars + 50, '', '入庫', x.g); return st; };

test('不良：加工中に記録すると、残りの本数と材料が増え、出荷する本数と売値は変わらない', () => {
  const st = ready(), m = st.machines.find(m => m.id === 'a1'), j = E.byId(st.jobs, m.cur), step = E.stepOf(j, m), s = E.byId(st.sites, j.siteId);
  const done = step.done, used = j.issued.reduce((a, u) => a + u.bars, 0), sell = E.sellOf(st, s), fin = E.forecast(st)[j.id], plan = E.siteCost(st, s).plan;
  E.addDefect(st, { jobId: j.id, mid: 'a1', n: 5, why: '角度', at: 'work', to: 'scrap' });
  assert.equal(step.done, done - 5);
  assert.ok(j.issued.reduce((a, u) => a + u.bars, 0) > used);
  assert.match(st.moves.at(-1).why, /不良の作り直し/);
  assert.equal(E.sellOf(st, s), sell);
  assert.ok(E.forecast(st)[j.id] > fin);
  const c = E.siteCost(st, s);
  assert.ok(c.plan > plan && c.ng > 0);
  run(st, () => E.jobDone(j));
  assert.equal(step.done, j.count);
  const sum = E.defectSum(st, st.start);
  assert.deepEqual([sum.n, sum.why[0].k], [5, '角度']);
  // 不良も作った本数に入る
  assert.equal(st.records.filter(r => r.jobId === j.id).reduce((a, r) => a + r.n, 0), j.count + 5);
  assert.equal(st.records.filter(r => r.jobId === j.id).reduce((a, r) => a + r.tags, 0), E.bundles(j).length);
  assert.equal(E.readBackup(E.makeBackup(st, 0)).st.defects.length, 1);
});

test('不良の対策：まとめて付け、期限を過ぎたものと、済んだあとの再発を数える', () => {
  const st = ready(), m = st.machines.find(m => m.id === 'a1'), j = E.byId(st.jobs, m.cur);
  const add = why => E.addDefect(st, { jobId: j.id, mid: 'a1', n: 1, why, at: 'work' }).id;
  const a = add('角度'), b = add('角度'), c = add('寸法'), D0 = st.date;
  const v = { m4: '方法', cause: '曲げピンの合わせ違い', what: '形を替えたら1本測る', who: '見本さん', due: E.addDays(D0, 2), done: '' };
  assert.equal(E.defectSum(st, st.start).none, 3);
  assert.deepEqual(E.fixSame(st, a).map(x => x.id), [b]);
  assert.throws(() => E.setFix(st, [a, c], v), /同じ理由・同じ機械/);
  for (const [k, x, re] of [['m4', '運', /原因/], ['what', ' ', /対策を入れて/], ['who', '', /担当/], ['due', '', /期限/], ['due', E.addDays(D0, -1), /期限/], ['done', E.addDays(D0, 1), /今日まで/], ['done', E.addDays(D0, -1), /不良が出た日より前/]]) assert.throws(() => E.setFix(st, [a], { ...v, [k]: x }), re);
  assert.equal(E.byId(st.defects, a).fix, undefined);
  E.setFix(st, [a, b], v);
  assert.equal(E.byId(st.defects, b).fix.who, '見本さん');
  assert.equal(E.defectSum(st, st.start).none, 1);
  assert.equal(E.lateFixes(st).length, 0);
  for (let i = 0; i < 3; i++) E.nextDay(st);
  assert.deepEqual(E.lateFixes(st).map(x => x.fix.no), [a]); // 同じ対策は1つ
  // 片方から直せば、両方に入る。期限を過ぎた知らせも消える
  E.setFix(st, [b], { ...v, done: st.date });
  assert.equal(E.byId(st.defects, a).fix.done, st.date);
  assert.equal(E.lateFixes(st).length, 0);
  assert.equal(E.fixAgain(st, E.byId(st.defects, a)), 0);
  const p = st.jobs.find(x => x.steps[0].machineId === 'a1' && x.steps[0].done > 0 && !E.byId(st.sites, x.siteId).shippedAt) || j;
  // 同じ日でも、済みにしたあとに記録した分は再発。ちがう理由は数えない
  const again = E.addDefect(st, { jobId: p.id, mid: 'a1', n: 1, why: '角度', at: 'work' }).id;
  E.addDefect(st, { jobId: p.id, mid: 'a1', n: 1, why: '寸法', at: 'work' });
  assert.equal(E.fixAgain(st, E.byId(st.defects, a)), 1);
  assert.equal(E.defectSum(st, st.start).again, 1);
  // 言葉だけ直しても、再発の数は変わらない。再発した分に、済んだ対策は付けられない
  E.setFix(st, [a], { ...v, what: '全部測る', done: st.date });
  assert.equal(E.fixAgain(st, E.byId(st.defects, b)), 1);
  assert.equal(E.nextFix(st, E.byId(st.defects, a)), null);
  E.setFix(st, [again], { ...v, what: '型を替える', due: E.addDays(st.date, 1) });
  assert.equal(E.nextFix(st, E.byId(st.defects, a)).what, '型を替える');
  E.setFix(st, [again], null);
  assert.throws(() => E.setFix(st, [a, again], { ...v, done: st.date }), /新しい対策/);
  const back = E.readBackup(E.makeBackup(st, 0)).st;
  assert.equal(E.fixAgain(back, E.byId(back.defects, a)), 1);
  for (const f of [x => { x.fix.m4 = '運'; }, x => { x.fix.due = 'x'; }, x => { x.fix.what = '別'; }, x => { x.fix.seq = null; }]) { const w = structuredClone(st); f(E.byId(w.defects, a)); assert.throws(() => E.readBackup(E.makeBackup(w, 0)), /壊れて/); }
  E.setFix(st, [a], null);
  assert.ok(!E.byId(st.defects, a).fix && !E.byId(st.defects, b).fix);
  assert.equal(E.rewind(st).defects.length, 0);
});

test('不良：曲げで見つけたら切断からやり直し、端材を2回戻さない', () => {
  const st = ready(), j = st.jobs.find(j => j.steps.length === 2), [cut, bend] = j.steps;
  run(st, () => cut.done >= j.count && bend.done >= 10 && !E.jobDone(j));
  const back = () => st.moves.filter(x => x.why === `端材（${j.part}）`).reduce((a, x) => a + x.qty, 0), was = back(), old = j.offcuts.reduce((a, o) => a + o.qty, 0);
  E.addDefect(st, { jobId: j.id, mid: bend.machineId, n: 3, why: '曲げ割れ', at: 'work', to: 'cut', len: 1000 });
  assert.deepEqual([cut.done, bend.ng], [j.count - 3, 3]);
  assert.ok(E.forecast(st)[j.id] != null);
  let over = 0;
  run(st, () => { if (bend.done > cut.done) over++; return E.jobDone(j); });
  assert.equal(over, 0); // 切り直しが終わる前に、ない物を曲げない
  const more = j.offcuts.reduce((a, o) => a + o.qty, 0) - old - 3; // 3＝短く切った分
  assert.equal(back() - was, more);
  assert.ok(st.stock.some(s => s.dia === j.dia && s.len === 1000 && s.off));
});

test('不良：検品で見つけると終わった加工に戻る。材料がなければ、足りない材料に出る', () => {
  const st = ready(), j = st.jobs.find(j => j.steps.length === 1);
  run(st, () => E.jobDone(j));
  for (const s of st.stock) if (s.dia === j.dia) { s.qty = 0; s.at = {}; }
  E.addDefect(st, { jobId: j.id, mid: j.steps[0].machineId, n: 4, why: '寸法', at: 'check', to: 'scrap' });
  assert.equal(E.jobDone(j), false);
  assert.equal(j.more, 4);
  const x = E.shortages(st).find(x => x.jobId === j.id);
  assert.ok(x);
  assert.equal(E.forecast(st)[j.id], null);
  E.receive(st, x.dia, x.len, x.bars, '', '入庫', x.g);
  run(st, () => E.jobDone(j));
  assert.equal(j.more, 0);
  // 出荷後・積み込み後・できた本数より多い記録は断る
  assert.throws(() => E.addDefect(st, { jobId: j.id, mid: j.steps[0].machineId, n: j.count + 1, why: '寸法', at: 'check' }), /整数/);
  const site = E.byId(st.sites, j.siteId);
  site.load[E.bundles(j)[0].key] = { trip: 1 };
  assert.throws(() => E.addDefect(st, { jobId: j.id, mid: j.steps[0].machineId, n: 1, why: '寸法', at: 'check' }), /積み込んだ/);
  site.load = {}; site.shippedAt = 1;
  assert.throws(() => E.addDefect(st, { jobId: j.id, mid: j.steps[0].machineId, n: 1, why: '寸法', at: 'check' }), /出荷が終わった/);
});

test('現場で見つかった不良：記録だけを残し、出荷の記録も在庫も動かさない。工場の不良でない分は率に入れない', () => {
  const st = ready(), j = st.jobs.find(j => j.steps.length === 2), site = E.byId(st.sites, j.siteId), mid = j.steps[1].machineId, D0 = st.date;
  const v = { jobId: j.id, mid, n: 2, why: '角度', at: 'site' };
  assert.throws(() => E.addDefect(st, v), /出荷が終わった加工だけ/);
  run(st, () => st.jobs.filter(x => x.siteId === site.id).every(E.jobDone));
  E.addDefect(st, { ...v, n: 1, at: 'check' }); // 工場の中の不良
  run(st, () => st.jobs.filter(x => x.siteId === site.id).every(E.jobDone));
  for (const u of st.jobs.filter(x => x.siteId === site.id).flatMap(E.bundles)) site.load[u.key] = { trip: 1 };
  E.ship(st, site.id);
  const made = st.records.filter(r => r.jobId === j.id && r.machineId === mid).at(-1).d, op = st.records.find(r => r.jobId === j.id && r.machineId === mid).op;
  E.nextDay(st);
  const same = s => JSON.stringify({ ...s, defects: 0, defSeq: 0 }), was = same(st), oee = JSON.stringify(E.oee(st, D0)), cost = E.siteCost(st, site).ng;
  assert.throws(() => E.addDefect(st, { ...v, at: 'check' }), /出荷が終わった/);
  assert.throws(() => E.addDefect(st, { ...v, n: j.count + 1 }), /整数/);
  assert.throws(() => E.addDefect(st, { ...v, fee: 'x' }), /費用/);
  assert.throws(() => E.addDefect(st, { ...v, ours: 'x' }), /工場の不良か/);
  assert.throws(() => E.addDefect(st, { ...v, why: '' }), /理由/);
  const x = E.addDefect(st, v);
  assert.equal(same(st), was); // 不良の記録のほかは、何も変わらない
  assert.deepEqual([x.ours, x.fee, x.madeOn, x.op], ['tbd', 'tbd', made, op]);
  assert.equal(JSON.stringify(E.oee(st, D0)), oee);
  assert.equal(E.siteCost(st, site).ng, cost);
  assert.equal(E.siteLeft(st, j), j.count - 2);
  assert.throws(() => E.addDefect(st, { ...v, n: j.count - 1 }), /整数/); // 合わせて、出荷した本数まで
  assert.equal(E.defectSum(st, D0).n, 3);
  assert.deepEqual([E.defectSum(st, st.date).n, E.defectSum(st, st.date).rate], [2, null]); // 今日切った本数より多いので、率は出さない
  // 対策の前に作った物は、あとから見つかっても再発ではない
  const a = E.defectSum(st, D0).list[0].id;
  E.setFix(st, [a], { m4: '方法', cause: '', what: '1本測る', who: '見本', due: st.date, done: st.date });
  E.addDefect(st, { ...v, n: 1 });
  assert.equal(E.fixAgain(st, E.byId(st.defects, a)), 0);
  E.byId(st.defects, x.id).madeOn = E.addDays(st.date, 1);
  assert.equal(E.fixAgain(st, E.byId(st.defects, a)), 1);
  x.madeOn = made;
  // 額は、選んだ工程によらず全部の工程を足す
  assert.equal(E.defectYen(st, x), E.defectYen(st, { ...x, mid: j.steps[0].machineId }));
  // 費用の負担では率は変わらない。工場の不良でなければ、率にも対策の数にも入れない
  E.setSiteBad(st, x.id, 'fee', 'client');
  assert.equal(E.defectSum(st, D0).n, 4);
  E.setSiteBad(st, x.id, 'fee', 'own');
  E.setSiteBad(st, x.id, 'ours', 'no');
  const s = E.defectSum(st, D0);
  assert.deepEqual([s.n, s.other, s.list.length, s.none], [2, 2, 3, 1]);
  assert.throws(() => E.setSiteBad(st, a, 'fee', 'own'), /現場で見つかった/);
  assert.throws(() => E.setSiteBad(st, x.id, 'n', 9), /ちがいます/);
  // まとめて付ける・期限切れ・再発も、工場の不良でない分を外す
  const c = structuredClone(st), y = E.byId(c.defects, x.id), z = c.defects.at(-1), see = () => [E.fixSame(c, z.id).length, E.lateFixes(c).length, E.fixAgain(c, E.byId(c.defects, a)), E.defectSum(c, D0).again];
  y.madeOn = E.addDays(c.date, 1);
  assert.deepEqual(see(), [0, 0, 0, 0]);
  E.setSiteBad(c, y.id, 'ours', 'yes');
  assert.deepEqual(see(), [1, 0, 1, 1]);
  E.setFix(c, [y.id], { m4: '人', cause: '', what: '確かめる', who: '見本', due: y.madeOn, done: '' });
  for (let i = 0; i < 2; i++) E.nextDay(c);
  assert.equal(E.lateFixes(c).length, 1);
  E.setSiteBad(c, y.id, 'ours', 'no');
  assert.equal(E.lateFixes(c).length, 0);
  const b = E.readBackup(E.makeBackup(st, 0)).st;
  assert.equal(b.defects.length, 3);
  for (const bad of [y => { y.fee = 'x'; }, y => { delete y.ours; }, y => { delete y.madeOn; }]) { const c = structuredClone(st); bad(c.defects[1]); assert.throws(() => E.readBackup(E.makeBackup(c, 0))); }
  const r = E.rewind(st);
  assert.deepEqual([r.defects, r.defSeq], [[], 0]);
});

test('初品の確認：押すまで加工を始めない。自動なら見本の時計で進む。初めは使わない', () => {
  const st = ready();
  assert.equal(st.first.on, false);
  const go = auto => {
    let c = E.setProcess(ready(), { do: 'first', key: 'on', value: true });
    c = E.setProcess(c, { do: 'first', key: 'auto', value: auto });
    const m = c.machines.find(m => m.id === 'a1'), id = m.cur;
    run(c, () => m.cur && m.cur !== id);
    return { c, m, s: E.stepOf(E.byId(c.jobs, m.cur), m) };
  };
  const a = go(true);
  run(a.c, () => a.s.done > 0);
  assert.equal(a.s.first.auto, true);
  const b = go(false);
  assert.throws(() => E.okFirst(b.c, 'a1'), /待っている/); // 段取りの途中
  run(b.c, () => E.waitFirst(b.c, b.m));
  E.advance(b.c, 1800);
  assert.equal(b.s.done, 0);
  assert.ok(E.forecast(b.c)[b.m.cur] != null);
  E.addDefect(b.c, { jobId: b.m.cur, mid: 'a1', n: 1, why: '寸法', at: 'first', to: 'scrap' }); // 初品がだめなら、直してもう一度
  assert.ok(E.waitFirst(b.c, b.m));
  E.okFirst(b.c, 'a1');
  assert.equal(b.s.first.op, b.m.op);
  run(b.c, () => b.s.done > 0);
});

test('不良：本数ちがいで材料が残っているときは、追加で出庫せず、金額は時間の分だけ', () => {
  const st = ready(), m = st.machines.find(m => m.id === 'a1'), j = E.byId(st.jobs, m.cur), used = structuredClone(j.issued), v = { jobId: j.id, mid: 'a1', n: 4, why: '本数ちがい', at: 'work' };
  const c = structuredClone(st), a = E.addDefect(st, { ...v, to: 'keep' }), b = E.addDefect(c, { ...v, to: '' });
  assert.deepEqual(j.issued, used);
  assert.ok(E.byId(c.jobs, j.id).issued.length > used.length);
  assert.ok(E.defectYen(st, a) > 0 && E.defectYen(st, a) < E.defectYen(c, b));
  run(st, () => E.jobDone(j));
});

test('不良：曲げの本数ちがいで切った物が残っているときは、曲げだけ足す', () => {
  const st = ready(), j = st.jobs.find(j => j.steps.length === 2), [cut, bend] = j.steps, m = E.byId(st.machines, bend.machineId);
  run(st, () => cut.done >= j.count && bend.done > 5);
  const used = structuredClone(j.issued), done = bend.done;
  const x = E.addDefect(st, { jobId: j.id, mid: m.id, n: 2, why: '本数ちがい', at: 'work', to: 'part' });
  assert.deepEqual([cut.done, bend.done, x.to], [j.count, done - 2, 'part']);
  assert.deepEqual(j.issued, used);
  assert.ok(E.defectYen(st, x) > 0);
  run(st, () => E.jobDone(j));
  assert.equal(cut.ng || 0, 0);
  // 切断で選んだときは、切っていない材料が残っている扱い
  assert.equal(E.addDefect(st, { jobId: j.id, mid: cut.machineId, n: 1, why: '本数ちがい', at: 'work', to: 'part' }).to, 'keep');
});

test('止まった理由：長い順に並べ、機械の問題だけで平均故障間隔と平均復旧時間を出す', () => {
  const st = E.sample('2026-12-25'), m = st.machines[0], id = m.id;
  for (const x of st.machines) if (x.stop) E.resume(st, x.id);
  st.errors = [];
  const down = (why, sec) => { E.stop(st, id, why); E.advance(st, sec); E.resume(st, id); E.advance(st, 600); };
  down('機械のエラー', 1200); down('材料の絡み', 2400); down('点検', 3000);
  const s = E.stopSum(st, st.date), a = s.mach.find(x => x.id === id), of = k => s.stops.find(x => x.k === k);
  assert.deepEqual([of('材料の絡み').sec, of('材料の絡み').n, of('材料の絡み').bad, of('点検').bad], [2400, 1, true, false]);
  assert.deepEqual(s.stops.map(x => x.sec), s.stops.map(x => x.sec).toSorted((a, b) => b - a));
  assert.deepEqual([a.n, a.mttr, a.mtbf, a.few], [2, 1800, E.dayWork(st)[id].run / 2, true]);
  assert.equal(s.bad, 3600);
  assert.equal(of('段取り'), undefined); // 段取りは、止まった時間に足さない
  assert.equal(s.waits.find(x => x.k === '段取り').n, null);
  assert.equal(s.sec, st.errors.reduce((a, e) => a + e.t1 - e.t0, 0)); // 日ごとの実績と同じ
});

test('止まった理由：翌日まで続いた停止は1回。まだ直っていない分は平均復旧時間に入れない', () => {
  const st = E.sample('2026-12-25'), id = st.machines[0].id, from = st.date;
  for (const x of st.machines) if (x.stop) E.resume(st, x.id);
  st.errors = [];
  E.stop(st, id, '部品の交換'); E.advance(st, 600); E.nextDay(st); E.advance(st, 600);
  let a = E.stopSum(st, from).mach.find(x => x.id === id);
  assert.deepEqual([a.n, a.mttr, a.open], [1, null, true]);
  E.resume(st, id);
  a = E.stopSum(st, from).mach.find(x => x.id === id);
  assert.deepEqual([a.n, a.mttr], [1, 1200]);
  E.stop(st, id, '部品の交換'); E.advance(st, 600); E.resume(st, id);
  assert.equal(E.stopSum(st, from).stops.find(x => x.k === '部品の交換').n, 2);
  assert.equal(E.stopSum(st, st.date).stops.find(x => x.k === '部品の交換').sec, 1200);
  // 直った分だけの平均。いま止まっている分は、回数にだけ入る
  E.stop(st, id, '機械のエラー'); E.advance(st, 3000);
  a = E.stopSum(st, from).mach.find(x => x.id === id);
  assert.deepEqual([a.n, a.mttr, a.open], [3, 900, true]);
});

test('止まった理由：昼休みは、直るまでの時間からだけ引く。初品の確認待ちは段取りと分ける', () => {
  const st = E.sample('2026-12-25'), id = st.machines[0].id, [a, b] = st.hours.lunch;
  for (const x of st.machines) if (x.stop) E.resume(st, x.id);
  st.errors = [];
  E.advance(st, a - 300 - st.now); E.stop(st, id, '材料の絡み'); E.advance(st, b - a + 600); E.resume(st, id);
  const s = E.stopSum(st, st.date);
  assert.equal(s.stops[0].sec, b - a + 600);
  assert.equal(s.mach.find(x => x.id === id).mttr, 600);
  let c = E.setProcess(ready(), { do: 'first', key: 'on', value: true });
  c = E.setProcess(c, { do: 'first', key: 'auto', value: false });
  const m = c.machines.find(m => m.id === 'a1');
  run(c, () => m.chkAt != null); // 確認の2分は段取り。それを過ぎて待った分だけを分ける
  const was = E.dayWork(c).a1.setup;
  E.advance(c, 600);
  assert.ok(E.dayWork(c).a1.check >= 600 && E.dayWork(c).a1.setup === was);
  assert.ok(E.stopSum(c, c.date).waits.some(x => x.k === '初品の確認待ち'));
});

test('同じ太さをまとめる案：遅れがなくなる現場を知らせる', () => {
  const st = R.sample('2026-12-25'), p = E.groupPlan(st);
  const late = (fc, s) => st.jobs.some(j => j.siteId === s.id && fc[j.id] > E.readyAt(st, s));
  const c = structuredClone(st), a = E.forecast(st);
  E.useGroup(c, p.key);
  const b = E.forecast(c);
  assert.deepEqual(p.saved, st.sites.filter(s => late(a, s) && !late(b, s)).map(s => s.id));
  assert.deepEqual(p.saved, ['s1']);
});

test('初品の作り直し中：だめだった直後だけ。検品の不良で段取りし直したときは、ふつうの確認に戻る', () => {
  let st = E.setProcess(ready(), { do: 'first', key: 'on', value: true });
  st = E.setProcess(st, { do: 'first', key: 'auto', value: false });
  const m = st.machines.find(m => m.id === 'a1'), was = m.cur;
  const ok = () => { for (const x of st.machines) if (E.waitFirst(st, x) && x.chkAt != null) E.okFirst(st, x.id); };
  run(st, () => { if (m.cur === was) ok(); return m.cur !== was && E.waitFirst(st, m) && m.chkAt != null; });
  const j = E.byId(st.jobs, m.cur), s = E.stepOf(j, m), v = { jobId: j.id, mid: 'a1', n: 1, why: '寸法', to: 'scrap' };
  assert.equal(E.redoFirst(st, m), false);
  E.addDefect(st, { ...v, at: 'first' });
  assert.equal(E.redoFirst(st, m), true);
  run(st, () => m.chkAt != null);
  assert.equal(E.redoFirst(st, m), false); // もう一度、確認待ち
  E.okFirst(st, 'a1');
  run(st, () => { ok(); return s.done >= j.count; });
  E.addDefect(st, { ...v, at: 'check' });
  run(st, () => { if (m.cur !== j.id) ok(); return m.cur === j.id && E.waitFirst(st, m); });
  assert.equal(m.chkAt, null);
  assert.ok(st.defects.some(x => x.jobId === j.id && x.at === 'first'));
  assert.equal(E.redoFirst(st, m), false);
});

test('支払いを扱う前の入荷：印を付けて知らせ、まとめて「支払わない」にできる', () => {
  let st = E.sample('2026-12-25');
  assert.ok(st.lots.every(x => !x.old));
  for (const x of st.lots) { delete x.vid; delete x.price; }
  delete st.dues; delete st.sends;
  E.upgrade(st);
  const [g] = E.dueGroups(st, 'v3'), ids = g.lots.map(x => x.id);
  assert.ok(ids.length > 1 && g.lots.every(x => x.old));
  assert.throws(() => E.skipLot(st, [], { why: '返品した' }), /選んで/);
  E.skipLot(st, ids, { why: '前の仕組みなどで支払い済み' });
  assert.equal(E.dueGroups(st, 'v3').length, 0);
  assert.throws(() => E.skipLot(st, ids, { why: '返品した' }), /片づいて/);
  assert.throws(() => E.makeDue(st, 'v3', { close: g.d, lots: ids, due: '2027-01-31', total: 1000 }));
  st = E.readBackup(E.makeBackup(st)).st ?? st;
  E.unskipLot(st, ids[0]);
  assert.deepEqual(E.dueGroups(st, 'v3')[0].lots.map(x => x.id), [ids[0]]); // 元の仕入れ先に戻る
  // 請求書と照らした入荷は外せない。仕入れ先を消したら、つながりも消す
  E.makeDue(st, 'v3', { close: g.d, lots: [ids[0]], due: '2027-01-31', total: 1000, why: '値引き' });
  assert.throws(() => E.skipLot(st, ids[0], { why: '返品した' }), /片づいて/);
  E.dropDue(st, st.dues[0].no); E.skipLot(st, ids[0], { why: '返品した' });
  st.orders = [];
  E.removeParty(st, 'vendors', 'v3');
  E.readBackup(E.makeBackup(st));
  E.unskipLot(st, ids[0]);
  assert.ok(E.orphans(st).some(x => x.id === ids[0]));
});

test('端材のたまり：戻した日ごとに分け、古いものから使う', () => {
  const st = R.sample('2026-12-25'), a = R.offAges(st);
  assert.deepEqual(a.map(x => [x.dia, x.d, x.days, x.qty, x.old]), [[25, '2026-11-07', 48, 6, true], [22, '2026-12-13', 12, 4, false]]);
  assert.ok(Math.abs(a[0].kg - 6 * 2.5 * R.WEIGHT[25]) < 1e-9);
  R.addOffcut(st, 25, 2500, 3, '端材を追加', undefined, a[0].g);
  const d25 = () => R.offAges(st).filter(x => x.dia === 25).map(x => [x.d, x.qty, x.use]);
  assert.deepEqual(d25(), [['2026-11-07', 6, 0], ['2026-12-25', 3, 0]]);
  // 使う予定は、古いものから割り当てる
  assert.deepEqual(R.offAges(st, { [`25-2500-${a[0].g}`]: 7 }).filter(x => x.dia === 25).map(x => x.use), [6, 1]);
  // 人が出した分や棚卸で減った分は、古いほうから減る。増えた分は、日が分からないので一番古いとみなす
  R.takeOut(st, 25, 2500, 2, '手作業で使用', undefined, a[0].g);
  assert.deepEqual(d25(), [['2026-11-07', 4, 0], ['2026-12-25', 3, 0]]);
  const pid = R.lineOf(st, 25, 2500, a[0].g).home;
  R.countStock(st, 25, 2500, 11, pid, a[0].g);
  assert.deepEqual(d25(), [['', 2, 0], ['2026-11-07', 6, 0], ['2026-12-25', 3, 0]]);
  assert.equal(R.offAges(st).find(x => x.d === '').old, false); // 日が分からない分は、日数では数えない
  R.setOffDays(st, 12);
  assert.equal(R.offAges(st).filter(x => x.old).length, 2);
  for (const n of [0, 366, 1.5, NaN]) assert.throws(() => R.setOffDays(st, n), /1〜365/);
  R.readBackup(R.makeBackup(st));
});

test('端材をくずにする：選んだ日の分だけ減り、もとの加工の原価と歩留まりは変わらない', () => {
  const st = R.sample('2026-12-25');
  for (let i = 0; i < 400 && !st.jobs.some(j => j.offcuts?.some(o => o.back)); i++) R.advance(st, 60);
  const j = st.jobs.find(j => j.offcuts?.some(o => o.back)), g = R.lineOf(st, 25, 2500, 'SD345').g;
  assert.ok(j);
  R.addOffcut(st, 25, 2500, 3, '端材を追加', undefined, g);
  const pid = R.lineOf(st, 25, 2500, g).home, x = { dia: 25, len: 2500, g, d: '2026-12-25', qty: 2, pid, why: '曲がり・さび' };
  const cost = () => JSON.stringify([R.yieldSum(st, [j]), R.jobCost(st, j).mat, R.scrapYen(st, st.jobs.filter(j => j.issued))]), was = cost(), f0 = R.offFlow(st, '2026-12-19');
  for (const [ch, re] of [[{ qty: 4 }, /1〜3/], [{ qty: 0 }, /1〜3/], [{ d: '2026-01-01' }, /もうありません/], [{ why: '' }, /理由/], [{ why: 'その他' }, /30文字/], [{ pid: 'zz' }, /0本/]]) assert.throws(() => R.scrapOff(st, { ...x, ...ch }), re);
  R.scrapOff(st, x);
  assert.deepEqual(R.offAges(st).filter(x => x.dia === 25).map(x => [x.d, x.qty]), [['2026-11-07', 6], ['2026-12-25', 1]]);
  assert.equal(cost(), was);
  const m = st.moves.at(-1), kg = 2 * 2.5 * R.WEIGHT[25], f = R.offFlow(st, '2026-12-19');
  assert.deepEqual([m.qty, m.k, m.from, m.why], [-2, 'scrap', '2026-12-25', '端材をくずにした（曲がり・さび）']);
  assert.ok(Math.abs(f.scrap - kg) < 1e-9 && Math.abs(f0.net - f.net - kg) < 1e-9 && f.yen > 0 && !f.miss.length);
  assert.ok(Math.abs(f.net - (f.back - f.use - f.scrap + f.other)) < 1e-9);
  // 前の期間には入らない
  assert.equal(R.offFlow(st, '2026-12-01', '2026-12-24').scrap, 0);
  R.scrapOff(st, { ...x, d: '2026-11-07', qty: 6, why: 'その他', memo: '<錆>' });
  assert.deepEqual(R.offAges(st).filter(x => x.dia === 25).map(x => [x.d, x.qty]), [['2026-12-25', 1]]);
  R.readBackup(R.makeBackup(st));
  // 時間だけ最初に戻すと、くずにした分も戻り、決めた日数は残る
  R.setOffDays(st, 20);
  const c = R.rewind(st);
  assert.deepEqual([R.offAges(c).map(x => [x.d, x.qty]), c.offDays], [[['2026-11-07', 6], ['2026-12-13', 4]], 20]);
});

test('端材のたまり：3回続けて増えたときだけ知らせる', () => {
  const st = R.sample('2026-12-01');
  const mv = (d, qty, k, p = 'D-1') => st.moves.push({ d, t: 0, dia: 25, g: 'SD345', len: 2000, qty, why: 'x', p, off: true, ...(k && { k }) });
  st.moves = [];
  st.date = '2026-12-21'; // 7日×3期
  mv('2026-12-02', 5, 'back'); mv('2026-12-10', 5, 'back'); mv('2026-12-20', 5, 'back', 'A-1');
  const r = R.offGrow(st, 7);
  assert.equal(r.kg.length, 3);
  assert.equal(r.p, 'D-1');
  // 置き場の間で動かしただけの分は、増えたとみなさない
  mv('2026-12-20', -20, null, 'A-1'); st.moves.at(-1).why = '移動';
  mv('2026-12-20', 20, null, 'B-1'); st.moves.at(-1).why = '移動';
  assert.equal(R.offGrow(st, 7).p, 'D-1');
  mv('2026-12-12', -5, 'use');
  assert.equal(R.offGrow(st, 7), null);   // 途中で増えていない期がある
  assert.equal(R.offGrow(st, 30), null);  // 記録が3期分ない
});

test('端材のたまり：使った端材の戻した日が分かる。前のデータの記録にも印を付ける', () => {
  const st = R.sample('2026-12-25'), s = st.sites[0], j = R.addJob(st, { siteId: s.id, part: '差し筋', shape: 'I', dia: 22, g: 'SD345', dims: [1400], count: 4 });
  const m = R.byId(st.machines, j.steps[0].machineId);
  m.queue = [j.id, ...m.queue.filter(x => x !== j.id)];
  for (let i = 0; i < 300 && !j.issued; i++) R.advance(st, 60);
  assert.deepEqual(R.offFrom(st, j), [{ d: '2026-12-13', len: 3000, bars: 2 }]);
  assert.equal(st.moves.find(x => x.why === '差し筋').k, 'use');
  const was = structuredClone(st.moves);
  for (const x of st.moves) { delete x.off; delete x.k; }
  delete st.offDays;
  R.upgrade(st);
  assert.deepEqual(st.moves, was);
  assert.equal(st.offDays, 30);
});

// ---- 設計変更 ----
const revSite = () => {
  const st = R.sample('2026-12-25');
  const site = st.sites.find(x => !x.shippedAt && st.jobs.filter(j => j.siteId === x.id && !R.revLock(st, j)).length >= 2);
  return { st, site, free: st.jobs.filter(j => j.siteId === site.id && !R.revLock(st, j)) };
};
const WHY = { why: 'お客様の設計変更', person: '設計の人', draw: 'S-12' };

test('設計変更：下書きを確かめても st は変わらず、確定で行と前の加工帳が残る', () => {
  const { st, site, free: [a, b] } = revSite(), was = JSON.stringify(st), n0 = a.count, q = st.machines.map(m => [...m.queue]);
  a.tagged = true; b.tagged = true;
  const was2 = JSON.stringify(st);
  assert.notEqual(was, was2);
  const d = { edit: { [a.id]: { ...R.specOf(a), count: n0 - 1 }, [b.id]: { del: true } }, add: [{ part: '補強', shape: 'I', dia: 13, g: 'SD295', dims: [2000], count: 6 }] };
  const k = R.revCheck(st, site.id, d);
  assert.equal(JSON.stringify(st), was2);
  assert.deepEqual(k.rows.map(x => x.k), ['chg', 'del', 'add']);
  assert.equal(k.tags.length, 2); // 出し直す・捨てる絵符
  assert.ok(k.kg.every(Number.isFinite) && k.sell.length === 2 && k.gross.every(g => Number.isFinite(g.cost)));
  const r = R.revise(st, site.id, d, WHY, k.sig);
  assert.deepEqual([r.no, r.d, r.got, r.draw], [1, '2026-12-25', '2026-12-25', 'S-12']);
  assert.ok(r.before.some(x => x.tag === R.tagNo(b)));
  assert.ok(!st.jobs.includes(b) && st.machines.every(m => !m.queue.includes(b.id)));
  assert.deepEqual([a.count, a.tagged, a.retag, a.rev], [n0 - 1, false, true, 1]);
  // 変わった加工の待ち順の場所は、消した加工を除けば同じ
  st.machines.forEach((m, i) => assert.deepEqual(m.queue.filter(id => id !== r.rows[2].job), q[i].filter(id => id !== b.id)));
  assert.throws(() => R.revise(st, site.id, d, WHY, k.sig), /./); // 同じ下書きをもう一度は確定できない
  R.readBackup(R.makeBackup(st));
  // 直した加工の内容が残るので、時間を戻しても改訂の記録と番号は残る
  const c = R.rewind(st);
  assert.deepEqual([c.revs.length, c.jobs.find(j => j.id === a.id).rev, c.jobs.find(j => j.id === a.id).count], [1, 1, n0 - 1]);
});

test('設計変更：増やした本数は新しい番号の加工になり、形が変わると消して足す', () => {
  const { st, site, free: [a, b] } = revSite(), n = a.count, shape = b.shape === 'I' ? 'L' : 'I', dims = shape === 'I' ? [2000] : [900, 400];
  const r = R.revise(st, site.id, { edit: { [a.id]: { ...R.specOf(a), count: n + 5 }, [b.id]: { ...R.specOf(b), shape, dims } } }, WHY);
  assert.deepEqual(r.rows.map(x => x.k), ['del', 'add', 'add']);
  assert.equal(a.count, n);
  assert.equal(r.rows[1].now.count, 5);
  assert.ok(!st.jobs.includes(b) && r.rows[2].tag !== R.tagNo(b));
});

test('設計変更：始めた加工は変えられず、下書きのあとに始まれば確定で知らせる', () => {
  const { st, site, free: [a, b] } = revSite(), d = { edit: { [a.id]: { del: true }, [b.id]: { ...R.specOf(b), part: '名前だけ' } } }, k = R.revCheck(st, site.id, d);
  a.issued = [];
  assert.match(R.revLock(st, a), /始めて/);
  assert.throws(() => R.revise(st, site.id, d, WHY, k.sig), /1件あり、その行は変えられません/);
  const k2 = R.revCheck(st, site.id, d);
  assert.deepEqual([k2.blocked.length, k2.rows.length], [1, 1]);
  R.revise(st, site.id, d, WHY, k2.sig);
  assert.ok(st.jobs.includes(a));
  assert.equal(b.part, '名前だけ');
  for (const [ch, re] of [[{ why: '' }, /理由/], [{ got: '2027-01-01' }, /今日まで/]]) assert.throws(() => R.revise(st, site.id, { add: [{ part: 'x', shape: 'I', dia: 13, g: 'SD295', dims: [1000], count: 1 }] }, { ...WHY, ...ch }), re);
  assert.throws(() => R.revise(st, site.id, {}, WHY), /変わった加工がありません/);
});

test('設計変更：決めた機械で加工できない太さは断る', () => {
  const { st, site } = revSite(), auto = st.machines.find(m => m.kind === 'auto');
  const j = R.addJob(st, { siteId: site.id, part: '帯筋', shape: 'H', dia: 10, g: 'SD295', dims: [400, 400], count: 10 });
  R.setJob(st, j.id, { ways: [auto.id] });
  assert.throws(() => R.revCheck(st, site.id, { edit: { [j.id]: { ...R.specOf(j), dia: auto.max >= 16 ? 25 : 16, g: 'SD345' } } }), /決めてある機械/);
  R.revise(st, site.id, { edit: { [j.id]: { ...R.specOf(j), dia: 13 } } }, WHY);
  assert.deepEqual([j.dia, j.fixed, j.steps[0].machineId], [13, true, auto.id]);
});

test('設計変更：終わった加工の要らない分は、不良に入れず原価に分けて残す', () => {
  const st = R.sample('2026-12-25');
  for (let i = 0; i < 400 && !st.jobs.some(j => R.canVoid(st, j)); i++) R.advance(st, 60);
  const j = st.jobs.find(j => R.canVoid(st, j)), s = R.byId(st.sites, j.siteId), n = j.count, c0 = R.siteCost(st, s), ng = JSON.stringify(st.defects), made = j.steps[0].done, len = Math.floor(j.len / 100) * 100;
  assert.ok(j);
  for (const [x, re] of [[{ n: 0, to: 'scrap' }, /1〜/], [{ n: n + 1, to: 'scrap' }, /1〜/], [{ n: 1, to: 'cut', len: len + 100 }, /端材の長さ/]]) assert.throws(() => R.revCheck(st, s.id, { void: { [j.id]: x } }), re);
  const y0 = R.yieldSum(st, [j]), z0 = R.scrapYen(st, [j]).yen;
  const r = R.revise(st, s.id, { void: { [j.id]: { n: 1, to: 'scrap' } } }, WHY), c1 = R.siteCost(st, s);
  assert.deepEqual([j.count, j.void, j.steps[0].done, r.rows[0].k], [n - 1, 1, made - 1, 'void']);
  assert.ok(R.jobDone(j) && c1.chg > 0 && c0.chg === 0);
  assert.ok(Math.abs(c1.real - c0.real) < 1, `${c1.real} ${c0.real}`); // 作った分の原価は減らない
  assert.equal(JSON.stringify(st.defects), ng);
  // 歩留まりは変わらず、くずの重さは別に数える
  assert.deepEqual(R.yieldSum(st, [j]), y0);
  assert.ok(Math.abs(R.scrapYen(st, [j]).yen - z0) < 1e-6);
  const v = R.revScrap(st, st.date), kg = j.len / 1000 * R.WEIGHT[j.dia];
  assert.ok(Math.abs(v.kg - kg) < 1e-9 && v.yen > 0);
  // 材料の単価は、原価の画面と同じ（違いは加工の分だけ）
  const work = j.steps.reduce((a, x) => { const m = R.byId(st.machines, x.machineId); return a + R.stdOf(m, j) * m.rate / 3600; }, 0);
  assert.ok(Math.abs(c1.chg - work - v.yen) < 1, `${c1.chg} ${work} ${v.yen}`);
  if (j.len >= 1100) {
    const c = structuredClone(st);
    R.revise(c, s.id, { void: { [j.id]: { n: 1, to: 'cut', len: 1000 } } }, WHY);
    assert.deepEqual(R.yieldSum(c, [c.jobs.find(x => x.id === j.id)]), y0);
    assert.ok(Math.abs(R.revScrap(c, c.date).kg - kg - (j.len - 1000) / 1000 * R.WEIGHT[j.dia]) < 1e-9);
  }
  st.revs[0].why = 'こちらの誤り'; // お客様に請求できない分は分ける
  assert.deepEqual([R.siteCost(st, s).chg, R.siteCost(st, s).chgOwn], [0, c1.chg]);
  R.readBackup(R.makeBackup(st));
  const back = R.rewind(st);
  assert.deepEqual([back.jobs.find(x => x.id === j.id).count, back.jobs.find(x => x.id === j.id).rev, back.revs.length], [n, undefined, 0]);
  R.readBackup(R.makeBackup(back));
});

test('設計変更：回答書の出し直しを日付が同じでも知らせ、書類に改訂の番号を写す。売値の移り変わりを追える', () => {
  const { st, site, free: [a] } = revSite(), g = R.groupId(site), cut = n => ({ edit: { [a.id]: { ...R.specOf(a), count: a.count - n } } });
  const reply = () => { const p = R.replyPlan(st, g); if (p.need) R.okReply(st, g, p.sig); return R.makeReply(st, g, { sales: '見本A', desk: '見本B' }); };
  assert.equal(reply().rev, null);
  assert.deepEqual([R.sellLog(st, g), R.revNow(st, g)], [[], null]);
  const was = R.replySlips(st).filter(x => x.r.group === g).length, y0 = R.sellAll(st, site);
  R.revise(st, site.id, cut(1), { ...WHY, draw: 'S-101' });
  const x = R.replySlips(st).find(x => x.r.group === g);
  assert.deepEqual([was, x.rev, x.same], [0, 1, true]);
  // 電話で伝えて、出し直さない。次の改訂では、また知らせる
  const q = structuredClone(st), slip = () => R.replySlips(q).find(x => x.r.group === g)?.rev;
  assert.throws(() => R.skipReply(q, g, { d: q.date }), /不明/);
  R.skipReply(q, g, { d: q.date, person: '見本' });
  assert.equal(slip(), undefined);
  assert.throws(() => R.skipReply(q, g, { d: q.date, person: '見本' }), /ありません/);
  R.readBackup(R.makeBackup(q));
  R.revise(q, site.id, cut(1), WHY);
  assert.equal(slip(), 2);
  const r = reply();
  assert.deepEqual([r.v, r.rev], [x.r.v + 1, { no: 1, draw: 'S-101' }]);
  assert.ok(!R.replySlips(st).some(x => x.r.group === g && x.rev));
  const y1 = R.sellAll(st, site);
  R.setSell(st, site.id, { kind: 'sum', v: 700000 });
  R.revise(st, site.id, { ...cut(1), v: 650000 }, WHY);
  R.setSell(st, site.id, { kind: 'sum', v: 640000 });
  assert.deepEqual(R.sellLog(st, g).map(x => [x.t, x.y]), [['改訂1の前は', y0], ['改訂1で', y1], ['単価などの変更で', 700000], ['改訂2で', 650000], ['その後の変更で', 640000]]);
  R.readBackup(R.makeBackup(st));
  const b = structuredClone(st); b.replies.at(-1).rev = { no: 'x', draw: '' };
  assert.throws(() => R.readBackup(R.makeBackup(b)));
});

test('設計変更：一式の売値は決めた額だけ変わり、記録に前後が残る。1tあたりは重さで変わる', () => {
  const { st, site, free: [a] } = revSite();
  R.setSell(st, site.id, { kind: 'ton', v: 150000 });
  const k = R.revCheck(st, site.id, { edit: { [a.id]: { del: true } } });
  assert.ok(k.sell[1] < k.sell[0] && !k.sum);
  assert.throws(() => R.revCheck(st, site.id, { edit: { [a.id]: { del: true } }, v: 100 }), /自動で/);
  R.setSell(st, site.id, { kind: 'sum', v: 500000 });
  const r = R.revise(st, site.id, { edit: { [a.id]: { del: true } }, v: 450000 }, { ...WHY, sellBy: '購買の人' });
  assert.deepEqual([r.sell, r.sellBy], [[500000, 450000], { d: '2026-12-25', person: '購買の人' }]);
  assert.equal(R.sellOf(st, site), 450000);
  // 一式を変えないときは、据え置くと決めたことを残す
  const b = st.jobs.find(j => j.siteId === site.id && !R.revLock(st, j)), d = { edit: { [b.id]: { ...R.specOf(b), count: b.count - 1 } } };
  assert.throws(() => R.revise(st, site.id, d, WHY), /据え置くか変えるか/);
  assert.throws(() => R.revise(st, site.id, d, { ...WHY, keep: true, person: '' }), /不明/);
  const q = R.revise(st, site.id, d, { ...WHY, keep: true });
  assert.deepEqual([q.no, q.keep, q.how, q.sell], [2, true, { kind: 'sum', v: 450000 }, [450000, 450000]]);
  R.readBackup(R.makeBackup(st));
});

test('設計変更：前のデータにも記録の入れ物ができ、壊れた記録は断る', () => {
  const { st, site, free: [a] } = revSite();
  R.revise(st, site.id, { edit: { [a.id]: { del: true } } }, WHY);
  const bad = structuredClone(st);
  bad.revs[0].rows[0].was.dims = ['x'];
  assert.throws(() => R.readBackup(R.makeBackup(bad)), /壊れて/);
  delete st.revs;
  R.upgrade(st);
  assert.deepEqual(st.revs, []);
});

test('くずにした端材の金額は、後で仕入れ単価を変えても動かない。前の「端材を捨てる」は、くずに数え直さない', () => {
  const st = R.sample('2026-12-25'), x = R.offAges(st)[0], pid = R.lineOf(st, x.dia, x.len, x.g).home;
  R.scrapOff(st, { ...x, qty: 1, pid, why: '曲がり・さび' });
  const yen = R.offFlow(st, st.date).yen;
  assert.ok(yen > 0);
  for (const v of st.vendors) for (const i of v.items) if (i.price != null) i.price *= 2;
  assert.equal(R.offFlow(st, st.date).yen, yen);
  R.readBackup(R.makeBackup(st));
  const old = R.sample('2026-12-25');
  R.takeOut(old, x.dia, x.len, 1, '端材を捨てる', pid, x.g);
  for (const m of old.moves) { delete m.off; delete m.k; }
  delete old.offDays;
  R.upgrade(old);
  assert.equal(R.offFlow(old, old.date).scrap, 0);
  const f = R.offFlow(old, old.date);
  assert.ok(f.other < 0 && f.otherYen > 0); // 減った分の金額はプラス
});

test('設備総合効率：時間稼働率×性能×良品率。段取りは損、空きと昼休みは外す', () => {
  const st = E.sample('2026-12-25'), m = st.machines[0], id = m.id, get = () => R.oee(st, st.date).find(x => x.id === id), sum = l => l.reduce((a, x) => a + x.sec, 0);
  for (const x of st.machines) if (x.stop) E.resume(st, x.id);
  st.errors = []; st.effort = [];
  for (const x of st.machines) { x.log = []; x.op = ''; }
  st.multi = 1;
  E.advance(st, 3600);
  let a = get();
  const w = E.dayWork(st)[id];
  assert.ok(a.run > 0 && a.few);
  assert.ok(Math.abs(a.load + a.idle - w.total) < 1 && Math.abs(sum(a.parts) - a.load) < 1e-6);
  assert.ok(Math.abs(a.time - w.run / a.load) < 1e-9);
  assert.ok(Math.abs(a.all - a.time * Math.min(1, a.perf) * a.good) < 1e-9);
  // 昼休みに止まっていた時間は、分母に入れない
  const [x, y] = st.hours.lunch;
  E.advance(st, x - 600 - st.now); E.stop(st, id, '材料の絡み'); E.advance(st, y - x + 1200); E.resume(st, id);
  a = get();
  assert.equal(a.parts.find(p => p.k === '機械の問題').sec, 1200);
  assert.ok(Math.abs(a.load + a.idle + (y - x) - E.dayWork(st)[id].total) < 1);
  assert.ok(!R.oee(st, st.date).some(x => R.byId(st.machines, x.id).kind === 'hand'));
  // 翌日になっても、期間の中なら前の日の分も入る
  const d = st.date;
  E.nextDay(st); E.advance(st, 600);
  assert.ok(R.oee(st, d).find(x => x.id === id).load > a.load && get().load <= 600);
  R.readBackup(R.makeBackup(st));
});

test('設備総合効率：性能は係数の分だけ下がり、100%を超えたら掛け算では100%とする。不良は良品率だけを下げる', () => {
  const st = E.sample('2026-12-25'), m = st.machines.find(m => m.kind !== 'hand' && m.cur && !m.stop), id = m.id;
  const go = k => { st.effort = [{ d: st.date, machineId: id, op: m.op, act: 0, std: 0, run: 1000, make: 1000 * k }]; return R.oee(st, st.date).find(x => x.id === id); };
  const lo = go(0.8), hi = go(1.25), b = go(1);
  assert.ok(Math.abs(lo.perf - 0.8) < 1e-9 && Math.abs(lo.all - b.all * 0.8) < 1e-9);
  assert.ok(Math.abs(hi.perf - 1.25) < 1e-9 && Math.abs(hi.all - b.all) < 1e-9);
  st.effort = [];
  assert.deepEqual([R.oee(st, st.date).find(x => x.id === id).perf, R.oee(st, st.date).find(x => x.id === id).all], [null, null]);
  const j = R.byId(st.jobs, m.cur), n = R.oee(st, st.date).find(x => x.id === id).good;
  E.advance(st, 600);
  E.addDefect(st, { jobId: j.id, mid: id, n: 1, why: R.DEFECT[0], at: 'work' });
  const c = R.oee(st, st.date).find(x => x.id === id), s = R.defectSum(st, st.date).mid.find(x => x.k === id);
  assert.ok(n === 1 && c.good < 1 && Math.abs(c.good - (1 - s.rate)) < 1e-9);
  // 係数0.8（標準より速い担当者）なら、性能は約125%
  const f = E.sample('2026-12-25'), q = f.machines.find(x => x.id === id);
  f.multi = 1; f.effort = [];
  f.skill = { ...f.skill, [q.op]: { ...f.skill?.[q.op], [id]: { can: true, k: 0.8 } } };
  E.advance(f, 1800);
  const g = R.oee(f, f.date).find(x => x.id === id);
  assert.ok(g.perf > 1.15 && g.perf < 1.35, String(g.perf));
});

test('設備総合効率：加工の途中で運転がOFFの時間は、空きではなく損に数える', () => {
  const st = E.sample('2026-12-25'), m = st.machines.find(m => m.kind !== 'hand' && m.cur && !m.stop), get = () => R.oee(st, st.date).find(x => x.id === m.id);
  const off = () => { const M = Object.fromEntries(st.machines.map(x => [x.id, { work: x.cur ? +x.cur.slice(1) : 0, count: x.cur ? R.byId(st.jobs, x.cur).steps.find(s => s.machineId === x.id).done : 0, setup: 0, state: 0, alarm: 0 }])); R.plcApply(st, { sid: st.sid, day: Date.parse(st.date + 'T00:00:00Z') / 864e5 % 65536, clock: st.now + 300, m: M }); };
  const a = get(), was = E.dayWork(st)[m.id].total;
  off(); off();
  const b = get(), sec = b.parts.find(p => p.k === '加工の途中で運転OFF')?.sec || 0;
  assert.ok(sec >= 300, String(sec));
  assert.ok(Math.abs(b.load + b.idle - a.load - a.idle - (E.dayWork(st)[m.id].total - was)) < 1);
  assert.ok(R.stopSum(st, st.date).waits.some(x => x.k === '加工の途中で運転OFF'));
  // 加工を載せたまま終業した後は、損に数えない
  st.now = st.hours.close;
  const c = E.dayWork(st)[m.id].pause;
  off(); off();
  assert.equal(E.dayWork(st)[m.id].pause, c);
});

// 切曲機1台に、機械を決めた加工だけを並べる。l＝[太さ, 形, 出荷（e＝早い、z＝遅い）, 本数]
function oneQueue(l) {
  const st = E.sample('2026-12-25');
  for (const m of st.machines) Object.assign(m, { queue: [], cur: null, last: null, stop: null, setup: 300, setShape: 180, setSame: 60 });
  st.jobs = []; st.sites = []; st.events = [];
  const at = { e: E.siteFor(st, '早い', 13 * 3600, '2026-12-25').id, z: E.siteFor(st, '遅い', 15 * 3600, '2026-12-30').id };
  const ids = l.map(([dia, shape, s, count]) => { const j = E.addJob(st, { siteId: at[s], part: 'p', shape, dia, dims: shape === 'U' ? [400, 1500, 400] : [1500, 400], count }); E.setJob(st, j.id, { ways: ['a1'] }); return j.id; });
  for (const x of E.shortages(st)) E.receive(st, x.dia, x.len, x.bars, '', '入庫', x.g);
  st.machines[0].queue = [...ids];
  return { st, ids };
}

test('順番の組み直し：段取り替えが増える・減る・変わらないを、前と後で同じ範囲で数える', () => {
  const run = l => { const { st, ids } = oneQueue(l), r = E.replan(st); assert.ok(r && r.after < r.before); return { q: r.state.machines[0].queue.map(id => ids.indexOf(id)), a: r.setup.before, b: r.setup.after, st, r }; };
  const up = run([[10, 'U', 'z', 900], [10, 'U', 'z', 900], [13, 'U', 'z', 50], [13, 'U', 'e', 50]]);
  assert.deepEqual([up.q, up.a.n, up.b.n], [[3, 0, 1, 2], 2, 3]);
  assert.ok(up.b.sec > up.a.sec);
  const down = run([[10, 'U', 'z', 900], [13, 'U', 'e', 50], [10, 'U', 'z', 900], [13, 'U', 'e', 50]]);
  assert.deepEqual([down.q, down.a.n, down.b.n], [[1, 3, 0, 2], 4, 2]);
  assert.ok(down.b.sec < down.a.sec);
  const same = run([[10, 'U', 'z', 1800], [13, 'U', 'e', 50]]);
  assert.deepEqual([same.q, same.a], [[1, 0], same.b]);
  // changes() の合計と合い、見込みで実際に入る段取りの時間とも合う
  const sets = []; E.forecast(up.r.state, null, false, sets);
  const m = up.r.state.machines[0], k = E.coef(up.r.state, m.op, m.id);
  assert.ok(Math.abs(sets.reduce((a, x) => a + x.sec, 0) * k - up.b.sec) < 1e-6);
  assert.equal([...E.changes(up.r.state).values()].filter(x => x.k !== 'same').length, up.b.n);
});

test('順番の組み直し：出荷の時刻が同じなら、初めの順を崩さずに同じ太さ・同じ形を隣にする', () => {
  const { st, ids } = oneQueue([[10, 'U', 'z', 900], [13, 'L', 'z', 300], [10, 'L', 'z', 300], [13, 'U', 'z', 300], [10, 'U', 'z', 300], [13, 'L', 'z', 300], [13, 'U', 'e', 50]]);
  const r = E.replan(st);
  // 早い出荷が先頭。残りは D10（コ曲げ→L曲げ）、D13（L曲げ→コ曲げ）と、初めに出てきた順
  assert.deepEqual(r.state.machines[0].queue.map(id => ids.indexOf(id)), [6, 0, 4, 2, 1, 5, 3]);
  // 一番早い出荷の中に、いま機械に付いている太さと形があれば、それを先頭にする
  const b = oneQueue([[10, 'U', 'z', 1800], [10, 'U', 'e', 50], [13, 'U', 'e', 50], [13, 'L', 'e', 50]]);
  b.st.machines[0].last = { dia: 13, shape: 'L', g: 'SD295' };
  assert.deepEqual(E.replan(b.st).state.machines[0].queue.map(id => b.ids.indexOf(id)), [3, 2, 1, 0]);
});

test('順番の組み直し：案は、遅れる現場の数・遅れの合計・段取り・終わる早さの順に比べる', () => {
  const p = (n, late, sec, sum) => ({ n, late, set: { sec }, sum }), pick = (...l) => l.sort(E.byPlan)[0];
  const a = p(1, 900, 900, 900);
  for (const b of [p(2, 10, 10, 10), p(1, 901, 10, 10), p(1, 900, 901, 10), p(1, 900, 900, 901)]) { assert.equal(pick(b, a), a); assert.equal(pick(a, b), a); }
});

test('体験の組み直し：どの日に開いても、段取り替えは13回から12回、時間は8分減る（体験の最後の文に出る）', () => {
  for (let i = 0, d = '2026-12-20'; i < 30; i++, d = E.addDays(d, 1)) {
    const st = R.sample(d);
    E.resume(st, 'b1'); E.orderAll(st); for (const o of [...st.orders]) E.arrive(st, o.id);
    const { before, after } = E.replan(st).setup;
    assert.deepEqual([before.n, after.n, Math.round((after.sec - before.sec) / 60)], [13, 12, -8], d);
  }
});
