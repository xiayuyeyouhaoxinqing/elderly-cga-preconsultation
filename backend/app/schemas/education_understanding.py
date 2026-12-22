"""分级宣教掌握度 Schema

作用：定义护士端“分级宣教掌握度看板”的接口契约，把对话中已发生的宣教播报、
患者确认与护士复核汇总成按材料逐条可核对的结构。
"""

from __future__ import annotations

from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field

EducationGrade = Literal["routine", "medical"]
EducationUnderstanding = Literal[
    "unconfirmed",
    "understood",
    "partial",
    "not_understood",
]
ReviewableUnderstanding = Literal["understood", "partial", "not_understood"]


class EducationUnderstandingItemDto(BaseModel):
    """一条宣教材料的掌握度，按 material_id 合并重复播报后的最新状态。"""

    event_id: str
    material_id: str
    category: str
    category_label: str
    level: int
    grade: EducationGrade
    grade_label: str
    title: str
    priority: str = "medium"
    teachback_required: bool = False
    patient_acknowledged: bool = False
    acknowledged_at: datetime | None = None
    understanding: EducationUnderstanding = "unconfirmed"
    understanding_label: str
    need_retell: bool = False
    nurse_comment: str = ""
    reviewed_by: str | None = None
    reviewed_at: datetime | None = None
    delivered_at: datetime | None = None


class EducationUnderstandingStatDto(BaseModel):
    """看板统计块，掌握率分母是材料总数，无材料时返回 null。"""

    total_count: int = 0
    routine_count: int = 0
    medical_count: int = 0
    acknowledged_count: int = 0
    understood_count: int = 0
    partial_count: int = 0
    not_understood_count: int = 0
    unconfirmed_count: int = 0
    need_retell_count: int = 0
    understanding_ratio: float | None = None


class EducationUnderstandingDto(BaseModel):
    """分级宣教掌握度看板整体返回结构。"""

    task_id: int
    task_no: str
    patient_name: str | None = None
    items: list[EducationUnderstandingItemDto] = Field(default_factory=list)
    stat: EducationUnderstandingStatDto = Field(default_factory=EducationUnderstandingStatDto)
    generated_at: datetime


class EducationUnderstandingReviewRequest(BaseModel):
    """护士复核请求：只允许三种确定结论，避免把“未复核”当成结论写库。"""

    understanding: ReviewableUnderstanding
    need_retell: bool = False
    comment: str = Field(default="", max_length=500)
