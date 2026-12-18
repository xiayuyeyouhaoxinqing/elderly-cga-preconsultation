import { afterEach, expect, it, vi } from 'vitest';
import { ApiCareRepository } from '@/lib/repositories/apiRepository';
import { MockCareRepository } from '@/lib/repositories/mockRepository';

afterEach(() => vi.unstubAllGlobals());

it('上传保留JSON原文并携带Cookie，映射版本和审核ID', async () => {
  const dto = { id: 3, scale_id: 2, upload_staff_id: 1, latest_event_id: 9,
    scale_code: 'test', name: '测试', version_code: 'v1', status: '草稿', content_hash: 'a'.repeat(64),
    source: '工程测试', snapshot: {}, events: [{ id: 9, action: 'upload', operator: 'C001',
      operator_role: 'config_admin', comment: '上传', created_at: '2026-12-16T00:00:00Z' }] };
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'OK', data: dto }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  const raw = '{ "format": "cga.scale.v1", "format":"bad" }';
  const result = await new ApiCareRepository().uploadScaleRelease(raw);
  expect(fetchMock.mock.calls[0][1]).toMatchObject({ body: raw, credentials: 'include' });
  expect(result).toMatchObject({ id: '3', scaleId: '2', uploadStaffId: '1', latestEventId: '9', events: [{ id: '9' }] });
});

it('发布发送当前事件与内容哈希，审核冲突保留服务端错误', async () => {
  const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ code: 'ERR_COMMON_002', message: '审核记录已变化' }),
    { status: 409, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetchMock);
  await expect(new ApiCareRepository().changeScaleRelease('3', 'publish', {
    expectedEventId: '9', expectedContentHash: 'a'.repeat(64), comment: '已核对', clinicalSourceConfirmed: true,
  })).rejects.toThrow('审核记录已变化');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ expected_event_id: 9,
    expected_content_hash: 'a'.repeat(64), clinical_source_confirmed: true });
});

it('Mock不伪造持久化审核发布', async () => {
  await expect(new MockCareRepository().listScaleReleases()).rejects.toThrow('API');
});
