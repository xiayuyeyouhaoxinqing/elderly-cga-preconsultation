import { describe, expect, it } from 'vitest';
import { activeAnswers, conditionActive, toStandardQuestion } from '@/lib/repositories/standardToolRepository';

describe('标准工具条件采集',()=>{
  it('切换插管状态清除旧分支，不保留旧分数',()=>{
    const tool={conditions:{ventilation:{code:'intubated',values:[true]},vocal:{code:'intubated',values:[false]}}};
    expect(activeAnswers(tool,{intubated:false,ventilation:'s4',face:'s1'})).toEqual({intubated:false,face:'s1'});
  });
  it('前置操作未尝试时清除后续级联字段',()=>{
    const tool={conditions:{semi:{code:'parallel',values:['held','failed']},tandem:{code:'semi',values:['held','failed']}}};
    expect(activeAnswers(tool,{parallel:'not_attempted',semi:'held',tandem:10})).toEqual({parallel:'not_attempted'});
  });
  it('初筛任一阳性才触发终筛，false是有效答案',()=>{
    const condition={any:[{code:'one',values:[true]},{code:'two',values:[true]}]};
    expect(conditionActive(condition,{one:false,two:false})).toBe(false);
    expect(conditionActive(condition,{one:false,two:true})).toBe(true);
    expect(toStandardQuestion({code:'q',text:'测试',type:'boolean',required:false},true).required).toBe(true);
    expect(toStandardQuestion({code:'observation',text:'观察',type:'textarea',required:true},false).questionType).toBe('text');
  });
});
