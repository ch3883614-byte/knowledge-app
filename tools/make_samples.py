# -*- coding: utf-8 -*-
"""生成阶段 0 的测试样本：示例 EPUB、中文横排 PDF、日文竖排 PDF、英文 PDF。
运行：python3 tools/make_samples.py  → 输出到 public/samples/
所有文字均为本项目撰写的示意文本，不引用任何受版权保护的原文。"""
import os, zipfile, io
from reportlab.pdfgen import canvas
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.cidfonts import UnicodeCIDFont

OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'samples')
os.makedirs(OUT, exist_ok=True)

CH1 = """十八世纪末，公开处刑的场面逐渐从欧洲的城市广场上退场。接替它的并不是更少的惩罚，而是一整套更安静的技术：时间表、队列操练、重复考核、个人档案。它们看起来毫不起眼，甚至带着善意的面具——学校用它提高效率，医院用它照料病人，工厂用它组织生产。这些技术 dispersed 在各种机构之中，却共享着同一种逻辑：把人的身体当作可以安排、可以度量、可以改进的对象。"""
CH2 = """福柯把这套技术的总和称作"规训权力"。它的杠杆不再是令人畏惧的酷刑，而是"正常"：用一套可以测量的标准去衡量每一个身体，让偏离标准的人自动显形。权力因此不再需要时时在场——它被写进课表、厂房的平面图和考试的名次里。规训不生产服从者的意识，它生产"驯顺而有用的"身体：能力的最大化与支配的最大化同时成立。"""
CH3 = """半个多世纪后，韩炳哲宣称这种图景已经翻转。禁令与"应当"的规训社会让位于诱惑与"能够"的功绩社会，主体不再被他人规训，而是自愿地、兴奋地自我开发——他称这种形态为绩效主体：每个人都是自己的监工。今天，当我们讨论平台如何计算和定价用户的注意力时，这场争论并没有结束，只是换了战场。"""

JP_COLS = ["権力は沈黙のうちに", "身体を整理し測定する", "規律は刑罰ではなく正常を", "てこととして作用する", "読者よこの一文を抽出せよ"]

def xhtml(title, body):
    paras = ''.join(f'<p>{p}</p>' for p in body.split('\n'))
    return f'''<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="zh"><head><meta charset="utf-8"/><title>{title}</title>
<style>body{{font-family:serif;line-height:1.9;margin:1em}} p{{text-indent:2em;margin:0 0 1em}}</style></head>
<body><h2>{title}</h2>{paras}</body></html>'''

def make_epub():
    path = os.path.join(OUT, 'sample.epub')
    chapters = [('ch1', '第一章 酷刑的退场', CH1), ('ch2', '第二章 规训权力', CH2), ('ch3', '第三章 从规训到功绩', CH3)]
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr(zipfile.ZipInfo('mimetype'), 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', '''<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>''')
        items = ''.join(f'<item id="{i}" href="{i}.xhtml" media-type="application/xhtml+xml"/>' for i, _, _ in chapters)
        spine = ''.join(f'<itemref idref="{i}"/>' for i, _, _ in chapters)
        z.writestr('OEBPS/content.opf', f'''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="zh">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">urn:uuid:ks-sample-epub</dc:identifier><dc:title>规训与权力（示意）</dc:title><dc:language>zh</dc:language><dc:creator>个人知识系统示例</dc:creator></metadata>
<manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>{items}</manifest>
<spine>{spine}</spine></package>''')
        toc = ''.join(f'<li><a href="{i}.xhtml">{t}</a></li>' for i, t, _ in chapters)
        z.writestr('OEBPS/nav.xhtml', f'<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>目录</title></head><body><nav epub:type="toc"><h1>目录</h1><ol>{toc}</ol></nav></body></html>')
        for i, t, b in chapters:
            z.writestr(f'OEBPS/{i}.xhtml', xhtml(t, b))
    print('epub', path, os.path.getsize(path))

def make_zh_pdf():
    pdfmetrics.registerFont(UnicodeCIDFont('STSong-Light'))
    path = os.path.join(OUT, 'sample_zh.pdf')
    c = canvas.Canvas(path)
    c.setFont('STSong-Light', 11)
    text = c.beginText(60, 780); text.setLeading(20)
    for line in CH2.replace('。', '。\n').split('\n'):
        text.textLine(line.strip())
    c.drawText(text); c.showPage(); c.save()
    print('zh pdf', path, os.path.getsize(path))

def make_jp_vertical_pdf():
    pdfmetrics.registerFont(UnicodeCIDFont('HeiseiKakuGo-W5'))
    path = os.path.join(OUT, 'vertical_jp.pdf')
    c = canvas.Canvas(path)
    c.setFont('HeiseiKakuGo-W5', 13)
    # 竖排：每列自上而下，列自右向左；每个字符单独定位（真实竖排 PDF 在抽取器眼中的样子）
    x = 520
    for col in JP_COLS:
        y = 790
        for ch in col:
            c.drawString(x, y, ch)
            y -= 16
        x -= 24
    c.showPage(); c.save()
    print('jp vertical pdf', path, os.path.getsize(path))

def make_en_pdf():
    path = os.path.join(OUT, 'sample_en.pdf')
    c = canvas.Canvas(path)
    c.setFont('Helvetica', 11)
    text = c.beginText(60, 780); text.setLeading(16)
    for line in ["Disciplinary power replaces the spectacle of punishment with quiet techniques:", "timetables, drills, examinations and records. Its lever is no longer fear but normality."]:
        text.textLine(line)
    c.drawText(text); c.showPage(); c.save()
    print('en pdf', path, os.path.getsize(path))

if __name__ == '__main__':
    make_epub(); make_zh_pdf(); make_jp_vertical_pdf(); make_en_pdf()
