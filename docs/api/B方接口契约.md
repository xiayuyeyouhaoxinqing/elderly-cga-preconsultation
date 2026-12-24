# B 方接口契约（v0.2 草案）

- 修订日期：2026-12-24
- 基线：`dev` 5757421
- 性质：B7/B8 草案已按 [A 方执行契约](B7_B8与A方执行契约对齐.md) 修订，待评审复核与 C 方确认消费契约。§2–§4 的业务接口及 C6—C8 DTO 仍按原草案评审。
- 数据设计见 `docs/sql/B方新增数据设计.md`。

## 0. 通用约定

1. 响应统一 `{code, message, data}`；成功 `code="OK"`；失败 `code` 为稳定字符串错误码（见 §0.3），HTTP 状态码同步语义。分页首版用 `limit`（默认 50，最大 200）+ `cursor`（可选）。
2. 时间：ISO 8601 带时区（UTC）；日期：`YYYY-MM-DD`；ID 为整型；字段名 `snake_case`。缺省/未记录用 `null`，不用 `0` 或空字符串表示“缺失”。
3. 鉴权：沿用现有医护/患者会话 Cookie。**对象级权限由服务端校验**，前端只按能力字段展示按钮。
4. 并发与幂等：
   - 状态变更请求携带 `expected_version_no`（或报告 `expected_hash`），不匹配返回 `409 ERR_COMMON_003`。
   - 导出创建可带 `Idempotency-Key` 请求头；服务端按 `report:{revision_id}:{export_type}:{content_hash}` 生成幂等键，重复请求返回同一 `ExportJobDto`，不新建任务。
5. 审计：确认、发布、导出、重试、下载、文件上传/拒绝、路径变更均写 `operation_audit_log`；失败请求同样记录（`result_status=failure|denied`）。

### 0.1 权限能力（P0 新增）

在现有 `staff_permissions.ROLE_PERMISSIONS` 基础上新增能力并挂到角色（待评审确认，无权限默认拒绝）：

| 能力 | 含义 | 默认角色 |
| --- | --- | --- |
| `plans:read` | 查看干预计划 | nurse / assessor / doctor（限任务访问范围） |
| `plans:manage` | 新建/保存草稿、提交待确认、创建修订 | nurse / assessor（限任务负责范围） |
| `plans:confirm` | 医生确认/退回干预计划 | doctor |
| `reassessments:read` | 查看复评批次与对比 | nurse / assessor / doctor（限任务访问范围） |
| `reassessments:manage` | 创建/取消复评批次 | nurse / assessor |
| `field:record` | 录入/修订现场记录、上传现场证据 | nurse / assessor（限任务负责范围） |
| `reports:export` | 创建、重试、下载导出任务 | 任务负责护士或分派审核医生（叠加对象级校验） |
| `consent:write` | 维护/发布知情同意文书版本 | config_admin |
| `audit:read` | 查询操作审计日志 | config_admin |

> 患者端不授予以上能力；患者上传/下载仅能访问本人任务且按 B8 患者端授权规则执行。未知角色默认无权限。

### 0.2 既有能力沿用

`care:access`、`scales:read`、`scales:review`、`reports:sign`、`config:read`、`config:write` 语义不变。报告签署仍只走既有 `POST /api/report-versions/{id}/decision/sign`，B 方不新增签署路径。

### 0.3 P0 新增错误码（写入 `app/errors/codes.py`）

| 错误码 | HTTP | 含义 |
| --- | --- | --- |
| `ERR_FILE_001` | 404 | 文件不存在或不可读 |
| `ERR_FILE_002` | 422 | 文件类型不在允许范围 |
| `ERR_FILE_003` | 413 | 文件超过大小上限 |
| `ERR_FILE_004` | 403 | 无权访问该文件（匿名/跨任务/跨患者） |
| `ERR_EXPORT_001` | 404 | 导出任务不存在 |
| `ERR_EXPORT_002` | 409 | 报告未签署或快照不可导出 |
| `ERR_EXPORT_003` | 409 | 导出任务状态不允许当前操作 |
| `ERR_EXPORT_004` | 409 | 导出重试次数已用尽 |
| `ERR_PLAN_001` | 404 | 干预计划不存在 |
| `ERR_PLAN_002` | 409 | 干预计划状态或版本冲突 |
| `ERR_REASSESS_001` | 404 | 复评批次不存在 |
| `ERR_REASSESS_002` | 409 | 复评批次状态冲突 |
| `ERR_AUDIT_001` | 403 | 无权查询审计日志 |

