import { describe, expect, it } from 'vitest';
import { searchScalePreview } from '@/lib/scalePreviewSearch';
import type { ScalePreview } from '@/lib/types/scalePreview';

const sections: ScalePreview['sections'] = [{ id: 'a', name: '生活', conditional: false, questions: [
  { id: '1', text: '居住情况', questionType: 'text', required: true, derived: false, options: [] },
  { id: '2', text: '活动情况 ADL', questionType: 'single_choice', required: true, derived: false, options: [{ label: '需要帮助' }] },
  { id: '3', text: '含特殊字符 [a]%_', questionType: 'text', required: false, derived: false, options: [] },
] }, { id: 'b', name: '复查', conditional: true, questions: [
  { id: '4', text: '居住情况', questionType: 'text', required: true, derived: false, options: [] },
] }];

describe('量表预览页内检索', () => {
  it('空白恢复全部条目且保留原顺序', () => {
    expect(searchScalePreview(sections, '  ').count).toBe(4);
    expect(searchScalePreview(sections, '').groups[0].questions.map((q) => q.id)).toEqual(['1', '2', '3']);
  });
  it('忽略大小写及首尾空白，过滤后保留原编号', () => {
    const found = searchScalePreview(sections, ' adl ');
    expect(found.count).toBe(1);
    expect(found.groups[0].questions[0]).toMatchObject({ id: '2', originalNumber: 2 });
  });
  it('按选项标签命中完整题目', () => {
    expect(searchScalePreview(sections, '帮助').groups[0].questions[0].id).toBe('2');
  });
  it('特殊字符仅按文字匹配', () => {
    expect(searchScalePreview(sections, '[a]%_').count).toBe(1);
    expect(searchScalePreview(sections, '.*').count).toBe(0);
  });
  it('同名题目跨分组均保留，无匹配返回空分组', () => {
    expect(searchScalePreview(sections, '居住').groups.map((g) => g.id)).toEqual(['a', 'b']);
    expect(searchScalePreview(sections, '不存在')).toEqual({ groups: [], count: 0 });
  });
  it('不修改原始版本快照', () => {
    const before = structuredClone(sections);
    searchScalePreview(sections, 'ADL');
    expect(sections).toEqual(before);
  });
});
