// 画面のファイル（dist）を用意する。まだ無いときと、もとのファイルのほうが新しいときだけ作り直す
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process');
const root = path.join(__dirname, '..'), at = f => { try { return fs.statSync(path.join(root, f)).mtimeMs; } catch { return 0; } };
const src = ['index.html', 'engine.js', 'teams.js', 'plc/signals.js', 'vite.config.mjs', 'package.json', ...fs.readdirSync(path.join(root, 'src'), { recursive: true }).map(f => path.join('src', f))];
if (at('dist/index.html') < Math.max(...src.map(at))) {
  try {
    const run = c => execSync(c, { stdio: 'inherit', cwd: root });
    if (!at('node_modules/vite')) {
      console.log('初回の準備をしています。インターネットにつながっている必要があります。');
      run('npm ci');
    }
    console.log('画面のファイルを作っています。');
    run('npm run build');
  } catch {
    if (at('dist/index.html')) console.log('新しい画面を作れなかったので、前に作った画面で開きます。');
    else {
      console.log('画面のファイルを作れませんでした。インターネットの接続を確かめて、もう一度開いてください。');
      process.exitCode = 1;
    }
  }
}
