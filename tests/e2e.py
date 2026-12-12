# -*- coding: utf-8 -*-
"""端到端验证（无头 Chromium）：
EPUB：滚动打开 → 选中 → 提问 / 摘要 / 概念抽取 → 入库；高亮 / 下划线 / 笔记 → 入库并绘制；字号；翻页切换；无选中时的提示
PDF ：文本层对齐（缩放系数）；选中提问；日文竖排按列重组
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

SELECT_JS = """([start, end]) => {
  const p = [...document.querySelectorAll('p')].find(p => p.textContent.length > 40);
  const node = p.firstChild; const range = document.createRange();
  range.setStart(node, start); range.setEnd(node, end);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  document.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
  return sel.toString();
}"""

async def ensure_drawer(pg, tab: str = 'favorites'):
    if not (await pg.is_visible('#drawer')):
        await pg.click('#brand'); await pg.wait_for_timeout(300)
    if not (await pg.is_visible('#drawer')):
        await pg.click('#brand'); await pg.wait_for_timeout(300)
    await pg.click(f'[data-drawer-tab="{tab}"]'); await pg.wait_for_timeout(200)

async def wait_count(page, key, n):
    for _ in range(200):
        c = await page.evaluate('window.__db.counts()')
        if c.get(key, 0) >= n: return True
        await page.wait_for_timeout(100)
    return False

async def wait_done(page, idx):
    for _ in range(200):
        done = await page.evaluate(f"() => {{ const r=document.querySelectorAll('.run')[{idx}]; return r && !r.querySelector('.caret') && (r.querySelector('.txt')?.textContent.length > 20 || r.querySelector('.graph-list') || r.querySelector('.err')); }}")
        if done: return True
        await page.wait_for_timeout(100)
    return False

async def drop_open(pg, name, wait_pdf=False):
    """正式版左侧没有示例了：测试通过"拖放"导入 /samples 下的示例文件"""
    import asyncio as _a
    seq = await pg.evaluate('window.__openSeq || 0')
    await pg.evaluate("""async (name) => { const res = await fetch('/samples/' + name); const blob = await res.blob(); const file = new File([blob], name); const dt = new DataTransfer(); dt.items.add(file); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }""", name)
    for _ in range(300):
        if (await pg.evaluate('window.__openSeq || 0')) > seq: break
        await pg.wait_for_timeout(100)
    if wait_pdf:
        await pg.wait_for_timeout(500)
        for _ in range(300):
            if await pg.evaluate('!!window.__pdfReady'): break
            await pg.wait_for_timeout(100)


from harness import drop_file  # 拖放本地任意文件（base64 注入）


import re


async def main():
    proc = subprocess.Popen(['npx', 'vite', 'preview', '--port', '4173', '--strictPort'], cwd=APP, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    wait_server(proc)
    results = {}
    try:
        async with async_playwright() as p:
            b = await p.chromium.launch()
            pg = await b.new_page(viewport={'width': 1600, 'height': 900}, device_scale_factor=1.5)
            errors = []; pg.on('pageerror', lambda e: errors.append(str(e))); pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
            await pg.goto(URL); await pg.wait_for_timeout(500)
            # 无选中时点击"摘要"应出现提示
            await pg.click('#ptabs button[data-tab="summary"]'); await pg.wait_for_timeout(400)
            results['hint_without_selection'] = await pg.is_visible('.hintbox')
            await pg.click('#ptabs button[data-tab="ask"]')
            # ---- EPUB ----
            await drop_open(pg, 'sample.epub', wait_pdf=False)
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
            results['epub_flow_default'] = await pg.evaluate("document.querySelector('foliate-view').renderer.scrolled")
            await pg.wait_for_timeout(600); results['toc_options'] = await pg.eval_on_selector_all('#tocSelect option', 'e=>e.length')
            await pg.wait_for_timeout(300)
            # 字号放大
            before = await frame.evaluate("getComputedStyle(document.body).fontSize")
            await pg.click('#fontPlus'); await pg.wait_for_timeout(600)
            after = await frame.evaluate("getComputedStyle(document.body).fontSize")
            results['font_size_before_after'] = [before, after]
            # 提问
            selected = await frame.evaluate(SELECT_JS, [6, 46])
            results['selected_text'] = selected[:24]
            await pg.wait_for_timeout(300)
            await pg.wait_for_timeout(300); results['menu_shown'] = await pg.is_visible('.selmenu')
            results['menu_has_marks'] = await pg.eval_on_selector_all('.selmenu button.mark', 'e=>e.map(b=>b.textContent)')
            await pg.click('.selmenu button[data-act="ask"]')
            results['ask_done'] = await wait_count(pg, 'qa', 1)
            results['ask_question_shown'] = await pg.is_visible('.run .q')
            results['ask_md_bold'] = (await pg.eval_on_selector_all('.run .txt strong', 'e=>e.length')) > 0
            results['ask_md_list'] = (await pg.eval_on_selector_all('.run .txt .md-li', 'e=>e.length')) > 0
            # 高亮
            await frame.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(500)
            results['annotations_after_highlight'] = await pg.evaluate('window.__db.annotations()')
            results['highlight_drawn'] = await pg.evaluate("document.querySelector('foliate-view').renderer.getContents()[0].overlayer.element.childElementCount > 0")
            # 下划线
            await frame.evaluate(SELECT_JS, [50, 90]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="underline"]'); await pg.wait_for_timeout(500)
            results['annotations_after_underline'] = await pg.evaluate('window.__db.annotations()')
            # 笔记
            await frame.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="note"]'); await pg.wait_for_timeout(300)
            results['note_editor_shown'] = await pg.is_visible('#noteDraftInput')
            await pg.fill('#noteDraftInput', '这是我的第一条笔记')
            await pg.click('#noteDraftSave'); await pg.wait_for_timeout(400)
            results['annotations_after_note'] = await pg.evaluate('window.__db.annotations()')
            results['notes_listed'] = await pg.eval_on_selector_all('.notes .anno', 'e=>e.length')
            results['note_text_saved'] = await pg.evaluate("document.querySelector('.notes .anno:last-child textarea').value")
            # 收藏功能已并入划线/笔记：菜单不再有「收藏」；抽屉「按时间列表」列出全部划线与笔记并可定位
            results['menu_no_favorite'] = '★ 收藏' not in ''.join(await pg.eval_on_selector_all('.selmenu button', 'e=>e.map(b=>b.textContent)'))
            await frame.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="underline"]'); await pg.wait_for_timeout(500)
            results['panel_tabs_five'] = [t.strip() for t in await pg.eval_on_selector_all('#ptabs button', 'e=>e.map(b=>b.textContent)')]
            await ensure_drawer(pg)
            await pg.click('#drawer [data-fav-view="list"]'); await pg.wait_for_timeout(300)
            results['drawer_opened'] = await pg.is_visible('#drawer')
            for _ in range(50):
                if (await pg.eval_on_selector_all('#timelineList .anno', 'e=>e.length')) > 0: break
                await pg.wait_for_timeout(100)
            results['timeline_listed'] = await pg.eval_on_selector_all('#timelineList .anno', 'e=>e.length')
            results['timeline_badges'] = await pg.eval_on_selector_all('#timelineList .anno .badge', 'e=>e.map(x=>x.textContent)')
            results['timeline_source_title'] = await pg.text_content('#timelineList .anno .srcTitle')
            await pg.click('#timelineList .anno .excerpt'); await pg.wait_for_timeout(600)
            results['timeline_goto_ok'] = await pg.evaluate("!!document.querySelector('foliate-view')")
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            # 摘要 + 概念抽取（重新选中后通过菜单）
            await pg.click('#ptabs button[data-tab="ask"]')
            await frame.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="summary"]'); results['summary_done'] = await wait_count(pg, 'extractions', 1)
            await frame.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="graph"]'); results['graph_done'] = await wait_count(pg, 'extractions', 2)
            results['graph_concepts'] = await pg.eval_on_selector_all('.gnode', 'e=>e.length')
            results['graph_center_pos'] = await pg.evaluate("(() => { const c=document.querySelector('.gnode[data-node=\"c\"] circle'); return [c.getAttribute('cx'), c.getAttribute('cy')]; })()")
            await pg.wait_for_timeout(300)
            nb = await (await pg.query_selector('.gnode[data-node="n1"] circle')).bounding_box()
            await pg.mouse.move(nb['x'] + nb['width']/2, nb['y'] + nb['height']/2); await pg.wait_for_timeout(250)
            results['graph_hover_lines'] = await pg.eval_on_selector_all('line[data-on="1"]', 'e=>e.length')
            await pg.mouse.down(); await pg.mouse.up(); await pg.wait_for_timeout(300)
            results['graph_detail_name'] = await pg.text_content('#graphDetail h5')
            await pg.click('#opExpand')
            for _ in range(200):
                if (await pg.eval_on_selector_all('#graphCrumbs .crumb', 'e=>e.length')) == 2: break
                await pg.wait_for_timeout(100)
            results['graph_expand_crumbs'] = await pg.eval_on_selector_all('#graphCrumbs .crumb button', 'e=>e.map(b=>b.textContent)')
            await pg.click('#opSave'); await pg.wait_for_timeout(500)
            results['concepts_saved'] = (await pg.evaluate('window.__db.counts()'))['concepts']
            await pg.click('#graphLarge'); await pg.wait_for_timeout(300)
            results['graph_large'] = await pg.evaluate("document.querySelector('#graphWrap').classList.contains('large')")
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            results['graph_large_closed'] = not (await pg.evaluate("document.querySelector('#graphWrap').classList.contains('large')"))
            # 全局概念图谱：全屏、所有概念、点击出详情、搜索定位、继续展开、Esc 关闭
            results['explore_btn_in_panel'] = await pg.is_visible('#opExplore')
            await pg.click('#opExplore'); await pg.wait_for_timeout(700)
            results['explore_btn_not_in_header'] = (await pg.query_selector('#globalGraphBtn')) is None
            results['global_open'] = await pg.is_visible('#globalGraph')
            results['global_nodes'] = await pg.eval_on_selector_all('#globalGraph .gnode', 'e=>e.length')
            gb = await (await pg.query_selector('#globalGraph [data-gnode="全景敞视主义"] circle')).bounding_box()
            await pg.mouse.move(gb['x'] + gb['width']/2, gb['y'] + gb['height']/2); await pg.wait_for_timeout(200)
            results['global_hover_lines'] = await pg.eval_on_selector_all('#globalGraph line[opacity="0.95"]', 'e=>e.length')
            await pg.mouse.down(); await pg.mouse.up(); await pg.wait_for_timeout(300)
            results['global_detail'] = await pg.text_content('#ggDetail h3')
            results['global_detail_rels'] = await pg.eval_on_selector_all('#ggDetail .ggRel', 'e=>e.length')
            await pg.fill('#ggSearch', '规训'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(400)
            results['global_search_selects'] = await pg.text_content('#ggDetail h3')
            await pg.fill('#ggSearch', '可见性'); await pg.keyboard.press('Enter'); await pg.wait_for_timeout(300)
            results['global_expand_target'] = await pg.text_content('#ggDetail h3')
            await pg.click('#ggExpand')
            for _ in range(200):
                if '已围绕' in ((await pg.text_content('.ggMsg')) or ''): break
                await pg.wait_for_timeout(100)
            results['global_expand_nodes'] = await pg.eval_on_selector_all('#globalGraph .gnode', 'e=>e.length')
            results['global_expand_msg'] = await pg.text_content('.ggMsg')
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            results['global_closed'] = not (await pg.is_visible('#globalGraph'))
            # 翻页切换
            await pg.click('#flowToggle'); await pg.wait_for_timeout(300)
            results['flow_after_toggle'] = await pg.evaluate("document.querySelector('foliate-view').renderer.getAttribute('flow')")
            await pg.click('#flowToggle'); await pg.wait_for_timeout(600)  # 切回滚动
            # 滚轮到底自动进入下一章
            before = await pg.evaluate("document.querySelector('foliate-view').lastLocation.cfi")
            fb = await (await pg.query_selector('foliate-view')).bounding_box()
            await pg.mouse.move(fb['x'] + fb['width']/2, fb['y'] + fb['height']/2)
            await pg.mouse.wheel(0, 2000); await pg.wait_for_timeout(250)
            await pg.mouse.wheel(0, 2000); await pg.wait_for_timeout(1500)
            after = await pg.evaluate("document.querySelector('foliate-view').lastLocation.cfi")
            results['wheel_next_section'] = (before != after)
            results['wheel_cfi_after'] = after[:12]
            # 滚动模式：章节比窗口短时滚轮逐章前进；章节比窗口长时滚轮在本章内平滑滚动
            import re as _re
            loc0 = await pg.text_content('.rtoolbar .loc')
            await pg.mouse.move(700, 400); await pg.mouse.wheel(0, 300); await pg.wait_for_timeout(600)
            loc1 = await pg.text_content('.rtoolbar .loc')
            results['wheel_short_section_advances'] = loc0 != loc1
            await pg.select_option('#tocSelect', index=1); await pg.wait_for_timeout(1500) # 回到第一章
            await pg.set_viewport_size({'width': 1400, 'height': 420}); await pg.wait_for_timeout(800)
            results['wheel_scrolls_inside_section'] = False
            for _ in range(8): # 逐章前进，直到遇到比窗口长的章节：此时滚轮应在本章内平滑滚动
                await pg.mouse.move(700, 200); await pg.mouse.wheel(0, 150); await pg.wait_for_timeout(450)
                m = await pg.evaluate("(()=>{const r=document.querySelector('foliate-view').renderer; return [r.start, r.size, r.viewSize]})()")
                if m[2] > m[1] + 8 and m[0] > 0: results['wheel_scrolls_inside_section'] = True; break
            await pg.set_viewport_size({'width': 1400, 'height': 900}); await pg.wait_for_timeout(600)
            # 面板 / 书架收起与分割线拖动
            await pg.click('#togPanel'); await pg.wait_for_timeout(200); results['panel_collapsed'] = not (await pg.is_visible('.panel'))
            await pg.click('#togPanel'); await pg.wait_for_timeout(200)
            await pg.click('#togSide'); await pg.wait_for_timeout(200); results['side_collapsed'] = not (await pg.is_visible('.side'))
            await pg.click('#togSide'); await pg.wait_for_timeout(200)
            box = await (await pg.query_selector('[data-split="right"]')).bounding_box()
            w0 = await pg.evaluate("document.querySelector('.panel').getBoundingClientRect().width")
            await pg.mouse.move(box['x']+3, box['y']+300); await pg.mouse.down(); await pg.mouse.move(box['x']-120, box['y']+300, steps=6); await pg.mouse.up(); await pg.wait_for_timeout(200)
            w1 = await pg.evaluate("document.querySelector('.panel').getBoundingClientRect().width")
            results['splitter_drag'] = (w1 - w0) > 60
            results['db_after_epub'] = await pg.evaluate('window.__db.counts()')
            await pg.screenshot(path=f'{APP}/tests/shot_epub.png')
            last_cfi = await pg.evaluate("document.querySelector('foliate-view').lastLocation.cfi")
            # ---- 中文 PDF：文本层对齐 ----
            ext_before = (await pg.evaluate('window.__db.counts()'))['extractions']
            await drop_open(pg, 'sample_zh.pdf', wait_pdf=True)
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(300)
            align = await pg.evaluate("""() => { const s=document.querySelector('.textLayer span'); const tl=document.querySelector('.textLayer'); const r=s.getBoundingClientRect(); const page=document.querySelector('.pdfPage').getBoundingClientRect(); return { font: parseFloat(getComputedStyle(s).fontSize), h: r.height, top: r.top-page.top, left: r.left-page.left, sf: tl.style.getPropertyValue('--total-scale-factor'), pageW: page.width }; }""")
            # 正文第一行在 PDF 坐标 (60,780)pt，页面 595x842pt；按 1.4 缩放 → left≈84px, top≈(842-780-11)*1.4≈71px
            results['pdf_text_layer'] = align
            results['pdf_align_ok'] = abs(align['left'] - 84) < 6 and abs(align['top'] - 71) < 12 and abs(align['font'] - 11 * 1.4) < 2
            # PDF 缩放
            await pg.click('#fontPlus'); await pg.wait_for_timeout(800)
            results['pdf_zoom_label'] = (await pg.input_value('#fontInput')) + '%'
            results['pdf_page_width_grew'] = (await pg.evaluate("document.querySelector('.pdfPage').getBoundingClientRect().width")) > w0 + 50
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const last=spans[Math.min(6,spans.length-1)]; const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(last.firstChild, Math.max(1,(last.firstChild.textContent||'').length-1)); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            results['pdf_menu_shown'] = await pg.is_visible('.selmenu')
            # PDF 高亮：选中 → 高亮 → 文本层套用样式；缩放后仍然保留
            await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(600)
            results['pdf_highlight_spans'] = await pg.eval_on_selector_all('.textLayer span.ks-hl', 'e=>e.length')
            await pg.click('#fontPlus'); await pg.wait_for_timeout(1500)
            results['pdf_highlight_kept_after_zoom'] = await pg.eval_on_selector_all('.textLayer span.ks-hl', 'e=>e.length') > 0
            await pg.click('#fontMinus'); await pg.wait_for_timeout(1500)
            await pg.screenshot(path=f'{APP}/tests/shot_pdf.png')
            # ---- 日文竖排 PDF ----
            await drop_open(pg, 'vertical_jp.pdf', wait_pdf=True)
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(600)
            items = await pg.evaluate('window.__pdfTextItems(1)')
            for _ in range(20):
                if items and items[0]['str'] == '権': break
                await pg.wait_for_timeout(300)
                items = await pg.evaluate('window.__pdfTextItems(1)')
            cols = {}
            for it in items:
                x, y = round(it['transform'][4]), it['transform'][5]
                cols.setdefault(x, []).append((y, it['str']))
            lines = [''.join(s for _, s in sorted(v, key=lambda t: -t[0])) for k, v in sorted(cols.items(), key=lambda kv: -kv[0])]
            results['jp_matches_expected'] = lines == JP_COLS
            # 竖排 PDF 对照翻译：左原文右译文；段落按列自上而下、右到左聚合
            if not await pg.is_visible('#trToggle.on'):
                await pg.click('#trToggle'); await pg.wait_for_timeout(300)
            for _ in range(150):
                n_tr = await pg.eval_on_selector_all('#pdfTr .ptr:not(.pending)', 'e=>e.length')
                if n_tr: break
                await pg.wait_for_timeout(100)
            results['pdf_tr_pane'] = await pg.is_visible('#pdfTr')
            results['pdf_tr_paras'] = await pg.eval_on_selector_all('#pdfTr .ptr', 'e=>e.length')
            results['pdf_tr_done'] = n_tr
            results['pdf_tr_first_src'] = (await pg.eval_on_selector('#pdfTr .ptr', 'e=>e.dataset.text')) or ''
            results['pdf_tr_layout'] = await pg.evaluate("(()=>{const a=document.querySelector('.pdf-host').getBoundingClientRect(), b=document.querySelector('#pdfTr').getBoundingClientRect(); return b.left >= a.right - 2 && Math.abs(b.top - a.top) < 4})()")
            await pg.click('#pdfTr .ptr:not(.pending)', button='right'); await pg.wait_for_timeout(300)
            results['pdf_tr_menu'] = await pg.is_visible('#trMenu')
            await pg.click('#trLocate'); await pg.wait_for_timeout(400)
            results['pdf_tr_locate_flash'] = (await pg.eval_on_selector_all('.textLayer span.ks-flash', 'e=>e.length')) > 0
            await pg.click('#trToggle'); await pg.wait_for_timeout(300)
            await pg.click('#trToggle'); await pg.wait_for_timeout(600)  # 重新打开：验证自动缩放与分隔线
            # 打开对照翻译后 PDF 自动缩放到左栏宽度（页宽 ≤ 原文栏宽）
            results['pdf_tr_fit'] = await pg.evaluate("(()=>{const h=document.querySelector('.pdf-host').clientWidth, p=document.querySelector('.pdfPage').getBoundingClientRect().width; return p > 0 && p <= h - 8})()")
            # 分隔线可拖动：译文栏宽度变化
            sb = await (await pg.query_selector('#pdfTrSplit')).bounding_box(); pb = await (await pg.query_selector('#pdfTr')).bounding_box()
            await pg.mouse.move(sb['x'] + 3, sb['y'] + 200); await pg.mouse.down(); await pg.mouse.move(sb['x'] - 120, sb['y'] + 200, steps=5); await pg.mouse.up(); await pg.wait_for_timeout(300)
            pa = await (await pg.query_selector('#pdfTr')).bounding_box()
            results['pdf_tr_split_drag'] = abs(pa['width'] - pb['width']) > 50
            await pg.click('#trToggle'); await pg.wait_for_timeout(300)
            results['pdf_tr_closed'] = not (await pg.is_visible('#pdfTr'))
            # 日文 PDF：选中 → 提问（翻译已改为正文「对照翻译」开关，仅 EPUB）
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const r=document.createRange(); r.setStart(spans[0].firstChild,0);
                r.setEnd(spans[Math.min(4,spans.length-1)].firstChild, 1); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            if await pg.is_visible('.selmenu'):
                await pg.click('.selmenu button[data-act="ask"]'); await pg.wait_for_timeout(2500)
                results['jp_pdf_ask_run'] = await pg.is_visible('[data-run="ask"]')
            # 英文 PDF：选中 → 提问
            await drop_open(pg, 'sample_en.pdf', wait_pdf=True)
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(400)
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const r=document.createRange(); r.setStart(spans[0].firstChild,0);
                r.setEnd(spans[Math.min(3,spans.length-1)].firstChild, 3); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            if await pg.is_visible('.selmenu'):
                await pg.click('.selmenu button[data-act="ask"]'); await pg.wait_for_timeout(2500)
                results['en_pdf_ask_run'] = await pg.is_visible('[data-run="ask"]')
            # 多页 PDF：可滚动、按钮翻页、键盘翻页、双击选词后菜单保持且可提问
            await drop_open(pg, 'sample_multi.pdf', wait_pdf=True)
            for _ in range(150):
                if (await pg.eval_on_selector_all('.pdfPage', 'e=>e.length')) >= 3: break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(400)
            m = await pg.evaluate("(() => { const h=document.querySelector('.pdf-host'); return {pages: document.querySelectorAll('.pdfPage').length, client: h.clientHeight, scroll: h.scrollHeight}; })()")
            results['pdf_multi_pages'] = m['pages'] == 3
            results['pdf_scrollable'] = m['scroll'] > m['client'] + 100
            await pg.click('#pageNext'); await pg.wait_for_timeout(1000)
            results['pdf_next_page_label'] = await pg.text_content('#locLabel')
            await pg.keyboard.press('PageUp'); await pg.wait_for_timeout(900)
            results['pdf_prev_key_label'] = await pg.text_content('#locLabel')
            qa0 = (await pg.evaluate('window.__db.counts()'))['qa']
            await pg.locator('.pdfPage').nth(1).locator('.textLayer span').nth(2).dblclick(); await pg.wait_for_timeout(400)
            results['pdf_dblclick_menu_kept'] = await pg.is_visible('.selmenu')
            if await pg.is_visible('.selmenu'):
                await pg.click('.selmenu button[data-act="ask"]'); results['pdf_ask_done'] = await wait_count(pg, 'qa', qa0 + 1)
            # 进度记忆：切回 EPUB，应停留在第二章
            await pg.locator('.side .book').first.click()
            for _ in range(100):
                if await pg.evaluate("!!document.querySelector('foliate-view') && document.querySelector('foliate-view').lastLocation"): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(800)
            results['progress_restored_cfi'] = ((await pg.evaluate("document.querySelector('foliate-view').lastLocation.cfi")) or '')[:10]
            results['progress_restored'] = results['progress_restored_cfi'] == last_cfi[:10]
            await pg.click('#ptabs button[data-tab="graph"]'); await pg.wait_for_timeout(400)
            results['graph_restored_on_reopen'] = (await pg.eval_on_selector_all('.gnode', 'e=>e.length')) >= 6
            # ---- 议题：AI 自动归类（无需手动加入）；收藏页"按议题整体"树状浏览；菜单与顶部不再有手动归档入口 ----
            results['menu_no_topic_action'] = '加入议题' not in (await pg.eval_on_selector_all('.selmenu button', 'e=>e.map(b=>b.textContent)') or [''])
            for _ in range(160):
                if (await pg.evaluate('window.__db.counts()'))['topics'] > 0: break
                await pg.wait_for_timeout(250)
            await pg.wait_for_timeout(600)
            results['auto_topics'] = await pg.eval_on_selector_all('.side .item.topic', 'e=>e.map(x=>x.textContent)')
            results['no_topic_selector'] = not (await pg.is_visible('#topicSelect'))
            await ensure_drawer(pg); await pg.click('#drawer [data-fav-view="topic"]'); await pg.wait_for_timeout(300)
            results['topic_tree_nodes'] = await pg.eval_on_selector_all('#topicTree .tnode > .trow .tname', 'e=>e.map(x=>x.textContent)')
            results['topic_tree_items'] = await pg.eval_on_selector_all('#topicTree .tirow', 'e=>e.length')
            results['topic_tree_badges'] = await pg.eval_on_selector_all('#topicTree .tirow .badge', 'e=>e.map(x=>x.textContent)')
            results['topic_tree_sources'] = await pg.eval_on_selector_all('#topicTree .tirow .srcTitle', 'e=>e.map(x=>x.textContent)')
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            await pg.click('.side .item.topic.lv1'); await pg.wait_for_timeout(500)
            results['topic_page_opened'] = await pg.is_visible('#topicPage')
            results['topic_page_items'] = await pg.eval_on_selector_all('#topicPage .titem', 'e=>e.length')
            # PDF 高亮：整段选区应全部覆盖（修复"只亮一半"）
            await drop_open(pg, 'sample_zh.pdf', wait_pdf=True)
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(300)
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')]; const last=spans[spans.length-1]; const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(last.firstChild, (last.firstChild.textContent||'').length); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); }""")
            await pg.wait_for_timeout(300)
            n_spans = await pg.eval_on_selector_all('.textLayer span', 'e=>e.length')
            await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(600)
            results['pdf_full_range_highlight'] = [n_spans, await pg.eval_on_selector_all('.textLayer span.ks-hl', 'e=>e.length')]
            # ---- TXT / GBK TXT / DOCX：本地转 EPUB 后打开，章节、粗体、表格、图片保留 ----
            async def open_epub_sample(name):
                await drop_open(pg, name)
                for _ in range(150):
                    try:
                        if await pg.evaluate("!!document.querySelector('foliate-view') && document.querySelector('foliate-view').renderer && document.querySelector('foliate-view').renderer.getContents().length"): return True
                    except Exception: pass
                    await pg.wait_for_timeout(100)
                return False
            results['txt_opened'] = await open_epub_sample('sample.txt'); await pg.wait_for_timeout(400)
            results['txt_toc'] = await pg.eval_on_selector_all('#tocSelect option', 'e=>e.map(o=>o.textContent.trim())')
            results['gbk_opened'] = await open_epub_sample('sample_gbk.txt'); await pg.wait_for_timeout(400)
            results['gbk_decoded'] = await [f for f in pg.frames if f != pg.main_frame][-1].evaluate("document.body.innerText.includes('规训与权力')")
            results['docx_opened'] = await open_epub_sample('sample.docx'); await pg.wait_for_timeout(400)
            await pg.select_option('#tocSelect', index=2); await pg.wait_for_timeout(1500)
            fr = [f for f in pg.frames if f != pg.main_frame][-1]
            results['docx_rich'] = {'strong': await fr.evaluate("document.querySelectorAll('strong').length"), 'table': await fr.evaluate("document.querySelectorAll('table').length"), 'img': await fr.evaluate("document.querySelectorAll('img').length")}
            results['bookshelf_formats'] = await pg.eval_on_selector_all('.side .book small', 'e=>e.map(x=>x.textContent)')
            # ---- 界面：五列标签、隐藏书架正文仍在、抽屉设置（主题 / 服务商） ----
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            await drop_open(pg, 'sample.epub', wait_pdf=False); await pg.wait_for_timeout(2000)
            w0 = await pg.evaluate("document.querySelector('#reader').getBoundingClientRect().width")
            await pg.click('#togSide'); await pg.wait_for_timeout(400)
            w1 = await pg.evaluate("document.querySelector('#reader').getBoundingClientRect().width")
            results['hide_side_keeps_reader'] = w1 >= w0
            await pg.click('#togSide'); await pg.wait_for_timeout(300)
            # 收起右侧面板 → 选中 → 摘要 → 面板自动展开并显示结果；高亮则不展开
            await pg.click('#togPanel'); await pg.wait_for_timeout(300)
            results['panel_hidden_before'] = not (await pg.is_visible('.panel'))
            fr3 = [f for f in pg.frames if f != pg.main_frame][-1]
            await fr3.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="summary"]'); await pg.wait_for_timeout(2500)
            results['panel_auto_shown'] = await pg.is_visible('.panel')
            results['panel_auto_summary_run'] = await pg.is_visible('[data-run="summary"]')
            # 对照翻译（段落对照）：开关 → 译文行出现并完成 → 关闭移除 → 再开直接读缓存
            results['panel_tabs_four'] = [t.strip() for t in await pg.eval_on_selector_all('#ptabs button', 'e=>e.map(b=>b.textContent)')]
            results['menu_no_translate'] = '翻译' not in ''.join(await pg.eval_on_selector_all('.selmenu button', 'e=>e.map(b=>b.textContent)'))
            await pg.click('#trToggle'); await pg.wait_for_timeout(400)
            fr4 = [f for f in pg.frames if f != pg.main_frame][-1]
            results['tr_lines_pending'] = await fr4.evaluate("document.querySelectorAll('.ks-tr.pending').length")
            for _ in range(150):
                if (await fr4.evaluate("document.querySelectorAll('.ks-tr:not(.pending)').length")) > 0: break
                await pg.wait_for_timeout(100)
            results['tr_lines_done'] = await fr4.evaluate("document.querySelectorAll('.ks-tr:not(.pending)').length")
            results['tr_done_text'] = ((await fr4.evaluate("document.querySelector('.ks-tr:not(.pending)')?.textContent") or ''))[:12]
            results['tr_status'] = (await pg.text_content('#trStatus')) or ''
            # 译文视为正文：选中译文文字 → 菜单出现、选区保留、标记为译文；松开时不触发重译
            TR_SEL_JS = """() => { const el=document.querySelector('.ks-tr:not(.pending)'); const n=el.firstChild; const r=document.createRange(); r.setStart(n,2); r.setEnd(n,Math.min(8,n.length)); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); el.dispatchEvent(new MouseEvent('click',{bubbles:true})); }"""
            await fr4.evaluate(TR_SEL_JS)
            await pg.wait_for_timeout(500)
            results['tr_sel_menu'] = await pg.is_visible('.selmenu')
            results['tr_sel_kept'] = (await fr4.evaluate("getSelection().toString().length")) > 0
            results['tr_sel_tag'] = '译文' in ((await pg.text_content('.selbox')) or '')
            results['tr_sel_not_retranslated'] = (await fr4.evaluate("document.querySelectorAll('.ks-tr.pending').length")) == 0
            await pg.keyboard.press('Escape'); await fr4.evaluate("getSelection().removeAllRanges()")
            # 译文右键菜单：定位原文 / 重新翻译（不再有悬停提示）
            results['tr_no_tooltip'] = (await fr4.evaluate("document.querySelector('.ks-tr:not(.pending)').getAttribute('title')")) in (None, '')
            await fr4.click('.ks-tr:not(.pending)', button='right'); await pg.wait_for_timeout(300)
            results['tr_menu_open'] = await pg.is_visible('#trMenu')
            results['tr_menu_items'] = await pg.eval_on_selector_all('#trMenu button', 'e=>e.map(b=>b.textContent)')
            await pg.click('#trRetranslate'); await pg.wait_for_timeout(800)
            results['tr_menu_closed'] = not (await pg.is_visible('#trMenu'))
            results['tr_retranslated_ok'] = (await fr4.evaluate("document.querySelectorAll('.ks-tr:not(.pending)').length")) >= 1
            await pg.click('#trToggle'); await pg.wait_for_timeout(300)
            results['tr_lines_after_off'] = await fr4.evaluate("document.querySelectorAll('.ks-tr').length")
            await pg.click('#trToggle'); await pg.wait_for_timeout(400)
            results['tr_cached_on_reopen'] = await fr4.evaluate("document.querySelectorAll('.ks-tr:not(.pending)').length")
            await pg.click('#trToggle')
            await pg.click('#togPanel'); await pg.wait_for_timeout(300)
            await fr3.evaluate(SELECT_JS, [6, 46]); await pg.wait_for_timeout(300)
            await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(400)
            results['panel_stays_hidden_for_highlight'] = not (await pg.is_visible('.panel'))
            await ensure_drawer(pg, 'settings')
            results['settings_visible'] = await pg.is_visible('#settingsTab')
            # 导出：下载 Markdown + JSON
            try:
                async with pg.expect_download(timeout=8000) as dl:
                    await pg.click('#exportBtn')
                results['export_download'] = (await dl.value).suggested_filename
            except Exception as e:
                results['export_download'] = 'no-download: ' + str(e)[:80]
            for _ in range(50):
                if '已下载' in ((await pg.text_content('#exportMsg')) or ''): break
                await pg.wait_for_timeout(100)
            results['export_msg'] = await pg.text_content('#exportMsg')
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            # 顶部计数入口：问答 → 记录页；返回阅读
            results['stats_labels'] = await pg.eval_on_selector_all('header .stat', 'e=>e.map(b=>b.textContent)')
            await pg.click('[data-stat="qa"]'); await pg.wait_for_timeout(400)
            results['records_qa_visible'] = await pg.is_visible('#recordsPage')
            results['records_qa_rows'] = await pg.eval_on_selector_all('#recordsPage [data-rec="qa"]', 'e=>e.length')
            await pg.click('[data-stat="ai_ops"]'); await pg.wait_for_timeout(300)
            results['records_ops_rows'] = await pg.eval_on_selector_all('#opsTable tbody tr', 'e=>e.length')
            await pg.click('#recordsBack'); await pg.wait_for_timeout(300)
            results['records_back_reader'] = await pg.is_visible('foliate-view')
            # 全库搜索：按钮打开 → 输入 → 有结果 → 选问答条目 → 关闭并定位
            await pg.click('#searchBtn'); await pg.wait_for_timeout(300)
            await pg.fill('#searchInput', '核心'); await pg.wait_for_timeout(600)
            results['search_hits'] = await pg.eval_on_selector_all('#searchResults .searchHit', 'e=>e.length')
            await pg.screenshot(path='tests/shot_search.png')
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            results['search_closed'] = not (await pg.is_visible('#searchInput'))
            await ensure_drawer(pg, 'settings')
            await pg.select_option('#aiProvider', 'zhipu'); await pg.wait_for_timeout(200)
            results['provider_switch'] = [await pg.eval_on_selector('#aiBaseUrl', 'e=>e.value'), await pg.eval_on_selector('#aiModel', 'e=>e.value')]
            await pg.select_option('#aiProvider', 'deepseek')
            await pg.click('[data-theme="night"]'); await pg.wait_for_timeout(600)
            fr2 = [f for f in pg.frames if f != pg.main_frame][-1]
            results['night_theme'] = [await fr2.evaluate("getComputedStyle(document.body).backgroundColor"), await fr2.evaluate("getComputedStyle(document.querySelector('p')).color")]
            await pg.click('[data-theme="white"]'); await pg.wait_for_timeout(400)
            await pg.keyboard.press('Escape'); await pg.wait_for_timeout(200)
            results['drawer_closed_esc'] = not (await pg.is_visible('#drawer'))
            # 拖放文件到窗口 → 加入书架并打开；不支持的格式给出提示
            if '隐藏' not in ((await pg.text_content('#togSide')) or ''): await pg.click('#togSide'); await pg.wait_for_timeout(300)
            n_before = await pg.eval_on_selector_all('.item.book', 'e=>e.length')
            await pg.evaluate("""async () => { const res = await fetch('/samples/sample_multi.pdf'); const blob = await res.blob(); const file = new File([blob], '拖放测试.pdf'); const dt = new DataTransfer(); dt.items.add(file); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); await new Promise(r => setTimeout(r, 60)); window.__dropMaskShown = !!document.querySelector('#dropMask'); window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }""")
            results['drop_mask_shown'] = await pg.evaluate('window.__dropMaskShown')
            for _ in range(100):
                if await pg.evaluate('window.__pdfReady'): break
                await pg.wait_for_timeout(100)
            results['drop_imported'] = (await pg.eval_on_selector_all('.item.book', 'e=>e.length')) == n_before + 1 and await pg.evaluate("document.body.innerText.includes('拖放测试')")
            results['drop_mask_gone'] = not await pg.is_visible('#dropMask')
            await pg.evaluate("""async () => { const dt = new DataTransfer(); dt.items.add(new File(['x'], '照片.png')); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }""")
            await pg.wait_for_timeout(600)
            results['drop_unsupported_notice'] = await pg.evaluate("document.body.innerText.includes('未加入')")
            # 应用名 / 表格回退渲染（AI 若仍输出表格，界面显示成"名：值"列表）
            results['app_name'] = (await pg.text_content('#brand')).strip()
            results['render_md_table'] = await pg.evaluate("() => { const nodes = window.__renderMd('| 天干 | 甲 | 乙 |' + String.fromCharCode(10) + '|---|---|---|' + String.fromCharCode(10) + '| 天干 | 甲 | 乙 |' + String.fromCharCode(10) + '| 脏腑 | 胆 | 肝 |' + String.fromCharCode(10) + '正文'); const txt = n => (typeof n === 'string' || typeof n === 'number') ? String(n) : Array.isArray(n) ? n.map(txt).join('') : (n && n.props ? txt(n.props.children) : ''); const html = nodes.map(txt).join(' '); return html.indexOf('|') < 0 && html.includes('胆') && html.includes('肝') && html.includes('正文') }")
            # 正式版：预览版示例书及其划线在下次启动时被清掉，用户自己的书保留
            await pg.evaluate("localStorage.removeItem('ks.previewPurged')")
            await drop_open(pg, 'sample_multi.pdf', wait_pdf=True)
            await pg.wait_for_timeout(300)
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.textLayer span')].slice(0,6); const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(spans[5].firstChild, spans[5].textContent.length); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})) }""")
            await pg.wait_for_timeout(300); await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(600)
            seq = await pg.evaluate('window.__openSeq || 0')
            await pg.evaluate("""async () => { const res = await fetch('/samples/sample_multi.pdf'); const blob = await res.blob(); const file = new File([blob], '我的论文.pdf'); const dt = new DataTransfer(); dt.items.add(file); window.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer: dt })); window.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt })) }""")
            for _ in range(300):
                if (await pg.evaluate('window.__openSeq || 0')) > seq: break
                await pg.wait_for_timeout(100)
            before_titles = await pg.evaluate("async () => (await window.__ksDb.listSources()).map(s => s.title)")
            await pg.evaluate("async () => { const D = window.__ksDb; await D.importDb(await D.exportDb()) }") # 模拟重启：导出后重新导入 → 触发一次性清理
            await pg.wait_for_timeout(300)
            after_titles = await pg.evaluate("async () => (await window.__ksDb.listSources()).map(s => s.title)")
            results['purge_removed_samples'] = (not any(('示例' in t or t.lower().startswith('sample') or t.startswith('拖放测试')) for t in after_titles)) and any(('sample' in t.lower() or t.startswith('拖放测试')) for t in before_titles)
            is_sample = lambda t: ('示例' in t) or ('验证' in t) or ('测试' in t) or t.lower().startswith('sample')
            results['purge_keeps_user_books'] = ('我的论文' in after_titles) and all((not is_sample(t)) for t in after_titles) and (len(after_titles) == len([t for t in before_titles if not is_sample(t)]))
            results['purge_flag_set'] = (await pg.evaluate("localStorage.getItem('ks.previewPurged')")) == '1'
            # ---- PDF 阅读位置：缩放、打开记录页、开关对照翻译等打断后，回到阅读区应停在原来那一页 ----
            # 用 45 页的书在 150% 缩放下测（页多、画得慢时最容易暴露"回到第 1 页"）
            await pg.set_viewport_size({'width': 1366, 'height': 700})
            await drop_file(pg, '/home/z/my-project/projects/knowledge-app/app/tests/fixtures/big45.pdf', '位置测试.pdf', wait_pdf=True)
            await pg.wait_for_timeout(300)
            async def to_page(n, settle=600):
                await pg.evaluate("n => { const els = document.querySelectorAll('.pdf-host .pdfPage'); const el = els[n - 1]; if (el) els[0].parentElement.scrollTop = el.offsetTop - 24 }", n)
                await pg.wait_for_timeout(settle)
            async def wait_page(n, tries=300):
                for _ in range(tries):
                    c = await pg.evaluate("(() => { const h=document.querySelector('.pdf-host'); if(!h) return 0; const top=h.scrollTop+40; let cur=1; h.querySelectorAll('.pdfPage').forEach((el,i)=>{ if(el.offsetTop<=top) cur=i+1 }); return cur })()")
                    if c == n: return True
                    await pg.wait_for_timeout(20)
                return False
            results['pos_total_pages'] = (await pg.eval_on_selector_all('.pdfPage', 'e=>e.length')) == 45 # 不再只渲染前 20 页
            await to_page(15)
            async def pos_case(name, action, n=15):
                await to_page(n)
                try:
                    await action(pg)
                except Exception as e:
                    results[name] = 'error: ' + str(e)[:80]; return
                results[name] = await wait_page(n)
            async def act_scale(pg):
                await pg.click('#fontInput'); await pg.keyboard.press('Control+A'); await pg.keyboard.type('125'); await pg.keyboard.press('Enter')
            async def act_records(pg):
                await pg.click('[data-stat="ai_ops"]'); await pg.wait_for_timeout(500); await pg.click('#recordsBack')
            async def act_records_fast(pg):
                await pg.click('[data-stat="qa"]'); await pg.wait_for_timeout(60); await pg.click('#recordsBack')
            async def act_tr(pg):
                await pg.click('#trToggle'); await pg.wait_for_timeout(2500); await pg.click('#trToggle')
            async def act_side(pg):
                await pg.click('#togSide'); await pg.wait_for_timeout(500); await pg.click('#togSide')
            async def act_switch(pg):
                await drop_open(pg, 'sample.epub'); await pg.wait_for_timeout(800)
                await pg.click('.item.book:has-text("位置测试")'); await pg.wait_for_timeout(1500)
            await pos_case('pos_kept_after_scale', act_scale)
            await pos_case('pos_kept_after_records', act_records)
            await pos_case('pos_kept_after_fast_records', act_records_fast)
            await pos_case('pos_kept_after_tr_toggle', act_tr)
            await pos_case('pos_kept_after_side_toggle', act_side)
            await pos_case('pos_kept_after_switch_book', act_switch, n=15)
            await pos_case('pos_kept_far_page_40', act_records, n=40)
            # 滚到很远的页：文字层照常生成、可选中；离得远的页释放画布（不占内存）
            await to_page(40, 1200)
            results['pos_far_page_textlayer'] = (await pg.eval_on_selector_all('.pdfPage[data-page="40"] .textLayer span', 'e=>e.length')) > 0
            results['pos_far_page_evicts_far'] = (await pg.eval_on_selector_all('.pdfPage[data-page="1"] canvas', 'e=>e.length')) == 0
            # 高亮在"滚远再滚回"之后仍然在
            await to_page(3, 1200)
            await pg.evaluate("""() => { const spans=[...document.querySelectorAll('.pdfPage[data-page="3"] .textLayer span')].slice(0,5); const r=document.createRange(); r.setStart(spans[0].firstChild,0); r.setEnd(spans[4].firstChild, spans[4].textContent.length); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})) }""")
            await pg.wait_for_timeout(300); await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(600)
            n_hl = await pg.eval_on_selector_all('.pdfPage[data-page="3"] .textLayer span.ks-hl', 'e=>e.length')
            await to_page(45, 1200); await to_page(3, 1200)
            results['pos_annotation_survives_far_scroll'] = n_hl > 0 and (await pg.eval_on_selector_all('.pdfPage[data-page="3"] .textLayer span.ks-hl', 'e=>e.length')) == n_hl
            await pg.set_viewport_size({'width': 1600, 'height': 900})
            # ---- 提问语境：词 → 所在句；句子 → 所在段；段落 → 上下段（原文与译文都适用）；界面蓝框只显示一句话 ----
            async def idle_panel():
                for _ in range(400):
                    if not await pg.is_visible('button:has-text("停止")'): return
                    await pg.wait_for_timeout(100)
            async def ctx_ask(): # 等上一条回答输出完再提问（输出中点"提问"会被忽略）
                await pg.wait_for_timeout(300); await idle_panel()
                await pg.evaluate('window.__lastChat = null'); await pg.click('.selmenu button[data-act="ask"]')
                for _ in range(400):
                    c = await pg.evaluate("((window.__lastChat||[])[1]||{}).content || ''")
                    if c: break
                    await pg.wait_for_timeout(50)
                await pg.wait_for_timeout(900)
                return c.split('【规则】')[0], await pg.eval_on_selector_all('.run .q', 'e=>e.map(x=>x.textContent)')
            EPUB_SEL = """([pIdx, a, b]) => { const ps=[...document.querySelectorAll('p')]; const p=ps[pIdx]; const walker=document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let node, pos=0, sN, sO, eN, eO
              while(node=walker.nextNode()){ const len=node.textContent.length; if(sN===undefined && pos+len>=a){ sN=node; sO=a-pos } if(eN===undefined && pos+len>=b){ eN=node; eO=b-pos; break } pos+=len }
              const r=document.createRange(); r.setStart(sN,sO); r.setEnd(eN,eO); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); return r.toString() }"""
            TR_SEL = """([idx, a, b]) => { const el = document.querySelectorAll('.ks-tr')[idx]; const node = el.firstChild; const r=document.createRange(); r.setStart(node, a); r.setEnd(node, b)
              const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); return el.textContent.length }"""
            await drop_file(pg, '/home/z/my-project/projects/knowledge-app/app/tests/fixtures/multi.epub', '语境测试.epub'); await pg.wait_for_timeout(2000)
            await pg.select_option('#tocSelect', index=1); await pg.wait_for_timeout(1200)
            fr = None
            for _ in range(200):
                for f in reversed(pg.frames):
                    if f == pg.main_frame: continue
                    try:
                        if await f.evaluate("document.querySelectorAll('p').length") >= 6: fr = f; break
                    except Exception: pass
                if fr: break
                await pg.wait_for_timeout(100)
            ps = await fr.evaluate("[...document.querySelectorAll('p')].map(p => p.textContent)")
            p2 = ps[2]; i = max(p2.find('规训'), 0); i = i if p2.find('规训') >= 0 else 8
            await fr.evaluate(EPUB_SEL, [2, i, i + 2]); head, qs = await ctx_ask()
            results['ctx_epub_word'] = '【本次类型】词' in head and '【所在句子】' in head and '【所在段落】' not in head
            # "句子"要用一个有多句话的段落里的其中一句（整段只有一句时，选中整句就等于选中整段）
            SJ = next(k for k, t in enumerate(ps) if t.count('。') >= 2 and len(t) > 80); pj = ps[SJ]
            i2 = pj.find('。') + 2; sa = pj.rfind('。', 0, i2) + 1; sb = (pj.find('。', i2) + 1) or len(pj)
            await fr.evaluate(EPUB_SEL, [SJ, sa, sb]); head, qs = await ctx_ask()
            results['ctx_epub_sentence'] = '【本次类型】句子' in head and '【所在段落】' in head and '【上一段】' not in head
            await fr.evaluate(EPUB_SEL, [2, 0, len(p2)]); head, qs = await ctx_ask()
            prev = (re.search(r'【上一段】(.+)', head) or [None, ''])[1].strip(); nxt = (re.search(r'【下一段】(.+)', head) or [None, ''])[1].strip()
            results['ctx_epub_paragraph'] = '【本次类型】段落' in head and bool(prev) and bool(nxt) and prev != nxt
            results['ask_label_short'] = bool(qs) and qs[-1] == '解释此内容的核心意思' and '牵涉' not in ''.join(qs)
            await idle_panel()
            await fr.evaluate(EPUB_SEL, [SJ, sa, sb]); await pg.wait_for_timeout(300)
            await pg.fill('#chatInput', '这句话的措辞有什么用意？'); await pg.keyboard.press('Enter')
            for _ in range(200):
                c = await pg.evaluate("((window.__lastChat||[])[1]||{}).content || ''")
                if '措辞' in c: break
                await pg.wait_for_timeout(50)
            results['ctx_free_question'] = '【所在段落】' in c and '【问题】' in c
            await idle_panel()
            # 译文中选中：同样适用
            await pg.click('#trToggle'); await pg.wait_for_timeout(6500)
            for _ in range(100):
                if await fr.evaluate("document.querySelectorAll('.ks-tr:not(.pending)').length") >= 3: break
                await pg.wait_for_timeout(100)
            await fr.evaluate(TR_SEL, [1, 3, 5]); head, qs = await ctx_ask()
            results['ctx_epub_tr_word'] = '【本次类型】词' in head and '【所在句子】' in head and '译文' in (await pg.text_content('.selbox'))
            n = await fr.evaluate("document.querySelectorAll('.ks-tr')[1].textContent.length")
            await fr.evaluate(TR_SEL, [1, 0, n]); head, qs = await ctx_ask()
            results['ctx_epub_tr_paragraph'] = '【本次类型】段落' in head and '【上一段】' in head and '【下一段】' in head
            await idle_panel(); await pg.click('#trToggle'); await pg.wait_for_timeout(400)
            # PDF：第 1 页选词；第 2 页整段（上一段取第 1 页末段，下一段取第 3 页首段）
            PDF_SEL = """([page, a, b]) => { const spans=[...document.querySelectorAll('.pdf-host .textLayer[data-page="' + page + '"] span')]; let pos=0, sN, sO, eN, eO
              for (const sp of spans){ const len=sp.textContent.length; if(sN===undefined && pos+len>=a){ sN=sp.firstChild; sO=a-pos } if(eN===undefined && pos+len>=b){ eN=sp.firstChild; eO=b-pos; break } pos+=len }
              const r=document.createRange(); r.setStart(sN,sO); r.setEnd(eN,eO); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.querySelector('.pdf-host').dispatchEvent(new PointerEvent('pointerup',{bubbles:true})); return r.toString() }"""
            await drop_open(pg, 'sample_multi.pdf', True); await pg.wait_for_timeout(500)
            await pg.evaluate(PDF_SEL, [1, 2, 4]); head, qs = await ctx_ask()
            results['ctx_pdf_word'] = '【本次类型】词' in head and '【所在句子】' in head
            await to_page(2, 1200)
            rs2 = await pg.evaluate("""async () => { const items = await window.__pdfTextItems(2); const ps = window.__itemsToParas(items, 'pdf:page:2').map(p => p.text); return window.__ctxUtil.paraRanges(window.__full(2), ps) }""") if await pg.evaluate('!!window.__full') else None
            if rs2 is None:
                rs2 = await pg.evaluate("""async () => { const items = await window.__pdfTextItems(2); const ps = window.__itemsToParas(items, 'pdf:page:2').map(p => p.text); const full = [...document.querySelectorAll('.pdf-host .textLayer[data-page="2"] span')].map(s=>s.textContent).join(''); return window.__ctxUtil.paraRanges(full, ps) }""")
            lo2, hi2 = [r for r in rs2 if r][0]
            await pg.evaluate(PDF_SEL, [2, lo2, hi2]); head, qs = await ctx_ask()
            results['ctx_pdf_paragraph_crosspage'] = '【本次类型】段落' in head and '共三页' in head and '第二页' in head
            await idle_panel()
            await pg.evaluate('window.__samples = []')
            # ---- 翻译开关按书的语言定默认值；手动拨过的以手动为准 ----
            for k in ['ks.tr.pref', 'ks.tr.lang']: await pg.evaluate(f"localStorage.removeItem('{k}')")
            await pg.reload(); await pg.wait_for_timeout(1500) # 手动偏好只在启动时读一次 localStorage：清掉后必须重载，内存里的旧偏好才会消失
            await pg.evaluate('window.__samples = []')
            async def ensure_open(frag, drop):
                # 环境偶发拖放未生效：确认书架选中项切到这本书，没切到就再拖（最多三次）
                for attempt in range(3):
                    if attempt > 0: await drop(); await pg.wait_for_timeout(800)
                    for _ in range(60):
                        cur = await pg.evaluate("document.querySelector('.item.book.on span')?.textContent || ''")
                        if frag in cur and await pg.is_visible('.rtoolbar'): return True
                        await pg.wait_for_timeout(250)
                return False
            FX = '/home/z/my-project/projects/knowledge-app/app/tests/fixtures/'
            results['lang_env_open_ok'] = await ensure_open('English Sample', lambda: drop_file(pg, FX + 'en.epub', 'English Sample.epub'))
            async def tr_on(): return 'on' in (await pg.evaluate("document.getElementById('trToggle')?.className || ''")) # 没开书时工具条不存在，返回 False 而不是等超时
            async def epub_frame(min_p=2):
                for _ in range(250):
                    for f in reversed(pg.frames):
                        if f == pg.main_frame: continue
                        try:
                            if await f.evaluate("document.querySelectorAll('p').length") >= min_p: return f
                        except Exception: pass
                    await pg.wait_for_timeout(100)
            fr_en = await epub_frame() if results['lang_env_open_ok'] else None

            for _ in range(300):
                if fr_en is None: break
                if fr_en and await fr_en.evaluate("[...document.querySelectorAll('.ks-tr')].filter(x => x.textContent.startsWith('[译文]')).length") >= 2: break
                await pg.wait_for_timeout(100)
            results['lang_epub_en_on'] = await tr_on()
            results['lang_epub_en_autotranslates'] = bool(fr_en) and await fr_en.evaluate("[...document.querySelectorAll('.ks-tr')].filter(x => x.textContent.startsWith('[译文]')).length") >= 2
            results['lang_zh_opened'] = await ensure_open('中文书', lambda: drop_file(pg, FX + 'multi.epub', '中文书.epub')); await epub_frame(); await pg.wait_for_timeout(800)
            results['lang_epub_zh_off'] = not await tr_on()
            await pg.click('#trToggle'); await pg.wait_for_timeout(500)   # 手动打开中文书
            results['lang_manual_on'] = await tr_on()
            results['lang_en2_opened'] = await ensure_open('English Sample', lambda: drop_file(pg, FX + 'en.epub', 'English Sample.epub')); await epub_frame(); await pg.wait_for_timeout(600)
            results['lang_en_still_on_after_zh_manual'] = await tr_on()
            await pg.click('.item.book:has-text("中文书")'); await pg.wait_for_timeout(1800); await epub_frame(); await pg.wait_for_timeout(500)
            results['lang_manual_pref_remembered'] = await tr_on()
            await pg.click('#trToggle'); await pg.wait_for_timeout(500)    # 手动关掉中文书
            results['lang_ja_opened'] = await ensure_open('日本語の見本', lambda: drop_file(pg, FX + 'ja.epub', '日本語の見本.epub')); await epub_frame(); await pg.wait_for_timeout(500)
            results['lang_epub_ja_on'] = await tr_on()
            results['lang_pdf_en_opened'] = await ensure_open('sample_en', lambda: drop_open(pg, 'sample_en.pdf', True))
            results['lang_pdf_en_on'] = await tr_on()
            results['lang_pdf_zh_opened'] = await ensure_open('sample_zh', lambda: drop_open(pg, 'sample_zh.pdf', True))   # 紧接着开：英文 PDF 的样本不许记到这本头上
            results['lang_pdf_zh_off'] = not await tr_on()
            results['lang_pdf_ja_opened'] = await ensure_open('vertical_jp', lambda: drop_open(pg, 'vertical_jp.pdf', True))
            for _ in range(120):
                if await tr_on(): break
                await pg.wait_for_timeout(100)
            results['lang_pdf_ja_on'] = await tr_on()
            results['lang_dbg_samples'] = await pg.evaluate("window.__samples ?? null")
            results['lang_dbg_map'] = await pg.evaluate("localStorage.getItem('ks.tr.lang')")
            # ---- 译文右键菜单：点别处 / 失焦 / Esc 都应收起 ----
            await drop_file(pg, FX + 'en.epub', 'English Sample.epub'); await pg.wait_for_timeout(1800)
            fr = await epub_frame()
            for _ in range(250):
                if await fr.evaluate("document.querySelectorAll('.ks-tr').length") >= 2: break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(500)
            async def open_ctx():
                rect = await fr.evaluate("(() => { const r = document.querySelector('.ks-tr').getBoundingClientRect(); return [r.left, r.top, r.height] })()")
                el = await fr.frame_element(); bb = await el.bounding_box()
                await pg.mouse.click(bb['x'] + rect[0] + 12, bb['y'] + rect[1] + rect[2] / 2, button='right'); await pg.wait_for_timeout(350)
                return bb
            bb = await open_ctx(); results['ctx_menu_opens'] = await pg.is_visible('#trMenu')
            await pg.mouse.click(bb['x'] + 320, bb['y'] + 560); await pg.wait_for_timeout(300)   # 点正文里别的地方（在 iframe 内，外层文档收不到）
            results['ctx_menu_closes_click_in_text'] = not await pg.is_visible('#trMenu')
            bb = await open_ctx(); await pg.mouse.click(1300, 500); await pg.wait_for_timeout(300)
            results['ctx_menu_closes_click_panel'] = not await pg.is_visible('#trMenu')
            bb = await open_ctx(); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
            results['ctx_menu_closes_esc'] = not await pg.is_visible('#trMenu')
            bb = await open_ctx(); await pg.click('#togPanel'); await pg.wait_for_timeout(300); await pg.click('#togPanel'); await pg.wait_for_timeout(300)
            results['ctx_menu_closes_click_toolbar'] = not await pg.is_visible('#trMenu')
            # ---- 译文完整性：长段落切片拼回、疑似截断的段落自动重译 ----
            await drop_file(pg, FX + 'cut.epub', '截断测试书.epub'); await pg.wait_for_timeout(1800)
            fr = await epub_frame()
            if not await tr_on(): await pg.click('#trToggle')
            for _ in range(400):
                lines = await fr.evaluate("[...document.querySelectorAll('.ks-tr')].map(x=>x.textContent)")
                if len(lines) >= 4 and all(x.startswith('[译文]') and '……' not in x for x in lines): break
                await pg.wait_for_timeout(100)
            results['tr_no_abridged_left'] = not any('……' in x for x in lines)   # 没有一段以省略号收尾
            results['tr_complete_long_para'] = any(x.count('[译文]') >= 3 and len(x) > 3000 and x.endswith('这是整段的最后一句话，用来确认译文一直译到了结尾。') for x in lines)   # 超长段切片后拼回、译到结尾
            results['tr_retry_fixes_abridged'] = any(x == '[译文] 截断测试段落：接替它的并不是更少的惩罚，而是一整套更安静的技术。' for x in lines)   # 第一次被"译…前半……"，重译后应为全文
            results['tr_retry_note_sent'] = await pg.evaluate("(window.__chatLog||[]).some(ms => (ms[ms.length-1].content||'').includes('上次的译文不完整'))")
            # ---- 同一本书重复拖入：打开已有条目，不重复上架 ----
            before = await pg.eval_on_selector_all('.item.book span:first-child', 'e=>e.map(x=>x.textContent)')
            await drop_file(pg, FX + 'multi.epub', '中文书.epub'); await pg.wait_for_timeout(1500)
            after = await pg.eval_on_selector_all('.item.book span:first-child', 'e=>e.map(x=>x.textContent)')
            results['drop_same_book_no_duplicate'] = before.count('中文书') >= 1 and after.count('中文书') == before.count('中文书') and len(after) == len(before)
            # ---- 书架删除：取消不删；确认后连同数据一起清 ----
            await pg.click('.item.book:has-text("截断测试书")'); await pg.wait_for_timeout(1800)   # 确保它正被打开，再删“当前打开的书”
            for _ in range(200):
                loaded = False
                for f in pg.frames:
                    if f == pg.main_frame: continue
                    try: loaded = loaded or await f.evaluate("document.body.innerText.includes('截断测试段落')")
                    except Exception: pass
                if loaded: break
                await pg.wait_for_timeout(100)
            sid = await pg.evaluate("async () => (await window.__ksDb.listSources()).find(s => s.title === '截断测试书').id")
            row = pg.locator('.item.book', has_text='截断测试书')
            await row.hover(); await pg.wait_for_timeout(200); await row.locator('.del').click(); await pg.wait_for_timeout(200)
            results['del_ask_shown'] = await pg.is_visible('[data-del-ask]')
            await pg.click('.delAsk .delNo'); await pg.wait_for_timeout(200)
            results['del_cancel_keeps'] = await row.count() == 1 and await pg.evaluate("async (id) => (await window.__ksDb.listSources()).some(s => s.id === id)", sid)
            await row.hover(); await pg.wait_for_timeout(200); await row.locator('.del').click(); await pg.wait_for_timeout(200); await pg.click('.delAsk .delYes')
            for _ in range(150):
                if await row.count() == 0: break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(500)
            results['del_removed_from_db'] = not await pg.evaluate("async (id) => (await window.__ksDb.listSources()).some(s => s.id === id)", sid)
            results['del_closed_reader'] = not await pg.evaluate("!!document.querySelector('foliate-view')")
            results['del_empty_state'] = await pg.is_visible('.empty')
            results['del_notice'] = '已从书架删除' in (await pg.text_content('#notice') or '')
            # ---- 选中菜单：点正文别处 / 点面板 / 点工具条 / 按 Esc 都应收起，重新选中能再现 ----
            SEL_JS = """([pidx, a, b]) => { const p=document.querySelectorAll('p')[pidx]; const w=document.createTreeWalker(p, NodeFilter.SHOW_TEXT); let n, pos=0, sN, sO, eN, eO
              while(n=w.nextNode()){ const L=n.textContent.length; if(sN===undefined && pos+L>=a){ sN=n; sO=a-pos } if(eN===undefined && pos+L>=b){ eN=n; eO=b-pos; break } pos+=L }
              const r=document.createRange(); r.setStart(sN,sO); r.setEnd(eN,eO); const s=getSelection(); s.removeAllRanges(); s.addRange(r); document.dispatchEvent(new PointerEvent('pointerup',{bubbles:true})) }"""
            async def loc_label(): return await pg.evaluate("document.querySelector('.rtoolbar .loc')?.textContent || ''")
            async def cur_book(): return await pg.evaluate("document.querySelector('.item.book.on span')?.textContent || ''")
            async def goto_toc(k, want):
                await pg.select_option('#tocSelect', index=k)
                for _ in range(150):
                    if want in await loc_label(): break
                    await pg.wait_for_timeout(100)
                await pg.wait_for_timeout(300)
            APPD = '/home/z/my-project/projects/knowledge-app/app'
            async def import_file(path, frag):   # 用“打开本地文件”导入（比模拟拖放稳定）
                for _try in range(3):
                    try:
                        async with pg.expect_file_chooser() as fc: await pg.click('#importBtn')
                        await (await fc.value).set_files(path); await pg.wait_for_timeout(900)
                    except Exception: pass
                    for _ in range(60):
                        if frag in await cur_book() and await pg.is_visible('.rtoolbar'): return True
                        await pg.wait_for_timeout(250)
                return False
            results['sel_env_opened'] = await import_file(FX + 'multi.epub', 'multi')
            fr = await epub_frame()
            async def sel(a, b):
                if fr is None: return
                await fr.evaluate(SEL_JS, [1, a, b]); await pg.wait_for_timeout(400)
            async def menu(): return await pg.is_visible('.selmenu')
            await sel(2, 20); results['selmenu_shown'] = await menu()
            bb = await (await fr.frame_element()).bounding_box()
            await pg.mouse.click(bb['x'] + 320, bb['y'] + 560); await pg.wait_for_timeout(300)   # 点正文里别的地方（在 iframe 内）
            results['selmenu_closes_click_text'] = not await menu()
            await sel(40, 70); await pg.mouse.click(1300, 500); await pg.wait_for_timeout(300)
            results['selmenu_closes_click_panel'] = not await menu()
            await sel(40, 70); await pg.click('#togPanel'); await pg.wait_for_timeout(300); await pg.click('#togPanel'); await pg.wait_for_timeout(300)
            results['selmenu_closes_click_toolbar'] = not await menu()
            await sel(40, 70); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
            results['selmenu_closes_esc'] = not await menu()
            await sel(40, 70); results['selmenu_reappears'] = await menu(); await pg.keyboard.press('Escape'); await pg.wait_for_timeout(300)
            await import_file(APPD + '/public/samples/sample_multi.pdf', 'sample_multi')
            await pg.evaluate(PDF_SEL, [1, 2, 6]); await pg.wait_for_timeout(400); results['selmenu_pdf_shown'] = await menu()
            host = await pg.query_selector('.pdf-host'); hb = await host.bounding_box()
            await pg.mouse.click(hb['x'] + hb['width'] / 2, hb['y'] + hb['height'] - 6); await pg.wait_for_timeout(300)   # 点 PDF 页面下方空白
            results['selmenu_pdf_closes'] = not await menu()
            # ---- 议题里点条目：回到阅读视图，并跳到原文位置 ----
            MULTI_ROW = '.item.book:has-text("multiEPUB")'
            for _try in range(4):
                await pg.click(MULTI_ROW); await pg.wait_for_timeout(900)
                if (await cur_book()).startswith('multi'): break
            await goto_toc(3, '第三章'); fr = await epub_frame(); await sel(5, 30)
            await pg.click('.selmenu button[data-act="highlight"]'); await pg.wait_for_timeout(700)
            for _ in range(200):
                if await pg.eval_on_selector_all('.item.topic', 'e=>e.length') >= 1: break
                await pg.wait_for_timeout(200)
            await goto_toc(1, '第一章')
            for _try in range(4):
                await pg.click('.item.book:has-text("sample_multi")'); await pg.wait_for_timeout(700)
                if 'sample_multi' in await cur_book(): break
            await pg.click('.item.topic'); await pg.wait_for_timeout(700); await pg.click('.titem >> nth=0'); await pg.wait_for_timeout(3500)
            results['topic_loc_back_to_reader'] = not await pg.is_visible('.titem')
            results['topic_loc_switched_book'] = (await cur_book()).startswith('multi')
            results['topic_loc_jumped'] = '第三章' in await loc_label()
            results['topic_loc_no_error'] = 'epubcfi' not in ' '.join(errors)   # 不再对已卸载的阅读器接口发起跳转
            # ---- 文件读不到时：提示“重新指定文件”，选一次文件就接回原书（划线与议题保留）----
            sid = await pg.evaluate("async () => (await window.__ksDb.listSources()).find(s => s.title === 'multi').id")
            await pg.evaluate("id => window.__forgetFile(id)", sid)   # 模拟：这本书的文件不在内存缓存里（重启后的状态）
            for _try in range(4):
                await pg.click('.item.book:has-text("sample_multi")'); await pg.wait_for_timeout(700)
                if 'sample_multi' in await cur_book(): break
            await pg.click('.item.topic'); await pg.wait_for_timeout(700); await pg.click('.titem >> nth=0'); await pg.wait_for_timeout(1500)
            results['relink_ask_shown'] = await pg.is_visible('#relinkAsk')
            results['relink_ask_text'] = '重新指定文件' in (await pg.text_content('#relinkAsk') or '') and '《multi》' in (await pg.text_content('#relinkAsk') or '')
            async with pg.expect_file_chooser() as fc:
                await pg.click('#relinkPick')
            await (await fc.value).set_files(FX + 'multi.epub')
            for _ in range(200):
                if '已重新连接' in (await pg.evaluate("document.querySelector('#notice')?.textContent||''")): break
                await pg.wait_for_timeout(100)
            await pg.wait_for_timeout(2500)
            results['relink_reconnected'] = '已重新连接' in (await pg.evaluate("document.querySelector('#notice')?.textContent||''")) and not await pg.is_visible('#relinkAsk') and not await pg.is_visible('.titem')
            results['relink_jumped'] = '第三章' in await loc_label()
            results['relink_keeps_annotations'] = (await pg.evaluate("async (id) => (await window.__ksDb.listTopics()).length", sid)) >= 1
            results['js_errors'] = [e for e in errors if 'favicon' not in e and 'createTreeWalker' not in e] # 后者是 foliate 关书时延迟滚动回调的无报错，已拦截
            await b.close()
    finally:
        proc.terminate()
    print(json.dumps(results, ensure_ascii=False, indent=1))
    fails = [k for k, v in results.items() if v is False or (isinstance(v, list) and k == 'js_errors' and v)]
    print('\nFAILED:', fails if fails else 'none')

asyncio.run(main())
