import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// engine.js・teams.js・plc/signals.js は、Node のテストからも require で読む。画面からは import で読めるように包む
const shared = {
  name: 'shared-cjs',
  enforce: 'pre',
  transform: (code, id) => (/[\\/](engine|teams|signals)\.js$/.test(id.split('?')[0]) && !/[\\/]src[\\/]/.test(id) ? { code: `const module = { exports: {} };\n${code}\nexport default module.exports;`, map: null } : null),
};

export default defineConfig({
  base: './',
  plugins: [shared, react()],
  build: { chunkSizeWarningLimit: 700 },
  server: { port: 8837, strictPort: true },
});
