import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiCareRepository } from '@/lib/repositories/apiRepository';
import { MockCareRepository } from '@/lib/repositories/mockRepository';

describe('已发布量表预览', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('固定版本传参并映射数字ID、派生标记与真实选项标签', async () => {
    const response = { id: 2, scale_code: 'a', scale_name: '量表', scale_type: 'test',
      question_count: 1, version_code: 'v1.0+test', version_id: 9, description: null,
      sections: [{ id: null, name: '未分组', conditional: false,
        questions: [{ id: 11, text: '测试题', question_type: 'single_choice', required: true,
          derived: false, unit: null, options: [{ label: '可以自行完成' }] }],
      }],
    };
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'OK', data: response }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await new ApiCareRepository().previewScale('2', response.version_code);
    const [url, request] = fetchMock.mock.calls[0];
    expect(new URL(String(url)).searchParams.get('version_code')).toBe(response.version_code);
    expect(request.credentials).toBe('include');
    expect(result.versionId).toBe('9');
    expect(result.sections[0]).toMatchObject({ id: null, questions: [{ id: '11', options: [{ label: '可以自行完成' }] }] });
  });

  it('API失效与网络失败保留错误，不用演示数据补齐', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    await expect(new ApiCareRepository().previewScale('2', 'v1')).rejects.toThrow();
  });

  it('Mock列表与预览版本、题目计数一致，无效版本拒绝', async () => {
    const repo = new MockCareRepository();
    const scales = await repo.listScales();
    for (const scale of scales) {
      const preview = await repo.previewScale(scale.id, scale.versionCode!);
      expect(preview.questionCount).toBe(scale.questionCount);
      expect(preview.sections.flatMap((section) => section.questions).filter((question) => !question.derived)).toHaveLength(scale.questionCount!);
    }
    await expect(repo.previewScale('2', 'draft')).rejects.toThrow('已失效');
  });
});
