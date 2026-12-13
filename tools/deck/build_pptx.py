"""Turn the HTML pitch deck into an editable 16:9 .pptx (python-pptx).

Run:  python tools/deck/build_pptx.py [input.html] [output.pptx]
Defaults: docs/deck/sehat-saathi-deck.html -> docs/deck/Sehat-Saathi-Pitch-Deck.pptx

Every slide is driven by the HTML structure; no slide text is hard-coded.
It reads one file and writes one file. Text heights are estimated from characters
per line, not measured with real fonts, so open the result and look at each slide.
Deliberately skipped: decorative .ring circles; the <script> layout self-check;
inline margin/gap styles; the pill background of .tag-s / .tag-a labels (their
text is kept, bold and coloured); the coloured top border of .step cards;
colspan / rowspan; nested lists (flattened into their item).
"""
import math
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

from lxml import etree
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.ns import qn
from pptx.util import Inches, Pt

ROOT = Path(__file__).resolve().parents[2]
SLIDE_W, SLIDE_H = 13.333, 7.5
LEFT, WIDTH, TOP, BOTTOM = 0.8, 11.73, 0.6, 6.85  # content area in inches; the footer sits below BOTTOM
SANS, SERIF, INDIC = 'Segoe UI', 'Georgia', 'Nirmala UI'
LEAD = 1.3  # line pitch as a multiple of the font size
SCALES = (1.0, 0.94, 0.88, 0.82, 0.76, 0.7, 0.64)  # text scales tried, largest first
BROWN = '9A5310'
BREAK = ('\n', False, None, 1.0)
INLINE = {'b', 'strong', 'em', 'i', 'u', 'span', 'small', 'br', 'a', 'code', 'sup', 'sub'}
VOID = {'br', 'col', 'meta', 'link', 'img', 'hr', 'input'}
ALIGN = {'l': PP_ALIGN.LEFT, 'c': PP_ALIGN.CENTER, 'r': PP_ALIGN.RIGHT}
DEVA = re.compile('[\u0900-\u097f]')

COL = {
    'bg': 'FBF7F0', 'paper': 'FFFDF9', 'ink': '1D2A2E', 'muted': '5B6A6E', 'teal': '0E5C5A',
    'teal-2': '13807C', 'teal-soft': 'E3F0EE', 'saffron': 'E8892B', 'saffron-soft': 'FCEBD7',
    'line': 'E6DED1', 'red': 'B4442F',
}
LIGHT = {'ink': 'ink', 'muted': 'muted', 'head': 'teal', 'accent': 'saffron', 'strong': None, 'foot': 'muted'}
DARK = {'ink': 'EAF4F2', 'muted': 'CFE5E1', 'head': 'FFFFFF', 'accent': 'F7C08A', 'strong': 'FFD3A3', 'foot': 'A9CCC7'}
TONE = {'red': 'red', 'r': 'red', 'saf': 'B8661A', 'ai': '4A5A9C', 'grey': '6B7C80', 'g': '6B7C80'}
GAP = {
    'eyebrow': .05, 'h1': .2, 'h2': .18, 'h3': .06, 'n': .03, 'l': .02, 'k': .03, 'pill': .09,
    'top': .02, 'down': .02, 'rung': .02, 'b': .07, 'statrow': .1,
}
STYLES = {
    'h1': (60, dict(font=SERIF, bold=True, color='head', lead=1.08, wf=0.52, fit=1)),
    'h2': (30, dict(font=SERIF, bold=True, color='head', lead=1.12, wf=0.52, fit=1)),
    'h3': (16, dict(bold=True, color='head')),
    'eyebrow': (13, dict(bold=True, caps=True, color='accent')),
    'k': (11, dict(bold=True, caps=True, color='accent')),
    'n': (28, dict(font=SERIF, bold=True, color='head', lead=1.1, wf=0.56, fit=1)),
    'l': (13.5, {}), 'src': (10.5, dict(color='muted')), 'sources': (11.5, dict(color='muted')),
    'tag': (25, {}), 'team': (16, dict(color='muted')), 'small': (12.5, {}),
    'down': (10, dict(color='muted', align='c')), 'go': (16, dict(bold=True, color='muted', align='c')),
}


def tone(c):
    return next((TONE[k] for k in sorted(c) if k in TONE), 'teal')