## 1. B7 任务编排与 B8 现场记录契约（待 B/C 联合复核）

### 1.1 状态语义（与 `care_task.task_status` 分离）

- 既有 `care_task.task_status`（`pending` / `in_progress` / `pending_review` / `completed` / `cancelled`）继续服务现有页面与流程，不废弃。
- B7 新增任务进度字段 `progress_stage`（由路径/工具状态聚合计算，不覆盖 `task_status`）：

| 值 | 含义 | 判定 |
| --- | --- | --- |
| `collecting` | 采集中 | 仍有适用的工具处于未开始/采集中/草稿 |
| `pending_onsite` | 待现场 | 无采集中项，但仍有适用工具需现场完成（专业测试/设备测量）；**不得计为已完成** |
| `pending_review` | 待复核 | 无采集/待现场项，存在待医护复核或待确认结果 |
| `completed` | 路径已结束 | 无待定适用性及未满足的路径要求，各工具已完成采集与所需复核，或其例外已按规则满足该项终止条件 |

- 工具分别返回适用性 `applicability`、采集流程 `collection_state`、实际结果 `collection_result` 和例外处置 `disposition`。无例外时 `disposition=null`。人工覆盖通过 `override_reason` 及关联审计表达。
- 服务端按 `collecting → pending_onsite → pending_review → completed` 的优先级聚合未结束的路径要求。适用性待定且尚未进入现场或复核的项归入 `collecting`。只有匹配当前路径终止规则的合法例外才能结束对应待办；工具保留原采集流程、真实结果及例外，人工复核和报告签署各自按原流程确认。
- 结果沿用 A 方 `ToolResult`，其中预留的内层 `disposition` 保持 `null`，例外读外层字段。以显式空值和 `result_kind` 判断结果：有效得分 `0` 原样返回，未采集可返回 `collection_result=null`，已有非评分结果或 B.18 只完成初筛且未触发终筛时保留结果对象及 `total_score=null`。B.18 未触发以四项原始筛查布尔值全为 `false` 为依据，表示终筛未触发。
- 路径绑定 `path_version`（规则内容哈希）和 `rule_snapshot`（适用/互选条件快照）。人工改选记录非空 `override_reason`、操作员、带时区时间和变更前后的路径引用，保留历史版本。

### 1.2 面向 A/C 的 DTO 草案

```
TaskProgressDto {
  task_id: int
  task_no: str
  progress_stage: "collecting" | "pending_onsite" | "pending_review" | "completed"
  path_version: str | null            // A 规则内容哈希
  screening_completed: bool
  tools: [ToolProgressItemDto]
  updated_at: datetime
}
ToolProgressItemDto {
  tool_code: str                      // 如 cga_b03 / B.3
  tool_name: str
  applicability: "pending_rule" | "applicable" | "not_applicable"
  collection_state: "pending" | "in_progress" | "pending_onsite" | "pending_review" | "completed"
  collection_result: ToolResult | null
  disposition: DispositionDecision | null
  override_reason: str | null
  requires_onsite: bool
  updated_by: str | null
  updated_at: datetime | null
}
```

`ToolResult`、`DispositionDecision` 与 `EvidenceRef` 复用 [工具执行与现场采集契约](工具执行与现场采集契约.md) 和 [现有 Schema](../../backend/app/schemas/tool_execution.py)。例外处置与证据按以下规则返回和校验。

- `refused`、`cannot_complete`、`not_applicable` 均要求与 A 方原因字典匹配的 `reason_code`、去除首尾空白后非空的 `reason_text`、`operator`（职工 ID、工号、姓名快照）和带时区的 `decided_at`。
- `evidence_refs` 为 `[{kind, id}]`，其中 `id` 为对应记录的正整数 ID，`kind` 为 `screening_record`、`field_record`、`assessment_answer`、`assessment_submission` 或 `protected_file`。`not_applicable` 另要求非空 `rule_ref` 和至少一条证据。`alternative_selected` 要求合法的 `alternative_tool_code`，允许互选的工具组为 B.6/B.7、B.14/B.15、B.18/B.19。

