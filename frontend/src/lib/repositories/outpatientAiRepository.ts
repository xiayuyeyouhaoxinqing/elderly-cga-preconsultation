import { apiRequest } from '@/lib/api/httpClient';

type Work = {
  id: number;
  agent: 'dialog' | 'schedule' | 'extraction';
  state: 'queued' | 'running' | 'failed' | 'succeeded' | 'cancelled';
  can_retry: boolean;
};

export type OutpatientAiStatus = {
  enabled: boolean;
  can_start: boolean;
  session_no: string | null;
  state: 'not_started' | 'pending' | 'active' | 'closed' | 'completed';
  handoff_required: boolean;
  work: Work[];
};

export type DialogueMessage = {
  message_no: string;
  role_type: string;
  turn_no: number;
  content_text: string | null;
  asr_text: string | null;
};

export type Candidate = {
  candidate_id: number | null;
  review_hash: string | null;
  review_sources: DialogueMessage[];
  question_code: string;
  question_text: string;
  display_value: string | null;
  answer_text: string | null;
  answer_number: number | null;
  answer_boolean: boolean | null;
  selected_options: string[] | null;
  answer_type: string;
  confidence: number | null;
  invalid: boolean;
  source_message_ids: string[];
};

const patientPath = (id: string) => `/api/patient/tasks/${encodeURIComponent(id)}/outpatient-ai`;

export const outpatientAiRepository = {
  status(id: string, signal?: AbortSignal) {
    return apiRequest<OutpatientAiStatus>(patientPath(id), { signal });
  },
  start(id: string) {
    return apiRequest<OutpatientAiStatus>(`${patientPath(id)}/start`, { method: 'POST' });
  },
  retry(id: string, workId: number, requestKey: string) {
    return apiRequest<OutpatientAiStatus>(`${patientPath(id)}/work/${workId}/retry`, {
      method: 'POST', body: { request_key: requestKey },
    });
  },
  handoff(id: string) {
    return apiRequest<OutpatientAiStatus>(`${patientPath(id)}/handoff`, { method: 'POST' });
  },
  history(session: string, signal?: AbortSignal) {
    return apiRequest<{ messages: DialogueMessage[] }>(`/api/dialog/${encodeURIComponent(session)}/history?limit=500`, { signal });
  },
  send(id: string, session: string, content: string, messageId: string) {
    return apiRequest('/api/dialog/message', { method: 'POST', body: {
      task_id: id, session_id: session, content, client_message_id: messageId,
    } });
  },
  staffStatus(id: string, signal?: AbortSignal) {
    return apiRequest<OutpatientAiStatus & { tools: { instance_id: number; candidates: Candidate[] }[] }>(
      `/api/tasks/${encodeURIComponent(id)}/outpatient-ai`, { signal },
    );
  },
};
