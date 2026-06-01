#!/usr/bin/env python3
"""
Сборка docs/diploma.md → docs/diploma.docx в формате ВКР БГУ.

Скрипт работает только на стандартной библиотеке Python (zipfile + xml),
потому что в окружении нет доступа к PyPI (proxy режет pip) и pandoc недоступен.

Поддерживаемые Markdown-конструкции:
  - заголовки  ##  ###  ####  → Heading 1/2/3
  - параграфы  (с inline **bold**, `code`, [text](url))
  - списки маркированные  "- item"  и нумерованные  "1. item"
  - таблицы  | a | b |   с разделителем |---|---|
  - блоки кода  ``` ... ```   (моноширинный Courier New)
  - горизонтальные разделители  ---   → разрыв страницы
  - заглавный лист и оглавление (рендерятся как есть в начале файла)

Оформление по ВКР БГУ:
  - Times New Roman 14 пт, межстрочный 18 пт (exact)
  - поля: левое 30 мм, правое 10 мм, верх/низ 20 мм
  - абзацный отступ 1.25 см, justify
  - Heading 1 (Глава) — 16 пт ALL CAPS, по центру, с новой страницы
  - Heading 2 (раздел 1.1) — 16 пт жирный, justify, отступ
  - Heading 3 (подраздел 1.1.1) — 14 пт жирный, justify, отступ
  - нумерация страниц снизу по центру

Запуск:    python3 scripts/build_diploma.py
Результат: docs/diploma.docx
"""

import argparse
import os
import re
import zipfile
from xml.sax.saxutils import escape as _xml_escape

# ---------------------------------------------------------------------------
# Пути по умолчанию (переопределяются CLI-аргументами --input / --output)
# ---------------------------------------------------------------------------

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_SRC = os.path.join(BASE_DIR, 'docs', 'diploma.md')
DEFAULT_OUT = os.path.join(BASE_DIR, 'docs', 'diploma.docx')

# ---------------------------------------------------------------------------
# Единицы измерения OOXML
# ---------------------------------------------------------------------------
# 1 pt = 20 twips,  1 cm ≈ 567 twips,  1 mm ≈ 56.7 twips
# half-points: 14 pt = 28
PT = 20
CM = 567
MM = 56.7

FONT_BODY = 'Times New Roman'
FONT_MONO = 'Courier New'

# ---------------------------------------------------------------------------
# XML helpers
# ---------------------------------------------------------------------------


def esc(s: str) -> str:
    """XML escape; пробел сохраняем для xml:space=preserve."""
    return _xml_escape(s, {'"': '&quot;'})


def rfonts(name: str = FONT_BODY) -> str:
    return (
        f'<w:rFonts w:ascii="{name}" w:hAnsi="{name}" '
        f'w:cs="{name}" w:eastAsia="{name}"/>'
    )


# ---------------------------------------------------------------------------
# Inline parser: **bold**, `code`, [text](url)
# ---------------------------------------------------------------------------

# Регулярка тянет ОДИН из трёх типов inline-разметки за раз.
# Порядок альтернатив важен: код первым (внутри может быть **), потом bold, потом ссылка.
_INLINE_RE = re.compile(
    r'(?P<code>`[^`\n]+?`)'
    r'|(?P<bold>\*\*[^*\n]+?\*\*)'
    r'|(?P<link>\[(?P<ltext>[^\]\n]+?)\]\((?P<lurl>[^)\n]+?)\))'
)


def _emit_run(text: str, *, bold: bool = False, italic: bool = False,
              code: bool = False, size_hp: int = 28) -> str:
    """Один <w:r> с заданным форматированием.

    size_hp — размер шрифта в полупунктах (28 = 14 pt, 24 = 12 pt, 20 = 10 pt).
    """
    if not text:
        return ''
    rpr_parts = []
    if code:
        rpr_parts.append(rfonts(FONT_MONO))
    else:
        rpr_parts.append(rfonts(FONT_BODY))
    if bold:
        rpr_parts.append('<w:b/>')
    if italic:
        rpr_parts.append('<w:i/>')
    rpr_parts.append(f'<w:sz w:val="{size_hp}"/>')
    rpr_parts.append(f'<w:szCs w:val="{size_hp}"/>')
    rpr = '<w:rPr>' + ''.join(rpr_parts) + '</w:rPr>'
    # xml:space=preserve чтобы Word не съел пробелы в начале/конце
    return f'<w:r>{rpr}<w:t xml:space="preserve">{esc(text)}</w:t></w:r>'


