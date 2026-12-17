import { defineConfig } from 'vite';

// LELE_GIFT=1：礼物版开关
const GIFT = !!process.env.LELE_GIFT;

export default defineConfig({
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  // 礼物版源码：personal / jiaowu* 已是空实现，不需要别名
  define: { 'import.meta.env.VITE_LELE_GIFT': JSON.stringify(GIFT ? '1' : ''), 'import.meta.env.VITE_GIFT_CHARS': JSON.stringify(process.env.LELE_GIFT_CHARS || ''), 'import.meta.env.VITE_BUILD': JSON.stringify((process.env.GITHUB_SHA || 'dev').slice(0, 7)) },
  build: { target: 'es2021', outDir: 'dist', emptyOutDir: true, chunkSizeWarningLimit: 600 },
});
