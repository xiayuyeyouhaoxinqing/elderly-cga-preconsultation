"""用 A 方执行模型验证 PR #34 的实际 B 方合成样例。"""

import json
from pathlib import Path

import pytest
from pydantic import ValidationError

from app.schemas.tool_execution import DispositionDecision, ToolResult
from app.services.tool_execution_service import execution_contract, result_kind


@pytest.fixture
def progress_sample():
    root = Path(__file__).resolve().parents[3]
    sample = root / "docs/api/samples/b-task-progress-synthetic.json"
    return json.loads(sample.read_text(encoding="utf-8"))


def test_tool_progress_uses_execution_contract(progress_sample):
    assert "合成样例" in progress_sample["_note"]
    assert progress_sample["code"] == "OK"
    progress = progress_sample["data"]
    assert progress["progress_stage"] == "pending_onsite"

    contracts = {tool.tool_code: tool for tool in execution_contract().tools}
    tools = progress["tools"]
    assert len({item["tool_code"] for item in tools}) == len(tools)
    for item in tools:
        assert set(item) == {
            "tool_code", "tool_name", "applicability", "collection_state",
            "collection_result", "disposition", "override_reason",
            "requires_onsite", "updated_by", "updated_at",
        }
        code = item["tool_code"]
        assert item["requires_onsite"] is contracts[code].requires_onsite
        assert item["applicability"] in {"pending_rule", "applicable", "not_applicable"}
        assert item["collection_state"] in {
            "pending", "in_progress", "pending_onsite", "pending_review", "completed",
        }

        if item["collection_result"] is not None:
            result = ToolResult.model_validate(item["collection_result"])
            assert result.task_id == progress["task_id"]
            assert result.standard_tool_code == code
            assert result.disposition is None
            assert result.result_kind == result_kind(
                code.removeprefix("cga_"),
                result.submission_status == "submitted",
                result.total_score,
                result.result_summary,
                {"raw_values": result.raw_values, "clinical_note": result.clinical_note},
            )

        if item["disposition"] is not None:
            decision = DispositionDecision.model_validate(item["disposition"])
            assert decision.tool_code == code


def test_sample_keeps_zero_absence_and_disposition_distinct(progress_sample):
    tools = {item["tool_code"]: item for item in progress_sample["data"]["tools"]}
    zero = tools["cga_b13"]
    assert zero["collection_state"] == "pending_review"
    assert zero["collection_result"]["result_kind"] == "score"
    assert zero["collection_result"]["total_score"] == 0
    assert zero["disposition"] is None

    uncollected = tools["cga_b16"]
    assert uncollected["collection_state"] == "pending_onsite"
    assert uncollected["collection_result"] is None
    assert uncollected["disposition"] is None

    untriggered = tools["cga_b18"]["collection_result"]
    assert untriggered["result_kind"] == "not_triggered"
    assert untriggered["total_score"] is None
    assert untriggered["raw_values"] == dict.fromkeys(
        ("low_bmi", "weight_loss", "reduced_intake", "severe_disease"), False,
    )
    qualitative = tools["cga_b07"]["collection_result"]
    assert qualitative["result_kind"] == "qualitative"
    assert qualitative["total_score"] is None
    assert tools["cga_b07"]["disposition"] is None

    for code, disposition in {
        "cga_b03": "refused", "cga_b17": "cannot_complete", "cga_b06": "not_applicable",
    }.items():
        item = tools[code]
        assert item["disposition"]["disposition"] == disposition
        assert item["collection_state"] in {"pending", "pending_onsite"}
        assert item["collection_result"] is None

    inapplicable = tools["cga_b06"]
    assert inapplicable["applicability"] == "not_applicable"
    assert inapplicable["override_reason"].strip()
    assert {ref["kind"] for ref in inapplicable["disposition"]["evidence_refs"]} == {
        "screening_record", "protected_file",
    }


@pytest.mark.parametrize(
    ("tool_code", "field", "invalid_value"),
    [
        ("cga_b03", "reason_text", "  "),
        ("cga_b17", "reason_text", "\t"),
        ("cga_b06", "reason_text", " \n "),
        ("cga_b03", "reason_code", "acute_safety_risk"),
        ("cga_b03", "operator", None),
        ("cga_b03", "decided_at", "2026-12-23T02:10:00"),
        ("cga_b06", "evidence_refs", [90110]),
        ("cga_b06", "rule_ref", None),
        ("cga_b06", "evidence_refs", []),
        ("cga_b06", "alternative_tool_code", "cga_b05"),
    ],
)
def test_invalid_decision_is_rejected(progress_sample, tool_code, field, invalid_value):
    item = next(item for item in progress_sample["data"]["tools"] if item["tool_code"] == tool_code)
    invalid = {**item["disposition"], field: invalid_value}
    with pytest.raises(ValidationError):
        DispositionDecision.model_validate(invalid)
