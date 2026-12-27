# P1 医护评估工作流

接口复用评估任务及现有量表结果、原因字典和类型化证据。所有接口使用职工会话并校验任务归属。护士和评估员可录入，分派审核医生可复核处置和确认现场记录。现阶段患者交互继续使用既有采集入口。

| 方法与路径 | 用途 |
| --- | --- |
| `GET /api/tasks/{task_ref}/progress` | 查看独立的任务进度、工具采集状态、真实结果和例外。响应包含 `version_no`、`path_version` 和 `screening_answers`。 |
| `PUT /api/tasks/{task_ref}/screening` | 保存整份筛查答案和本次互选，追加路径版本。 |
| `PUT /api/tasks/{task_ref}/tools/{tool_code}/disposition` | 追加拒绝、不能完成或审核医生的人工不适用处置。非医生记录的例外仍待复核。 |
| `GET /api/tasks/{task_ref}/field-records` | 查看各记录的最新版本，可按 `tool_code` 过滤。 |
| `POST /api/tasks/{task_ref}/field-records` | 创建现场草稿，附带 `tool_code`。 |
| `PUT /api/field-records/{record_id}` | 修订草稿或退回版本。 |
| `POST /api/field-records/{record_id}/submit` | 提交待核验的现场记录。 |
| `POST /api/field-records/{record_id}/decision/{decision}` | 审核医生选择 `confirm` 或 `return`，附非空 `note`。 |
| `GET /api/field-records/{record_id}/history` | 查看同一记录的历史版本与具体证据。 |
| `POST /api/files` 与 `GET /api/files/{file_no}/download` | 上传或下载同任务现场附件。上传采用 multipart，字段为 `task_id`、`file` 和可省略的 `category=field_evidence`。上传重试复用 `Idempotency-Key`。 |

`task_ref` 接受任务主键或业务编号。`record_id` 为同一现场记录的任意所属版本 ID，修订和提交基于最新版本判断状态。JSON 写入传 `expected_version_no` 和 `request_key`，首次创建时版本号传 `0`。重试沿用同一请求键和内容；同键异参或过期版本返回 `409`。进度响应的采集结果随原业务采集更新。

筛查的 `answers` 使用布尔值，缺少键表示尚未掌握，`false` 表示实际记录的未触发。可用键见 `app.schemas.assessment_workflow.ScreeningName`。听力及营养互选以 `hearing_choice`、`nutrition_choice` 传 `{tool_code, reason_text}`，疼痛分支使用已保存的持续疼痛与自评能力。互选工具均须在任务中绑定。新筛查版本会重新评估路径，旧决定保留在原版本。

人工不适用由已分派的审核医生提交 `manual_not_applicable`、证据和 `rule_ref`，规则引用格式为 `${path_version}:manual:${tool_code}`。自动不适用和互选保存原筛查版本作为证据。所有例外保留空缺或已有真实采集值以及操作员和时间。

现场记录的 `payload.raw_values` 以执行契约的题目编码为键；`payload.repeated_measurements` 保存 `{question_code, value, measured_at?}`。缺少部分测量时可随 `restrictions` 提交实际限制。附件传 `evidence_refs:[{kind:"protected_file",id}]`，展示摘要从授权对象生成。现场确认保留原始测量证据，正式结果继续使用量表提交及复核。

直接附件引用除归属校验外还检查实际文件长度与已有摘要：丢失不可读返回404，内容与上传记录不一致返回409；
新关联、修改、提交和确认不会接受失效源。下载及原上传键重放也做相同检查，不静默覆盖历史文件。
退回操作只保留已有引用、不接受新证据，仍可带非空说明退回失效资料；录入者应新建上传取得新附件ID，再修订、提交及核验。
历史记录和已保存报告不会因文件后续失效而被重写，历史附件能否读取仍以实际文件状态为准。

任务页的「初筛与现场记录」入口对接本契约。进度同时返回 `hearing_choice` 和 `nutrition_choice`，用于重新进入页面时恢复前次互选与依据。

标准工具职工采集的`POST /api/tasks/{task_ref}/standard-tools/{instance_id}`与现场记录入口
使用同一当前路径限制：明确不适用或医生已批准结束的工具不能追加新采集，返回409。
已有结果与来源不删除，相同内容旧请求的幂等重放不新增记录；无路径的旧任务保持原采集方式。
该规则不将待复核例外直接当作完成，也不新增专业资质模型。

患者普通问卷的草稿/提交同样受当前路径限制：请求包含受限题目的答案或来源时整份返回409，
不能悄悄丢弃其中部分内容。未提交受限工具不参与患者必填，也不新建空提交。
问卷题目DTO新增`collection_blocked:boolean`和`collection_block_reason:string|null`，默认false/null，
前端映射为collectionBlocked/collectionBlockReason，用于当前填写范围；完整历史题目、答案和分数仍可查询。
无路径旧任务照常采集；最新路径恢复适用后可再次填写。不据此自动完成整个评估任务或生成0分。

现有报告在 `workflow_findings` 中列出当前工具例外与已提交或已确认的现场限制。每条包含工具、来源、参考记录 ID、版本号、状态和备注。生成报告版本时与量表结果一并冻结；审核后现场数据变化需要重新生成版本。已签署版本和 Word 都读取已保存快照。
