// foliate-js 为纯 JS、无类型声明
declare module 'foliate-js/view.js'
declare module 'foliate-js/overlayer.js'
declare module 'sql.js/dist/sql-wasm.wasm?url' {
  const url: string
  export default url
}
declare module 'pdfjs-dist/build/pdf.worker.min.mjs?url' {
  const url: string
  export default url
}

interface Window {
  __TAURI_INTERNALS__?: unknown
  // 供端到端测试读取数据库状态
  __db?: { counts: () => Promise<Record<string, number>>; listQA: () => Promise<unknown[]> }
  __pdfTextItems?: (pageNo: number) => Promise<Array<{ str: string; transform: number[] }>>
  __pdfReady?: boolean
  __aiMode?: string
}