def hex6(c):
    h = (COL.get(c) or c).lstrip('#')
    if len(h) == 3:
        h = ''.join(ch * 2 for ch in h)
    return h.upper()


def rgb(c):
    return RGBColor.from_string(hex6(c))


class Node:
    def __init__(self, tag, attrs=None):
        self.tag = tag
        self.attrs = attrs or {}
        self.kids = []
        self.cls = set((self.attrs.get('class') or '').split())

    def els(self):
        return [k for k in self.kids if isinstance(k, Node)]

    def find(self, key):
        out = []
        for k in self.els():
            if k.tag == key or key in k.cls:
                out.append(k)
            out.extend(k.find(key))
        return out

    def style(self, pattern):
        m = re.search(pattern, self.attrs.get('style') or '')
        return m.group(1) if m else None

    def color(self):
        return self.style(r'(?<![\w-])color\s*:\s*(#[0-9a-fA-F]{6}|#[0-9a-fA-F]{3})\b')

    def size(self):
        v = self.style(r'font-size\s*:\s*([\d.]+)pt')
        return float(v) if v else None


class Tree(HTMLParser):
    def __init__(self):
        super().__init__()
        self.root = Node('root')
        self.stack = [self.root]

    def handle_starttag(self, tag, attrs):
        node = Node(tag, dict(attrs))
        self.stack[-1].kids.append(node)
        if tag not in VOID:
            self.stack.append(node)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                return

    def handle_data(self, data):
        self.stack[-1].kids.append(data)


def read_css(html):
    root = re.search(r':root\s*\{([^}]*)\}', html)
    for name, val in re.findall(r'--([\w-]+)\s*:\s*#([0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b', root.group(1) if root else ''):
        COL[name] = val
    grids = {}
    for cls, value in re.findall(r'\.([\w-]+)\s*\{[^}]*?grid-template-columns:\s*([^;}]+)', html):
        grids[cls] = [float(v) for v in re.findall(r'([\d.]+)fr', value)]
    return grids


def runs(n, bold, color, rel, strong):
    """Inline content as (text, bold, colour, relative size) runs; the text '\\n' is a line break."""
    out = []
    for k in n.kids:
        if isinstance(k, str):
            out.append((re.sub(r'\s+', ' ', k), bold, color, rel))
        elif k.tag == 'br':
            out.append(BREAK)
        elif k.tag in ('b', 'strong'):
            out += runs(k, True, k.color() or strong, rel, strong)
        elif k.cls & {'hi', 'tag-s', 'num'}:
            out += runs(k, True, 'head', rel, strong)
            if 'num' in k.cls:
                out.append(('  ', False, None, rel))
        elif 'tag-a' in k.cls:
            out += runs(k, True, BROWN, rel, strong)
        elif 'ok' in k.cls:
            out += runs(k, True, 'teal-2', rel, strong)
        elif k.tag == 'small':
            out += runs(k, True, color, rel * 0.75, strong)
        elif 'en' in k.cls or (k.tag == 'span' and 'q' in n.cls):
            out += [BREAK] + runs(k, False, color, rel * 0.82, strong)
        else:
            out += runs(k, bold, k.color() or color, rel, strong)
    return out


def tidy(rs):
    # HTML source leaves spaces at the edges and around line breaks
    out = []
    for t, *style in rs:
        if t != '\n' and (not out or out[-1][0] == '\n' or out[-1][0].endswith(' ')):
            t = t.lstrip()
        if t == '\n' and out and out[-1][0] != '\n':
            out[-1] = (out[-1][0].rstrip(), *out[-1][1:])
        if t:
            out.append((t, *style))
    if out and out[-1][0] != '\n':
        out[-1] = (out[-1][0].rstrip(), *out[-1][1:])
    return [r for r in out if r[0]]


def para(n, bold=False, strong='strong'):
    return tidy(runs(n, bold, None, 1.0, strong))


def lines(paras, w, pt, o):
    """Estimated wrapped lines in w inches: characters, weighted for bold and size, over characters per line."""
    cpl = max(3.0, (w - (0.25 if o.get('bullet') else 0)) * 72 / (pt * o.get('wf', 0.55) * (1.22 if o.get('caps') else 1)))
    total = 0
    for rs in paras:
        seg = 0.0
        for t, bold, _, rel in rs + [BREAK]:
            if t == '\n':
                total += max(1, math.ceil(seg / cpl))
                seg = 0.0
            else:
                seg += len(t) * rel * (1.07 if bold or o.get('bold') else 1)
    return total


