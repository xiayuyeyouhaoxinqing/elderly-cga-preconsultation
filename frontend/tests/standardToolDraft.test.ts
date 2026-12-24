import { describe, expect, it } from 'vitest';
import { draftSignature, prepareStandardDraft } from '@/lib/standardToolDraft';
import type { StandardTool } from '@/lib/repositories/standardToolRepository';

const tool={conditions:{score:{code:'trigger',values:[true]}},sections:[{code:'main',name:'测试',questions:[
  {code:'trigger',text:'是否触发',type:'boolean',required:true},
  {code:'score',text:'计数',type:'integer',required:false,minimum:0,maximum:4},
  {code:'note',text:'补充',type:'text',required:false},
]}]} as Pick<StandardTool,'conditions'|'sections'>;

describe('现场工具页面输入',()=>{
  it('保留false和0，忽略空的可选输入，按当前分支定位必填',()=>{
    expect(prepareStandardDraft(tool,{trigger:false,note:''})).toMatchObject({answers:{trigger:false},errors:{},requiredCount:1,answeredCount:1});
    expect(prepareStandardDraft(tool,{trigger:true,score:0}).errors).toEqual({});
    expect(prepareStandardDraft(tool,{trigger:true}).missingCode).toBe('score');
  });
  it('同等数值不误报修改，非当前分支不发送',()=>{
    expect(draftSignature(tool,{trigger:true,score:'0'},'')).toBe(draftSignature(tool,{trigger:true,score:0},''));
    expect(prepareStandardDraft(tool,{trigger:false,score:4}).answers).toEqual({trigger:false});
    expect(draftSignature(tool,{trigger:true,score:1},'')).not.toBe(draftSignature(tool,{trigger:true,score:0},''));
  });
  it('整数与范围校验不静默舍入',()=>{
    expect(prepareStandardDraft(tool,{trigger:true,score:1.5}).errors.score).toBeTruthy();
    expect(prepareStandardDraft(tool,{trigger:true,score:5}).errors.score).toBeTruthy();
  });
});