def parse_inline(text: str, *, size_hp: int = 28, bold_default: bool = False) -> str:
    """Парсит inline-разметку и возвращает строку из <w:r>...<w:r>.

    bold_default=True используется для заголовков таблиц, где весь текст жирный.
    """
    out = []
    pos = 0
    for m in _INLINE_RE.finditer(text):
        if m.start() > pos:
            out.append(_emit_run(
                text[pos:m.start()], bold=bold_default, size_hp=size_hp,
            ))
        if m.group('code'):
            inner = m.group('code')[1:-1]
            out.append(_emit_run(
                inner, code=True, bold=bold_default,
                # код чуть мельче чтобы не съедал строку
                size_hp=max(size_hp - 4, 18),
            ))
        elif m.group('bold'):
            inner = m.group('bold')[2:-2]
            out.append(_emit_run(inner, bold=True, size_hp=size_hp))
        elif m.group('link'):
            # ссылка: рендерим только текст (URL в docx без перехода не нужен)
            out.append(_emit_run(
                m.group('ltext'), bold=bold_default, size_hp=size_hp,
            ))
        pos = m.end()
    if pos < len(text):
        out.append(_emit_run(
            text[pos:], bold=bold_default, size_hp=size_hp,
        ))
    return ''.join(out)


# ---------------------------------------------------------------------------
# Блочные элементы → XML параграфов
# ---------------------------------------------------------------------------


def p_normal(text: str, *, indent: bool = True, justify: bool = True,
             align: str = None, bold: bool = False) -> str:
    """Обычный абзац (Normal): 14 пт, межстрочный 18 пт, отступ 1.25 см."""
    pPr_parts = ['<w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>']
    if indent:
        pPr_parts.append(f'<w:ind w:firstLine="{int(1.25 * CM)}"/>')
    if align == 'center':
        pPr_parts.append('<w:jc w:val="center"/>')
    elif align == 'right':
        pPr_parts.append('<w:jc w:val="right"/>')
    elif justify:
        pPr_parts.append('<w:jc w:val="both"/>')
    pPr = '<w:pPr>' + ''.join(pPr_parts) + '</w:pPr>'
    runs = parse_inline(text, bold_default=bold)
    return f'<w:p>{pPr}{runs}</w:p>'


def p_empty() -> str:
    return ('<w:p><w:pPr>'
            '<w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>'
            '</w:pPr></w:p>')


def p_heading(text: str, level: int, *, first_h1: bool = False) -> str:
    """Заголовок H1/H2/H3 со стилем Heading1/2/3.

    first_h1=True снимает page-break-before у самого первого H1
    (он и так идёт первым после заглавного листа).
    """
    style_map = {1: 'Heading1', 2: 'Heading2', 3: 'Heading3'}
    style = style_map.get(level, 'Heading3')
    pPr_parts = [f'<w:pStyle w:val="{style}"/>']
    if level == 1 and not first_h1:
        pPr_parts.append('<w:pageBreakBefore/>')
    pPr = '<w:pPr>' + ''.join(pPr_parts) + '</w:pPr>'
    # текст в Heading1 — uppercase (через стиль), но Word делает это в дисплее,
    # а в w:t лучше оставить как есть; стиль Heading1 содержит <w:caps/>
    runs = parse_inline(text)
    return f'<w:p>{pPr}{runs}</w:p>'


def p_list_item(text: str, *, num_id: int) -> str:
    """Элемент списка. num_id=1 — bullet, num_id=2 — numbered."""
    pPr = (
        '<w:pPr>'
        '<w:numPr><w:ilvl w:val="0"/>'
        f'<w:numId w:val="{num_id}"/></w:numPr>'
        f'<w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>'
        '<w:jc w:val="both"/>'
        '</w:pPr>'
    )
    runs = parse_inline(text)
    return f'<w:p>{pPr}{runs}</w:p>'


