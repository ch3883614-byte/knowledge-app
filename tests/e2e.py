# -*- coding: utf-8 -*-
"""阶段 0 端到端验证（无头 Chromium）：
1) 打开示例 EPUB → 在章节 iframe 中选中文字 → 弹出菜单 → 提问 / 摘要 / 概念抽取 → 流式输出 → 写入 SQLite
2) 打开中文 PDF → 文本层选中 → 提问 → 页码锚点入库
3) 打开日文竖排 PDF → 读取 pdf.js 文本项 → 按列重组，验证竖排文字可被正确还原
用法：先 `npm run build`，再 `python3 tests/e2e.py`（会自行启动 vite preview）"""
import asyncio, json, subprocess, sys, time, urllib.request
from playwright.async_api import async_playwright

APP = '/home/z/my-project/projects/knowledge-app/app'
URL = 'http://localhost:4173/'
JP_COLS = ["権力は沈黙のうちに", "身体を整理し測定する", "規律は刑罰ではなく正常を", "てこととして作用する", "読者よこの一文を抽出せよ"]

def wait_server(proc):
    for _ in range(60):
        try:
            urllib.request.urlopen(URL, timeout=1); return True
        except Exception:
            if proc.poll() is not None: raise SystemExit('vite preview 退出，请先 npm run build')
            time.sleep(0.5)
    raise SystemExit('服务未就绪')

SELECT_JS = """() => {
  const p = [...document.querySelectorAll('p')].find(p => p.textContent.length > 40);
  const node = p.firstChild; const range = document.createRange();
  range.setStart(node, 6); range.setEnd(node, 46);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  return sel.toString();
}"""

async def wait_done(page, idx):
    for _ in range(200):
        done = await page.evaluate(f"() => {{ const r=document.querySelectorAll('.run')[{idx}]; return r && !r.querySelector('.caret') && (r.querySelector('.txt')?.textContent.length > 20 || r.querySelector('.graph-list') || r.querySelector('.err')); }}")
        if done: return True
        await page.wait_for_timeout(100)
    return False

async def main():
    proc = subprocess.Popen(['npx', 'vite', 'preview', '--port', '4173', '--strictPort'], cwd=APP, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_server(proc)
    results = {}
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={'width': 1600, 'height': 900})
            errors = []; pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            await pg.goto(URL); await pg.wait_for_timeout(500)
            # ---- EPUB ----
            await pg.click('[data-sample="sample.epub"]')
            frame = None
            for _ in range(100):
                for f in pg.frames:
                    if f != pg.main_frame:
                        try:
                            if await f.evaluate("() => document.querySelectorAll('p').length > 0"): frame = f; break
                        except Exception: pass
                if frame: break
                await pg.wait_for_timeout(100)
            results['epub_rendered'] = bool(frame)
            selected = await frame.evaluate(SELECT_JS) if frame else ''
            results['selected_text'] = selected[:30]
            await pg.wait_for_timeout(300)
            results['menu_shown'] = await pg.is_visible('.selmenu')
            await pg.click('.selmenu button[data-act="ask"]')
            results['ask_done'] = await wait_done(pg, 0)
            results['ask_text'] = ((await pg.text_content('.run .txt')) or '')[:40] if results['ask_done'] else ''
            # 摘要：通过选中菜单触发（重新选中）
            await frame.evaluate(SELECT_JS); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="summary"]'); results['summary_done'] = await wait_done(pg, 1)
            # 概念抽取
            await frame.evaluate(SELECT_JS); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="graph"]'); results['graph_done'] = await wait_done(pg, 2)
            results['graph_concepts'] = await pg.eval_on_selector_all('.graph-list li', 'e=>e.length')
            results['graph_validated'] = await pg.is_visible('.graph-list .ok')
            results['db_after_epub'] = await pg.evaluate('window.__db.counts()')
            await pg.screenshot(path=f'{APP}/tests/shot_epub.png')
            # ---- 中文 PDF ----
            await pg.click('[data-sample="sample_zh.pdf"]')
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(300)
            results['pdf_spans'] = await pg.eval_on_selector_all('.textLayer span', 'e=>e.length')
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const last=spans[Math.min(6,spans.length-1)]; const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(last.firstChild, Math.max(1,(last.firstChild.textContent||'').length-1)); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            results['pdf_menu_shown'] = await pg.is_visible('.selmenu')
            await pg.click('.selmenu button[data-act="ask"]')
            results['pdf_ask_done'] = await wait_done(pg, 3)
            results['pdf_anchor'] = await pg.evaluate("window.__db.listQA().then(q=>q[q.length-1].id) ")
            results['db_after_pdf'] = await pg.evaluate('window.__db.counts()')
            # ---- 日文竖排 PDF ----
            await pg.click('[data-sample="vertical_jp.pdf"]')
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(600)
            items = await pg.evaluate('window.__pdfTextItems(1)')
            for _ in range(20):
                if items and items[0]['str'] == '権': break
                await pg.wait_for_timeout(300)
                items = await pg.evaluate('window.__pdfTextItems(1)')
            # 按列（x 坐标）分组，列内按 y 降序，列按 x 降序
            cols = {}
            for it in items:
                x, y = round(it['transform'][4]), it['transform'][5]
                cols.setdefault(x, []).append((y, it['str']))
            lines = [''.join(s for _, s in sorted(v, key=lambda t: -t[0])) for k, v in sorted(cols.items(), key=lambda kv: -kv[0])]
            results['jp_reconstructed'] = lines
            results['jp_matches_expected'] = lines == JP_COLS
            results['jp_items_sample'] = [(it['str'], round(it['transform'][4]), round(it['transform'][5])) for it in items[:5]]
            # 竖排 PDF 的文本层选中
            await pg.wait_for_timeout(300)
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(spans[0].firstChild,1); for(let i=1;i<8;i++){ r.setEnd(spans[i].firstChild,1);} const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            results['jp_menu_shown'] = await pg.is_visible('.selmenu')
            if results['jp_menu_shown']:
                results['jp_selected'] = await pg.text_content('.selmenu .seltext')
            results['js_errors'] = errors
            await pg.screenshot(path=f'{APP}/tests/shot_pdf_jp.png')
            await b.close()
    finally:
        proc.terminate()
    print(json.dumps(results, ensure_ascii=False, indent=1))

asyncio.run(main())
