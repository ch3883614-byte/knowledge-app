// 文件选择：桌面版用系统对话框（能拿到路径，重启后可重新打开）；浏览器里用 input[type=file]
export async function pickBookFile(): Promise<{ file: File; path: string | null } | null> {
  if (window.__TAURI_INTERNALS__) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ multiple: false, filters: [{ name: '书籍与文章', extensions: ['epub', 'pdf'] }] })
    if (typeof path !== 'string') return null
    const file = await readFileByPath(path)
    return file ? { file, path } : null
  }
  return new Promise(resolve => {
    const inp = document.createElement('input')
    inp.type = 'file'; inp.accept = '.epub,.pdf'
    inp.onchange = () => { const f = inp.files?.[0]; resolve(f ? { file: f, path: null } : null) }
    inp.click()
  })
}

/** 按路径读取文件（桌面版）；文件不存在时返回 null */
export async function readFileByPath(path: string): Promise<File | null> {
  if (!window.__TAURI_INTERNALS__) return null
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const bytes = await invoke<number[]>('read_file_bytes', { path })
    const name = path.split(/[\\/]/).pop() || 'book'
    return new File([new Uint8Array(bytes)], name)
  } catch (e) {
    console.warn('读取文件失败', path, e)
    return null
  }
}