def p_code_line(text: str) -> str:
    """Одна строка блока кода. Courier New 10 пт, без отступа, межстрочный 14 пт."""
    pPr = (
        '<w:pPr>'
        '<w:spacing w:before="0" w:after="0" w:line="280" w:lineRule="exact"/>'
        '<w:ind w:left="0" w:firstLine="0"/>'
        '<w:jc w:val="left"/>'
        '</w:pPr>'
    )
    # code-блоки могут быть пустыми
    if not text.strip():
        run = ''
    else:
        run = (
            '<w:r>'
            '<w:rPr>'
            f'{rfonts(FONT_MONO)}'
            '<w:sz w:val="20"/><w:szCs w:val="20"/>'
            '</w:rPr>'
            f'<w:t xml:space="preserve">{esc(text)}</w:t>'
            '</w:r>'
        )
    return f'<w:p>{pPr}{run}</w:p>'


def p_page_break() -> str:
    return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>'


# ---------- table ----------


def build_table(rows: list) -> str:
    """rows — list[list[str]], первая строка трактуется как заголовок (жирный).

    Каждая ячейка получает <w:p> с обычным шрифтом 12 пт (без абзацного отступа),
    границы — тонкие чёрные со всех сторон.
    """
    if not rows:
        return ''
    n_cols = len(rows[0])

    # Свойства таблицы: 100% ширины страницы, границы single
    tblPr = (
        '<w:tblPr>'
        '<w:tblW w:w="9214" w:type="dxa"/>'
        '<w:jc w:val="center"/>'
        '<w:tblBorders>'
        '<w:top w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="000000"/>'
        '</w:tblBorders>'
        '<w:tblLayout w:type="autofit"/>'
        '</w:tblPr>'
    )

    # Сетка колонок — равные ширины
    col_w = 9214 // n_cols
    tblGrid = '<w:tblGrid>' + ''.join(
        f'<w:gridCol w:w="{col_w}"/>' for _ in range(n_cols)
    ) + '</w:tblGrid>'

    rows_xml = []
    for i, row in enumerate(rows):
        is_header = (i == 0)
        cells_xml = []
        # дополнить row до n_cols пустыми, если markdown кривой
        cells = (row + [''] * n_cols)[:n_cols]
        for cell_text in cells:
            cell_pPr = (
                '<w:pPr>'
                '<w:spacing w:before="40" w:after="40" w:line="280" w:lineRule="exact"/>'
                '<w:ind w:left="0" w:firstLine="0"/>'
                '<w:jc w:val="left"/>'
                '</w:pPr>'
            )
            cell_runs = parse_inline(
                cell_text.strip(),
                size_hp=24,  # 12 pt
                bold_default=is_header,
            )
            cell_para = f'<w:p>{cell_pPr}{cell_runs}</w:p>'
            cell_xml = (
                '<w:tc>'
                f'<w:tcPr><w:tcW w:w="{col_w}" w:type="dxa"/></w:tcPr>'
                f'{cell_para}'
                '</w:tc>'
            )
            cells_xml.append(cell_xml)
        # tr — у header строки добавим repeat-on-each-page
        trPr = '<w:trPr><w:tblHeader/></w:trPr>' if is_header else ''
        rows_xml.append(f'<w:tr>{trPr}{"".join(cells_xml)}</w:tr>')

    # ВАЖНО: после таблицы — пустой абзац, иначе следующая таблица "склеится"
    return (
        f'<w:tbl>{tblPr}{tblGrid}{"".join(rows_xml)}</w:tbl>'
        + p_empty()
    )


def _parse_table_row(line: str) -> list:
    """| a | b | c | → ['a', 'b', 'c']."""
    s = line.strip()
    if s.startswith('|'):
        s = s[1:]
    if s.endswith('|'):
        s = s[:-1]
    return [c.strip() for c in s.split('|')]


def _is_separator_row(line: str) -> bool:
    """|---|:---:|---|  — разделитель между шапкой и телом таблицы."""
    s = line.strip()
    return bool(re.match(r'^\|[\s\-:|]+\|$', s))


