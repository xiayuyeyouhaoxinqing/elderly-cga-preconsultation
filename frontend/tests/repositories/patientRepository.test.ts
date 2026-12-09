import { afterEach, describe, expect, it, vi } from 'vitest';

import { mapPatientRecord } from '@/lib/api/mappers';
import { ApiCareRepository } from '@/lib/repositories/apiRepository';
import { MockCareRepository } from '@/lib/repositories/mockRepository';

function okResponse(data: unknown) {
  return new Response(
    JSON.stringify({ code: 'OK', message: '成功', data }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }
  );
}

const patientInput = {
  patient: {
    hisPatientId: 'HIS-CODEX-1',
    name: '测试患者',
    gender: 'female' as const,
    birthday: '1980-01-02',
    idCardNo: '110101198001020011',
    phone: '13899990001',
    emergencyContactName: '测试家属',
    emergencyContactRelation: '女儿',
    emergencyContactPhone: '13999990001',
    address: '测试地址',
  },
  encounter: {
    inpatientNo: 'ZY-CODEX-1',
    departmentCode: 'CARD',
    department: '心内科',
    ward: '心内病区A',
    bedNo: '99-1',
    admissionDate: '2026-08-20T08:00:00.000Z',
    encounterStatus: 'in_hospital' as const,
    primaryDiagnosis: '冠心病',
    secondaryDiagnoses: ['高血压'],
    riskNote: '注意跌倒',
    admissionSource: '急诊',
    nursingLevel: '一级护理',
    insuranceType: '城镇职工医保',
    allergySummary: '青霉素过敏',
  },
};

