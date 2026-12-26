import { resolve } from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const { PORT = '3000', DATA_DIRECTORY = './data' } = loadEnv(mode, process.cwd(), '');

  return {
    plugins: [react(), tailwindcss()],
    build: { outDir: 'dist/client' },
    server: {
      host: '0.0.0.0',
      fs: {
        deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/*.sqlite*', resolve(DATA_DIRECTORY) + '/**'],
      },
      port: 5173,
      strictPort: true,
      proxy: {
        '/api': `http://127.0.0.1:${PORT}`,
        '/w/': `http://127.0.0.1:${PORT}`,
      },
    },
  };
});