B8 现场记录（通用信封固定，专业字段由 A 定义后填入 `payload`，P1 再细化 JSON Schema）：

```
FieldRecordDto {
  id: int
  task_id: int
  tool_code: str
  record_no: str
  version_no: int
  state: "draft" | "submitted" | "confirmed" | "returned"
  payload: object                     // 原始测量/重复测量/证据/限制，字段由 A 提供
  restrictions: [str]                 // 数据限制/不能完成说明
  operator: { staff_id: int, staff_no: str, staff_name: str }
  recorded_at: datetime
  evidence_refs: [EvidenceRef]        // 类型化证据关联
  evidence_files: [ProtectedFileDto]  // 已授权文件的展示摘要
  content_hash: str                   // payload + 证据引用的 SHA-256
  capabilities: { can_edit: bool, can_submit: bool, can_confirm: bool }
}
ProtectedFileDto {
  id: int; file_no: str; original_name: str; media_type: str
  byte_size: int; sha256: str; category: str; created_at: datetime
}
```

- 现场记录只追加版本；修订生成 `version_no+1` 并保留旧版本，不修改已提交/已确认版本。
- `evidence_refs` 保存证据关联，`evidence_files` 仅展示已授权的文件。版本哈希绑定该版本的实际记录内容和证据引用。
- `payload` 内的原始测量、重复测量、单位、测量时间、操作者、限制字段以 A 的字段表为准；A 未确认前不得由前端或服务端自行补造判定/分值。
- 上传约束（P0 配置）：单文件默认 ≤ 20 MiB（可配置）；类型白名单默认 `image/jpeg`、`image/png`、`application/pdf`、`text/plain`；超限/空文件/类型不符拒绝。最终允许列表待 A/C 确认。

### 1.3 接口草案（P1 实现）

- `GET /api/tasks/{task_ref}/progress` → `ApiResponse<TaskProgressDto>`；权限：任务可访问医护；患者仅本人任务且只返回患者可见字段（待 A 确认可见性）。
- `GET /api/tasks/{task_ref}/field-records?tool_code=` → 列表；权限 `field:record` 或任务只读权限。
- `POST /api/tasks/{task_ref}/field-records` → 创建草稿/提交；权限 `field:record`，写审计。
- `PUT /api/field-records/{id}` → 修订草稿/退回版本（带 `expected_version_no`），写审计。
- `POST /api/field-records/{id}/submit`、`POST /api/field-records/{id}/decision/{confirm|return}`（医生确认/退回，待 A 确认）。
- `POST /api/files`（multipart，`category`、`task_id`、`Idempotency-Key` 可选）→ `ProtectedFileDto`；`GET /api/files/{file_no}/download` → 文件流；越权/匿名返回 `ERR_FILE_004`，写审计。

拟议写入由路由定位任务或已有记录，再按任务绑定路径核对工具。请求提供业务输入和类型化证据引用，处置提交还需匹配的原因字段及该处置所需的规则和互选字段。操作员快照和带时区时间由服务端基于登录职工和服务端时钟生成，结果与进度由服务端读取或计算。写入前核验证据存在性、任务/患者/就诊归属、对象权限和实际版本，互选与规则引用按该任务绑定路径核对。越权、错版本或规则不符的请求拒绝写入。响应按 §1.2 返回相应 DTO。

> 说明：接口路径为草案，P1 实施时若涉及 `tasks.py` 共享文件，按小增量合入，避免与 A 同时重写。

## 2. B1 干预计划契约（给 C6）

```
InterventionPlanDto {
  id: int                         // 计划版本 ID
  plan_id: int
  plan_no: str
  version_no: int
  previous_version_id: int | null
  task_id: int
  task_no: str
  patient_id: int
  patient_name: str
  state: "draft" | "pending_confirm" | "confirmed" | "returned"
  problems: [{ description: str, source_type: str, source_ref: str | null }]
  goals: [{ description: str, target_value: str | null, due_date: date | null }]
  measures: [{ description: str, responsible_role: str, responsible_name: str | null, frequency: str | null, due_date: date | null }]
  referrals: [{ department: str, reason: str, appointment_date: date | null }]
  reassessment_date: date | null
  revision_reason: str | null
  submitted_by: StaffRefDto | null
  submitted_at: datetime | null
  confirmed_by: StaffRefDto | null
  confirmed_at: datetime | null
  decision_note: str | null
  created_by: StaffRefDto
  created_at: datetime
  updated_at: datetime
  capabilities: { can_edit: bool, can_submit: bool, can_confirm: bool, can_create_revision: bool }
}
StaffRefDto { staff_id: int, staff_no: str, staff_name: str }
```

