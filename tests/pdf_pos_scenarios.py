"""复现：PDF 阅读过程中做了别的操作再回到阅读区，是否还在原来的页。
用法：python3 tests/pdf_pos_scenarios.py [样张名: sample|big45] [目标页号] [DPR] [窗口宽] [窗口高]
"""
import asyncio
import sys

sys.path.insert(0, '/home/z/my-project/projects/knowledge-app/app/tests')
from harness import URL, ensure_server, launch, drop_file, drop_open, pdf_page, scroll_to_page, scroll_to_last  # noqa: E402

sample = sys.argv[1] if len(sys.argv) > 1 else 'sample'
target = int(sys.argv[2]) if len(sys.argv) > 2 else 3
dpr = float(sys.argv[3]) if len(sys.argv) > 3 else 1.5
vw = int(sys.argv[4]) if len(sys.argv) > 4 else 1600
vh = int(sys.argv[5]) if len(sys.argv) > 5 else 800


async def fresh_pdf(pg):
    if sample == 'big45': await drop_file(pg, '/home/z/my-project/projects/knowledge-app/app/tests/fixtures/big45.pdf', '位置测试.pdf', wait_pdf=True)
    else: await drop_open(pg, 'sample_multi.pdf', '位置测试.pdf', wait_pdf=True)
    await pg.wait_for_timeout(300)


async def to_target(pg):
    await scroll_to_page(pg, target, 700)


async def main():
    proc = ensure_server()
    async with launch() as b:
        pg = await b.new_page(viewport={'width': vw, 'height': vh}, device_scale_factor=dpr)
        errs = []; pg.on('pageerror', lambda e: errs.append(str(e)[:120]))
        await pg.goto(URL); await pg.wait_for_timeout(500)
        await fresh_pdf(pg)
        await to_target(pg)
        base = await pdf_page(pg)
        print(f'基准（样张 {sample}，DPR {dpr}，窗口 {vw}x{vh}）：目标第 {target} 页 →', base)

        async def scenario(name, action, settle=1500):
            await fresh_pdf(pg)
            await to_target(pg)
            before = (await pdf_page(pg))[0]
            try:
                await action(pg)
            except Exception as e:
                print(f'  {name}: 操作失败 {str(e)[:100]}'); return
            await pg.wait_for_timeout(settle)
            after = await pdf_page(pg)
            ok = after is not None and after[0] == before
            print(f'{"OK  " if ok else "FAIL"} {name}: 之前第 {before} 页 → 之后 {after}')

        def sc_stat(stat):
            async def a(pg):
                await pg.click(f'[data-stat="{stat}"]'); await pg.wait_for_timeout(500); await pg.click('#recordsBack')
            return a

        def toggle(sel):
            async def a(pg):
                await pg.click(sel); await pg.wait_for_timeout(500); await pg.click(sel)
            return a

        await scenario('输入缩放 120%', lambda pg: scale_input(pg, '120'), 4000)
        await scenario('A＋ 放大', lambda pg: pg.click('#fontPlus'), 4000)
        await scenario('A－ 缩小', lambda pg: pg.click('#fontMinus'), 4000)
        await scenario('顶栏「AI 调用」→ 回到阅读', sc_stat('ai_ops'))
        await scenario('顶栏「问答」→ 回到阅读', sc_stat('qa'))
        await scenario('顶栏「抽取」→ 回到阅读', sc_stat('extractions'))
        await scenario('顶栏「来源」', lambda pg: pg.click('[data-stat="sources"]'))
        await scenario('隐藏书架 → 显示书架', toggle('#togSide'))
        await scenario('隐藏面板 → 显示面板', toggle('#togPanel'))
        await scenario('打开左上角抽屉 → 关闭', drawer)
        await scenario('开对照翻译 → 关', tr_toggle, 5000)
        await scenario('换到别的书再切回来', switch_book)
        await scenario('滚到该页后立刻点「AI 调用」', quick_stat)
        print('js 错误：', errs)
    if proc: proc.terminate()


async def scale_input(pg, v):
    await pg.click('#fontInput'); await pg.keyboard.press('Control+A'); await pg.keyboard.type(v); await pg.keyboard.press('Enter')


async def drawer(pg):
    await pg.click('#brand'); await pg.wait_for_timeout(500); await pg.keyboard.press('Escape')


async def tr_toggle(pg):
    await pg.click('#trToggle'); await pg.wait_for_timeout(2500); await pg.click('#trToggle')


async def switch_book(pg):
    await drop_open(pg, 'sample.epub'); await pg.wait_for_timeout(800)
    await pg.click('.item.book:has-text("位置测试")'); await pg.wait_for_timeout(2500)


async def quick_stat(pg):
    # 不先等待：刚滚到目标页就离开阅读区
    await pg.evaluate("n => { const els = document.querySelectorAll('.pdf-host .pdfPage'); els[0].parentElement.scrollTop = els[n - 1].offsetTop - 24 }", target)
    await pg.click('[data-stat="ai_ops"]'); await pg.wait_for_timeout(500); await pg.click('#recordsBack')


if __name__ == '__main__':
    asyncio.run(main())
