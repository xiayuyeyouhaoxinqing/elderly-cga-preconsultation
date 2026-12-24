"""HTTP量表上传的封闭格式；不接收可执行表达式。"""
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator

Code = Annotated[str, Field(pattern=r'^[A-Za-z][A-Za-z0-9_-]{0,63}$')]
Score = Annotated[Decimal, Field(max_digits=12, decimal_places=4, allow_inf_nan=False)]


class StrictModel(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)


class UploadOption(StrictModel):
    code: Code
    label: str = Field(min_length=1, max_length=256)
    score: Score | None = Field(default=None, ge=-1000, le=1000)


class UploadQuestion(StrictModel):
    code: Code
    text: str = Field(min_length=1, max_length=256)
    patient_text: str | None = Field(default=None, min_length=1, max_length=1000)
    type: Literal['single_choice', 'multiple_choice', 'integer', 'decimal', 'text', 'textarea', 'boolean', 'date']
    required: bool = True
    unit: str | None = Field(default=None, max_length=32)
    minimum: Score | None = None
    maximum: Score | None = None
    options: list[UploadOption] = Field(default_factory=list, max_length=100)

    @model_validator(mode='after')
    def check_options(self):
        choice = self.type in {'single_choice', 'multiple_choice'}
        if choice != bool(self.options):
            raise ValueError('选择题必须提供选项，其他题型不能带选项')
        if len({o.code for o in self.options}) != len(self.options):
            raise ValueError('选项编码重复')
        if any(o.score is not None for o in self.options) and any(o.score is None for o in self.options):
            raise ValueError('计分题所有选项均须提供分值')
        if self.minimum is not None or self.maximum is not None:
            if self.type not in {'integer', 'decimal'}:
                raise ValueError('数值边界只适用于数值题')
            if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
                raise ValueError('数值下限大于上限')
        return self


class UploadSection(StrictModel):
    code: Code
    name: str = Field(min_length=1, max_length=128)
    questions: list[UploadQuestion] = Field(min_length=1, max_length=200)


class UploadRule(StrictModel):
    code: Code
    minimum: Score | None = None
    maximum: Score | None = None
    result: str = Field(min_length=1, max_length=1000)
    risk_level: str | None = Field(default=None, max_length=32)

    @model_validator(mode='after')
    def check_bounds(self):
        if self.minimum is None and self.maximum is None:
            raise ValueError('结果规则至少有一个总分边界')
        if self.minimum is not None and self.maximum is not None and self.minimum > self.maximum:
            raise ValueError('规则下限大于上限')
        return self


class ScaleUpload(StrictModel):
    format: Literal['cga.scale.v1', 'cga.scale.v2']
    standard_tool: str | None = Field(default=None, max_length=64, exclude_if=lambda value: value is None)
    scale_code: Code
    name: str = Field(min_length=1, max_length=128)
    scale_type: str = Field(min_length=1, max_length=32)
    source: str = Field(min_length=1, max_length=512)
    sections: list[UploadSection] = Field(min_length=1, max_length=30)
    rules: list[UploadRule] = Field(default_factory=list, max_length=30)

    @model_validator(mode='after')
    def check_codes(self):
        if self.format == 'cga.scale.v2':
            from app.services.standard_tools import validate_template
            validate_template(self.model_dump(mode='json'))
        elif self.standard_tool is not None:
            raise ValueError('v1不允许绑定标准计算器')
        questions = [q for section in self.sections for q in section.questions]
        for values in [[s.code for s in self.sections], [q.code for q in questions], [r.code for r in self.rules]]:
            if len(set(values)) != len(values): raise ValueError('分组、题目或规则编码重复')
        if len(questions) > 200: raise ValueError('单个量表最多200题')
        ordered = sorted(self.rules, key=lambda r: r.minimum if r.minimum is not None else Decimal('-Infinity'))
        for left, right in zip(ordered, ordered[1:]):
            if left.maximum is None or right.minimum is None or left.maximum >= right.minimum:
                raise ValueError('结果规则区间重叠，边界按闭区间解释')
        if self.rules and not any(o.score is not None for q in questions for o in q.options):
            raise ValueError('没有选项分值时不能配置总分解释')
        return self


class ReleaseCommand(StrictModel):
    expected_event_id: int = Field(gt=0)
    expected_content_hash: str = Field(pattern=r'^[0-9a-f]{64}$')
    comment: str = Field(min_length=1, max_length=2000)
    clinical_source_confirmed: bool = False


class ReleaseEventDto(BaseModel):
    id: int
    action: str
    operator: str
    operator_role: str
    comment: str
    created_at: datetime


class ScaleReleaseDto(BaseModel):
    id: int
    scale_id: int
    scale_code: str
    name: str
    version_code: str
    status: str
    content_hash: str
    upload_staff_id: int
    latest_event_id: int
    source: str
    snapshot: dict | None = None
    events: list[ReleaseEventDto] = Field(default_factory=list)