- 状态机：`draft → pending_confirm → confirmed`；`pending_confirm → returned`（医生退回并填写意见）；`returned → pending_confirm`（修改后重新提交）；`draft/returned → draft`（保存）。已确认版本不可编辑；修改须调用“创建修订”生成新草稿版本（`version_no+1`，`previous_version_id` 指向旧版），旧版保留。
- 确认只允许医生（`plans:confirm`），记录医生身份、工号、时间；重复确认同一版本返回已确认结果（幂等），版本不一致返回 `409 ERR_PLAN_002`。
- 字段校验：`problems` 至少一项；每条 `measures` 必须有 `description` 与 `responsible_role`/`responsible_name` 至少一项；日期为合法 ISO 日期；超长截断/拒绝由 Pydantic 约束（建议 description ≤ 2000 字）。

接口草案：

- `GET /api/intervention-plans?task_id=&state=` → 列表摘要（同 DTO 精简）。
- `POST /api/tasks/{task_ref}/intervention-plans` → 创建草稿（`plans:manage`，任务负责范围）。
- `GET /api/intervention-plans/{id}` → 详情（`plans:read`）。
- `PUT /api/intervention-plans/{id}` → 更新 `draft|returned` 版本（带 `expected_version_no`）。
- `POST /api/intervention-plans/{id}/submit` → `draft|returned → pending_confirm`。
- `POST /api/intervention-plans/{id}/decision/{confirm|return}` → 医生确认/退回（`plans:confirm`），body `{ expected_version_no, note }`。
- `POST /api/intervention-plans/{id}/revisions` → 从 `confirmed` 创建新草稿，body `{ revision_reason }`。
- `GET /api/intervention-plans/{plan_id}/revisions` → 所有版本摘要（保留修订记录）。

## 3. B2 复评契约（给 C7）

```
ReassessmentOptionDto { tool_code: str, tool_name: str, scale_version_code: str | null, has_history: bool }
ReassessmentOptionsDto { source_task_id: int, source_plan_version_id: int | null, scheduled_date_min: date, tools: [ReassessmentOptionDto] }

ReassessmentBatchSummaryDto {
  id: int; batch_no: str
  patient_id: int; patient_name: str
  source_task_id: int; source_task_no: str
  source_plan_version_id: int | null
  scheduled_date: date
  state: "scheduled" | "in_progress" | "completed" | "cancelled"
  tool_count: int; completed_count: int
  created_by: StaffRefDto; created_at: datetime
}
ReassessmentBatchDetailDto extends Summary {
  tools: [{
    tool_code: str; tool_name: str
    state: "pending" | "collected" | "not_applicable"
    previous_result: HistoricalResultDto | null
    current_result: HistoricalResultDto | null
  }]
  capabilities: { can_cancel: bool, can_collect: bool }
}
HistoricalResultDto {
  submission_id: int; assessment_instance_id: int
  assessed_at: datetime
  scale_version_code: str | null; scale_version_hash: str | null
  result: object                     // 沿用 A 的结果契约，不重算
  missing_fields: [str]
}
ReassessmentComparisonDto {
  batch_id: int
  items: [{
    tool_code: str; tool_name: str
    previous: HistoricalResultDto | null
    current: HistoricalResultDto | null
    score_change: number | null      // A 结果含可比较数值时返回
    level_change: { from: str | null, to: str | null } | null
    version_diff: object | null      // 量表版本/规则版本差异；无差异为 null
    missing_fields: [str]
  }]
}
```

