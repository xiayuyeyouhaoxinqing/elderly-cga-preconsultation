# B6 业务联调与 B9 门诊 AI 接口

## C6–C8 业务查询和操作记录

- C6 通过 `GET /api/tasks/{task_ref}/intervention-plans` 查询计划版本，支持任务 ID 或任务编号，按版本倒序。保存、提交和医生决定传所选版本的 `lock_version` 作为 `expected_version_no`。读取 `capabilities` 控制按钮，状态变化或版本冲突返回 409。B1 的目标、措施与转诊可通过 `problem_index` 关联问题。
- C7 通过 `GET /api/reassessments/options?source_task_id=` 查询排期基础，使用 `POST /api/reassessments` 独立建批，使用 `GET /api/reassessments/{id}/comparison` 查看结果差异。当前结果缺失时保留 `null`。
- C8 通过 `GET /api/report-archives` 查询索引，使用所选签署版本导出。导出失败后从原 `job_id` 重试，成功后读取受保护下载地址。
- 三类资源均支持 `GET /api/{intervention-plans|reassessments|export-jobs}/{id}/activity`，参数 `limit` 默认 30，最大 100。下一页将响应 `next_cursor` 传入 `cursor`。服务端先检查资源权限，越权返回 403。接口返回事件摘要，详细审计继续使用管理员的 `/api/audit-logs`。

合成响应中的 `data`

```json
{
  "items": [
    {
      "id": 208,
      "operation": "confirm",
      "result": "success",
      "operator_name": "合成医生",
      "operator_role": "doctor",
      "occurred_at": "2026-12-24T10:00:00Z"
    }
  ],
  "next_cursor": null
}
```

合成状态字段片段

```json
{
  "plan": {
    "id": 21,
    "version_no": 1,
    "lock_version": 3,
    "state": "pending_confirm",
    "capabilities": {"can_edit": false, "can_submit": false, "can_confirm": true, "can_create_revision": false}
  },
  "reassessment": {"id": 41, "collection_task_id": 62, "state": "scheduled"},
  "archive_export": {"job_id": 37, "state": "failed", "error_code": "ERR_EXPORT_003", "can_retry": true}
}
```

## 门诊 AI

使用 `outpatient_ai_enabled: true` 或 `APP_OUTPATIENT_AI_ENABLED=true` 启用。在现有 `agent_models` 中绑定 `dialog_agent`、`schedule_agent` 和 `extraction_agent`，API 与 Celery worker 使用同一配置。默认关闭。只向进行中的门诊本人提供入口，并沿用门诊问卷同意校验。会话绑定现有任务所选量表版本，只加载固定规则目录中允许患者自述的工具。

三个 Agent 的门诊作业分别投递至既有的 `dialog_queue`、`schedule_queue`、`extraction_queue`。模型使用量表问题、对话和必要的年龄、性别信息。

| 接口 | 作用 |
| --- | --- |
| `GET /api/patient/tasks/{task_ref}/outpatient-ai` | 查询入口、会话状态和最近 30 个 AI 作业状态。 |
| `POST /api/patient/tasks/{task_ref}/outpatient-ai/start` | 同一任务重复调用返回已有会话。 |
| `POST /api/dialog/message` | 患者发送回答。重复使用同一 `client_message_id` 不创建新消息或作业。 |
| `GET /api/dialog/{session_no}/history` | 查询原话及对话历史，患者受当前就诊约束，医护受任务权限约束。 |
| `GET /api/sse/dialog/{session_no}` | 订阅既有对话、字段更新及 Agent 错误事件。 |
| `POST /api/patient/tasks/{task_ref}/outpatient-ai/work/{id}/retry` | 传 `request_key`。当前轮可重试原作业，最多 3 次执行，同一个键重复调用只消耗一次。 |
| `POST /api/patient/tasks/{task_ref}/outpatient-ai/handoff` | 关闭 AI 会话并记录人工接管，请求进入责任护士的现有提醒和审计。 |
| `GET /api/tasks/{task_ref}/outpatient-ai` | 向授权医护返回候选 ID、题目、原话消息 ID、置信度和工具版本。 |
| `POST /api/tasks/{task_ref}/outpatient-ai/handoff` | 责任医护接管。 |

模型故障返回 `AI_MODEL_UNCONFIGURED` 或 `AI_WORK_FAILED`，派发故障返回 `AI_QUEUE_UNAVAILABLE`，作业长时间未完成后可按 `AI_WORK_TIMEOUT` 重试。传统问卷可继续填写。会话结束、就诊结束或已接管后再次请求执行返回 409。

核对后沿用 `POST /api/tasks/{task_ref}/standard-tools/{instance_id}`。仍传完整的 `answers`，可选 `ai_candidate_ids` 指定沿用原话证据的答案。服务端检查选项、任务、量表版本、候选值与消息归属，冲突时返回 409，缺失必填或不符合固定规则时返回 422。候选分值由现有固定规则计算，确认提交保留护士身份和核对过的消息证据。

```json
{
  "expected_version_hash": "1111111111111111111111111111111111111111111111111111111111111111",
  "expected_submission_id": null,
  "answers": {"q1": "s0"},
  "ai_candidate_ids": {"q1": 193},
  "ai_candidate_hashes": {"q1": "<候选返回的review_hash>"}
}
```

此请求片段仅演示核对字段。实际提交需补齐工具其余必填项。

### A7证据确认补充

并发核对补充：候选返回review_hash及review_sources，确认须发送`ai_candidate_hashes: {"q1": "<该候选的review_hash>"}`，与ai_candidate_ids题目一一对应。页面展示并固定同一快照，缺失/变化409，重新加载并人工核对后再试；不能保存前自动刷新摘要。普通手工采集不要求此字段。前后端需同步发布；已成功旧请求的重放仍保留。详见[并发核对记录](../review/AI候选并发核对保护.md)。

新确认请求除原有题目和值核对外，还检查会话的患者/就诊、未删除setup事件中的冻结版本及患者自述工具范围。
绑定缺失、版本不符、专业工具候选、删除/非患者/无非空文本或ASR转写的原话均409，且不追加正式提交。
专业工具不进入AI候选工具列表；职工不引用AI候选的正式手工采集保留原规则。成功旧请求的重放及历史结果不因此改写。
验收见[候选证据与固定计分](../review/B9候选证据与固定计分联合验收.md)。
