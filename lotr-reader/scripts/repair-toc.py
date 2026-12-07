"""Rebuild the TOC and heading markup of the Fellowship EPUB.

The source is a Calibre 0.6.52 PDF conversion: every chapter nav point targets a
blank title page, chapter titles are split off their headings, Book II has no nav
points at all, and its chapter headings are body paragraphs. This script anchors
each chapter where it really starts, promotes the headings that the conversion
flattened to plain paragraphs, drops the blank and title-only spine pages, and
rewrites toc.ncx.
"""

import re
import sys
import zipfile
from html import unescape

SRC, OUT = sys.argv[1], sys.argv[2]

zin = zipfile.ZipFile(SRC)
infos = zin.infolist()
names = [i.filename for i in infos]
files = {n: zin.read(n) for n in names}

opf_path = next(n for n in names if n.endswith('.opf'))
opf = files[opf_path].decode('utf-8')
title = unescape(re.search(r'<dc:title[^>]*>(.*?)</dc:title>', opf, re.S).group(1)).strip()

href_by_id = {}
for m in re.finditer(r'<item\b[^>]*>', opf):
    tag = m.group(0)
    i = re.search(r'\bid="([^"]+)"', tag)
    h = re.search(r'\bhref="([^"]+)"', tag)
    if i and h:
        href_by_id[i.group(1)] = h.group(1)

spine = [(i, href_by_id[i]) for i in re.findall(r'<itemref\b[^>]*idref="([^"]+)"', opf)]


def body_of(xhtml: str) -> str:
    m = re.search(r'<body\b[^>]*>(.*)</body>', xhtml, re.S)
    return m.group(1) if m else ''


def words(text: str) -> list[str]:
    return [w for w in re.split(r'\s+', text) if w]


def resolves(href: str, base_file: str) -> bool:
    stack = base_file.split('/')[:-1]
    for seg in href.split('/'):
        if seg in ('', '.'):
            continue
        if seg == '..':
            stack and stack.pop()
        else:
            stack.append(seg)
    return '/'.join(stack) in files


def resolve(href: str, base_file: str) -> str:
    stack = base_file.split('/')[:-1]
    for seg in href.split('/'):
        if seg in ('', '.'):
            continue
        if seg == '..':
            stack and stack.pop()
        else:
            stack.append(seg)
    return '/'.join(stack)


def images_in(xhtml: str, href: str) -> list[str]:
    body = body_of(xhtml)
    refs = [m.group(1) for m in re.finditer(r'<img\b[^>]*\bsrc="([^"]+)"', body)]
    refs += [m.group(1) for m in re.finditer(r'<image\b[^>]*\b(?:xlink:)?href="([^"]+)"', body)]
    return [resolve(r, href) for r in refs]


def is_artifact(xhtml: str, href: str, cover_seen: list[bool]) -> bool:
    body = body_of(xhtml)
    if len(words(unescape(re.sub(r'<[^>]+>', ' ', body)))) >= 25:
        return False
    refs = [r for r in images_in(xhtml, href) if r in files]
    if not refs:
        return True
    if cover_seen[0]:
        return True
    cover_seen[0] = True
    return False


cover_seen = [False]
dropped = set()
for _, href in spine:
    if is_artifact(files[href].decode('utf-8', 'replace'), href, cover_seen):
        dropped.add(href)
kept = [(i, h) for i, h in spine if h not in dropped]

B1_HEAD = re.compile(r'<h2 class="calibre6">Chapter (\d+):\s*</h2>')
B2_HEAD = re.compile(r'<p class="calibre3">(Chapter (\d+):\s*)</p>')
P = re.compile(r'<p class="calibre3">([^<]*)</p>')

book1: dict[int, tuple[str, str]] = {}
book2: dict[int, tuple[str, str]] = {}
anchors: dict[str, str] = {}


def below(s: str, pos: int, limit: int = 2) -> list[str]:
    out: list[str] = []
    for m in P.finditer(s, pos):
        text = unescape(m.group(1)).replace('\xa0', ' ').strip()
        if not text:
            continue
        if len(text) >= 60:
            break
        out.append(text)
        if len(out) == limit:
            break
    return out


