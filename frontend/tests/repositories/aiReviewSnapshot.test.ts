import { afterEach, expect, it, vi } from 'vitest';
import { standardToolRepository, type StandardTool } from '@/lib/repositories/standardToolRepository';
afterEach(()=>vi.unstubAllGlobals());
it('sends the adopted snapshot unchanged alongside the candidate ID and valid zero', async()=>{
  const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({code:'OK',data:{}}),{headers:{'content-type':'application/json'}}));
  vi.stubGlobal('fetch',fetch);
  const tool={instance_id:1,version_hash:'v',latest_submission_id:null,conditions:{}} as StandardTool;
  const ids={q1:7},hashes={q1:'a'.repeat(64)};
  await standardToolRepository.save('1',tool,{q1:0},'',ids,hashes);
  const body=JSON.parse(fetch.mock.calls[0][1].body);
  expect(body).toMatchObject({answers:{q1:0},ai_candidate_ids:ids,ai_candidate_hashes:hashes});
  expect(hashes.q1).toBe('a'.repeat(64));
});