# ---------------------------------------------------------------------------
# Главный парсер Markdown → list[str] XML-блоков
# ---------------------------------------------------------------------------


def md_to_xml_blocks(md: str) -> list:
    """Парсит markdown целиком и возвращает список XML-блоков (paragraph/table)."""
    lines = md.split('\n')
    blocks = []
    i = 0
    n = len(lines)
    first_h1_passed = False
    cover_done = False  # первые 26 строк — заглавный лист
    in_toc = False      # пока не дошли до первой ##/###, всё bullet — это TOC

    while i < n:
        line = lines[i]
        stripped = line.strip()

        # --- пустая строка ---
        if not stripped:
            i += 1
            continue

        # --- блок кода ``` ---
        if stripped.startswith('```'):
            i += 1
            code_lines = []
            while i < n and not lines[i].strip().startswith('```'):
                code_lines.append(lines[i])
                i += 1
            i += 1  # закрывающие ```
            for cl in code_lines:
                blocks.append(p_code_line(cl))
            blocks.append(p_empty())
            continue

        # --- горизонтальный разделитель --- → разрыв страницы
        if stripped == '---':
            blocks.append(p_page_break())
            i += 1
            continue

        # --- заголовки ---
        if stripped.startswith('#### '):
            # H4 в источнике трактуем как Heading 3 (третий уровень)
            text = stripped[5:].strip()
            blocks.append(p_heading(text, level=3))
            in_toc = False
            i += 1
            continue
        if stripped.startswith('### '):
            text = stripped[4:].strip()
            blocks.append(p_heading(text, level=2))
            in_toc = False
            i += 1
            continue
        if stripped.startswith('## '):
            text = stripped[3:].strip()
            blocks.append(p_heading(text, level=1, first_h1=not first_h1_passed))
            first_h1_passed = True
            in_toc = False
            cover_done = True
            i += 1
            continue
        if stripped.startswith('# '):
            text = stripped[2:].strip()
            blocks.append(p_heading(text, level=1, first_h1=not first_h1_passed))
            first_h1_passed = True
            in_toc = False
            i += 1
            continue

        # --- маркированный список "- item" ---
        if re.match(r'^[\-*+] ', stripped):
            # собрать весь список подряд
            while i < n:
                ls = lines[i].strip()
                if re.match(r'^[\-*+] ', ls):
                    item_text = re.sub(r'^[\-*+] ', '', ls)
                    blocks.append(p_list_item(item_text, num_id=1))
                    i += 1
                else:
                    break
            continue

        # --- нумерованный список "1. item" ---
        if re.match(r'^\d+\.\s', stripped):
            while i < n:
                ls = lines[i].strip()
                if re.match(r'^\d+\.\s', ls):
                    item_text = re.sub(r'^\d+\.\s+', '', ls)
                    blocks.append(p_list_item(item_text, num_id=2))
                    i += 1
                else:
                    break
            continue

        # --- таблица ---
        if stripped.startswith('|'):
            tbl_lines = []
            while i < n and lines[i].strip().startswith('|'):
                if not _is_separator_row(lines[i]):
                    tbl_lines.append(lines[i])
                i += 1
            rows = [_parse_table_row(tl) for tl in tbl_lines]
            blocks.append(build_table(rows))
            continue

        # --- "Оглавление" подзаголовок (на заглавной странице это **Оглавление**) ---
        # парсится как обычный bold параграф

        # --- обычный абзац ---
        # На обложке (до первого ##) абзацы по центру и без отступа.
        # Внутри bold-абзаца текст целиком жирный.
        is_cover_para = not cover_done
        only_bold = (stripped.startswith('**') and stripped.endswith('**')
                     and stripped.count('**') == 2)
        if is_cover_para:
            if only_bold:
                inner = stripped[2:-2]
                blocks.append(p_normal(
                    inner, indent=False, justify=False, align='center', bold=True,
                ))
            else:
                blocks.append(p_normal(
                    stripped, indent=False, justify=False, align='center',
                ))
        else:
            if only_bold:
                inner = stripped[2:-2]
                blocks.append(p_normal(inner, bold=True))
            else:
                blocks.append(p_normal(stripped))
        i += 1

    return blocks


