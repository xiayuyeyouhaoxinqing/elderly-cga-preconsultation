"""检查只读合成报告的A4打印产物；不访问业务接口。依赖PyMuPDF。"""
import argparse
import json
from pathlib import Path
import re
import pymupdf

parser = argparse.ArgumentParser()
parser.add_argument('--directory', type=Path, default=Path(__file__).resolve().parents[3] / 'docs/review/assets/report-reading')
root = parser.parse_args().directory
results, documents = [], []
for filename in ['report-print-default.pdf', 'report-print-large.pdf']:
    doc = pymupdf.open(root / filename)
    documents.append(doc)
    text = ''.join(''.join(page.get_text().split()) for page in doc)
    assert all(re.search(r'合成工具' + str(i) + r'(?!\d)', text) for i in range(1, 22))
    assert all(page.get_text().strip() for page in doc), '存在空白页'
    assert all(abs(page.rect.width - 595.28) < 1 and abs(page.rect.height - 841.89) < 1 for page in doc), '不是A4'
    assert not any(token in text for token in ['报告工具目录', '大字模式', '前往工具', '下载签署版Word'])
    assert all(token in text for token in ['总分0', '由医务人员判断', '待临床复核', '未触发终筛', '合成医生（非真实签署）'])
    for page in doc:
        assert all(w[0] >= -0.5 and w[1] >= -0.5 and w[2] <= page.rect.width + 0.5 and w[3] <= page.rect.height + 0.5 for w in page.get_text('words')), '文字越出页面'
    results.append(dict(file=filename, pages=len(doc), all_21_tools_present=True, controls_absent=True, key_results_present=True, text_within_pages=True, blank_pages=0))
assert len(documents[0]) == len(documents[1]), '阅读偏好改变分页'
assert [p.get_text() for p in documents[0]] == [p.get_text() for p in documents[1]], '阅读偏好改变打印文本'
(root / 'pdf-results.json').write_text(json.dumps(dict(synthetic_only=True, results=results, identical_text_and_pagination_across_preferences=True), ensure_ascii=False, indent=2) + '\n', encoding='utf8')
for index in [0, len(documents[0]) - 1]:
    documents[0][index].get_pixmap(matrix=pymupdf.Matrix(1.4, 1.4)).save(root / f'print-page-{index+1}.png')
print(json.dumps(results, ensure_ascii=False))
