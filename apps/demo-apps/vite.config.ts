import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { demoPagesPlugin } from './server/plugin';

export default defineConfig({
  base: '/demo/',
  plugins: [react(), demoPagesPlugin()],
  server: { port: 5174, strictPort: true },
  preview: { port: 5174, strictPort: true },
});