# ---------------------------------------------------------------------------
# Шаблоны XML-файлов внутри .docx
# ---------------------------------------------------------------------------


def build_styles_xml() -> str:
    """word/styles.xml — стили Normal, Heading1/2/3."""
    return f'''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        {rfonts(FONT_BODY)}
        <w:sz w:val="28"/>
        <w:szCs w:val="28"/>
        <w:lang w:val="ru-RU" w:eastAsia="ru-RU"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:line="360" w:lineRule="exact"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>

  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="360" w:lineRule="exact"/>
      <w:ind w:firstLine="{int(1.25 * CM)}"/>
      <w:jc w:val="both"/>
    </w:pPr>
    <w:rPr>
      {rfonts(FONT_BODY)}
      <w:sz w:val="28"/>
      <w:szCs w:val="28"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading1">
    <w:name w:val="heading 1"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="360" w:after="360" w:line="360" w:lineRule="exact"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="center"/>
      <w:outlineLvl w:val="0"/>
    </w:pPr>
    <w:rPr>
      {rfonts(FONT_BODY)}
      <w:b/>
      <w:caps/>
      <w:sz w:val="32"/>
      <w:szCs w:val="32"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading2">
    <w:name w:val="heading 2"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="240" w:after="240" w:line="360" w:lineRule="exact"/>
      <w:ind w:firstLine="{int(1.25 * CM)}"/>
      <w:jc w:val="both"/>
      <w:outlineLvl w:val="1"/>
    </w:pPr>
    <w:rPr>
      {rfonts(FONT_BODY)}
      <w:b/>
      <w:sz w:val="32"/>
      <w:szCs w:val="32"/>
    </w:rPr>
  </w:style>

  <w:style w:type="paragraph" w:styleId="Heading3">
    <w:name w:val="heading 3"/>
    <w:basedOn w:val="Normal"/>
    <w:next w:val="Normal"/>
    <w:qFormat/>
    <w:pPr>
      <w:keepNext/>
      <w:spacing w:before="240" w:after="240" w:line="360" w:lineRule="exact"/>
      <w:ind w:firstLine="{int(1.25 * CM)}"/>
      <w:jc w:val="both"/>
      <w:outlineLvl w:val="2"/>
    </w:pPr>
    <w:rPr>
      {rfonts(FONT_BODY)}
      <w:b/>
      <w:sz w:val="28"/>
      <w:szCs w:val="28"/>
    </w:rPr>
  </w:style>
</w:styles>
'''


def build_numbering_xml() -> str:
    """word/numbering.xml — два списка: bullet (numId=1) и numbered (numId=2)."""
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:abstractNum w:abstractNumId="0">
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="bullet"/>
      <w:lvlText w:val="—"/>
      <w:lvlJc w:val="left"/>
      <w:pPr>
        <w:ind w:left="720" w:hanging="360"/>
      </w:pPr>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
      </w:rPr>
    </w:lvl>
  </w:abstractNum>

  <w:abstractNum w:abstractNumId="1">
    <w:lvl w:ilvl="0">
      <w:start w:val="1"/>
      <w:numFmt w:val="decimal"/>
      <w:lvlText w:val="%1)"/>
      <w:lvlJc w:val="left"/>
      <w:pPr>
        <w:ind w:left="720" w:hanging="360"/>
      </w:pPr>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
      </w:rPr>
    </w:lvl>
  </w:abstractNum>

  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>
'''


def build_footer_xml() -> str:
    """word/footer1.xml — номер страницы по центру."""
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:p>
    <w:pPr>
      <w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/>
      <w:ind w:firstLine="0"/>
      <w:jc w:val="center"/>
    </w:pPr>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="28"/>
      </w:rPr>
      <w:fldChar w:fldCharType="begin"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="28"/>
      </w:rPr>
      <w:instrText xml:space="preserve"> PAGE </w:instrText>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="28"/>
      </w:rPr>
      <w:fldChar w:fldCharType="separate"/>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="28"/>
      </w:rPr>
      <w:t>1</w:t>
    </w:r>
    <w:r>
      <w:rPr>
        <w:rFonts w:ascii="Times New Roman" w:hAnsi="Times New Roman" w:cs="Times New Roman"/>
        <w:sz w:val="28"/>
      </w:rPr>
      <w:fldChar w:fldCharType="end"/>
    </w:r>
  </w:p>
</w:ftr>
'''