describe('patient management repository', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('预问诊以患者会话写入版本及来源，职工核验提交独立请求', async () => {
    const snapshot = {
      task_id: 91, revision: 2, status: 'submitted', content: { chief_complaint: '测试主诉' },
      sources: {}, note: null, history: [],
    };
    const fetchMock = vi.fn().mockImplementation(() => Promise.resolve(okResponse(snapshot)));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();
    const write = {
      expected_revision: 1, request_id: 'test-intake-write', action: 'submit' as const,
      content: { chief_complaint: '测试主诉' }, sources: { chief_complaint: 'patient' as const },
    };
    expect((await repository.getPreconsultation('91')).task_id).toBe('91');
    await repository.savePreconsultation('91', write);
    await repository.reviewPreconsultation('91', {
      expected_revision: 2, request_id: 'test-intake-review', action: 'return', note: '请补充时间',
    });
    const [saveUrl, saveRequest] = fetchMock.mock.calls[1];
    expect(new URL(String(saveUrl)).pathname).toBe('/api/tasks/91/preconsultation');
    expect(saveRequest).toMatchObject({ method: 'PUT', credentials: 'include' });
    expect(JSON.parse(String(saveRequest.body))).toEqual(write);
    const [reviewUrl, reviewRequest] = fetchMock.mock.calls[2];
    expect(new URL(String(reviewUrl)).pathname).toBe('/api/tasks/91/preconsultation/review');
    expect(JSON.parse(String(reviewRequest.body))).toMatchObject({ expected_revision: 2, note: '请补充时间' });
  });

  it('演示预问诊保留患者原稿，退回后能修改并拒绝过期保存', async () => {
    const repository = new MockCareRepository();
    const saved = await repository.savePreconsultation('test-intake', {
      expected_revision: 0, request_id: 'intake-initial', action: 'submit',
      content: { chief_complaint: '原主诉' }, sources: {},
    });
    const returned = await repository.reviewPreconsultation('test-intake', {
      expected_revision: saved.revision, request_id: 'intake-return', action: 'return', note: '请补充',
    });
    const revised = await repository.savePreconsultation('test-intake', {
      expected_revision: returned.revision, request_id: 'intake-revision', action: 'draft',
      content: { chief_complaint: '补充后主诉' }, sources: {},
    });
    expect(revised.history.at(-1)?.content.chief_complaint).toBe('原主诉');
    expect(revised.note).toBe('请补充');
    await expect(repository.savePreconsultation('test-intake', {
      expected_revision: 1, request_id: 'intake-stale', action: 'draft', content: {}, sources: {},
    })).rejects.toThrow('记录已更新');
  });

  it('使用患者会话读取并提交已绑定的门诊同意文书', async () => {
    const doc = {
      record_id: 19,
      title: '合成文书',
      version: 'v1',
      full_text: '合成测试原文',
      status: 'pending',
      decided_at: null,
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okResponse(doc))
      .mockResolvedValueOnce(okResponse({ ...doc, status: 'declined' }));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();
    const current = await repository.getAssessmentConsent('29');
    expect(current).toMatchObject({ recordId: '19', version: 'v1', fullText: doc.full_text });
    const updated = await repository.decideAssessmentConsent('29', current, 'decline');
    expect(updated.status).toBe('declined');
    expect(new URL(String(fetchMock.mock.calls[0][0])).pathname).toBe('/api/tasks/29/assessment-consent');
    const [, request] = fetchMock.mock.calls[1];
    expect(request).toMatchObject({ method: 'PUT', credentials: 'include' });
    expect(JSON.parse(String(request.body))).toEqual({ record_id: '19', version: 'v1', decision: 'decline' });
  });

  it('读取和保存门诊协助授权，联系方式只展示掩码', async () => {
    const blank = {
      status: 'none',
      helper_name: null,
      helper_relation: null,
      helper_contact_masked: null,
      scope: [],
      authorized_at: null,
      revoked_at: null,
      revoke_reason: null,
      scope_options: [{ code: 'history', label: '病史、主诉补充与就诊经过' }],
      relation_options: ['配偶', '子女'],
      non_assistable: [{ code: 'cognitive', label: 'B.8 简易智力评估与画钟：必须本人现场完成' }],
    };
    const active = {
      ...blank,
      status: 'active',
      helper_name: '合成家属',
      helper_relation: '子女',
      helper_contact_masked: '*******1234',
      scope: ['history'],
      authorized_at: '2026-11-26T01:00:00Z',
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okResponse(blank))
      .mockResolvedValueOnce(okResponse(active))
      .mockResolvedValueOnce(okResponse({
        ...active, status: 'revoked', revoke_reason: '家属临时离开',
      }));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();

    const snapshot = await repository.getAssistanceAuthorization('29');
    expect(snapshot).toMatchObject({ status: 'none', scope: [] });
    expect(snapshot.scopeOptions[0]).toEqual({ code: 'history', label: '病史、主诉补充与就诊经过' });

    const authorized = await repository.authorizeAssistance('29', {
      helperName: '合成家属',
      helperRelation: '子女',
      helperPhone: '13800001234',
      scope: ['history'],
    });
    expect(authorized).toMatchObject({
      status: 'active', helperName: '合成家属', helperContactMasked: '*******1234',
    });
    const [, request] = fetchMock.mock.calls[1];
    expect(request).toMatchObject({ method: 'PUT', credentials: 'include' });
    expect(JSON.parse(String(request.body))).toEqual({
      helper_name: '合成家属',
      helper_relation: '子女',
      helper_phone: '13800001234',
      scope: ['history'],
      confirmed_by_patient: true,
    });

    const revoked = await repository.revokeAssistance('29', '家属临时离开');
    expect(revoked).toMatchObject({ status: 'revoked', revokeReason: '家属临时离开' });
    expect(new URL(String(fetchMock.mock.calls[2][0])).pathname)
      .toBe('/api/tasks/29/assistance-authorization/revoke');
  });

  it('问卷提交携带逐题代答来源并回显来源字段', async () => {
    const dto = {
      task_id: 29,
      task_no: 'T29',
      collection_mode: 'traditional_form',
      status: 'submitted',
      questions: [],
      answers: [
        {
          question_id: 1,
          question_code: 'sleep',
          answer_type: 'text',
          answer_text: '难入睡',
          selected_options: [],
          selected_option_labels: [],
          selected_option_values: [],
          display_value: '难入睡',
          value_source: 'assistance_input',
        },
      ],
      scores: [],
      submitted_at: null,
      updated_at: null,
      submitter_type: 'patient_assisted',
      assistance: { status: 'active', helper_name: '合成家属', scope: ['sleep'] },
    };
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(okResponse(null))
      .mockResolvedValueOnce(okResponse(dto));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();

    await repository.submitQuestionnaire(
      '29',
      { 1: '难入睡' },
      undefined,
      { 1: 'assistance' }
    );
    const [, request] = fetchMock.mock.calls[0];
    expect(JSON.parse(String(request.body))).toEqual({
      task_id: '29',
      answers: { 1: '难入睡' },
      answer_sources: { 1: 'assistance' },
    });

    const snapshot = await repository.getQuestionnaire('29');
    expect(snapshot.submitterType).toBe('patient_assisted');
    expect(snapshot.answers[0].valueSource).toBe('assistance_input');
    expect(snapshot.assistance).toEqual({
      status: 'active',
      helperName: '合成家属',
      scope: ['sleep'],
    });
  });

  it('演示模式保存协助授权并拒绝空范围', async () => {
    const repository = new MockCareRepository();
    const blank = await repository.getAssistanceAuthorization('mock-task-1');
    expect(blank.status).toBe('none');
    const active = await repository.authorizeAssistance('mock-task-1', {
      helperName: '演示家属',
      helperRelation: '子女',
      helperPhone: '13800001234',
      scope: ['history', 'adl'],
    });
    expect(active).toMatchObject({ status: 'active', helperName: '演示家属', scope: ['history', 'adl'] });
    expect(active.helperContactMasked).toMatch(/^[*]+1234$/);
    await expect(repository.authorizeAssistance('mock-task-2', {
      helperName: '演示家属', helperRelation: '子女', scope: [],
    })).rejects.toThrow('请至少选择一项可以协助的内容');
    const revoked = await repository.revokeAssistance('mock-task-1');
    expect(revoked.status).toBe('revoked');
    expect(revoked.revokeReason).toBe('本人撤销授权');
  });

  it('完整映射患者、住院、安全信息和任务摘要', () => {
    const record = mapPatientRecord({
      patient: {
        id: 9,
        patient_no: 'P0009',
        his_patient_id: 'HIS-9',
        patient_name: '测试患者',
        sex: '女',
        birthday: '1980-01-02',
        id_card_masked: '110***********0011',
        phone: '13899990001',
        emergency_contact_name: '测试家属',
        emergency_contact_relation: '女儿',
        emergency_contact_phone: '13999990001',
        address: '测试地址',
      },
      encounter: {
        id: 19,
        patient_id: 9,
        encounter_no: 'E0019',
        inpatient_no: 'ZY0009',
        department_code: 'CARD',
        department_name: '心内科',
        ward_name: '心内病区A',
        bed_no: '99-1',
        admission_time: '2026-08-20T08:00:00Z',
        encounter_status: '在院',
        diagnosis_snapshot: { primary: '冠心病' },
        nursing_level: '一级护理',
        allergy_summary: '青霉素过敏',
      },
      task_summary: {
        total: 3,
        pending_review: 1,
        in_progress: 1,
        handoff_required: true,
      },
    });

    expect(record.patient).toMatchObject({
      id: '9',
      hisPatientId: 'HIS-9',
      emergencyContactName: '测试家属',
    });
    expect(record.encounter).toMatchObject({
      inpatientNo: 'ZY0009',
      diagnosis: '冠心病',
      nursingLevel: '一级护理',
      allergySummary: '青霉素过敏',
    });
    expect(record.taskSummary).toEqual({
      total: 3,
      pendingReview: 1,
      inProgress: 1,
      handoffRequired: true,
    });
  });

  it('患者新增和编辑按后端契约提交，不回传身份证密文', async () => {
    const dto = {
      patient: {
        id: 9,
        patient_no: 'P0009',
        patient_name: '测试患者',
        sex: '女',
        birthday: '1980-01-02',
        id_card_masked: '110***********0011',
        phone: '13899990001',
      },
      encounter: {
        id: 19,
        patient_id: 9,
        encounter_no: 'E0019',
        inpatient_no: 'ZY-CODEX-1',
        department_name: '心内科',
        ward_name: '心内病区A',
        bed_no: '99-1',
        admission_time: '2026-08-20T08:00:00Z',
        encounter_status: '在院',
        diagnosis_snapshot: { primary: '冠心病' },
      },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse(dto))
      .mockResolvedValueOnce(okResponse(dto));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();

    await repository.createPatient(patientInput);
    await repository.updatePatient('9', {
      ...patientInput,
      patient: { ...patientInput.patient, idCardNo: undefined },
      encounter: { ...patientInput.encounter, id: '19', bedNo: '99-2' },
    });

    const createBody = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    );
    const updateBody = JSON.parse(
      String((fetchMock.mock.calls[1][1] as RequestInit).body)
    );
    expect(createBody.patient.id_card_no).toBe('110101198001020011');
    expect(createBody.encounter.diagnosis_snapshot.secondary).toEqual([
      '高血压',
    ]);
    expect(updateBody.patient).not.toHaveProperty('id_card_no');
    expect(updateBody.encounter).toMatchObject({ id: 19, bed_no: '99-2' });
  });

  it('患者主动呼叫携带客户端调用编号', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      okResponse({
        event_id: 'EVENT-1',
        request_id: 'NURSE-1',
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    await new ApiCareRepository().requestHandoff('109', '需要护士协助', {
      clientInvocationId: 'patient-handoff:click-1',
    });

    const request = fetchMock.mock.calls[0][1] as RequestInit;
    expect(JSON.parse(String(request.body))).toMatchObject({
      task_id: '109',
      reason: '需要护士协助',
      client_invocation_id: 'patient-handoff:click-1',
    });
  });

  it('按患者查询门诊、登记和结束评估，保留就诊编号', async () => {
    const dto = {
      patient: { id: 9, patient_no: 'P0009', patient_name: '测试患者' },
      encounter: {
        id: 20,
        patient_id: 9,
        encounter_no: 'MZ0020',
        inpatient_no: null,
        encounter_status: '门诊评估中',
        department_name: '老年医学科',
      },
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(okResponse([dto]))
      .mockResolvedValueOnce(okResponse(dto))
      .mockResolvedValueOnce(okResponse(null));
    vi.stubGlobal('fetch', fetchMock);
    const repository = new ApiCareRepository();

    const [listed] = await repository.listPatients({
      patientId: '9',
      status: '门诊评估中',
    });
    const registered = await repository.registerOutpatient('9', '老年医学科');
    await repository.closeOutpatient('20');

    expect(listed.encounter).toMatchObject({
      id: '20',
      encounterNo: 'MZ0020',
      inpatientNo: '',
      encounterStatus: 'outpatient_active',
    });
    expect(registered).toEqual(listed);
    const listUrl = new URL(String(fetchMock.mock.calls[0][0]));
    expect(listUrl.searchParams.get('patient_id')).toBe('9');
    expect(listUrl.searchParams.get('status')).toBe('门诊评估中');
    const [registerUrl, registerRequest] = fetchMock.mock.calls[1];
    expect(new URL(String(registerUrl)).pathname).toBe(
      '/api/patients/9/outpatient-encounters'
    );
    expect(JSON.parse(String(registerRequest.body))).toEqual({
      department_name: '老年医学科',
    });
    const [closeUrl, closeRequest] = fetchMock.mock.calls[2];
    expect(new URL(String(closeUrl)).pathname).toBe(
      '/api/patients/outpatient-encounters/20/close'
    );
    expect(closeRequest.method).toBe('POST');
  });

  it('Mock 模式支持患者列表、新增、详情和编辑闭环', async () => {
    const repository = new MockCareRepository();
    const created = await repository.createPatient(patientInput);
    const listed = await repository.listPatients({
      keyword: created.patient.patientNo,
      status: '在院',
    });
    const updated = await repository.updatePatient(created.patient.id, {
      ...patientInput,
      patient: { ...patientInput.patient, idCardNo: undefined },
      encounter: {
        ...patientInput.encounter,
        id: created.encounter.id,
        bedNo: '99-3',
      },
    });
    const detail = await repository.getPatient(created.patient.id);

    expect(listed).toHaveLength(1);
    expect(updated.encounter.bedNo).toBe('99-3');
    expect(detail.patient.idCard).toBe(created.patient.idCard);
  });
});
