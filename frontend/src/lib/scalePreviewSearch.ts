import type { ScalePreview } from '@/lib/types/scalePreview';

export function searchScalePreview(sections: ScalePreview['sections'], keyword: string) {
  const normalized = keyword.trim().toLocaleLowerCase();
  const groups = sections.map((section) => ({
    ...section,
    questions: section.questions.map((question, index) => ({ ...question, originalNumber: index + 1 }))
      .filter((question) => !normalized || [question.text, ...question.options.map((option) => option.label)]
        .some((text) => text.toLocaleLowerCase().includes(normalized))),
  })).filter((section) => section.questions.length > 0);
  return { groups, count: groups.reduce((sum, section) => sum + section.questions.length, 0) };
}
