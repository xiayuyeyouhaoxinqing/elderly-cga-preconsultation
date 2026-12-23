"""从独立核对的原表分值与区间验证可上传文件。"""
from decimal import Decimal
from pathlib import Path

import pytest

from app.services.assist_scope_policy import evaluate
from app.services.scale_release_service import parse_upload

ROOT = Path(__file__).resolve().parents[3] / "frontend" / "public" / "scale-templates" / "wst888"


@pytest.mark.parametrize(
    ("filename", "option_scores", "bands"),
    [
        ("b01.json",
         [[10, 5, 0], [5, 0], [5, 0], [10, 5, 0], [10, 5, 0],
          [10, 5, 0], [10, 5, 0], [15, 10, 5, 0], [15, 10, 5, 0], [10, 5, 0]],
         [(0, 40, "重度依赖"), (41, 60, "中度依赖"), (61, 99, "轻度依赖"), (100, 100, "无依赖")]),
        ("b02.json",
         [[1, 0, 0, 0], [1, 1, 1, 0, 0], [1, 0, 0, 0], [1, 1, 1, 1, 0],
          [1, 1, 0], [1, 1, 1, 0], [1, 0, 0, 0], [1, 0, 0]],
         [(0, 2, "严重依赖"), (3, 5, "中度依赖"), (6, 7, "轻度依赖"), (8, 8, "正常")]),
    ],
)
def test_standard_upload_preserves_items_and_all_reachable_scores(filename, option_scores, bands):
    scale = parse_upload((ROOT / filename).read_bytes())
    questions = [q for section in scale.sections for q in section.questions]
    assert all(q.required and q.type == "single_choice" for q in questions)
    assert [[o.score for o in q.options] for q in questions] == option_scores
    assert [(r.minimum, r.maximum, r.result) for r in scale.rules] == bands
    totals = {Decimal(0)}
    for question in questions:
        totals = {total + option.score for total in totals for option in question.options}
    assert all(sum(rule.minimum <= total <= rule.maximum for rule in scale.rules) == 1 for total in totals)
    if filename == "b02.json":
        assert any("最近1个月" in section.name for section in scale.sections)
    for question in questions:
        assert not evaluate(scale_code=scale.scale_code, question_code=question.code, granted_scope=["history"]).allowed
        verdict = evaluate(scale_code=scale.scale_code, question_code=question.code, granted_scope=["adl"])
        assert verdict.allowed == (filename == "b01.json")
