import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { checkScaleUploadBytes } from '@/lib/scaleUploadFile';

describe('标准工具与C3上传基础检查兼容', () => {
  it.each(Array.from({ length: 21 }, (_, index) => `b${String(index + 1).padStart(2, '0')}`))(
    '%s可原文通过，前端不改写来源和临床内容', (code) => {
      const bytes = readFileSync(new URL(`../public/scale-templates/wst888/${code}.json`, import.meta.url));
      const checked = checkScaleUploadBytes(bytes);
      expect(checked.ok).toBe(true);
      if (!checked.ok) throw new Error('标准模板未通过基础文件检查');
      expect(checked.text).toBe(bytes.toString('utf8'));
      const template = JSON.parse(checked.text);
      expect(template.scale_code).toBe(`cga_${code}`);
      expect(template.source).toContain('WS/T 888');
    },
  );
});
