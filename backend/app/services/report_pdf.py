"""用嵌入式中文字体从固定报告快照排版 A4 PDF。"""
from html import escape
from io import BytesIO
from pathlib import Path
from threading import Lock

from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph, SimpleDocTemplate

from app.configs.app_config import get_app_config
from app.services.report_docx import write_report_content

DEFAULT_FONTS = (
    Path("/usr/share/fonts/truetype/wqy/wqy-zenhei.ttc"),
    Path("C:/Windows/Fonts/simhei.ttf"),
)
_render_lock = Lock()


def make_report_pdf(version) -> bytes:
    configured = get_app_config().files.report_pdf_font
    candidates = (Path(configured),) if configured else DEFAULT_FONTS
    path = next((candidate for candidate in candidates if candidate.is_file()), None)
    if path is None:
        raise RuntimeError("PDF 中文字体未配置")
    # ReportLab 字体注册和动态子集使用进程级状态，渲染时串行使用。
    with _render_lock:
        font = TTFont("AssessmentReportChinese", str(path), subfontIndex=0)
        pdfmetrics.registerFont(font)
        styles = {}
        for name, size, leading in (("body", 10, 16), ("heading", 13, 20), ("title", 18, 26)):
            styles[name] = ParagraphStyle(
                name, fontName=font.fontName, fontSize=size, leading=leading, wordWrap="CJK",
                spaceAfter=6, alignment=TA_CENTER if name == "title" else 0,
                keepWithNext=name == "heading",
            )
        story = []

        def paragraph(text, *, heading=False, centered=False):
            for line in text.splitlines():
                cleaned = "".join(char for char in line if char.isprintable())
                if any(ord(char) not in font.face.charToGlyph for char in cleaned):
                    raise ValueError("当前 PDF 字体缺少报告所需字符")
                style = styles["title" if centered else "heading" if heading else "body"]
                story.append(Paragraph(escape(cleaned), style))

        write_report_content(version, paragraph)
        output = BytesIO()
        document = SimpleDocTemplate(output, pagesize=A4, leftMargin=44, rightMargin=44,
                                     topMargin=42, bottomMargin=45, title="综合评估报告")

        def footer(canvas, doc):
            canvas.setFont(font.fontName, 9)
            canvas.drawCentredString(A4[0] / 2, 24, str(doc.page))

        document.build(story, onFirstPage=footer, onLaterPages=footer)
        return output.getvalue()
