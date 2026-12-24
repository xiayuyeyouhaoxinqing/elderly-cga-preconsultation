'use client';

import { useId, useMemo, useState } from 'react';
import {
  HELP_CATEGORIES,
  HELP_FAQ,
  filterHelpFaq,
  type HelpCategoryId,
} from '@/lib/helpFaq';

type CategoryFilter = 'all' | HelpCategoryId;

const chip = (active: boolean) =>
  `min-h-11 rounded-full border px-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
    active
      ? 'border-primary bg-primary text-white'
      : 'border-border bg-white text-foreground hover:bg-primary-tint'
  }`;

export default function HelpCenter() {
  const baseId = useId();
  const [keyword, setKeyword] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [openIds, setOpenIds] = useState<string[]>([]);

  const items = useMemo(
    () => filterHelpFaq(HELP_FAQ, { category, keyword }),
    [category, keyword],
  );

  const countId = `${baseId}-count`;
  const searchId = `${baseId}-search`;

  const toggle = (id: string) =>
    setOpenIds((current) =>
      current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
    );

  const resetFilters = () => {
    setKeyword('');
    setCategory('all');
  };

  return (
    <div>
      <section
        aria-label="搜索与分类"
        className="rounded-2xl border border-border bg-white p-5"
      >
        <label htmlFor={searchId} className="block text-sm font-medium">
          搜索问题
        </label>
        <input
          id={searchId}
          type="search"
          value={keyword}
          onChange={(event) => setKeyword(event.target.value)}
          placeholder="例如：住院号、草稿、续填、下载"
          aria-describedby={countId}
          className="cga-field mt-2"
        />
        <div role="group" aria-label="按分类筛选" className="mt-4 flex flex-wrap gap-2">
          <button
            type="button"
            aria-pressed={category === 'all'}
            className={chip(category === 'all')}
            onClick={() => setCategory('all')}
          >
            全部
          </button>
          {HELP_CATEGORIES.map((entry) => (
            <button
              key={entry.id}
              type="button"
              aria-pressed={category === entry.id}
              className={chip(category === entry.id)}
              onClick={() => setCategory(entry.id)}
            >
              {entry.label}
            </button>
          ))}
        </div>
        <p id={countId} role="status" aria-live="polite" className="mt-3 text-sm text-foreground-muted">
          共 {HELP_FAQ.length} 条，当前显示 {items.length} 条。
        </p>
      </section>

      {items.length === 0 ? (
        <div className="mt-5 rounded-2xl border border-border bg-white p-6 text-center">
          <p className="text-foreground-muted">
            没有匹配的问题。可以换个说法，或清空搜索条件查看全部。
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-4 min-h-11 rounded-xl border border-primary px-4 text-sm font-medium text-primary hover:bg-primary-tint focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          >
            清空搜索条件
          </button>
        </div>
      ) : (
        <ul className="mt-5 space-y-3">
          {items.map((item) => {
            const open = openIds.includes(item.id);
            const triggerId = `${baseId}-${item.id}-trigger`;
            const panelId = `${baseId}-${item.id}-panel`;
            const categoryLabel =
              HELP_CATEGORIES.find((entry) => entry.id === item.category)?.label ?? '';
            return (
              <li key={item.id} className="rounded-2xl border border-border bg-white">
                <h2>
                  <button
                    type="button"
                    id={triggerId}
                    aria-expanded={open}
                    aria-controls={panelId}
                    onClick={() => toggle(item.id)}
                    className="flex w-full items-start justify-between gap-3 p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                  >
                    <span className="font-medium">{item.question}</span>
                    <span aria-hidden="true" className="shrink-0 text-sm text-foreground-muted">
                      {open ? '收起' : '展开'}
                    </span>
                  </button>
                </h2>
                <div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  hidden={!open}
                  className="border-t border-border px-4 py-3"
                >
                  <p className="text-sm leading-6 text-foreground-muted">{item.answer}</p>
                  <p className="mt-2 text-xs text-foreground-muted">分类：{categoryLabel}</p>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