def height(paras, w, pt, o):
    return (lines(paras, w, pt, o) * pt * o.get('lead', LEAD) + (len(paras) - 1) * pt * o.get('space', 0)) / 72


def write(d, tf, paras, pt, o):
    """Fill the text frame of a shape or table cell with paragraphs of styled, editable runs."""
    for i, rs in enumerate(paras):
        p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
        p.alignment = ALIGN[o.get('align', 'l')]
        p.line_spacing = Pt(pt * o.get('lead', LEAD))  # exact pitch keeps measured heights valid for any font
        p.space_after = Pt(pt * o.get('space', 0) if i < len(paras) - 1 else 0)
        if o.get('bullet'):
            pPr = p._p.get_or_add_pPr()  # must come after the spacing lines: XML order matters
            pPr.set('marL', str(int(Inches(0.25))))
            pPr.set('indent', str(-int(Inches(0.25))))
            etree.SubElement(etree.SubElement(pPr, qn('a:buClr')), qn('a:srgbClr'), val=hex6('saffron'))
            etree.SubElement(pPr, qn('a:buFont'), typeface='Arial')
            etree.SubElement(pPr, qn('a:buChar'), char='•')
        for t, bold, color, rel in rs:
            if t == '\n':
                p.add_line_break()
                continue
            r = p.add_run()
            r.text = t
            f = r.font
            deva = bool(DEVA.search(t))
            f.name = INDIC if deva else o.get('font', SANS)
            f.size = Pt(pt * rel)
            f.bold = bool(bold or o.get('bold'))
            base = o.get('color', 'ink')
            name = (d.t.get(color, color) if color else None) or d.t.get(base, base)
            f.color.rgb = rgb(name)
            rPr = r._r.get_or_add_rPr()
            if o.get('caps'):
                rPr.set('cap', 'all')
                rPr.set('spc', '100')
            if deva:
                etree.SubElement(rPr, qn('a:cs'), typeface=INDIC)


def rect(d, x, y, w, h, fill, line=None, shape=MSO_SHAPE.ROUNDED_RECTANGLE):
    s = d.slide.shapes.add_shape(shape, Inches(x), Inches(y), Inches(w), Inches(h))
    s.fill.solid()
    s.fill.fore_color.rgb = rgb(fill)
    if line:
        s.line.color.rgb = rgb(line)
        s.line.width = Pt(0.75)
    else:
        s.line.fill.background()
    s.shadow.inherit = False
    if shape == MSO_SHAPE.ROUNDED_RECTANGLE:
        s.adjustments[0] = min(0.5, 0.09 / max(0.01, min(w, h)))
    return s


def text(d, x, y, w, paras, pt, draw, min_h=0, **o):
    """One native text shape (a filled rounded rectangle when fill= is given); returns its height in inches."""
    paras = [p for p in paras if p]
    if not paras:
        return 0
    px, py = o.get('pad', (0, 0))
    pt *= d.scale
    if o.get('fit'):
        for size in (pt, pt * .92, pt * .84, pt * .76):
            if lines(paras, w - 2 * px, size, o) <= o['fit']:
                pt = size
                break
    h = max(min_h, height(paras, w - 2 * px, pt, o) + 2 * py)
    if not draw:
        return h
    if o.get('fill'):
        shp = rect(d, x, y, w, h, o['fill'], o.get('line'))
        if o.get('bar'):
            rect(d, x, y + 0.05, 0.06, h - 0.1, o['bar'], shape=MSO_SHAPE.RECTANGLE)
    else:
        shp = d.slide.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h))
    tf = shp.text_frame
    tf.word_wrap = True
    tf.auto_size = MSO_AUTO_SIZE.NONE
    tf.margin_left = tf.margin_right = Inches(px)
    tf.margin_top = tf.margin_bottom = Inches(py)
    tf.vertical_anchor = MSO_ANCHOR.MIDDLE if o.get('fill') else MSO_ANCHOR.TOP
    write(d, tf, paras, pt, o)
    d.texts += 1
    return h


class Ctx:
    def __init__(self, slide, theme, grids):
        self.slide, self.t, self.grids = slide, theme, grids
        self.scale = 1.0
        self.body = 16.0
        self.texts = 0
        self.tables = 0