- 复评批次独立存在，关联原就诊、原任务/评估与计划版本；**不覆盖**原任务、原提交和原报告。新采集生成新的评估实例/提交并关联 `batch_id`。
- 历史结果与版本差异由服务端返回；缺失值显示为 `null`/`missing_fields`，不当作 0 分或正常。
- 接口草案：
  - `GET /api/reassessments/options?source_task_id=` → `ReassessmentOptionsDto`（可选工具范围由服务端/A 规则决定）。
  - `POST /api/reassessments` body `{ source_task_id, source_plan_version_id?, scheduled_date, tool_codes: [str] }` → 创建批次（`reassessments:manage`），写审计。
  - `GET /api/reassessments?patient_id=&state=` → 列表。
  - `GET /api/reassessments/{id}` → 详情。
  - `GET /api/reassessments/{id}/comparison` → 对比结果。
  - `POST /api/reassessments/{id}/cancel` → 取消未开始批次（`scheduled` 才允许，否则 `ERR_REASSESS_002`）。

## 4. B3 报告聚合与 B4 导出归档契约（给 C8）

### 4.1 B3 报告聚合边界

- 继续使用 `assessment_report_revision` 与现有草稿/送审/退回/签署接口；B3 只扩展聚合来源（预问诊、工具结果、现场记录、限制、已确认干预计划），**不重算分值、不修改签署接口权限与重试语义**。
- 新版本 `report_snapshot.report` 追加字段（旧快照缺省为 `null`，不回填、不重算）：
  - `intervention_plan`: `{ plan_version_id, plan_no, version_no, confirmed_by, confirmed_at, problems, goals, measures, referrals, reassessment_date } | null`
  - `tool_results`: 按工具汇总的采集/现场结果与限制（字段随 A 结果契约确认）
  - `data_sources`: 列出本次聚合采用的提交/记录版本与哈希
- 结果契约以 A 确认的 `ScaleResultSnapshot` 为准；A 未确认前本契约只定义容器字段，不定义医学判断字段。

### 4.2 归档列表与导出接口

```
ReportArchiveItemDto {
  report_no: str
  task_id: int; task_no: str
  patient_id: int; patient_name: str
  latest_revision_id: int; latest_version_no: int; latest_state: "draft"|"pending_review"|"returned"|"signed"
  signed_revision_id: int | null; signed_version_no: int | null; signed_at: datetime | null
  export: {
    job_id: int | null
    state: "none" | "pending" | "running" | "succeeded" | "failed"
    error_code: str | null
    can_retry: bool
  }
  capabilities: { can_view_history: bool, can_download_word: bool, can_export_pdf: bool }
  updated_at: datetime
}
ExportJobDto {
  id: int; job_no: str
  report_revision_id: int; task_id: int
  export_type: "pdf"
  state: "pending" | "running" | "succeeded" | "failed"
  attempt_count: int; max_attempts: int
  error_code: str | null; error_message: str | null
  requested_by_staff_id: int
  created_at: datetime; started_at: datetime | null; finished_at: datetime | null
  file: { file_no: str, original_name: str, media_type: str, byte_size: int, sha256: str } | null
  capabilities: { can_download: bool, can_retry: bool }
}
```

- 归档列表：`GET /api/report-archives?keyword=&patient_id=&state=`；`keyword` 匹配患者姓名或报告号（`report_no`）或任务号；默认只返回已签署版本（`state=signed`），`state=all` 可查全部（按现有权限过滤任务范围）。
- 时间线/版本：沿用 `GET /api/report-versions/task/{task_ref}` 与 `GET /api/report-versions/{revision_id}`（B3 响应只追加 `capabilities` 与导出摘要字段）。
- 导出：
  - `GET /api/report-versions/{revision_id}/exports/latest` → 最近一次 `ExportJobDto | null`。
  - `POST /api/report-versions/{revision_id}/exports` body `{ export_type: "pdf" }`，可选头 `Idempotency-Key`；仅 `state=signed` 可创建，否则 `409 ERR_EXPORT_002`；重复请求返回同一任务；权限 `reports:export` + 对象级校验；写审计。
  - `GET /api/export-jobs/{job_id}` → 进度/结果；仅任务相关医护可读。
  - `POST /api/export-jobs/{job_id}/retry` → 仅 `failed` 且 `attempt_count < max_attempts`，否则 `ERR_EXPORT_003/004`；复用同一任务（`attempt_count` 在下次领取时递增）。
  - `GET /api/export-jobs/{job_id}/download` → `application/pdf`，`Content-Disposition: attachment`，`Cache-Control: private, no-store`；失败/未完成/越权分别返回错误。
