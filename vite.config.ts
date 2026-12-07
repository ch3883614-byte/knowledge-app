import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// 阶段 0 骨架：浏览器中可完整运行（mock 模式）；在 Tauri 中运行时通过 Rust 侧代理调用 DeepSeek
export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { port: 5173, fs: { allow: ['..'] } },
  optimizeDeps: { exclude: ['foliate-js'] },
  build: { target: 'esnext', sourcemap: false },
})