def parts(n):
    """The block children of a container, in order."""
    out, loose = [], None
    for k in n.kids:
        el = isinstance(k, Node)
        if el and (k.tag in ('script', 'style', 'colgroup') or k.cls & {'ring', 'foot'}):
            continue  # decoration, footer (drawn separately), non-content
        if el and (k.tag not in INLINE or 'pill' in k.cls):
            out.append(k)
            loose = None
        elif el or k.strip() or loose is not None:
            if loose is None:
                loose = Node('p')
                out.append(loose)
            loose.kids.append(k)  # loose text becomes a paragraph so no words are lost
    return out


def flow(d, n, x, y, w, draw, fill=0):
    """Stack the blocks of n top to bottom (only measure when draw is False); returns the height used.

    Neighbouring .stat blocks share a row of cards when each gets 2.3 in, else they stack. With fill, the
    last .cols row grows into the spare room, as it does in the HTML.
    """
    items = []
    for k in parts(n):
        prev = items[-1] if items else None
        if 'stat' in k.cls and prev is not None and 'statrow' in prev.cls and w / (len(prev.kids) + 1) >= 2.3:
            prev.kids.append(k)
        elif 'stat' in k.cls:
            items.append(Node('div', {'class': 'cols statrow'}))
            items[-1].kids.append(k)
        else:
            items.append(k)
    spare, grow = 0, None
    if fill:
        spare = fill - flow(d, n, x, y, w, False)
        if spare > 0:
            grow = next((k for k in reversed(items) if 'cols' in k.cls and 'statrow' not in k.cls), None)
    h = gap = 0
    for k in items:
        min_h = block(d, k, x, 0, w, False) + spare if k is grow else 0
        used = block(d, k, x, y + h, w, draw, min_h)
        if used:
            gap = next((GAP[key] for key in (k.tag, *sorted(k.cls)) if key in GAP), 0.13) * d.scale
            h += used + gap
    return h - gap


def row(d, n, x, y, w, draw, min_h=0):
    """Children side by side (.cols, .flow, a ladder rung); widths follow the CSS grid when it matches."""
    kids = parts(n)
    if not kids:
        return 0
    c = n.cls
    gap = 0.05 if 'rung' in c else 0.12 if 'statrow' in c else 0.18 if ('flow' in c or len(kids) > 2) else 0.3
    fr = next((d.grids[k] for k in sorted(c) if k in d.grids and len(d.grids[k]) == len(kids)), [1.0] * len(kids))
    if 'rung' in c and len(kids) == 3:
        fr = [1, 0.14, 1]
    unit = (w - gap * (len(kids) - 1)) / sum(fr)
    h = max([min_h] + [block(d, k, 0, 0, f * unit, False) for k, f in zip(kids, fr)])
    if draw:
        cx = x
        for k, f in zip(kids, fr):
            block(d, k, cx, y, f * unit, True, h)
            cx += f * unit + gap
    return h


