"""测试辅助：在浏览器预览里打开示例文件、读取 PDF 当前页等（e2e.py 与专项复现脚本共用）。"""
import base64
import subprocess
import time
import urllib.request

from playwright.async_api import async_playwright

APP = '/home/z/my-project/projects/knowledge-app/app'
URL = 'http://localhost:4173/'


def wait_server(proc):
    for _ in range(120):
        try:
            urllib.request.urlopen(URL, timeout=1); return
        except Exception:
            if proc and proc.poll() is not None: break
            time.sleep(0.5)
    else:
        raise RuntimeError('预览服务未启动')


def ensure_server():
    try:
        urllib.request.urlopen(URL, timeout=1); return None
    except Exception:
        pass
    proc = subprocess.Popen(['npx', 'vite', 'preview', '--port', '4173', '--strictPort'], cwd=APP,
                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_server(proc)
    return proc


DROP_SAMPLE_JS = """async ([name, title]) => { const res = await fetch('/samples/' + name); const blob = await res.blob(); const file = new File([blob], title || name);
  const dt = new DataTransfer(); dt.items.add(file); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
  window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }"""

DROP_B64_JS = """async ([b64, title]) => { const bin = atob(b64); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); const file = new File([u8], title);
  const dt = new DataTransfer(); dt.items.add(file); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt }));
  window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }"""

# [当前页, 滚动距离, 工具条文字, 页数]；不在 PDF 阅读区时为 null
PDF_PAGE_JS = """() => { const host=document.querySelector('.pdf-host'); if(!host || !host.querySelector('.pdfPage')) return null; const top=host.scrollTop+40; let cur=1;
  host.querySelectorAll('.pdfPage').forEach((el,i)=>{ if(el.offsetTop<=top) cur=i+1 }); return [cur, Math.round(host.scrollTop), document.querySelector('.rtoolbar .loc')?.textContent ?? '', host.querySelectorAll('.pdfPage').length] }"""


async def _wait_open(pg, seq, wait_pdf):
    for _ in range(600):
        if (await pg.evaluate('window.__openSeq || 0')) > seq: break
        await pg.wait_for_timeout(100)
    if wait_pdf:
        await pg.wait_for_timeout(500)
        for _ in range(600):
            if await pg.evaluate('!!window.__pdfReady'): break
            await pg.wait_for_timeout(100)


async def drop_open(pg, name, title=None, wait_pdf=False):
    """正式版左侧没有示例：通过"拖放"导入 /samples 下的示例文件，等一次打开完成"""
    seq = await pg.evaluate('window.__openSeq || 0')
    await pg.evaluate(DROP_SAMPLE_JS, [name, title])
    await _wait_open(pg, seq, wait_pdf)


async def drop_file(pg, path, title=None, wait_pdf=False):
    """拖放本地任意文件（读成 base64 注入页面，不依赖 /samples）"""
    b64 = base64.b64encode(open(path, 'rb').read()).decode()
    seq = await pg.evaluate('window.__openSeq || 0')
    await pg.evaluate(DROP_B64_JS, [b64, title or path.split('/')[-1]])
    await _wait_open(pg, seq, wait_pdf)


async def pdf_page(pg):
    return await pg.evaluate(PDF_PAGE_JS)


async def scroll_to_last(pg, settle_ms=600):
    await pg.evaluate("(() => { const h = document.querySelector('.pdf-host'); h.scrollTop = h.scrollHeight })()")
    await pg.wait_for_timeout(settle_ms)


async def scroll_to_page(pg, n, settle_ms=600):
    await pg.evaluate("n => { const els = document.querySelectorAll('.pdf-host .pdfPage'); const el = els[n - 1]; if (el) els[0].parentElement.scrollTop = el.offsetTop - 24 }", n)
    await pg.wait_for_timeout(settle_ms)


def launch(scale=1.5):
    """async with launch() as browser: ..."""
    class _Ctx:
        def __init__(self): self.p = None; self.b = None
        async def __aenter__(self):
            self.p = await async_playwright().start()
            self.b = await self.p.chromium.launch()
            return self.b
        async def __aexit__(self, *a):
            await self.b.close(); await self.p.stop()
    return _Ctx()
