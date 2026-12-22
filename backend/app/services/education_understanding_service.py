"""分级宣教掌握度服务

作用：把对话中已经发生的宣教播报（education_triggered）与患者确认
（education_status_updated）按常规/医学常识分级汇总，供责任护士逐条复核
Teach-back 掌握度；复核结论以事件形式追加写入 interaction_event，不新增数据库表。
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError
from app.models.interaction import InteractionEvent, InteractionSession
from app.models.patient_task import CareTask, Patient
from app.models.staff_account import StaffAccount
from app.schemas.education_understanding import (
    EducationUnderstandingDto,
    EducationUnderstandingItemDto,
    EducationUnderstandingReviewRequest,
    EducationUnderstandingStatDto,
)

EVENT_TRIGGERED = "education_triggered"
EVENT_STATUS = "education_status_updated"
EVENT_REVIEW = "education_understanding_reviewed"

# 工具只开放 four 类宣教材料，未登记的类别按原始编码展示，不猜测临床含义。
CATEGORY_LABELS: dict[str, str] = {
    "tobacco": "吸烟",
    "alcohol": "饮酒",
    "diabetes": "糖尿病",
    "allergy": "药物过敏",
}

GRADE_LABELS: dict[str, str] = {
    "routine": "常规宣教",
    "medical": "医学常识宣教",
}

UNDERSTANDING_LABELS: dict[str, str] = {
    "unconfirmed": "未复核",
    "understood": "已掌握",
    "partial": "部分掌握",
    "not_understood": "未掌握",
}

# 历史事件可能缺 level；缺省按 2 处理，宁可要求 Teach-back 也不误降级为常规宣教。
DEFAULT_LEVEL = 2


def _load_task(db: Session, task_ref: str, staff_id: int) -> CareTask:
    """加载任务并校验责任护士归属，与报告、复核服务保持同一口径。"""
    conditions = [CareTask.task_no == task_ref]
    if task_ref.isdigit():
        conditions.append(CareTask.id == int(task_ref))
    task = db.scalar(select(CareTask).where(or_(*conditions), CareTask.deleted == 0))
    if task is None:
        raise AppError(ErrorCode.ERR_TASK_003)
    if task.assigned_nurse_id is not None and task.assigned_nurse_id != staff_id:
        raise AppError(ErrorCode.ERR_COMMON_002, "当前任务不属于登录医护人员", 403)
    return task


def _task_events(db: Session, task_id: int) -> list[InteractionEvent]:
    """读取任务下全部宣教相关事件，按写入顺序升序，后写覆盖先写。"""
    session_ids = list(
        db.scalars(
            select(InteractionSession.id).where(
                InteractionSession.task_id == task_id,
                InteractionSession.deleted == 0,
            )
        ).all()
    )
    if not session_ids:
        return []
    return list(
        db.scalars(
            select(InteractionEvent)
            .where(
                InteractionEvent.interaction_session_id.in_(session_ids),
                InteractionEvent.event_type.in_(
                    (EVENT_TRIGGERED, EVENT_STATUS, EVENT_REVIEW)
                ),
                InteractionEvent.deleted == 0,
            )
            .order_by(InteractionEvent.id.asc())
        ).all()
    )


def _parse_time(value: Any) -> datetime | None:
    """把事件里的 ISO 时间字符串转换为 datetime，无法解析时返回 None。"""
    if isinstance(value, datetime):
        return value
    if not isinstance(value, str) or not value.strip():
        return None
    text = value.strip().replace("Z", "+00:00")
    try:
        return datetime.fromisoformat(text)
    except ValueError:
        return None


def _level(payload: dict[str, Any]) -> int:
    """读取宣教级别，越界或缺失时回落到标准宣教级别。"""
    try:
        level = int(payload.get("level"))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return DEFAULT_LEVEL
    return level if level > 0 else DEFAULT_LEVEL


def _grade(level: int) -> str:
    """level 1 为常规宣教，2/3 为医学常识宣教（需要 Teach-back）。"""
    return "routine" if level <= 1 else "medical"


def _collect(
    events: list[InteractionEvent],
) -> tuple[dict[str, InteractionEvent], dict[str, datetime | None], dict[str, dict]]:
    """按 material_id 归并播报、确认和复核三类事件，取各自最新一条。"""
    deliveries: dict[str, InteractionEvent] = {}
    acknowledged: dict[str, datetime | None] = {}
    reviews: dict[str, dict[str, Any]] = {}
    for row in events:
        payload = row.event_payload or {}
        material_id = str(payload.get("material_id") or "").strip()
        if not material_id:
            continue
        if row.event_type == EVENT_TRIGGERED:
            deliveries[material_id] = row
        elif row.event_type == EVENT_STATUS and bool(payload.get("acknowledged")):
            acknowledged[material_id] = _parse_time(payload.get("acknowledged_at"))
        elif row.event_type == EVENT_REVIEW:
            reviews[material_id] = payload
    return deliveries, acknowledged, reviews


def _item(
    material_id: str,
    delivery: InteractionEvent,
    *,
    acknowledged_at: datetime | None,
    review: dict[str, Any],
) -> EducationUnderstandingItemDto:
    """组装单条材料：分级来自播报级别，掌握度来自护士复核，患者确认独立展示。"""
    payload = delivery.event_payload or {}
    level = _level(payload)
    grade = _grade(level)
    understanding = str(review.get("understanding") or "unconfirmed")
    if understanding not in UNDERSTANDING_LABELS:
        understanding = "unconfirmed"
    category = str(payload.get("category") or "")
    return EducationUnderstandingItemDto(
        event_id=str(payload.get("event_id") or delivery.source_invocation_id or ""),
        material_id=material_id,
        category=category,
        category_label=CATEGORY_LABELS.get(category, category or "未分类"),
        level=level,
        grade=grade,  # type: ignore[arg-type]
        grade_label=GRADE_LABELS[grade],
        title=str(payload.get("title") or material_id),
        priority=str(payload.get("priority") or "medium"),
        teachback_required=grade == "medical",
        patient_acknowledged=acknowledged_at is not None,
        acknowledged_at=acknowledged_at,
        understanding=understanding,  # type: ignore[arg-type]
        understanding_label=UNDERSTANDING_LABELS[understanding],
        need_retell=bool(review.get("need_retell")),
        nurse_comment=str(review.get("comment") or ""),
        reviewed_by=(
            str(review["reviewer_name"])
            if review.get("reviewer_name")
            else None
        ),
        reviewed_at=_parse_time(review.get("reviewed_at")),
        delivered_at=_parse_time(payload.get("occurred_at")) or delivery.create_time,
    )


def _stat(items: list[EducationUnderstandingItemDto]) -> EducationUnderstandingStatDto:
    """统计分级数量与掌握度分布，掌握率按材料总数计算。"""
    stat = EducationUnderstandingStatDto(total_count=len(items))
    for item in items:
        if item.grade == "routine":
            stat.routine_count += 1
        else:
            stat.medical_count += 1
        if item.patient_acknowledged:
            stat.acknowledged_count += 1
        if item.understanding == "understood":
            stat.understood_count += 1
        elif item.understanding == "partial":
            stat.partial_count += 1
        elif item.understanding == "not_understood":
            stat.not_understood_count += 1
        else:
            stat.unconfirmed_count += 1
        if item.need_retell:
            stat.need_retell_count += 1
    if stat.total_count:
        stat.understanding_ratio = round(stat.understood_count / stat.total_count, 4)
    return stat


def _sort_key(item: EducationUnderstandingItemDto) -> tuple[int, int, float]:
    """医学常识宣教排在前面，同级按级别和最近播报时间倒序。"""
    delivered = item.delivered_at.timestamp() if item.delivered_at else 0.0
    return (0 if item.grade == "medical" else 1, -item.level, -delivered)


def build_understanding(
    db: Session,
    task_ref: str,
    *,
    staff_id: int,
    now: datetime | None = None,
) -> EducationUnderstandingDto:
    """生成分级宣教掌握度看板；只读，不改变任务与会话状态。"""
    task = _load_task(db, task_ref, staff_id)
    events = _task_events(db, task.id)
    deliveries, acknowledged, reviews = _collect(events)
    items = [
        _item(
            material_id,
            delivery,
            acknowledged_at=acknowledged.get(material_id),
            review=reviews.get(material_id) or {},
        )
        for material_id, delivery in deliveries.items()
    ]
    items.sort(key=_sort_key)
    patient = db.get(Patient, task.patient_id)
    return EducationUnderstandingDto(
        task_id=task.id,
        task_no=task.task_no,
        patient_name=patient.patient_name if patient else None,
        items=items,
        stat=_stat(items),
        generated_at=now or datetime.now(UTC),
    )


def record_review(
    db: Session,
    task_ref: str,
    material_id: str,
    request: EducationUnderstandingReviewRequest,
    *,
    staff: StaffAccount,
    now: datetime | None = None,
) -> EducationUnderstandingDto:
    """记录护士对某条宣教材料的掌握度复核，返回刷新后的完整看板。"""
    task = _load_task(db, task_ref, staff.id)
    deliveries, _, _ = _collect(_task_events(db, task.id))
    delivery = deliveries.get(material_id)
    if delivery is None:
        raise AppError(
            ErrorCode.ERR_COMMON_002,
            "该任务下没有这条宣教材料，无法复核",
            404,
        )

    reviewed_at = now or datetime.now(UTC)
    payload = {
        "event_id": f"EDU-REVIEW-{uuid.uuid4().hex.upper()}",
        "task_id": task.id,
        "material_id": material_id,
        "understanding": request.understanding,
        "need_retell": request.need_retell,
        "comment": (request.comment or "").strip(),
        "reviewer_id": staff.id,
        "reviewer_name": staff.staff_name,
        "reviewed_at": reviewed_at.isoformat(),
    }
    db.add(
        InteractionEvent(
            interaction_session_id=delivery.interaction_session_id,
            message_id=None,
            event_type=EVENT_REVIEW,
            event_payload=payload,
            handled_status="completed",
            source_invocation_id=f"edu-review-{uuid.uuid4().hex}",
            creator=f"staff:{staff.id}",
            updator=f"staff:{staff.id}",
        )
    )
    db.commit()
    return build_understanding(db, task_ref, staff_id=staff.id, now=reviewed_at)
