"""与原PDF独立核对的第二批分值、解释与采集条件。"""
from pathlib import Path

import pytest

from app.services.assist_scope_policy import evaluate
from app.services.scale_release_service import parse_upload

ROOT = Path(__file__).resolve().parents[3] / 'frontend/public/scale-templates/wst888'


@pytest.mark.parametrize(('filename', 'scores', 'bands', 'condition'), [
    ('b04.json', [[4, 3, 2, 1, 0]],
     [(0, 0, '完全失明'), (1, 2, '盲'), (3, 3, '低视力'), (4, 4, '视力正常')], '佩戴眼镜'),
    ('b06.json', [[4, 3, 2, 1, 0]],
     [(0, 0, '完全失聪'), (1, 2, '听力障碍'), (3, 3, '听力下降'), (4, 4, '听力正常')], '佩戴助听器'),
    ('b09.json', [[0, 1]] * 14,
     [(0, 14, '得分越低，表明居家环境风险越大。')], '居家环境'),
    ('b14.json', [list(range(11))],
     [(0, 0, '无疼痛'), (1, 3, '轻度疼痛'), (4, 6, '中度疼痛'), (7, 10, '重度疼痛')], '能自评'),
])
def test_batch2_preserves_source_scores_and_complete_bands(filename, scores, bands, condition):
    scale = parse_upload((ROOT / filename).read_bytes())
    questions = [q for section in scale.sections for q in section.questions]
    assert [[o.score for o in q.options] for q in questions] == scores
    assert all(q.required and q.type == 'single_choice' for q in questions)
    assert [(r.minimum, r.maximum, r.result) for r in scale.rules] == bands
    assert condition in ' '.join(s.name for s in scale.sections)
    assert 'WS/T 888—2026' in scale.source and 'PDF物理页' in scale.source
    reachable = {0}
    for question in questions:
        reachable = {total + option.score for total in reachable for option in question.options}
        assert not evaluate(scale_code=scale.scale_code, question_code=question.code,
                            granted_scope=['history', 'adl', 'nutrition']).allowed
    assert all(sum(rule.minimum <= total <= rule.maximum for rule in scale.rules) == 1
               for total in reachable)


def test_home_environment_does_not_invent_risk_categories():
    scale = parse_upload((ROOT / 'b09.json').read_bytes())
    assert all(rule.risk_level is None for rule in scale.rules)
    assert scale.sections[0].questions[3].text == '地板上是否有固定的防滑垫'
    assert scale.sections[0].questions[-1].text == '房屋周围的路况是否良好'
