"""第三批原表的分值、非计分题与未定义区间。"""
from pathlib import Path
from types import SimpleNamespace
from decimal import Decimal

import pytest

from app.services.questionnaire_service import _parse_value
from app.services.scale_release_service import parse_upload

ROOT = Path(__file__).resolve().parents[3] / 'frontend/public/scale-templates/wst888'


@pytest.mark.parametrize(('filename', 'scores', 'bands', 'unclassified'), [
    ('b10.json', [[0, 1]] * 5,
     [(0, 0, '无衰弱'), (1, 2, '衰弱前期'), (3, 5, '衰弱')], set()),
    ('b11.json', [list(range(6)), [0, 2, 4, 6], list(range(11)), [None] * 8],
     [(0, 21, '总分越高，表示尿失禁的程度越严重。')], set()),
    ('b16.json', [[1, 2, 3, 4]] * 5 + [[1, 2, 3]],
     [(6, 9, '极高度危险'), (10, 12, '高度危险'), (13, 14, '中度危险'), (15, 18, '低度危险')], set(range(19, 24))),
])
def test_batch3_scores_and_source_bounds(filename, scores, bands, unclassified):
    scale = parse_upload((ROOT / filename).read_bytes())
    questions = [q for s in scale.sections for q in s.questions]
    assert [[o.score for o in q.options] for q in questions] == scores
    assert all(q.required for q in questions)
    assert [(r.minimum, r.maximum, r.result) for r in scale.rules] == bands
    reachable = {0}
    for q in questions:
        if any(o.score is not None for o in q.options):
            reachable = {total + option.score for total in reachable for option in q.options}
    assert {total for total in reachable if not any(r.minimum <= total <= r.maximum for r in scale.rules)} == unclassified
    assert all(sum(r.minimum <= total <= r.maximum for r in scale.rules) <= 1 for total in reachable)


def test_incontinence_retains_unscored_context_and_four_week_window():
    scale = parse_upload((ROOT / 'b11.json').read_bytes())
    assert '最近4周' in scale.sections[0].name
    assert '不计分' in scale.sections[-1].name
    assert scale.sections[-1].questions[0].type == 'multiple_choice'


def test_pressure_injury_does_not_invent_normal_band_or_fourth_friction_option():
    scale = parse_upload((ROOT / 'b16.json').read_bytes())
    assert '19～23分' in scale.sections[0].name and '复核' in scale.sections[0].name
    assert len(scale.sections[0].questions[-1].options) == 3


def test_unscored_multiple_choice_preserves_no_clinical_score():
    question = SimpleNamespace(question_type='multiple_choice', question_name='漏尿发生情境')
    options = {'cough': SimpleNamespace(clinical_score=None), 'activity': SimpleNamespace(clinical_score=None)}
    parsed = _parse_value(question, ['cough', 'activity'], options)
    assert parsed['clinical_score'] is None
    assert parsed['selected_options'] == list(options.values())
    # 实际计分为0的选项仍保留0，不与不计分混淆。
    zero = {'never': SimpleNamespace(clinical_score=Decimal(0))}
    assert _parse_value(question, ['never'], zero)['clinical_score'] == Decimal(0)
