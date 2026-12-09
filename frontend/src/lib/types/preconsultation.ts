export const intakeFields = [
  { key: 'chief_complaint', label: '本次就诊主诉', hint: '这次主要想解决什么问题，持续了多久？', scope: 'history' },
  { key: 'current_illness', label: '病程与就诊经过', hint: '问题如何出现和变化，已做过什么检查或处理？', scope: 'history' },
  { key: 'medical_history', label: '既往病史', hint: '已知的疾病、手术或住院情况。', scope: 'history' },
  { key: 'allergies', label: '过敏情况', hint: '已知过敏物及出现的反应。', scope: 'medication' },
  { key: 'medications', label: '目前用药', hint: '药名、用法及核对来源，可参考药盒或用药清单。', scope: 'medication' },
  { key: 'care_support', label: '照护与家庭支持', hint: '目前由谁照护，居住安排及需要的帮助。', scope: 'care_need' },
] as const;

export type IntakeField = typeof intakeFields[number]['key'];
export type IntakeContent = Partial<Record<IntakeField, string>>;
export type IntakeSource = 'patient' | 'assistance';
export type IntakeStatus = 'draft' | 'submitted' | 'confirmed' | 'returned';
export const intakeStatusLabels: Record<IntakeStatus, string> = {
  draft: '草稿', submitted: '待职工核验', confirmed: '已核验', returned: '请补充',
};

export interface IntakeSourceDetail {
  source: IntakeSource;
  recorded_at: string;
  authorization_id: number | null;
  helper_name: string | null;
  helper_relation: string | null;
}

export interface IntakeRevision {
  revision: number;
  status: IntakeStatus;
  content: IntakeContent;
  sources: Partial<Record<IntakeField, IntakeSourceDetail>>;
  note: string | null;
  actor_name: string;
  recorded_at: string;
}

export interface Preconsultation {
  task_id: string;
  revision: number;
  status: IntakeStatus;
  content: IntakeContent;
  sources: Partial<Record<IntakeField, IntakeSourceDetail>>;
  note: string | null;
  history: IntakeRevision[];
}

export interface IntakeWrite {
  expected_revision: number;
  request_id: string;
  action: 'draft' | 'submit';
  content: IntakeContent;
  sources: Partial<Record<IntakeField, IntakeSource>>;
}

export interface IntakeReview {
  expected_revision: number;
  request_id: string;
  action: 'confirm' | 'return';
  note: string;
}
