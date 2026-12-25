import { describe, expect, it } from 'vitest';
import {
  mapCreateTaskRequest,
  mapAssessmentReport,
  mapEducationUnderstanding,
  mapMessageRating,
  mapExtractedField,
  mapPatientPortal,
  mapQuestionnaireDto,
  mapQualityReview,
  mapTaskDto,
  toCollectionMode,
  toReviewerId,
} from '@/lib/api/mappers';

describe('API mappers', () => {
  it('转换前后端采集模式命名', () => {
    expect(toCollectionMode('traditional_form')).toBe('traditional_form');
    expect(toCollectionMode('ai_dialogue')).toBe('ai_dialogue');
    const request = mapCreateTaskRequest({
      patient_id: '1',
      encounter_id: '2',
      assigned_nurse_id: '3',
      scale_ids: ['4'],
      collection_mode: 'ai_dialogue',
      participant_type: 'patient',
      assessment_scene: 'admission',
    });
    expect(request.collection_mode).toBe('ai_dialogue');
    expect(request.patient_id).toBe(1);
    expect(request.encounter_id).toBe(2);
    expect(request.assigned_nurse_id).toBe(3);
    expect(request.scale_ids).toEqual([4]);
  });

  it('非数字护士编码不会冒充数据库主键', () => {
    const request = mapCreateTaskRequest({
      patient_id: '1',
      encounter_id: '2',
      assigned_nurse_id: 'N001',
      scale_ids: ['4'],
      collection_mode: 'ai_dialogue',
      participant_type: 'patient',
      assessment_scene: 'admission',
    });
    expect(request.assigned_nurse_id).toBeUndefined();
  });

  it('将演示护士工号转换为质评接口数值ID', () => {
    expect(toReviewerId('N001')).toBe(1);
    expect(toReviewerId('2001')).toBe(2001);
    expect(toReviewerId(undefined)).toBe(0);
  });

  it('将后端数字ID统一映射为字符串', () => {
    const task = mapTaskDto({
      task_id: 900719925474099,
      task_no: 'TASK-1',
      session_id: 88,
      patient_id: 12,
      encounter_id: 13,
      inpatient_no: 'ZY000012',
      sex: '女',
      age: 68,
      admission_time: '2026-08-19T08:30:00+08:00',
      encounter_status: '在院中',
      scale_progress: [
        {
          scale_id: 5,
          scale_name: 'Braden压疮评估量表',
          answered_question_count: 3,
          total_question_count: 6,
          status: 'collecting',
        },
      ],
      collection_mode: 'ai_dialogue',
      task_status: 'pending',
      assigned_nurse_id: 14,
      created_at: '2026-08-16T10:00:00Z',
      preparation: {
        status: 'running',
        stage: 'dialog_preheat',
        attempt: 1,
        error: null,
        stages: {
          schedule_prepare: {
            status: 'completed',
            output: {
              question_count: 3,
              questions: [{ question_name: '跌倒风险' }],
            },
            updated_at: '2026-08-19T08:31:00Z',
          },
          dialog_preheat: {
            status: 'running',
            output: {},
          },
          dialog_opening: {
            status: 'pending',
            output: {},
          },
        },
      },
    });
    expect(task.id).toBe('900719925474099');
    expect(task.sessionId).toBe('88');
    expect(task.patientId).toBe('12');
    expect(task.assignedNurseId).toBe('14');
    expect(task.inpatientNo).toBe('ZY000012');
    expect(task.sex).toBe('女');
    expect(task.age).toBe(68);
    expect(task.admissionDate).toBe('2026-08-19T08:30:00+08:00');
    expect(task.scaleProgress?.[0]).toMatchObject({
      scaleId: '5',
      answeredQuestionCount: 3,
      totalQuestionCount: 6,
      status: 'collecting',
    });
    expect(task.preparation?.status).toBe('running');
    expect(task.preparation?.stages.schedule_prepare.output).toMatchObject({
      question_count: 3,
    });
  });

  it('映射患者登录后的住院信息和本人任务', () => {
    const portal = mapPatientPortal({
      patient: {
        id: 4,
        patient_no: 'P-DEMO-0004',
        patient_name: '陈建军',
        sex: '男',
        birthday: '1968-01-18',
        phone: '13800000004',
      },
      encounter: {
        id: 8,
        encounter_no: 'E-DEMO-0004',
        inpatient_no: 'ZY0004',
        patient_id: 4,
        department_name: '呼吸与危重症医学科',
        ward_name: '呼吸内科病区',
        bed_no: '16-1',
        admission_time: '2026-08-17T10:00:00Z',
        encounter_status: '在院',
      },
      tasks: [
        {
          task_id: 10,
          task_no: 'TASK-1',
          session_id: 'SESS-1',
          patient_id: 4,
          encounter_id: 8,
          collection_mode: 'ai_dialogue',
          task_status: 'in_progress',
          created_at: '2026-08-18T10:00:00Z',
        },
      ],
    });

    expect(portal.patient.id).toBe('4');
    expect(portal.encounter.inpatientNo).toBe('ZY0004');
    expect(portal.tasks[0].id).toBe('10');
    expect(portal.tasks[0].sessionId).toBe('SESS-1');
  });

  it('映射逐条消息质评与整体质量评价', () => {
    const feedback = mapMessageRating({
      feedback_id: 10,
      task_id: 3,
      message_id: 'MSG-1',
      reviewer_id: 1,
      rating: 'dislike',
      score: 2,
      issue_tags: ['追问不合理'],
      comment: '应先确认症状持续时间',
      reviewed_at: '2026-08-18T10:00:00Z',
    });
    expect(feedback.messageId).toBe('MSG-1');
    expect(feedback.score).toBe(2);
    expect(feedback.issueTags).toEqual(['追问不合理']);

    const review = mapQualityReview({
      task_id: 3,
      reviewer_id: 1,
      dialogue_scores: { 追问合理性: 4 },
      assessment_scores: { 答案完整性: 5 },
      dialogue_comments: { 追问合理性: '基本合理' },
      submitted_at: '2026-08-18T11:00:00Z',
    });
    expect(review.taskId).toBe('3');
    expect(review.dialogueScores['追问合理性']).toBe(4);
    expect(review.submittedAt).toBe('2026-08-18T11:00:00Z');
  });

  it('结构化答案优先使用量表真实显示值并保留编码审计信息', () => {
    const answer = mapExtractedField({
      field_id: 1,
      question_id: 2,
      question_code: 'smoking_years',
      question_text: '抽烟烟龄',
      selected_options: ['option_3'],
      selected_option_labels: ['10年以上'],
      selected_option_values: ['10年以上'],
      display_value: '10年以上',
      source_message_ids: ['MSG-1'],
      confidence: 0.95,
    });
    expect(answer.displayValue).toBe('10年以上');
    expect(answer.selectedOptionLabels).toEqual(['10年以上']);
    expect(answer.selectedOptions).toEqual(['option_3']);
  });

  it('映射传统问卷题目、布尔题和患者草稿答案', () => {
    const questionnaire = mapQuestionnaireDto({
      task_id: 21,
      task_no: 'TASK-Q-21',
      collection_mode: 'traditional_form',
      status: 'returned',
      submission_id: 34,
      return_reason: '请补充最近一次情况',
      questions: [
        {
          id: 100,
          scale_id: 9,
          scale_name: '跌倒风险',
          scale_version_id: 12,
          section_id: 3,
          section_name: '基本情况',
          question_code: 'fall_history',
          collection_blocked: true,
          collection_block_reason: '当前路径标记该工具不适用',
          question_text: '近期是否发生跌倒？',
          question_type: 'boolean',
          value_type: 'boolean',
          required: true,
          scored: true,
          derived: false,
          sort_no: 1,
          options: [],
        },
      ],
      answers: [
        {
          question_id: 100,
          question_code: 'fall_history',
          answer_type: 'boolean',
          answer_boolean: false,
          selected_options: [],
          selected_option_labels: [],
          selected_option_values: [],
          display_value: '否',
        },
      ],
      scores: [],
    });

    expect(questionnaire.taskId).toBe('21');
    expect(questionnaire.questions[0]).toMatchObject({
      id: '100',
      questionType: 'boolean',
      sectionName: '基本情况',
      required: true,
      collectionBlocked: true,
      collectionBlockReason: '当前路径标记该工具不适用',
    });
    expect(questionnaire.answerValues['100']).toBe(false);
    expect(questionnaire.submissionId).toBe('34');
    expect(questionnaire.returnReason).toBe('请补充最近一次情况');
    expect(questionnaire.answers[0].displayValue).toBe('否');
  });

  it('映射门诊评估报告来源统计与代答占比', () => {
    const report = mapAssessmentReport({
      task_id: 30,
      task_no: 'T30',
      report_title: '门诊综合评估报告',
      status: 'submitted',
      collection_mode: 'traditional_form',
      patient: {
        patient_name: '合成患者',
        sex: '女',
        age: 78,
        department_name: '老年医学科',
        bed_no: '12',
        inpatient_no: 'ZY0001',
        encounter_no: 'E20',
      },
      submitted_at: '2026-12-15T02:10:00Z',
      submitter_type: 'patient_assisted',
      assistance: {
        status: 'active',
        helper_name: '合成家属',
        helper_relation: '子女',
        scope: ['sleep'],
        scope_labels: ['B.13 阿森斯失眠量表'],
        authorized_at: '2026-12-15T01:00:00Z',
        revoked_at: null,
      },
      scales: [
        {
          scale_id: 1,
          scale_name: '入院评估单',
          total_score: 3,
          risk_level: '低风险',
          result_summary: '可自理',
          answered_count: 2,
          total_count: 3,
          source_stat: {
            self_count: 1,
            assistance_count: 1,
            nurse_count: 0,
            ai_count: 0,
            other_count: 0,
            unanswered_count: 1,
            assistance_ratio: 0.5,
          },
          sections: [
            {
              section_name: '护理评估',
              items: [
                {
                  question_code: 'sleep',
                  question_text: '睡眠',
                  display_value: '难入睡',
                  unit: null,
                  value_source: 'assistance_input',
                  value_source_label: '协助人代答',
                  assist_allowed: true,
                  abnormal_flag: false,
                },
              ],
            },
          ],
        },
      ],
      overall_stat: {
        self_count: 1,
        assistance_count: 1,
        nurse_count: 0,
        ai_count: 0,
        other_count: 0,
        unanswered_count: 1,
        assistance_ratio: 0.5,
      },
      cautions: [
        {
          scale_name: '入院评估单',
          question_text: '意识状态',
          reason: '该题需本人现场作答或由医务人员测量',
          answered: true,
          display_value: '清楚',
        },
      ],
      generated_at: '2026-12-15T02:20:00Z',
    });

    expect(report.taskId).toBe('30');
    expect(report.patient).toMatchObject({ patientName: '合成患者', age: 78 });
    expect(report.assistance.scopeLabels).toEqual(['B.13 阿森斯失眠量表']);
    expect(report.overallStat.assistanceRatio).toBe(0.5);
    expect(report.scales[0].sourceStat.assistanceRatio).toBe(0.5);
    expect(report.scales[0].sections[0].items[0]).toMatchObject({
      questionCode: 'sleep',
      displayValue: '难入睡',
      valueSourceLabel: '协助人代答',
    });
    expect(report.cautions[0].reason).toBe('该题需本人现场作答或由医务人员测量');
  });

  it('报告缺省占比时映射为空值而不是 0', () => {
    const report = mapAssessmentReport({
      task_id: 31,
      task_no: 'T31',
      report_title: '门诊综合评估报告',
      status: 'not_started',
      collection_mode: 'traditional_form',
      patient: {},
      assistance: { status: 'none', scope: [], scope_labels: [] },
      scales: [],
      overall_stat: {
        self_count: 0,
        assistance_count: 0,
        nurse_count: 0,
        ai_count: 0,
        other_count: 0,
        unanswered_count: 2,
        assistance_ratio: null,
      },
      cautions: [],
      generated_at: '2026-12-15T02:20:00Z',
    });

    expect(report.overallStat.assistanceRatio).toBeUndefined();
    expect(report.assistance.status).toBe('none');
    expect(report.patient.patientName).toBeUndefined();
  });

  it('映射分级宣教掌握度与护士复核结论', () => {
    const board = mapEducationUnderstanding({
      task_id: 30,
      task_no: 'T30',
      patient_name: '合成患者',
      items: [
        {
          event_id: 'EDU-EVENT-2',
          material_id: 'EDU-ALLERGY-V1-L3',
          category: 'allergy',
          category_label: '药物过敏',
          level: 3,
          grade: 'medical',
          grade_label: '医学常识宣教',
          title: '造影剂过敏史必须提前告知',
          priority: 'high',
          teachback_required: true,
          patient_acknowledged: false,
          understanding: 'partial',
          understanding_label: '部分掌握',
          need_retell: true,
          nurse_comment: '只记得要告知，不记得原因',
          reviewed_by: '责任护士',
          reviewed_at: '2026-12-22T10:10:00Z',
          delivered_at: '2026-12-22T09:00:00Z',
        },
        {
          event_id: 'EDU-EVENT-1',
          material_id: 'EDU-TOBACCO-V1-L1',
          category: 'tobacco',
          category_label: '吸烟',
          level: 1,
          grade: 'routine',
          grade_label: '常规宣教',
          title: '吸烟对伤口愈合的影响',
          patient_acknowledged: true,
          acknowledged_at: '2026-12-22T09:05:00Z',
          understanding: 'understood',
          understanding_label: '已掌握',
        },
      ],
      stat: {
        total_count: 2,
        routine_count: 1,
        medical_count: 1,
        acknowledged_count: 1,
        understood_count: 1,
        partial_count: 1,
        not_understood_count: 0,
        unconfirmed_count: 0,
        need_retell_count: 1,
        understanding_ratio: 0.5,
      },
      generated_at: '2026-12-22T10:20:00Z',
    });

    expect(board.taskId).toBe('30');
    expect(board.items[0]).toMatchObject({
      materialId: 'EDU-ALLERGY-V1-L3',
      grade: 'medical',
      teachbackRequired: true,
      understanding: 'partial',
      needRetell: true,
      reviewedBy: '责任护士',
    });
    expect(board.items[1]).toMatchObject({
      grade: 'routine',
      teachbackRequired: false,
      patientAcknowledged: true,
      understandingLabel: '已掌握',
    });
    expect(board.stat.medicalCount).toBe(1);
    expect(board.stat.understandingRatio).toBe(0.5);
  });

  it('掌握度统计缺省时按材料回算，无材料不返回 0 掌握率', () => {
    const board = mapEducationUnderstanding({
      task_id: 31,
      task_no: 'T31',
      items: [
        {
          event_id: 'E1',
          material_id: 'EDU-TOBACCO-V1-L1',
          category: 'tobacco',
          category_label: '吸烟',
          level: 1,
          grade: 'routine',
          grade_label: '常规宣教',
          title: '吸烟对伤口愈合的影响',
          understanding: 'understood',
          understanding_label: '已掌握',
        },
        {
          event_id: 'E2',
          material_id: 'EDU-ALCOHOL-V1-L2',
          category: 'alcohol',
          category_label: '饮酒',
          level: 2,
          grade: 'medical',
          grade_label: '医学常识宣教',
          title: '饮酒与用药冲突',
          understanding: 'unconfirmed',
          understanding_label: '未复核',
        },
      ],
      generated_at: '2026-12-22T10:20:00Z',
    });

    expect(board.stat.totalCount).toBe(2);
    expect(board.stat.understoodCount).toBe(1);
    expect(board.stat.unconfirmedCount).toBe(1);
    expect(board.stat.understandingRatio).toBe(0.5);
    expect(board.items[1].teachbackRequired).toBe(true);

    const empty = mapEducationUnderstanding({
      task_id: 32,
      task_no: 'T32',
      items: [],
      generated_at: '2026-12-22T10:20:00Z',
    });
    expect(empty.stat.totalCount).toBe(0);
    expect(empty.stat.understandingRatio).toBeUndefined();
  });
});
