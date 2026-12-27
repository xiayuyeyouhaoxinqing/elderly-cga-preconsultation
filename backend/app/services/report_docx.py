"""由已签署快照生成可编辑的 Word 文档。"""
from datetime import timedelta, timezone
from io import BytesIO
from xml.etree.ElementTree import Element, SubElement, register_namespace, tostring
from zipfile import ZIP_DEFLATED, ZipFile

from app.schemas.report_revision import ReportRevisionDto

NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main"
XML_SPACE = "{http://www.w3.org/XML/1998/namespace}space"
CONTENT_TYPES = """<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>"""
RELATIONSHIPS = """<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>"""
LOCAL_ZONE = timezone(timedelta(hours=8))
STATUS_LABELS = {
    "not_started": "未开始", "in_progress": "填写中", "submitted": "待复核",
    "returned": "已退回", "confirmed": "已确认",
}
TOOL_RESULT_LABELS = {
    "score": "已计分", "qualitative": "定性结果", "not_triggered": "未触发",
    "manual_judgment_pending": "待人工判断", "requires_clinical_review": "待临床复核",
    "unrecognized": "无法识别", "unverified_computation": "计算待核验",
}


def _tag(name: str) -> str:
    return f"{{{NS}}}{name}"


def _date_text(value) -> str:
    return value.astimezone(LOCAL_ZONE).strftime("%Y-%m-%d %H:%M:%S UTC+08:00") if value else "未记录"


def write_report_content(version: ReportRevisionDto, paragraph) -> None:
    report = version.report
    paragraph(report.report_title, heading=True, centered=True)
    paragraph(f"报告编号 {version.report_no}  ·  第{version.version_no}版")
    paragraph(f"生成时间 {_date_text(report.generated_at)}")
    paragraph(f"患者 {report.patient.patient_name or '未记录'}  ·  就诊 {report.patient.encounter_no or '未记录'}")
    age = str(report.patient.age) if report.patient.age is not None else "未记录"
    paragraph(f"科室 {report.patient.department_name or '未记录'}  ·  床号 {report.patient.bed_no or '未记录'}")
    paragraph(f"性别 {report.patient.sex or '未记录'}  ·  年龄 {age}")
    paragraph(f"问卷 {STATUS_LABELS[report.status]}  ·  提交时间 {_date_text(report.submitted_at)}")
    stat = report.overall_stat
    ratio = "—" if stat.assistance_ratio is None else f"{stat.assistance_ratio:.1%}"
    paragraph("来源与代答占比", heading=True)
    paragraph(
        f"本人作答 {stat.self_count} 项  ·  协助人代答 {stat.assistance_count} 项  ·  "
        f"护士确认 {stat.nurse_count} 项  ·  AI抽取 {stat.ai_count} 项  ·  "
        f"未采集 {stat.unanswered_count} 项  ·  其他来源 {stat.other_count} 项  ·  代答占比 {ratio}"
    )
    paragraph("协助授权", heading=True)
    if report.assistance.status == "none":
        paragraph("本次就诊未登记家属协助。")
    else:
        paragraph(f"协助人 {report.assistance.helper_name}  ·  关系 {report.assistance.helper_relation or '未记录'}")
        status = "授权生效中" if report.assistance.status == "active" else "授权已撤销"
        paragraph(f"{status}  ·  授权范围 {'、'.join(report.assistance.scope_labels) or '未记录'}")
    if version.revision_reason:
        paragraph("修订原因", heading=True)
        paragraph(version.revision_reason)
    if report.preconsultation:
        intake = report.preconsultation
        paragraph("预问诊记录", heading=True)
        paragraph(f"第{intake.revision}版 · {STATUS_LABELS.get(intake.status, intake.status)}")
        names = {"chief_complaint": "主诉", "current_illness": "现病史", "medical_history": "既往史",
                 "allergies": "过敏史", "medications": "用药", "care_support": "照护支持"}
        for key, label in names.items():
            if value := intake.content.get(key):
                source = {"patient": "本人", "assistance": "协助人"}.get(intake.sources.get(key), "来源未记录")
                paragraph(f"{label}（{source}）：{value}")
    for scale in report.scales:
        paragraph(scale.scale_name, heading=True)
        paragraph(f"量表版本 {scale.version_code or '未记录'}  ·  完成 {scale.answered_count}/{scale.total_count}")
        if scale.version_source:
            paragraph(scale.version_source)
        if scale.total_score is not None:
            paragraph(f"总分 {scale.total_score:g}")
        if scale.risk_level:
            paragraph(scale.risk_level)
        if scale.result_summary:
            paragraph(scale.result_summary)
        for section in scale.sections:
            if section.section_name:
                paragraph(section.section_name, heading=True)
            for item in section.items:
                paragraph(item.question_text)
                unit = item.unit if item.display_value and item.unit else ""
                paragraph(f"{item.display_value or '未采集'} {unit}  ·  {item.value_source_label}")
    if report.tool_results:
        paragraph("标准工具执行记录", heading=True)
        for result in report.tool_results:
            code = result.standard_tool_code or result.scale_code
            label = TOOL_RESULT_LABELS[result.result_kind]
            paragraph(f"{code} · {result.version_code} · {label}")
            if result.clinical_note:
                paragraph(result.clinical_note)
    if report.field_records:
        paragraph("现场采集记录", heading=True)
        for record in report.field_records:
            state = "已核验" if record.state == "confirmed" else "待核验"
            paragraph(f"{record.tool_code} · 第{record.version_no}版 · {state} · {record.operator.staff_name}")
            for key, value in sorted(record.payload.raw_values.items()):
                paragraph(f"{key}：{'未记录' if value is None else value}")
            for sample in record.payload.repeated_measurements:
                paragraph(f"重复测量 {sample.question_code}：{sample.value}")
    if report.intervention_plan:
        plan = report.intervention_plan
        paragraph("医生已确认干预计划", heading=True)
        paragraph(f"{plan.plan_no} · 第{plan.version_no}版 · {plan.confirmed_by.staff_name}")
        for problem in plan.problems:
            paragraph(f"问题：{problem.description}")
        for goal in plan.goals:
            paragraph(f"目标：{goal.description} · {goal.target_value or '未记录'} · {goal.due_date or '未记录'}")
        for measure in plan.measures:
            paragraph(f"措施：{measure.description} · {measure.responsible_name or measure.responsible_role}"
                      f" · {measure.frequency or '未记录'} · {measure.due_date or '未记录'}")
        for referral in plan.referrals:
            paragraph(f"转诊：{referral.department} · {referral.reason} · {referral.appointment_date or '未记录'}")
        paragraph(f"建议复评日期：{plan.reassessment_date or '未记录'}")
    if report.workflow_findings:
        paragraph("现场限制与例外", heading=True)
        for finding in report.workflow_findings:
            paragraph(f"{finding.tool_code}  ·  {finding.status}  ·  第{finding.version_no}版")
            for note in finding.notes:
                paragraph(note)
    paragraph("不可代答项核对", heading=True)
    if report.cautions:
        for caution in report.cautions:
            result = (caution.display_value or "已采集") if caution.answered else "未采集"
            paragraph(f"{caution.scale_name}  ·  {caution.question_text}  ·  {caution.reason}  ·  {result}")
    else:
        paragraph("本次任务没有标记为不可代答的项目。")
    paragraph("数据限制", heading=True)
    paragraph(version.limitations or "未另行记录")
    paragraph("医生签署意见", heading=True)
    paragraph(version.decision_note or "")
    paragraph(f"签署医生 {version.signed_staff_name}（{version.signed_staff_no}）")
    paragraph(f"签署时间 {_date_text(version.signed_at)}")