- 既有 `GET /api/report-versions/{revision_id}/word` 与浏览器打印 PDF 保留不变；服务端 PDF 内容必须与已签快照一致（中文字体、分页、长文本、表格、签署信息），由 B4 验证。

## 5. B5 机构文书契约（给配置管理员/后续前端）

```
ConsentDocumentConfigDto {
  id: int; consent_code: str; consent_name: str; consent_type: str; status: str
  versions: [ConsentVersionConfigDto]
}
ConsentVersionConfigDto {
  id: int; version_code: str; publish_status: "draft" | "published" | "retired"
  clinical_status: "pending_clinical" | "confirmed"   // 合成测试文书为 pending_clinical
  effective_time: datetime | null; expire_time: datetime | null
  full_text: str; content_hash: str
  clauses: [{ clause_code: str, clause_title: str, original_content: str, patient_content: str,
              confirmation_required: bool, teachback_required: bool, sort_no: int }]
  source_file: ProtectedFileDto | null
  created_at: datetime; updated_at: datetime
}
```

- 接口（`consent:write` 为 config_admin；患者/医护读取沿用现有患者端与同意接口，不新增公开读取）：
  - `GET /api/consent-documents`、`POST /api/consent-documents`
  - `GET /api/consent-documents/{id}`
  - `POST /api/consent-documents/{id}/versions`（新建草稿版本，可带 `source_file_id`）
  - `PUT /api/consent-documents/{id}/versions/{version_id}`（仅 `draft` 可改）
  - `POST /api/consent-documents/{id}/versions/{version_id}/publish`（body `{ clinical_status, note }`；发布后新任务绑定该版本，旧已发布版本标记 `retired` 并设置 `expire_time`，历史任务与原 `consent_record` 保留原版本）
- 不改变既有 `bind_outpatient_consent` 绑定规则、患者同意/拒绝接口和状态语义；无正式文书时配置 `outpatient_consent_document_code` 为空则按现有逻辑跳过绑定，合成文书用于测试并明确标注“合成测试文书，临床待配置”。

## 6. B6 状态与审计查询契约

- `GET /api/audit-logs?target_type=&target_id=&operator_role=&operation_type=&result_status=&start_time=&end_time=&cursor=&limit=` → 审计列表（`audit:read`，仅 config_admin）；只读，不提供写/改/删接口。
- 状态查询：任务进度用 `GET /api/tasks/{task_ref}/progress`（§1.3）；计划/复评/导出状态分别见 §2/§3/§4；不复用单一 `completed` 字段覆盖全部环节。
- 业务状态字段独立：任务进度、报告版本状态、干预计划状态、复评批次状态、导出任务状态互不替代。

## 7. 合成样例

见 `docs/api/samples/`：

- `b-task-progress-synthetic.json`（有效 0 分待复核、未采集、初筛未触发终筛、非评分结果、拒绝、不能完成及含混合类型证据的不适用）
- `b-intervention-plan-synthetic.json`
- `b-reassessment-compare-synthetic.json`
- `b-report-export-synthetic.json`
- `b-error-samples-synthetic.json`

样例均为合成数据，姓名、编号、工号均为虚构，不含真实患者信息。

## 8. 待确认清单

| 编号 | 对象 | 待确认内容 |
| --- | --- | --- |
| Q1 | A / C | 复核 B7/B8 修订及 C 方消费 DTO 和样例，补充确认现场记录 `payload` 的专业字段和患者可见范围 |
| Q2 | A | `ScaleResultSnapshot`/结果契约字段、`version_diff` 返回形态、报告聚合 `tool_results` 结构 |
| Q3 | A | 文件类型白名单与大小上限（默认 20 MiB / jpeg,png,pdf,txt）是否满足现场证据与文书源文件 |
| Q4 | C | B1/B2/B3/B4/B6 DTO 字段命名、接口路径与 C6—C8 页面所需字段/能力字段是否齐全 |
| Q5 | 负责人 | 新增能力映射到角色是否符合权限制度；审计查询是否仅限 config_admin |
| Q6 | 负责人 | 正式知情同意文书、临床确认责任人与发布流程；当前仅合成文书验证工程流程 |
