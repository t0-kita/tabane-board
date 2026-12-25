// 絵符のQRコード（型番1＝21×21マス、誤り訂正Q＝約25%が汚れても読める）。数字とハイフンなどの英数字を16文字まで
const CH = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:', N = 21, DATA = 13, EC = 13;

const mul = (a, b) => { let r = 0; for (; b; b >>= 1) { if (b & 1) r ^= a; a = (a << 1) ^ (a & 128 ? 0x11d : 0); } return r; };
// リード・ソロモン符号の誤り訂正の部分
export function ecc(data, n) {
  let g = [1];
  for (let i = 0, a = 1; i < n; i++, a = mul(a, 2)) g = [...g, 0].map((x, k) => x ^ (k ? mul(g[k - 1], a) : 0));
  const r = [...data, ...Array(n).fill(0)];
  data.forEach((_, i) => { const f = r[i]; g.forEach((x, k) => { r[i + k] ^= mul(x, f); }); });
  return r.slice(data.length);
}
export function format(mask) { // 誤り訂正の強さ（Q＝3）とマスクの番号。15ビット
  const d = 3 << 3 | mask;
  let r = d << 10;
  for (let i = 14; i >= 10; i--) if (r >> i & 1) r ^= 0x537 << (i - 10);
  return (d << 10 | r) ^ 0x5412;
}
const MASK = [(y, x) => (y + x) % 2, y => y % 2, (y, x) => x % 3, (y, x) => (y + x) % 3, (y, x) => ((y >> 1) + Math.floor(x / 3)) % 2, (y, x) => y * x % 2 + y * x % 3, (y, x) => (y * x % 2 + y * x % 3) % 2, (y, x) => ((y + x) % 2 + y * x % 3) % 2];

function codewords(text) {
  const c = [...text].map(x => CH.indexOf(x));
  if (!c.length || c.length > 16 || c.includes(-1)) throw new Error('QRコードにできない番号です。');
  let b = '0010' + c.length.toString(2).padStart(9, '0');
  for (let i = 0; i < c.length; i += 2) b += i + 1 < c.length ? (c[i] * 45 + c[i + 1]).toString(2).padStart(11, '0') : c[i].toString(2).padStart(6, '0');
  b = (b + '0000').slice(0, DATA * 8);
  b = b.padEnd(Math.ceil(b.length / 8) * 8, '0');
  const d = b.match(/.{8}/g).map(x => parseInt(x, 2));
  for (let p = 0xec; d.length < DATA; p ^= 0xec ^ 0x11) d.push(p);
  return [...d, ...ecc(d, EC)];
}
// 読みにくい並び（同じ色の続き・2×2のかたまり・目印に似た並び・白黒の偏り）の点数。少ないほどよい
function penalty(m) {
  let s = 0;
  const lines = [...m.map(r => r.join('')), ...m.map((_, x) => m.map(r => r[x]).join(''))];
  for (const l of lines) {
    for (const r of l.match(/0{5,}|1{5,}/g) || []) s += r.length - 2;
    s += 40 * (l.match(/(?=10111010000)|(?=00001011101)/g) || []).length;
  }
  for (let y = 1; y < N; y++) for (let x = 1; x < N; x++) if (m[y][x] === m[y - 1][x] && m[y][x] === m[y][x - 1] && m[y][x] === m[y - 1][x - 1]) s += 3;
  return s + 10 * Math.floor(Math.abs(m.flat().reduce((a, x) => a + x, 0) * 100 / (N * N) - 50) / 5);
}
// 21×21の表。1が黒
export function qr(text) {
  const m = Array.from({ length: N }, () => Array(N).fill(null)), bits = codewords(text).flatMap(b => [7, 6, 5, 4, 3, 2, 1, 0].map(i => b >> i & 1));
  // 三つの角の目印と、まわりの白
  for (const [cy, cx] of [[3, 3], [3, N - 4], [N - 4, 3]])
    for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) {
      const d = Math.max(Math.abs(y), Math.abs(x));
      if (m[cy + y]?.[cx + x] !== undefined) m[cy + y][cx + x] = d === 2 || d === 4 ? 0 : 1;
    }
  for (let i = 8; i < N - 8; i++) m[6][i] = m[i][6] = (i + 1) % 2; // 位置合わせの点線
  const info = (t, f) => {
    const b = i => f >> i & 1;
    for (let i = 0; i < 15; i++) {
      if (i < 9) t[i < 6 ? i : i < 8 ? i + 1 : 8][i < 8 ? 8 : 7] = b(i); else t[8][14 - i] = b(i);
      if (i < 8) t[8][N - 1 - i] = b(i); else t[N - 15 + i][8] = b(i);
    }
    t[N - 8][8] = 1;
  };
  info(m, 0);
  const free = [];
  for (let right = N - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < N; i++) for (const x of [right, right - 1]) { const y = up ? N - 1 - i : i; if (m[y][x] === null) free.push([y, x]); }
  }
  return MASK.map((f, k) => {
    const t = m.map(r => [...r]);
    free.forEach(([y, x], i) => { t[y][x] = bits[i] ^ (f(y, x) === 0 ? 1 : 0); });
    info(t, format(k));
    return { t, p: penalty(t) };
  }).sort((a, b) => a.p - b.p)[0].t;
}