def block(d, n, x, y, w, draw, min_h=0):
    """Draw, or only measure, one element in a column w inches wide; returns its height in inches."""
    c, tag = n.cls, n.tag
    if tag == 'table':
        return table(d, n, x, y, w, draw)
    if tag in ('ul', 'ol'):
        pt = 12.5 if 'xs' in c else 14.5 if 'sm' in c else d.body
        items = [para(li) for li in n.els() if li.tag == 'li']
        return text(d, x, y, w, items, pt, draw, bullet=True, space=0.4)
    if c & {'cols', 'flow', 'rung'}:
        return row(d, n, x, y, w, draw, min_h)
    if c & {'card', 'step', 'stat'}:
        pad = 0.1 if 'stat' in c else 0.16 if c & {'s', 'step'} else 0.22
        keep = d.t, d.body
        d.t, d.body = LIGHT, (13 if c & {'s', 'step'} else 15)  # cards stay light on a dark slide
        h = max(min_h, flow(d, n, x + pad, y + pad, w - 2 * pad, False) + 2 * pad)
        if draw:
            fill, line = ('teal-soft', 'C7E0DC') if 'teal' in c else ('saffron-soft', 'F3D2AE') if 'saffron' in c else ('paper', 'line')
            rect(d, x, y, w, h, fill, line)
            flow(d, n, x + pad, y + pad, w - 2 * pad, True)
        d.t, d.body = keep
        return h
    if 'band' in c:
        return text(d, x, y, w, [para(n, strong=BROWN)], 12.5 if 'sm' in c else 14.5, draw,
                    fill='saffron-soft', color=COL['ink'], pad=(0.22, 0.09), bar='saffron')
    if 'pill' in c:
        label = para(n)
        pw = min(w, 0.3 + sum(len(t) for t, *_ in label) * 11 * d.scale * 0.62 / 72)
        return text(d, x, y, pw, [label], 11, draw, fill='saffron' if 's' in c else tone(c),
                    color='FFFFFF', bold=True, pad=(0.12, 0.03), align='c')
    if 'b' in c and tag == 'div':
        mine = 's' in c
        return text(d, x if mine else x + 0.06 * w, y, 0.94 * w, [para(n)], 13.5, draw,
                    fill='teal' if mine else 'paper', line=None if mine else 'line',
                    color='FFFFFF' if mine else COL['ink'], pad=(0.14, 0.06))
    if c & {'top', 'down'}:
        w = (w - 0.1) / 2.14  # as wide as the question column of the ladder rungs
    if c & {'top', 'q', 'do'}:
        dark = 'do' not in c
        return text(d, x, y, w, [para(n, bold=dark)], 12.5, draw, min_h,
                    fill='ink' if 'top' in c else tone(c) if dark else 'paper',
                    line=None if dark else 'line', color='FFFFFF' if dark else COL['ink'],
                    pad=(0.12, 0.05), align='c' if 'top' in c else 'l')
    look = next((STYLES[k] for k in (tag, *sorted(c)) if k in STYLES), None)
    if look or tag == 'p' or 'row' in c or not any(k.tag not in INLINE for k in n.els()):
        pt, kw = look or (d.body, {})
        kw = dict(kw)
        if 'sm' in c:
            pt *= 0.85
        if tag == 'h2' and d.t is DARK:
            pt *= 1.2
        if n.color():
            kw['color'] = n.color()
        return text(d, x, y, w, [para(n)], n.size() or pt, draw, **kw)
    keep = d.body
    if 'links' in c:
        d.body = 19
    h = flow(d, n, x, y, w, draw)
    d.body = keep
    return h


def table(d, n, x, y, w, draw):
    """A real PowerPoint table: widths from <col style="width:..in">, rows as tall as their longest cell."""
    rows = [(tr, [k for k in tr.els() if k.tag in ('th', 'td')]) for tr in n.find('tr')]
    rows = [r for r in rows if r[1]]
    if not rows:
        return 0
    ncol = max(len(cells) for _, cells in rows)
    cols = [float(k.style(r'width\s*:\s*([\d.]+)in') or 0) for k in n.find('col')][:ncol]
    cols += [0.0] * (ncol - len(cols))
    share = max(w - sum(cols), 1.4 * cols.count(0)) / max(1, cols.count(0))
    widths = [cw or share for cw in cols]
    widths = [cw * w / sum(widths) for cw in widths]
    dense = 'dense' in n.cls
    hs, plan = [], []
    for tr, cells in rows:
        head = all(k.tag == 'th' for k in cells)
        pt = ((9.5 if dense else 11.5) if head else (11.5 if dense else 13.5)) * d.scale
        cell_plan = []
        for i in range(ncol):
            cell = cells[i] if i < len(cells) else None
            strong = cell is not None and (head or 'num' in cell.cls or 'total' in tr.cls or (i == 0 and not dense))
            o = dict(caps=head, color='FFFFFF' if head else 'teal' if strong else COL['ink'])
            paras = [para(cell, bold=strong)] if cell is not None else [[]]
            cell_plan.append((paras, o))
        hs.append(max(height(p, widths[i] - 0.2, pt, o) for i, (p, o) in enumerate(cell_plan)) + 0.11)
        plan.append((head, pt, cell_plan))
    if draw:
        t = d.slide.shapes.add_table(len(rows), ncol, Inches(x), Inches(y), Inches(w), Inches(sum(hs))).table
        t.first_row = plan[0][0]
        t.horz_banding = False
        for i in range(ncol):
            t.columns[i].width = Inches(widths[i])
        for r, (head, pt, cell_plan) in enumerate(plan):
            t.rows[r].height = Inches(hs[r])
            for i, (paras, o) in enumerate(cell_plan):
                cell = t.cell(r, i)
                cell.fill.solid()
                cell.fill.fore_color.rgb = rgb('teal' if head else 'paper' if r % 2 == 0 else 'bg')
                cell.margin_left = cell.margin_right = Inches(0.1)
                cell.margin_top = cell.margin_bottom = Inches(0.05)
                cell.vertical_anchor = MSO_ANCHOR.TOP
                write(d, cell.text_frame, paras, pt, o)  # empty cells too: they need the line pitch
        d.tables += 1
    return sum(hs)


