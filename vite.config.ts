import { defineConfig } from 'vite'
import preact from '@preact/preset-vite'

export default defineConfig({
  // 相对 base：同一份 dist 可放在任意子路径下（docs/09 §2）
  base: './',
  plugins: [preact()],
  server: {
    port: 5173,
    // 开发期用同源代理绕开 Ollama 的 CORS（docs/06 §2.2 方案 A）
    proxy: {
      '/ollama': {
        target: 'http://127.0.0.1:11434',
        changeOrigin: true,
        rewrite: (path) => path.replace(/^\/ollama/, ''),
      },
    },
  },
  build: {
    sourcemap: false,
    assetsInlineLimit: 2048,
    chunkSizeWarningLimit: 240,
  },
})
