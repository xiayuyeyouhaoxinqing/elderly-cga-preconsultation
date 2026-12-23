import { describe, expect, it } from 'vitest';
import {
  HELP_CATEGORIES,
  HELP_FAQ,
  filterHelpFaq,
  normalizeHelpKeyword,
} from '@/lib/helpFaq';

describe('helpFaq 数据', () => {
  it('分类与条目 id 唯一，且每条分类都能对应到分类表', () => {
    const categoryIds = new Set(HELP_CATEGORIES.map((entry) => entry.id));
    const itemIds = HELP_FAQ.map((item) => item.id);
    expect(new Set(itemIds).size).toBe(itemIds.length);
    for (const item of HELP_FAQ) {
      expect(categoryIds.has(item.category)).toBe(true);
      expect(item.question.length).toBeGreaterThan(0);
      expect(item.answer.length).toBeGreaterThan(0);
    }
  });

  it('覆盖登录、保存、续填、下载四个分类', () => {
    for (const id of ['login', 'save', 'resume', 'download']) {
      expect(HELP_FAQ.some((item) => item.category === id)).toBe(true);
    }
  });
});

describe('normalizeHelpKeyword', () => {
  it('去首尾空格并转小写', () => {
    expect(normalizeHelpKeyword('  Word ')).toBe('word');
  });
});

describe('filterHelpFaq', () => {
  it('无参数时返回全部并保持原顺序', () => {
    const result = filterHelpFaq(HELP_FAQ);
    expect(result.map((item) => item.id)).toEqual(HELP_FAQ.map((item) => item.id));
  });

  it('按分类过滤', () => {
    const result = filterHelpFaq(HELP_FAQ, { category: 'resume' });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((item) => item.category === 'resume')).toBe(true);
  });

  it('关键词匹配问题', () => {
    const result = filterHelpFaq(HELP_FAQ, { keyword: '住院号' });
    expect(result.some((item) => item.id === 'login-method')).toBe(true);
  });

  it('关键词匹配答案', () => {
    const result = filterHelpFaq(HELP_FAQ, { keyword: '签署版' });
    expect(result.some((item) => item.id === 'download-report')).toBe(true);
  });

  it('大小写与空格不敏感', () => {
    const a = filterHelpFaq(HELP_FAQ, { keyword: '  WORD ' });
    const b = filterHelpFaq(HELP_FAQ, { keyword: 'word' });
    expect(a.map((item) => item.id)).toEqual(b.map((item) => item.id));
    expect(a.length).toBeGreaterThan(0);
  });

  it('分类与关键词组合取交集', () => {
    const result = filterHelpFaq(HELP_FAQ, { category: 'download', keyword: 'Word' });
    expect(result.length).toBeGreaterThan(0);
    expect(result.every((item) => item.category === 'download')).toBe(true);
  });

  it('无匹配返回空数组', () => {
    expect(filterHelpFaq(HELP_FAQ, { keyword: '不存在的关键词xyz' })).toEqual([]);
  });

  it('不修改入参', () => {
    const snapshot = JSON.stringify(HELP_FAQ);
    const result = filterHelpFaq(HELP_FAQ, { category: 'login', keyword: '令牌' });
    expect(JSON.stringify(HELP_FAQ)).toBe(snapshot);
    expect(result).not.toBe(HELP_FAQ);
  });
});
