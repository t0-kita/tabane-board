// タバネの計算部分（画面なし）。時刻はすべて「その日の0時からの秒」。
(function (root) {
  'use strict';

  // 単位質量 kg/m（JIS G 3112 の公称値）
  const WEIGHT = { 10: 0.560, 13: 0.995, 16: 1.56, 19: 2.25, 22: 3.04, 25: 3.98 };
  const DIAS = Object.keys(WEIGHT).map(Number);
  // 鋼種（JIS G 3112 の種類の記号）。材料は「太さ・長さ・鋼種」の3つで見分け、鋼種が違うものは決して混ぜない
  const GRADES = ['SD295', 'SD345', 'SD390', 'SD490'];
  const stdG = dia => (dia <= 16 ? 'SD295' : 'SD345'); // 指定がないときの鋼種（慣例から決めた初期値）
  const matKey = (dia, len, g = stdG(dia)) => dia + '-' + len + '-' + g;
  const matName = x => `D${x.dia}${x.g ? ' ' + x.g : ''} ${x.len / 1000}m`;
  const byMat = (a, b) => a.dia - b.dia || (a.g < b.g ? -1 : a.g > b.g ? 1 : 0) || a.len - b.len;
  const LENS = [4000, 5000, 6000, 7000, 8000, 9000, 10000, 11000, 12000];
  const SHAPES = {
    I: { name: 'まっすぐ', dims: ['長さ'] },
    L: { name: 'L曲げ', dims: ['長いほう', '短いほう'] },
    U: { name: 'コ曲げ', dims: ['左の足', '底', '右の足'] },
    Z: { name: 'Z曲げ', dims: ['左の足', '段差', '右の足'] },
    V: { name: '45度曲げ', dims: ['長いほう', '短いほう'] },
    M: { name: 'ハット曲げ', dims: ['足', '高さ', '上の幅'] },
    K: { name: '片フック', dims: ['全体の長さ'] },
    W: { name: '両フック', dims: ['全体の長さ'] },
    C: { name: '中子筋', dims: ['全体の長さ'] },
    H: { name: 'フープ', dims: ['横', '縦'] },
  };
  const HOOKS = ['K', 'W', 'C', 'H'];  // 90度より大きく曲げる形
  const DT = 15;              // 1回で進める秒数
  const SETUP = 5 * 60;       // 段取りの初期値（機械ごとに変えられる）。m.setup＝太さ替え、m.setShape＝形替え、m.setSame＝替えなし
  // 働く時間の初期値。ふだんの設定は st.base、今日の実際は st.hours（昼休みなしは [0, 0]）
  const OPEN = 8 * 3600;
  const LUNCH = [12 * 3600, 13 * 3600];
  const CLOSE = 17 * 3600;
  const DAY = 24 * 3600;

  // 日付は 'YYYY-MM-DD'。時差の影響を受けないようUTCで数える
  const dayNo = d => Date.parse(d + 'T00:00:00Z') / 864e5;
  const addDays = (d, n) => new Date((dayNo(d) + n) * 864e5).toISOString().slice(0, 10);
  const validDate = d => /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(dayNo(d)) && addDays(d, 0) === d;
  // 出荷の時刻を「今日の0時からの秒」で表す。明日なら24時間以上、過ぎた日なら負になる
  // readyAt＝加工を終えておく時刻。出荷の前に、結束と積み込みの時間（prepOf）を取る
  // 2つの時刻（今日の0時からの秒）の間の、働く時間。夜・昼休み・休みの日は数えない
  function workBetween(st, a, b) {
    let sum = 0;
    for (let n = Math.floor(a / DAY); n * DAY < b; n++) {
      const h = hoursOf(st, addDays(st.date, n)), cut = (x, y) => Math.max(0, Math.min(b, n * DAY + y) - Math.max(a, n * DAY + x));
      if (!h.off) sum += cut(h.open, h.close) - cut(Math.max(h.open, h.lunch[0]), Math.min(h.close, h.lunch[1]));
    }
    return sum;
  }
  // 準備の時間（秒）。どの現場にもかかる分（st.prep）と、1束ごとの分（st.prepPer）
  const prepOf = (st, site) => st.prep + (st.prepPer ? st.prepPer * st.jobs.reduce((a, j) => a + (j.siteId === site.id ? bundleCount(j) : 0), 0) : 0);
  const readyAt = (st, site) => dueAt(st, site) - prepOf(st, site);
  const dueAt = (st, site) => (dayNo(site.date) - dayNo(st.date)) * DAY + site.due;

  // 曲げ内半径。内法直径は SD295・SD345 が D16以下3d・D19以上4d、SD390 と SD490（D25以下）が5d（公開されている配筋標準図で確認。SD490 の D29 以上は6dだが、扱わない）
  const innerR = (d, g) => (g === 'SD390' || g === 'SD490' ? 2.5 : d <= 16 ? 1.5 : 2) * d;
  // 曲げの内法直径。k＝太さ（呼び名の数字）の何倍か、mm＝直径
  const bendOf = (d, g) => ({ k: 2 * innerR(d, g) / d, mm: 2 * innerR(d, g) });
  const arc = (d, deg, g) => deg * Math.PI / 180 * (innerR(d, g) + d / 2);
  const corner = (d, g) => innerR(d, g) + d;                  // 外面の角から曲げ始めまで
  const deduct90 = (d, g) => 2 * corner(d, g) - arc(d, 90, g); // 90度曲げ1か所の差し引き

  // 外寸法から切断長(mm)。中心線で計算し10mm単位に切り上げ
  function cutLength(shape, dia, dims, g) {
    const sum = dims.reduce((a, b) => a + b, 0);
    let l;
    if (shape === 'I') return Math.ceil(sum);
    if (shape === 'L') l = sum - deduct90(dia, g);
    if (shape === 'U' || shape === 'Z') l = sum - 2 * deduct90(dia, g);
    if (shape === 'M') l = 2 * dims[0] + 2 * dims[1] + dims[2] - 4 * deduct90(dia, g);
    // 45度：外側の線が交わる点までを測る
    if (shape === 'V') l = sum - 2 * corner(dia, g) * Math.tan(Math.PI / 8) + arc(dia, 45, g);
    // 180度フック（余長4d）。長さはフックの外側まで
    if (shape === 'K') l = sum - corner(dia, g) + arc(dia, 180, g) + 4 * dia;
    if (shape === 'W') l = sum + 2 * (arc(dia, 180, g) - corner(dia, g) + 4 * dia);
    // 中子筋：両端が135度フック（余長6d）
    if (shape === 'C') l = sum + 2 * (arc(dia, 135, g) - corner(dia, g) + 6 * dia);
    // フープ：90度3か所＋135度フック2か所（余長6d）
    if (shape === 'H') l = 2 * sum - 3 * deduct90(dia, g) - 2 * corner(dia, g) + 2 * arc(dia, 135, g) + 12 * dia;
    return Math.ceil(l / 10 - 1e-9) * 10;
  }

  function checkSpec(s) {
    const need = SHAPES[s.shape].dims.length;
    if (s.g !== undefined && !GRADES.includes(s.g)) return `鋼種は ${GRADES.join('・')} のどれかです。`;
    if (s.g === 'SD490' && HOOKS.includes(s.shape)) return `SD490は、${SHAPES[s.shape].name}には登録できません。90度より大きく曲げるには、事前の曲げ試験が必要なためです。`;
    if (s.dims.length !== need || s.dims.some(x => !(x > 0))) return '寸法をすべて入れてください。';
    if (!Number.isInteger(s.count) || s.count < 1 || s.count > 5000) return '本数は1〜5000の整数で入れてください。';
    if (s.shape !== 'I') {
      const min = Math.ceil(2 * corner(s.dia, s.g));
      if (s.dims.some(x => x < min)) return `D${s.dia}${s.g ? ' ' + s.g : ''}を曲げるには、どの辺も${min}mm以上が必要です。`;
    }
    const len = cutLength(s.shape, s.dia, s.dims, s.g);
    if (len > 12000) return `切断長が${len.toLocaleString()}mmになります。定尺の12,000mm以内にしてください。`;
    return '';
  }

  const KEEP = 1000; // これ以上の長さが残ったら端材として取っておく(mm)

  // どの材料を何本使うか。端材を先に使い、次に残りの割合が小さい定尺から使う。
  // offcuts=取っておく端材（100mm単位に切り捨て）、scrap=捨てる割合
  function planBars(cut, count, stock, dia, keep = KEEP, g = stdG(dia)) {
    const lens = stock ? stock.filter(s => s.dia === dia && s.g === g && s.qty > 0) : LENS.map(len => ({ len, qty: Infinity }));
    const usable = lens.filter(s => s.len >= cut).map(s => ({ ...s, per: Math.floor(s.len / cut) }))
      .sort((a, b) => !!b.off - !!a.off || (a.len - a.per * cut) / a.len - (b.len - b.per * cut) / b.len || a.len - b.len);
    let left = count, total = 0, kept = 0;
    const uses = [], rest = new Map();
    const leave = (len, n) => {
      const l = Math.floor(len / 100) * 100;
      if (n > 0 && l >= keep) { rest.set(l, (rest.get(l) || 0) + n); kept += l * n; }
    };
    for (const s of usable) {
      if (left <= 0) break;
      const bars = Math.min(s.qty, Math.ceil(left / s.per)), made = Math.min(left, bars * s.per);
      const last = made - (bars - 1) * s.per;     // 最後の1本から取る本数
      uses.push({ len: s.len, bars, off: !!s.off });
      leave(s.len - s.per * cut, bars - 1);
      leave(s.len - last * cut, 1);
      left -= made; total += bars * s.len;
    }
    const offcuts = [...rest].map(([len, qty]) => ({ len, qty })).sort((a, b) => a.len - b.len);
    return { uses, missing: left, offcuts, scrap: total ? 1 - ((count - left) * cut + kept) / total : 0 };
  }

  const jobWeight = j => j.len / 1000 * j.count * WEIGHT[j.dia];
  // 書類と売値に使う重さ。加工ごとに0.1kg単位に丸めてから足す（書類の各行を足した値と、合計が合うように）
  const kg10 = j => Math.round(jobWeight(j) * 10), paperKg = l => l.reduce((a, j) => a + kg10(j), 0) / 10;
  const tonYen = (v, j) => Math.round(v * kg10(j) / 10000); // 1tあたりの単価から、加工1件の金額
  const byId = (list, id) => list.find(x => x.id === id);
  const jobOf = (st, id) => (st.ix ? st.ix.get(id) : byId(st.jobs, id)); // ix は見込みの計算だけが持つ早引き表
  const stepOf = (job, m) => job.steps.find(s => s.machineId === m.id);
  const jobDone = j => j.steps.every(s => s.done >= j.count);
  const jobRatio = j => (!j.count ? 1 : j.steps.reduce((a, s) => a + s.done, 0) / (j.count * j.steps.length)); // 0本＝設計変更で全部要らなくなった加工

  // t0〜t1 の状態を記録する。直前と同じ状態なら延ばす
  function log(m, t0, t1, s) {
    if (!m.log) return;
    const last = m.log[m.log.length - 1];
    if (last && last.s === s && last.t1 === t0) last.t1 = t1;
    else m.log.push({ t0, t1, s });
  }

  function issue(st, job) {
    const redo = !!job.issued, n = redo ? job.more : job.count; // 出庫済みなら、不良の作り直しに足す分
    // 見込みの計算では、材料が増えるまで、足りなかった加工を調べ直さない
    const k = st.ix && job.dia + job.g;
    if (k && st.lack.get(job.id) === (st.gain[k] || 0)) return false;
    const p = planBars(job.len, n, st.stock, job.dia, st.keep, job.g);
    if (p.missing) { if (k) st.lack.set(job.id, st.gain[k] || 0); return false; }
    const lots = st.lots ? p.uses.flatMap(u => pullLots(st, job, u)) : [];
    const from = p.uses.flatMap(u => takeFrom(st, st.stock.find(s => s.dia === job.dia && s.g === job.g && s.len === u.len), u.bars, redo ? `不良の作り直し（${job.part}）` : job.part, undefined, 'use'));
    if (redo) {
      if (st.lots) job.lots = [...(job.lots || []), ...lots];
      job.from = [...(job.from || []), ...from.map(f => ({ ...f, again: true }))]; // again＝作り直しに足した分
      job.issued = [...job.issued, ...p.uses];
      job.offcuts = [...(job.offcuts || []), ...p.offcuts];
      job.more = 0;
      return true;
    }
    if (st.lots) job.lots = lots;
    job.from = from;
    job.issued = p.uses;
    job.issuedOn = st.date;
    job.offcuts = p.offcuts;
    return true;
  }
  // その工程で、いま何本まで作れるか。不良を作り直している間は、材料と前の工程の良品の本数まで
  const capOf = (job, step) => { const i = job.redo ? job.steps.indexOf(step) : -1; return i < 0 ? job.count : i ? Math.min(job.count, job.steps[i - 1].done) : job.count - (job.more || 0); };

  // ---- 初品の確認 ----
  // st.first {on：使うか、auto：見本の時計では自動でOKにするか}。段取りの最後の FIRST 秒を確認の時間とする（仮の値）
  const FIRST = 120;
  const firstSec = (st, m) => (st.first?.on && m.kind !== 'hand' ? FIRST : 0);
  const waitFirst = (st, m) => { const s = m.cur && st.first?.on && stepOf(jobOf(st, m.cur), m); return !!s && !!s.set?.chk && !s.first && m.setupLeft > 0 && m.setupLeft <= s.set.chk * coef(st, m.op, m.id); };
  // 初品がだめで、直している間（このあと、もう一度確かめる）。印は、段取りをやり直すと消える
  const redoFirst = (st, m) => waitFirst(st, m) && m.chkAt == null && !!stepOf(jobOf(st, m.cur), m).set.refirst;
  // plc＝PLCにつないでいるとき。機械は止めていないので、記録だけ残す
  function okFirst(st, mid, plc) {
    const m = byId(st.machines, mid), s = m.cur && stepOf(byId(st.jobs, m.cur), m);
    if (!(plc ? s && s.set?.chk && !s.first : waitFirst(st, m))) throw new Error('初品の確認を待っている機械ではありません。');
    s.first = { d: st.date, t: st.now, op: m.op };
    m.chkAt = null;
    if (!plc) { m.setupLeft = 0; if (!m.stop) m.status = 'run'; }
  }

  // ---- 不良の記録 ----
  // st.defects {id, d, t, jobId, mid（見つけた工程）, op, n, why, at（first＝初品、work＝加工中、check＝検品、site＝出荷したあとに現場）, heat, to（scrap＝くず、cut＝短く切って端材、keep＝本数ちがいで、切っていない材料が残っている、part＝本数ちがいで、前の工程まで済んだ物が残っている、''＝本数ちがいで、物も材料もない）, len}
  // 良品の本数（step.done）から引くので、同じ加工の残りの本数が増える。step.ng＝その工程で引いた本数（PLCの本数は、不良も数えたまま）
  const DEFECT = ['寸法', '角度', 'きず', '曲げ割れ', '本数ちがい', '太さ・鋼種の取り違え'], FOUND = { first: '初品', work: '加工中', check: '検品', site: '現場' };
  // 現場で見つかった不良（at が 'site'）だけが持つもの：ours（工場の不良か。yes・no・tbd＝分からない）, fee（費用の負担。own＝自社、client＝先方、tbd＝未定）, madeOn（作った日）
  const OURS = { yes: 'はい', no: 'いいえ', tbd: '分からない' }, FEE = { own: '自社', client: '先方', tbd: '未定' };
  // 工場の不良でない物（運び込んだあとの曲がりなど）は、不良率と再発の数に入れない。費用をだれが持つかとは別に決める
  const ownBad = x => x.ours !== 'no';
  // plc＝PLCにつないでいるとき。機械は待たずに動くので、だめだった初品も機械の本数に入る（まだ数えていなくても、これから入る）
  function addDefect(st, { jobId, mid, n, why, at, heat = '', to = 'scrap', len = 0, plc = false, ours = 'tbd', fee = 'tbd' }) {
    const j = byId(st.jobs, jobId), i = j ? j.steps.findIndex(s => s.machineId === mid) : -1, site = j && byId(st.sites, j.siteId);
    if (i < 0) throw new Error('加工と工程を選んでください。');
    if (site.shippedAt) { if (at !== 'site') throw new Error('出荷が終わった加工は、見つけた所を「現場」にして記録してください。'); return siteDefect(st, j, site, { mid, n, why, heat, ours, fee }); }
    if (at === 'site') throw new Error('「現場」は、出荷が終わった加工だけで選べます。');
    if (bundles(j).some(u => site.load[u.key])) throw new Error('積み込んだ束があります。先に降ろしてください。');
    if (!DEFECT.includes(why)) throw new Error('不良の理由を選んでください。');
    if (!Object.hasOwn(FOUND, at)) throw new Error('見つけた所を選んでください。');
    const step = j.steps[i], first = at === 'first';
    if (first ? !j.issued || step.done >= j.count : !step.done) throw new Error('この工程では、まだ1本もできていません。');
    if (!Number.isInteger(n) || n < 1 || n > (first ? 1 : step.done)) throw new Error(first ? '初品は1本です。' : `不良の本数は、1〜${step.done}の整数で入れてください。`);
    if (j.steps.slice(0, i + 1).some(s => byId(st.machines, s.machineId).gone)) throw new Error('加工した機械を削除しているので、作り直しを足せません。');
    if (why === '本数ちがい') to = to === 'part' ? (i ? 'part' : 'keep') : to === 'keep' ? 'keep' : '';
    else if (to === 'cut') { if (!Number.isInteger(len) || len % 100 || len < st.keep || len > j.len) throw new Error(`端材の長さは、${st.keep}〜${Math.floor(j.len / 100) * 100}mmで、100mm単位で入れてください。`); }
    else if (to !== 'scrap') throw new Error('不良になった物の行き先を選んでください。');
    const rec = { id: ++st.defSeq, d: st.date, t: st.now, jobId, mid, op: byId(st.machines, mid).op, n, why, at, heat: heatOk(heat), to, len: to === 'cut' ? len : 0, ...(first && !(plc && step.done) && { extra: true }) }; // extra＝できた本数の記録に入っていない1本
    if (j.steps[0].done >= j.count) for (const o of j.offcuts || []) o.back = true; // 切り終わったときに、もう戻してある
    j.redo = (j.redo || 0) + n;
    j.steps.forEach((s, k) => {
      if (k > i || (k === i && first && !plc) || (k < i && to === 'part')) return;
      const m = byId(st.machines, s.machineId), was = s.done >= j.count;
      s.done = Math.max(0, s.done - n); s.prog = s.done; s.ng = (s.ng || 0) + n;
      if (was) { s.fin = true; m.queue = m.queue.filter(x => x !== jobId); m.queue.splice(m.cur ? m.queue.indexOf(m.cur) + 1 : 0, 0, jobId); } // 終わっていた工程は、次の順番に入れ直す
    });
    if (first && !plc) { const m = byId(st.machines, mid); if (m.cur === jobId) { m.setupLeft = Math.max(m.setupLeft, (step.set?.chk || FIRST) * coef(st, m.op, mid)); if (step.set) step.set.refirst = true; } m.chkAt = null; } // 直して、もう一度確かめる
    j.doneAt = null; delete j.doneOn;
    if (to === 'cut') {
      addOffcut(st, j.dia, len, n, `不良を短く切った端材（${j.part}）`, undefined, j.g, j);
      j.offcuts = [...(j.offcuts || []), { len, qty: n, back: true }];
    }
    if (to !== 'keep' && to !== 'part') { // 材料や途中の物が残っていれば、それで作る
      j.more = (j.more || 0) + n;
      issue(st, j); // 足りなければ j.more に残り、材料が届くのを待つ
    }
    st.defects.push(rec);
    return rec;
  }
  // 現場で見つかった不良を、あと何本記録できるか
  const siteLeft = (st, j) => j.count - st.defects.reduce((a, x) => a + (x.jobId === j.id && x.at === 'site' ? x.n : 0), 0);
  // 出荷したあとに、現場で見つかった不良。記録だけを残し、できた本数・在庫・出荷の記録は動かさない。mid は、原因と思う工程
  function siteDefect(st, j, site, { mid, n, why, heat, ours, fee }) {
    const left = siteLeft(st, j);
    if (!DEFECT.includes(why)) throw new Error('不良の理由を選んでください。');
    if (left < 1) throw new Error('この加工は、出荷した全部の本数を記録しています。');
    if (!Number.isInteger(n) || n < 1 || n > left) throw new Error(`不良の本数は、1〜${left}の整数で入れてください。`);
    if (!Object.hasOwn(OURS, ours)) throw new Error('工場の不良かどうかを選んでください。');
    if (!Object.hasOwn(FEE, fee)) throw new Error('費用の負担を選んでください。');
    // 作った日と担当は、その工程の記録から引く。担当が2人以上なら、だれの分かは決められない
    const of = f => st.records.filter(r => r.machineId === mid && f(r.jobId)), own = of(id => id === j.id), l = own.length ? own : of(id => tagNo(byId(st.jobs, id)) === tagNo(j)), ops = [...new Set(l.map(r => r.op).filter(Boolean))];
    const rec = { id: ++st.defSeq, d: st.date, t: st.now, jobId: j.id, mid, op: ops.length === 1 ? ops[0] : '', n, why, at: 'site', heat: heatOk(heat), to: '', len: 0, ours, fee, madeOn: l.reduce((a, r) => (r.d > a ? r.d : a), '') || site.shippedOn };
    st.defects.push(rec);
    return rec;
  }
  // k＝'ours' か 'fee'
  function setSiteBad(st, id, k, v) {
    const x = byId(st.defects, id), list = { ours: OURS, fee: FEE }[k];
    if (x?.at !== 'site') throw new Error('あとから選び直せるのは、現場で見つかった不良だけです。');
    if (!list || !Object.hasOwn(list, v)) throw new Error('選び直す中身がちがいます。');
    x[k] = v;
  }
  // ---- 再発を防ぐ対策 ----
  // st.defects[].fix {no（同じ対策をまとめる番号）, m4（原因の4M）, cause（一言）, what（対策）, who（担当）, due（期限）, done（済んだ日。まだなら ''）, seq（済みにしたときの、最後の不良の番号）}
  // 1つの対策を何件かの不良に付けたときは、同じ中身を同じ no で持つ。直すときは、同じ no の全部を直す
  const M4 = ['人', '機械', '材料', '方法'];
  const fixMates = (st, id) => { const x = byId(st.defects, id); return x ? x.fix ? st.defects.filter(y => y.fix?.no === x.fix.no) : [x] : []; };
  // 同じ理由・同じ機械で、まだ対策のない不良（自分は除く）
  const fixSame = (st, id) => { const x = byId(st.defects, id); return x ? st.defects.filter(y => y.id !== id && !y.fix && ownBad(y) && y.why === x.why && y.mid === x.mid) : []; };
  // 対策が済んだあとに出た不良か。同じ日なら、記録した順で決める。現場で見つかった物は、作った日で決める（対策の前に作った物は、再発ではない）
  const afterFix = (f, x) => !!f.done && ownBad(x) && (x.madeOn ? x.madeOn > f.done : x.d > f.done || (x.d === f.done && x.id > f.seq));
  // 対策が済んでから、同じ理由・同じ機械で出た不良の件数
  const fixAgain = (st, x) => x.fix?.done ? st.defects.filter(y => y.why === x.why && y.mid === x.mid && afterFix(x.fix, y)).length : 0;
  // 済んだあとにまた出た不良に付けた、次の対策。いくつもあれば最後のもの
  const nextFix = (st, x) => st.defects.findLast(y => y.fix && y.fix.no !== x.fix.no && y.why === x.why && y.mid === x.mid && afterFix(x.fix, y))?.fix || null;
  // fix が null なら、対策を消す
  function setFix(st, ids, fix) {
    const L = [...new Set(ids.flatMap(id => fixMates(st, id)))].sort((a, b) => a.id - b.id);
    if (!L.length) throw new Error('対策を付ける不良を選んでください。');
    if (!fix) { for (const x of L) delete x.fix; return null; }
    if (L.some(x => x.why !== L[0].why || x.mid !== L[0].mid)) throw new Error('まとめて付けられるのは、同じ理由・同じ機械の不良だけです。');
    const t = (v, n) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, n), old = L.find(x => x.fix)?.fix, last = L.reduce((a, x) => ((x.madeOn || x.d) > a ? x.madeOn || x.d : a), '');
    const f = { no: old ? old.no : L[0].id, m4: fix.m4, cause: t(fix.cause, 60), what: t(fix.what, 100), who: t(fix.who, 20), due: fix.due, done: fix.done || '', seq: old && old.done === (fix.done || '') ? old.seq : st.defSeq };
    if (!M4.includes(f.m4)) throw new Error('原因を、人・機械・材料・方法から選んでください。');
    if (!f.what) throw new Error('対策を入れてください。');
    if (!f.who) throw new Error('担当を入れてください。');
    if (!okDate(f.due)) throw new Error('期限を選んでください。');
    if (f.done && (!okDate(f.done) || f.done > st.date)) throw new Error('済んだ日は、今日までの日付を選んでください。');
    if (f.done && f.done < last) throw new Error('済んだ日が、不良が出た日より前です。済んだあとに出た不良には、新しい対策を書いてください。');
    if (L.some(x => afterFix(f, x))) throw new Error('済んだあとに出た不良には、新しい対策を書いてください。');
    if (f.due < last) throw new Error('期限を、不良が出た日より前にはできません。');
    for (const x of L) x.fix = { ...f };
    return f;
  }
  // 期限を過ぎた対策。同じ対策は1つにまとめる
  const lateFixes = st => [...new Map(st.defects.filter(x => ownBad(x) && x.fix && !x.fix.done && x.fix.due < st.date).map(x => [x.fix.no, x])).values()].sort((a, b) => (a.fix.due < b.fix.due ? -1 : 1));

  // 不良1件でかかったおおよその額。材料（端材にした分は引く）と、そこまでの工程の機械と人
  // その加工で実際に出した材料の、1tあたりの単価。長さの違う材料を混ぜたときは、使った割合でならす。未登録しかなければ null
  function issuedTon(st, j) {
    const l = j.issued || [], t = l.reduce((a, u) => a + u.len * u.bars, 0);
    return t && l.some(u => perTon(st, j.dia, u.len, j.g) !== null) ? l.reduce((a, u) => a + u.len * u.bars * (perTon(st, j.dia, u.len, j.g) || 0), 0) / t : null;
  }
  function defectYen(st, x) {
    const j = byId(st.jobs, x.jobId), i = j.steps.findIndex(s => s.machineId === x.mid);
    const p = issuedTon(st, j) ?? 0;
    const work = j.steps.slice(x.to === 'part' ? i : 0, x.at === 'site' ? undefined : i + (x.at === 'first' ? 0 : 1)) // 現場の物は、全部の工程が済んでいる
      .reduce((a, s) => { const m = byId(st.machines, s.machineId); return a + x.n * stdOf(m, j) * (m.rate || 0) / 3600; }, 0);
    return (['keep', 'part'].includes(x.to) ? 0 : x.n) * (j.len - (x.len || 0)) / 1e6 * WEIGHT[j.dia] * p + work;
  }
  // from 日からの不良。made＝切った本数（最初の工程でできた本数。不良も入る）。数えるのは own に合うものだけで、list には全部入れる
  // 現場の不良は前の日に作った物なので、作った本数より多くなることがある。そのときは率を出さない
  function defectSum(st, from, own = ownBad) {
    const list = st.defects.filter(x => x.d >= from), l = list.filter(own), n = l.reduce((a, x) => a + x.n, 0);
    const made = st.records.reduce((a, r) => a + (r.d >= from && byId(st.jobs, r.jobId)?.steps[0].machineId === r.machineId ? r.n : 0), 0) + l.reduce((a, x) => a + (x.extra && byId(st.jobs, x.jobId).steps[0].machineId === x.mid ? 1 : 0), 0);
    const by = f => [...Map.groupBy(l, f)].map(([k, v]) => ({ k, n: v.reduce((a, x) => a + x.n, 0) })).sort((a, b) => b.n - a.n);
    const rate = (a, key) => a.map(x => { const made = st.records.reduce((s, r) => s + (r.d >= from && r[key] === x.k ? r.n : 0), 0) + l.filter(y => y.extra && y[key === 'op' ? 'op' : 'mid'] === x.k).length; return { ...x, made, rate: made >= x.n ? x.n / made : null }; });
    const again = l.filter(x => st.defects.some(y => y.fix && y.why === x.why && y.mid === x.mid && afterFix(y.fix, x))).length; // 対策が済んだあとに、また出たもの
    return { list, other: list.reduce((a, x) => a + (ownBad(x) ? 0 : x.n), 0), none: l.filter(x => !x.fix).length, again, n, made, rate: made && made >= n ? n / made : null, yen: l.reduce((a, x) => a + defectYen(st, x), 0), why: by(x => x.why), at: by(x => x.at), mid: rate(by(x => x.mid), 'machineId'), op: rate(by(x => x.op).filter(x => x.k), 'op') };
  }

  // ---- 入荷の記録とヒート番号 ----
  // st.lots {id, d, t, dia, len, g, qty, left（まだ使っていない本数）, heat（ヒート番号）, sheet（ミルシートを受け取ったか）, cert（ミルシートの番号）, vendor, po}
  // 端材の行は src（元の行のid。0＝記録の前からあった在庫）を持ち、ヒート番号は元の行から引く。見込みの計算の写しは lots を持たない
  // どの束を使ったかは分からないので、先に入ったものから使ったとみなす。違うときは人が job.heat に書く
  // 在庫表の本数が正。人の出庫や棚卸で減った分は、古い行から減らす
  function lotsNow(st, dia, len, g) {
    const l = st.lots.filter(x => x.dia === dia && x.len === len && x.g === g && x.left > 0), have = st.stock.find(x => x.dia === dia && x.len === len && x.g === g)?.qty || 0;
    let over = l.reduce((a, x) => a + x.left, 0) - have;
    return { have, list: l.map(lot => { const cut = Math.max(0, Math.min(over, lot.left)); over -= cut; return { lot, left: lot.left - cut }; }) };
  }
  const leftOf = (st, lot) => lotsNow(st, lot.dia, lot.len, lot.g).list.find(x => x.lot === lot)?.left || 0;
  function pullLots(st, job, u) {
    const { have, list } = lotsNow(st, job.dia, u.len, job.g), out = [];
    let n = u.bars;
    const old = Math.min(n, have - list.reduce((a, x) => a + x.left, 0)); // 記録の前からあった在庫が一番古い
    if (old > 0) { out.push({ lot: 0, len: u.len, bars: old }); n -= old; }
    for (const x of list) {
      const k = Math.min(n, x.left);
      x.lot.left = x.left - k; n -= k;
      if (k) out.push({ lot: x.lot.id, len: u.len, bars: k });
    }
    return out;
  }
  // 加工に使った入荷の行。端材は元の入荷までたどる。null は、記録の前からあった在庫
  function lotsOf(st, job) {
    const seen = new Set(), out = [], go = id => {
      if (seen.has(id)) return;
      seen.add(id);
      const x = id && byId(st.lots, id);
      if (x && x.off) x.src.forEach(go); else if (!out.includes(x || null)) out.push(x || null);
    };
    for (const x of job.lots || []) go(x.lot);
    return out;
  }
  const heatText = v => String(v ?? '').normalize('NFKC').trim().toUpperCase();
  function heatOk(v) {
    v = heatText(v);
    if (v.length > 20) throw new Error('ヒート番号は20文字以内で入れてください。');
    return v;
  }
  function setLot(st, id, ch) {
    const x = byId(st.lots, id);
    if (!x || x.off) throw new Error('その入荷の記録はありません。');
    if ('heat' in ch) x.heat = heatOk(ch.heat);
    if ('cert' in ch) { x.cert = String(ch.cert).trim().slice(0, 30); if (x.cert) x.sheet = true; }
    if ('sheet' in ch) x.sheet = !!ch.sheet;
  }
  // 加工に使ったヒート番号を人が書く（複数は「、」で区切る）。空にすると、入荷の記録から出したものに戻る
  function setHeat(st, jobId, v) {
    const j = byId(st.jobs, jobId), l = [...new Set(String(v).split(/[、,，\s]+/).map(heatOk).filter(Boolean))];
    if (l.length > 10) throw new Error('ヒート番号は10個までです。');
    if (l.length) j.heat = l.join('、'); else delete j.heat;
  }
  // 加工のヒート番号とミルシート。lack＝番号が分からない分があるか、sheet＝全部のミルシートがそろっているか
  function heatsOf(st, job) {
    if (job.heat) {
      const heats = job.heat.split('、'), l = heats.map(h => st.lots.filter(x => !x.off && x.heat === h && x.dia === job.dia && x.g === job.g));
      return { heats, own: true, lack: false, sheet: l.every(x => x.some(y => y.sheet)) };
    }
    const l = lotsOf(st, job);
    return { heats: [...new Set(l.map(x => x?.heat).filter(Boolean))], own: false, lack: !l.length || l.some(x => !x?.heat), sheet: l.length > 0 && l.every(x => x?.sheet) };
  }

  // ---- この束をたどる ----
  // 1つの加工について、使った材料と、加工の前後に変わったことを、残っている記録から集める。新しい記録は持たない
  // 担当が変わった時刻は記録にないので、日だけを出す（t が null）。どの束にどの材料を使ったかは分からないので、加工ごとに出す
  function bundleTrace(st, job) {
    const h = heatsOf(st, job), heatLot = k => st.lots.find(x => !x.off && x.heat === k && x.dia === job.dia && x.g === job.g && x.sheet) || st.lots.find(x => !x.off && x.heat === k && x.dia === job.dia && x.g === job.g);
    const mats = !job.issued ? [] : h.own ? h.heats.map(k => ({ heat: k, lot: heatLot(k) || null })) : lotsOf(st, job).map(x => ({ heat: x?.heat || '', lot: x }));
    // 終わってから束を分けた加工は、分ける前の記録を見る
    const own = x => st.trace.some(r => r.id === x.id) || st.records.some(r => r.jobId === x.id), ids = new Set(own(job) ? [job.id] : st.jobs.filter(x => tagNo(x) === tagNo(job)).map(x => x.id));
    const at = (a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : (a.t ?? -1) - (b.t ?? -1)), ev = [];
    const steps = job.steps.map(s => {
      const m = byId(st.machines, s.machineId), all = st.trace.filter(r => r.m === m.id), l = all.filter(r => ids.has(r.id)), a = l[0], z = l.at(-1);
      const ops = [], recs = st.records.filter(r => ids.has(r.jobId) && r.machineId === m.id).sort((x, y) => (x.d < y.d ? -1 : x.d > y.d ? 1 : 0));
      for (const r of recs) if (r.op && r.op !== ops.at(-1)) { if (ops.length) ev.push({ k: 'op', d: r.d, t: null, m, from: ops.at(-1), to: r.op }); ops.push(r.op); }
      if (a) {
        const prev = all[all.indexOf(a) - 1], pj = prev && byId(st.jobs, prev.id);
        if (['dia', 'shape'].includes(s.set?.k)) ev.push({ k: 'set', d: a.d, t: a.t0, m, why: s.set.k, from: pj && (s.set.k === 'dia' ? pj.dia !== job.dia : pj.shape !== job.shape) ? pj : null });
        for (const x of [...st.errors, ...(m.stop ? [{ d: st.date, machineId: m.id, reason: m.stop.reason, t0: m.stop.since, t1: null }] : [])]) {
          // 止まったあと、次に動いたのがこの加工なら入れる。作り直しなどで間に入った、別の加工の停止は入れない
          const i = x.t1 === null ? -1 : all.findIndex(r => r.d > x.d || (r.d === x.d && r.t0 >= x.t1)), next = all[i];
          const busy = next ? ids.has(next.id) : ids.has(m.cur);
          if (x.machineId === m.id && busy) ev.push({ k: 'stop', d: x.d, t: x.t0, m, why: x.reason, sec: x.t1 === null ? null : x.t1 - x.t0, before: x.t1 !== null && (x.d < a.d || (x.d === a.d && x.t1 <= a.t0)) });
        }
      }
      return { m, done: s.done, ops, from: a && { d: a.d, t: a.t0 }, to: z && { d: z.d, t: z.t1 }, first: s.first || null };
    });
    for (const x of st.defects) if (ids.has(x.jobId)) ev.push({ k: 'bad', d: x.d, t: x.t, m: byId(st.machines, x.mid), x });
    return { job, own: h.own, lack: h.lack, mats, steps, ev: ev.sort(at) };
  }
  // 番号から加工を探す。絵符の番号か、納品書の番号（納品書なら、その現場の加工を全部）
  function findTrace(st, no) {
    const text = toHalf(String(no)).trim(); if (!text) throw new Error('絵符か納品書の番号を入れてください。');
    const s = st.sites.find(x => x.note?.no && x.note.no === text);
    if (s) return { site: s.id, jobs: st.jobs.filter(j => j.siteId === s.id && j.count).map(j => j.id), tag: '' };
    const p = parseTag(st, no), u = p.job && (p.bundle === null ? null : bundles(p.job).find(x => x.no === p.bundle));
    if (/^\d{8}-\d+$/.test(text)) throw new Error(`${text}の納品書はありません。`);
    if (p.bad) throw new Error('番号の形が違います。絵符なら 0003-1、納品書なら 20261226-1 のように入れてください。');
    if (!p.job || (p.bundle !== null && !u)) throw new Error(`${p.text}の絵符はありません。`);
    return { site: p.job.siteId, jobs: [p.job.id], tag: u ? u.tag : '' };
  }

  // ---- 置き場ごとの在庫 ----
  // 在庫の行：qty=合計、at={置き場id: 本数}（''は未定）、home=いつもの置き場。qty は必ず at の合計
  const placeName = (st, id) => (byId(st.places, id) || { name: '未定' }).name;
  // 端材の動きには off と k（use＝加工に使った、back＝加工から戻した、scrap＝くずにした。人の出し入れ・移動・棚卸は付けない）を付ける
  function logMove(st, s, qty, why, pid, k) {
    if (st.moves) st.moves.push({ d: st.date, t: st.now, dia: s.dia, g: s.g, len: s.len, qty, why, p: placeName(st, pid), ...(s.off && { off: true, ...(k && { k }) }) });
  }
  function put(s, pid, n) {
    s.at[pid] = (s.at[pid] || 0) + n;
    if (!s.at[pid]) delete s.at[pid];
    s.qty += n;
  }
  function addTo(st, s, n, why, pid, kind) {
    const k = pid ?? s.home;
    put(s, k, n);
    if (!s.home) s.home = k;       // 最初に置いた場所を、いつもの置き場にする
    logMove(st, s, n, why, k, kind);
  }
  // 置き場の指定がなければ、いつもの置き場、次に本数の多い場所から出す
  function takeFrom(st, s, n, why, pid, kind) {
    const order = pid !== undefined ? [pid] : Object.keys(s.at).sort((a, b) => (b === s.home) - (a === s.home) || s.at[b] - s.at[a]);
    const taken = [];
    for (const k of order) {
      const x = Math.min(n, s.at[k] || 0);
      if (!x) continue;
      put(s, k, -x); n -= x;
      logMove(st, s, -x, why, k, kind);
      taken.push({ place: placeName(st, k), len: s.len, bars: x });
    }
    return taken;
  }

  // 端材を在庫に足す。同じ長さの定尺があれば、そこに合わせる。job＝切った加工（人が足したときは無し）
  function addOffcut(st, dia, len, qty, why, pid, g = stdG(dia), job = null) {
    if (st.ix) st.gain[dia + g] = (st.gain[dia + g] || 0) + 1;
    let s = st.stock.find(x => x.dia === dia && x.len === len && x.g === g);
    if (!s) st.stock.push(s = { dia, len, g, qty: 0, min: 0, at: {}, home: st.offHome, off: true });
    addTo(st, s, qty, why, pid, job && 'back');
    if (st.lots) st.lots.push({ id: ++st.lotSeq, off: true, d: st.date, dia, len, g, qty, left: qty, src: job?.lots ? [...new Set(job.lots.map(x => x.lot))] : [0] });
  }

  // ---- 端材のたまり ----
  // 端材を、在庫に戻した日ごとに分ける（古い順）。d が空＝戻した日の記録がない分で、一番古いとみなす。
  // use＝使う予定（古いものから使う）、old＝st.offDays 日以上たった
  const SCRAP_WHY = ['曲がり・さび', '短くて使い道がない', '長く使っていない', '置き場が足りない', 'その他'];
  const OFF_RUN = 3; // 増えた分が、この期間の数だけ続けてプラスなら知らせる（仮の決め）
  const offKg = (x, n = x.qty) => n * x.len / 1000 * WEIGHT[x.dia];
  function offAges(st, use = planPending(st).use) {
    return st.stock.filter(s => s.off && s.qty > 0).flatMap(s => {
      const { have, list } = lotsNow(st, s.dia, s.len, s.g), by = new Map([['', have - list.reduce((a, x) => a + x.left, 0)]]);
      for (const x of list) by.set(x.lot.d, (by.get(x.lot.d) || 0) + x.left);
      let plan = use[matKey(s.dia, s.len, s.g)] || 0;
      return [...by].filter(x => x[1] > 0).sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([d, qty]) => {
        const n = Math.min(plan, qty), days = d ? Math.round((Date.parse(st.date) - Date.parse(d)) / 864e5) : null;
        plan -= n;
        return { dia: s.dia, len: s.len, g: s.g, d, days, qty, use: n, kg: offKg(s, qty), old: days !== null && days >= st.offDays };
      });
    }).sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : a.dia - b.dia || a.len - b.len));
  }
  function setOffDays(st, n) {
    if (!Number.isInteger(n) || n < 1 || n > 365) throw new Error('日数は1〜365の整数で入れてください。');
    st.offDays = n;
  }
  // 端材をくずにする。もとの加工の原価と歩留まりは変えず、くずにした日の記録（moves）だけに残す
  function scrapOff(st, { dia, len, g, d, qty, pid, why, memo = '' }) {
    const s = st.stock.find(x => x.off && x.dia === dia && x.len === len && x.g === g), r = s && offAges(st, {}).find(x => x.dia === dia && x.len === len && x.g === g && x.d === d);
    if (!r) throw new Error('その端材は、もうありません。');
    if (!Number.isInteger(qty) || qty < 1 || qty > r.qty) throw new Error(`本数は1〜${r.qty}の整数で入れてください。`);
    if (qty > (s.at[pid] || 0)) throw new Error(`${placeName(st, pid)}にあるのは${s.at[pid] || 0}本です。`);
    if (!SCRAP_WHY.includes(why)) throw new Error('くずにする理由を選んでください。');
    memo = String(memo).trim();
    if (why === 'その他') { if (!memo || memo.length > 30) throw new Error('「その他」のときは、理由を30文字以内で入れてください。'); why = memo; }
    let n = qty;
    // 棚卸などで減った分を先に古い行へ反映し、選んだ日の行から引く（在庫だけ減らすと、いちばん古い日の分が減ったことになる）
    for (const x of lotsNow(st, dia, len, g).list) {
      const k = x.lot.d === d ? Math.min(n, x.left) : 0;
      x.lot.left = x.left - k; n -= k;
    }
    takeFrom(st, s, qty, `端材をくずにした（${why}）`, pid, 'scrap');
    const m = st.moves.at(-1), yen = scrapPrice(st, m);
    if (d) m.from = d;
    if (yen !== null) m.yen = Math.round(yen); // 後で仕入れ単価を変えても動かさない
  }
  // from〜to の端材の動き（kg）。net＝増えた分。by＝置き場ごとの増えた分
  function offFlow(st, from, to = st.date) {
    const r = { back: 0, use: 0, scrap: 0, other: 0, otherYen: 0, net: 0, by: {}, yen: 0, miss: new Set() };
    for (const m of st.moves) if (m.off && m.d >= from && m.d <= to) {
      const kg = offKg(m);
      r[m.k || 'other'] += m.k && m.k !== 'back' ? -kg : kg;
      r.net += kg;
      if (m.k || m.why !== '移動') r.by[m.p] = (r.by[m.p] || 0) + kg; // 置き場の間で動かした分は、増えたとみなさない
      if (!m.k) r.otherYen += scrapPrice(st, m) ?? 0; // 減った分をプラスで数える
      if (m.k === 'scrap') { const y = scrapPrice(st, m); if (y === null) r.miss.add(`D${m.dia} ${m.g}の材料`); else r.yen += y; }
    }
    return { ...r, miss: [...r.miss] };
  }
  // くずにした端材1件の材料費。くずにした時の額（m.yen）。その時に単価が未登録だった分は、いまの仕入れ単価で出す
  const scrapPrice = (st, m) => { if (m.yen !== undefined) return m.yen; const p = perTon(st, m.dia, m.len, m.g); return p === null ? null : -offKg(m) / 1000 * p; };
  // 端材が OFF_RUN 期間続けて増えているか。記録がそこまでなければ null。kg＝期間ごとの増えた分（古い順）、p＝一番増えた置き場
  function offGrow(st, days) {
    const first = addDays(st.date, 1 - days * OFF_RUN);
    if (st.start > first) return null;
    const kg = Array.from({ length: OFF_RUN }, (_, i) => offFlow(st, addDays(first, days * i), addDays(first, days * (i + 1) - 1)).net);
    if (kg.some(x => x < 0.05)) return null;
    return { kg, p: Object.entries(offFlow(st, first).by).sort((a, b) => b[1] - a[1])[0][0] };
  }
  // 加工に使った端材を、戻した日ごとに。同じ長さの中では古いものから使ったとみなす
  const offFrom = (st, job) => (job.lots || []).flatMap(x => { const l = x.lot ? byId(st.lots, x.lot) : null, off = job.issued?.some(u => u.off && u.len === x.len) ?? false; return off ? [{ d: l?.d || '', len: x.len, bars: x.bars }] : []; });

  // ---- 担当工程と係数 ----
  // 係数は標準の時間に掛ける倍率。1.00が標準、1.20なら2割長くかかる。加工と段取りの両方に効く
  const coef = (st, op, mid) => (((st.skill || {})[op] || {})[mid] || {}).k ?? 1;
  const canDo = (st, op, mid) => (((st.skill || {})[op] || {})[mid] || {}).can ?? true; // 決めていなければ、できるとみなす
  // 1本あたりの標準の秒数。m.secs＝形と太さごとの値（なければ m.sec）。切断機は形によらないので、太さだけで決める
  const secKey = (m, shape, dia) => (m.kind === 'cut' ? '' : shape) + dia;
  const stdOf = (m, j) => m.secs?.[secKey(m, j.shape, j.dia)] ?? m.sec;
  const secOf = (st, m, j) => stdOf(m, j) * coef(st, m.op, m.id);
  // 形と太さごとの実績。20本以上・10分以上の記録があるものだけ。担当者の係数の分は除いて、標準の秒数に直す
  function secReal(st, m) {
    const by = {};
    for (const j of st.jobs) {
      const t = j.time?.[m.id];
      if (!t?.r || !t.n) continue;
      const x = by[secKey(m, j.shape, j.dia)] ||= { shape: j.shape, dia: j.dia, r: 0, n: 0, now: stdOf(m, j) };
      x.r += t.r; x.n += t.n;
    }
    return Object.values(by).filter(x => x.n >= 20 && x.r >= 600).map(x => ({ ...x, sec: Math.min(600, Math.max(1, Math.round(x.r / x.n))) }));
  }
  // 掛け持ち。1人が同時に2台以上を動かしている間は、どの機械も時間が延びる。st.multi＝2台のときの倍率。3台目からも同じ分だけ足す
  const active = m => m.status === 'run' || m.status === 'setup';
  const shareOf = (st, m) => 1 + st.machines.filter(x => x !== m && x.op === m.op && active(x)).length * (st.multi - 1);
  // 担当者ごとに、実際の時間(act)と標準の時間(std)を積む。止まっていた時間は入れない
  // 性能（設備総合効率）のための、段取りを抜いた加工だけの記録。run＝加工した実際の時間、make＝できた本数の標準の時間
  function pace(st, m, run, make) {
    const r = st.effort?.find(x => x.d === st.date && x.machineId === m.id && x.op === m.op);
    if (r) { r.run = (r.run || 0) + run; r.make = (r.make || 0) + make; }
  }
  function effort(st, m, act, std, id = m.cur, run = false) {
    if (!st.effort || (!act && !std)) return;
    let r = st.effort.find(x => x.d === st.date && x.machineId === m.id && x.op === m.op);
    if (!r) st.effort.push(r = { d: st.date, machineId: m.id, op: m.op, act: 0, std: 0 });
    r.act += act; r.std += std;
    const j = act && id && byId(st.jobs, id);
    if (j) timeOf(j, m.id).s += act;
    if (j && run) { const t = timeOf(j, m.id); t.r = (t.r || 0) + act / coef(st, m.op, m.id); } // 段取りを除いた加工だけの時間
  }
  // 週の表に出す、加工した時間帯の記録 {d, m, id, t0, t1}。止まっていた時間は入らない
  function trace(st, m, id, t0, t1) {
    if (!st.trace || !id || t1 <= t0) return;
    const last = st.trace.findLast(x => x.m === m.id);
    if (last && last.d === st.date && last.id === id && last.t1 === t0) last.t1 = t1;
    else st.trace.push({ d: st.date, m: m.id, id, t0, t1 });
  }
  // 加工ごとの実際の時間 {s＝秒, n＝その時間で作った本数}。見えていなかった間の分は入らない
  const timeOf = (j, mid) => (j.time ||= {})[mid] ||= { s: 0, n: 0 };
  // 実績の係数。30分に満たないうちは k を出さない。op を省くと全員の合計
  function measured(st, mid, op) {
    const l = st.effort.filter(r => r.machineId === mid && (!op || r.op === op)), act = l.reduce((a, r) => a + r.act, 0), m = byId(st.machines, mid);
    // 段取りの標準時間は始めたときに積むので、まだ終わっていない分を引く
    const rest = m && m.cur && m.setupLeft > 0 && (!op || m.op === op) ? m.setupLeft / coef(st, m.op, mid) : 0;
    const std = l.reduce((a, r) => a + r.std, 0) - rest;
    return { act, std, k: act >= 1800 && std >= 1800 ? Math.round(act / std * 100) / 100 : null };
  }
  function setSkill(st, op, mid, ch) {
    if (!st.ops.includes(op) || !byId(st.machines, mid)) throw new Error('その担当者か工程はありません。');
    if ('k' in ch && !(ch.k >= 0.5 && ch.k <= 3)) throw new Error('係数は、0.50〜3.00で入れてください。');
    const s = (st.skill[op] ||= {})[mid] ||= {};
    if ('k' in ch) s.k = Math.round(ch.k * 100) / 100;
    if ('can' in ch) s.can = !!ch.can;
  }
  // 実績の係数を、設定の係数に写す。変えた件数を返す
  function adoptCoef(st) {
    let n = 0;
    for (const op of st.ops) for (const m of st.machines) {
      const k = measured(st, m.id, op).k;
      if (k == null || k === coef(st, op, m.id)) continue;
      setSkill(st, op, m.id, { k: Math.min(3, Math.max(0.5, k)) });
      n++;
    }
    return n;
  }

  // 段取り替え。前の加工 prev と比べて、太さが違えば太さ替え、形だけ違えば形替え、どちらも同じなら替えなし。
  // 切断機は形によらないので、太さ替えと替えなしの2段。何のあとか分からないとき（最初の加工）は太さ替えとみなす。
  // mix＝同じ太さなのに鋼種が違う（材料の取り違えに注意）。sec は標準の秒数で、担当者の係数は掛けていない
  const CHANGE = { dia: '太さ替え', shape: '形替え', same: '替えなし' };
  // 同じ太さで鋼種だけが違い、曲げの大きさも変わるとき、前と今の倍率 pin: [3, 5]。曲げない機械と、まっすぐな鉄筋には付けない
  const pinOf = (m, prev, j) => {
    if (m.kind === 'cut' || !prev || prev.dia !== j.dia || prev.shape === 'I' || j.shape === 'I') return null;
    const pin = [prev, j].map(x => bendOf(x.dia, x.g).k);
    return pin[0] === pin[1] ? null : { pin };
  };
  function changeOf(m, prev, j) {
    if (m.kind === 'hand') return { k: '', sec: m.setup, mix: false };
    const k = !prev || prev.dia !== j.dia ? 'dia' : m.kind !== 'cut' && prev.shape !== j.shape ? 'shape' : 'same';
    return { k, sec: { dia: m.setup, shape: m.setShape, same: m.setSame }[k], mix: !!prev && prev.dia === j.dia && prev.g !== j.g, ...pinOf(m, prev, j) };
  }
  // まだ始めていない加工の段取り。待ち順のとおりに進むとみなす。「加工id＋機械id」→ changeOf
  function changes(st) {
    const map = new Map(), ix = new Map(st.jobs.map(j => [j.id, j]));
    for (const m of st.machines) {
      let prev = m.last;
      for (const id of m.queue) {
        const j = ix.get(id), s = stepOf(j, m);
        if (s.done >= j.count || id === m.cur) continue;
        const c = changeOf(m, prev, j);
        map.set(id + m.id, { ...c, sec: c.sec + firstSec(st, m) });
        prev = j;
      }
    }
    return map;
  }

  // 上の合計。n＝太さ替えと形替えの回数（替えなしは数えない）、sec＝段取りの時間（担当者の係数を掛けた秒。替えなしと初品の確認も入る）
  function setupSum(st) {
    const c = changes(st);
    let n = 0, sec = 0;
    for (const m of st.machines) for (const id of m.queue) {
      const x = c.get(id + m.id);
      if (!x) continue;
      if (x.k === 'dia' || x.k === 'shape') n++;
      sec += x.sec * coef(st, m.op, m.id);
    }
    return { n, sec };
  }

  // 次に加工できるものを選ぶ。返り値は機械の状態
  function pick(st, m) {
    let why = 'idle';
    for (const id of m.queue) {
      const job = jobOf(st, id), i = job.steps.findIndex(s => s.machineId === m.id);
      if (job.steps[i].done >= job.count) continue;
      if (i > 0 && job.steps[i - 1].done < job.count) { if (why === 'idle') why = 'wait'; continue; }
      // 加工する日が決まっていれば、その日まで始めない
      if (i === 0 && !job.issued && job.day && dayNo(job.day) - dayNo(st.date) > Math.floor(st.now / DAY)) { if (why === 'idle') why = 'later'; continue; }
      if (i === 0 && (!job.issued || job.more) && !issue(st, job) && (!job.issued || capOf(job, job.steps[0]) <= job.steps[0].done)) { why = 'material'; continue; }
      const chk = firstSec(st, m), c = changeOf(m, m.last, job), old = job.steps[i].set, set = { ...c, sec: c.sec + chk, ...(chk && { chk }), ...(old && { past: (old.past || 0) + old.sec }) }; // past＝作り直しの前の段取り
      m.cur = id; m.setupLeft = set.sec * coef(st, m.op, m.id); m.chkAt = null;
      job.steps[i].set = set;
      delete job.steps[i].first;
      m.last = { dia: job.dia, shape: job.shape, g: job.g };
      st.sets?.push({ ...set, m: m.id, id, op: m.op });
      effort(st, m, 0, set.sec);
      return 'setup';
    }
    return why;
  }

  const logAs = s => ({ hold: 'rest', later: 'idle', deny: 'idle' }[s] || s); // 予定した停止は、昼休みと同じく稼働率に入れない
  const inLunch = (st, tod) => tod >= st.hours.lunch[0] && tod < st.hours.lunch[1];

  function tick(st) {
    const tod = st.now % DAY, lunch = inLunch(st, tod), holds = st.holds || holdsOf(st);
    for (const m of st.machines) {
      let s;
      freeCap(st, m);
      const was = m.cur;
      if (m.stop) s = 'stop';
      else if (lunch) s = 'rest';
      else if (held(holds, m, st.now)) s = 'hold';
      else {
        s = m.cur ? (m.setupLeft > 0 ? 'setup' : 'run') : pick(st, m);
        const k = s === 'setup' || s === 'run' ? shareOf(st, m) : 1;
        if (s === 'setup') {
          m.setupLeft -= DT / k;
          if (m.setupLeft <= 0 && !st.plan && st.first?.on) {
            const step = stepOf(jobOf(st, m.cur), m);
            if (step.set?.chk && !step.first) { if (st.first.auto) step.first = { d: st.date, t: st.now, auto: true }; else { m.setupLeft = 1; m.chkAt ??= st.now; } } // 押されるまで待つ。chkAt＝待ち始めた時刻
          }
        }
        // 手作業は人の報告（report）で進む。見込みの計算（st.plan）のときだけ時間で進める
        if (s === 'run' && (m.kind !== 'hand' || st.plan)) {
          const job = jobOf(st, m.cur), step = stepOf(job, m);
          step.prog += DT / (secOf(st, m, job) * k);
          made(st, m, job, step, Math.min(capOf(job, step), Math.floor(step.prog + 1e-9)), st.now + DT);
        }
      }
      m.status = s;
      log(m, st.now, st.now + DT, s === 'setup' && m.chkAt != null ? 'check' : logAs(s)); // check＝初品の確認が押されるのを待っている
      // 掛け持ちで延びた分は、係数の実績にも原価にも入れない（人の時間は、動かしている機械で分け合う）
      if (s === 'run' || s === 'setup') { effort(st, m, DT / shareOf(st, m), 0, was || m.cur, s === 'run'); if (s === 'run') pace(st, m, DT, 0); trace(st, m, was || m.cur, st.now, st.now + DT); }
    }
    st.now += DT;
  }

  // 作り直しの途中で、材料か前の工程の本数を使い切ったら、機械を空けて次の加工へ進む
  function freeCap(st, m) {
    const j = m.cur && jobOf(st, m.cur);
    if (!j?.redo) return;
    const s = stepOf(j, m), cap = capOf(j, s);
    if (cap < j.count && s.done >= cap) { m.cur = null; m.setupLeft = 0; s.prog = s.done; }
  }

  // できた本数が n になった。全部できたら端材を戻し、機械を空ける
  function made(st, m, job, step, n, at) {
    const before = step.done;
    step.done = n;
    if (st.records) record(st, m, job, n - before, n >= job.count && !step.fin);
    if (!m.blind) { effort(st, m, 0, (n - before) * stdOf(m, job)); pace(st, m, 0, (n - before) * stdOf(m, job)); if (st.effort) timeOf(job, m.id).n += n - before; }
    if (n < job.count) return;
    step.fin = true;
    m.cur = null;
    if (st.ix) m.queue = m.queue.filter(id => id !== job.id);
    if (step === job.steps[0]) for (const o of job.offcuts || []) {
      if (o.back) continue;
      o.back = true;
      addOffcut(st, job.dia, o.len, o.qty, '端材（' + job.part + '）', undefined, job.g, job);
    }
    if (jobDone(job)) { job.doneAt = at; job.doneOn = st.date; }
  }

  // 実績：機械・担当者・加工ごとに本数を積む。絵符は加工が終わったときに1枚
  function record(st, m, job, n, fin) {
    if (!n && !fin) return;
    let r = st.records.find(x => x.machineId === m.id && x.op === m.op && x.jobId === job.id && x.d === st.date);
    if (!r) st.records.push(r = { d: st.date, machineId: m.id, op: m.op, jobId: job.id, n: 0, tags: 0 });
    r.n += n; if (fin) r.tags += bundleCount(job);
  }

  // date を渡すと、その日の分だけ集計する
  function totals(st, key, date) {
    const map = new Map();
    for (const r of st.records) {
      if (date && r.d !== date) continue;
      const j = byId(st.jobs, r.jobId), t = map.get(r[key]) || { n: 0, kg: 0, tags: 0 };
      t.n += r.n; t.kg += r.n * j.len / 1000 * WEIGHT[j.dia]; t.tags += r.tags;
      map.set(r[key], t);
    }
    return map;
  }

  function stop(st, id, reason, code) {
    const m = byId(st.machines, id);
    if (!m.stop) { m.stop = { reason, since: st.now, code: code ?? +(Object.keys(ALARMS).find(k => ALARMS[k] === reason) || 5) }; m.status = 'stop'; }
  }
  // 止まっていた時間を記録する。cont＝前の日から続いている停止（回数を2回数えない）
  function stopRec(st, m) { st.errors.push({ d: st.date, machineId: m.id, reason: m.stop.reason, t0: m.stop.since, t1: st.now, ...(m.stop.cont && { cont: true }) }); }
  function resume(st, id) {
    const m = byId(st.machines, id);
    if (!m.stop) return;
    stopRec(st, m);
    m.stop = null; m.status = m.cur ? 'run' : 'idle';
  }

  // ---- PLC連携 ----
  // 異常番号。10以上は機械側で起きた異常で、操作盤でしか復旧できない
  const PLC_ALARM = 10;
  const ALARMS = { 1: '材料の絡み', 2: '部品の交換', 3: '寸法の確認', 4: '機械のエラー', 5: '点検', 10: '非常停止', 11: 'モーター過負荷', 12: '材料切れ', 13: '油圧低下' };

  // PLCから読んだ値 s を反映し、PLCへ送る指示を返す。
  // 本数・運転・異常はPLCが正。画面から止めた・再開したときだけ m.want で指示を出し、PLCが従うまで待つ
  const plcHours = st => ({ lunchA: st.hours.lunch[0] / 60, lunchB: st.hours.lunch[1] / 60, close: st.hours.close / 60 }); // 分
  function plcApply(st, s) {
    const day = dayNo(st.date) % 65536;
    if (s.sid !== st.sid || s.day !== day) {
      const clear = s.sid !== st.sid;
      if (clear) for (const m of st.machines) m.want = m.stop && !(m.stop.code >= PLC_ALARM) ? 'stop' : undefined;
      return [{ type: 'init', sid: st.sid, day, clock: st.now, clear, ...plcHours(st) }];
    }
    const cmds = [], h = plcHours(st);
    if (Object.keys(h).some(k => s[k] !== h[k])) cmds.push({ type: 'hours', ...h });
    const t0 = st.now, t1 = Math.max(t0, s.clock);
    st.now = t1;
    const holds = holdsOf(st);
    for (const m of st.machines) {
      if (m.kind === 'hand') { // PLCのない手作業。時計だけPLCに合わせる
        const tod = t1 % DAY;
        let h = m.stop ? 'stop' : inLunch(st, tod) ? 'rest' : held(holds, m, t1) ? 'hold' : m.cur ? 'run' : t1 < st.hours.close ? pick(st, m) : 'idle';
        if (h === 'setup') h = 'run';
        if (t1 > t0) log(m, t0, t1, t1 - t0 > 600 ? 'gap' : logAs(h));
        if (h === 'run' && t1 - t0 <= 600) { effort(st, m, t1 - t0, 0); trace(st, m, m.cur, t0, t1); }
        m.status = h;
        continue;
      }
      if (m.gone) continue;
      const p = s.m[m.id], was = m.cur;
      m.blind = m.status === 'lost' || t1 - t0 > 600; // 見えていなかった間の本数は、係数の計算に入れない
      if (!p) { m.status = 'lost'; if (t1 > t0) log(m, t0, t1, 'gap'); continue; }
      m.deny = p.deny || undefined; // 機械側で「遠隔の起動を許可」が切れている間は、起動も再開も頼まない
      const start = () => {
        if (p.deny) return;
        const j = byId(st.jobs, m.cur);
        m.pace = shareOf(st, m);
        cmds.push({ type: 'start', m: m.id, work: +j.id.slice(1), target: m.goal = capOf(j, stepOf(j, m)) + (stepOf(j, m).ng || 0), start: stepOf(j, m).done + (stepOf(j, m).ng || 0), setup: Math.round(Math.max(0, m.setupLeft) * m.pace), cycle: secOf(st, m, j) * m.pace, dia: j.dia, shape: j.shape, dims: j.dims, cut: j.len });
      };
      // 読むだけの機械：指示は出さず、PLCが知らせた絵符番号に合わせる
      let mine = null;
      if (p.ro) {
        m.want = undefined;
        mine = p.work ? m.queue.find(id => +id.slice(1) === p.work && stepOf(byId(st.jobs, id), m).done < byId(st.jobs, id).count) : null;
        if (mine && m.cur !== mine) m.cur = null;
      }
      // 「1本できた」を数えた値などは、前に見た値から増えた分だけ足す
      const more = !p.rel || p.count == null || m.cnt == null ? 0 : p.count >= m.cnt ? p.count - m.cnt : p.count;
      m.cnt = p.rel && p.count != null ? p.count : undefined;
      m.man = p.count == null || undefined; // 本数を読めない機械は、人が入れる
      if (m.cur) {
        const job = byId(st.jobs, m.cur), step = stepOf(job, m);
        if (p.work == null || p.work === +job.id.slice(1)) {
          if (p.setup != null) m.setupLeft = p.setup / (m.pace || 1);
          else if (p.state === 1) m.setupLeft = 0;
          const n = p.count == null ? step.done : Math.max(step.done, Math.min(capOf(job, step), p.rel ? step.done + more : p.count - (step.ng || 0)));
          step.prog = n;
          if (n > step.done || n >= job.count) made(st, m, job, step, n, t1);
          // 掛け持ちが始まるか終わると速さが変わるので、同じ指示をもう一度送る。PLCは速さだけを入れ替える
          freeCap(st, m);
          if (m.cur && !p.ro && (m.pace !== shareOf(st, m) || (job.redo && m.goal !== capOf(job, step) + (step.ng || 0)))) start(); // 不良を記録したら、作る本数も直す
        } else if (!p.ro) start();
      }
      const alarm = p.state === 3;
      if (!alarm) m.ours = undefined;
      const code = p.alarm || (m.ours ? m.stop?.code || 5 : PLC_ALARM); // 番号が読めないとき、画面から止めたもの以外は機械側の異常とみなす
      if (p.deny && m.want === 'run') m.want = undefined;
      if (m.want === 'stop' && !alarm) { m.ours = true; cmds.push({ type: 'stop', m: m.id, alarm: m.stop?.code || 5 }); }
      else if (m.want === 'run' && alarm && code < PLC_ALARM) cmds.push({ type: 'resume', m: m.id });
      else {
        m.want = undefined;
        if (alarm && m.stop && m.stop.code !== code) resume(st, m.id); // 停止中に別の異常へ変わった
        if (alarm && !m.stop) stop(st, m.id, p.alarm ? ALARMS[p.alarm] || '異常 ' + p.alarm : '機械の異常', code);
        if (!alarm && m.stop) resume(st, m.id);
      }
      let status;
      if (m.stop) status = 'stop';
      else if (p.state === 4 || (p.state === 0 && inLunch(st, t1 % DAY))) status = 'rest';
      else {
        if (!m.cur) {
          if (p.ro) {
            // 絵符番号が分かればその加工だけを、分からなければ動いているときに次の加工を始めたとみなす
            const q = m.queue;
            if (p.work != null) m.queue = mine ? [mine] : [];
            status = p.work != null || p.state ? pick(st, m) : 'idle';
            m.queue = q;
          } else status = held(holds, m, t1) ? 'hold' : p.deny ? 'deny' : t1 < st.hours.close ? pick(st, m) : 'idle'; // 予定の時間は新しい加工を始めない
          if (status === 'setup' && !p.ro) start();
        }
        if (m.cur) status = p.deny && p.work !== +m.cur.slice(1) ? 'deny' : p.state === 0 && was === m.cur ? 'idle' : m.setupLeft > 0 ? 'setup' : 'run'; // 加工の途中でも、運転がOFFなら待機
      }
      // 画面を閉じていた間など、10分より空いた区間は「記録なし」にする
      if (t1 > t0) log(m, t0, t1, t1 - t0 > 600 ? 'gap' : status === 'idle' && m.cur && t0 >= st.hours.open && t0 < st.hours.close && !st.hours.off ? 'pause' : logAs(status)); // pause＝加工の途中で運転がOFF。載せたまま帰った、仕事の時間の外は数えない
      if (!m.blind && (status === 'run' || status === 'setup')) { effort(st, m, (t1 - t0) / shareOf(st, m), 0, was || m.cur, status === 'run'); if (status === 'run') pace(st, m, t1 - t0, 0); trace(st, m, was || m.cur, t0, t1); }
      m.blind = false;
      m.status = status;
    }
    return cmds;
  }

  // late＝遅れの合計（秒）、n＝遅れる現場の数、sum＝終わる時刻の合計。材料待ちで終わらない現場は計算から外す
  function lateness(st) {
    const fc = forecast(st);
    let late = 0, sum = 0, n = 0;
    for (const s of st.sites) {
      if (s.shippedAt) continue;
      const l = st.jobs.filter(j => j.siteId === s.id), f = l.map(j => fc[j.id]);
      const end = Math.max(0, ...f.filter(x => x != null));
      const over = Math.max(0, end - (l.every(jobDone) ? dueAt : readyAt)(st, s));
      late += over; sum += end; if (over) n++;
    }
    return { late, sum, n };
  }

  // 組み直しの案の比べ方。遅れる現場の数 → 遅れの合計 → 段取りの時間 → 終わる早さ。段取りが少なくても、遅れが多い案は選ばない
  const byPlan = (a, b) => a.n - b.n || a.late - b.late || a.set.sec - b.set.sec || a.sum - b.sum;
  // 待っていた加工が予定に入って（a→b）遅れが増えたとき、何が起きたか。増えていなければ null
  // job：予定に入った加工（more：ほかにもある）、site：一番後ろにずれた現場、sec：ずれた秒、from・to：その現場の遅れの前と後（秒）、late：いまの遅れの合計
  // op・m・m2：同じ担当者の掛け持ちのせいだと確かめたときだけ（掛け持ちの倍率を1倍にすると、ずれが1分より短くなる）。m は待っていた加工の機械、m2 はずれた加工の機械
  function laterBy(a, b) {
    const late = lateness(b).late;
    if (late <= lateness(a).late) return null;
    const one = st => ({ ...st, multi: 1 }), fa = forecast(a), segs = [], fb = forecast(b, segs);
    const end = (st, fc, s) => Math.max(0, ...st.jobs.filter(j => j.siteId === s.id).map(j => fc[j.id] ?? 0));
    const over = (st, fc, s) => Math.max(0, end(st, fc, s) - readyAt(st, s));
    const add = b.jobs.filter(j => fa[j.id] === null && fb[j.id] !== null), job = add[0], [site, sec] = b.sites.filter(s => !s.shippedAt).map(s => [s, over(b, fb, s) - over(a, fa, s)]).sort((x, y) => y[1] - x[1])[0];
    if (!job || job.siteId === site.id) return null;
    const to = over(b, fb, site), r = { job: job.id, site: site.id, sec, from: to - sec, to, late, more: add.length > 1 }, last = b.jobs.find(j => j.siteId === site.id && fb[j.id] === end(b, fb, site));
    if (over(one(b), forecast(one(b)), site) - over(one(a), forecast(one(a)), site) >= 60) return r;
    const op = m => byId(b.machines, m).op, mine = segs.filter(x => x.id === job.id), m2 = segs.findLast(x => x.id === last?.id)?.m;
    const m = m2 && op(m2) && mine.find(x => x.m !== m2 && op(x.m) === op(m2))?.m;
    return m ? { ...r, op: op(m), m, m2 } : r;
  }
  // 出荷時刻の早い順に、まだ始めていない加工を並べ直す。良くなる案がなければ null。
  // 出荷の時刻が同じ加工は、そのままの順と、同じ太さ・同じ形を隣にした順の両方を試す。
  // 遅れが減る案の中から、byPlan の順で選ぶ。
  // setup＝まだ始めていない加工の段取り（setupSum）の、組み直す前と後
  function replan(st) {
    const at = new Map(st.sites.map(s => [s.id, dueAt(st, s)])), dues = new Map(st.jobs.map(j => [j.id, at.get(j.siteId)])), due = id => dues.get(id);
    // 始めた加工と、人が機械を決めた加工は動かさない
    const started = (m, id) => m.cur === id || stepOf(byId(st.jobs, id), m).done > 0;
    // 初めに出てくる順は崩さず、同じ太さ（と形）をそのすぐ後ろへ寄せる。切断機は形を見ない。
    // 一番早い出荷の中に、直前の加工 prev と同じ太さ（と形）があれば、それを先頭にする
    const near = (m, l, prev) => {
      const jobs = new Map(l.map(id => [id, byId(st.jobs, id)])), first = new Map(), seen = (k, i) => { if (!first.has(k)) first.set(k, i); return first.get(k); };
      if (prev && l.length) { const a = `${due(l[0])}|${prev.dia}`; first.set(a, -1); first.set(`${a}|${prev.shape}`, -1); }
      const at = new Map(l.map((id, i) => { const j = jobs.get(id), a = `${due(id)}|${j.dia}`; return [id, [due(id), seen(a, i), m.kind === 'cut' ? 0 : seen(`${a}|${j.shape}`, i), i]]; }));
      return [...l].sort((a, b) => { const x = at.get(a), y = at.get(b), i = x.findIndex((v, i) => v !== y[i]); return i < 0 ? 0 : x[i] - y[i]; });
    };
    const sortQ = (c, m, pack) => {
      const orig = byId(st.machines, m.id), had = new Set(orig.queue), head = m.queue.filter(id => had.has(id) && started(orig, id)), top = new Set(head);
      const rest = m.queue.filter(id => !top.has(id)).sort((a, b) => due(a) - due(b));
      m.queue = [...head, ...(pack ? near(m, rest, head.length ? byId(st.jobs, head.at(-1)) : orig?.last) : rest)];
    };
    const inPlace = structuredClone(st), spread = structuredClone(st);
    const autos = spread.machines.filter(m => m.kind === 'auto' && m.on), free = [];
    for (const m of autos) {
      const keep = m.queue.filter(id => byId(st.jobs, id).fixed || started(byId(st.machines, m.id), id));
      const stay = new Set(keep);
      free.push(...m.queue.filter(id => !stay.has(id)));
      m.queue = keep;
    }
    free.sort((a, b) => due(a) - due(b));
    const load = new Map(autos.map(m => [m, remaining(spread, m)]));
    for (const id of free) {
      const j = byId(spread.jobs, id);
      const m = autos.filter(x => j.dia <= x.max).sort((a, b) => load.get(a) - load.get(b))[0];
      j.steps[0].machineId = m.id; m.queue.push(id);
      load.set(m, load.get(m) + workOf(spread, m, j));
    }
    const plans = new Map();
    for (const pack of [false, true]) for (const from of [inPlace, spread]) {
      const c = pack ? structuredClone(from) : from;
      c.machines.forEach(m => sortQ(c, m, pack));
      const key = JSON.stringify(c.machines.map(m => m.queue));
      if (!plans.has(key)) plans.set(key, c);
    }
    const now = lateness(st);
    const best = [...plans.values()].map(c => ({ c, ...lateness(c), set: setupSum(c) })).filter(x => x.late < now.late).sort(byPlan)[0];
    return best ? { state: best.c, before: now.late, after: best.late, setup: { before: setupSum(st), after: best.set } } : null;
  }

  // 同じ太さをまとめる案。まだ始めていない加工だけを並べ替える。加工する機械は変えない。
  // 材料が足りない加工と、先の日に始めると決めた加工は、待ち順の場所を動かさない。
  // どの現場も、出荷の準備と便の出発に間に合う（もう間に合わない現場は、今の見込みより遅くならない）案だけを使う。良くなる案がなければ null
  function groupPlan(st) {
    const limit = new Map(st.sites.map(s => [s.id, Math.min(readyAt(st, s), ...st.runs.filter(r => r.sites.includes(s.id)).map(r => (dayNo(r.date) - dayNo(st.date)) * DAY + r.t - prepOf(st, s)))]));
    const ix = new Map(st.jobs.map(j => [j.id, j])), lim = id => limit.get(ix.get(id).siteId), lack = new Set(shortages(st).map(x => x.jobId));
    const live = st.sites.filter(s => !s.shippedAt).map(s => ({ id: s.id, jobs: st.jobs.filter(j => j.siteId === s.id).map(j => j.id) }));
    const free = (m, id) => { const j = ix.get(id), s = stepOf(j, m); return m.cur !== id && !s.set && !s.done && !(!j.issued && (lack.has(id) || j.day > st.date)); };
    const ms = st.machines.filter(m => m.kind !== 'hand' && m.queue.filter(id => free(m, id)).length > 1);
    const now = Object.fromEntries(ms.map(m => [m.id, m.queue.filter(id => free(m, id))]));
    const put = order => ({ ...st, machines: st.machines.map(m => { if (!order[m.id]) return m; const l = [...order[m.id]]; return { ...m, queue: m.queue.map(id => (free(m, id) ? l.shift() : id)) }; }) });
    const look = order => {
      const sets = [], fc = forecast(put(order), null, false, sets);
      return { order, sets, fc, sec: sets.reduce((a, x) => a + x.sec * coef(st, x.op, x.m), 0) };
    };
    const base = look(now), end = (r, s) => Math.max(0, ...s.jobs.map(id => r.fc[id] ?? 0));
    const fits = r => live.every(s => s.jobs.every(id => base.fc[id] == null || r.fc[id] != null) && end(r, s) <= Math.max(limit.get(s.id), end(base, s)));
    let best = base, tries = Math.max(12, Math.min(80, Math.floor(12000 / (st.jobs.length + 1))));
    const test = order => { if (tries-- <= 0) return false; const r = look(order), ok = r.sec < best.sec - 1 && fits(r); if (ok) best = r; return ok; };
    // 始める直前に付いている材料。加工中の加工か、最後に始めた加工（どちらも m.last）
    const next = (m, prev, l) => l.reduce((a, id) => { const c = changeOf(m, prev, ix.get(id)), v = [c.sec, +c.mix, lim(id)]; const i = a ? v.findIndex((x, i) => x !== a.v[i]) : 0; return !a || (i >= 0 && v[i] < a.v[i]) ? { id, v } : a; }, null).id;
    // 出荷の期限が近いものどうし（span 秒以内）を1つの組にし、組の中で段取りの短い順につなぐ
    const chain = (m, span) => {
      const l = [...now[m.id]].sort((a, b) => lim(a) - lim(b)), out = [];
      let prev = m.last;
      while (l.length) {
        const t = lim(l[0]), near = l.filter(id => lim(id) - t <= span);
        while (near.length) { const id = next(m, prev, near); near.splice(near.indexOf(id), 1); l.splice(l.indexOf(id), 1); out.push(id); prev = ix.get(id); }
      }
      return out;
    };
    const spans = [Infinity, 3 * DAY, DAY, 0];
    for (const x of spans) test(Object.fromEntries(ms.map(m => [m.id, chain(m, x)])));
    for (const m of ms) for (const x of spans) if (test({ ...best.order, [m.id]: chain(m, x) })) break;
    // 残りは1つずつ、同じ太さの加工のすぐ後ろへ繰り上げてみる
    for (const m of ms) for (let i = -1; i < best.order[m.id].length - 2 && tries > 0; i++) {
      const l = best.order[m.id], prev = i < 0 ? m.last : ix.get(l[i]), rest = l.slice(i + 1), id = next(m, prev, rest);
      if (id !== rest[0] && changeOf(m, prev, ix.get(id)).sec < changeOf(m, prev, ix.get(rest[0])).sec) test({ ...best.order, [m.id]: [...l.slice(0, i + 1), id, ...rest.filter(x => x !== id)] });
    }
    if (best === base) return null;
    const count = r => ({ sec: r.sec, dia: 0, shape: 0, same: 0, ...r.sets.reduce((a, x) => (x.k && (a[x.k] = (a[x.k] || 0) + 1), a), {}) });
    const yen = r => r.sets.reduce((a, x) => a + x.sec * (byId(st.machines, x.m).rate || 0) / 3600, 0);
    const left = (t, l) => (t <= l ? workBetween(st, t, l) : -workBetween(st, l, t));
    return {
      queues: put(best.order).machines.filter(m => best.order[m.id]).map(m => [m.id, m.queue]),
      key: JSON.stringify(best.order), before: count(base), after: count(best), yen: yen(base) - yen(best),
      machines: ms.filter(m => best.order[m.id].join() !== now[m.id].join()).map(m => ({ id: m.id, before: base.sets.filter(x => x.m === m.id), after: best.sets.filter(x => x.m === m.id) })),
      saved: live.filter(s => { const late = r => s.jobs.some(id => r.fc[id] > limit.get(s.id)); return late(base) && !late(best); }).map(s => s.id), // 遅れがなくなる現場
      mix: best.sets.filter(x => x.mix).length, lack: ms.reduce((a, m) => a + m.queue.filter(id => lack.has(id)).length, 0),
      // 終わる見込みが変わる加工。room＝出荷の準備か便に間に合わせる時刻までの、働く時間（秒。マイナスは遅れ）
      rows: st.jobs.filter(j => base.fc[j.id] != null && best.fc[j.id] !== base.fc[j.id]).map(j => { const l = limit.get(j.siteId), a = base.fc[j.id], b = best.fc[j.id]; return { id: j.id, a, b, limit: l, was: left(a, l), room: left(b, l) }; }).sort((a, b) => a.room - b.room),
    };
  }
  // 見せた案のとおりに並べ替える。見せたあとに状況が変わっていたら断る
  function useGroup(st, key) {
    const p = groupPlan(st);
    if (!p || p.key !== key) throw new Error('進み具合が変わったので、案を作り直しました。もう一度確かめてください。');
    for (const [id, q] of p.queues) byId(st.machines, id).queue = q;
  }

  // 出荷日時。「15:30」なら今日、「12/26 15:30」「2026/12/26 15:30」なら指定の日
  function parseDue(s, today) {
    const m = /^(?:(?:(\d{4})[\/-])?(\d{1,2})[\/-](\d{1,2})\s+)?(\d{1,2}:\d{2})(?::\d{2})?$/.exec(toHalf(s || ''));
    const due = m && parseTime(m[4]);
    if (due == null) return null;
    if (!m[2]) return { date: today, due };
    const md = `-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    let date = (m[1] || today.slice(0, 4)) + md;
    // 年を省いた日付が半年より前なら、来年とみなす（12月に入れた1/8など）
    if (!m[1] && validDate(date) && dayNo(today) - dayNo(date) > 180) date = (+today.slice(0, 4) + 1) + md;
    return validDate(date) ? { date, due } : null;
  }

  // 加工帳の取り込み。1行＝現場,出荷日時,部位,形,径,寸法(×区切り),本数
  const toHalf = s => s.replace(/[０-９Ａ-Ｚａ-ｚ：]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
  function parseTime(s) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(toHalf(s || ''));
    return m && +m[1] < 24 && +m[2] < 60 ? m[1] * 3600 + m[2] * 60 : null;
  }
  function parseList(text, today = '2026-01-01') {
    const rows = [], errors = [];
    text.split(/\r?\n/).forEach((line, i) => {
      if (!line.trim()) return;
      const c = line.split(/[\t,]/).map(toHalf);
      if (i === 0 && c[0] === '現場') return;
      const bad = m => errors.push(`${i + 1}行目：${m}`);
      if (c.length !== 7 && c.length !== 8) return bad(`項目が${c.length}個です。7個（出荷先を入れるなら8個）必要です。`);
      const when = parseDue(c[1], today);
      const shape = Object.keys(SHAPES).find(k => SHAPES[k].name === c[3]);
      const mat = c[4].toUpperCase().match(/^(?:(S[A-Z]+\d+[A-Z]?)[\s-]*)?D?(\d+)(?:[\s-]*[（(]?(S[A-Z]+\d+[A-Z]?)[)）]?)?$/), dia = mat ? Number(mat[2]) : NaN;
      const said = mat && (mat[1] || mat[3] || '').replace(/^SD295A$/, 'SD295'), g = said || stdG(dia); // SD295A は今の JIS の SD295
      if (!c[0] || !c[2]) return bad('現場と部位を入れてください。');
      if (!when) return bad('出荷は 15:30 か 12/26 15:30 の形で入れてください。');
      if (when.date < today) return bad('出荷日が過ぎています。');
      if (!shape) return bad(`形は、${Object.values(SHAPES).map(x => x.name).join('・')}のどれかです。`);
      if (!DIAS.includes(dia)) return bad(`太さは D${DIAS.join('・D')} のどれかです。`);
      if (!GRADES.includes(g) || (mat[1] && mat[3])) return bad(`鋼種は ${GRADES.join('・')} のどれかです。「D22 SD345」のように、太さの欄に続けて入れてください。`);
      if ((c[7] || '').length > 30) return bad('出荷先は30文字以内で入れてください。');
      const row = { site: c[0], client: c[7] || '', date: when.date, due: when.due, part: c[2], shape, dia, g, noG: !said, dims: c[5].split(/[×xX*]/).map(Number), count: Number(c[6]) };
      const e = checkSpec(row);
      if (e) return bad(e);
      rows.push(row);
    });
    return { rows, errors };
  }
  // 現場の住所と連絡先。同じ名前・同じ出荷先の現場が前にあれば写す
  const placeOf = (st, name, client) => { const s = st.sites.findLast(x => x.name === name && x.client === client && (x.addr || x.tel)); return { addr: s?.addr || '', tel: s?.tel || '' }; };
  // client は出荷先のid。企業の違う同じ名前の現場は、別の現場として扱う
  function siteFor(st, name, due, date = st.date, client = '') {
    let s = st.sites.find(x => x.name === name && x.due === due && x.date === date && !x.shippedAt && (!client || !x.client || x.client === client));
    if (!s) st.sites.push(s = { id: 's' + (++st.seq), name, date, due, shippedAt: null, client, ...placeOf(st, name, client), truck: '', load: {}, trip: 1, note: null });
    if (client) s.client = client;
    return s;
  }
  // ---- 原価 ----
  // 材料費＝使った定尺と端材 − 在庫に戻した端材（捨てた分は入る）。機械と人＝時間×m.rate（1時間あたりの円）。運賃＝便×truck.fare
  // 段取りは、始めた加工なら始めたときの種類（step.set）、これからの加工なら今の待ち順での種類（plans.sets）で数える
  // miss に、単価が未登録で計算に入れられなかったものを入れる
  const perTon = (st, dia, len, g) => offerFor(st, dia, len, g).price ?? st.vendors.flatMap(v => v.items).filter(x => x.dia === dia && x.g === g && x.price != null).reduce((a, x) => Math.min(a ?? Infinity, x.price), null);
  // 加工に使う材料と戻す端材。まだ出庫していなければ見込み
  function barsOf(st, j, plans) {
    let uses = j.issued, back = j.offcuts || [];
    if (!uses) {
      let p = plans[j.id];
      if (!p || p.missing) { // 材料が足りない加工は、普段置いている定尺で取るとみなす
        const usual = st.stock.filter(s => !s.off && s.dia === j.dia && s.g === j.g && s.len >= j.len).map(s => ({ ...s, qty: Infinity }));
        p = planBars(j.len, j.count, usual.length ? usual : null, j.dia, st.keep, j.g);
      }
      uses = p.uses; back = p.offcuts;
    }
    return { uses, back };
  }
  function jobCost(st, j, plans = planPending(st).plans) {
    const { uses, back } = barsOf(st, j, plans);
    const ton = (l, k) => l.reduce((a, u) => a + u.len * u[k], 0) / 1e6 * WEIGHT[j.dia], miss = new Set();
    let yen = 0;
    for (const u of uses) { const p = perTon(st, j.dia, u.len, j.g); if (p == null) miss.add(`D${j.dia} ${j.g}の材料`); else yen += ton([u], 'bars') * p; }
    const t = ton(uses, 'bars'), mat = t ? yen * (1 - ton(back, 'qty') / t) : 0;
    let work = 0, real = 0;
    for (const s of j.steps) {
      const m = byId(st.machines, s.machineId), k = j.time?.[m.id] || { s: 0, n: 0 }, set = s.set ?? (s.done ? null : plans.sets?.get(j.id + m.id)) ?? { sec: m.setup }, setup = (set.sec + (set.past || 0)) * (j.share ?? 1), waste = (s.ng || 0) + (j.void || 0), made = s.done + waste; // void＝作ったあとに、設計変更で要らなくなった本数
      if (m.rate == null) { miss.add(m.name); continue; }
      work += (setup + (j.count + waste) * stdOf(m, j)) * m.rate / 3600;
      // 時間の記録がない本数は、標準の時間で数える
      real += (k.s + Math.max(0, made - k.n) * stdOf(m, j) + (made && !k.s ? setup : 0)) * m.rate / 3600;
    }
    return { mat, work, real, used: j.issued ? mat : 0, miss };
  }
  // 歩留まり。出庫した材料 used ＝ 製品 made ＋ 在庫に戻す端材 back ＋ くず scrap（kg）。割合の分母は、原価と同じで net＝used − back
  // 設計変更で要らなくなった分は、切り方が悪かったわけではないので、作った時の本数のまま数える
  const asCut = j => (j.void ? { ...j, count: j.count + j.void, void: 0, offcuts: j.offcuts?.filter(o => !o.void) } : j);
  function yieldSum(st, jobs, plans = planPending(st).plans) {
    jobs = jobs.map(asCut);
    const r = { used: 0, back: 0, made: paperKg(jobs) };
    for (const j of jobs) {
      const { uses, back } = barsOf(st, j, plans), kg = (l, k) => l.reduce((a, u) => a + u.len * u[k], 0) / 1000 * WEIGHT[j.dia];
      r.used += kg(uses, 'bars'); r.back += kg(back, 'qty');
    }
    const net = r.used - r.back;
    return { ...r, net, scrap: Math.max(0, net - r.made), rate: net ? Math.min(1, r.made / net) : null };
  }
  // くずになった分の材料費。単価は原価と同じ（いま登録してある仕入れ単価）。miss＝単価が未登録のもの
  function scrapYen(st, jobs) {
    const miss = new Set();
    const yen = jobs.map(asCut).reduce((a, j) => { const y = yieldSum(st, [j], {}), c = jobCost(st, j, {}); for (const x of c.miss) if (x.endsWith('の材料')) miss.add(x); return a + (y.net ? c.mat * y.scrap / y.net : 0); }, 0);
    return { yen, miss: [...miss] };
  }
  // くずが出たわけ：くずを一番出した長さ len から per 本取ると rest mm 残る。best＝もっと歩留まりのよい定尺。
  // 端材を大量に戻して歩留まりだけよく見える長さは勧めない（製品÷出庫した材料 も、いまより下がらないこと）
  function yieldTip(st, j) {
    j = asCut(j);
    const restOf = u => u.len % j.len, lost = u => u.bars * (restOf(u) >= st.keep ? restOf(u) % 100 : restOf(u));
    const u = j.issued.reduce((a, b) => (lost(b) > lost(a) ? b : a)), per = Math.floor(u.len / j.len), y = yieldSum(st, [j], {}), gross = x => x.made / x.used;
    const same = x => x.dia === j.dia && x.g === j.g && x.len >= j.len, lens = [...new Set([...st.stock.filter(s => !s.off), ...st.vendors.flatMap(v => v.items)].filter(same).map(x => x.len))];
    const best = lens.map(len => {
      const p = planBars(j.len, j.count, [{ dia: j.dia, g: j.g, len, qty: Infinity }], j.dia, st.keep, j.g);
      const x = yieldSum(st, [{ ...j, issued: p.uses, offcuts: p.offcuts }], {});
      return { len, rate: x.rate, gross: gross(x), stock: st.stock.some(s => !s.off && same(s) && s.len === len && s.qty > 0) };
    }).filter(x => x.rate >= y.rate + 0.01 && x.gross >= gross(y)).sort((a, b) => b.rate - a.rate || b.gross - a.gross)[0];
    return { len: u.len, per, rest: restOf(u), many: j.issued.length > 1, best: best || null };
  }
  // 運賃。相乗りは重さで分ける
  function fareOf(st, site, miss) {
    const kg = id => st.jobs.filter(j => j.siteId === id).reduce((a, j) => a + jobWeight(j), 0) / Math.max(1, runsOf(st, id).length), runs = runsOf(st, site.id), p = runs.length ? null : haulFor(st, site);
    if (!runs.length && !p) { miss.add('トラック'); return 0; }
    return (p ? [[p.truck, site.note?.trips || p.trips]] : runs.map(r => [byId(st.trucks, r.truck), kg(site.id) / (r.sites.reduce((a, id) => a + kg(id), 0) || 1)]))
      .reduce((a, [t, k]) => { if (t?.fare == null) miss.add(t ? t.name : 'トラック'); return a + (t?.fare || 0) * k; }, 0);
  }
  // 現場の原価。plan＝見込み、real＝実際（加工が終わるまでは途中の額）。出荷した時の額を写しておき、後で単価を変えても動かさない
  function siteCost(st, site, plans) {
    if (site.cost && !site.cost.miss.length) return site.cost;
    const jobs = st.jobs.filter(j => j.siteId === site.id), miss = new Set(), r = { mat: 0, work: 0, real: 0, used: 0 };
    const ng = st.defects.reduce((a, x) => a + (x.at !== 'site' && jobs.some(j => j.id === x.jobId) ? defectYen(st, x) : 0), 0);
    const lost = own => st.revs.filter(r => (r.why === REV_WHY[2]) === own).flatMap(r => r.rows).reduce((a, x) => { const j = x.k === 'void' && jobs.find(j => j.id === x.job); return j ? a + defectYen(st, { jobId: j.id, mid: j.steps.at(-1).machineId, at: 'check', n: x.n, to: x.to, len: x.len }) : a; }, 0), chg = lost(false), chgOwn = lost(true); // 設計変更で要らなくなった物にかかった額。chgOwn＝こちらの誤りの分（お客様に請求できない）
    plans ||= planPending(st).plans;
    for (const j of jobs) { const c = jobCost(st, j, plans); for (const k in r) r[k] += c[k]; for (const x of c.miss) miss.add(x); }
    const fare = jobs.length ? fareOf(st, site, miss) : 0, done = jobs.length > 0 && jobs.every(jobDone);
    return { mat: r.mat, work: r.work, fare, plan: r.mat + r.work + fare, real: r.used + r.real + (done ? fare : 0), ng, chg, chgOwn, done, kg: jobs.reduce((a, j) => a + jobWeight(j), 0), miss: [...miss] };
  }

  // ---- 売値と粗利 ----
  // client.price＝1tあたりの円。site.sell＝現場だけの売値 {kind: 'ton'（円/t）か 'sum'（一式の円）, v}。なければ出荷先の単価
  const okYen = (v, max) => Number.isInteger(v) && v >= 1 && v <= max;
  function checkSell(sell) {
    if (sell && !(['ton', 'sum'].includes(sell.kind) && okYen(sell.v, sell.kind === 'ton' ? 9999999 : 999999999))) throw new Error('売値は、1円以上の整数で入れてください。');
  }
  function setSell(st, id, sell) {
    checkSell(sell);
    if (groupOf(st, byId(st.sites, id)).some(x => x.billed)) throw new Error('請求書を出した現場の売値は変えられません。変えるときは、先に請求書を取り消してください。');
    for (const x of groupOf(st, byId(st.sites, id))) x.sell = sell && { kind: sell.kind, v: sell.v }; // 分納は、どの回も同じ決め方にする
  }
  // 売値。決まっていなければ null。分納の一式は、回ごとの重さで分ける
  function sellOf(st, site) {
    const kg = s => st.jobs.filter(j => j.siteId === s.id).reduce((a, j) => a + jobWeight(j), 0), price = byId(st.clients, site.client)?.price, s = site.sell || (price != null ? { kind: 'ton', v: price } : null);
    if (site.billed) return site.billed.yen; // 請求した額
    if (!s) return null;
    if (s.kind === 'ton') return st.jobs.filter(j => j.siteId === site.id).reduce((a, j) => a + tonYen(s.v, j), 0); // 見積と同じく、加工ごとに円に丸めて足す
    // 一式は、まだ請求していない額を残りの回で分ける。合計が1円もずれないよう、足し上げた額の差を取る
    const g = groupOf(st, site), rest = g.filter(x => !x.billed), left = s.v - g.reduce((a, x) => a + (x.billed?.yen || 0), 0), all = rest.reduce((a, x) => a + kg(x), 0) || 1;
    const upto = n => Math.round(left * rest.slice(0, n).reduce((a, x) => a + kg(x), 0) / all), i = rest.indexOf(site);
    return upto(i + 1) - upto(i);
  }
  // 粗利＝売値−原価。加工が終わっていれば実際の原価、まだなら見込みを使う
  function grossOf(st, site, c = siteCost(st, site)) {
    const sell = sellOf(st, site), cost = Math.round(c.done ? c.real : c.plan);
    return { sell, cost, gross: sell === null ? null : sell - cost, rate: sell ? (sell - cost) / sell : null };
  }

  // ---- 請求書 ----
  // 出荷先ごとに、出荷した分をまとめる。st.bills に内容を写し、site.billed {no, yen} で二重の請求を防ぐ。取り消しても番号は使い回さない
  const TAX = 10; // 消費税率（％）。端数は、請求書1枚につき1回だけ切り捨てる
  const unbilled = st => st.sites.filter(s => s.shippedAt && !s.billed && !s.noBill); // noBill＝取り消したあと、もう請求しないと決めた出荷
  const monthEnd = (d, add) => { const [y, m] = d.split('-').map(Number); return new Date(Date.UTC(y, m + add, 0)).toISOString().slice(0, 10); };
  const okDate = d => /^\d{4}-\d\d-\d\d$/.test(d || '') && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().startsWith(d);
  // ---- 締め日と支払条件 ----
  // 出荷先ごとに close＝締め日、payM＝何か月後に払うか（0＝当月）、payD＝支払日。日は 31＝月末
  const PAY_DAYS = [5, 10, 15, 20, 25, 31];
  const monthDay = (d, add, day) => { const e = monthEnd(d, add); return day >= +e.slice(8) ? e : e.slice(0, 8) + String(day).padStart(2, '0'); };
  const closeOf = (c, d) => { const x = monthDay(d, 0, c.close); return d <= x ? x : monthDay(d, 1, c.close); }; // その日の出荷が入る締め日
  const payDue = (c, d) => monthDay(closeOf(c, d), c.payM, c.payD); // その日を含む締めの支払期限。請求日を翌月初めにしても期限は変わらないので、締め日を渡す
  const dayTxt = n => (n >= 31 ? '月末' : n + '日');
  const PAY_M = ['当月', '翌月', '翌々月', '3か月後'];
  const termsTxt = c => `${dayTxt(c.close)}締め、${PAY_M[c.payM]}${c.payM === 3 ? 'の' : ''}${c.payD >= 31 ? '末' : c.payD + '日'}払い`;
  // まだ請求していない出荷を、締め日ごとにまとめる（早い順）
  function closings(st, client) {
    const c = byId(st.clients, client), m = {};
    for (const s of unbilled(st)) if (s.client === client) (m[closeOf(c, s.shippedOn)] ||= []).push(s.id);
    return Object.keys(m).sort().map(d => ({ d, sites: m[d] }));
  }
  // ---- 入金 ----
  // b.pays＝[{d 入った日, yen 入った額, fee 差し引かれた振込手数料, cut そのほかの差し引き, why その理由}]
  const PAY_GAP = ['振込手数料', '協力会費など', '値引き・相殺', 'その他']; // 足りない額の理由。空なら、あとで入る
  const FEE_MAX = 2000; // これより大きい差は、手数料とみなさない
  const paidOf = b => b.pays.reduce((a, x) => a + x.yen + x.fee + x.cut, 0);
  const owed = b => (b.off ? 0 : b.total - paidOf(b));
  const unpaid = st => st.bills.filter(b => owed(b) > 0).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  // 銀行が休みの日（土日、祝日、12/31〜1/3）が期限なら、次に開く日まで待つ
  const bankOff = d => [0, 6].includes(new Date(d).getUTCDay()) || !!holiday(d) || ['12-31', '01-01', '01-02', '01-03'].includes(d.slice(5));
  const payLimit = d => { while (bankOff(d)) d = addDays(d, 1); return d; };
  const isLate = (st, b) => owed(b) > 0 && payLimit(b.due) < st.date;
  const overdue = st => unpaid(st).filter(b => isLate(st, b));
  function addPay(st, no, { d, yen, gap = '', memo = '' }) {
    const b = st.bills.find(x => x.no === no), left = owed(b);
    if (b.off) throw new Error('取り消した請求書には、入金を記録できません。');
    if (!left) throw new Error('この請求書は、もう全額入っています。');
    if (!okDate(d) || d > st.date) throw new Error('入った日は、今日までの日付で入れてください。');
    if (d < b.date && d < (b.made || b.date)) throw new Error('入った日が、請求書より前になっています。');
    if (!okYen(yen, 999999999)) throw new Error('入った金額は、1円以上の整数で入れてください。');
    if (yen > left) throw new Error(`残りの${left.toLocaleString()}円より多くなっています。別の請求書の分が入っていないか、確かめてください。`);
    const rest = left - yen;
    memo = String(memo).trim();
    if (gap && !PAY_GAP.includes(gap)) throw new Error('足りない額の理由を選んでください。');
    if (rest && gap === 'その他' && (!memo || memo.length > 30)) throw new Error('「その他」のときは、理由を30文字以内で入れてください。');
    if (gap === PAY_GAP[0] && rest > FEE_MAX) throw new Error(`差額が${FEE_MAX.toLocaleString()}円を超えるので、振込手数料にはできません。ほかの理由を選んでください。`);
    const fee = gap === PAY_GAP[0] ? rest : 0, cut = gap && !fee ? rest : 0;
    b.pays.push({ d, yen, fee, cut, why: cut ? (gap === 'その他' ? memo : gap) : '' });
    return b;
  }
  function dropPay(st, no, i) { st.bills.find(x => x.no === no).pays.splice(i, 1); }
  function setBillTo(st, siteId, client) { // 出荷先が未定のまま出荷した現場に、請求する相手を決める
    const s = byId(st.sites, siteId);
    if ((s.client && !rebill(st, s)) || !byId(st.clients, client)) throw new Error('出荷先を選んでください。');
    // 請求先を変えても額は変えない。前の会社の単価で計算していた現場は、その単価を現場の売値に写す
    const v = byId(st.clients, s.client)?.price;
    if (!s.sell && v != null) s.sell = { kind: 'ton', v };
    s.client = client;
  }
  // 請求書に添える、元の見積の番号と、加工品のほかに含むもの（運賃など）。受注のあとで売値を変えた現場と、見積と別の会社あての請求には付けない
  function quoteRef(st, s) {
    const q = st.quotes.find(q => q.state === 'won' && q.site === groupId(s)), p = s.sell;
    if (!q || !p || q.client !== s.client || p.v !== (p.kind === 'ton' ? q.sell.v : q.sum) || (p.kind === 'ton' && q.sell.kind !== 'ton')) return {};
    return { quote: q.no, ...(q.extras.length && { incl: q.extras.map(x => x.name).join('・') }) };
  }
  function makeBill(st, client, { sites, date, due, close }) { // close＝どの締めの分か
    const c = byId(st.clients, client), l = unbilled(st).filter(s => s.client === client && sites.includes(s.id)).sort((a, b) => (a.shippedOn < b.shippedOn ? -1 : a.shippedOn > b.shippedOn ? 1 : a.shippedAt - b.shippedAt));
    if (!c) throw new Error('出荷先がありません。');
    if (!l.length || l.length !== new Set(sites).size) throw new Error('請求する出荷を選んでください。');
    if (!okDate(date)) throw new Error('請求日を入れてください。');
    if (date < l.at(-1).shippedOn) throw new Error('請求日は、選んだ出荷の日より前にはできません。');
    if (!okDate(due) || due < date) throw new Error('支払期限は、請求日より後にしてください。');
    const items = l.map(s => {
      const yen = sellOf(st, s), kg = paperKg(st.jobs.filter(j => j.siteId === s.id));
      if (yen === null) throw new Error(`「${siteName(st, s)}」の売値が未登録です。`);
      return { site: s.id, d: s.shippedOn, note: s.note?.no || '', name: siteName(st, s), kg, price: !s.sell || s.sell.kind === 'ton' ? s.sell?.v ?? c.price : null, yen, ...quoteRef(st, s) };
    });
    const sum = items.reduce((a, x) => a + x.yen, 0), tax = Math.floor(sum * TAX / 100), day = 'S' + date.replace(/-/g, '') + '-'; // 番号の日付は請求日。月末締めの分を翌月に作っても、番号と請求日がそろう
    const n = Math.max(0, ...st.bills.filter(b => b.no.startsWith(day)).map(b => +b.no.slice(day.length)));
    // re＝この請求書に差し替える、取り消した請求書の番号。出荷ごとに、同じ会社あての直前のもの（別の会社に出した番号は載せない）
    const re = [...new Set(l.map(s => st.bills.findLast(o => o.off && o.client === client && o.items.some(x => x.site === s.id))?.no).filter(Boolean))];
    const b = { no: day + (n + 1), ...(re.length && { re }), ...(okDate(close) && { close }), date, due, client, to: c.name, toInfo: contactOf(st, 'clients', client), own: { ...st.own }, items, sum, rate: TAX, tax, total: sum + tax, off: false, made: st.date, pays: [] };
    for (const x of items) byId(st.sites, x.site).billed = { no: b.no, yen: x.yen };
    st.bills.push(b);
    return b;
  }
  // 相手に渡したかもしれない書類なので、消さずに、取り消した日と理由を残す
  const BILL_NG = ['金額のまちがい', '宛先のまちがい', '出荷の選びまちがい', '請求日や支払期限のまちがい', '二重に請求した', '相手からの依頼', 'その他'];
  // 一度取り消した出荷は、請求先を変えて請求し直せる
  const rebill = (st, s) => !!s.shippedAt && !s.billed && !s.noBill && st.bills.some(b => b.off && b.items.some(x => x.site === s.id));
  // 差し替えの書き方。元の請求書の一部だけを引き継いだときは、どの出荷の分かも書く
  const reTxt = (st, b) => (b.re || []).map(no => {
    const o = st.bills.find(x => x.no === no), mine = o ? o.items.filter(x => b.items.some(y => y.site === x.site)) : [];
    return o && mine.length < o.items.length ? `${no} の一部（${mine.map(x => x.name).join('、')}）` : no;
  }).join('、').replace(/([^）])$/, '$1 ') + 'の差し替え';
  // 取り消した請求書の出荷が、いまどうなっているか。to＝請求し直した先、stop＝もう請求しない出荷、left＝まだの件数
  function billAfter(st, b) {
    const l = b.items.map(x => byId(st.sites, x.site)).filter(Boolean), nos = [...new Set(l.map(s => s.billed?.no).filter(Boolean))];
    return { to: nos.map(no => ({ no, to: st.bills.find(x => x.no === no).to, n: l.filter(s => s.billed?.no === no).length })), stop: l.filter(s => s.noBill).map(s => s.id), left: l.filter(s => !s.billed && !s.noBill).length };
  }
  function billAgain(st, ids) { for (const s of st.sites) if (ids.includes(s.id)) delete s.noBill; }
  // stop＝もう請求しない出荷のid（ほかで請求済みのときなど）
  function cancelBill(st, no, why, memo = '', stop = []) {
    const b = st.bills.find(b => b.no === no);
    if (b.off) throw new Error('この請求書は、もう取り消しています。');
    if (b.pays.length) throw new Error('入金の記録があるので取り消せません。先に、入金の記録を消してください。');
    if (!BILL_NG.includes(why)) throw new Error('取り消す理由を選んでください。');
    memo = String(memo).trim();
    if (why === 'その他' && !memo) throw new Error('「その他」のときは、何があったかをひとこと入れてください。');
    if (memo.length > 30) throw new Error('ひとことは、30文字以内で入れてください。');
    Object.assign(b, { off: true, offOn: st.date, why: memo ? `${why}（${memo}）` : why });
    for (const s of st.sites) if (s.billed?.no === no) { s.billed = null; if (stop.includes(s.id)) s.noBill = true; }
  }

  // ---- 見積 ----
  // 出した時の内容と金額を st.quotes に写す（後で単価を変えても動かない）。直すときは、写して新しい番号で作り直す
  // state：open＝返事待ち、won＝受注した（site＝できた現場）、lost＝失注（why＝理由）
  const quoteKg = paperKg;
  const quoteItem = x => { const g = x.g ?? stdG(x.dia); return { part: x.part, shape: x.shape, dia: x.dia, g, dims: x.dims, count: x.count, len: cutLength(x.shape, x.dia, x.dims, g), ...(x.v != null && { v: x.v }) }; };
  const quoteSell = (st, q) => { const p = byId(st.clients, q.client)?.price; return q.sell || (p == null ? null : { kind: 'ton', v: p }); };
  function newSite(st, name, date, due, client) {
    const s = { id: 's' + (++st.seq), name, date, due, shippedAt: null, client, ...placeOf(st, name, client), truck: '', load: {}, trip: 1, note: null, sell: null };
    st.sites.push(s);
    return s;
  }
  // 見積の希望の出荷日の初めの値。2週間後（休みなら次に開く日）
  function quoteDate(st, d = addDays(st.date, 14)) {
    for (let i = 0; i < 30 && isOff(st, d); i++) d = addDays(d, 1);
    return d;
  }
  // その加工に、工場の仕事の日が何日いるか（ほかの加工がなく、材料もそろっているときの目安）と、材料の仕入れ先。
  // none＝仕入れ先が決まっていない材料。あるときは、どこから届いてもよいように全部の仕入れ先を見る（一番遅い日になる）
  function quoteNeeds(st, items) {
    if (!items.length || items.some(x => checkSpec(x) || routeError(st, x))) return { days: 1, vendors: [], none: [] };
    const c = structuredClone(st);
    Object.assign(c, { jobs: [], sites: [], over: null, useAtt: false, date: nextOpen(st, st.date) });
    syncHours(c);
    c.now = c.hours.open;
    for (const s of c.stock) s.qty = 0;
    for (const m of c.machines) Object.assign(m, { queue: [], cur: null, last: null, setupLeft: 0, stop: null, status: 'idle' });
    const s = newSite(c, '見積', c.date, c.now, ''), mine = items.map(x => addJob(c, { ...x, siteId: s.id })), short = shortages(c);
    for (const x of short) receive(c, x.dia, x.len, x.bars, '', '入庫', x.g);
    const from = x => vendorFor(st, x), none = short.filter(x => !from(x));
    const fc = forecast(c), end = Math.max(...mine.map(j => fc[j.id] ?? 30 * DAY)), one = workBetween(c, 0, DAY);
    return { days: Math.max(1, Math.ceil((workBetween(c, c.now, end) + prepOf(c, s)) / one)), vendors: none.length ? st.vendors.map(v => v.id) : [...new Set(short.map(from))], none };
  }
  function nextOpen(st, d) {
    for (let i = 0; i < 60 && isOff(st, d); i++) d = addDays(d, 1);
    return d;
  }
  // 注文をもらってから材料を取り寄せても、出荷日の前の日までに加工を終えられる、最後の営業日。今日でも遅ければ null
  function quoteLast(st, date, items = []) {
    const { days, vendors } = quoteNeeds(st, items);
    for (let d = addDays(date, -1), i = 0; d >= st.date && i < 400; d = addDays(d, -1), i++) {
      if (isOff(st, d)) continue;
      const at = { ...st, date: d }, come = vendors.map(v => arrivalDate(at, v)).sort().at(-1) || d;
      let n = 0;
      for (let x = come; x < date && n < days; x = addDays(x, 1)) if (!isOff(st, x)) n++;
      if (n >= days) return d;
    }
    return null;
  }
  // 有効期限の初めの値。30日後と quoteLast の早いほう。今日より前にはしない
  function quoteUntil(st, date, items) {
    const max = addDays(st.date, 30), d = quoteLast(st, date, items) || st.date;
    return d > max ? max : d;
  }
  // 見積の期限まで、今日を除いて残りの営業日が何日か（4日以上は4）。3日以内なら知らせる
  function quoteLeft(st, q) {
    let n = 0;
    for (let d = addDays(st.date, 1); d <= q.until && n < 4; d = addDays(d, 1)) if (!isOff(st, d)) n++;
    return n;
  }
  const quoteSoon = (st, q) => quoteLeft(st, q) <= 3;
  // 見積の金額。1tあたりなら、加工ごとに 単価（x.v があればそれ、なければ共通の sell.v）×重さ（0.1kg単位）を円に丸めて足す。一式なら加工ごとの金額は出さない（null）
  // extras＝運賃や値引きなどの行 {name, yen, fare（運賃の行か）}。値引きはマイナスで、足す行の後に並べる
  function quoteMoney({ items, sell, extras = [] }) {
    const ton = sell.kind === 'ton', rows = items.map(x => (ton ? tonYen(x.v ?? sell.v, quoteItem(x)) : null));
    const work = ton ? rows.reduce((a, y) => a + y, 0) : sell.v, extra = extras.reduce((a, x) => a + x.yen, 0);
    return { rows, work, extra, sum: work + extra };
  }
  const EXTRAS = 10; // 運賃・値引きなどの行の上限
  function checkExtras(l) {
    if (!Array.isArray(l) || l.length > EXTRAS) throw new Error(`運賃や値引きの行は、${EXTRAS}行以内にしてください。`);
    return l.map(x => {
      const name = String(x.name || '').trim();
      if (!name || name.length > 20) throw new Error('運賃や値引きの行の名前を、20文字以内で入れてください。');
      if (!okYen(Math.abs(x.yen), 99999999)) throw new Error(`「${name}」の金額を、1円以上の整数で入れてください。`);
      return { name, yen: x.yen, ...(x.fare && { fare: true }) };
    }).sort((a, b) => (a.yen < 0) - (b.yen < 0));
  }
  function makeQuote(st, { name, client, date, due, until, sell = null, items, extras = [] }) {
    name = String(name || '').trim();
    if (!name || name.length > 24) throw new Error('現場の名前を、24文字以内で入れてください。');
    const c = byId(st.clients, client);
    if (!c) throw new Error('出荷先を入れてください。');
    if (!okDate(date) || date < st.date) throw new Error('希望の出荷日は、今日以降の日を入れてください。');
    if (!Number.isFinite(due)) throw new Error('希望の出荷時刻を入れてください。');
    if (!okDate(until) || until < st.date) throw new Error('有効期限は、今日以降の日を入れてください。');
    if (!items.length) throw new Error('加工を1件以上入れてください。');
    for (const x of items) { const e = checkSpec(x) || routeError(st, x); if (e) throw new Error(`${x.part}：${e}`); }
    for (const x of items) if (x.v != null && !okYen(x.v, 9999999)) throw new Error(`${x.part}：単価は、1円以上の整数で入れてください。`);
    extras = checkExtras(extras);
    checkSell(sell);
    sell = quoteSell(st, { client, sell });
    if (!sell) throw new Error('出荷先の単価が未登録です。売値を入れてください。');
    const ton = sell.kind === 'ton', l = items.map(x => quoteItem(ton ? x : { ...x, v: null })), kg = quoteKg(l), money = quoteMoney({ items: l, sell, extras }), sum = money.sum, tax = Math.floor(sum * TAX / 100);
    if (sum < 1) throw new Error('値引きが大きすぎて、合計が0円以下になります。');
    if (ton) l.forEach((x, i) => { x.yen = money.rows[i]; });
    const day = 'Q' + st.date.replace(/-/g, '') + '-', n = Math.max(0, ...st.quotes.filter(x => x.no.startsWith(day)).map(x => +x.no.slice(day.length))) + 1;
    const q = { id: 'q' + day.slice(1) + n, no: day + n, made: st.date, name, client, to: c.name, toInfo: contactOf(st, 'clients', client), own: { ...st.own }, date, due, until, items: l, extras, kg, sell: { kind: sell.kind, v: sell.v }, sum, rate: TAX, tax, total: sum + tax, state: 'open', why: '', site: '' };
    const r = checkQuote(st, { ...q, sell: null });
    if (r.short.length) q.wait = r.wait || '?'; // 出荷の予定の前提。足りない材料の入荷日（'?'＝分からない）
    st.quotes.push(q);
    return q;
  }
  function openQuote(st, id) {
    const q = byId(st.quotes, id);
    if (q.state === 'won') throw new Error('この見積は、もう受注にしています。');
    if (q.state !== 'open') throw new Error('失注にした見積です。先に「見積中に戻す」を押してください。');
    return q;
  }
  // 受注にする。現場と加工を登録し、見積の金額をその現場の売値にする。日時は、受けるときに決め直せる
  function acceptQuote(st, id, { date, due } = {}) {
    const q = openQuote(st, id);
    date ??= q.date; due ??= q.due;
    if (!okDate(date) || date < st.date || !Number.isFinite(due)) throw new Error('出荷日時は、今日以降を入れてください。');
    for (const x of q.items) { const e = routeError(st, x); if (e) throw new Error(`${x.part}：${e}`); }
    const s = newSite(st, q.name, date, due, q.client);
    s.sell = { ...q.sell };
    for (const x of q.items) addJob(st, { ...x, siteId: s.id });
    if (sellOf(st, s) !== q.sum) s.sell = { kind: 'sum', v: q.sum }; // 行ごとの単価や運賃・値引きがあるときは、見積の合計（税抜き）を一式の売値にする
    q.state = 'won'; q.site = s.id;
    return s;
  }
  function loseQuote(st, id, why = '') { Object.assign(openQuote(st, id), { state: 'lost', why: String(why).slice(0, 30) }); }
  function reopenQuote(st, id) {
    const q = byId(st.quotes, id);
    if (q.state !== 'lost') return;
    if (!byId(st.clients, q.client)) throw new Error('出荷先が削除されています。「写して作り直す」を使ってください。');
    q.state = 'open'; q.why = '';
  }
  // 見積の終わりを決めている所。一番遅く終わる加工を、今から順にたどり、一番長く待つ所を1つ返す
  // why：mat＝材料の入荷日（day）、queue＝その機械（m）で先に入っている加工（site＝その現場、own＝同じ見積の加工）、hold＝機械を止める予定、none＝待ちは少ない（m＝一番長くかかる機械、work＝その時間）
  // sec＝待ち（働く時間の秒）、other＝同じ工程ができて、待つ間ずっと空いている機械、last＝一番遅く終わる加工のid、no＝それが見積の何件目か（checkQuote が足す）
  const WAIT_MIN = 30 * 60; // これより短い待ちは、機械を名指ししない
  function quoteWait(st, mine, fc, segs) {
    const j = mine.reduce((a, x) => (fc[x.id] > fc[a.id] ? x : a)), l = [], holds = holdsOf(st);
    let at = st.now;
    if (j.day > st.date) { const t = (dayNo(j.day) - dayNo(st.date)) * DAY; l.push({ why: 'mat', day: j.day, sec: workBetween(st, at, t) }); at = t; }
    for (const s of j.steps) {
      const run = segs.filter(x => x.m === s.machineId && x.id === j.id);
      if (!run.length) continue;
      l.push({ why: 'queue', m: s.machineId, sec: workBetween(st, at, run[0].t0), work: run.reduce((n, x) => n + workBetween(st, x.t0, x.t1), 0), a: at, b: run[0].t0 });
      at = run.at(-1).t1;
    }
    const top = l.reduce((a, x) => (x.sec > a.sec ? x : a)), site = j.siteId;
    if (top.sec < WAIT_MIN) { const w = l.filter(x => x.m).reduce((a, x) => (x.work > a.work ? x : a)); return { why: 'none', sec: top.sec, m: w.m, work: w.work, last: j.id }; }
    if (top.why === 'mat') return { ...top, last: j.id };
    const { m, sec, a, b } = top, cut = (x, y) => workBetween(st, Math.max(a, x), Math.min(b, y)), by = {};
    for (const x of segs) if (x.m === m && x.t0 < b && x.t1 > a) { const k = byId(st.jobs, x.id).siteId; by[k] = (by[k] || 0) + cut(x.t0, x.t1); }
    const stop = id => holds.filter(h => (h.id === 'all' || h.id === id) && h.a < b && h.b > a).reduce((n, h) => n + cut(h.a, h.b), 0);
    const [k, n] = Object.entries(by).sort((x, y) => y[1] - x[1])[0] || ['', 0], me = byId(st.machines, m);
    const other = me.kind === 'hand' ? [] : st.machines.filter(x => x !== me && x.kind === me.kind && x.on && !x.stop && x.status !== 'lost' && j.dia <= x.max && canDo(st, x.op, x.id) && !stop(x.id) && !segs.some(y => y.m === x.id && y.t0 < b && y.t1 > a)).map(x => x.id);
    return stop(m) > n ? { why: 'hold', m, sec, other, last: j.id } : { why: 'queue', m, sec, site: k, own: k === site, other, last: j.id };
  }
  // 今の予定の最後に入れてみて、受けてよいかを調べる。st は変えない
  // finish＝終わる見込み、late＝希望の日時に遅れるか（分からなければ null）、sorted＝順番を組み直せば全部間に合うか、
  // short＝足りない材料 {dia, g, len, bars, vendor, arrive＝今日発注したときの入荷日}、hurt＝新しく遅れる現場のid、over＝載るトラックがない
  // slow＝終わりを決めている所（quoteWait）、less＝順番を組み直すと、その機械での待ちが減るか
  function checkQuote(st, q) {
    const c = structuredClone(st), s = newSite(c, q.name || '', q.date, q.due, q.client), mine = q.items.map(x => addJob(c, { ...x, siteId: s.id }));
    const money = q.sell ? quoteMoney(q) : null;
    s.sell = money && { kind: 'sum', v: money.sum };
    const g = grossOf(c, s), cost = siteCost(c, s), h = haulFor(c, s), all = shortages(c), own = all.filter(x => x.siteId === s.id);
    const short = own.map(x => { const v = vendorFor(st, x); return { jobId: x.jobId, dia: x.dia, g: x.g, len: x.len, bars: x.bars, vendor: v, arrive: v ? arrivalDate(st, v) : null }; });
    // 足りない材料は届いたことにして、この見積の加工だけは、入荷日まで始めない。ほかの現場は、入れる前と同じ条件で比べる
    const base = structuredClone(st);
    for (const x of all) { receive(c, x.dia, x.len, x.bars, '', '入庫', x.g); if (x.siteId !== s.id) receive(base, x.dia, x.len, x.bars, '', '入庫', x.g); }
    for (const x of short) if (x.arrive) byId(c.jobs, x.jobId).day = x.arrive;
    const segs = [], was = forecast(base), fc = forecast(c, segs), end = (f, id) => Math.max(0, ...st.jobs.filter(j => j.siteId === id).map(j => f[j.id] ?? Infinity));
    const known = short.every(x => x.arrive) && mine.every(j => fc[j.id] != null), finish = known ? Math.max(...mine.map(j => fc[j.id])) : null, late = known ? finish > readyAt(c, s) : null;
    const hurt = st.sites.filter(x => !x.shippedAt && end(fc, x.id) > readyAt(st, x) && end(was, x.id) <= readyAt(st, x)).map(x => x.id);
    const better = late || (known && hurt.length) ? replan(c) : null, sorted = !!better && better.after === 0;
    const slow = known ? quoteWait(c, mine, fc, segs) : null;
    if (slow) slow.no = mine.findIndex(j => j.id === slow.last) + 1;
    let less = false;
    if (sorted && late && slow.why === 'queue') {
      const s2 = [], f = forecast(better.state, s2), w = quoteWait(better.state, mine.map(j => byId(better.state.jobs, j.id)), f, s2);
      less = w.m !== slow.m || w.why !== 'queue' || w.sec < slow.sec;
    }
    // 間に合わないとき、残業の上限まで働けば間に合うか
    let extra = null;
    if (late && st.base.extra) {
      const o = structuredClone(c);
      o.base.close = Math.min(DAY - 60, o.base.close + st.base.extra);
      syncHours(o);
      const f = forecast(o);
      if (Math.max(...mine.map(j => f[j.id] ?? Infinity)) <= readyAt(c, s)) extra = o.base.close;
    }
    return { prep: prepOf(c, s), finish, late, by: known ? finish - readyAt(c, s) : null, room: known ? workBetween(st, finish, readyAt(c, s)) : null, wait: short.every(x => x.arrive) ? short.map(x => x.arrive).sort().at(-1) || null : null, extra, off: isOff(st, q.date), sorted, slow, less, short, hurt, over: !!h?.over, kg: quoteKg(mine), money, sell: g.sell, cost: g.cost, gross: g.gross, rate: g.rate, mat: cost.mat, work: cost.work, fare: cost.fare, miss: cost.miss };
  }

  // ---- 分納：1つの現場を、別の日に分けて納める ----
  // 回ごとに現場の行を分け、site.group でまとめる。束の番号は元のまま（job.root＝元の加工、job.nos＝持っている束の番号、job.of＝全部の束の数）
  const groupOf = (st, s) => s.group ? st.sites.filter(x => x.group === s.group).sort((a, b) => !a.shippedAt - !b.shippedAt || (a.shippedAt ? (a.shippedOn === b.shippedOn ? a.shippedAt - b.shippedAt : a.shippedOn < b.shippedOn ? -1 : 1) : dueAt(st, a) - dueAt(st, b))) : [s];
  function siteName(st, s) {
    const g = groupOf(st, s);
    return g.length > 1 ? `${s.name}（分納${g.indexOf(s) + 1}/${g.length}）` : s.name;
  }
  // 納品書に写す、何回目かと残り。分納でなければ null
  function partOf(st, site) {
    const g = groupOf(st, site), rest = g.filter(x => x !== site && !x.shippedAt), l = st.jobs.filter(j => rest.some(x => x.id === j.siteId));
    return g.length > 1 ? { no: g.filter(x => x !== site && x.shippedAt).length + 1, bundles: l.reduce((a, j) => a + bundleCount(j), 0), kg: l.reduce((a, j) => a + jobWeight(j), 0) } : null;
  }
  // まだ始めていない加工を、待ち順の中で、出荷の遅い加工の前に入れ直す
  function requeue(st, id) {
    const due = x => dueAt(st, byId(st.sites, byId(st.jobs, x).siteId)), me = due(id);
    for (const s of byId(st.jobs, id).steps) {
      const m = byId(st.machines, s.machineId), q = m.queue.filter(x => x !== id), i = q.findIndex(x => !started(st, byId(st.jobs, x)) && due(x) > me);
      q.splice(i < 0 ? q.length : i, 0, id);
      m.queue = q;
    }
  }
  // 同じ加工の束どうしが同じ回にそろったら、1つに戻す
  function rejoin(st, j) {
    const way = x => x.steps.map(s => s.machineId).join() + x.day + x.fixed, state = x => (jobDone(x) ? 'done' + x.doneOn : started(st, x) ? '' : 'wait' + way(x));
    const y = st.jobs.find(x => x !== j && x.siteId === j.siteId && tagNo(x) === tagNo(j) && state(x) && state(x) === state(j));
    if (!y) return;
    y.nos = [...y.nos, ...j.nos].sort((a, b) => a - b);
    y.count += j.count;
    y.tagged = y.tagged && j.tagged;
    y.steps.forEach((s, i) => { s.done += j.steps[i].done; s.prog = s.done; });
    if (y.issued) {
      y.issued = [...y.issued, ...(j.issued || [])];
      y.offcuts = [...(y.offcuts || []), ...(j.offcuts || [])];
      if (y.lots || j.lots) y.lots = [...(y.lots || []), ...(j.lots || [])];
      const heat = [...new Set([y.heat, j.heat].filter(Boolean).flatMap(x => x.split('、')))].join('、');
      if (heat) y.heat = heat;
      for (const k in j.time) { const t = timeOf(y, k); t.s += j.time[k].s; t.n += j.time[k].n; if (j.time[k].r) t.r = (t.r || 0) + j.time[k].r; }
      y.share = (y.share ?? 1) + (j.share ?? 1);
    }
    if (y.nos.length === y.of && !y.root) { delete y.nos; delete y.of; }
    for (const r of st.records) if (r.jobId === j.id) r.jobId = y.id;
    for (const m of st.machines) m.queue = m.queue.filter(x => x !== j.id);
    st.jobs = st.jobs.filter(x => x !== j);
    for (const x of st.trace) if (x.id === j.id) x.id = y.id;
    for (const x of st.defects) if (x.jobId === j.id) x.jobId = y.id;
    if (j.redo) y.redo = (y.redo || 0) + j.redo;
    if (j.void) y.void = (y.void || 0) + j.void;
    for (const r of st.revs) for (const x of r.rows) if (x.job === j.id) x.job = y.id;
  }
  // keys＝移す束。to＝移す先の回のid（空なら date・due で新しい回を作る）。移した先の現場を返す
  function splitSite(st, id, keys, { to = '', date = '', due = NaN } = {}) {
    const site = byId(st.sites, id), on = new Set(keys);
    if (!site || site.shippedAt) throw new Error('出荷が終わった現場は分けられません。');
    const jobs = st.jobs.filter(j => j.siteId === id), pick = jobs.map(j => ({ j, all: bundles(j), l: bundles(j).filter(u => on.has(u.key)) })).filter(x => x.l.length);
    if (!pick.length) throw new Error('別の日に回す束を選んでください。');
    for (const { j, all, l } of pick) {
      const x = l.find(u => site.load[u.key]);
      if (x) throw new Error(`${x.tag}は、もう積んであります。降ろしてから分けてください。`);
      if (l.length < all.length && started(st, j) && !jobDone(j)) throw new Error(`${tagNo(j)}は加工の途中なので、束を分けられません。全部を移すか、終わってから分けてください。`);
    }
    const live = jobs.filter(j => j.count), whole = pick.length === live.length && pick.every(x => x.l.length === x.all.length), g = groupOf(st, site);
    let dest = to ? g.find(x => x.id === to && x !== site && !x.shippedAt) : null;
    if (to && !dest) throw new Error('移す先の回が見つかりません。');
    if (!to) {
      if (!validDate(date) || date < st.date) throw new Error('別の回の出荷日は、今日以降の日付を入れてください。');
      if (!(due >= 0 && due < DAY)) throw new Error('別の回の出荷時刻を入れてください。');
      if (whole) throw new Error('全部の束を選んでいます。全部を別の日にするなら、出荷日を変えてください。');
      if (st.sites.some(x => !x.shippedAt && x.name === site.name && x.client === site.client && x.date === date && x.due === due)) throw new Error('同じ日時の回がもうあります。日付か時刻を変えてください。');
      site.group ||= site.id;
      st.sites.push(dest = { ...site, id: 's' + (++st.seq), date, due, truck: '', load: {}, trip: 1, note: null });
    }
    for (const { j, all, l } of pick) {
      let x = j;
      if (l.length < all.length) {
        const nos = l.map(u => u.no), n = l.reduce((a, u) => a + u.count, 0), over = jobDone(j), cut = (o, k, count) => { Object.assign(o, { nos: k, of: all[0].of, count }); for (const s of o.steps) s.done = s.prog = over ? count : 0; };
        x = { ...structuredClone(j), id: 'j' + (++st.seq), root: j.root || j.id };
        delete x.void; // 要らなくなった分の原価は、元の回に残す
        if (over) { // 使った材料と時間も、本数の割合で分ける
          const p = n / j.count, part = (o, k) => {
            o.issued = (o.issued || []).map(u => ({ ...u, bars: u.bars * k }));
            o.offcuts = (o.offcuts || []).map(u => ({ ...u, qty: u.qty * k }));
            for (const t of Object.values(o.time || {})) { t.s *= k; t.n *= k; if (t.r) t.r *= k; }
            o.share = (o.share ?? 1) * k;
          };
          part(x, p); part(j, 1 - p);
        }
        cut(x, nos, n);
        cut(j, all.filter(u => !nos.includes(u.no)).map(u => u.no), j.count - n);
        st.jobs.push(x);
      }
      x.siteId = dest.id;
      if (!started(st, x)) requeue(st, x.id);
      if (x.nos) rejoin(st, x);
    }
    if (whole) { // 元の回は無くなるので、要らなくなって0本の加工（かかった額が残る）と設計変更の記録も、移した先へ付け替える
      for (const j of jobs) j.siteId = dest.id;
      for (const r of st.revs) if (r.site === id) r.site = dest.id;
      st.sites = st.sites.filter(x => x !== site);
      st.runs = st.runs.map(r => ({ ...r, sites: r.sites.filter(x => x !== id) })).filter(r => r.sites.length);
    }
    return dest;
  }

  // 出荷の設定を変える（現場の名前・出荷先・日付・時刻）
  function setSite(st, id, { name, client, date, due, truck, addr, tel }) {
    const s = byId(st.sites, id);
    truck ??= s ? s.truck : '';
    addr = String(addr ?? s?.addr ?? '').trim().slice(0, 60);
    tel = String(tel ?? s?.tel ?? '').trim().slice(0, 40);
    name = String(name).trim();
    if (!s || s.shippedAt) throw new Error('出荷が終わった現場は変えられません。');
    if (!name) throw new Error('現場の名前を入れてください。');
    if (!validDate(date) || date < st.date) throw new Error('出荷日は、今日以降の日付を入れてください。');
    if (!(due >= 0 && due < DAY)) throw new Error('出荷時刻を入れてください。');
    if (client && !byId(st.clients, client)) throw new Error('その出荷先は登録されていません。');
    if (truck && !byId(st.trucks, truck)) throw new Error('そのトラックは登録されていません。');
    if (st.sites.some(x => x !== s && !x.shippedAt && x.name === name && x.date === date && x.due === due && x.client === client)) throw new Error('同じ名前・出荷先・出荷日時の現場がもうあります。');
    const day = dayOf(st, s);
    Object.assign(s, { name, client, date, due, truck, addr, tel });
    for (const x of groupOf(st, s)) if (!x.shippedAt) Object.assign(x, { name, client, addr, tel }); // 分納の回どうしで名前と届け先をそろえる
    if (dayOf(st, s) !== day) st.runs = st.runs.map(r => ({ ...r, sites: r.sites.filter(x => x !== id) })).filter(r => r.sites.length); // 日が変わったら配車はやり直し
  }

  // ---- トラック {id, name, max＝積める重さkg, len・wid＝荷台mm, hgt＝積む高さmm} ----
  const PACK = 0.7; // 荷台の容積のうち、鉄筋で埋められる割合（すき間の分を引いた仮の値）
  const TRUCK = { n: ['台数', 1, 50], max: ['積める重さ', 100, 40000], len: ['荷台の長さ', 1000, 15000], wid: ['荷台の幅', 500, 3000], hgt: ['積む高さ', 50, 3000] };
  function setTruck(st, id, ch) {
    const t = id ? byId(st.trucks, id) : { id: 't' + (st.truckSeq + 1), n: 1 }, n = { ...t, ...ch };
    n.name = String(n.name ?? '').trim();
    if (!n.name || n.name.length > 20) throw new Error('トラックの名前を20文字以内で入れてください。');
    if (st.trucks.some(x => x !== t && x.name === n.name)) throw new Error(`「${n.name}」はもう登録されています。`);
    for (const k in TRUCK) {
      const [label, lo, hi] = TRUCK[k], u = k === 'max' || k === 'n' ? 1 : 1000;
      if (!(Number.isInteger(n[k]) && n[k] >= lo && n[k] <= hi)) throw new Error(`${label}は${lo / u}〜${hi / u}${k === 'n' ? '台' : u === 1 ? 'kg' : 'm'}で入れてください。`);
    }
    n.fare = n.fare == null || Number.isNaN(n.fare) ? null : n.fare;
    if (n.fare !== null && !(Number.isInteger(n.fare) && n.fare >= 0 && n.fare <= 1e6)) throw new Error('1便あたりの運賃は、0〜1,000,000円の整数で入れてください。');
    if (!id) { st.truckSeq++; st.trucks.push(t); }
    return Object.assign(t, n);
  }
  function removeTruck(st, id) {
    if (st.runs.some(r => r.truck === id && !runDone(st, r))) throw new Error(`「${byId(st.trucks, id).name}」を使う便があるので削除できません。「配車」で便を変えてください。`);
    st.trucks = st.trucks.filter(t => t.id !== id);
    for (const s of st.sites) if (s.truck === id) s.truck = ''; // おまかせに戻す
  }
  // 1本を平らに置いたときの長さと幅（mm）
  function flatSize(j) {
    const d = j.dims, c = corner(j.dia, j.g), h = Math.SQRT1_2;
    const r = { I: () => [d[0], j.dia], U: () => [d[1], Math.max(d[0], d[2])], Z: () => [d[0] + d[2] - j.dia, d[1]], V: () => [d[0] + d[1] * h, d[1] * h + j.dia],
      M: () => [2 * d[0] + d[2] - 2 * j.dia, d[1]], K: () => [d[0], 2 * c], W: () => [d[0], 2 * c], C: () => [d[0], c * (1 + h) + 6 * j.dia * h] }[j.shape]?.() || [d[0], d[1]];
    return [Math.max(...r), Math.min(...r)];
  }
  // 1本が取る容積（mm3）。口の開いた形は少しずつずらして重ねられるので、10本の束で考える。コ曲げ・ハット曲げ・フープは平らに積む
  function flatVol(j) {
    const [l, w] = flatSize(j), n = 'LZVKWC'.includes(j.shape) ? Math.min(10, j.count) : 1, k = (n - 1) * j.dia;
    return Math.min(l * w, (l + k) * (w + k) / n) * j.dia;
  }
  // 現場の荷物。vol＝平らに重ねたときの容積（mm3）
  function loadOf(st, siteId) {
    const jobs = st.jobs.filter(j => j.siteId === siteId);
    return { sizes: jobs.map(flatSize), kg: jobs.reduce((a, j) => a + jobWeight(j), 0), vol: jobs.reduce((a, j) => a + flatVol(j) * j.count, 0) };
  }
  // そのトラックで何回かかるか。kg・area は1回分の、積める重さと荷台に対する割合。over＝荷台からはみ出す一番長い1本
  function haul(load, t) {
    const L = Math.max(t.len, t.wid), W = Math.min(t.len, t.wid);
    const over = load.sizes.filter(([l, w]) => l > L || w > W).sort((a, b) => b[0] - a[0])[0] || null;
    const kg = load.kg / t.max, area = load.vol / (t.len * t.wid * t.hgt * PACK), trips = Math.max(1, Math.ceil(kg - 1e-9), Math.ceil(area - 1e-9));
    return { truck: t, over, trips, kg: kg / trips, area: area / trips };
  }
  // 選んだトラック、なければおすすめ（載るもののうち回数が少なく、その中で一番小さい車）
  function haulRank(st, site, pick = site.truck) {
    const load = loadOf(st, site.id), t = byId(st.trucks, pick);
    if (!load.sizes.length) return [];
    if (t) return [haul(load, t)];
    return st.trucks.map(x => haul(load, x)).sort((a, b) => !!a.over - !!b.over || (a.over ? b.truck.len - a.truck.len : a.trips - b.trips || a.truck.max - b.truck.max || a.truck.len - b.truck.len));
  }
  // 配車が決まっていれば、その便の車で考える
  const haulFor = (st, site, pick = runsOf(st, site.id)[0]?.truck || site.truck) => haulRank(st, site, pick)[0] || null;

  // ---- 配車 ----
  // st.runs＝便 {id, date, t＝出発, back＝戻り（その日の0時からの秒）, truck, driver, sites:[現場id]}
  // 1つの便に複数の現場を載せられ（相乗り）、1つの現場を複数の便に分けられる。分けられるのは同じ日の中だけ
  const RUN = 2 * 3600; // 出発から戻るまでの仮の時間
  const dayOf = (st, s) => s.date < st.date ? st.date : s.date; // 出荷日を過ぎた現場は、今日の分として扱う
  const runsOf = (st, siteId) => st.runs.filter(r => r.sites.includes(siteId)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.t - b.t));
  const runDone = (st, r) => r.sites.every(id => byId(st.sites, id).shippedAt);
  const lastTrip = s => Math.max(0, ...Object.values(s.load).map(x => x.trip));
  const undispatched = (st, date) => st.sites.filter(s => !s.shippedAt && dayOf(st, s) === date && st.jobs.some(j => j.siteId === s.id) && !runsOf(st, s.id).length).sort((a, b) => dueAt(st, a) - dueAt(st, b));
  // その便に、もう積んである重さ（相乗りの分も合わせる）
  const runKg = (st, r) => r.sites.reduce((sum, id) => {
    const site = byId(st.sites, id), trip = runsOf(st, id).indexOf(r) + 1;
    return st.jobs.filter(j => j.siteId === id).flatMap(bundles).reduce((a, u) => a + (site.load[u.key]?.trip === trip ? u.kg : 0), sum);
  }, 0);
  // 便の一覧を入れ替える。積み始めた便の順番が変わると、何便目に積んだかの記録とずれるので断る
  function putRuns(st, next) {
    const was = st.runs, before = new Map(st.sites.map(s => [s, runsOf(st, s.id).map(r => r.id)]));
    st.runs = next;
    for (const [s, ids] of before) {
      const now = runsOf(st, s.id).map(r => r.id), keep = ids.slice(0, s.shippedAt ? ids.length : lastTrip(s));
      if (keep.some((id, i) => now[i] !== id) || (s.shippedAt && now.length !== ids.length)) {
        st.runs = was;
        throw new Error(`「${siteName(st, s)}」は${s.shippedAt ? '出荷が終わっている' : '積み込みを始めている'}ので、便から外したり順番を変えたりできません。`);
      }
    }
    for (const [s] of before) s.trip = Math.min(s.trip, Math.max(1, lastTrip(s), runsOf(st, s.id).length));
  }
  function setRun(st, id, ch) {
    const old = id ? byId(st.runs, id) : null, r = { driver: '', ...old, ...ch, id: id || 'r' + (st.runSeq + 1) };
    if (old && runDone(st, old)) throw new Error('出荷が終わった便は変えられません。');
    r.driver = String(r.driver).trim().slice(0, 20);
    r.sites = [...new Set(r.sites)];
    if (!validDate(r.date) || r.date < st.date) throw new Error('今日以降の日付を選んでください。');
    if (!r.sites.length) throw new Error('載せる現場を選んでください。');
    if (!byId(st.trucks, r.truck)) throw new Error('トラックを選んでください。');
    if (!(r.t >= 0 && r.t < DAY)) throw new Error('出発の時刻を入れてください。');
    if (!(r.back > r.t && r.back < DAY)) throw new Error('戻る時刻は、出発より後の、その日のうちの時刻を入れてください。');
    for (const x of r.sites) {
      const s = byId(st.sites, x);
      if (old && old.sites.includes(x)) continue;
      if (!s || s.shippedAt) throw new Error('出荷が終わった現場は載せられません。');
      if (dayOf(st, s) !== r.date) throw new Error(`「${siteName(st, s)}」は出荷日が違います。`);
    }
    if (old && old.truck !== r.truck && runKg(st, old)) throw new Error('もう積み始めているので、トラックを変えられません。先に荷物を降ろしてください。');
    putRuns(st, old ? st.runs.map(x => x === old ? r : x) : [...st.runs, r]);
    if (!old) st.runSeq++;
    return r;
  }
  function removeRun(st, id) { putRuns(st, st.runs.filter(r => r.id !== id)); }
  // 同じ時間に、その車を最大で何台使うか
  function trucksOut(st, date, truck, a, b, skip) {
    const l = st.runs.filter(r => r.id !== skip && r.date === date && r.truck === truck && r.t < b && r.back > a);
    return Math.max(0, ...[a, ...l.map(r => r.t)].filter(t => t >= a).map(t => l.filter(r => r.t <= t && r.back > t).length));
  }
  // 配車がまだの現場に、出荷時刻に合わせて便を作る。相乗りは人が決める
  function autoRuns(st, date) {
    const l = undispatched(st, date), from = date === st.date ? Math.ceil(st.now / 600) * 600 : hoursOf(st, date).open;
    let n = 0;
    for (const s of l) {
      const plan = haulRank(st, s).map(h => {
        // 何回かに分けるときは、最後の便が出荷時刻に出るように前へ並べる
        const t0 = Math.max(from, s.due - (h.trips - 1) * RUN);
        const list = Array.from({ length: h.trips }, (_, i) => { const t = Math.min(t0 + i * RUN, DAY - 1200); return { t, back: Math.min(t + RUN, DAY - 60) }; });
        return { h, list, ok: !h.over && list.every(x => trucksOut(st, date, h.truck.id, x.t, x.back) < h.truck.n) };
      });
      const best = plan.find(p => p.ok) || plan[0];
      if (!best) continue;
      for (const x of best.list) { setRun(st, '', { ...x, date, truck: best.h.truck.id, sites: [s.id] }); n++; }
    }
    return n;
  }
  // 便の積み具合と、直したほうがよいこと。現場を何便かに分けたときは、車の積める重さに合わせて荷物を分けるとみなす
  function runCheck(st, r, fc = forecast(st), short = shortages(st)) {
    const truck = byId(st.trucks, r.truck), at = (dayNo(r.date) - dayNo(st.date)) * DAY + r.t, issues = [], add = (k, text, finish) => issues.push({ k, text, finish });
    const res = { truck, kg: 0, area: 0, over: null, done: runDone(st, r), issues };
    if (!truck) { if (!res.done) add('truck', 'トラックを選び直してください'); return res; }
    let kg = 0, vol = 0;
    for (const id of r.sites) {
      const l = loadOf(st, id), rs = runsOf(st, id), part = truck.max / rs.reduce((a, x) => a + (byId(st.trucks, x.truck)?.max || 0), 0);
      kg += l.kg * part; vol += l.vol * part;
      res.over ||= haul(l, truck).over;
    }
    res.weight = kg;
    res.kg = kg / truck.max;
    res.area = vol / (truck.len * truck.wid * truck.hgt * PACK);
    if (res.done) return res;
    if (res.over) add('over', '荷台からはみ出す加工があります');
    if (res.kg > 1 + 1e-9) add('kg', `積める重さを${Math.ceil(kg - truck.max).toLocaleString('ja-JP')}kg超えます`);
    if (res.area > 1 + 1e-9) add('area', '荷台に積みきれない見込みです');
    if (trucksOut(st, r.date, r.truck, r.t, r.back, r.id) >= truck.n) add('clash', `${truck.name}は${truck.n}台なので、ほかの便と時間が重なります`);
    for (const id of r.sites) {
      const s = byId(st.sites, id);
      if (s.shippedAt) continue;
      const x = siteStatus(st, s, fc, short), who = r.sites.length > 1 ? `「${s.name}」は` : '';
      if (x.key === 'material') add('finish', `${who}材料待ちで、終わる時刻が決まりません`);
      else if (x.finish > at - prepOf(st, s)) add('finish', x.finish > at ? `${who}加工が出発に間に合いません` : `${who}出発までに、結束と積み込みの時間（${Math.round(prepOf(st, s) / 60)}分）が足りません`, x.finish);
      if (at > dueAt(st, s)) add('late', `${who}出荷時刻より後の出発です`);
    }
    if (at < st.now) add('gone', '出発の時刻を過ぎています');
    if (hoursOf(st, r.date).off) add('off', '工場が休みの日です');
    return res;
  }

  // ---- 点検・来客などの予定 ----
  // st.events＝{id, title, date, a, b, target}。target＝''（機械は止めない）、'all'（すべての機械）、機械のid
  function setEvent(st, id, ch) {
    const old = id ? byId(st.events, id) : null, e = { target: '', ...old, ...ch, id: id || 'e' + (st.eventSeq + 1) };
    e.title = String(e.title || '').trim().replace(/\s+/g, ' ');
    if (!e.title || e.title.length > 30) throw new Error('予定の内容を30文字以内で入れてください。');
    if (!validDate(e.date) || e.date < st.date) throw new Error('今日以降の日付を選んでください。');
    if (!(e.a >= 0 && e.a < DAY)) throw new Error('始まる時刻を入れてください。');
    if (!(e.b > e.a && e.b < DAY)) throw new Error('終わる時刻は、始まりより後の時刻を入れてください。');
    if (e.target && e.target !== 'all' && !byId(st.machines, e.target)) throw new Error('その機械は登録されていません。');
    if (old) st.events[st.events.indexOf(old)] = e; else { st.eventSeq++; st.events.push(e); }
    return e;
  }
  const removeEvent = (st, id) => { st.events = st.events.filter(e => e.id !== id); };
  // 機械を止める予定を「今日の0時からの秒」で並べる
  const holdsOf = st => (st.events || []).filter(e => e.target).map(e => { const d = (dayNo(e.date) - dayNo(st.date)) * DAY; return { id: e.target, a: d + e.a, b: d + e.b }; });
  const held = (holds, m, t) => holds.some(h => (h.id === 'all' || h.id === m.id) && t >= h.a && t < h.b);

  // ---- 束と絵符 ----
  // job.per＝1束の本数。絵符は束に1枚で、番号は「0007-2」（1束だけなら「0007」）
  const barKg = j => jobWeight(j) / j.count;
  const autoPer = (st, j) => Math.min(j.count, Math.max(1, Math.floor(st.bundleKg / barKg(j) + 1e-9)));
  const bundleCount = j => Math.ceil(j.count / (j.per || j.count));
  function bundles(j) {
    const n = bundleCount(j), of = j.nos ? j.of : n, per = j.per || j.count;
    return Array.from({ length: n }, (_, i) => {
      const count = Math.min(per, j.count - i * per), no = j.nos ? j.nos[i] : i + 1;
      return { j, no, of, count, upto: i * per + count, kg: barKg(j) * count, key: j.id + '-' + no, tag: of > 1 ? `${tagNo(j)}-${no}` : tagNo(j) };
    });
  }
  // 束の分け方を1行で。「20本×2束と、端数12本×1束（0007-1〜0007-3）」。分納で分けた加工は、残っている束の番号だけを並べる
  function bundleTxt(j) {
    const l = bundles(j), z = l.at(-1), n = l.filter(u => u.count === l[0].count).length, c = x => x.toLocaleString('ja-JP');
    const run = l.every((u, i) => u.no === l[0].no + i), tail = l.length < 2 ? '' : run ? `〜${z.tag}` : l.slice(1).map(u => `、${u.tag}`).join('');
    return `${c(l[0].count)}本×${n}束${n < l.length ? `と、端数${c(z.count)}本×1束` : ''}（${l[0].tag}${tail}）`;
  }
  // 絵符のQRコードの頭に付ける文字。ほかの紙のQRコードと見分ける
  const TAG = 'TB-';
  // 読んだ番号を、加工と束の番号に分ける。bundle は束の番号がなければ null。bad＝タバネの絵符の番号ではない理由
  // 番号は4けたで求める。「12」だけのような、ほかの札の数字を絵符と間違えないため
  // 分納で分けた加工は同じ番号を持つので、その束を持つもの、なければ prefer に合うものを選ぶ
  function parseTag(st, no, prefer = () => false) {
    const text = toHalf(String(no)).replace(/\*/g, '').replace(/[‐‑–—−ー－]/g, '-').trim().replace(/^TB-/i, ''), raw = String(no).trim(), m = text.match(/^(\d{4,})(?:-(\d+))?$/);
    const bad = !text || m ? '' : /^\d{1,3}(-\d+)?$/.test(text) ? `絵符の番号は、${text.replace(/^\d+/, x => x.padStart(4, '0'))} のように4けたで入れてください。` : `「${raw.slice(0, 20)}」は、タバネの絵符の番号ではありません。手で入れるなら 0003-1 のように数字とハイフンで、読み取るなら束に付けた絵符を読んでください。`;
    const l = m ? st.jobs.filter(x => +tagNo(x) === +m[1]) : [], bundle = m && m[2] ? +m[2] : null;
    return { text, job: l.find(j => bundle !== null && bundles(j).some(u => u.no === bundle)) || l.find(prefer) || l[0], bundle, bad };
  }
  const loadedAny = (st, j) => Object.keys(byId(st.sites, j.siteId).load).some(k => k.startsWith(j.id + '-'));
  // 1束の重さの上限。印刷した絵符と食い違わないよう、まだ印刷していない加工だけ分け直す
  function setBundleKg(st, kg) {
    if (!Number.isInteger(kg) || kg < 20 || kg > 5000) throw new Error('1束の重さは20〜5,000kgの整数で入れてください。');
    st.bundleKg = kg;
    for (const j of st.jobs) if (j.count && !j.tagged && !j.nos && !loadedAny(st, j) && !byId(st.sites, j.siteId).shippedAt) j.per = autoPer(st, j);
  }
  function setPer(st, jobId, per) {
    const j = byId(st.jobs, jobId);
    if (byId(st.sites, j.siteId).shippedAt || loadedAny(st, j)) throw new Error(`${tagNo(j)}は積み込みを始めているので、束を分け直せません。`);
    if (j.nos) throw new Error(`${tagNo(j)}は分納で分けたので、束を分け直せません。`);
    if (!Number.isInteger(per) || per < 1 || per > j.count) throw new Error(`1束の本数は1〜${j.count}の整数で入れてください。`);
    if (Math.ceil(j.count / per) > 99) throw new Error('99束までにしてください。1束の本数を増やしてください。');
    j.per = per;
    j.tagged = false; // 前に印刷した絵符は使えない
  }

  // ---- 積み込みと出荷 ----
  // site.load＝{'加工id-束の番号': {d, t, trip}}、site.trip＝いま積んでいる便、site.note＝出荷した時の納品書の内容
  function loadState(st, site) {
    const jobs = st.jobs.filter(j => j.siteId === site.id), units = jobs.flatMap(bundles), on = units.filter(u => site.load[u.key]), rest = units.filter(u => !site.load[u.key]);
    const plan = haulFor(st, site), runs = runsOf(st, site.id), run = runs[site.trip - 1] || null, truck = (run && byId(st.trucks, run.truck)) || (plan && plan.truck), max = truck ? truck.max : Infinity;
    // own＝この現場の分、kg＝相乗りの現場の分も合わせた、いまの便の重さ
    const own = on.filter(u => site.load[u.key].trip === site.trip).reduce((a, u) => a + u.kg, 0), kg = run ? runKg(st, run) : own;
    // 空の荷台なら、1束で重さを超えるものも積ませる（知らせるだけ）
    const fits = u => !kg || kg + u.kg <= max;
    return { jobs, units, on, rest, plan, runs, run, truck, own, max, kg, fits, trip: site.trip, full: kg > 0 && rest.some(u => !fits(u)), done: units.length > 0 && !rest.length };
  }
  // 絵符を読んで積む。積んではいけないものは理由を投げる
  // by＝絵符を読まずに積んだときの理由。どの束を人の目だけで確かめたかを、後から追えるように残す
  const HAND = ['絵符が汚れて読めない', '絵符が外れている', '読み取り機が使えない'];
  function loadTag(st, siteId, no, by) {
    if (by !== undefined && !HAND.includes(by)) throw new Error('絵符を読まない理由を選んでください。');
    const site = byId(st.sites, siteId), { text, job: j, bundle, bad } = parseTag(st, no, x => x.siteId === siteId);
    if (site.shippedAt) throw new Error('この現場は出荷が終わっています。');
    if (bad) throw new Error(bad);
    if (!j) throw new Error(`絵符「${text || '（空）'}」は見つかりません。番号を確かめてください。`);
    if (j.siteId !== siteId && loadState(st, site).run?.sites.includes(j.siteId)) throw new Error(`${tagNo(j)}は、同じ便に載せる「${siteName(st, byId(st.sites, j.siteId))}」の加工です。上のボタンで現場を切り替えてから読んでください。`);
    if (j.siteId !== siteId) throw new Error(`積まないでください。${tagNo(j)}は「${siteName(st, byId(st.sites, j.siteId))}」の加工です。`);
    if (!j.count) throw new Error(`積まないでください。${tagNo(j)}は、設計変更で要らなくなった加工です。`);
    const all = bundles(j), of = all[0].of, u = bundle === null ? all[0] : all.find(x => x.no === bundle);
    if (bundle === null && of > 1) throw new Error(`${tagNo(j)}は${of}束あります。${tagNo(j)}-1 のように、束の番号まで入れてください。`);
    if (!u) throw new Error(`${tagNo(j)}は${of}束なので、${bundle}束目はありません。前に印刷した古い絵符かもしれません。`);
    if (site.load[u.key]) throw new Error(`${u.tag}は、もう積んであります。`);
    if (j.steps.at(-1).done < u.upto) throw new Error(`${u.tag}は、まだ加工が終わっていません。`);
    const s = loadState(st, site);
    if (!s.fits(u)) throw new Error(`${u.tag}を積むと${Math.ceil(s.kg + u.kg).toLocaleString('ja-JP')}kgになり、${s.truck.name}に積める${s.max.toLocaleString('ja-JP')}kgを超えます。次の便に積んでください。`);
    site.load[u.key] = { d: st.date, t: st.now, trip: site.trip, ...(by && { by }) };
    return u;
  }
  function unloadTag(st, siteId, key) { delete byId(st.sites, siteId).load[key]; }
  // 次の便へ。いまの便が空なら、前の便に戻る
  function turnTrip(st, siteId) {
    const site = byId(st.sites, siteId), s = loadState(st, site), back = !s.own && site.trip > 1;
    if (!s.kg && site.trip === 1) throw new Error('まだ何も積んでいません。');
    if (!back && s.runs.length && site.trip >= s.runs.length) throw new Error('この現場の便は、これで最後です。「配車」で便を足すと、続きを積めます。');
    site.trip += back ? -1 : 1;
  }
  // 出荷する。納品書の内容は、後で取引先やトラックを変えても動かないように写しておく
  function ship(st, siteId) {
    const site = byId(st.sites, siteId), s = loadState(st, site);
    if (site.shippedAt) throw new Error('この現場は出荷が終わっています。');
    if (!s.jobs.length) throw new Error('この現場には、加工がまだありません。');
    if (!s.done) throw new Error(`積んでいない束が${s.rest.length}束あります：${s.rest.slice(0, 5).map(u => u.tag).join('、')}${s.rest.length > 5 ? 'など' : ''}`);
    const day = st.date.replace(/-/g, ''), nums = st.sites.filter(x => x.note && x.note.no.startsWith(day + '-')).map(x => +x.note.no.split('-')[1]);
    const trips = [...new Set(s.units.map(u => site.load[u.key].trip))].sort((a, b) => a - b);
    // 1束も積まなかった便からは、この現場を外す
    const used = s.runs.filter((_, i) => trips.includes(i + 1)), names = [...new Set(used.map(r => byId(st.trucks, r.truck)?.name))].filter(Boolean);
    for (const r of s.runs) if (!used.includes(r)) r.sites = r.sites.filter(x => x !== siteId);
    st.runs = st.runs.filter(r => r.sites.length);
    // 途中の便が空になっていたら、番号を詰める
    for (const u of s.units) site.load[u.key].trip = trips.indexOf(site.load[u.key].trip) + 1;
    const hand = s.units.filter(u => site.load[u.key].by).map(u => ({ tag: u.tag, by: site.load[u.key].by }));
    site.note = { ...(hand.length && { hand }), no: `${day}-${Math.max(0, ...nums) + 1}`, client: site.client ? partyOf(st, 'clients', site.client) : '', to: contactOf(st, 'clients', site.client), addr: site.addr, tel: site.tel, truck: names.join('、') || byId(st.trucks, site.truck)?.name || '', // 配車も指定もなければ空欄。おすすめの車を、実際に使ったようには書かない
      trips: trips.length, own: { ...st.own }, part: partOf(st, site), rev: revNow(st, groupId(site)) };
    site.cost = siteCost(st, site);
    const price = byId(st.clients, site.client)?.price;
    if (!site.sell && price != null) site.sell = { kind: 'ton', v: price }; // 後で出荷先の単価を変えても動かさない
    site.shippedAt = st.now;
    site.shippedOn = st.date;
    return site;
  }
  // 納品書に載せる明細と合計
  function noteOf(st, site) {
    const jobs = st.jobs.filter(j => j.siteId === site.id), by = {}, rows = new Map();
    // 同じ加工でも、便が違えば行を分ける
    for (const u of jobs.flatMap(bundles)) {
      const trip = site.load[u.key]?.trip || 1, k = trip + '/' + u.j.id, r = rows.get(k) || { j: u.j, trip, count: 0, kg: 0, bundles: 0 };
      r.count += u.count; r.kg += u.kg; r.bundles++;
      rows.set(k, r);
    }
    // 便ごとの行を足すと、その加工の重さ（0.1kg単位）になるようにする
    const sum = {};
    for (const r of [...rows.values()].sort((a, b) => a.trip - b.trip)) { const a = sum[r.j.id] ||= { kg: 0, n: 0 }; a.kg += r.kg; const n = Math.round(a.kg * 10); r.kg = (n - a.n) / 10; a.n = n; }
    for (const j of jobs.filter(j => j.count).sort(byMat)) { const k = `D${j.dia} ${j.g}`; by[k] = ((by[k] || 0) * 10 + kg10(j)) / 10; }
    return { ...(site.note || { no: '', client: site.client ? partyOf(st, 'clients', site.client) : '', to: contactOf(st, 'clients', site.client), addr: site.addr, tel: site.tel, truck: '', trips: 1, own: st.own, rev: revNow(st, groupId(site)) }), rows: [...rows.values()].sort((a, b) => a.trip - b.trip), by, kg: paperKg(jobs) };
  }
  function setOwn(st, ch) {
    for (const k of ['name', 'addr', 'tel', 'bank']) if (k in ch) st.own[k] = String(ch[k]).trim().slice(0, k === 'bank' ? 100 : 60);
    if ('reg' in ch) { // 適格請求書発行事業者の登録番号
      const v = String(ch.reg).normalize('NFKC').toUpperCase().replace(/[\s-]/g, '');
      if (v && !/^T\d{13}$/.test(v)) throw new Error('登録番号は、Tと13けたの数字で入れてください。');
      st.own.reg = v;
    }
  }

  // ---- 取引先（clients＝出荷先、vendors＝仕入れ先） ----
  const SLACK = 2; // 納期の回答に足す余裕（営業日。仮の値）
  const PARTY = { clients: '出荷先', vendors: '仕入れ先' };
  function partyName(st, kind, name, self) {
    name = String(name).trim().replace(/\s+/g, ' ');
    if (!name || name === '未定') throw new Error(PARTY[kind] + 'の名前を入れてください。');
    if (name.length > 30) throw new Error('名前は30文字以内で入れてください。');
    if (st[kind].some(p => p !== self && p.name === name)) throw new Error(`「${name}」はもう登録されています。`);
    return name;
  }
  function addParty(st, kind, name) {
    const p = { id: (kind === 'clients' ? 'k' : 'v') + (st.partySeq + 1), name: partyName(st, kind, name), addr: '', person: '', tel: '', mail: '' };
    if (kind === 'vendors') { p.lead = 1; p.items = []; p.off = [0, 6]; p.hol = true; p.ex = []; p.acc = newAcc(); p.cutFee = false; } else { p.price = null; p.slack = SLACK; }
    Object.assign(p, { close: 31, payM: 1, payD: 31 }); // 締め日と支払条件。仕入れ先では、こちらが払う条件
    st.partySeq++;
    st[kind].push(p);
    return p;
  }
  function setParty(st, kind, id, ch) {
    const p = byId(st[kind], id);
    if ('name' in ch) p.name = partyName(st, kind, ch.name, p);
    for (const [k, n] of [['addr', 60], ['person', 30], ['tel', 30]]) if (k in ch) p[k] = String(ch[k]).trim().slice(0, n);
    if ('mail' in ch) {
      const v = String(ch.mail).normalize('NFKC').trim();
      if (v && (v.length > 80 || !/^[^\s@<>"]+@[^\s@<>"]+\.[^\s@<>"]+$/.test(v))) throw new Error('メールアドレスの形が違います。例：name@example.com');
      p.mail = v;
    }
    if ('price' in ch) {
      if (ch.price !== null && !okYen(ch.price, 9999999)) throw new Error('売値は、1tあたりの円を1〜9,999,999の整数で入れてください。');
      p.price = ch.price;
    }
    if ('close' in ch || 'payM' in ch || 'payD' in ch) {
      const { close, payM, payD } = { ...p, ...ch };
      if (![close, payD].every(x => PAY_DAYS.includes(x)) || !PAY_M[payM]) throw new Error('締め日と支払日を選んでください。');
      if (payM === 0 && payD <= close) throw new Error('当月払いのときは、支払日を締め日より後にしてください。');
      Object.assign(p, { close, payM, payD });
    }
    if ('lead' in ch) {
      if (!Number.isInteger(ch.lead) || ch.lead < 0 || ch.lead > 60) throw new Error('入荷までの日数は、0〜60の整数で入れてください。');
      p.lead = ch.lead;
    }
    if ('slack' in ch) {
      if (!Number.isInteger(ch.slack) || ch.slack < 0 || ch.slack > 30) throw new Error('納期の余裕は、0〜30の整数で入れてください。');
      p.slack = ch.slack;
    }
    if ('cutFee' in ch) p.cutFee = !!ch.cutFee;
    if ('off' in ch) p.off = weekOk(ch.off);
    if ('hol' in ch) p.hol = !!ch.hol;
    if ('ex' in ch) p.ex = ch.ex.filter(okDate);
  }
  function removeParty(st, kind, id) {
    const p = byId(st[kind], id);
    if (kind === 'clients' && st.sites.some(s => s.client === id)) throw new Error(`「${p.name}」の現場があるので削除できません。`);
    if (kind === 'clients' && unpaid(st).some(b => b.client === id)) throw new Error(`「${p.name}」からの入金待ちがあるので削除できません。`);
    if (kind === 'clients' && st.quotes.some(q => q.client === id && q.state === 'open')) throw new Error(`「${p.name}」への見積が返事待ちなので削除できません。`);
    if (kind === 'vendors' && st.orders.some(o => o.vendor === id)) throw new Error(`「${p.name}」に発注中の材料があるので削除できません。`);
    if (kind === 'vendors' && (billable(st, id).length || waiting(st).some(x => x.vendor === id))) throw new Error(`「${p.name}」への支払いが残っているので削除できません。`);
    st[kind] = st[kind].filter(x => x !== p);
    if (kind === 'vendors') for (const x of st.lots) if (x.noPay && x.vid === id) x.vid = ''; // 支払いの対象に戻したら、仕入れ先を決め直す
    for (const d in st.buy) if (st.buy[d] === id) delete st.buy[d];
  }
  // 名前から出荷先のidを引く。なければ登録する。空なら未定
  function clientFor(st, name) {
    name = String(name || '').trim().replace(/\s+/g, ' ');
    return !name || name === '未定' ? '' : (st.clients.find(p => p.name === name) || addParty(st, 'clients', name)).id;
  }
  // 書類の宛名に写す住所と担当者
  const contactOf = (st, kind, id) => { const p = byId(st[kind], id); return { addr: p?.addr || '', person: p?.person || '' }; };
  const partyOf = (st, kind, id) => (byId(st[kind], id) || { name: '未定' }).name;
  // ---- 仕入れ先が扱う材料と単価（price＝1tあたりの円。未定は null） ----
  const itemOf = (v, dia, len, g) => v.items.find(x => x.dia === dia && x.len === len && x.g === g);
  const barYen = (dia, len, price) => price == null ? null : Math.round(WEIGHT[dia] * len / 1000 * price / 1000);
  // 材料1行の金額。仕入れ先の請求書と合うよう、重さ×単価を1回だけ丸める（1本ずつ丸めてから本数を掛けない）
  const orderYen = o => o.price == null ? null : Math.round(WEIGHT[o.dia] * o.len * o.qty / 1000 * o.price / 1000);
  function checkPrice(price) {
    if (price !== null && !(Number.isInteger(price) && price > 0 && price < 1e7)) throw new Error('単価は、1tあたりの円を1〜9,999,999の整数で入れてください。');
  }
  function addItem(st, id, dia, len, price = null, g = stdG(dia)) {
    const v = byId(st.vendors, id);
    if (!DIAS.includes(dia) || !Number.isInteger(len) || len < 1000 || len > 12000 || !GRADES.includes(g)) throw new Error('太さと長さ、鋼種を選んでください。');
    checkPrice(price);
    if (itemOf(v, dia, len, g)) throw new Error(`${matName({ dia, len, g })}は、もう登録されています。`);
    v.items.push({ dia, len, g, price });
    v.items.sort(byMat);
  }
  // 単価を変えても、もう発注した分の金額は変わらない
  function setPrice(st, id, dia, len, price, g = stdG(dia)) {
    checkPrice(price);
    itemOf(byId(st.vendors, id), dia, len, g).price = price;
  }
  function removeItem(st, id, dia, len, g = stdG(dia)) {
    const v = byId(st.vendors, id);
    v.items = v.items.filter(x => x.dia !== dia || x.len !== len || x.g !== g);
    const k = matKey(dia, len, g);
    if (st.buy[k] === id) delete st.buy[k];
  }
  // その材料を扱う仕入れ先。安い順、単価が未定なら後ろ
  const offers = (st, dia, len, g = stdG(dia)) => st.vendors.filter(v => itemOf(v, dia, len, g)).map(v => ({ id: v.id, name: v.name, price: itemOf(v, dia, len, g).price }))
    .sort((a, b) => (a.price ?? Infinity) === (b.price ?? Infinity) ? 0 : (a.price ?? Infinity) - (b.price ?? Infinity));
  // 人が選んだ仕入れ先があればそこ、なければ一番安いところ
  function offerFor(st, dia, len, g = stdG(dia)) {
    const l = offers(st, dia, len, g);
    return byId(l, st.buy[matKey(dia, len, g)]) || l[0] || { id: '', name: '未定', price: null };
  }
  // その材料の仕入れ先のid。同じ長さがなければ、同じ太さと鋼種を扱う所。なければ空
  const vendorFor = (st, x) => offerFor(st, x.dia, x.len, x.g).id || st.vendors.find(v => v.items.some(y => y.dia === x.dia && y.g === x.g))?.id || '';
  function setBuy(st, dia, len, id, g = stdG(dia)) { st.buy[matKey(dia, len, g)] = id; }
  // 今日発注したときの入荷日。工場が全員休みの日なら、次に開く日にする
  function arrivalDate(st, vendor) {
    const v = byId(st.vendors, vendor);
    if (!v) return null;
    // 日数は仕入れ先の営業日で数える。入荷日は、仕入れ先も工場も開いている日
    const shut = d => v.off.includes(dowOf(d)) || v.ex.includes(d) || (v.hol && !!holiday(d));
    let d = st.date;
    for (let i = 0, n = v.lead; n > 0 && i < 400; i++) { d = addDays(d, 1); if (!shut(d)) n--; }
    for (let i = 0; i < 60 && (shut(d) || hoursOf(st, d).off); i++) d = addDays(d, 1);
    return d;
  }
  function setArrival(st, id, date) {
    if (date !== null && (!validDate(date) || date < byId(st.orders, id).d)) throw new Error('入荷予定日は、発注した日より後の日付を入れてください。');
    byId(st.orders, id).due = date;
  }

  const tagNo = job => (job.root || job.id).slice(1).padStart(4, '0');

  function advance(st, sec) {
    for (let t = 0; t < sec && st.now < st.hours.close; t += DT) tick(st);
  }

  // このまま進んだときの完了時刻（今日の0時からの秒。明日なら24時間以上）。
  // 止まっている機械は今すぐ動き出すとみなし、終業で終わって、翌日の始業から続ける
  // segs に配列を渡すと、機械ごとの加工の予定 {m, id, t0, t1} も入れる
  // slow は、飛ばさずに1刻みずつ計算する（結果が同じかをテストで照合するため）
  // sets に配列を渡すと、これから始める段取り {m, id, k, sec, mix} を始める順に入れる
  function forecast(st, segs, slow, sets) {
    const live = st.jobs.filter(j => !jobDone(j)), ids = new Set(live.map(j => j.id));
    const c = structuredClone({
      ...st, plan: true, holds: holdsOf(st), runs: null, events: null, att: null, effort: null, trace: null, bills: null, quotes: null, replies: null, revs: null, jobs: live, moves: null, records: null, errors: null, days: null, lots: null,
      machines: st.machines.map(m => ({ ...m, log: null, stop: null, queue: m.queue.filter(id => ids.has(id)) })),
    });
    if (sets) c.sets = sets;
    const end = st.now + 60 * DAY;
    if (!slow) Object.assign(c, { ix: new Map(c.jobs.map(j => [j.id, j])), lack: new Map(), gain: {} });
    let left = c.jobs.length; // まだ終わっていない加工の数
    while (c.now < end && (slow ? c.jobs.some(j => !jobDone(j)) : left > 0)) {
      if (c.now % DAY >= c.hours.close) {
        // 次に働く日の始業へ。勤怠で全員休みの日はとばす
        let n = Math.floor(c.now / DAY) + 1;
        while (n < 60 && hoursOf(st, addDays(st.date, n)).off) n++;
        c.hours = hoursOf(st, addDays(st.date, n));
        c.now = n * DAY + c.hours.open;
      }
      const cur = c.machines.map(m => m.cur), t = c.now;
      tick(c);
      if (segs) c.machines.forEach((m, i) => {
        if (m.status !== 'run' && m.status !== 'setup') return;
        const id = cur[i] || m.cur, last = segs.findLast(x => x.m === m.id);
        if (last && last.id === id && last.t1 === t) last.t1 = c.now; else segs.push({ m: m.id, id, t0: t, t1: c.now });
      });
      if (c.machines.every(m => !m.cur && (m.status === 'material' || m.status === 'idle' || m.status === 'wait'))) break;
      if (slow) continue;
      const fin = cur.filter((id, i) => id && !c.machines[i].cur);
      if (fin.length) left = c.jobs.reduce((n, j) => n + !jobDone(j), 0);
      else if (coast(c, t, end) && segs) c.machines.forEach(m => { if (m.status === 'run' || m.status === 'setup') segs.findLast(x => x.m === m.id).t1 = c.now; });
    }
    const at = new Map(c.jobs.map(j => [j.id, jobDone(j) ? j.doneAt : null]));
    // 終わっている加工は、今日ならその時刻、前の日までなら0
    return Object.fromEntries(st.jobs.map(j => [j.id, at.has(j.id) ? at.get(j.id) : j.doneOn === st.date ? j.doneAt : 0]));
  }

  // 見込みの計算だけで使う。t の刻みと同じ様子が続く間、まとめて進める。
  // どれかの加工が終わる刻みと、昼休み・予定・終業の境目の手前で止まり、そこは tick() に任せる
  function coast(c, t, end) {
    const d0 = Math.floor(t / DAY) * DAY, from = c.now;
    const lim = Math.min(end, ...[...c.hours.lunch, c.hours.close].map(x => d0 + x).concat(c.holds.flatMap(h => [h.a, h.b])).filter(x => x > t));
    const on = c.machines.filter(m => m.cur && (m.status === 'run' || m.status === 'setup')).map(m => { const j = jobOf(c, m.cur); return { m, j, s: stepOf(j, m), k: shareOf(c, m), d: DT / (secOf(c, m, j) * shareOf(c, m)) }; });
    while (c.now < lim) {
      // 割り算でまとめず1刻みずつ足すのは、小数の端数まで tick() と同じにするため
      if (on.some(x => x.m.setupLeft <= 0 && Math.floor(x.s.prog + x.d + 1e-9) >= capOf(x.j, x.s))) break;
      for (const x of on) if (x.m.setupLeft > 0) x.m.setupLeft -= DT / x.k; else x.s.prog += x.d;
      c.now += DT;
    }
    for (const x of on) x.s.done = Math.max(x.s.done, Math.min(capOf(x.j, x.s), Math.floor(x.s.prog + 1e-9)));
    return c.now > from;
  }

  // 機械ごとの1日の時間（秒）。昼休みは合計に入れない
  function dayWork(st) {
    return Object.fromEntries(st.machines.map(m => {
      const sum = f => m.log.filter(l => f(l.s)).reduce((a, l) => a + l.t1 - l.t0, 0);
      return [m.id, { run: sum(s => s === 'run'), setup: sum(s => s === 'setup'), material: sum(s => s === 'material'), wait: sum(s => s === 'wait'), check: sum(s => s === 'check'), pause: sum(s => s === 'pause'), total: sum(s => s !== 'rest' && s !== 'gap') }];
    }));
  }

  // ---- 止まった理由の分析 ----
  // 機械の問題。これ以外の停止（寸法の確認・点検・材料切れ）は、機械が悪いわけではない
  const TROUBLE = ['材料の絡み', '部品の交換', '機械のエラー', '非常停止', 'モーター過負荷', '油圧低下', '機械の異常'], FEW = 5; // FEW＝これより少ない回数は「目安」
  const isTrouble = r => TROUBLE.includes(r) || /^異常 /.test(r);
  // from 日から今日まで。stops＝止めた理由ごとの時間（長い順。合計は「日ごとの実績」の止まった時間と同じで、手作業の工程も入る）
  // waits＝段取りと待ち（手作業の工程は入れない）、mach＝機械ごとの平均故障間隔と平均復旧時間
  // 停止のうち、昼休みと重なった秒
  const inRest = (st, e) => { const [a, b] = hoursOf(st, e.d).lunch; return Math.max(0, Math.min(e.t1, b) - Math.max(e.t0, a)); };
  // from からの停止の記録。いま止まっている分も入れる
  const stopsOf = (st, m, from) => [...st.errors.filter(e => e.machineId === m.id && e.d >= from), ...(m.stop ? [{ d: st.date, reason: m.stop.reason, t0: m.stop.since, t1: st.now, cont: m.stop.cont, open: true }] : [])];
  const OEE_MIN = 2 * 3600; // 仕事があった時間がこれより短ければ「目安」（仮）
  // 設備総合効率。load＝仕事があった時間（空き・昼休み・予定した停止は外す）、time×perf×good＝all
  function oee(st, from) {
    const days = [...st.days.filter(d => d.date >= from).map(d => d.work), dayWork(st)], bad = defectSum(st, from, x => x.at !== 'site').mid; // 現場の不良は、作った日の働きなので入れない
    return st.machines.filter(m => m.kind !== 'hand').map(m => {
      const w = k => days.reduce((a, d) => a + (d[m.id]?.[k] || 0), 0), l = stopsOf(st, m, from), net = f => l.filter(f).reduce((a, e) => a + e.t1 - e.t0 - inRest(st, e), 0);
      const run = w('run'), parts = [['加工', run, 'run'], ['段取り', w('setup'), 'setup'], ['初品の確認待ち', w('check'), 'setup'], ['材料待ち', w('material'), 'material'], ['前の工程待ち', w('wait'), 'material'], ['機械の問題', net(e => isTrouble(e.reason)), 'stop'], ['そのほかの停止', net(e => !isTrouble(e.reason)), 'stop'], ['加工の途中で運転OFF', w('pause'), 'stop']].map(([k, sec, c]) => ({ k, sec, c })).filter(x => x.sec > 0);
      const load = parts.reduce((a, x) => a + x.sec, 0), idle = Math.max(0, w('total') - load - l.reduce((a, e) => a + inRest(st, e), 0));
      const p = st.effort.filter(r => r.machineId === m.id && r.d >= from && r.run), sec = p.reduce((a, r) => a + r.run, 0), n = st.records.reduce((a, r) => a + (r.machineId === m.id && r.d >= from ? r.n : 0), 0), d = bad.find(x => x.k === m.id);
      const time = load ? run / load : null, perf = sec ? p.reduce((a, r) => a + (r.make || 0), 0) / sec : null, good = d?.made ? Math.max(0, 1 - d.n / d.made) : n ? 1 : null;
      const all = !load ? null : !run ? 0 : perf === null || good === null ? null : time * Math.min(1, perf) * good;
      // 一番の損＝掛け算を一番下げているもの
      const worst = [['time', time], ['perf', perf === null ? null : Math.min(1, perf)], ['good', good]].filter(x => x[1] !== null && x[1] < 0.995).sort((a, b) => a[1] - b[1])[0]?.[0] || '';
      return { id: m.id, load, idle, run, parts, time, perf, good, all, worst, few: load < OEE_MIN };
    }).filter(x => x.load || x.idle || !byId(st.machines, x.id).gone);
  }
  function stopSum(st, from) {
    const M = st.machines.filter(m => m.kind !== 'hand'), eps = [], days = [...st.days.filter(d => d.date >= from).map(d => d.work), dayWork(st)];
    for (const m of st.machines) {
      const l = stopsOf(st, m, from);
      let ep = null;
      for (const e of l) {
        if (!e.cont || !ep) eps.push(ep = { id: m.id, k: e.reason, sec: 0, fix: 0, bad: m.kind !== 'hand' && isTrouble(e.reason) });
        ep.open = !!e.open; // まだ直っていない
        ep.sec += e.t1 - e.t0;
        ep.fix += e.t1 - e.t0 - inRest(st, e); // 昼休みを引いた時間
      }
    }
    const row = (k, l, cnt) => {
      const by = [...Map.groupBy(l, x => x.id)].map(([id, v]) => ({ id, sec: v.reduce((a, x) => a + x.sec, 0), n: cnt ? v.length : null })).sort((a, b) => b.sec - a.sec);
      return { k, bad: cnt && l.some(x => x.bad), sec: by.reduce((a, x) => a + x.sec, 0), n: cnt ? l.length : null, by };
    };
    const part = (m, s) => days.reduce((a, w) => a + (w[m.id]?.[s] || 0), 0);
    const order = l => l.filter(x => x.sec > 0).sort((a, b) => b.sec - a.sec), sum = l => l.reduce((a, x) => a + x.sec, 0);
    const stops = order([...Map.groupBy(eps, x => x.k)].map(([k, l]) => row(k, l, true)));
    const waits = order([['setup', '段取り'], ['check', '初品の確認待ち'], ['material', '材料待ち'], ['wait', '前の工程待ち'], ['pause', '加工の途中で運転OFF']].map(([s, k]) => row(k, M.map(m => ({ id: m.id, sec: part(m, s) })).filter(x => x.sec), false)));
    const mach = M.map(m => {
      const l = eps.filter(x => x.id === m.id && x.bad), fixed = l.filter(x => !x.open), run = part(m, 'run');
      return { id: m.id, run, n: l.length, few: l.length < FEW, open: !!m.stop, mtbf: l.length && run ? run / l.length : null, mttr: fixed.length ? fixed.reduce((a, x) => a + x.fix, 0) / fixed.length : null };
    }).filter(x => x.run || x.n || !byId(M, x.id).gone);
    return { stops, waits, mach, sec: sum(stops), bad: sum(eps.filter(x => x.bad)), wait: sum(waits) };
  }

  // 1日を締めて、次の日の始業にする。加工・在庫・発注は持ち越す
  function nextDay(st, date = addDays(st.date, 1)) {
    if (!validDate(date) || date <= st.date) throw new Error('今の日付より後の日を選んでください。');
    st.days.push({ date: st.date, end: st.now, work: dayWork(st) });
    const open = hoursOf(st, date).open;
    for (const m of st.machines) {
      // 止まったままの機械は、今日の停止をここで区切り、翌朝から続ける
      if (m.stop) {
        if (st.now > m.stop.since) { stopRec(st, m); m.stop.cont = true; }
        m.stop.since = open;
      }
      if (m.chkAt != null) m.chkAt = open;
      m.log = [];
      m.queue = m.queue.filter(id => !jobDone(byId(st.jobs, id)));
    }
    // 出荷できなかった便は、次の日へ持ち越す
    for (const r of st.runs) if (r.date < date && !runDone(st, r)) r.date = date;
    st.events = st.events.filter(e => e.date >= date);
    st.trace = st.trace.filter(x => x.d >= addDays(date, -60)); // 週の表は60日前まで
    st.date = date;
    syncHours(st);
    st.now = open;
  }

  // まだ出庫していない加工に材料を割り当て、使う予定(use)と足りない分(short)を出す
  function planPending(st) {
    const stock = structuredClone(st.stock), short = [], use = {}, plans = {};
    for (const j of st.jobs) {
      if (j.issued && !j.more) continue;
      const p = plans[j.id] = planBars(j.len, j.issued ? j.more : j.count, stock, j.dia, st.keep, j.g);
      if (p.missing) {
        // 普段置いている定尺で取れるならそれを、なければ全定尺から選ぶ
        const usual = st.stock.filter(s => !s.off && s.dia === j.dia && s.g === j.g && s.len >= j.len).map(s => ({ ...s, qty: Infinity }));
        const best = planBars(j.len, p.missing, usual.length ? usual : null, j.dia, KEEP, j.g).uses[0];
        short.push({ jobId: j.id, siteId: j.siteId, dia: j.dia, g: j.g, len: best.len, bars: best.bars });
      }
      // 足りない加工の分も、いまある材料は先に押さえておく
      for (const u of p.uses) {
        stock.find(s => s.dia === j.dia && s.g === j.g && s.len === u.len).qty -= u.bars;
        const k = matKey(j.dia, u.len, j.g);
        use[k] = (use[k] || 0) + u.bars;
      }
    }
    plans.sets = changes(st);
    return { short, use, plans };
  }
  const shortages = st => planPending(st).short;
  // 足りない材料に、発注中の分を出荷の早い順に割り当てる。got＝発注中でまかなえる本数、left＝まだ発注していない本数、due＝その分がそろう日
  function supply(st, short = shortages(st)) {
    const pool = {}, at = x => dueAt(st, byId(st.sites, x.siteId));
    for (const o of [...st.orders].sort((a, b) => ((a.due || '9') < (b.due || '9') ? -1 : 1))) (pool[matKey(o.dia, o.len, o.g)] ||= []).push({ qty: o.qty, due: o.due });
    return [...short].sort((a, b) => at(a) - at(b)).map(x => {
      let left = x.bars, due = null, known = true;
      for (const o of pool[matKey(x.dia, x.len, x.g)] || []) {
        const n = Math.min(left, o.qty);
        if (!n) continue;
        o.qty -= n; left -= n;
        if (o.due) due = o.due; else known = false;
      }
      return { ...x, got: x.bars - left, left, due: known ? due : null };
    });
  }
  // その機械が次に始められる加工。なければ、待ち順で一番先の加工と、始められない理由
  function nextUp(st, id) {
    const m = byId(st.machines, id);
    let first = null, parts = null;
    for (const x of m.queue) {
      const job = byId(st.jobs, x), i = job.steps.findIndex(s => s.machineId === id);
      if (job.steps[i].done >= job.count) continue;
      const k = job.steps.findIndex(s => s.done < job.count);
      let why = '', mat;
      if (!job.issued && job.day && job.day > st.date) why = 'later';
      else if ((!job.issued || (i === 0 && job.more && capOf(job, job.steps[0]) <= job.steps[0].done)) && planBars(job.len, job.issued ? job.more : job.count, st.stock, job.dia, st.keep, job.g).missing) { why = 'material'; mat = (parts ||= supply(st)).find(y => y.jobId === x); }
      else if (k < i) why = 'wait';
      if (!why) return { job, why };
      first ||= { job, why, mat, on: job.steps[k].machineId };
    }
    return first;
  }

  // 発注点と置き場の初期値 [径, 長さ, 発注点, 置き場]
  const STD = [[10, 6000, 200, 'A-1'], [10, 8000, 50, 'A-1'], [13, 6000, 100, 'A-2'], [13, 7000, 100, 'A-2'], [13, 11000, 60, 'A-3'], [16, 7000, 80, 'B-1'], [16, 12000, 30, 'B-1'], [19, 5500, 30, 'B-2'], [22, 9000, 20, 'C-1'], [25, 6000, 50, 'C-2']];
  // 在庫管理を足す前に保存したデータを今の形にそろえる
  function upgrade(st) {
    st.orders ||= [];
    // 鋼種を足す前のデータは、太さごとのふだんの鋼種だったとみなす（切断長は変わらない）。過去の入出庫と発注書は書き換えない
    for (const x of [...st.stock, ...st.orders, ...st.jobs]) x.g ??= stdG(x.dia);
    st.partySeq ??= 0;
    st.clients ||= [];   // 出荷先 {id, name, addr, person（担当者）, tel, mail}
    st.vendors ||= [];   // 仕入れ先 {id, name, addr, person, tel, mail, lead（入荷までの日数）}
    st.buy ||= {};       // {'太さ-長さ-鋼種': 仕入れ先のid}。複数の仕入れ先が扱う材料で、人が選んだもの
    // 太さごとに仕入れ先を決めていた頃のデータは、扱う材料（単価は未定）に置きかえる
    for (const v of st.vendors) v.items ||= st.stock.filter(s => !s.off && st.buy[s.dia] === v.id).map(s => ({ dia: s.dia, len: s.len, price: null })).sort((a, b) => a.dia - b.dia || a.len - b.len);
    for (const p of [...st.clients, ...st.vendors]) for (const k of ['addr', 'person', 'tel', 'mail']) p[k] ??= '';
    for (const v of st.vendors) { v.off ??= []; v.hol ??= false; v.ex ??= []; for (const x of v.items) x.g ??= stdG(x.dia); }
    st.cal ??= { week: [], hol: false, ex: {} }; // 工場の休み。week＝毎週休む曜日、hol＝祝日も休む、ex＝{日付: true＝休み／false＝働く}
    st.multi ??= 1.5;  // 1人で2台を動かすとき、時間が何倍になるか（仮の値）
    st.prepPer ??= 0; // 1束ごとに足す準備の時間（秒）。前からのデータは、これまでと同じくどの現場も同じ時間
    st.prep ??= 1800;  // 出荷の前の、結束と積み込みの時間（秒。仮の値）
    for (const o of [st.buy, st.ask || {}]) for (const k in o) {
      const p = k.split('-');
      if (p.length === 2) o[matKey(+p[0], +p[1])] ??= o[k];
      if (p.length < 3) delete o[k];
    }
    for (const o of st.orders) { o.vendor ??= ''; o.due ??= null; o.price ??= null; }
    for (const s of st.sites) { s.client ??= ''; s.truck ??= ''; s.load ??= {}; s.trip ??= 1; s.note ??= null; s.sell ??= null; s.addr ??= ''; s.tel ??= ''; }
    for (const p of [...st.clients, ...st.vendors]) { p.close ??= 31; p.payM ??= 1; p.payD ??= 31; } // 締め日と支払条件。前からのデータは月末締め、翌月末払い
    for (const p of st.clients) p.price ??= null; // 売値（1tあたりの円） // truck が空ならおまかせ
    // 初期値は、公開されている平ボディの寸法の目安から決めた仮の値
    st.trucks ??= [['2t車', 2000, 3100, 1650, 380], ['4t車', 4000, 6200, 2130, 380], ['10t車', 10000, 9600, 2350, 400]].map(([name, max, len, wid, hgt], i) => ({ id: 't' + (i + 1), name, max, len, wid, hgt }));
    for (const t of st.trucks) { t.n ??= 1; if (t.fare === undefined) t.fare = t.max >= 8000 ? 30000 : t.max >= 3500 ? 15000 : 10000; } // 1便あたりの円（仮の値）
    st.truckSeq ??= st.trucks.length;
    st.runs ||= [];
    st.runSeq ??= 0;
    st.events ||= [];
    st.eventSeq ??= 0;
    st.own ||= { name: '', addr: '', tel: '' }; // 自社（書類に印刷する）
    st.own.reg ??= ''; st.own.bank ??= ''; // 登録番号と振込先（請求書）
    st.bills ||= [];
    st.revs ||= []; // 設計変更の記録
    for (const r of st.revs) if (!byId(st.sites, r.site)) r.site = st.sites.find(s => groupId(s) === r.group)?.id ?? r.site; // 前の版で、無くなった回を指したままの記録を直す
    st.replies ||= []; for (const r of st.replies) r.agree ??= []; st.replyOk ||= {}; // 納期回答書と、「この日で出してよい」の確認
    for (const c of st.clients) c.slack ??= SLACK;
    for (const b of st.bills) { b.pays ??= []; for (const x of b.pays) { x.cut ??= 0; x.why ??= ''; } }
    for (const v of st.vendors) { v.acc ??= newAcc(); v.cutFee ??= false; } // 振込先の口座、振込手数料を引いて払うか
    st.payer ??= { ...newAcc(), code: '' }; st.payer.fee ??= 660; // fee＝振込手数料（円、仮の値）
    // 自社の振り込み元
    st.dues ||= []; st.sends ||= [];
    st.quotes ||= [];
    for (const q of st.quotes) q.extras ||= []; // 運賃・値引きなどの行。前の見積には無い
    st.bundleKg ??= 500; // 1束の重さの上限（仮の値）
    // 加工1件に絵符1枚だった頃のデータ。終わった加工と積んだ加工は1束のまま残す
    for (const j of st.jobs) {
      const site = byId(st.sites, j.siteId), old = site?.load?.[j.id];
      if (old) { site.load[j.id + '-1'] = old; delete site.load[j.id]; }
      j.per ??= old || jobDone(j) || site?.shippedAt ? j.count : autoPer(st, j);
      j.tagged ??= false;
      j.day ??= ''; j.fixed ??= false; j.via ??= '';
    }
    st.keep ??= KEEP;
    // 端材の動きに印がなかった頃の記録。内容の文から決める。前の「端材を捨てる」は、過去のくずが後から増えないよう、出し入れのままにする
    if (st.offDays === undefined) for (const m of st.moves || []) if (m.d && st.stock.some(s => s.off && s.dia === m.dia && s.len === m.len && s.g === (m.g || stdG(m.dia)))) {
      m.off = true;
      const k = /^(端材（|不良を短く切った端材)/.test(m.why) ? 'back' : m.qty < 0 && (/^不良の作り直し/.test(m.why) || st.jobs.some(j => j.part === m.why)) ? 'use' : '';
      if (k) m.k = k;
    }
    st.offDays ??= 30; // 使われないまま、これだけたった端材を目立たせる（日。仮の値）
    st.sid ??= 1 + Math.floor(Math.random() * 65535); // PLCに「どの保存データの続きか」を伝える番号
    st.days ||= [];
    st.start ??= st.days[0]?.date || st.date; // 見本を始めた日。rewind で戻る先
    st.proc ||= { auto: { I: 0, L: 16, U: 16, H: 16 } }; // 形ごとに、D何まで切曲機で加工するか（0なら使わない）
    for (const k of Object.keys(SHAPES)) st.proc.auto[k] ??= 16; // 後から増えた形
    st.handSeq ??= 0;
    st.machSeq ??= 0;
    for (const m of st.machines) if (m.kind !== 'hand') m.maker ??= { a2: 'キーエンス', c1: 'オムロン' }[m.id] || '三菱'; // 機械を動かすPLCのメーカー
    st.base ||= { open: OPEN, close: 22 * 3600, lunch: [...LUNCH] }; // 働く時間を変えられなかった頃のデータは、22時まで
    st.base.extra ??= 7200; // 残業の上限（秒。仮の値）
    st.hours ||= { open: st.base.open, close: st.base.close, lunch: [...st.base.lunch] };
    st.att ||= {};       // 勤怠 {日付: {担当者: {shift, punch}}}
    st.skill ||= {};     // {担当者: {工程: {can, k}}}
    st.effort ||= [];
    st.trace ||= [];
    st.icsId ??= Math.random().toString(36).slice(2, 10); // カレンダーで、同じ予定だと分かるようにする印
    st.staff ||= {};     // 担当者 → 勤怠の従業員番号
    st.useAtt ??= true;  // 働く時間を勤怠に合わせる
    st.over ??= null;    // 今日だけの終業 {date, close}
    for (const m of st.machines) { m.setup ??= SETUP; m.setShape ??= Math.min(m.setup, 180); m.setSame ??= Math.min(m.setup, 60); m.last ??= null; m.on ??= true; if (m.rate === undefined) m.rate = { auto: 6000, cut: 4000, bend: 4000 }[m.kind] ?? null; } // rate＝機械と人を合わせた1時間あたりの円（仮の値）
    for (const s of st.sites) { s.date ??= st.date; if (s.shippedAt) s.shippedOn ??= st.date; }
    for (const x of [...st.records, ...st.errors]) x.d ??= st.date;
    for (const j of st.jobs) { if (j.doneAt) j.doneOn ??= st.date; if (j.issued) j.issuedOn ??= j.doneOn || st.date; }
    st.places ||= [];
    st.defects ||= [];
    st.defSeq ??= 0;
    st.first ||= { on: false, auto: true }; // 初品の確認。初めは使わない
    st.lots ||= [];
    st.lotSeq ??= 0;
    // 支払いを扱う前の入荷。仕入れ先の名前からつなぎ、つなげないものは空にして、支払いの画面で決めてもらう
    for (const x of st.lots) if (!x.off) { if (x.vid === undefined) { x.vid = st.vendors.find(v => v.name === x.vendor)?.id || ''; x.old = true; } /* old＝もう払ったかどうか、記録では分からない */ x.price ??= null; if (x.noPay === true) delete x.noPay; } // 理由の無い「支払わない」は、決め直してもらう
    for (const s of st.stock) {
      const d = s.g === stdG(s.dia) && STD.find(x => x[0] === s.dia && x[1] === s.len);
      s.min ??= d ? d[2] : 0;
      // 文字だけだった置き場を、登録した置き場に置きかえる
      if (!s.at) {
        const name = s.place ?? (d ? d[3] : '');
        s.home = name ? (st.places.find(p => p.name === name) || addPlace(st, name)).id : '';
        s.at = s.qty ? { [s.home]: s.qty } : {};
        delete s.place;
      }
    }
    st.offHome ??= (st.places.find(p => p.name === 'D-1') || { id: '' }).id;
    return st;
  }
  function lineOf(st, dia, len, g = stdG(dia)) {
    let s = st.stock.find(x => x.dia === dia && x.len === len && x.g === g);
    if (!s) st.stock.push(s = { dia, len, g, qty: 0, min: 0, at: {}, home: '' });
    return s;
  }

  // 発注点。残りがこれを下回ると、発注の候補に出る
  function setMin(st, dia, len, n, g = stdG(dia)) {
    if (!Number.isInteger(n) || n < 0 || n > 99999) throw new Error('発注点は0〜99,999の整数で入れてください。');
    const s = lineOf(st, dia, len, g);
    if (n && s.off) throw new Error('端材には発注点を付けられません。');
    s.min = n;
  }

  // 在庫表。free=使う予定を引いた残り、need=これから発注する本数
  function stockRows(st) {
    const { short, use } = planPending(st), keys = new Map();
    for (const x of [...st.stock, ...st.orders, ...short]) keys.set(matKey(x.dia, x.len, x.g), [x.dia, x.len, x.g]);
    const sum = (list, d, l, g, k) => list.filter(x => x.dia === d && x.len === l && x.g === g).reduce((a, x) => a + x[k], 0);
    return [...keys].map(([k, [dia, len, g]]) => {
      const s = st.stock.find(x => x.dia === dia && x.len === len && x.g === g) || { qty: 0, min: 0, at: {}, home: '' };
      const used = use[k] || 0, free = s.qty - used, miss = sum(short, dia, len, g, 'bars'), ordered = sum(st.orders, dia, len, g, 'qty');
      return { dia, len, g, qty: s.qty, min: s.min, at: Object.keys(s.at).map(id => ({ id, name: placeName(st, id), qty: s.at[id] })).sort((a, b) => b.qty - a.qty), home: s.home, off: !!s.off, use: used, free, short: miss, fill: Math.max(0, s.min - free), ordered, need: Math.max(0, miss + Math.max(0, s.min - free) - ordered) };
    }).filter(r => !r.off || r.qty > 0).sort(byMat);
  }

  // 人が決めた発注の本数（多めに頼むときなど）。なければ、必要な本数
  const askQty = (st, r) => (st.ask || {})[matKey(r.dia, r.len, r.g)] ?? r.need;
  function setAsk(st, dia, len, qty, g = stdG(dia)) {
    st.ask ||= {};
    if (qty === null) { delete st.ask[matKey(dia, len, g)]; return; }
    if (!Number.isInteger(qty) || qty < 1 || qty > 99999) throw new Error('本数は1〜99,999の整数で入れてください。');
    st.ask[matKey(dia, len, g)] = qty;
  }
  // 1種類だけ発注する。発注点に関係なく、本数と仕入れ先を決められる
  function order(st, { dia, len, qty, vendor = '', g = stdG(dia) }) {
    if (!DIAS.includes(dia) || !Number.isInteger(len) || len < 1000 || len > 12000 || !GRADES.includes(g)) throw new Error('材料の太さと長さ、鋼種を選んでください。');
    if (!Number.isInteger(qty) || qty < 1 || qty > 99999) throw new Error('本数は1〜99,999の整数で入れてください。');
    const f = vendor ? byId(offers(st, dia, len, g), vendor) : { id: '', price: null };
    if (!f) throw new Error('その仕入れ先は、この材料を扱っていません。');
    const o = { id: 'o' + (++st.seq), d: st.date, t: st.now, dia, len, g, qty, vendor: f.id, price: f.price, due: arrivalDate(st, f.id) };
    st.orders.push(o);
    if (st.ask) delete st.ask[matKey(dia, len, g)];
    return o;
  }
  function orderAll(st) {
    const rows = stockRows(st).filter(r => r.need > 0);
    for (const r of rows) {
      const f = offerFor(st, r.dia, r.len, r.g);
      order(st, { dia: r.dia, len: r.len, g: r.g, qty: askQty(st, r), vendor: f.id });
    }
    return rows.length;
  }
  // ---- 仕入れ先への支払い ----
  // 入荷の記録（lot.vid＝仕入れ先、lot.price＝発注した時の円/t）を締め日ごとにまとめ、届いた請求書と照らして st.dues に写す。
  // 振込ファイルを作ると st.sends に写し、due.send に番号を入れて、同じ支払いを二重に振り込まないようにする
  const DUE_NG = ['重さのちがい（実重量）', '端数の処理', '単価のちがい', '本数のちがい', '運賃などが入っている', '値引き', 'その他']; // 請求書の額が、入荷から計算した額と違う理由
  const lotYen = orderYen;
  const billable = (st, vid) => st.lots.filter(x => !x.off && x.vid === vid && !x.due && !x.noPay);
  // 仕入れ先が決まっていない入荷。放っておくと支払いに出てこないので、画面で決めてもらう。noPay {d, why}＝支払わないことにした日と理由
  const SKIP_WHY = ['支給品・無償', '返品した', '前の仕組みなどで支払い済み', 'その他'];
  const orphans = st => st.lots.filter(x => !x.off && !x.vid && !x.due && !x.noPay);
  // 入荷の仕入れ先を決める。単価が分からなければ、いま登録してある単価を使う
  function setLotVendor(st, id, vid) {
    const x = byId(orphans(st), id), v = byId(st.vendors, vid);
    if (!x || !v) throw new Error('仕入れ先を選んでください。');
    Object.assign(x, { vid, vendor: v.name, price: x.price ?? v.items.find(y => y.dia === x.dia && y.len === x.len && y.g === x.g)?.price ?? null });
  }
  // 支払わないことにする。仕入れ先が決まっている入荷も、請求書と照らす前ならまとめて外せる
  function skipLot(st, ids, { why = '', memo = '' } = {}) {
    const l = [ids].flat().map(id => st.lots.find(x => x.id === id && !x.off && !x.due && !x.noPay));
    if (!l.length) throw new Error('支払わない入荷を選んでください。');
    if (l.includes(undefined)) throw new Error('この入荷は、もう片づいています。');
    if (!SKIP_WHY.includes(why)) throw new Error('支払わない理由を選んでください。');
    memo = String(memo).trim();
    if (why === 'その他') { if (!memo || memo.length > 30) throw new Error('「その他」のときは、理由を30文字以内で入れてください。'); why = memo; }
    for (const x of l) x.noPay = { d: st.date, why };
  }
  const skipped = st => st.lots.filter(x => x.noPay);
  function unskipLot(st, id) { delete byId(skipped(st), id).noPay; }
  // まだ請求書と照らしていない入荷を、締め日ごとに（早い順）
  function dueGroups(st, vid) {
    const v = byId(st.vendors, vid), m = {};
    for (const x of billable(st, vid)) (m[closeOf(v, x.d)] ||= []).push(x);
    return Object.keys(m).sort().map(d => ({ d, lots: m[d] }));
  }
  // 入荷から計算した額。単価が未定の材料があれば calc は null
  function dueCalc(lots) {
    const l = lots.map(lotYen), sum = l.reduce((a, y) => a + (y || 0), 0), tax = Math.floor(sum * TAX / 100);
    return { sum, tax, calc: l.includes(null) ? null : sum + tax };
  }
  const nextNo = (list, c, date) => { const day = c + date.replace(/-/g, '') + '-'; return day + (Math.max(0, ...list.filter(x => x.no.startsWith(day)).map(x => +x.no.slice(day.length))) + 1); };
  function makeDue(st, vid, { close, lots, total, due, why = '', memo = '' }) {
    const v = byId(st.vendors, vid), l = billable(st, vid).filter(x => lots.includes(x.id));
    if (!v || !l.length || l.length !== lots.length) throw new Error('支払う入荷を選んでください。');
    if (!okDate(close) || !okDate(due)) throw new Error('締め日と支払日を入れてください。');
    if (!okYen(total, 9999999999)) throw new Error('請求書の額は、1円以上の整数で入れてください。');
    const { sum, tax, calc } = dueCalc(l);
    memo = String(memo).trim();
    if (total === calc) why = '';
    else if (calc !== null) {
      if (!DUE_NG.includes(why)) throw new Error('入荷から計算した額と違います。理由を選んでください。');
      if (why === 'その他') { if (!memo || memo.length > 30) throw new Error('「その他」のときは、理由を30文字以内で入れてください。'); why = memo; }
    } else why = '単価が未定';
    const p = { no: nextNo(st.dues, 'R', st.date), vendor: vid, to: v.name, close, due, items: l.map(x => ({ lot: x.id, d: x.d, dia: x.dia, len: x.len, g: x.g, qty: x.qty, yen: lotYen(x) })), sum, rate: TAX, tax, calc, total, why, made: st.date };
    for (const x of l) x.due = p.no;
    st.dues.push(p);
    return p;
  }
  function dropDue(st, no) {
    const p = st.dues.find(x => x.no === no), l = st.lots.filter(x => x.due === no);
    if (!p || p.send) throw new Error('振込ファイルを作った支払いは、先にファイルを取り消してください。');
    if (!l.length) throw new Error('もとの入荷の記録が残っていないので、やり直せません。');
    for (const x of l) delete x.due;
    st.dues = st.dues.filter(x => x !== p);
  }
  const waiting = st => st.dues.filter(p => !p.send).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0));
  // 支払日が銀行の休みなら、遅れないよう前の営業日に振り込む。もう過ぎていれば、次に開く日
  function sendDay(st, due) {
    let d = due;
    while (bankOff(d)) d = addDays(d, -1);
    return d < st.date ? payLimit(st.date) : d;
  }

  // ---- 振込先の口座と、全銀協規定形式（総合振込）のファイル ----
  const ACC_KIND = { 1: '普通', 2: '当座', 4: '貯蓄' };
  const FULL = 'ヲアイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワン', HALF = 'ｦｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ';
  const KANA = new Map([...[...FULL].map((c, i) => [c, HALF[i]]), ['\u3099', 'ﾞ'], ['\u309a', 'ﾟ']]);
  // 銀行で使える文字（半角のカナ・英大文字・数字と一部の記号）に直す。小さいカナは大きく、長音はハイフンにする。直せない文字があれば断る
  function bankKana(v, max, label) {
    const s = [...String(v).normalize('NFKC').toUpperCase().trim().replace(/\s+/g, ' ')
      .replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 0x60))
      .replace(/[ァィゥェォッャュョヮ]/g, c => String.fromCharCode(c.charCodeAt(0) + 1))
      .replace(/[ー‐‑–—―−]/g, '-').normalize('NFD')].map(c => KANA.get(c) || c).join('');
    const ng = s.match(/[^0-9A-Zｦｱ-ﾟ()\-./ ]/u);
    if (ng) throw new Error(`${label}に「${ng[0]}」は使えません。カナ・英字・数字で入れてください。`);
    if (s.length > max) throw new Error(`${label}は、半角で${max}文字までです（濁点も1文字に数えます）。`);
    return s;
  }
  const newAcc = () => ({ bank: '', bankName: '', branch: '', branchName: '', kind: '1', num: '', holder: '' });
  // who＝仕入れ先のid。空なら自社の振り込み元（依頼人コード code も持つ）
  function setAcc(st, who, ch) {
    const v = who && byId(st.vendors, who), a = v ? v.acc : st.payer, was = { ...a }, digits = (k, n, label, pad) => {
      const v = String(ch[k]).normalize('NFKC').replace(/[\s-]/g, '');
      if (v && !(pad ? new RegExp(`^\\d{1,${n}}$`) : new RegExp(`^\\d{${n}}$`)).test(v)) throw new Error(`${label}は、${n}けた${pad ? 'まで' : ''}の数字で入れてください。`);
      a[k] = v && v.padStart(n, '0');
    };
    if ('bank' in ch) digits('bank', 4, '銀行の番号');
    if ('branch' in ch) digits('branch', 3, '支店の番号');
    if ('num' in ch) digits('num', 7, '口座番号', true);
    if ('code' in ch && !who) digits('code', 10, '依頼人コード', true);
    if ('kind' in ch) { if (!ACC_KIND[ch.kind] || (!who && ch.kind === '4')) throw new Error('口座の種類を選んでください。'); a.kind = ch.kind; }
    if ('bankName' in ch) a.bankName = bankKana(ch.bankName, 15, '銀行名');
    if ('branchName' in ch) a.branchName = bankKana(ch.branchName, 15, '支店名');
    if ('holder' in ch) a.holder = bankKana(ch.holder, who ? 30 : 40, '口座の名義');
    if ('fee' in ch && !who) { if (!Number.isInteger(ch.fee) || ch.fee < 0 || ch.fee > FEE_MAX) throw new Error(`振込手数料は、0〜${FEE_MAX}円の整数で入れてください。`); a.fee = ch.fee; }
    if (v) noteAcc(st, v, was);
  }
  const accKey = a => ['bank', 'branch', 'kind', 'num', 'holder'].map(k => a[k]).join();
  // 仕入れ先の口座が変わったら、変えた日と前の口座を残し、電話で確かめるまで支払いの画面で知らせる（なりすましの偽の請求への備え）
  function noteAcc(st, v, was) {
    if (v.accNew && !v.accNew.ok) was = v.accNew.old; // 確かめる前に続けて変えた分は、1回の変更とみなす
    if (accMiss(was).length) return; // 初めて入れるとき
    if (accKey(was) === accKey(v.acc)) delete v.accNew;
    else v.accNew = { d: st.date, old: was, ok: '' };
  }
  function confirmAcc(st, id) { byId(st.vendors, id).accNew.ok = st.date; }
  const accAsk = v => (v.accNew && !v.accNew.ok ? v.accNew : null);
  const accMiss = (a, own) => [[own && 'code', '依頼人コード'], ['bank', '銀行の番号'], ['bankName', '銀行名'], ['branch', '支店の番号'], ['branchName', '支店名'], ['num', '口座番号'], ['holder', '名義']].filter(([k]) => k && !a[k]).map(x => x[1]);
  // 選んだ支払いを、振り込み1件ごとにまとめる。手数料を引く約束の仕入れ先（v.cutFee）からは、1件につき1回引く
  const sendRows = (st, l) => [...new Set(l.map(p => p.vendor))].map(id => {
    const v = byId(st.vendors, id), mine = l.filter(p => p.vendor === id), fee = v.cutFee ? st.payer.fee : 0;
    return { vendor: id, to: v.name, acc: { ...v.acc }, yen: mine.reduce((a, p) => a + p.total, 0) - fee, fee, dues: mine.map(p => p.no) };
  });
  // 支払いを選んで、振込ファイルにする。同じ仕入れ先の分は1件の振り込みにまとめる
  function makeSend(st, { dues, on }) {
    const l = waiting(st).filter(p => dues.includes(p.no));
    if (!l.length || l.length !== dues.length) throw new Error('振り込む支払いを選んでください。');
    if (!okDate(on) || on < st.date) throw new Error('振込日は、今日以降の日付を入れてください。');
    if (bankOff(on)) throw new Error('振込日が銀行の休みです。土日、祝日、12/31〜1/3のほかの日を選んでください。');
    const own = accMiss(st.payer, true);
    if (own.length) throw new Error(`振り込み元の口座の${own.join('・')}が空です。「取引先」の「自社」で入れてください。`);
    const rows = sendRows(st, l);
    for (const r of rows) {
      const miss = accMiss(r.acc);
      if (miss.length) throw new Error(`${r.to}の振込先の${miss.join('・')}が空です。「取引先」の「仕入れ先」で入れてください。`);
      const ask = accAsk(byId(st.vendors, r.vendor));
      if (ask) throw new Error(`${r.to}の振込先の口座が変わっています。前から知っている番号に電話して、「電話で確かめた」を押してから作ってください。`);
      if (r.yen < 1) throw new Error(`${r.to}への支払いは、振込手数料を引くと0円以下になります。`);
    }
    if (rows.some(r => r.yen > 9999999999)) throw new Error('1件の振り込みは、9,999,999,999円までです。');
    const f = { no: nextNo(st.sends, 'F', st.date), made: st.date, on, payer: { ...st.payer }, rows, total: rows.reduce((a, r) => a + r.yen, 0) };
    zengin(f); // 作れることを確かめてから残す
    for (const p of l) p.send = f.no;
    st.sends.push(f);
    return f;
  }
  function cancelSend(st, no) {
    const f = st.sends.find(x => x.no === no && !x.off);
    if (!f) throw new Error('その振込ファイルはありません。');
    f.off = true; f.offOn = st.date;
    for (const p of st.dues) if (p.send === no) delete p.send;
  }
  // 1行120文字。数字は右詰めで前を0、文字は左詰めで後ろを空白。ヘッダー(1)・振り込み(2)・合計(8)・終わり(9)の順
  function zengin(f) {
    const N = (v, n) => { const s = String(v).padStart(n, '0'); if (s.length !== n || !/^\d+$/.test(s)) throw new Error('振込ファイルの数字が、決まったけた数に入りません。'); return s; };
    const C = (v, n) => { if (v.length > n) throw new Error('振込ファイルの文字が、決まったけた数に入りません。'); return v.padEnd(n); };
    const p = f.payer, sum = f.rows.reduce((a, r) => a + r.yen, 0);
    return [
      '1' + '21' + '0' + N(p.code, 10) + C(p.holder, 40) + f.on.slice(5).replace('-', '') + N(p.bank, 4) + C(p.bankName, 15) + N(p.branch, 3) + C(p.branchName, 15) + N(p.kind, 1) + N(p.num, 7) + C('', 17),
      ...f.rows.map(({ acc: a, yen }) => '2' + N(a.bank, 4) + C(a.bankName, 15) + N(a.branch, 3) + C(a.branchName, 15) + C('', 4) + N(a.kind, 1) + N(a.num, 7) + C(a.holder, 30) + N(yen, 10) + '0' + C('', 20) + '7' + C('', 8)),
      '8' + N(f.rows.length, 6) + N(sum, 12) + C('', 101),
      '9' + C('', 119),
    ];
  }
  // ファイルに書くバイト。半角カナは1文字1バイト（JIS X 0201。Shift_JISの半角カナと同じ）
  const zenginBytes = f => Uint8Array.from([...zengin(f).join('\r\n') + '\r\n'].map(c => { const n = c.charCodeAt(0); return n < 0x80 ? n : n - 0xff61 + 0xa1; }));
  // 見本：前の月の分。1つは、請求書に運賃が入っていて額が違ったもの
  function pastDues(st) {
    const close = monthEnd(st.date, -1);
    for (const [vid, l, more] of [['v3', [[13, 6000, 600], [10, 6000, 500]], 0], ['v4', [[22, 9000, 80]], 11000]]) {
      const v = byId(st.vendors, vid), items = l.map(([dia, len, qty], i) => { const o = v.items.find(x => x.dia === dia && x.len === len); return { d: addDays(close, -10 - i), dia, len, g: o.g, qty, yen: orderYen({ dia, len, qty, price: o.price }) }; });
      const sum = items.reduce((a, x) => a + x.yen, 0), tax = Math.floor(sum * TAX / 100);
      st.dues.push({ no: nextNo(st.dues, 'R', close), vendor: vid, to: v.name, close, due: payDue(v, close), items, sum, rate: TAX, tax, calc: sum + tax, total: sum + tax + more, why: more ? '運賃などが入っている' : '', made: close });
    }
  }

  // 発注書。まだ出していない発注を仕入れ先ごとに1枚にまとめ、内容を写しておく（届いた後や単価を変えた後でも同じものを出せる）
  const toIssue = st => [...new Set(st.orders.filter(o => !o.po).map(o => o.vendor))].map(id => ({ id, items: st.orders.filter(o => !o.po && o.vendor === id) }));
  function issuePo(st, vendor) {
    const l = st.orders.filter(o => !o.po && o.vendor === vendor);
    if (!vendor) throw new Error('仕入れ先が未定の発注は、発注書にできません。');
    if (!l.length) throw new Error('発注書を出していない発注はありません。');
    const day = 'P' + st.date.replace(/-/g, '') + '-', n = Math.max(0, ...(st.pos ||= []).filter(p => p.no.startsWith(day)).map(p => +p.no.slice(day.length)));
    const p = { no: day + (n + 1), d: st.date, vendor: partyOf(st, 'vendors', vendor), toInfo: contactOf(st, 'vendors', vendor), own: { ...st.own }, items: l.map(({ dia, len, g, qty, price, due }) => ({ dia, len, g, qty, price, due })).sort(byMat) };
    for (const o of l) o.po = p.no;
    st.pos.push(p);
    return p;
  }
  // 届いた材料を入庫する。rows＝ヒート番号ごとの本数 [{heat, qty}]。発注より少なければ、残りを待つ（rest: 'wait'、due＝次の入荷日）か、打ち切る（'end'）
  function arrive(st, id, { rows, sheet = false, cert = '', rest = 'wait', due } = {}) {
    const o = byId(st.orders, id);
    if (!o) return;
    rows = (rows || [{ heat: '', qty: o.qty }]).map(r => ({ heat: heatOk(r.heat), qty: r.qty, cert: r.cert ?? cert }));
    if (!rows.length || rows.length > 20 || rows.some(r => !Number.isInteger(r.qty) || r.qty < 1 || r.qty > 99999)) throw new Error('届いた本数は、1〜99,999の整数で入れてください。');
    if (rows.length > 1 && rows.some(r => !r.heat)) throw new Error('行を分けたときは、どの行にもヒート番号を入れてください。');
    if (new Set(rows.map(r => r.heat)).size !== rows.length) throw new Error('同じヒート番号の行があります。1行にまとめてください。');
    const n = rows.reduce((a, r) => a + r.qty, 0), left = o.qty - n, vendor = o.vendor ? partyOf(st, 'vendors', o.vendor) : '';
    if (left > 0 && rest === 'wait' && due !== undefined && due !== null && (!validDate(due) || due < st.date)) throw new Error('残りの入荷日は、今日以降の日付を入れてください。');
    for (const r of rows) {
      receive(st, o.dia, o.len, r.qty, undefined, vendor ? `入庫（${vendor}）` : '入庫', o.g);
      const x = { id: ++st.lotSeq, d: st.date, t: st.now, dia: o.dia, len: o.len, g: o.g, qty: r.qty, left: r.qty, heat: '', cert: '', sheet: false, vendor, po: o.po || '', vid: o.vendor, price: o.price };
      st.lots.push(x);
      setLot(st, x.id, { heat: r.heat, sheet, ...(sheet ? { cert: r.cert } : {}) });
    }
    const wait = left > 0 && rest === 'wait';
    if (wait) Object.assign(o, { all: o.all ?? o.qty, qty: left, due: due === undefined ? o.due : due });
    else st.orders = st.orders.filter(x => x !== o);
    return { ...o, qty: n, left: wait ? left : 0 };
  }
  const cancelOrder = (st, id) => { st.orders = st.orders.filter(x => x.id !== id); };

  function takeOut(st, dia, len, qty, why, pid, g = stdG(dia)) {
    const s = st.stock.find(x => x.dia === dia && x.len === len && x.g === g);
    const have = !s ? 0 : pid === undefined ? s.qty : s.at[pid] || 0;
    if (qty > have) throw new Error(`${pid === undefined ? '' : placeName(st, pid) + 'の'}在庫は${have}本です。${have ? have + '本以下で入れてください。' : ''}`);
    takeFrom(st, s, qty, why, pid);
  }
  function transfer(st, dia, len, qty, from, to, g = stdG(dia)) {
    if (from === to) throw new Error('移す先には、元と違う置き場を選んでください。');
    takeOut(st, dia, len, qty, '移動', from, g);
    addTo(st, lineOf(st, dia, len, g), qty, '移動', to);
  }
  // 棚卸：その置き場で数えた本数に合わせ、差を記録する
  function countStock(st, dia, len, actual, pid, g = stdG(dia)) {
    const s = lineOf(st, dia, len, g), k = pid ?? s.home, diff = actual - (s.at[k] || 0);
    if (diff > 0) addTo(st, s, diff, '棚卸', k);
    else if (diff < 0) takeFrom(st, s, -diff, '棚卸', k);
    else logMove(st, s, 0, '棚卸', k);
    return diff;
  }

  function checkName(st, name, self) {
    name = String(name).trim();
    if (!name || name === '未定') throw new Error('置き場の名前を入れてください。');
    if (st.places.some(p => p !== self && p.name === name)) throw new Error(`${name}はもう登録されています。`);
    return name;
  }
  function addPlace(st, name) {
    const p = { id: 'p' + (st.placeSeq = (st.placeSeq || 0) + 1), name: checkName(st, name) };
    st.places.push(p);
    return p;
  }
  function renamePlace(st, id, name) {
    const p = byId(st.places, id);
    p.name = checkName(st, name, p);
  }
  function removePlace(st, id) {
    const n = st.stock.reduce((a, s) => a + (s.at[id] || 0), 0);
    if (n) throw new Error(`${placeName(st, id)}には${n}本あります。先に別の置き場へ移してください。`);
    st.places = st.places.filter(p => p.id !== id);
    for (const s of st.stock) if (s.home === id) s.home = '';
    if (st.offHome === id) st.offHome = '';
  }

  function siteStatus(st, site, fc, short) {
    const jobs = st.jobs.filter(j => j.siteId === site.id);
    const w = jobs.reduce((a, j) => a + jobWeight(j), 0);
    const ratio = w ? jobs.reduce((a, j) => a + jobWeight(j) * jobRatio(j), 0) / w : 0;
    const r = { jobs, weight: w, ratio };
    if (site.shippedAt) return { ...r, key: 'shipped' };
    if (!jobs.length) return { ...r, key: 'empty' };
    if (jobs.every(jobDone)) return { ...r, key: 'ready' };
    const miss = [];
    if (jobs.some(j => fc[j.id] == null)) {
      // 同じ材料は、加工が違っても1つにまとめる
      for (const x of supply(st, short)) if (x.siteId === site.id) {
        const y = miss.find(y => y.dia === x.dia && y.len === x.len && y.g === x.g);
        if (!y) miss.push({ ...x });
        else { y.due = y.got && x.got ? (y.due && x.due ? (y.due > x.due ? y.due : x.due) : null) : y.due || x.due; for (const k of ['bars', 'got', 'left']) y[k] += x[k]; }
      }
      return { ...r, key: 'material', miss };
    }
    const finish = Math.max(...jobs.map(j => fc[j.id]));
    return { ...r, finish, room: workBetween(st, finish, readyAt(st, site)), late: finish - readyAt(st, site), key: finish > readyAt(st, site) ? 'late' : 'ok' };
  }

  const workOf = (st, m, j, prev = null) => { const left = j.count - stepOf(j, m).done; return left > 0 ? left * secOf(st, m, j) + (m.cur === j.id ? Math.max(0, m.setupLeft) : changeOf(m, prev, j).sec * coef(st, m.op, m.id)) : 0; };
  const remaining = (st, m) => { let prev = m.last; return m.queue.reduce((a, id) => { const j = byId(st.jobs, id), w = workOf(st, m, j, prev); if (w) prev = j; return a + w; }, 0); };

  // ---- 工程 ----
  // 形と径から通す工程を決める。設定した太さまでは切曲機、ほかは 切断（→曲げ）。最後に手作業の工程。
  // 通せる機械がなければ null
  function routeFor(st, spec) {
    const can = k => st.machines.some(m => m.kind === k && m.on && spec.dia <= m.max);
    const kinds = spec.via !== 'cut' && spec.dia <= st.proc.auto[spec.shape] && can('auto') ? ['auto'] : spec.shape === 'I' ? ['cut'] : ['cut', 'bend'];
    if (!kinds.every(can)) return null;
    return { kinds, hands: st.machines.filter(m => m.kind === 'hand' && m.on && m.shapes.includes(spec.shape)).map(m => m.id) };
  }
  const routeError = (st, s) => routeFor(st, s) ? '' : `D${s.dia}の${SHAPES[s.shape].name}を通せる機械がありません。「工程・機械」で機械の設定を見直してください。`;

  // 工程を割り当てる。今の機械がそのまま使えるなら、機械も順番も変えない
  function assign(st, job, r, forceMachine) {
    const old = job.steps.map(s => byId(st.machines, s.machineId));
    const next = r.kinds.map(k => {
      const fit = st.machines.filter(m => m.kind === k && m.on && job.dia <= m.max);
      return fit.find(m => m.id === forceMachine) || fit.find(m => old.includes(m)) || fit.sort((a, b) => remaining(st, a) - remaining(st, b))[0];
    }).concat(r.hands.map(id => byId(st.machines, id)));
    for (const m of old) if (!next.includes(m)) m.queue = m.queue.filter(id => id !== job.id);
    for (const m of next) if (!old.includes(m)) m.queue.push(job.id);
    job.steps = next.map(m => ({ machineId: m.id, done: 0, prog: 0 }));
  }

  // ---- 加工する日と機械を人が決める ----
  // job.day＝この日まで始めない（空ならおまかせ）、job.fixed＝機械を人が決めた、job.via＝'cut' なら切曲機を使わない
  const started = (st, j) => !!j.issued || j.steps.some(s => s.done > 0) || st.machines.some(m => m.cur === j.id);
  // 選べる機械の組み合わせ（手作業は除く）
  function waysOf(st, j) {
    const fit = k => st.machines.filter(m => m.kind === k && m.on && j.dia <= m.max), ways = [];
    if (j.dia <= st.proc.auto[j.shape]) ways.push(...fit('auto').map(m => [m.id]));
    for (const a of fit('cut')) if (j.shape === 'I') ways.push([a.id]); else for (const b of fit('bend')) ways.push([a.id, b.id]);
    return ways;
  }
  // ways＝機械のidの並び（nullならおまかせ）。first＝その機械で一番先にする
  function setJob(st, id, { day = '', ways = null, first = false }) {
    const j = byId(st.jobs, id);
    if (started(st, j)) throw new Error('もう始めている加工なので、変えられません。');
    if (day && (!validDate(day) || day < st.date)) throw new Error('今日以降の日付を選んでください。');
    if (day > addDays(st.date, 50)) throw new Error('50日以内の日付を選んでください。'); // 見込みは60日先までしか計算しない
    if (ways && !waysOf(st, j).some(w => w.join() === ways.join())) throw new Error('その機械では加工できません。');
    const now = j.steps.map(s => byId(st.machines, s.machineId)).filter(m => m.kind !== 'hand').map(m => m.id);
    if (ways || j.fixed) {
      j.via = ways && byId(st.machines, ways[0]).kind === 'cut' ? 'cut' : '';
      const r = routeFor(st, j);
      if (ways ? now.join() !== ways.join() : true) {
        for (const m of st.machines) if (!ways || !ways.includes(m.id) || !now.includes(m.id)) m.queue = m.queue.filter(x => x !== id);
        const keep = new Set(st.machines.filter(m => m.queue.includes(id)).map(m => m.id));
        if (ways) {
          const next = [...ways, ...r.hands];
          for (const x of next) if (!keep.has(x)) byId(st.machines, x).queue.push(id);
          j.steps = next.map(x => ({ machineId: x, done: 0, prog: 0 }));
        } else { j.steps = []; assign(st, j, r); }
      }
      j.fixed = !!ways;
    }
    j.day = day;
    if (first) for (const s of j.steps) { const m = byId(st.machines, s.machineId); m.queue = [id, ...m.queue.filter(x => x !== id)]; }
    return j;
  }

  // 機械の種類と、最初の値（仮）
  const KINDS = { auto: { name: '切曲機', sec: 30, rate: 6000 }, cut: { name: '切断機', sec: 12, rate: 4000 }, bend: { name: '曲げ機', sec: 40, rate: 4000 } };
  const MAKERS = ['三菱', 'キーエンス', 'オムロン'];

  // 工程の設定を変える。まだ始めていない加工にも反映し、新しい状態を返す。変えられないときは理由を投げる
  function setProcess(st, ch) {
    const c = structuredClone(st), m = ch.id && byId(c.machines, ch.id), whole = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
    const shapesOk = a => Array.isArray(a) && a.length > 0 && a.every(k => Object.hasOwn(SHAPES, k));
    if (ch.id && (!m || m.gone)) throw new Error('その工程はありません。');
    const nameOk = (v, own) => {
      const name = String(v ?? '').trim();
      if (!name || name.length > 20) throw new Error('機械の名前を20文字以内で入れてください。');
      if (c.machines.some(x => x !== own && !x.gone && x.name === name)) throw new Error('同じ名前の機械か工程があります。');
      return name;
    };
    if (ch.do === 'hours') {
      const { open, close, lunch: [a, b] } = ch;
      if (![open, close, a, b].every(t => whole(t, 0, DAY - 60) && t % 60 === 0)) throw new Error('時刻をすべて入れてください。');
      if (close - open < 3600) throw new Error('終業は、始業より1時間以上あとにしてください。');
      if ((a || b) && !(open <= a && a < b && b <= close)) throw new Error('昼休みは、始業から終業までの間で、始まりより終わりをあとにしてください。');
      if (close - open - (b - a) < 3600) throw new Error('昼休みを除いて、1時間以上働く時間が必要です。');
      const extra = ch.extra ?? c.base.extra;
      if (!whole(extra, 0, 8 * 3600)) throw new Error('残業の上限は、0〜8時間で入れてください。');
      c.base = { open, close, lunch: [a, b], extra };
      syncHours(c);
    } else if (ch.do === 'first') {
      c.first = { ...c.first, [ch.key === 'auto' ? 'auto' : 'on']: !!ch.value };
    } else if (ch.do === 'multi') {
      if (!(ch.value >= 1 && ch.value <= 3)) throw new Error('掛け持ちの倍率は、1.0〜3.0で入れてください。');
      c.multi = Math.round(ch.value * 10) / 10;
    } else if (ch.do === 'prep') {
      if (!whole(ch.value, 0, 480)) throw new Error('結束と積み込みの時間は、0〜480分の整数で入れてください。');
      c.prep = ch.value * 60;
    } else if (ch.do === 'prepPer') {
      if (!(ch.value >= 0 && ch.value <= 30)) throw new Error('1束ごとの時間は、0〜30分で入れてください。');
      c.prepPer = Math.round(ch.value * 60);
    } else if (ch.do === 'std') {
      if (!m || !Object.hasOwn(SHAPES, ch.shape) || !DIAS.includes(ch.dia)) throw new Error('形と太さを選んでください。');
      const k = secKey(m, ch.shape, ch.dia);
      if (Number.isNaN(ch.value)) { if (m.secs) delete m.secs[k]; }
      else if (!whole(ch.value, 1, 600)) throw new Error('1本あたりの時間は、1〜600秒の整数で入れてください。');
      else (m.secs ||= {})[k] = ch.value;
    } else if (ch.do === 'stdReal') {
      for (const x of secReal(c, m)) if (x.sec !== x.now) (m.secs ||= {})[secKey(m, x.shape, x.dia)] = x.sec;
    } else if (ch.do === 'auto') {
      if (!Object.hasOwn(SHAPES, ch.shape) || ![0, ...DIAS].includes(ch.max)) throw new Error('太さを選んでください。');
      c.proc.auto[ch.shape] = ch.max;
    } else if (ch.do === 'sec') {
      if (!whole(ch.value, 1, 600)) throw new Error('1本あたりの時間は、1〜600秒の整数で入れてください。');
      m.sec = ch.value;
    } else if (ch.do === 'setup' || ch.do === 'setShape' || ch.do === 'setSame') {
      if (!whole(ch.value, 0, 120)) throw new Error('段取りは、0〜120分の整数で入れてください。');
      m[ch.do] = ch.value * 60;
    } else if (ch.do === 'max') {
      if (!DIAS.includes(ch.value)) throw new Error('太さを選んでください。');
      m.max = ch.value;
    } else if (ch.do === 'rate') {
      const v = Number.isNaN(ch.value) ? null : ch.value;
      if (v !== null && !whole(v, 0, 1000000)) throw new Error('1時間あたりの金額は、0〜1,000,000円の整数で入れてください。');
      m.rate = v;
    } else if (ch.do === 'on') m.on = !!ch.value;
    else if (ch.do === 'shapes') {
      if (!shapesOk(ch.value)) throw new Error('対象の形を1つ以上選んでください。使わないときは「使う」を外してください。');
      m.shapes = ch.value;
    } else if (ch.do === 'add') {
      const name = String(ch.name || '').trim();
      if (!name || name.length > 20) throw new Error('工程の名前を20文字以内で入れてください。');
      if (c.machines.some(x => !x.gone && x.name === name)) throw new Error('同じ名前の工程があります。');
      if (c.machines.filter(x => x.kind === 'hand').length >= 6) throw new Error('手作業の工程は6つまでです。');
      if (!whole(ch.sec, 1, 600)) throw new Error('1本あたりの時間は、1〜600秒の整数で入れてください。');
      if (!shapesOk(ch.shapes)) throw new Error('対象の形を1つ以上選んでください。');
      c.machines.push({ id: 'h' + (++c.handSeq), name, op: c.ops[0], kind: 'hand', max: DIAS.at(-1), rate: null, sec: ch.sec, setup: 0, setShape: 0, setSame: 0, last: null, on: true, shapes: ch.shapes, queue: [], cur: null, setupLeft: 0, stop: null, status: 'idle', log: [] });
    } else if (ch.do === 'addM') {
      const { kind, maker } = ch, name = nameOk(ch.name), like = c.machines.find(x => x.kind === kind && !x.gone);
      if (!Object.hasOwn(KINDS, kind)) throw new Error('機械の種類を選んでください。');
      if (!MAKERS.includes(maker)) throw new Error('PLCのメーカーを選んでください。');
      if (c.machines.filter(x => x.kind !== 'hand' && !x.gone).length >= 12) throw new Error('機械は12台までです。');
      // 速さなどは、同じ種類の機械があればそれに合わせる。担当者は、受け持ちの少ない人
      const load = o => c.machines.filter(x => x.on && x.op === o).length, op = [...c.ops].sort((a, b) => load(a) - load(b))[0];
      const add = { id: 'm' + (++c.machSeq), name, op, kind, maker, max: like?.max ?? (kind === 'auto' ? 16 : 25), rate: like ? like.rate : KINDS[kind].rate, sec: like?.sec ?? KINDS[kind].sec, setup: like?.setup ?? SETUP, setShape: like?.setShape ?? 180, setSame: like?.setSame ?? 60, last: null, ...(like?.secs && { secs: { ...like.secs } }), on: true, queue: [], cur: null, setupLeft: 0, stop: null, status: 'idle', log: [] };
      c.machines.splice(c.machines.findLastIndex(x => x.kind !== 'hand') + 1, 0, add);
    } else if (ch.do === 'name' && m.kind !== 'hand') m.name = nameOk(ch.value, m);
    else if (ch.do === 'maker' && m.kind !== 'hand') {
      if (!MAKERS.includes(ch.value)) throw new Error('PLCのメーカーを選んでください。');
      m.maker = ch.value;
    } else if (ch.do === 'remove') m.on = false;
    else throw new Error('知らない操作です。');

    const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
    for (const j of c.jobs) {
      if (j.issued || j.steps.some(s => s.done > 0) || c.machines.some(x => x.cur === j.id)) continue;
      let r = routeFor(c, j);
      if (!r && j.via) { j.via = ''; r = routeFor(c, j); }
      if (!r) throw new Error(`まだ始めていない「${j.part}」（D${j.dia}）を通せる機械がなくなるので、変えられません。`);
      const now = j.steps.map(s => byId(c.machines, s.machineId)), mach = now.filter(x => x.kind !== 'hand');
      if (same(mach.map(x => x.kind), r.kinds) && mach.every(x => x.on && j.dia <= x.max) && same(now.filter(x => x.kind === 'hand').map(x => x.id), r.hands)) continue;
      assign(c, j, r);
      j.fixed = false; // 決めてあった機械は使えなくなった
    }
    if (!c.machines.some(x => x.kind !== 'hand' && x.on)) throw new Error('使う機械を1台以上残してください。');
    if (ch.do === 'remove' && m.kind !== 'hand') {
      const left = c.jobs.find(j => { const s = stepOf(j, m); return s && s.done < j.count; });
      if (left) throw new Error(`「${m.name}」には、始めた加工（${left.part}）が残っています。終わってから削除してください。`);
      // 記録がある機械は、過去の実績と原価のために残し、一覧からだけ外す
      if (m.stop) { stopRec(c, m); m.stop = null; }
      if (c.jobs.some(j => stepOf(j, m)) || [...c.records, ...c.errors, ...c.effort].some(r => r.machineId === m.id) || c.trace.some(x => x.m === m.id)) Object.assign(m, { gone: true, queue: [], cur: null, setupLeft: 0, status: 'idle', want: undefined });
      else c.machines = c.machines.filter(x => x !== m);
      c.events = c.events.filter(e => e.target !== m.id);
      for (const o in c.skill) delete c.skill[o][m.id];
    } else if (ch.do === 'remove') {
      if (c.jobs.some(j => stepOf(j, m)) || [...c.records, ...c.errors].some(r => r.machineId === m.id)) throw new Error(`「${m.name}」は、加工中の絵符か過去の記録があるので削除できません。「使う」を外してください。`);
      c.machines = c.machines.filter(x => x !== m);
      for (const o in c.skill) delete c.skill[o][m.id];
    }
    return c;
  }

  // ---- 工場の休み ----
  const dowOf = d => new Date(d + 'T00:00:00Z').getUTCDay();
  const weekOk = l => { if (!Array.isArray(l) || !l.every(x => Number.isInteger(x) && x >= 0 && x <= 6)) throw new Error('曜日を選んでください。'); return [...new Set(l)].sort(); };
  // 日本の祝日の名前。なければ ''。今の法律の決まりで計算する。春分と秋分は、前の年に正式に決まるので見込み
  const baseHoliday = d => {
    const [y, m, x] = d.split('-').map(Number), nth = Math.ceil(x / 7), mon = dowOf(d) === 1, eq = k => Math.floor(k + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4));
    return { '1-1': '元日', '2-11': '建国記念の日', '2-23': '天皇誕生日', '4-29': '昭和の日', '5-3': '憲法記念日', '5-4': 'みどりの日', '5-5': 'こどもの日', '8-11': '山の日', '11-3': '文化の日', '11-23': '勤労感謝の日' }[m + '-' + x]
      || (mon && { '1-2': '成人の日', '7-3': '海の日', '9-3': '敬老の日', '10-2': 'スポーツの日' }[m + '-' + nth])
      || (m === 3 && x === eq(20.8431) && '春分の日') || (m === 9 && x === eq(23.2488) && '秋分の日') || '';
  };
  function holiday(d) {
    const own = baseHoliday(d);
    if (own) return own;
    // 日曜の祝日は、次の祝日でない日に振り替える
    for (let p = addDays(d, -1); baseHoliday(p); p = addDays(p, -1)) if (dowOf(p) === 0) return '振替休日';
    return baseHoliday(addDays(d, -1)) && baseHoliday(addDays(d, 1)) ? '国民の休日' : '';
  }
  const isOff = (st, d) => st.cal.ex[d] ?? (st.cal.week.includes(dowOf(d)) || (st.cal.hol && !!holiday(d)));
  // 期間をまとめて休み（off）か、いつもどおりに戻す。vendors なら仕入れ先も同じ日を休みにする
  function setSpan(st, { from, to, off = true, vendors = false }) {
    if (!okDate(from) || !okDate(to)) throw new Error('始まりと終わりの日付を選んでください。');
    if (to < from) throw new Error('終わりの日は、始まりの日以降にしてください。');
    if (from < st.date) throw new Error('今日以降の日付を選んでください。');
    if (dayNo(to) - dayNo(from) > 30) throw new Error('まとめて変えられるのは、31日までです。');
    for (let d = from; d <= to; d = addDays(d, 1)) {
      delete st.cal.ex[d];
      if (off && !isOff(st, d)) st.cal.ex[d] = true;
      if (vendors) for (const v of st.vendors) { v.ex = v.ex.filter(x => x !== d); if (off) v.ex.push(d); }
    }
    syncHours(st);
  }
  // 休みを変える。week＝曜日の並び、hol＝祝日、date＝その日だけ休みと働く日を入れ替える
  function setCal(st, ch) {
    if ('week' in ch) { const w = weekOk(ch.week); if (w.length === 7) throw new Error('働く曜日を1つ以上残してください。'); st.cal.week = w; }
    if ('hol' in ch) st.cal.hol = !!ch.hol;
    if ('date' in ch) {
      if (!okDate(ch.date)) throw new Error('日付を選んでください。');
      const now = isOff(st, ch.date);
      delete st.cal.ex[ch.date];
      if (isOff(st, ch.date) === now) st.cal.ex[ch.date] = !now;
    }
    syncHours(st);
  }

  // ---- 勤怠（マネーフォワード クラウド勤怠などのCSV） ----
  // その日の働く時間。勤怠があれば、いちばん早い出勤からいちばん遅い退勤まで。
  // 昼休みは、その時間にいる全員の休憩が重なる時間だけ（交代で休むなら機械は止めない）。全員休みなら off
  function hoursOf(st, date) {
    const over = st.over && st.over.date === date ? st.over.close : null, day = st.useAtt && st.att[date];
    let h = { open: st.base.open, close: st.base.close, lunch: [...st.base.lunch] };
    if (isOff(st, date)) h = { open: h.open, close: h.open, lunch: [0, 0], off: true };
    if (day) {
      const all = Object.keys(day).map(op => personDay(st, op, date)).filter(Boolean), on = all.filter(p => !p.off), LAST = DAY - 60;
      if (all.length && !on.length) h = { open: h.open, close: h.open, lunch: [0, 0], off: true };
      if (on.length) {
        const open = Math.min(LAST - 60, ...on.map(p => p.in)), close = Math.max(open + 60, Math.min(LAST, Math.max(...on.map(p => p.out ?? st.base.close))));
        let lunch = [0, 0];
        for (const [a, b] of on.flatMap(p => p.breaks)) {
          let x = a, y = b;
          for (const p of on.filter(p => p.in < b && (p.out ?? DAY) > a)) {
            const hit = p.breaks.map(q => [Math.max(x, q[0]), Math.min(y, q[1])]).find(q => q[0] < q[1]);
            [x, y] = hit || [0, 0];
          }
          if (y - x > lunch[1] - lunch[0] && x >= open && y <= close) lunch = [x, y];
        }
        h = { open, close, lunch };
      }
    }
    if (over != null) {
      if (h.off) h = { open: st.base.open, close: st.base.close, lunch: [...st.base.lunch] };
      h.close = Math.max(over, h.open + 60);
    }
    return h;
  }
  function syncHours(st) { st.hours = hoursOf(st, st.date); }
  function setOver(st, close) {
    if (close != null && !(Number.isInteger(close) && close > st.hours.open && close < DAY)) throw new Error('終業は、始業よりあとの時刻を入れてください。');
    const max = st.base.close + st.base.extra;
    if (close != null && close > max) throw new Error(`残業の上限（${Math.floor(max / 3600)}:${String(Math.floor(max % 3600 / 60)).padStart(2, '0')}まで）を超えています。上限は「ふだんの働く時間」で変えられます。`);
    st.over = close == null ? null : { date: st.date, close };
    syncHours(st);
  }
  function nextWorkDay(st) {
    for (let n = 1; n <= 60; n++) if (!hoursOf(st, addDays(st.date, n)).off) return addDays(st.date, n);
    return addDays(st.date, 1);
  }
  // 1人の1日。打刻があれば打刻、なければシフト。退勤前ならシフトの終わりで補う
  function personDay(st, op, date) {
    const r = (st.att[date] || {})[op], s = r && r.shift, p = r && r.punch;
    if (p && p.in != null) return { in: p.in, out: p.out ?? (s ? s.out : null) ?? null, breaks: p.breaks.length || p.out != null || !s ? p.breaks : s.breaks, off: false, left: p.out != null, src: 'punch' };
    if (s) return s.in == null ? { off: true, src: 'shift' } : { in: s.in, out: s.out, breaks: s.breaks, off: false, left: false, src: 'shift' };
    return null;
  }
  // 今どうしているか
  function presence(st, op) {
    const r = (st.att[st.date] || {})[op], p = personDay(st, op, st.date);
    if (!p) return 'none';
    if (p.off) return 'off';
    if (st.now < p.in) return 'before';
    if (p.left ? st.now >= p.out : p.src === 'shift' && p.out != null && st.now >= p.out) return 'after';
    if ((r.punch && r.punch.open != null && st.now >= r.punch.open) || p.breaks.some(([a, b]) => st.now >= a && st.now < b)) return 'break';
    return p.src === 'punch' ? 'work' : 'plan';
  }

  // CSV（カンマかタブ、引用符あり）を表にする
  function readTable(text) {
    const s = text.replace(/^\uFEFF/, ''), sep = (s.split(/\r?\n/, 1)[0].match(/\t/) ? '\t' : ','), rows = [];
    let row = [], cell = '', q = false;
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (q) { if (c === '"') { if (s[i + 1] === '"') { cell += c; i++; } else q = false; } else cell += c; }
      else if (c === '"' && !cell) q = true;
      else if (c === sep) { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && s[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows;
  }
  function attDate(s) {
    const m = /^(\d{4})[/\-年.](\d{1,2})[/\-月.](\d{1,2})(?!\d)/.exec(toHalf(s)), d = m && `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
    return d && validDate(d) ? d : null;
  }
  // 「9:00」「25:30」（翌日1:30）。空なら null、読めなければ NaN
  function attTime(s) {
    const t = toHalf(s || '').trim();
    if (!t || /^[-ー－]+$/.test(t)) return null;
    const m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(t);
    return m && +m[1] < 48 && +m[2] < 60 ? m[1] * 3600 + m[2] * 60 : NaN;
  }
  // 勤怠のCSVを読む。列は名前で探すので、順番や余分な列は問わない。
  // シフト（開始時刻・終了時刻）、出勤簿（出勤・退勤）、打刻1件ごと（打刻時刻・打刻種別）の3通り
  function parseAttendance(text) {
    const table = readTable(text), key = s => toHalf(s).replace(/\s/g, '').replace(/（/g, '(').replace(/）/g, ')');
    const at = table.slice(0, 10).findIndex(r => r.some(c => /^(日付|打刻所属日|勤務日|対象日|年月日)$/.test(key(c))));
    if (at < 0) return { kind: '', people: [], errors: ['見出しの行に「日付」か「打刻所属日」の列が見つかりません。'] };
    const head = table[at].map(key), col = (...n) => { for (const x of n) { const i = head.indexOf(x); if (i >= 0) return i; } return -1; };
    const cols = (...n) => head.map((h, i) => n.some(x => new RegExp('^' + x + '\\d*$').test(h)) ? i : -1).filter(i => i >= 0);
    const c = {
      no: col('従業員番号', '社員番号'), sei: col('苗字', '姓'), mei: col('名前', '名'), full: col('氏名', '従業員名', '従業員氏名'),
      date: col('打刻所属日', '日付', '勤務日', '対象日', '年月日'),
    };
    let kind, a, b, x, y;
    if (col('打刻時刻') >= 0 && col('打刻種別') >= 0) kind = 'log';
    else if (col('開始時刻', '開始時間') >= 0) { kind = 'shift'; a = col('開始時刻', '開始時間'); b = col('終了時刻', '終了時間'); x = cols('休憩開始時刻', '休憩開始時間'); y = cols('休憩終了時刻', '休憩終了時間'); }
    else if (col('出勤', '出勤時刻', '出勤(実打刻)') >= 0) {
      kind = 'punch'; a = col('出勤', '出勤時刻', '出勤(実打刻)'); b = col('退勤', '退勤時刻', '退勤(実打刻)');
      x = cols('休憩入り', '休憩開始'); y = cols('休憩戻り', '休憩終了');
      if (!x.length) { x = cols('休憩入り\\(実打刻\\)'); y = cols('休憩戻り\\(実打刻\\)'); }
    } else return { kind: '', people: [], errors: ['「開始時刻」「出勤」「打刻時刻」のどの列も見つかりません。シフトか出勤簿のCSVを選んでください。'] };
    if (c.sei < 0 && c.full < 0) { c.full = c.mei; c.mei = -1; }
    if (c.sei < 0 && c.full < 0) return { kind: '', people: [], errors: ['「苗字」「名前」か「氏名」の列が見つかりません。'] };
    if (kind !== 'log' && b < 0) return { kind: '', people: [], errors: ['終わりの時刻の列（「終了時刻」か「退勤」）が見つかりません。'] };

    const people = new Map(), errors = [], logs = new Map();
    table.slice(at + 1).forEach((r, i) => {
      if (r.every(v => !v.trim())) return;
      const g = k => (k >= 0 ? (r[k] || '').trim() : ''), bad = m => errors.push(`${at + i + 2}行目：${m}`);
      const sei = g(c.sei) || g(c.full).split(/[\s　]+/)[0], full = c.sei >= 0 ? (g(c.sei) + ' ' + g(c.mei)).trim() : g(c.full).replace(/[\s　]+/g, ' ');
      const date = attDate(g(c.date));
      if (!full) return bad('名前がありません');
      if (!date) return bad(`日付「${g(c.date)}」が読めません`);
      const id = g(c.no) || full;
      const p = people.get(id) || { id, no: g(c.no), sei, full, days: {} };
      if (kind === 'log') {
        const t = attTime(g(col('打刻時刻'))), on = attDate(g(col('打刻日'))) || date, type = g(col('打刻種別'));
        if (!(t >= 0) || t === null) return bad('打刻時刻が読めません');
        if (!['出勤', '退勤', '休憩開始', '休憩終了', '休憩入り', '休憩戻り'].includes(type)) return bad(`打刻種別「${type}」が分かりません`);
        const k = id + '|' + date;
        if (!logs.has(k)) logs.set(k, { p, date, list: [] });
        logs.get(k).list.push({ t: t + (dayNo(on) - dayNo(date)) * DAY, type });
        people.set(id, p);
        return;
      }
      const s = attTime(g(a)), e = attTime(g(b)), br = x.map((k, n) => [attTime(g(k)), attTime(g(y[n] ?? -1))]);
      if ([s, e, ...br.flat()].some(Number.isNaN)) return bad('時刻が読めません');
      if (s === null && e !== null) return bad('終わりの時刻だけがあります');
      if (s === null && kind === 'punch') { people.set(id, p); return; }  // 打刻なし。休みとは決めつけない
      if (kind === 'shift' && s !== null && e === null) return bad('終了時刻がありません');
      if (e !== null && e <= s) return bad('終わりの時刻が始まりより前です');
      const day = { in: s, out: e, breaks: br.filter(([u, v]) => u !== null && v !== null && u < v) };
      const now = br.find(([u, v]) => u !== null && v === null);
      if (now && kind === 'punch' && e === null) day.open = now[0];      // 休憩に入ったまま
      p.days[date] = day;
      people.set(id, p);
    });
    for (const { p, date, list } of logs.values()) {
      list.sort((u, v) => u.t - v.t);
      const s = list.find(l => l.type === '出勤'), e = list.filter(l => l.type === '退勤').at(-1), breaks = [];
      if (!s) { errors.push(`${p.full} ${date}：出勤の打刻がありません`); continue; }
      let open = null;
      for (const l of list) {
        if (/休憩(開始|入り)/.test(l.type)) open = l.t;
        else if (/休憩/.test(l.type) && open !== null) { if (l.t > open) breaks.push([open, l.t]); open = null; }
      }
      p.days[date] = { in: s.t, out: e && e.t > s.t ? e.t : null, breaks };
      if (open !== null && !e) p.days[date].open = open;
    }
    return { kind: kind === 'shift' ? 'shift' : 'punch', people: [...people.values()], errors };
  }

  // CSVの人が、すでにいる担当者の誰か。番号、氏名、苗字（1人だけのとき）の順に合わせる
  function staffFor(st, p, people) {
    if (p.no) { const o = Object.keys(st.staff).find(k => st.staff[k] === p.no); if (o) return o; }
    const free = st.ops.filter(o => !st.staff[o] || !p.no);
    if (free.includes(p.full)) return p.full;
    return free.includes(p.sei) && people.filter(x => x.sei === p.sei).length === 1 ? p.sei : null;
  }
  // 選んだ人の分だけ取り込み、新しい状態を返す
  function importAttendance(st, parsed, ids) {
    const c = structuredClone(st), old = addDays(st.date, -60);
    const list = parsed.people.filter(p => ids.includes(p.id));
    if (!list.length) throw new Error('工場で働く人を1人以上選んでください。');
    for (const p of list) {
      let op = staffFor(c, p, parsed.people);
      if (!op) {
        op = [p.sei, p.full, `${p.full}（${p.no}）`].find((n, i) => n && !c.ops.includes(n) && (i || parsed.people.filter(x => x.sei === p.sei).length === 1));
        if (!op) throw new Error(`「${p.full}」と同じ名前の担当者がいます。`);
        c.ops.push(op);
      }
      c.staff[op] = p.no || p.full;
      for (const d in p.days) if (d >= old) ((c.att[d] ||= {})[op] ||= {})[parsed.kind] = p.days[d];
    }
    for (const d in c.att) if (d < old) delete c.att[d];
    syncHours(c);
    return c;
  }

  // 手作業でできた本数（合計）を報告する
  function report(st, id, n) {
    const m = byId(st.machines, id), job = (m.kind === 'hand' || m.man) && m.cur && byId(st.jobs, m.cur);
    if (!job) throw new Error('この工程で作業中の絵符はありません。');
    if (m.stop) throw new Error('止まっています。再開してから報告してください。');
    const step = stepOf(job, m), cap = capOf(job, step);
    if (!Number.isInteger(n) || n <= step.done || n > cap) throw new Error(`できた本数の合計を、${step.done + 1}〜${cap}の整数で入れてください。`);
    step.prog = n;
    m.setupLeft = 0;
    made(st, m, job, step, n, st.now);
    freeCap(st, m);
    if (!m.cur) m.status = pick(st, m);
    return job;
  }

  function addJob(st, spec, forceMachine) {
    const g = spec.g ?? stdG(spec.dia), err = checkSpec({ ...spec, g }) || routeError(st, spec);
    if (err) throw new Error(err);
    const job = {
      id: 'j' + (++st.seq), siteId: spec.siteId, part: spec.part, shape: spec.shape, dia: spec.dia, g,
      dims: spec.dims, count: spec.count, len: cutLength(spec.shape, spec.dia, spec.dims, g), issued: null, doneAt: null, steps: [], tagged: false, day: '', fixed: false, via: '',
    };
    assign(st, job, routeFor(st, spec), forceMachine);
    job.per = autoPer(st, job);
    st.jobs.push(job);
    return job;
  }

  // まだ始めていない加工を、渡した順に並べ替える。ids にない加工と加工中のものは動かさない
  function reorder(st, machineId, ids) {
    const m = byId(st.machines, machineId), next = ids.filter((id, i) => m.queue.includes(id) && id !== m.cur && ids.indexOf(id) === i), set = new Set(next);
    m.queue = m.queue.map(id => (set.has(id) ? next.shift() : id));
  }
  // 週の表で加工を動かす。from＝元の機械、mid＝置いた機械、day＝置いた日（空なら日は変えない）、at＝置いた時刻（今日の0時からの秒）。時刻は順番を決めるのに使う
  function dropJob(st, id, { from, mid, day, at }) {
    const j = byId(st.jobs, id), m = byId(st.machines, mid), segs = [], span = {};
    forecast(st, segs);
    const now = j.steps.map(s => s.machineId).filter(x => byId(st.machines, x).kind !== 'hand');
    let ways = j.fixed ? now : null;
    if (mid !== from) {
      const same = w => w.filter(x => now.includes(x)).length;
      ways = waysOf(st, j).filter(w => w.includes(mid) && !w.includes(from)).sort((a, b) => same(b) - same(a))[0];
      if (!ways) throw new Error(`この加工は、${m.name}には移せません。`);
    }
    setJob(st, id, { day: !day ? j.day : day === st.date ? '' : day, ways });
    for (const x of segs) if (x.m === mid) { const s = span[x.id] ||= [x.t0, x.t1]; s[1] = x.t1; }
    const q = m.queue.filter(x => x !== id && x !== m.cur), i = q.findIndex(x => span[x] && (span[x][0] + span[x][1]) / 2 > at);
    q.splice(i < 0 ? q.length : i, 0, id);
    reorder(st, mid, q);
  }
  function moveFirst(st, machineId, jobId) {
    const m = byId(st.machines, machineId);
    m.queue = [jobId, ...m.queue.filter(x => x !== jobId)];
    const j = byId(st.jobs, jobId);
    if (j.day > st.date) j.day = ''; // 先にするのだから、日の指定は外す
  }

  function receive(st, dia, len, qty, pid, why = '入庫', g = stdG(dia)) {
    const s = lineOf(st, dia, len, g);
    addTo(st, s, qty, why, pid);
    s.off = false; // 定尺として仕入れた長さは、以後は定尺として扱う
  }

  // date は記録に付ける日付（YYYY-MM-DD）。画面側が今日の日付を入れる
  // set で、見本の決まりを変えられる（テスト用）：close 終業、multi 掛け持ちの倍率、prep 出荷前の秒数、cal 休み、due3 3つめの現場の出荷
  // 見本の朝の出来事。始業から2時間12分進めて、曲げ機が止まっているところから始める
  function opening(st) {
    const min = n => n * 60, has = id => st.machines.some(m => m.id === id && m.on);
    advance(st, min(80));
    if (has('a2')) stop(st, 'a2', '材料の絡み');
    advance(st, min(14));
    if (has('a2')) resume(st, 'a2');
    advance(st, min(26));
    if (has('b1')) stop(st, 'b1', '部品の交換');
    advance(st, min(12));
  }
  // 時間を、見本を始めた日の最初の時刻に戻す。時間とともに変わるもの（加工の進み・在庫・発注と入荷・配車・出荷・請求書・実績）は最初の状態にし、
  // 登録したもの（設定・見積・足した現場と加工）は残す。見本のままなら、作り直した見本と同じになる
  function rewind(st) {
    const c = structuredClone(st), base = sample(st.start, { dawn: true }), places = new Set(c.places.map(p => p.id));
    Object.assign(c, { date: st.start, now: 0, over: null, records: [], errors: [], moves: [], days: [], effort: [], trace: [], orders: [], bills: c.bills.filter(b => b.made < st.start).map(b => ({ ...b, ...(b.offOn >= st.start && { off: false, offOn: undefined, why: undefined }), pays: b.pays.filter(x => x.d < st.start) })), runs: [], lots: base.lots, lotSeq: base.lotSeq, sid: base.sid });
    for (const v of c.vendors) if (v.accNew) for (const k of ['d', 'ok']) if (v.accNew[k] > st.start) v.accNew[k] = st.start;
    c.sends = c.sends.filter(f => f.made < st.start);
    for (const f of c.sends) if (f.offOn >= st.start) { delete f.off; delete f.offOn; }
    c.dues = c.dues.filter(p => p.made < st.start);
    for (const p of c.dues) { const f = c.sends.find(f => !f.off && f.rows.some(r => r.dues.includes(p.no))); if (f) p.send = f.no; else delete p.send; }
    delete c.pos; delete c.ask;
    // 直した加工の内容は残るので、設計変更の記録と番号も残す。要らなくなった分だけは、作る前に戻るので本数を元に戻し、記録から外す
    for (const r of c.revs) { r.rows = r.rows.filter(x => x.k !== 'void'); for (const k of ['d', 'got']) if (r[k] > st.start) r[k] = st.start; if (r.sellBy?.d > st.start) r.sellBy.d = st.start; }
    c.revs = c.revs.filter(r => r.rows.length);
    c.replies = c.replies.filter(r => r.made < st.start);
    for (const r of c.replies) if (!c.replies.some(x => x.no === r.no && x.v === r.off)) r.off = 0;
    for (const a of c.replies.flatMap(r => r.agree)) if (a.d > st.start) a.d = st.start;
    for (const a of c.replies.flatMap(r => [...(r.skips || []), r.skip || {}])) if (a.d > st.start) a.d = st.start; // 直した出荷日は残るので、了承の記録も残す
    c.replyOk = {};
    c.defects = [];
    c.defSeq = 0;
    c.events = c.events.filter(e => e.date >= c.date);
    syncHours(c);
    c.now = c.hours.open;
    // 在庫。最初の本数に戻し、発注点と置き場は今の設定を使う
    const old = c.stock;
    c.stock = base.stock.map(s => {
      const x = old.find(y => y.dia === s.dia && y.len === s.len && y.g === s.g), at = {};
      for (const p in s.at) { const to = places.has(p) ? p : ''; at[to] = (at[to] || 0) + s.at[p]; }
      return { ...s, at, home: x ? x.home : places.has(s.home) ? s.home : '', min: x ? x.min : s.min };
    });
    for (const s of old) if (!s.off && !c.stock.some(x => x.dia === s.dia && x.len === s.len && x.g === s.g)) c.stock.push({ ...s, qty: 0, at: {} });
    for (const s of c.sites) {
      // 出荷した時に写した出荷先の単価は消す（現場だけに決めた売値は残す）
      if (s.shippedAt && s.sell?.kind === 'ton' && s.sell.v === byId(c.clients, s.client)?.price && !c.quotes.some(q => q.site === groupId(s))) s.sell = null; // 見積から受注した現場の売値は、見積で決めたものなので残す
      Object.assign(s, { shippedAt: null, load: {}, trip: 1, note: null });
      for (const k of ['shippedOn', 'billed', 'noBill', 'cost']) delete s[k];
    }
    c.machines = c.machines.filter(m => !m.gone).map(({ deny, want, ours, pace, goal, blind, cnt, man, ...m }) => ({ ...m, queue: [], cur: null, last: null, chkAt: null, setupLeft: 0, stop: null, status: 'idle', log: [] }));
    const first = { j1: 'a1', j2: 'a1', j3: 'a1', j4: 'a2', j5: 'a2' }, jobs = c.jobs.sort((a, b) => a.id.slice(1) - b.id.slice(1));
    c.jobs = [];
    for (const j of jobs) {
      const n = { issued: null, doneAt: null, steps: [], tagged: false }, r = routeFor(c, j);
      for (const k of ['id', 'siteId', 'part', 'shape', 'dia', 'g', 'dims', 'count', 'len', 'day', 'fixed', 'via', 'per', 'root', 'nos', 'of', 'rev']) if (j[k] !== undefined) n[k] = j[k];
      if (n.rev) { // 記録から外れた改訂の印は、残っている一番新しい改訂に合わせる
        const l = c.revs.filter(r => r.group === groupId(byId(c.sites, j.siteId)) && r.rows.some(x => x.k !== 'del' && x.tag === tagNo(j)));
        if (l.length) n.rev = Math.max(...l.map(r => r.no)); else delete n.rev;
      }
      if (j.void) { n.count += j.void; n.per = autoPer(c, n); }
      if (!r) throw new Error(`時間を戻せません。${routeError(c, j)}`);
      assign(c, n, r, j.fixed ? j.steps[0].machineId : first[j.id]);
      c.jobs.push(n);
    }
    opening(c);
    return c;
  }
  function sample(date = '2026-01-01', set = {}) {
    const h = (a, b = 0) => a * 3600 + b * 60;
    const ops = { a1: '佐藤', a2: '田中', c1: '佐藤', b1: '鈴木' };
    const m = (id, name, kind, max, sec) => ({ id, name, op: ops[id], kind, max, sec, queue: [], cur: null, setupLeft: 0, stop: null, status: 'idle', log: [] });
    const st = {
      v: 1, date, start: date, now: OPEN, seq: 0, ops: ['佐藤', '田中', '鈴木'], records: [], errors: [],
      sites: [
        { id: 's1', name: '第二小学校 増築', due: set.due1 ?? h(15, 30), shippedAt: null, date },
        { id: 's2', name: '駅前マンション 3階', due: h(16, 30), shippedAt: null, date },
        { id: 's3', name: 'みなと倉庫 基礎', due: h(17), shippedAt: null, date },
      ],
      machines: [m('a1', '切曲機 1号', 'auto', 16, 30), m('a2', '切曲機 2号', 'auto', 13, 30), m('c1', '切断機', 'cut', 25, 12), m('b1', '曲げ機', 'bend', 25, 40)],
      jobs: [], moves: [],
      stock: [[10, 6000, 420], [10, 8000, 90], [13, 6000, 160], [13, 7000, 180], [13, 11000, 190], [16, 7000, 60], [16, 12000, 90], [19, 5500, 40], [22, 9000, 45], [25, 6000, 95]]
        .map(([dia, len, qty]) => ({ dia, len, qty })),
    };
    st.stock.push({ dia: 22, len: 3000, qty: 4, off: true, place: 'D-1' }, { dia: 25, len: 2500, qty: 6, off: true, place: 'D-1' });
    st.stock.push({ dia: 25, len: 6000, g: 'SD390', qty: 30, min: 10, place: 'C-3' });
    st.multi = set.multi; st.prep = set.prep ?? 900; st.prepPer = set.prep === undefined ? 120 : 0;
    // 形と太さごとの1本の時間（見本の値）。曲げる所が多い形、太いものほど長い。全部の組み合わせに入れる（空だと「基本」に戻り、細いほうが遅くなることがある）
    if (!set.cal) {
      const auto = { I: 14, L: 18, V: 18, K: 20, U: 22, Z: 24, W: 26, C: 27, M: 29, H: 30 }, bend = { L: 1, V: 1, K: 1.1, U: 1.47, Z: 1.55, W: 1.65, C: 1.7, M: 1.85, H: 2 };
      const all = (by, dias, f) => Object.fromEntries(Object.keys(by).flatMap(k => dias.map((d, i) => [k + d, Math.round(f(by[k], i))]))), on = (id, secs) => { st.machines.find(x => x.id === id).secs = secs; };
      on('a1', all(auto, [10, 13, 16], (x, i) => x + 2 * i));
      on('a2', all(auto, [10, 13], (x, i) => x + 2 + 2 * i));
      on('c1', { 10: 8, 13: 9, 16: 10, 19: 11, 22: 12, 25: 14 });
      on('b1', all(bend, DIAS.slice(0, 6), (x, i) => x * [28, 30, 32, 34, 38, 44][i]));
    }
    st.cal = set.cal || { week: [0], hol: true, ex: {} };
    // 見本の年末年始の休み（12/29〜1/3）
    const nen = [-1, 0].flatMap(k => Array.from({ length: 6 }, (_, i) => addDays(+date.slice(0, 4) + k + '-12-29', i))).filter(d => d >= date);
    if (!set.cal) for (const d of nen) st.cal.ex[d] = true;
    if (isOff(st, date)) st.cal.ex[date] = false; // 休みの日に開いても、見本の1日は動かす
    st.base = { open: OPEN, close: set.close || CLOSE, lunch: [...LUNCH] };
    if (set.cal) for (const x of st.machines) x.setup = x.setShape = x.setSame = SETUP; // テスト用。段取りはいつも同じ
    upgrade(st);
    if (!set.due1) Object.assign(st.sites[2], { date: nextWorkDay(st), due: h(13) }); // 次に働く日に出す現場
    for (const [op, no] of [['佐藤', ['b1']], ['田中', ['c1', 'b1']], ['鈴木', ['a1', 'a2']]]) for (const id of no) setSkill(st, op, id, { can: false });
    // 実在の会社と間違えないよう、見本と分かる名前にする
    st.own = { name: '見本鉄筋加工', addr: '見本県見本市工場町1-1', tel: '000-0000-0000', reg: '', bank: '' };
    ['見本建設', '見本工務店'].forEach((n, i) => { addParty(st, 'clients', n).price = [180000, 170000][i]; });
    ['k1', 'k2', 'k1'].forEach((k, i) => { st.sites[i].client = k; });
    addParty(st, 'vendors', '見本鋼材').lead = 2;
    addParty(st, 'vendors', '見本スチール').lead = 1;
    [...st.clients, ...st.vendors].forEach((p, i) => Object.assign(p, { addr: '見本県見本市' + ['中央1-2-3', '北町4-5', '港町6-7', '東町8-9'][i], person: '見本 担当' + 'ABCD'[i], tel: '000-0000-000' + (i + 1), mail: `sample${i + 1}@example.com` }));
    ['見本県見本市学園町1-1', '見本県見本市駅前2-2', '見本県見本市港町3-3'].forEach((addr, i) => Object.assign(st.sites[i], { addr, tel: '000-1111-000' + (i + 1) }));
    if (set.cal) for (const v of st.vendors) Object.assign(v, { off: [], hol: false });
    else for (const v of st.vendors) v.ex = [...nen];
    // 単価はどれも見本の値。同じ材料を2社が扱う例も入れておく（見本スチールは高いが1日早い）
    const yen = { 10: 112000, 13: 108000, 16: 106000, 19: 107000, 22: 107000, 25: 109000 };
    for (const s of st.stock) if (!s.off) addItem(st, s.dia <= 16 ? 'v3' : 'v4', s.dia, s.len, yen[s.dia] + (s.g === 'SD390' ? 5000 : 0), s.g);
    addItem(st, 'v4', 13, 6000, 114000);
    addItem(st, 'v4', 16, 7000, 111000);
    // いまある在庫の入荷の記録。1つだけ、ミルシートがまだ届いていない例にする
    st.lots = st.stock.filter(s => s.qty > 0 && !s.off).map((s, i) => ({ id: ++st.lotSeq, d: addDays(date, -3), t: OPEN, dia: s.dia, len: s.len, g: s.g, qty: s.qty, left: s.qty, heat: `H${s.dia}-${String(i + 1).padStart(3, '0')}`, cert: s.dia === 25 ? '' : `見本${i + 1}`, sheet: s.dia !== 25, vendor: s.dia <= 16 ? '見本鋼材' : '見本スチール', po: '', vid: s.dia <= 16 ? 'v3' : 'v4', price: byId(st.vendors, s.dia <= 16 ? 'v3' : 'v4').items.find(x => x.dia === s.dia && x.len === s.len && x.g === s.g)?.price ?? null }));
    // 前から残っている端材。1つは、長く使われていない例にする
    for (const s of st.stock) if (s.off) st.lots.push({ id: ++st.lotSeq, off: true, d: addDays(date, s.dia === 25 ? -48 : -12), dia: s.dia, len: s.len, g: s.g, qty: s.qty, left: s.qty, src: [0] });
    // 口座はどれも架空（実在しない銀行の番号 9999）
    for (const [i, h] of [[0, 'ﾐﾎﾝｺｳｻﾞｲ'], [1, 'ﾐﾎﾝｽﾁ-ﾙ']]) Object.assign(st.vendors[i].acc, { bank: '9999', bankName: 'ﾐﾎﾝ', branch: '00' + (i + 1), branchName: ['ﾋｶﾞｼ', 'ﾐﾅﾄ'][i], kind: '2', num: '000000' + (i + 1), holder: 'ｶ)' + h });
    Object.assign(st.payer, { code: '0000000001', bank: '9999', bankName: 'ﾐﾎﾝ', branch: '009', branchName: 'ﾎﾝﾃﾝ', kind: '2', num: '0000009', holder: 'ｶ)ﾐﾎﾝﾃﾂｷﾝｶｺｳ' });
    const add = (siteId, part, shape, dia, dims, count, f) => addJob(st, { siteId, part, shape, dia, dims, count }, f);
    add('s2', '梁 あばら筋', 'H', 13, [400, 700], 320, 'a1');
    add('s3', 'ベース筋', 'U', 16, [300, 1800, 300], 260, 'a1');
    add('s1', '柱 帯筋', 'H', 10, [500, 500], 220, 'a1');
    add('s3', '立上り筋', 'L', 13, [900, 250], 400, 'a2');
    add('s2', '幅止め筋', 'U', 10, [120, 380, 120], 300, 'a2');
    add('s1', '柱 主筋', 'I', 22, [4200], 60);
    add('s2', '梁 主筋', 'L', 25, [5600, 400], 80);
    add('s2', 'スラブ筋', 'I', 13, [5400], 300);
    add('s3', '地中梁 主筋', 'L', 19, [4800, 350], 96);
    // 少し先に出す現場。太さが入り混じった順で入っていて、「同じ太さをまとめる」の例になる
    if (!set.cal) {
      const due = { date: quoteDate(st, addDays(st.sites[2].date, 1)), due: h(15) }, s = newSite(st, '市民体育館 改修', due.date, due.due, 'k2');
      Object.assign(s, { addr: '見本県見本市公園町4-4', tel: '000-1111-0004' });
      for (const [part, shape, dia, dims, count] of [['壁 縦筋', 'L', 13, [1500, 200], 80], ['壁 横筋', 'L', 10, [1200, 150], 90], ['開口 補強筋', 'U', 13, [200, 600, 200], 60], ['土間 あばら筋', 'H', 10, [300, 450], 80], ['柱 主筋', 'I', 22, [3800], 12], ['床 差し筋', 'I', 13, [900], 40], ['柱 添え筋', 'L', 22, [1800, 250], 8]]) add(s.id, part, shape, dia, dims, count);
    }
    if (set.dawn) return st; // 始業の時点（rewind で使う）
    opening(st);
    pastBills(st);
    pastDues(st);
    pastReply(st);
    const far = quoteDate(st);
    const items = [
      { part: '柱 帯筋', shape: 'H', dia: 10, dims: [600, 600], count: 240 }, { part: '柱 主筋', shape: 'I', dia: 22, dims: [4000], count: 48 }, { part: '壁筋', shape: 'L', dia: 13, dims: [2400, 200], count: 180 },
    ].map(x => ({ ...x, g: stdG(x.dia) }));
    makeQuote(st, { name: '市民ホール 改修', client: 'k2', date: far, due: h(15), until: quoteUntil(st, far, items), extras: [{ name: '運賃', yen: 15000, fare: true }, { name: '値引き', yen: -5000 }], items });
    return st;
  }

  // 前の営業日に出した納期回答書の見本。次に働く日の現場を、ご希望どおりと答えたもの。材料が足りないので、出し直しの知らせが出ることがある
  function pastReply(st) {
    const s = st.sites[2], x = structuredClone(st);
    let made = addDays(st.date, -1);
    while (isOff(st, made)) made = addDays(made, -1);
    Object.assign(byId(x.clients, s.client), { slack: 0 });
    const r = replyPlan(x, s.id).rows[0], c = byId(st.clients, s.client), ans = { d: s.date, t: s.due };
    st.replies.push({ no: nextNo([], 'N', made), v: 1, group: s.id, made, off: 0, client: c.id, to: c.name, toInfo: contactOf(st, 'clients', c.id), own: { ...st.own }, sales: '見本 営業A', desk: '見本 生産管理B', ono: '見本-0123', quote: '', name: s.name, addr: s.addr, tel: s.tel, ok: null, agree: [], rows: [{ site: s.id, no: 0, of: 0, ask: ans, parts: r.parts, kg: r.kg, ans, truck: '', cond: [], why: '', slot: ans.t + RUN / 2 < 12 * 3600 ? '午前' : '午後' }] });
  }

  // 前の月までの請求書の見本。支払期限を過ぎたもの、入金待ち、手数料を引かれて入ったものを1つずつ。もとの出荷の記録は持たない
  function pastBills(st) {
    const [m1, m2] = [monthEnd(st.date, -1), monthEnd(st.date, -2)];
    for (const [client, date, name, kg, fee] of [['k1', m2, '見本団地 2期', 2100], ['k2', m2, '見本ビル 基礎', 1500, 550], ['k2', m1, '見本倉庫 増築', 2600]]) {
      const c = byId(st.clients, client), yen = Math.round(kg * c.price / 1000), tax = Math.floor(yen * TAX / 100), n = st.bills.filter(b => b.date === date).length + 1, due = payDue(c, date);
      st.bills.push({ no: 'S' + date.replace(/-/g, '') + '-' + n, date, due, client, to: c.name, toInfo: contactOf(st, 'clients', client), own: { ...st.own }, items: [{ site: '', d: addDays(date, -8), note: '', name, kg, price: c.price, yen }], sum: yen, rate: TAX, tax, total: yen + tax, off: false, made: date, pays: fee ? [{ d: due, yen: yen + tax - fee, fee, cut: 0, why: '' }] : [] });
    }
  }

  // ---- カレンダー（iCalendar形式。Outlook・Googleカレンダーなどで取り込める） ----
  // kinds＝ship（出荷と配車）・event（点検など）・arrive（材料の到着）・work（加工の見込み）。時刻は日本時間。金額は入れない
  // done＝今日以降の分は、出荷が済んだものも入れる（Teamsの予定表から消えないように）
  function planEvents(st, kinds, done = false) {
    const out = [], p2 = n => String(n).padStart(2, '0');
    const at = (d, s) => `${addDays(d, Math.floor(s / DAY))}T${p2(Math.floor(s % DAY / 3600))}:${p2(Math.floor(s % 3600 / 60))}:${p2(Math.floor(s % 60))}`;
    const add = (id, title, [start, end, all], desc) => out.push({ uid: `${id}-${st.icsId}`, title, start, end, all: !!all, desc });
    const span = (d, a, b) => [at(d, a), at(d, b)], whole = d => [at(d, 0), at(addDays(d, 1), 0), true], hhmm = t => Math.floor(t / 3600) + ':' + p2(Math.floor(t % 3600 / 60));
    if (kinds.includes('ship')) {
      const inRun = new Set(), info = s => `${siteName(st, s)}（${partyOf(st, 'clients', s.client)}、${(loadOf(st, s.id).kg / 1000).toFixed(1)}t）`;
      for (const x of st.runs) {
        const l = x.sites.map(id => byId(st.sites, id)), fin = runDone(st, x);
        if (x.date < st.date || (fin && !done)) continue;
        for (const s of l) inRun.add(s.id);
        add('run-' + x.id, `${fin ? '出荷済み' : '出荷'} ${byId(st.trucks, x.truck)?.name || 'トラック'} ${l.map(s => siteName(st, s)).join('、')}`, span(x.date, x.t, x.back), [`${hhmm(x.t)}発、${hhmm(x.back)}戻り`, x.driver && '運転 ' + x.driver, ...l.map(info)].filter(Boolean).join('\n'));
      }
      for (const s of st.sites) if ((!s.shippedAt || done) && !inRun.has(s.id) && s.date >= st.date && st.jobs.some(j => j.siteId === s.id)) add('site-' + s.id, (s.shippedAt ? '出荷済み ' : '出荷 ') + siteName(st, s), span(s.date, s.due, s.due + 1800), info(s) + (s.shippedAt ? '' : '\n配車は未定'));
    }
    if (kinds.includes('event')) for (const x of st.events) add('event-' + x.id, x.title, span(x.date, x.a, x.b), x.target ? (x.target === 'all' ? 'すべての機械' : byId(st.machines, x.target)?.name || '機械') + 'を止めます' : '');
    if (kinds.includes('arrive')) for (const o of st.orders) if (o.due && o.due >= st.date) add('order-' + o.id, `材料の入荷 ${matName(o)} ${o.qty}本`, whole(o.due), partyOf(st, 'vendors', o.vendor));
    if (kinds.includes('work')) {
      const segs = [], seen = {};
      forecast(st, segs);
      for (const x of segs) {
        const j = byId(st.jobs, x.id), k = x.m + '-' + x.id;
        seen[k] = (seen[k] || 0) + 1;
        add(`work-${k}-${seen[k]}`, `${byId(st.machines, x.m).name} ${tagNo(j)} ${j.part}`, span(st.date, x.t0, x.t1), `${siteName(st, byId(st.sites, j.siteId))}\n${j.count}本。時刻は見込みです`);
      }
    }
    return out;
  }
  function makeIcs(st, kinds, now) {
    const l = planEvents(st, kinds), utc = d => d.toISOString().replace(/[-:]|\.\d+/g, ''), z = t => utc(new Date(t + '+09:00')), day = t => t.slice(0, 10).replace(/-/g, '');
    if (!l.length) throw new Error('選んだ中に、これからの予定がありません。');
    const txt = s => String(s).replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
    // 1行は75バイトまで。文字の途中では切らない
    const fold = s => { let out = '', n = 0; for (const ch of s) { const c = ch.codePointAt(0), b = c < 128 ? 1 : c < 2048 ? 2 : c < 65536 ? 3 : 4; if (n + b > 74) { out += '\r\n '; n = 1; } out += ch; n += b; } return out; };
    const out = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//efu-board//JA', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:タバネ'];
    for (const x of l) out.push('BEGIN:VEVENT', `UID:${x.uid}@efu-board`, 'DTSTAMP:' + utc(now), 'SEQUENCE:' + Math.floor(now / 60000), ...(x.all ? ['DTSTART;VALUE=DATE:' + day(x.start), 'DTEND;VALUE=DATE:' + day(x.end)] : ['DTSTART:' + z(x.start), 'DTEND:' + z(x.end)]), 'SUMMARY:' + txt(x.title), ...(x.desc ? ['DESCRIPTION:' + txt(x.desc)] : []), 'TRANSP:TRANSPARENT', 'END:VEVENT');
    return { n: l.length, text: [...out, 'END:VCALENDAR', ''].map(fold).join('\r\n') };
  }

  // ---- 納期回答書 ----
  // 見込み（終わる時刻＋出荷の前の準備）に、出荷先ごとの余裕（client.slack、営業日）を足して、お客様に伝える出荷日時を決める。
  // 分納の現場は、全部の回を1枚にまとめる。group＝もとの現場のid
  const DELAY = ['材料の入荷待ち', '加工の混み合い', '工場の休み', '弊社の都合']; // お客様に伝える、遅れの理由。機械の故障などの詳しいことは書かない
  const groupId = s => s.group || s.id;
  // 足りない材料の入荷日（発注中なら予定日、まだなら今日発注したときの入荷日）から加工を始めたときの予定。1回作れば、全部の現場に使える
  function replyCtx(st) {
    const c = structuredClone(st), come = {};
    for (const x of supply(st)) {
      const a = come[x.siteId] ||= { d: '', ok: true, mats: [], lost: [], buy: false }, l = [], v = x.left ? vendorFor(st, x) : '';
      if (x.got) l.push(x.due >= st.date ? x.due : ''); // 予定日を過ぎても届いていない分は、いつ届くか分からない
      if (x.left) { l.push(v ? arrivalDate(st, v) : ''); a.buy = true; }
      const d = l.includes('') ? '' : l.sort().at(-1), j = byId(c.jobs, x.jobId), m = matName(x);
      if (!d) { a.ok = false; if (!a.lost.includes(m)) a.lost.push(m); } else if (d > a.d) a.d = d; // lost＝入荷日の分からない材料
      if (!a.mats.includes(m)) a.mats.push(m);
      receive(c, x.dia, x.len, x.bars, '', '入庫', x.g);
      if (d > j.day) j.day = d;
    }
    const fc = forecast(c);
    let plain = null; // 今日の残業をしなかったとき
    if (st.over && st.over.date === st.date && st.over.close > st.base.close) { c.over = null; syncHours(c); plain = forecast(c); }
    return { come, fc, plain };
  }
  // その回の見込み。can＝出荷できる時刻（分からなければ null）、cond＝見込みの前提
  function replyEst(st, x, s) {
    const jobs = st.jobs.filter(j => j.siteId === s.id), done = jobs.every(jobDone), a = x.come[s.id], cond = [];
    const last = f => (jobs.some(j => f[j.id] == null) ? null : Math.max(st.now, ...jobs.map(j => f[j.id])));
    if (done) return { can: st.now, done, cond };
    const fin = a && !a.ok ? null : last(x.fc);
    if (a) cond.push({ k: 'mat', d: a.ok ? a.d : '', name: (a.ok ? a.mats : a.lost).join('、'), buy: a.buy });
    if (x.plain && fin !== null && (last(x.plain) ?? Infinity) > fin) cond.push({ k: 'over', t: st.over.close });
    const m = st.machines.filter(m => (m.stop || m.status === 'lost') && jobs.some(j => j.steps.some(p => p.machineId === m.id && p.done < j.count)));
    if (m.length) cond.push({ k: 'stop', name: m.map(m => m.name).join('、') });
    return { can: fin === null ? null : fin + prepOf(st, s), done, cond };
  }
  // 見込みに余裕を足した出荷日。時刻は、ご希望の時刻のまま。工場が休みの日にはしない
  function replyDay(st, can, due, slack) {
    let n = Math.max(0, Math.floor(can / DAY));
    const shut = n => hoursOf(st, addDays(st.date, n)).off;
    for (let i = 0; i < 400 && (n * DAY + due < can || shut(n)); i++) n++;
    for (let i = 0; i < 400 && slack > 0; i++) if (!shut(++n)) slack--;
    return n;
  }
  const lastReply = (st, group) => st.replies.find(r => r.group === group && !r.off);
  const at = (d, t) => d + 'T' + String(t).padStart(5, '0'); // 日時の前後を比べる形
  // トラックの大きさと台数。配車がその日に決まっていなければ空
  function replyTruck(st, s, d) {
    const l = runsOf(st, s.id).filter(r => r.date === d), n = {};
    for (const id of new Set(l.map(r => r.truck))) { const t = byId(st.trucks, id); if (t) n[t.name] = (n[t.name] || 0) + 1; }
    const k = Object.keys(n);
    return k.length ? k.map(x => `${x} ${n[x]}台`).join('、') + (l.length > k.reduce((a, x) => a + n[x], 0) ? `（${l.length}便）` : '') : '';
  }
  // いま回答するとしたら、どうなるか。need＝人の確認が要る、ok＝確認済み、sig＝何を確かめたか（変われば、確かめ直し）
  // fast＝余裕を足さず、一番早い日で答える回（人が選ぶ。確認が要る）
  function replyPlan(st, group, x = replyCtx(st), fast = st.replyOk[group]?.fast || []) {
    const sites = st.sites.filter(s => groupId(s) === group && st.jobs.some(j => j.siteId === s.id)).sort((a, b) => dueAt(st, a) - dueAt(st, b) || (a.id < b.id ? -1 : 1)), prev = lastReply(st, group), c = byId(st.clients, sites[0]?.client), many = sites.length > 1;
    const rows = sites.map((s, i) => {
      const jobs = st.jobs.filter(j => j.siteId === s.id), was = prev?.rows.find(r => r.site === s.id), parts = [];
      for (const j of jobs) if (j.count) { const p = parts.find(p => p.part === j.part); if (p) p.n += bundleCount(j); else parts.push({ part: j.part, n: bundleCount(j) }); }
      // 前の回答に合わせて出荷日を直した現場は、もとのご希望を残す
      const moved = was && !was.done && was.ans && was.ans.d === s.date && was.ans.t === s.due, ask = moved ? was.ask : { d: s.date, t: s.due };
      const r = { site: s.id, no: many ? i + 1 : 0, of: many ? sites.length : 0, ask, parts, kg: paperKg(jobs), was: was && was.ans };
      if (s.shippedAt) return { ...r, done: true, ans: { d: s.shippedOn, t: s.shippedAt }, truck: '', cond: [], est: null, late: false, diff: false, why: '' };
      const e = replyEst(st, x, s), due = dueAt(st, s), cond = [...e.cond];
      let ans = null, alt = null;
      if (e.can !== null) {
        // 余裕は、残りの加工にかかる日数（働く日、今日を1日目とする）より長くしない
        let days = 0;
        for (let i = 0; i * DAY < e.can && days < 30; i++) if (!hoursOf(st, addDays(st.date, i)).off) days++;
        const slack = e.done ? 0 : Math.min(c?.slack ?? 0, Math.max(1, days)), n = replyDay(st, e.can, s.due, slack), n0 = replyDay(st, e.can, s.due, 0), full = n * DAY + s.due;
        ans = full <= due || e.can <= due ? { d: s.date, t: s.due } : { d: addDays(st.date, n), t: s.due };
        if (full > due && e.can <= due && !e.done) cond.push({ k: 'tight' });
        // 間に合わないときは、一番早い日と、余裕を足した日から選べる
        if (e.can > due && n0 < n) {
          alt = [{ d: addDays(st.date, n0), t: s.due }, ans];
          if (fast.includes(s.id)) { ans = alt[0]; cond.push({ k: 'tight' }); }
        }
        if (e.done && st.trucks.length && !replyTruck(st, s, ans.d)) cond.push({ k: 'car' }); // すぐ出せる現場は、トラックが決まるかだけが残る
      }
      const late = !!ans && at(ans.d, ans.t) > at(ask.d, ask.t), diff = !!(ans && r.was) && at(ans.d, ans.t) !== at(r.was.d, r.was.t);
      const why = !late && !(diff && at(ans.d, ans.t) > at(r.was.d, r.was.t)) ? '' : e.cond.some(q => q.k === 'mat') ? DELAY[0] : e.cond.some(q => q.k === 'stop') ? DELAY[3] : isOff(st, ask.d) ? DELAY[2] : DELAY[1];
      return { ...r, ans, alt, est: e.can, cond, truck: ans ? replyTruck(st, s, ans.d) : '', late, diff, why };
    });
    const open = rows.filter(r => !r.done), need = open.some(r => r.cond.length);
    const sig = open.map(r => [r.site, r.ask.d, r.ask.t, r.ans && r.ans.d + '+' + r.ans.t, ...r.cond.map(q => q.k + (q.d ?? ''))].join('_')).join('/');
    const bad = !open.length ? 'これから出荷する加工がありません。' : !c ? '出荷先が決まっていません。先に出荷先を決めてください。' : open.some(r => !r.ans) ? '材料の入荷日が分からないので、出荷できる日を計算できません。' : '';
    return { group, sites, rows, need, ok: st.replyOk[group]?.sig === sig ? st.replyOk[group] : null, sig, bad, prev };
  }
  // 「この日で出してよい」。画面で見ていた内容（sig）から変わっていたら断る
  function okReply(st, group, sig, fast = []) {
    const p = replyPlan(st, group, undefined, fast);
    if (p.bad) throw new Error(p.bad);
    if (p.sig !== sig) throw new Error('見込みが変わりました。もう一度、日付を確かめてください。');
    st.replyOk[group] = { sig, fast, d: st.date, t: st.now };
  }
  // 出した時の内容を写す。前の版があれば、同じ番号で版を上げ、前の版に差し替えの印を付ける。whys＝回ごとの理由（選び直したもの）
  function makeReply(st, group, { sales = '', desk = '', ono = '', whys = {}, fast } = {}, sig) {
    const p = replyPlan(st, group, undefined, fast), s = p.sites[0], prev = p.prev, txt = (v, n) => String(v).trim().slice(0, n);
    if (p.bad) throw new Error(p.bad);
    if (sig !== undefined && p.sig !== sig) throw new Error('見込みが変わりました。もう一度、日付を確かめてください。');
    if (p.need && !p.ok) throw new Error('先に「この日で出してよい」を押してください。');
    sales = txt(sales, 20); desk = txt(desk, 20);
    if (!sales || !desk) throw new Error('営業の担当者と、工場の窓口の名前を入れてください。');
    const rows = p.rows.map(({ est, alt, late, diff, was, why, ...r }) => {
      why = why && (whys[r.site] || why);
      if (why && !DELAY.includes(why)) throw new Error('遅れの理由を選んでください。');
      const run = r.done ? null : runsOf(st, r.site).find(x => x.date === r.ans.d), come = r.done ? 0 : run ? (run.t + run.back) / 2 : r.ans.t + RUN / 2; // 着くのは、往復の時間の半分とみなす
      return { ...r, why, slot: r.done ? '' : come < 12 * 3600 ? '午前' : '午後', ...(diff && { was }) };
    });
    const c = byId(st.clients, s.client), q = st.quotes.find(q => q.site === group);
    const r = { no: prev ? prev.no : nextNo(st.replies, 'N', st.date), v: prev ? prev.v + 1 : 1, group, made: st.date, off: 0, client: c.id, to: c.name, toInfo: contactOf(st, 'clients', c.id), own: { ...st.own }, sales, desk, ono: txt(ono, 30), quote: q ? q.no : '', name: s.name, addr: s.addr, tel: s.tel, ok: p.need ? { d: p.ok.d, t: p.ok.t } : null, agree: [], rows, rev: revNow(st, group), ...(prev && { re: { v: prev.v, made: prev.made } }) };
    if (prev) prev.off = r.v;
    delete st.replyOk[group];
    st.replies.push(r);
    return r;
  }
  // 回答した日で、お客様と話がついた。工場の出荷日もその日にし、いつ誰に了承をもらったかを回答書に残す
  function agreeReply(st, group, siteId, { d, person = '' } = {}) {
    const r = lastReply(st, group), x = r && r.rows.find(x => x.site === siteId && !x.done), s = byId(st.sites, siteId);
    if (!x || !s) throw new Error('この現場の回答が見つかりません。');
    if (!okDate(d) || d < r.made || d > st.date) throw new Error('了承をもらった日は、回答書を出した日から今日までの日を入れてください。');
    const from = { d: s.date, t: s.due };
    setSite(st, siteId, { ...s, date: x.ans.d, due: x.ans.t });
    r.agree.push({ site: siteId, d, person: String(person).trim().slice(0, 30), from, to: { ...x.ans } });
  }
  // 出した回答より遅れそうなもの。late＝遅れそうな回、lost＝出荷できる日が計算できない回、more＝回答に入っていない回
  // 日付が変わらない改訂は、電話などで伝えて、回答書を出し直さないことにできる。次の改訂では、また知らせる
  function skipReply(st, group, { d = '', person = '' } = {}) {
    const r = lastReply(st, group), s = replySlips(st).find(x => x.r === r && x.rev);
    if (!s) throw new Error('出し直しが必要な改訂はありません。');
    if (!s.same) throw new Error('出荷の日付が変わるので、回答書を出し直してください。');
    if (!okDate(d) || d < r.made || d > st.date) throw new Error('伝えた日は、回答書を出した日から今日までの日を入れてください。');
    person = String(person).trim().slice(0, 30);
    if (!person) throw new Error('伝えた相手を入れてください。分からなければ「不明」と入れてください。');
    (r.skips ||= []).push(r.skip = { no: s.rev, d, person });
  }
  function replySlips(st, x) {
    return st.replies.filter(r => !r.off).flatMap(r => {
      const l = st.sites.filter(s => groupId(s) === r.group && !s.shippedAt && st.jobs.some(j => j.siteId === s.id)), late = [], lost = [], more = [], v = revNow(st, r.group), rev = l.length && v && v.no !== r.rev?.no && v.no !== r.skip?.no ? v.no : 0;
      if (l.length) x ||= replyCtx(st);
      for (const s of l) {
        const a = r.rows.find(y => y.site === s.id && !y.done)?.ans;
        if (!a) { more.push(s.id); continue; }
        const e = replyEst(st, x, s), lim = (dayNo(a.d) - dayNo(st.date)) * DAY + a.t;
        if (dueAt(st, s) > lim || (e.can !== null && e.can > lim)) late.push(s.id); else if (e.can === null) lost.push(s.id);
      }
      // rev＝出した後に加工帳が改訂された。same＝それでも、答える日付は変わらない
      const same = !!rev && !late.length && !lost.length && !more.length && replyPlan(st, r.group, x).rows.every(y => y.done || (y.ans && !y.diff));
      return late.length || lost.length || more.length || rev ? [{ r, late, lost, more, rev, same }] : [];
    });
  }

  // ---- 設計変更（加工帳の改訂） ----
  // 受注のあとで、お客様の都合などで加工の内容が変わったとき。下書き d は画面が持ち、確定するまで st は変えない
  // d＝{edit: {加工id: {del: true} か 変えたあとの内容}, void: {加工id: {n, to, len}}, add: [足す加工], day（足す加工を同じ日にそろえるか）, v（一式の新しい売値。空なら変えない）}
  // st.revs＝確定した記録 {group, site, no, d, t, got（受けた日）, person, why, draw（図面番号）, ono（注文番号）, rows, before（変える前の加工帳）, kg・sell＝[前, 後]}
  const REV_WHY = ['お客様の設計変更', '数量の見直し', 'こちらの誤り'];
  const specOf = j => ({ part: j.part, shape: j.shape, dia: j.dia, g: j.g, dims: [...j.dims], count: j.count, len: cutLength(j.shape, j.dia, j.dims, j.g) });
  // いちばん新しい改訂の番号と図面番号。出した書類に写す。なければ null
  const revNow = (st, group) => { const r = revsOf(st, group).at(-1); return r ? { no: r.no, draw: r.draw } : null; };
  // 売値が改訂のたびにどう変わったか。{t: いつ, y: 額}。改訂がなければ空
  function sellLog(st, group) {
    const l = revsOf(st, group), s = st.sites.find(s => groupId(s) === group), out = [];
    if (!l.length || !s) return out;
    out.push({ t: `改訂${l[0].no}の前は`, y: l[0].sell[0] }); // 受注の時の額とは限らない（あとで単価を変えていることがある）
    for (const r of l) {
      if (r.sell[0] !== out.at(-1).y) out.push({ t: '単価などの変更で', y: r.sell[0] });
      out.push({ t: `改訂${r.no}で`, y: r.sell[1] });
    }
    const now = sellAll(st, s);
    if (now !== out.at(-1).y) out.push({ t: 'その後の変更で', y: now });
    return out;
  }
  const revsOf = (st, group) => st.revs.filter(r => r.group === group).sort((a, b) => a.no - b.no);
  // 変えられない理由。空なら変えられる
  function revLock(st, j) {
    if (byId(st.sites, j.siteId).shippedAt) return '出荷が終わっています';
    if (loadedAny(st, j)) return '積み込みを始めています';
    if (jobDone(j)) return '加工が終わっています';
    if (started(st, j)) return 'もう始めています';
    return j.nos ? '分納で束を分けています。1つの回に戻すと変えられます' : '';
  }
  // 終わった加工は、要らなくなった本数を記録できる
  const canVoid = (st, j) => jobDone(j) && j.count > 0 && !j.nos && !loadedAny(st, j) && !byId(st.sites, j.siteId).shippedAt;
  const sameSpec = (a, b) => ['part', 'shape', 'dia', 'g', 'count'].every(k => a[k] === b[k]) && a.dims.join() === b.dims.join();
  // 足す加工をそろえる日。同じ回の、まだ始めていない加工に決めてある日のうち、一番早い日
  const revDay = (st, siteId) => st.jobs.filter(j => j.siteId === siteId && !started(st, j) && j.day > st.date).map(j => j.day).sort()[0] || '';
  // 下書きを st に当てる。rows＝変わった行、blocked＝下書きのあとに始まったなどで、変えられなかった行
  function applyRev(st, siteId, d) {
    const site = byId(st.sites, siteId), no = (revsOf(st, groupId(site)).at(-1)?.no || 0) + 1, rows = [], blocked = [], plus = [...(d.add || [])], day = d.day ? revDay(st, siteId) : '';
    const fix = x => ({ ...x, part: String(x.part || '').trim().slice(0, 20) || SHAPES[x.shape].name });
    const check = x => { const e = checkSpec(x) || routeError(st, x); if (e) throw new Error(`${x.part}：${e}`); };
    const drop = j => { st.jobs = st.jobs.filter(x => x !== j); for (const m of st.machines) m.queue = m.queue.filter(x => x !== j.id); };
    const mark = j => { if (j.tagged) j.retag = true; j.tagged = false; j.rev = no; }; // 前の絵符は使えない
    const mine = id => { const j = byId(st.jobs, id); return j && j.siteId === siteId ? j : null; };
    for (const id in d.edit) {
      const j = mine(id), e = d.edit[id];
      if (!j) continue;
      const was = specOf(j), base = { job: id, tag: tagNo(j), was, tagged: j.tagged || !!j.retag }, lock = revLock(st, j);
      if (!e.del && sameSpec(fix(e), was)) continue;
      if (lock) { blocked.push({ job: id, tag: tagNo(j), part: j.part, why: lock }); continue; }
      if (e.del) { drop(j); rows.push({ k: 'del', ...base }); continue; }
      const n = fix({ part: e.part, shape: e.shape, dia: e.dia, g: e.g, dims: [...e.dims], count: e.count, via: j.via });
      check(n);
      if (n.shape !== was.shape) { drop(j); rows.push({ k: 'del', ...base }); plus.push({ ...n, via: '' }); continue; } // 形が変わると工程も変わるので、消して足す
      // 増えた本数は、新しい番号の加工として足す（もとの絵符と束の分け方を変えないため）
      if (n.count > was.count) { plus.push({ ...n, count: n.count - was.count, via: '' }); n.count = was.count; }
      if (sameSpec(n, was)) continue;
      const only = sameSpec({ ...n, count: was.count, part: was.part }, was);
      Object.assign(j, { part: n.part, dia: n.dia, g: n.g, dims: n.dims, count: n.count });
      j.len = cutLength(j.shape, j.dia, j.dims, j.g);
      if (j.fixed) {
        const now = j.steps.map(s => byId(st.machines, s.machineId)).filter(m => m.kind !== 'hand');
        if (!waysOf(st, j).some(w => w.join() === now.map(m => m.id).join())) throw new Error(`${tagNo(j)} ${j.part}は、決めてある機械（${now.map(m => m.name).join('、')}）では加工できません。先に「加工の予定」で、機械を決め直してください。`);
      } else assign(st, j, routeFor(st, j));
      j.per = only ? Math.min(j.per, j.count) : autoPer(st, j);
      mark(j);
      rows.push({ k: 'chg', ...base, now: specOf(j) });
    }
    for (const id in d.void) {
      const j = mine(id), { n, to, len = 0 } = d.void[id];
      if (!j) continue;
      if (!canVoid(st, j)) { blocked.push({ job: id, tag: tagNo(j), part: j.part, why: revLock(st, j) || 'まだ加工が終わっていません' }); continue; }
      if (!Number.isInteger(n) || n < 1 || n > j.count) throw new Error(`${tagNo(j)} ${j.part}：要らなくなった本数は、1〜${j.count}の整数で入れてください。`);
      if (to === 'cut' ? !Number.isInteger(len) || len % 100 || len < st.keep || len > j.len : to !== 'scrap') throw new Error(`${tagNo(j)} ${j.part}：端材の長さは、${st.keep}〜${Math.floor(j.len / 100) * 100}mmで、100mm単位で入れてください。`);
      const was = specOf(j), tagged = j.tagged || !!j.retag;
      j.count -= n; j.void = (j.void || 0) + n;
      for (const s of j.steps) s.done = s.prog = j.count;
      j.per = Math.min(j.per, j.count) || j.per;
      if (to === 'cut') { addOffcut(st, j.dia, len, n, `設計変更で要らなくなった端材（${j.part}）`, undefined, j.g, j); j.offcuts = [...(j.offcuts || []), { len, qty: n, back: true, void: true }]; }
      mark(j);
      if (!j.count) delete j.retag; // 出し直す絵符はない
      const p = issuedTon(st, j), left = n * (j.len - (to === 'cut' ? len : 0)) / 1000 * WEIGHT[j.dia]; // left＝くずになった重さ
      rows.push({ k: 'void', job: id, tag: tagNo(j), was, now: specOf(j), n, to, len: to === 'cut' ? len : 0, tagged, kg: left, ...(p !== null && { yen: Math.round(left / 1000 * p) }) });
    }
    for (const x of plus.map(fix)) {
      check(x);
      const j = addJob(st, { ...x, siteId });
      j.rev = no; j.day = day;
      rows.push({ k: 'add', job: j.id, tag: tagNo(j), now: specOf(j) });
    }
    if (!st.jobs.some(j => j.siteId === siteId && j.count)) throw new Error('加工がなくなります。1件は残してください。');
    if (d.v != null) {
      const g = groupOf(st, site), paid = g.reduce((a, x) => a + (x.billed?.yen || 0), 0);
      if (site.sell?.kind !== 'sum') throw new Error('売値が1tあたりの現場は、重さに合わせて自動で変わります。');
      checkSell({ kind: 'sum', v: d.v });
      if (d.v <= paid) throw new Error(`一式の売値は、もう請求した${paid.toLocaleString('ja-JP')}円より大きい額を入れてください。`);
      for (const x of g) if (!x.billed) x.sell = { kind: 'sum', v: d.v };
    }
    return { no, rows, blocked, day };
  }
  // 売値の合計（分納は全部の回）。1つでも決まっていなければ null
  const sellAll = (st, site) => groupOf(st, site).filter(s => st.jobs.some(j => j.siteId === s.id)).map(s => sellOf(st, s)).reduce((a, y) => (a === null || y === null ? null : a + y), 0);
  // 変えたらどうなるか。st は変えない。sig＝何を見て決めたか（確定のときに、変わっていないか照らす）
  function revCheck(st, siteId, d) {
    const c = structuredClone(st), r = applyRev(c, siteId, d), s0 = byId(st.sites, siteId), s1 = byId(c.sites, siteId), group = groupId(s0), x0 = replyCtx(st), x1 = replyCtx(c);
    const kg = (o, id) => paperKg(o.jobs.filter(j => j.siteId === id)), p0 = replyPlan(st, group, x0).rows.find(x => x.site === siteId), p1 = replyPlan(c, group, x1).rows.find(x => x.site === siteId), said = lastReply(st, group);
    const can = (o, x, id) => replyEst(o, x, byId(o.sites, id)).can, live = st.sites.filter(s => !s.shippedAt && s.id !== siteId && st.jobs.some(j => j.siteId === s.id));
    const others = live.map(s => { const was = can(st, x0, s.id), now = can(c, x1, s.id), lim = dueAt(st, s); return { id: s.id, was, now, late: now !== null && now > lim, fresh: now !== null && now > lim && was !== null && was <= lim }; }).filter(x => (x.was === null) !== (x.now === null) || Math.abs((x.now ?? 0) - (x.was ?? 0)) >= 300);
    const slip = (o, x) => new Set(replySlips(o, x).filter(y => y.r.group !== group).flatMap(y => [...y.late, ...y.lost])), had = slip(st, x0), over = [...slip(c, x1)].filter(id => !had.has(id));
    // 材料。left＝まだ発注していない本数
    const S0 = shortages(st), S1 = shortages(c), sum = (l, k) => l.reduce((m, x) => m.set(matKey(x.dia, x.len, x.g), { ...x, n: (m.get(matKey(x.dia, x.len, x.g))?.n || 0) + x[k] }), new Map());
    const L0 = sum(supply(st, S0), 'left'), L1 = sum(supply(c, S1), 'left'), need0 = sum(S0, 'bars'), need1 = sum(S1, 'bars');
    const short = [...L1].map(([k, x]) => ({ dia: x.dia, g: x.g, len: x.len, bars: x.n - (L0.get(k)?.n || 0) })).filter(x => x.bars > 0).map(x => { const v = vendorFor(st, x); return { ...x, arrive: v ? arrivalDate(st, v) : null }; });
    const spare = [...sum(st.orders, 'qty')].map(([k, o]) => ({ dia: o.dia, g: o.g, len: o.len, bars: Math.max(0, o.n - (need1.get(k)?.n || 0)) - Math.max(0, o.n - (need0.get(k)?.n || 0)) })).filter(x => x.bars > 0);
    const lackers = l => new Set(l.map(x => x.siteId)), lack0 = lackers(S0), lack = [...lackers(S1)].filter(id => !lack0.has(id) && id !== siteId);
    const setSec = o => [...changes(o).values()].reduce((a, x) => a + x.sec, 0);
    const h0 = haulFor(st, s0), h1 = haulFor(c, s1), ng = (o, x, l) => new Set(runsOf(o, siteId).filter(r => !runDone(o, r)).flatMap(r => runCheck(o, r, x.fc, l).issues.filter(i => ['kg', 'area', 'over'].includes(i.k)).map(i => i.text)));
    const n0 = ng(st, x0, S0), cars = [...ng(c, x1, S1)].filter(t => !n0.has(t));
    const c0 = siteCost(st, s0), c1 = siteCost(c, s1), g0 = grossOf(st, s0, c0), g1 = grossOf(c, s1, c1), day = p => p?.ans && p.ans.d + ' ' + p.ans.t;
    const out = {
      ...r, kg: [kg(st, siteId), kg(c, siteId)], can: [p0?.est ?? null, p1?.est ?? null], late: !!p1?.ans && p1.est !== null && p1.est > dueAt(c, s1), ans: [p0?.ans || null, p1?.ans || null], cond: p1?.cond || [],
      said: said ? { no: said.no, v: said.v, ans: said.rows.find(x => x.site === siteId)?.ans || null } : null,
      others, over, short, spare, lack, set: setSec(c) - setSec(st), prep: [prepOf(st, s0), prepOf(c, s1)], cars, trips: [h0?.trips ?? 0, h1?.trips ?? 0], tooBig: !!h1?.over && !h0?.over,
      cost: [c0, c1], gross: [g0, g1], sell: [sellAll(st, s0), sellAll(c, s1)], sum: s0.sell?.kind === 'sum', miss: c1.miss,
      tags: r.rows.filter(x => x.tagged),
      lost: r.rows.filter(x => x.k === 'void').reduce((a, x) => { const j = byId(c.jobs, x.job); return a + defectYen(c, { jobId: j.id, mid: j.steps.at(-1).machineId, at: 'check', n: x.n, to: x.to, len: x.len }); }, 0), // 作り終えて要らなくなった分にかかった額
    };
    out.sig = JSON.stringify([r.rows.map(x => [x.k, x.tag, x.now]), r.blocked.map(x => x.job), day(p1), out.sell[1], short, over, others.filter(x => x.fresh).map(x => x.id)]);
    return out;
  }
  // from〜to に、設計変更で要らなくなって、くずになった重さと材料費（その時の単価）
  function revScrap(st, from, to = st.date) {
    const l = st.revs.filter(r => r.d >= from && r.d <= to).flatMap(r => r.rows).filter(x => x.k === 'void');
    return { kg: l.reduce((a, x) => a + x.kg, 0), yen: l.reduce((a, x) => a + (x.yen ?? 0), 0), miss: l.some(x => x.yen === undefined) };
  }
  // 売値の決め方。{kind, v} か、未登録なら null
  const sellHow = (st, site) => { const v = byId(st.clients, site.client)?.price, s = site.sell || (v != null ? { kind: 'ton', v } : null); return s && { kind: s.kind, v: s.v }; };
  // keep＝一式の売値を、見直したうえで据え置く
  function revise(st, siteId, d, { got = '', person = '', why = '', draw = '', ono = '', sellOn = '', sellBy = '', keep = false } = {}, sig) {
    const site = byId(st.sites, siteId), txt = v => String(v ?? '').trim().slice(0, 30);
    if (!site || site.shippedAt) throw new Error('出荷が終わった現場は変えられません。');
    if (!REV_WHY.includes(why)) throw new Error('変わった理由を選んでください。');
    if (why === REV_WHY[0] && !txt(person)) throw new Error('連絡をくれた人を入れてください。分からなければ「不明」と入れてください。');
    got ||= st.date;
    if (!okDate(got) || got > st.date) throw new Error('変更を受けた日は、今日までの日を入れてください。');
    if (sellOn && (!okDate(sellOn) || sellOn > st.date)) throw new Error('売値を決めた日は、今日までの日を入れてください。');
    const k = revCheck(st, siteId, d);
    if (!k.rows.length) throw new Error(k.blocked.length ? `${k.blocked.map(x => x.tag).join('、')}は、変えられません。ほかに変わった加工もありません。` : '変わった加工がありません。');
    if (sig !== undefined && sig !== k.sig) throw new Error(k.blocked.length ? `下書きのあとに始まった加工などが${k.blocked.length}件あり、その行は変えられません。残りの内容と影響を、もう一度確かめてください。` : '見込みか材料が変わりました。影響をもう一度確かめてください。');
    if (k.sum && d.v == null && !keep) throw new Error('一式の売値を、据え置くか変えるか選んでください。');
    const before = st.jobs.filter(j => j.siteId === siteId).map(j => ({ tag: tagNo(j), ...specOf(j) }));
    const r = applyRev(st, siteId, d);
    const rec = { group: groupId(site), site: siteId, name: site.name, no: r.no, d: st.date, t: st.now, got, person: txt(person), why, draw: txt(draw), ono: txt(ono), rows: r.rows, before, kg: k.kg, sell: k.sell, how: sellHow(st, site), ...(k.sum && d.v == null && { keep: true }), ...(d.v != null && { sellBy: { d: sellOn || st.date, person: txt(sellBy) } }) };
    st.revs.push(rec);
    return rec;
  }

  // ---- バックアップ ----
  const APP = 'efu-board';
  const makeBackup = (st, at) => JSON.stringify({ app: APP, at, state: st });
  // 人が入れる文字の欄。画面では必ず esc() する。これ以外の欄に < > " があるファイルは、作り変えられたものとみなして断る
  const TEXT = new Set(['name', 'addr', 'tel', 'bank', 'person', 'mail', 'heat', 'cert', 'part', 'driver', 'title', 'why', 'reason', 'p', 'place', 'op', 'ops', 'vendor', 'truck', 'client', 'to', 'incl', 'sales', 'desk', 'ono', 'draw', 'cause', 'what', 'who']);
  // バックアップの中身を確かめ、今の形にそろえて返す。だめなら理由を投げる
  function readBackup(text) {
    let b;
    try { b = JSON.parse(text); } catch { throw new Error('バックアップのファイルとして読めませんでした。ファイルが途中で切れているか、別のファイルです。'); }
    if (!b || b.app !== APP || !b.state || b.state.v !== 1) throw new Error('タバネのバックアップではありません。');
    const st = b.state, bad = () => { throw new Error('バックアップの中身が壊れているので、戻せません。'); };
    const walk = (v, k) => {
      if (typeof v === 'string') { if (/[<>"]/.test(v) && !TEXT.has(k)) bad(); }
      else if (Array.isArray(v)) for (const x of v) walk(x, k);
      else if (v && typeof v === 'object') for (const q of Object.keys(v)) { if (/[<>"]/.test(q) || q === '__proto__') bad(); walk(v[q], q); }
    };
    walk(st, '');
    try {
      upgrade(st);
      const ids = k => new Set(st[k].map(x => x.id)), has = (s, x) => !x || s.has(x), S = ids('sites'), M = ids('machines'), J = ids('jobs'), C = ids('clients'), V = ids('vendors'), T = ids('trucks');
      if (!okDate(st.date) || !okDate(st.start) || st.start > st.date || !(st.now >= 0 && st.now <= DAY) || !st.machines.length) bad();
      if (!st.jobs.every(j => S.has(j.siteId) && Object.hasOwn(SHAPES, j.shape) && j.dims.length === SHAPES[j.shape].dims.length && WEIGHT[j.dia] && GRADES.includes(j.g) && j.steps.every(s => M.has(s.machineId)))) bad();
      if (![...st.stock, ...st.orders, ...st.vendors.flatMap(v => v.items)].every(x => WEIGHT[x.dia] && GRADES.includes(x.g))) bad();
      if (!st.lots.every(x => Number.isInteger(x.id) && WEIGHT[x.dia] && GRADES.includes(x.g) && okDate(x.d) && [x.len, x.qty, x.left].every(n => Number.isInteger(n) && n >= 0) && (x.off ? Array.isArray(x.src) && x.src.every(i => Number.isInteger(i) && i < x.id) : typeof x.heat === 'string' && typeof x.cert === 'string')) || new Set(st.lots.map(x => x.id)).size !== st.lots.length || !st.jobs.every(j => (j.heat === undefined || typeof j.heat === 'string') && (j.lots === undefined || Array.isArray(j.lots)))) bad();
      if (!st.quotes.every(q => ['open', 'won', 'lost'].includes(q.state) && (q.state !== 'open' || C.has(q.client)) && okDate(q.date) && okDate(q.until) && okDate(q.made) && (!q.wait || q.wait === '?' || okDate(q.wait)) && [q.due, q.kg, q.sum, q.tax, q.total].every(Number.isFinite) && checkExtras(q.extras) && q.items.every(x => [x.v, x.yen].every(y => y === undefined || Number.isInteger(y))) && ['ton', 'sum'].includes(q.sell.kind) && q.items.length && q.items.every(x => Object.hasOwn(SHAPES, x.shape) && GRADES.includes(x.g) && !checkSpec(x)))) bad();
      if (!st.clients.every(c => PAY_DAYS.includes(c.close) && PAY_DAYS.includes(c.payD) && PAY_M[c.payM]) || !st.bills.every(b => okDate(b.date) && okDate(b.due) && Number.isInteger(b.total) && b.pays.every(x => okDate(x.d) && Number.isInteger(x.yen) && x.yen > 0 && [x.fee, x.cut].every(n => Number.isInteger(n) && n >= 0)) && paidOf(b) <= b.total)) bad();
      const pair = x => x && okDate(x.d) && x.t >= 0 && x.t < DAY;
      if (!st.clients.every(c => Number.isInteger(c.slack) && c.slack >= 0 && c.slack <= 30) || !Object.values(st.replyOk).every(x => typeof x.sig === 'string' && Array.isArray(x.fast) && pair(x))) bad();
      if (!st.replies.every(r => typeof r.no === 'string' && okDate(r.made) && Number.isInteger(r.v) && r.v > 0 && (r.v === 1 ? !r.re : r.re && okDate(r.re.made)) && (r.off ? r.off === r.v + 1 && st.replies.filter(x => x.no === r.no && x.v === r.off && x.group === r.group).length === 1 : !st.replies.some(x => x !== r && x.group === r.group && !x.off)) && r.rows.length && r.agree.every(a => okDate(a.d) && typeof a.person === 'string' && pair(a.from) && pair(a.to)) && r.rows.every(x => pair(x.ask) && pair(x.ans) && (!x.was || pair(x.was)) && Number.isFinite(x.kg) && x.parts.every(p => Number.isInteger(p.n)) && x.cond.every(q => (!q.d || okDate(q.d)) && (q.t === undefined || Number.isFinite(q.t))) && (!x.why || DELAY.includes(x.why)))) || new Set(st.replies.map(r => r.no + '/' + r.v)).size !== st.replies.length) bad();
      const spec = x => x && typeof x.part === 'string' && Object.hasOwn(SHAPES, x.shape) && WEIGHT[x.dia] && GRADES.includes(x.g) && x.dims.length === SHAPES[x.shape].dims.length && [...x.dims, x.count, x.len].every(Number.isFinite);
      const revOk = v => !v || (Number.isInteger(v.no) && v.no > 0 && typeof v.draw === 'string');
      const skOk = a => Number.isInteger(a.no) && a.no > 0 && okDate(a.d) && typeof a.person === 'string';
      if (!st.replies.every(r => !r.skip || (skOk(r.skip) && Array.isArray(r.skips) && r.skips.every(skOk)))) bad();
      if (!st.replies.every(r => revOk(r.rev)) || !st.sites.every(s => revOk(s.note?.rev))) bad();
      if (!st.revs.every(r => S.has(r.site) && [r.d, r.got].every(okDate) && Number.isInteger(r.no) && r.no > 0 && REV_WHY.includes(r.why) && (!r.how || (['ton', 'sum'].includes(r.how.kind) && Number.isInteger(r.how.v))) && [r.person, r.draw, r.ono, r.name].every(x => typeof x === 'string') && r.kg.every(Number.isFinite) && r.sell.every(x => x === null || Number.isInteger(x)) && r.before.every(x => spec(x) && typeof x.tag === 'string') && r.rows.every(x => typeof x.tag === 'string' && (x.k === 'add' || spec(x.was)) && (x.k === 'del' || spec(x.now)) && ['add', 'del', 'chg', 'void'].includes(x.k) && (x.k !== 'void' || (J.has(x.job) && Number.isFinite(x.kg) && Number.isInteger(x.yen ?? 0) && Number.isInteger(x.n) && x.n > 0 && ['scrap', 'cut'].includes(x.to))))) || new Set(st.revs.map(r => r.group + '/' + r.no)).size !== st.revs.length || !st.jobs.every(j => Number.isInteger(j.void ?? 0) && (j.void ?? 0) >= 0 && (j.rev === undefined || Number.isInteger(j.rev)))) bad();
      const accOk = a => /^(\d{4})?$/.test(a.bank) && /^(\d{3})?$/.test(a.branch) && /^(\d{7})?$/.test(a.num) && ACC_KIND[a.kind] && [[a.bankName, 15], [a.branchName, 15], [a.holder, 40]].every(([v, n]) => bankKana(v, n, '') === v);
      if (![...st.clients, ...st.vendors].every(c => PAY_DAYS.includes(c.close) && PAY_DAYS.includes(c.payD) && PAY_M[c.payM]) || !st.vendors.every(v => accOk(v.acc) && (!v.accNew || (accOk(v.accNew.old) && okDate(v.accNew.d) && (v.accNew.ok === '' || okDate(v.accNew.ok))))) || !(Number.isInteger(st.payer.fee) && st.payer.fee >= 0) || !accOk(st.payer) || !/^(\d{10})?$/.test(st.payer.code)) bad();
      if (!st.dues.every(p => [p.close, p.due, p.made].every(okDate) && okYen(p.total, 9999999999) && p.items.every(x => WEIGHT[x.dia] && GRADES.includes(x.g)) && (p.send ? st.sends.some(f => f.no === p.send && !f.off) : V.has(p.vendor)))) bad();
      const D = new Map(st.dues.map(p => [p.no, p])), L = new Map(st.lots.map(x => [x.id, x]));
      if (D.size !== st.dues.length || !st.lots.every(x => x.off || ((x.due ? D.get(x.due)?.items.some(i => i.lot === x.id) : has(V, x.vid)) && (x.price === null || okYen(x.price, 9999999)) && (!x.noPay || (!x.due && okDate(x.noPay.d) && typeof x.noPay.why === 'string' && x.noPay.why !== '')))) || !st.dues.every(p => p.items.every(i => i.lot === undefined || L.get(i.lot)?.due === p.no))) bad();
      const paid = st.sends.filter(f => !f.off).flatMap(f => f.rows.flatMap(r => r.dues.map(no => [no, f.no])));
      if (!paid.every(([no, f]) => D.get(no)?.send === f) || paid.length !== st.dues.filter(p => p.send).length) bad();
      for (const f of st.sends) { if (![f.on, f.made].every(okDate) || !accOk(f.payer) || !f.rows.every(r => accOk(r.acc)) || f.total !== f.rows.reduce((a, r) => a + r.yen, 0)) bad(); zengin(f); }
      if (!st.machines.every(m => /^[a-z]\d{1,6}$/.test(m.id) && (m.kind === 'hand' || (Object.hasOwn(KINDS, m.kind) && MAKERS.includes(m.maker)))) || M.size !== st.machines.length || !st.machines.some(m => m.kind !== 'hand' && m.on)) bad();
      if (!st.machines.every(m => [m.setup, m.setShape, m.setSame].every(n => Number.isInteger(n) && n >= 0 && n <= 7200) && (!m.last || (WEIGHT[m.last.dia] && Object.hasOwn(SHAPES, m.last.shape) && GRADES.includes(m.last.g)))) || !st.jobs.every(j => j.steps.every(s => !s.set || (Number.isInteger(s.set.sec) && s.set.sec >= 0)))) bad();
      if (!st.defects.every(x => J.has(x.jobId) && M.has(x.mid) && okDate(x.d) && Number.isInteger(x.n) && x.n > 0 && DEFECT.includes(x.why) && Object.hasOwn(FOUND, x.at) && ['scrap', 'cut', 'keep', 'part', ''].includes(x.to) && Number.isInteger(x.len) && x.len >= 0 && (x.at === 'site' ? Object.hasOwn(OURS, x.ours) && Object.hasOwn(FEE, x.fee) && okDate(x.madeOn) && !!byId(st.sites, byId(st.jobs, x.jobId).siteId)?.shippedAt : x.ours === undefined && x.fee === undefined && x.madeOn === undefined)) || !Number.isInteger(st.defSeq) || ![st.first.on, st.first.auto].every(x => typeof x === 'boolean') || !st.jobs.every(j => [j.redo ?? 0, j.more ?? 0, ...j.steps.map(s => s.ng ?? 0)].every(n => Number.isInteger(n) && n >= 0) && (j.more ?? 0) <= j.count)) bad();
      const fx = new Map();
      if (!st.defects.every(x => {
        const f = x.fix;
        if (f === undefined) return true;
        const key = JSON.stringify([x.why, x.mid, f.m4, f.cause, f.what, f.who, f.due, f.done, f.seq]), same = fx.get(f.no) ?? key;
        fx.set(f.no, same);
        return Number.isInteger(f.no) && Number.isInteger(f.seq) && M4.includes(f.m4) && [f.cause, f.what, f.who].every(v => typeof v === 'string') && f.what !== '' && f.who !== '' && okDate(f.due) && (f.done === '' || okDate(f.done)) && same === key;
      }) || new Set(st.defects.map(x => x.id)).size !== st.defects.length) bad();
      if (!Number.isInteger(st.offDays) || st.offDays < 1 || st.offDays > 365 || !(st.moves || []).every(m => !m.off || (WEIGHT[m.dia] && okDate(m.d) && Number.isFinite(m.qty) && Number.isFinite(m.len) && (m.k === undefined || ['use', 'back', 'scrap'].includes(m.k)) && (m.from === undefined || okDate(m.from)) && (m.yen === undefined || (Number.isInteger(m.yen) && m.yen >= 0))))) bad();
      if (!st.machines.every(m => has(J, m.cur) && m.queue.every(i => J.has(i)))) bad();
      if (!st.sites.every(s => has(C, s.client) && has(T, s.truck)) || !st.orders.every(o => has(V, o.vendor)) || !st.runs.every(x => T.has(x.truck) && x.sites.every(i => S.has(i)))) bad();
      if (!(st.multi >= 1 && st.multi <= 3) || !(st.prep >= 0 && st.prep <= DAY) || !(st.prepPer >= 0 && st.prepPer <= 1800) || !(st.base.extra >= 0) || !Object.entries(st.cal.ex).every(([d, v]) => okDate(d) && typeof v === 'boolean')) bad();
      weekOk(st.cal.week); for (const v of st.vendors) { weekOk(v.off); if (!Array.isArray(v.ex) || !v.ex.every(okDate)) bad(); }
      if (!st.machines.every(m => m.sec > 0 && (m.secs === undefined || Object.entries(m.secs).every(([k, s]) => /^[A-Z]?\d{2}$/.test(k) && Number.isInteger(s) && s >= 1 && s <= 600)))) bad();
      // 計算をひととおり動かして確かめる
      stockRows(st); forecast(st); for (const s of st.sites) { siteCost(st, s); sellOf(st, s); }
    } catch { bad(); }
    st.sid = 1 + Math.floor(Math.random() * 65535); // PLCには新しいデータとして送り直す
    return { at: b.at, st };
  }

  const api = { bundleTxt, bendOf, bundleTrace, findTrace, oee, OEE_MIN, skipReply, sellAll, revNow, sellLog, revScrap, groupId, REV_WHY, revLock, canVoid, revDay, revsOf, revCheck, revise, specOf, SCRAP_WHY, OFF_RUN, offAges, setOffDays, scrapOff, offFlow, scrapPrice, offGrow, offFrom, redoFirst, stopSum, TROUBLE, FEW, DEFECT, FOUND, FIRST, M4, OURS, FEE, ownBad, siteLeft, setSiteBad, setFix, fixMates, fixSame, fixAgain, nextFix, lateFixes, addDefect, defectYen, defectSum, capOf, waitFirst, okFirst, CHANGE, changeOf, changes, setupSum, byPlan, laterBy, groupPlan, useGroup, DELAY, groupId, replyCtx, replyPlan, okReply, makeReply, agreeReply, replySlips, lastReply, yieldSum, scrapYen, yieldTip, orphans, setLotVendor, SKIP_WHY, skipLot, skipped, unskipLot, sendRows, confirmAcc, accAsk, DUE_NG, lotYen, dueGroups, dueCalc, makeDue, dropDue, waiting, sendDay, bankOff, ACC_KIND, bankKana, setAcc, accMiss, makeSend, cancelSend, zengin, zenginBytes, TAG, BILL_NG, rebill, reTxt, billAfter, billAgain, PAY_DAYS, PAY_M, PAY_GAP, payLimit, isLate, FEE_MAX, dayTxt, closeOf, payDue, termsTxt, closings, owed, unpaid, overdue, addPay, dropPay, rewind, prepOf, stdOf, secReal, setSpan, HAND, leftOf, lotsOf, heatText, setLot, setHeat, heatsOf, workBetween, supply, nextUp, holiday, isOff, setCal, readyAt, shareOf, makeQuote, quoteDate, quoteWait, quoteLast, quoteNeeds, quoteLeft, quoteSoon, quoteUntil, quoteMoney, EXTRAS, acceptQuote, loseQuote, reopenQuote, checkQuote, quoteKg, quoteItem, GRADES, stdG, matName, planEvents, makeIcs, setMin, dropJob, makeBackup, readBackup, unbilled, monthEnd, setBillTo, makeBill, cancelBill, setSell, sellOf, grossOf, jobCost, siteCost, askQty, setAsk, toIssue, issuePo, splitSite, siteName, groupOf, order, setJob, waysOf, started, setRun, removeRun, autoRuns, runCheck, runsOf, runDone, undispatched, dayOf, setEvent, removeEvent, bundles, bundleCount, parseTag, setBundleKg, setPer, loadState, loadTag, unloadTag, turnTrip, ship, noteOf, setOwn, setSite, setTruck, removeTruck, loadOf, haul, haulFor, addParty, setParty, removeParty, clientFor, partyOf, setBuy, addItem, setPrice, removeItem, offers, offerFor, barYen, orderYen, arrivalDate, setArrival, reorder, coef, canDo, secOf, measured, setSkill, adoptCoef, hoursOf, syncHours, setOver, nextWorkDay, personDay, presence, parseAttendance, staffFor, importAttendance, routeFor, routeError, KINDS, MAKERS, setProcess, report, ALARMS, PLC_ALARM, plcApply, DAY, addDays, validDate, dueAt, parseDue, dayWork, nextDay, WEIGHT, DIAS, LENS, SHAPES, DT, OPEN, CLOSE, cutLength, checkSpec, planBars, jobWeight, jobDone, jobRatio, stepOf, byId, advance, forecast, shortages, siteStatus, addJob, moveFirst, receive, sample, totals, stop, resume, replan, lateness, planPending, addOffcut, KEEP, upgrade, lineOf, stockRows, orderAll, arrive, cancelOrder, takeOut, countStock, transfer, placeName, addPlace, renamePlace, removePlace, parseList, parseTime, siteFor, tagNo };
  if (typeof module !== 'undefined') module.exports = api; else root.Engine = api;
})(this);
