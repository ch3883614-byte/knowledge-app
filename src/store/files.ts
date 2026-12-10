// 文件选择：桌面版用系统对话框（能拿到路径，重启后可重新打开）；浏览器里用 input[type=file]
// TXT / Markdown / DOCX 会在本地转成 EPUB（见 convert/converters.ts），因此阅读器各功能对它们同样可用
import { toOpenableFile, SUPPORTED_EXTENSIONS } from '../convert/converters'

export interface OpenedFile { file: File; path: string | null; title: string; converted: boolean; format: string }

export function formatOf(name: string): string {
  const ext = (name.split('.').pop() || '').toLowerCase()
  return ext === 'pdf' ? 'pdf' : 'epub' // txt/md/docx 已转为 epub
}

/** 拖进来的文件名是否是支持的书 / 文档格式 */
export function isSupportedFile(name: string): boolean {
  const ext = (name.split('.').pop() || '').toLowerCase()
  return SUPPORTED_EXTENSIONS.includes(ext)
}

/** 浏览器里拖进来的 File 对象 → 可打开的书（桌面版拖放走路径，见 openBookByPath） */
export async function openDroppedFile(f: File): Promise<OpenedFile | null> {
  if (!isSupportedFile(f.name)) return null
  const r = toOpenableFile(f.name, new Uint8Array(await f.arrayBuffer()))
  return { file: r.file, path: null, title: r.title, converted: r.converted, format: formatOf(f.name) }
}

export async function pickBookFile(): Promise<OpenedFile | null> {
  if (window.__TAURI_INTERNALS__) {
    const { open } = await import('@tauri-apps/plugin-dialog')
    const path = await open({ multiple: false, filters: [{ name: '书籍与文章', extensions: SUPPORTED_EXTENSIONS }] })
    if (typeof path !== 'string') return null
    const opened = await openBookByPath(path)
    return opened ? { ...opened, path } : null
  }
  return new Promise(resolve => {
    const inp = document.createElement('input')
    inp.type = 'file'; inp.accept = SUPPORTED_EXTENSIONS.map(e => '.' + e).join(',')
    inp.onchange = async () => {
      const f = inp.files?.[0]
      if (!f) { resolve(null); return }
      try { const r = toOpenableFile(f.name, new Uint8Array(await f.arrayBuffer())); resolve({ file: r.file, path: null, title: r.title, converted: r.converted, format: formatOf(f.name) }) }
      catch (e: any) { alert(e.message); resolve(null) }
    }
    inp.click()
  })
}

/** 按路径读取并转成可打开的文件（桌面版）；文件不存在时返回 null */
export async function openBookByPath(path: string): Promise<OpenedFile | null> {
  if (!window.__TAURI_INTERNALS__) return null
  try {
    const { invoke } = await import('@tauri-apps/api/core')
    const bytes = await invoke<number[]>('read_file_bytes', { path })
    const name = path.split(/[\\/]/).pop() || 'book'
    const r = toOpenableFile(name, new Uint8Array(bytes))
    return { file: r.file, path, title: r.title, converted: r.converted, format: formatOf(name) }
  } catch (e) {
    console.warn('读取文件失败', path, e)
    return null
  }
}

/** 按路径读取原始字节（兼容旧调用） */
export async function readFileByPath(path: string): Promise<File | null> {
  const r = await openBookByPath(path)
  return r ? r.file : null
}