def make_report_docx(version: ReportRevisionDto) -> bytes:
    register_namespace("w", NS)
    document = Element(_tag("document"))
    body = SubElement(document, _tag("body"))

    def paragraph(text: str, *, heading: bool = False, centered: bool = False):
        for line in text.splitlines() or [""]:
            p = SubElement(body, _tag("p"))
            props = SubElement(p, _tag("pPr"))
            SubElement(props, _tag("spacing"), {_tag("line"): "360", _tag("lineRule"): "auto"})
            if centered:
                SubElement(props, _tag("jc"), {_tag("val"): "center"})
            run = SubElement(p, _tag("r"))
            styles = SubElement(run, _tag("rPr"))
            font = "黑体" if heading else "宋体"
            SubElement(styles, _tag("rFonts"), {_tag("ascii"): font, _tag("eastAsia"): font})
            SubElement(styles, _tag("sz"), {_tag("val"): "32" if centered else "24"})
            if heading:
                SubElement(styles, _tag("b"))
            SubElement(run, _tag("t"), {XML_SPACE: "preserve"}).text = "".join(
                char for char in line
                if 0x20 <= ord(char) <= 0xD7FF or 0xE000 <= ord(char) <= 0xFFFD or ord(char) > 0xFFFF
            )

    write_report_content(version, paragraph)
    page = SubElement(body, _tag("sectPr"))
    SubElement(page, _tag("pgSz"), {_tag("w"): "11906", _tag("h"): "16838"})
    SubElement(page, _tag("pgMar"), {_tag("top"): "1440", _tag("bottom"): "1440", _tag("left"): "1797", _tag("right"): "1797"})

    output = BytesIO()
    with ZipFile(output, "w", ZIP_DEFLATED) as package:
        package.writestr("[Content_Types].xml", CONTENT_TYPES)
        package.writestr("_rels/.rels", RELATIONSHIPS)
        package.writestr("word/document.xml", tostring(document, encoding="utf-8", xml_declaration=True))
    return output.getvalue()
