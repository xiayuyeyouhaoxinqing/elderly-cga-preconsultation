from datetime import date
from typing import Annotated

from pydantic import Field, model_validator

from app.schemas.assessment_workflow import RequestKey, ToolCode
from app.schemas.tool_execution import StrictModel

Text = Annotated[str, Field(min_length=1, max_length=2000)]


class Problem(StrictModel):
    description: Text
    source_type: str = Field(default="manual", min_length=1, max_length=64)
    source_ref: str | None = Field(default=None, max_length=256)


class Goal(StrictModel):
    description: Text
    target_value: str | None = Field(default=None, max_length=256)
    due_date: date | None = None
    problem_index: int | None = Field(default=None, ge=0)


class Measure(StrictModel):
    description: Text
    responsible_role: str | None = Field(default=None, max_length=128)
    responsible_name: str | None = Field(default=None, max_length=128)
    frequency: str | None = Field(default=None, max_length=128)
    due_date: date | None = None
    problem_index: int | None = Field(default=None, ge=0)

    @model_validator(mode="after")
    def responsibility(self):
        if not (self.responsible_role or self.responsible_name):
            raise ValueError("干预措施须填写责任角色或责任人")
        return self


class Referral(StrictModel):
    department: Text
    reason: Text
    appointment_date: date | None = None
    problem_index: int | None = Field(default=None, ge=0)


class PlanContent(StrictModel):
    problems: list[Problem] = Field(min_length=1, max_length=50)
    goals: list[Goal] = Field(default_factory=list, max_length=50)
    measures: list[Measure] = Field(default_factory=list, max_length=50)
    referrals: list[Referral] = Field(default_factory=list, max_length=50)
    reassessment_date: date | None = None

    @model_validator(mode="after")
    def links(self):
        if any(item.problem_index is not None and item.problem_index >= len(self.problems)
               for item in [*self.goals, *self.measures, *self.referrals]):
            raise ValueError("问题索引超出本计划范围")
        return self


class PlanVersion(StrictModel):
    expected_version_no: int = Field(gt=0)


class PlanEdit(PlanContent, PlanVersion):
    pass


class PlanDecision(PlanVersion):
    note: Text


class PlanRevision(StrictModel):
    revision_reason: Text


class ReassessmentCreate(StrictModel):
    source_task_id: int = Field(gt=0)
    source_plan_version_id: int | None = Field(default=None, gt=0)
    scheduled_date: date
    tool_codes: list[ToolCode] = Field(min_length=1, max_length=21)
    request_key: RequestKey | None = None

    @model_validator(mode="after")
    def unique_tools(self):
        if len(set(self.tool_codes)) != len(self.tool_codes):
            raise ValueError("复评工具不能重复")
        return self