for _, href in kept:
    s = files[href].decode('utf-8')

    for m in B1_HEAD.finditer(s):
        n = int(m.group(1))
        parts = below(s, m.end())
        if parts:
            book1[n] = (href, ' '.join(parts))

    for m in B2_HEAD.finditer(s):
        n = int(m.group(2))
        parts = below(s, m.end(), 1)
        if parts:
            book2[n] = (href, parts[0])

    s = B1_HEAD.sub(lambda m: f'<h2 class="calibre6" id="ch{m.group(1)}">Chapter {m.group(1)}:\xa0</h2>', s)
    s = B2_HEAD.sub(lambda m: f'<h2 class="calibre6" id="b2ch{m.group(2)}">Chapter {m.group(2)}:\xa0</h2>', s)

    for text, anchor, label in (
        ('Foreward', 'foreword', 'Foreword'),
        ('Prologue', 'prologue', 'Prologue'),
        ('BOOK I', 'book1', 'BOOK I'),
        ('BOOK II', 'book2', 'BOOK II'),
    ):
        needle = f'<p class="calibre3">{text}</p>'
        if needle in s and anchor not in anchors:
            s = s.replace(needle, f'<h2 class="calibre6" id="{anchor}">{label}</h2>', 1)
            anchors[anchor] = href

    files[href] = s.encode('utf-8')

missing = [f'I.{n}' for n in range(1, 13) if n not in book1]
missing += [f'II.{n}' for n in range(1, 11) if n not in book2]
missing += [a for a in ('foreword', 'prologue', 'book1', 'book2') if a not in anchors]
if missing:
    sys.exit('missing: ' + ', '.join(missing))

ncx_path = next(n for n in names if n.endswith('.ncx'))
part1 = anchors['prologue']


def navpoint(play: int, label: str, src: str, kids: list[str] | None = None, pad: int = 4) -> str:
    sp = ' ' * pad
    out = [f'{sp}<navPoint class="chapter" id="np{play}" playOrder="{play}">']
    out.append(f'{sp}  <navLabel><text>{label}</text></navLabel>')
    out.append(f'{sp}  <content src="{src}"/>')
    out += kids or []
    out.append(f'{sp}</navPoint>')
    return '\n'.join(out) + '\n'


entries: list[str] = []
play = 0
for label, anchor in (('Foreword', 'foreword'), ('Prologue', 'prologue')):
    play += 1
    entries.append(navpoint(play, label, f'{part1}#{anchor}'))

for book_label, book_anchor, chapters, prefix in (
    ('Book I', 'book1', book1, 'ch'),
    ('Book II', 'book2', book2, 'b2ch'),
):
    play += 1
    parent = play
    kids = []
    for n in sorted(chapters):
        href, chapter_title = chapters[n]
        play += 1
        kids.append(navpoint(play, f'{n}. {chapter_title}', f'{href}#{prefix}{n}', pad=6))
    entries.append(navpoint(parent, book_label, f'{anchors[book_anchor]}#{book_anchor}', kids))

ncx = files[ncx_path].decode('utf-8')
ncx = ncx[: ncx.index('<navMap>') + len('<navMap>')] + '\n' + ''.join(entries) + ncx[ncx.index('</navMap>') :]
ncx = re.sub(r'<meta content="\d+" name="dtb:depth"/>', '<meta content="3" name="dtb:depth"/>', ncx)
files[ncx_path] = ncx.encode('utf-8')

spine_xml = ''.join(f'    <itemref idref="{i}"/>\n' for i, _ in kept)
opf = re.sub(r'<spine\b([^>]*)>.*?</spine>', lambda m: f'<spine{m.group(1)}>\n{spine_xml}  </spine>', opf, flags=re.S)
files[opf_path] = opf.encode('utf-8')

with zipfile.ZipFile(OUT, 'w') as zout:
    for info in infos:
        data = files[info.filename]
        if info.filename == 'mimetype':
            zout.writestr(zipfile.ZipInfo('mimetype'), data, compress_type=zipfile.ZIP_STORED)
        else:
            zout.writestr(info, data, compress_type=info.compress_type)

print('dropped spine:', len(dropped), '->', sorted(h.split('/')[-1] for h in dropped))
print('spine       :', len(spine), '->', len(kept))
print('toc         :', len(re.findall(r'<navPoint', ncx)), 'nav points')
for n in sorted(book1):
    print(f'  I.{n:2d} {book1[n][1]}  -> {book1[n][0]}#ch{n}')
for n in sorted(book2):
    print(f'  II.{n:2d} {book2[n][1]}  -> {book2[n][0]}#b2ch{n}')