def build_document_xml(body_blocks: list) -> str:
    """Главный файл word/document.xml."""
    # Поля A4 в твипсах
    page_w = int(210 * MM)   # 11906
    page_h = int(297 * MM)   # 16838
    m_top = int(20 * MM)     # 1134
    m_bot = int(20 * MM)
    m_left = int(30 * MM)    # 1701
    m_right = int(10 * MM)   # 567

    sect_pr = (
        '<w:sectPr>'
        '<w:footerReference w:type="default" r:id="rIdFooter1"/>'
        f'<w:pgSz w:w="{page_w}" w:h="{page_h}"/>'
        f'<w:pgMar w:top="{m_top}" w:right="{m_right}" '
        f'w:bottom="{m_bot}" w:left="{m_left}" '
        'w:header="708" w:footer="708" w:gutter="0"/>'
        '<w:cols w:space="708"/>'
        '<w:docGrid w:linePitch="360"/>'
        '</w:sectPr>'
    )

    body = ''.join(body_blocks) + sect_pr
    return (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<w:document '
        'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        f'<w:body>{body}</w:body>'
        '</w:document>'
    )


def build_content_types_xml() -> str:
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
  <Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
  <Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
</Types>
'''


def build_root_rels_xml() -> str:
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
'''


def build_document_rels_xml() -> str:
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rIdNumbering" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>
  <Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
  <Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
</Relationships>
'''


def build_settings_xml() -> str:
    return '''<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:zoom w:percent="100"/>
  <w:defaultTabStop w:val="708"/>
  <w:characterSpacingControl w:val="doNotCompress"/>
  <w:compat>
    <w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/>
  </w:compat>
</w:settings>
'''


# ---------------------------------------------------------------------------
# Сборка docx
# ---------------------------------------------------------------------------


def main():
    parser = argparse.ArgumentParser(
        description='Сборка markdown-файла в docx по формату ВКР БГУ.'
    )
    parser.add_argument(
        '--input', '-i', default=DEFAULT_SRC,
        help=f'Путь к markdown-файлу (по умолчанию {DEFAULT_SRC})',
    )
    parser.add_argument(
        '--output', '-o', default=DEFAULT_OUT,
        help=f'Путь к выходному docx (по умолчанию {DEFAULT_OUT})',
    )
    args = parser.parse_args()
    src = args.input
    out = args.output

    print(f'Чтение {src}')
    with open(src, 'r', encoding='utf-8') as f:
        md = f.read()

    print('Парсинг markdown...')
    blocks = md_to_xml_blocks(md)
    print(f'  получено блоков: {len(blocks)}')

    print('Сборка XML...')
    document_xml = build_document_xml(blocks)
    styles_xml = build_styles_xml()
    numbering_xml = build_numbering_xml()
    footer_xml = build_footer_xml()
    settings_xml = build_settings_xml()
    content_types = build_content_types_xml()
    root_rels = build_root_rels_xml()
    document_rels = build_document_rels_xml()

    print(f'Запись {out}')
    # docx — это zip с XML внутри
    with zipfile.ZipFile(out, 'w', zipfile.ZIP_DEFLATED) as zf:
        zf.writestr('[Content_Types].xml', content_types)
        zf.writestr('_rels/.rels', root_rels)
        zf.writestr('word/document.xml', document_xml)
        zf.writestr('word/_rels/document.xml.rels', document_rels)
        zf.writestr('word/styles.xml', styles_xml)
        zf.writestr('word/numbering.xml', numbering_xml)
        zf.writestr('word/footer1.xml', footer_xml)
        zf.writestr('word/settings.xml', settings_xml)

    size_kb = os.path.getsize(out) / 1024
    print(f'Готово! {size_kb:.1f} КБ')


if __name__ == '__main__':
    main()
