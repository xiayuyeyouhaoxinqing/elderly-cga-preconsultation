"""汇总已保存的报告来源，保留当时的状态和记录版本。"""

from sqlalchemy import select

from app.models import InterventionPlanVersion, PreconsultationRevision
from app.schemas.assessment_report import ReportFieldDto, ReportPlanDto, ReportPreconsultationDto, ReportSourceDto
from app.services import assessment_field_service, assessment_workflow_access as access
from app.services.tool_execution_service import results_for_task


def report_sources(db, task):
    intake = db.scalar(
        select(PreconsultationRevision).where(
            PreconsultationRevision.task_id == task.id, PreconsultationRevision.deleted == 0,
            PreconsultationRevision.status != "draft",
        ).order_by(PreconsultationRevision.revision_no.desc()).limit(1),
    )
    plan = db.scalar(
        select(InterventionPlanVersion).where(
            InterventionPlanVersion.task_id == task.id, InterventionPlanVersion.deleted == 0,
            InterventionPlanVersion.state == "confirmed",
        ).order_by(InterventionPlanVersion.version_no.desc()).limit(1),
    )
    sources = []
    preconsultation = intervention_plan = None
    if intake:
        preconsultation = ReportPreconsultationDto(
            revision=intake.revision_no, status=intake.status, content=intake.content,
            sources={key: value["source"] for key, value in intake.sources.items() if value.get("source")},
        )
        sources.append(ReportSourceDto(kind="preconsultation", id=intake.id, version=str(intake.revision_no)))
    if plan:
        intervention_plan = ReportPlanDto(
            **plan.content, plan_version_id=plan.id, plan_no=plan.plan_no, version_no=plan.version_no,
            confirmed_at=plan.lifecycle["confirmed_at"], confirmed_by=plan.lifecycle["confirmed_by"],
        )
        sources.append(ReportSourceDto(kind="intervention_plan", id=plan.id, version=str(plan.version_no)))
    tools = [
        item for item in results_for_task(db, task)
        if item.standard_tool_code and item.submission_id and item.result_kind not in {"not_collected", "draft"}
    ]
    sources.extend(ReportSourceDto(
        kind="assessment_submission", id=item.submission_id, version=item.version_code, content_hash=item.version_hash,
    ) for item in tools)
    fields = []
    for row in assessment_field_service.current_records(db, task.id):
        if row.state not in {"submitted", "confirmed"}:
            continue
        fields.append(ReportFieldDto(
            id=row.id, tool_code=row.tool_code, version_no=row.version_no, state=row.state,
            payload=row.payload, restrictions=row.restrictions, operator=row.operator,
            recorded_at=access.aware(row.recorded_at),
        ))
        sources.append(ReportSourceDto(kind="field_record", id=row.id, version=str(row.version_no), content_hash=row.content_hash))
    return {"preconsultation": preconsultation, "intervention_plan": intervention_plan,
            "tool_results": tools, "field_records": fields, "data_sources": sources}
