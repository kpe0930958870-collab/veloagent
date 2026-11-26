# VeloAgent — แปลง Markdown เป็น Word (.docx) และ PDF สำหรับงานระดับ "AI ในเครื่อง"
# AI ในเครื่องเขียนเนื้อหาเป็น Markdown ได้ แต่เขียนโค้ดสร้างไฟล์ไม่แม่น → ให้สคริปต์นี้สร้างไฟล์แทน (ไม่ใช้ token)
# ใช้: python md2docx.py <in.md> <out.docx> [out.pdf]
# รองรับ: # หัวข้อ 1-3, - / * รายการ, 1. รายการเลข, ตาราง | a | b |, **ตัวหนา**, ย่อหน้า
import re
import sys

from docx import Document
from docx.oxml.ns import qn
from docx.shared import Pt

FONT = 'TH SarabunPSK'


def set_font(style_or_run, size=None):
    f = style_or_run.font
    f.name = FONT
    if size:
        f.size = Pt(size)
    rpr = style_or_run.element.get_or_add_rPr()
    fonts = rpr.find(qn('w:rFonts'))
    if fonts is None:
        fonts = rpr.makeelement(qn('w:rFonts'), {})
        rpr.append(fonts)
    for k in ('w:ascii', 'w:hAnsi', 'w:cs', 'w:eastAsia'):
        fonts.set(qn(k), FONT)
    cs = rpr.find(qn('w:szCs'))
    if size:
        if cs is None:
            cs = rpr.makeelement(qn('w:szCs'), {})
            rpr.append(cs)
        cs.set(qn('w:val'), str(int(size * 2)))


def add_runs(par, text):
    # **ตัวหนา** → run ตัวหนา; ที่เหลือเป็นข้อความปกติ
    for i, part in enumerate(re.split(r'\*\*(.+?)\*\*', text)):
        if not part:
            continue
        run = par.add_run(part.replace('`', ''))
        run.bold = i % 2 == 1
        set_font(run)


def convert(md_path, docx_path):
    doc = Document()
    set_font(doc.styles['Normal'], 16)
    for name, size in (('Heading 1', 22), ('Heading 2', 18), ('Heading 3', 16), ('Title', 26)):
        set_font(doc.styles[name], size)
    lines = open(md_path, encoding='utf-8').read().splitlines()
    table_rows = []

    def flush_table():
        rows = [r for r in table_rows if not re.match(r'^\s*\|?\s*:?-{2,}', r)]
        table_rows.clear()
        if not rows:
            return
        cells = [[c.strip() for c in r.strip().strip('|').split('|')] for r in rows]
        width = max(len(r) for r in cells)
        t = doc.add_table(rows=len(cells), cols=width)
        t.style = 'Table Grid'
        for ri, row in enumerate(cells):
            for ci in range(width):
                cell = t.cell(ri, ci)
                cell.text = ''
                add_runs(cell.paragraphs[0], row[ci] if ci < len(row) else '')
                if ri == 0:
                    for r in cell.paragraphs[0].runs:
                        r.bold = True

    for line in lines:
        if line.strip().startswith('|'):
            table_rows.append(line)
            continue
        if table_rows:
            flush_table()
        m = re.match(r'^(#{1,3})\s+(.*)$', line)
        if m:
            add_runs(doc.add_heading(level=len(m.group(1))), m.group(2).strip())
        elif re.match(r'^\s*[-*]\s+', line):
            add_runs(doc.add_paragraph(style='List Bullet'), re.sub(r'^\s*[-*]\s+', '', line))
        elif re.match(r'^\s*\d+[.)]\s+', line):
            add_runs(doc.add_paragraph(style='List Number'), re.sub(r'^\s*\d+[.)]\s+', '', line))
        elif line.strip() in ('---', '***'):
            doc.add_page_break()
        elif line.strip():
            add_runs(doc.add_paragraph(), line.strip())
    if table_rows:
        flush_table()
    doc.save(docx_path)


def to_pdf(docx_path, pdf_path):
    # docx2pdf ใช้ Microsoft Word → ฟอนต์ไทยตรงกับ Word; ไม่มี Word = ไม่มี PDF (ผู้คุมจะทักแล้วส่งต่อให้ AI ที่เก่งกว่า)
    try:
        from docx2pdf import convert as d2p
        d2p(docx_path, pdf_path)
        return True
    except Exception as e:  # noqa: BLE001
        print('pdf failed:', e, file=sys.stderr)
        return False


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('usage: md2docx.py in.md out.docx [out.pdf]', file=sys.stderr)
        sys.exit(2)
    convert(sys.argv[1], sys.argv[2])
    ok = True
    if len(sys.argv) > 3:
        ok = to_pdf(sys.argv[2], sys.argv[3])
    print('ok' if ok else 'docx only')
