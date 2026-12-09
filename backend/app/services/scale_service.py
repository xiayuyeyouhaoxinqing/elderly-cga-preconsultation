"""量表服务
作用：封装量表与量表题目的查询逻辑。
"""

from __future__ import annotations

import logging
from datetime import UTC, datetime

from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.errors.codes import ErrorCode
from app.errors.handlers import AppError

from app.models.assessment_template import (
    AssessmentQuestion,
    AssessmentOption,
    AssessmentScale,
    AssessmentScaleVersion,
    AssessmentSection,
)
from app.schemas.scale import (
    AssessmentScaleDto, ScalePreviewDto, ScalePreviewSectionDto, ScalePreviewQuestionDto,
    ScalePreviewOptionDto,
)

logger = logging.getLogger(__name__)


def list_published_scales(db: Session, keyword: str | None = None) -> list[AssessmentScaleDto]:
    """查询已发布量表列表
    作用：返回当前生效且已发布的量表版本，含非衍生题目计数，供前端量表选择使用。
    Args:
        - db: 数据库会话
    Return:
        - AssessmentScaleDto 列表
    """
    now = datetime.now(UTC)

    # 子查询：每个量表的当前生效版本（已发布 + 生效时间窗口）
    active_version_subq = (
        select(
            AssessmentScaleVersion.scale_id,
            func.max(AssessmentScaleVersion.id).label("version_id"),
        )
        .where(
            AssessmentScaleVersion.publish_status == "已发布",
            AssessmentScaleVersion.deleted == 0,
            or_(
                AssessmentScaleVersion.effective_time.is_(None),
                AssessmentScaleVersion.effective_time <= now,
            ),
            or_(
                AssessmentScaleVersion.expire_time.is_(None),
                AssessmentScaleVersion.expire_time > now,
            ),
        )
        .group_by(AssessmentScaleVersion.scale_id)
        .subquery()
    )

    # 转义LIKE通配符，用户输入仅作为量表名称的文字子串。
    name_filter = (
        AssessmentScale.scale_name.icontains(keyword.strip(), autoescape=True)
        if keyword and keyword.strip()
        else True
    )

    # 主查询：量表 JOIN 生效版本
    scale_rows = list(
        db.execute(
            select(AssessmentScale, AssessmentScaleVersion)
            .join(
                active_version_subq,
                AssessmentScale.id == active_version_subq.c.scale_id,
            )
            .join(
                AssessmentScaleVersion,
                AssessmentScaleVersion.id == active_version_subq.c.version_id,
            )
            .where(AssessmentScale.deleted == 0, name_filter)
            .order_by(AssessmentScale.id.asc())
        ).all()
    )

    result = []
    for scale, version in scale_rows:
        # 统计非衍生题目数
        question_count = db.scalar(
            select(func.count(AssessmentQuestion.id)).where(
                and_(
                    AssessmentQuestion.scale_version_id == version.id,
                    AssessmentQuestion.derived.is_(False),
                    AssessmentQuestion.deleted == 0,
                )
            )
        )
        result.append(
            AssessmentScaleDto(
                id=scale.id,
                scale_code=scale.scale_code,
                scale_name=scale.scale_name,
                scale_type=scale.scale_type,
                question_count=int(question_count or 0),
                version_code=version.version_code,
                description=scale.clinical_purpose,
            )
        )

    logger.info(f"查询已发布量表: 共 {len(result)} 个")
    return result


def preview_published_scale(db: Session, scale_id: int, version_code: str) -> ScalePreviewDto:
    """读取当前生效版本的题目，禁止预览草稿及过期版本。"""
    now = datetime.now(UTC)
    current_id = select(func.max(AssessmentScaleVersion.id)).where(
        AssessmentScaleVersion.scale_id == scale_id,
        AssessmentScaleVersion.publish_status == "已发布",
        AssessmentScaleVersion.deleted == 0,
        or_(AssessmentScaleVersion.effective_time.is_(None), AssessmentScaleVersion.effective_time <= now),
        or_(AssessmentScaleVersion.expire_time.is_(None), AssessmentScaleVersion.expire_time > now),
    ).scalar_subquery()
    row = db.execute(select(AssessmentScale, AssessmentScaleVersion).join(
        AssessmentScaleVersion, AssessmentScaleVersion.scale_id == AssessmentScale.id,
    ).where(
        AssessmentScale.id == scale_id, AssessmentScale.deleted == 0,
        AssessmentScaleVersion.id == current_id, AssessmentScaleVersion.version_code == version_code,
    )).first()
    if row is None:
        raise AppError(ErrorCode.ERR_COMMON_002, "量表版本不存在或已失效，请返回列表重新选择", 404)
    scale, version = row
    sections = list(db.scalars(select(AssessmentSection).where(
        AssessmentSection.scale_version_id == version.id, AssessmentSection.deleted == 0,
    ).order_by(AssessmentSection.sort_no, AssessmentSection.id)))
    questions = list(db.scalars(select(AssessmentQuestion).where(
        AssessmentQuestion.scale_version_id == version.id, AssessmentQuestion.deleted == 0,
    ).order_by(AssessmentQuestion.sort_no, AssessmentQuestion.id)))
    option_rows = list(db.scalars(select(AssessmentOption).join(
        AssessmentQuestion, AssessmentQuestion.id == AssessmentOption.question_id,
    ).where(
        AssessmentQuestion.scale_version_id == version.id, AssessmentQuestion.deleted == 0,
        AssessmentOption.deleted == 0,
    ).order_by(AssessmentOption.sort_no, AssessmentOption.id)))
    options: dict[int, list[ScalePreviewOptionDto]] = {}
    for option in option_rows:
        options.setdefault(option.question_id, []).append(ScalePreviewOptionDto(label=option.option_label))
    groups = {section.id: ScalePreviewSectionDto(
        id=section.id, name=section.section_name, conditional=bool(section.display_condition), questions=[],
    ) for section in sections}
    ungrouped = ScalePreviewSectionDto(id=None, name="未分组", questions=[])
    for question in questions:
        # 已删除或其他版本的分组不能泄漏标题，残存题目明确归入未分组。
        group = groups.get(question.section_id, ungrouped)
        group.questions.append(ScalePreviewQuestionDto(
            id=question.id, text=question.nurse_text or question.original_text or question.question_name,
            question_type=question.question_type, required=question.required, derived=question.derived,
            unit=question.unit, options=options.get(question.id, []),
        ))
    result_sections = list(groups.values())
    if ungrouped.questions:
        result_sections.append(ungrouped)
    return ScalePreviewDto(
        id=scale.id, scale_code=scale.scale_code, scale_name=scale.scale_name, scale_type=scale.scale_type,
        question_count=sum(not question.derived for question in questions),
        version_code=version.version_code, version_id=version.id, description=scale.clinical_purpose,
        sections=result_sections,
    )
