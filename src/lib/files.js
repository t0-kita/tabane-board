// ファイルとクリップボード
import { EMB } from './env.js';
import { toast, fail } from '../store.js';

export async function readText(f) {
  const b = await f.arrayBuffer();
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    return new TextDecoder('shift_jis').decode(b);
  }
}
// アーティファクトの表示ではファイルを保存できない。保存できたように見せない
export function saveFile(name, text, type) {
  if (EMB) {
    fail('この表示ではファイルに保存できません。パソコンに保存したタバネを開いてください。');
    return false;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1e4);
  return true;
}
export function copyText(text, ok, ng) {
  const bad = () => fail(ng);
  try {
    navigator.clipboard.writeText(text).then(ok, bad);
  } catch {
    bad();
  }
}
// 文字の先頭が式の記号なら ' を付け、表計算ソフトで式にならないようにする
export function csvText(rows) {
  const q = v => {
    let s = String(v);
    if (typeof v === 'string' && /^[=+\-@]/.test(s) && isNaN(s)) s = "'" + s;
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  return rows.map(r => r.map(q).join(',')).join('\n');
}
export function copyCsv(rows) {
  copyText(csvText(rows), () => toast('CSVをコピーしました。Excelなどに貼り付けられます。', false), 'コピーできませんでした。ブラウザのコピー許可を確認してください。');
}