def plain(n):
    return re.sub(r'\s+', ' ', ''.join(plain(k) if isinstance(k, Node) else k for k in n.kids)).strip()


def build_slide(prs, sec, grids, num):
    """One slide per <section>, at the largest text scale whose measured height fits; returns a summary line."""
    slide = prs.slides.add_slide(prs.slide_layouts[6])
    dark = bool(sec.cls & {'title', 'closing'})
    d = Ctx(slide, DARK if dark else LIGHT, grids)
    bg = slide.background.fill
    bg.solid()
    bg.fore_color.rgb = rgb('teal' if dark else 'bg')
    rect(d, 0, 0, 0.14, SLIDE_H, 'saffron' if dark else 'teal', shape=MSO_SHAPE.RECTANGLE)
    foots = sec.find('foot')
    if foots:
        spans = foots[0].els() or [foots[0]]
        text(d, LEFT, 7.0, 8.5, [para(spans[0], strong='head')], 11, True, color='foot')
        if len(spans) >= 2:
            text(d, LEFT + WIDTH - 3, 7.0, 3, [para(spans[-1])], 11, True, color='foot', align='r')
    body, band = Node('div'), Node('div')
    for k in parts(sec):
        (band if 'band' in k.cls else body).kids.append(k)
    for scale in SCALES:
        d.scale = scale
        hb = flow(d, band, LEFT, 0, WIDTH, False)
        room = BOTTOM - TOP - (hb + 0.14 if hb else 0)
        need = flow(d, body, LEFT, 0, WIDTH, False)
        if need <= room:
            break
    top = TOP + max(0, room - need) / 2 if dark else TOP  # title and closing slides are centred
    used = flow(d, body, LEFT, top, WIDTH, True, fill=0 if dark else room)
    if hb:
        flow(d, band, LEFT, top + used + 0.14 if dark else BOTTOM - hb, WIDTH, True)  # bands sit at the bottom
    heads = sec.find('h1') or sec.find('h2')
    title = plain(heads[0]) if heads else '(no title)'
    msg = f'{num:>2}. {title[:58]:<58} | {d.texts:>2} text blocks, {d.tables} tables, text scale {d.scale:.0%}'
    return msg + ('  ** too much text: check this slide for overlap' if need > room else '')


def main(argv):
    if hasattr(sys.stdout, 'reconfigure'):
        sys.stdout.reconfigure(errors='replace')  # a Windows console cannot print every character
    src = ROOT / (argv[1] if len(argv) > 1 else 'docs/deck/sehat-saathi-deck.html')
    out = ROOT / (argv[2] if len(argv) > 2 else 'docs/deck/Sehat-Saathi-Pitch-Deck.pptx')
    if not src.is_file():
        sys.exit(f'build_pptx: cannot find {src}')
    if not out.parent.is_dir():
        sys.exit(f'build_pptx: output folder {out.parent} does not exist; create it first')
    html = src.read_text(encoding='utf-8')
    grids = read_css(html)
    tree = Tree()
    tree.feed(html)
    tree.close()
    slides = tree.root.find('section')
    if not slides:
        sys.exit(f'build_pptx: no <section> slides in {src}; nothing was written')
    prs = Presentation()
    prs.slide_width = Inches(SLIDE_W)
    prs.slide_height = Inches(SLIDE_H)
    titles = tree.root.find('title')
    prs.core_properties.title = plain(titles[0]) if titles else 'Pitch deck'
    prs.core_properties.author = ''
    prs.core_properties.last_modified_by = ''
    for number, sec in enumerate(slides, 1):
        print(build_slide(prs, sec, grids, number))
    try:
        prs.save(str(out))
    except PermissionError:
        sys.exit(f'build_pptx: cannot write {out}; close the file in PowerPoint and run again')
    print(f'Wrote {out} ({len(slides)} slides)')


if __name__ == '__main__':
    main(sys.argv)
