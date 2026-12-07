// pdf.js 需要的 CMap（中日韩字符映射）与标准字体资源复制到 public/，供浏览器与 Tauri 一起打包
import { cpSync, mkdirSync } from 'node:fs'
mkdirSync('public/pdfjs', { recursive: true })
cpSync('node_modules/pdfjs-dist/cmaps', 'public/pdfjs/cmaps', { recursive: true })
cpSync('node_modules/pdfjs-dist/standard_fonts', 'public/pdfjs/standard_fonts', { recursive: true })
console.log('pdf.js assets copied')
