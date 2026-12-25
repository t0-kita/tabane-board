// 公開用のファイルを dist に作る（Vite）。画面に要るものだけが入り、開発メモ、テスト、PLC連携は入らない
'use strict';
const fs = require('fs'), path = require('path'), { execSync } = require('child_process'), out = path.join(__dirname, 'dist');
execSync('npx vite build', { stdio: 'inherit', cwd: __dirname });
const csp = ["default-src 'none'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com", "img-src 'self' data: blob:", "connect-src 'self' https://login.microsoftonline.com https://graph.microsoft.com", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"].join('; ');
fs.writeFileSync(path.join(out, '_headers'), `/*
  Content-Security-Policy: ${csp}
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  X-Robots-Tag: noindex
`);
