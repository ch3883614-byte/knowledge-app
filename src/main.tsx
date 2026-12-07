import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'

// pdf.js v5 依赖 Map.prototype.getOrInsertComputed（较新的 Chromium 才内置），在旧 WebView 中补齐
if (typeof (Map.prototype as any).getOrInsertComputed !== 'function') {
  (Map.prototype as any).getOrInsertComputed = function (key: unknown, fn: (k: unknown) => unknown) {
    if (!this.has(key)) this.set(key, fn(key))
    return this.get(key)
  }
}

createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>)
