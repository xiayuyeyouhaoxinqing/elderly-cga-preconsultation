# API接口文档

## 任务8：已发布量表只读预览

`GET /api/scales/{scale_id}/preview?version_code={version_code}` 使用职工 HttpOnly 会话。
`version_code` 必填，长度1至64；与列表所选版本保持一致。只有当前生效且已发布、未删除的版本可查，
草稿、过期、未来生效、已删除或已被替代的版本统一返回404，未登录返回401。

响应沿用 `ApiResponse`，`data` 包含量表基本信息、`version_id`、`version_code`、
`question_count`（非派生条目数）及 `sections`。分组内的 `questions` 按配置顺序展示，
每项包含文字、题型、必填/派生标记、单位和 `options[].label`。预览没有填写或写入操作。
页面路径为 `/nurse/scales/[scaleId]/[versionCode]`，版本失效后返回列表重新选择。

## 基本信息

- **Base URL**: `http://localhost:8000`
- **API版本**: `v1`
- **认证方式**: JWT Bearer Token
- **内容类型**: `application/json`
- **字符编码**: `UTF-8`

---

## 通用响应格式

### 成功响应
```json
{
  "code": 200,
  "message": "success",
  "data": { ... }
}
```

### 错误响应
```json
{
  "code": 400,
  "message": "错误描述",
  "detail": "详细错误信息（可选）"
}
```

### HTTP状态码
- `200` - 请求成功
- `201` - 创建成功
- `400` - 请求参数错误
- `401` - 未授权
- `403` - 禁止访问
- `404` - 资源不存在
- `500` - 服务器内部错误

---

## 1. 评估任务管理

### 1.1 创建评估任务

**接口**: `POST /api/tasks`

**描述**: 医护端为患者创建评估任务，支持传统问卷和AI对话两种方式

**请求头**:
```
Authorization: Bearer {token}
Content-Type: application/json
```

**请求体**:
```json
{
  "patient_id": 1001,
  "nurse_id": 2001,
  "department_id": 301,
  "form_ids": ["pain_scale", "fall_risk", "nutrition_assessment"],
  "task_type": "ai_dialog"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| patient_id | integer | 是 | 患者ID |
| nurse_id | integer | 是 | 创建任务的护士ID |
| department_id | integer | 是 | 科室ID |
| form_ids | array[string] | 是 | 量表ID列表，至少包含一个 |
| task_type | string | 是 | 任务类型：`questionnaire`(传统问卷) 或 `ai_dialog`(AI对话) |

**成功响应** (201):
```json
{
  "code": 201,
  "message": "任务创建成功",
  "data": {
    "task_id": 100001,
    "task_no": "TASK-20260816-A1B2C3",
    "session_id": "sess_1a2b3c4d5e6f",
    "status": "pending",
    "created_at": "2026-08-16T10:30:00Z"
  }
}
```

**错误响应**:
```json
{
  "code": 400,
  "message": "参数错误",
  "detail": "form_ids不能为空"
}
```

---

### 1.2 获取任务详情

**接口**: `GET /api/tasks/{task_id}`

**描述**: 获取指定评估任务的详细信息

**路径参数**:
- `task_id` (integer) - 任务ID

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "task_id": 100001,
    "task_no": "TASK-20260816-A1B2C3",
    "patient_id": 1001,
    "patient_name": "张三",
    "nurse_id": 2001,
    "nurse_name": "李护士",
    "department_id": 301,
    "department_name": "心内科",
    "form_ids": ["pain_scale", "fall_risk"],
    "task_type": "ai_dialog",
    "status": "in_progress",
    "created_at": "2026-08-16T10:30:00Z",
    "started_at": "2026-08-16T10:35:00Z",
    "completed_at": null,
    "session_id": "sess_1a2b3c4d5e6f"
  }
}
```

AI 对话任务创建后会先进入后台准备流程。医护端通过任务详情中的 `preparation` 查看
`schedule_prepare`、`dialog_preheat`、`dialog_opening` 三阶段及量表问题、首问输出；
只有首问落库后任务才会出现在患者端任务列表。准备失败时可调用：

**接口**: `POST /api/tasks/{task_id}/preparation/retry`

该接口只允许责任护士重试 `preparation.status=failed` 的原任务，不会重复创建任务。

### 门诊评估电子确认

`GET /api/tasks/{task_ref}/assessment-consent` 返回本次任务已绑定的文书原文、版本、记录 ID 和决定状态。当前就诊的患者本人可使用 `PUT` 向同一路径提交 `record_id`、`version` 和 `decision`（`agree` 或 `decline`）。

重复提交同一个决定返回原结果。版本或决定冲突返回 409。未同意时，患者的问卷读取、保存草稿及提交均返回 403，责任职工也无法确认复核。任务详情中的 `assessment_consent_status` 表示待确认、同意或拒绝。

### 门诊评估协助授权

本人同意门诊评估后，可通过 `PUT /api/tasks/{task_ref}/assistance-authorization` 登记协助人：
请求体包含 `helper_name`、`helper_relation`、可选 `helper_phone`、`scope` 列表，以及必须为
`true` 的 `confirmed_by_patient`。关系只接受配偶、子女、父母、兄弟姐妹、其他亲属和照护者；
`scope` 仅接受 `history`、`medication`、`care_need`、`adl`、`iadl`、`environment`、`sensory`、
`continence`、`sleep`、`nutrition`、`pain_self`。

认知、谵妄与现场操作项目不在可协助范围内，服务端直接返回 422，不依赖前端隐藏。联系方式只保存
末四位掩码。同一就诊已有生效授权时，再次 `PUT` 会先撤销旧记录再登记新记录，历史不覆盖。

`GET` 同一路径由患者本人或该任务责任护士读取，返回 `status`（`none`/`active`/`revoked`）、
协助人、范围以及 `scope_options`、`relation_options`、`non_assistable` 说明。
`POST /api/tasks/{task_ref}/assistance-authorization/revoke` 由患者本人或责任护士撤销，可带
`reason`；没有生效授权时返回 409。门诊结束后患者授权写入返回 401。

任务详情中的 `assistance_authorization_status`、`assistance_helper_name`、`assistance_scope`
供职工核对当前协助情况。本次变更只登记授权与来源边界，协助人代为作答的提交来源仍按
`assessment_submission.submitter_type` 后续接入。

### 预问诊信息

`GET /api/tasks/{task_ref}/preconsultation` 读取最新快照及历史版本，允许本次就诊患者或责任职工访问。
`PUT` 到同一路径保存草稿或提交患者自述。请求含 `expected_revision`、`request_id`、
`action=draft|submit`、`content` 和 `sources`。字段包括 `chief_complaint`、
`current_illness`、`medical_history`、`allergies`、`medications`、`care_support`。
每项最多 4000 字，仅发送本次修改的字段，未修改内容及来源继承。提交时主诉必填。

`sources` 按同名字段指定 `patient` 或 `assistance`，服务端核对协助授权并生成来源证据。
病史使用 history 范围，用药和过敏使用 medication，照护使用 care_need。
患者采集沿用本次任务的知情同意控制。关闭就诊后患者不能访问旧记录。

`POST /api/tasks/{task_ref}/preconsultation/review` 由责任职工提交
`expected_revision`、`request_id`、`action=confirm|return` 和 `note`。
退回说明必填，职工核验不修改患者原始自述。所有写入追加版本，过期版本返回 409，
同请求编号及内容可安全重试，同编号不同内容返回 409。

### 1.3 传统问卷评估

传统问卷任务创建后直接对患者可见，不创建 AI 交互会话，也不经过首问准备流程。
量表题目和选项始终来自任务创建时绑定的量表版本快照，患者端不能自行切换量表或
修改评分规则。问卷提交使用 `patient_self` 提交版本，护士复核继续复用
`/api/tasks/{task_ref}/review`。

#### 查询问卷

**接口**: `GET /api/tasks/{task_ref}/questionnaire`

**身份**: 患者本人或该任务责任护士。

返回题目分组、题型、必填/派生标记、校验规则、选项标签与值、患者当前草稿或最新
提交、规则计分和风险解释。`selected_options` 中的编码仅用于提交和审计，页面应优先
展示 `selected_option_labels`、`selected_option_values` 或 `display_value`。
患者和当前责任医护查询时仅在补录阶段收到 `status=returned` 及 `return_reason`。
历史退回未填写独立原因时，该字段为 `null`。职工内部问诊摘要不会通过问卷响应返回。

#### 保存草稿

**接口**: `PUT /api/tasks/{task_ref}/questionnaire/draft`

**身份**: 当前患者会话。

```json
{
  "task_id": "TASK-20260816-A1B2C3",
  "answers": {
    "fall_history": "history_yes",
    "10028": false
  }
}
```

`answers` 的键支持题目编码或题目数字 ID；单选使用选项编码，多选使用编码数组，
数字/日期/布尔/文本分别使用对应 JSON 类型。重复保存会更新同一份可编辑草稿；把
已有题目值传为空字符串、`null` 或空数组会清除该题及其选项快照。
退回后首次保存或提交会用原患者提交的结构化答案和选项建立新的患者版本，再应用本次编辑。

#### 正式提交

**接口**: `POST /api/tasks/{task_ref}/questionnaire/submit`

**身份**: 当前患者会话。

请求体与草稿保存相同。后端在事务内重新校验所有必填且非派生题，缺题或题型、选项、
数值/日期范围不合法时拒绝提交；成功后保存分数和风险结果，任务进入
`pending_review`，患者端变为只读。重复提交直接返回当前已提交结果，不产生新的患者
提交版本。

#### 职工复核与退回

**接口** `POST /api/tasks/{task_ref}/review`

责任医护可复核处于待复核状态的传统问卷。退回时提交 `status=returned` 和
`return_reason`，原因去除首尾空白后必须非空，最多 1000 字。内部摘要另传
`supplementary_inquiry`。前端以查询问卷返回的 `submission_id` 填入
`expected_submission_id`，如患者已重新提交，服务端返回 409，职工需刷新后再操作。
退回、草稿及再次提交分别保留复核记录、原提交与新患者提交。

护士复核状态为 `returned` 时，任务回到 `in_progress`，患者可以继续填写；再次提交
会创建新的 `patient_self` 版本，历史提交仍保留用于审计。护士最终 `confirmed` 后任务
进入 `completed`，问卷状态变为 `confirmed`。

#### 代答来源

草稿与提交请求体都可带可选的 `answer_sources`，逐题标记 `self` 或 `assistance`：

```json
{
  "task_id": "T30",
  "answers": { "sleep": "难入睡" },
  "answer_sources": { "sleep": "assistance" }
}
```

未列出的题目按本人作答处理。标记为 `assistance` 的题目必须满足三个条件，否则整单
拒绝、不做静默降级：本次就诊存在生效中的协助授权（否则 403）、门诊未结束（否则 401）、
题目在授权范围内且不是认知/谵妄/现场测量类项目（否则 422 并列出题目名称）。

代答成功时 `assessment_answer.value_source` 写 `assistance_input`，
`assessment_submission.submitter_type` 写 `patient_assisted` 并记录
`assistance_authorization_id`。查询问卷时，`answers[].value_source`、
`submitter_type` 以及 `assistance`（`status`/`helper_name`/`scope`）用于页面展示来源，
`questions[].assist_allowed` 表示该题在当前授权下能否代答，前端据此置灰。

#### 门诊评估报告

**接口**: `GET /api/tasks/{task_ref}/assessment-report`

**身份**: 责任护士（非本人任务 403）。

返回一份只读报告快照：抬头（患者与科室床号取自评估实例快照）、协助授权摘要
（`scope` 与中文 `scope_labels`）、分表逐题结果（`value_source_label` 直接给出
“本人作答 / 协助人代答 / 护士确认 / AI 抽取”）、来源统计与代答占比，以及
“不可代答项”核对清单。

代答占比 = 协助人代答 ÷（本人作答 + 协助人代答），分母只统计患者端来源；分母为 0
时 `assistance_ratio` 为 `null`，打印页显示“—”。`collection_mode` 不是
`traditional_form` 的任务返回 409，因为代答只存在于传统问卷模式。该接口不写库，
可在门诊中途预览（未提交时为 0 统计）。

#### 分级宣教掌握度

**接口**:

- `GET /api/tasks/{task_ref}/education-understanding`
- `POST /api/tasks/{task_ref}/education-understanding/{material_id}/review`

**身份**: 责任护士（非本人任务 403）。

查询按任务聚合三类交互事件：宣教播报 `education_triggered`、患者确认
`education_status_updated`、护士复核 `education_understanding_reviewed`。
同一 `material_id` 多次播报合并为一行取最新，统计口径为材料行数而不是播报次数。

分级规则：事件 `level = 1` 为常规宣教 `routine`；`level >= 2`（含缺省）为医学常识宣教
`medical`，此时 `teachback_required = true`，护士需在宣讲后邀请患者复述。

复核请求体：

```json
{
  "understanding": "understood",
  "need_retell": false,
  "comment": "能说出造影前必须告知过敏史"
}
```

`understanding` 只接受 `understood / partial / not_understood`，不接受把“未复核”当结论；
复核以事件追加写入 `interaction_event`，最新一条决定展示结果，历史记录保留可追溯，
接口返回刷新后的完整看板。`need_retell` 与掌握度独立，支持“部分掌握且需重讲”。

`material_id` 必须是该任务真实播报过的材料，否则 404；`understanding_ratio`
= 已掌握数 ÷ 材料总数，无材料时为 `null`，前端显示“—”。

---

### 1.4 取消任务

**接口**: `POST /api/tasks/{task_id}/cancel`

**描述**: 取消正在进行的评估任务

**路径参数**:
- `task_id` (integer) - 任务ID

**请求体**:
```json
{
  "reason": "患者不配合"
}
```

**成功响应** (200):
```json
{
  "code": 200,
  "message": "任务已取消",
  "data": {
    "task_id": 100001,
    "status": "cancelled"
  }
}
```

---

### 1.5 查询任务列表

**接口**: `GET /api/tasks`

**描述**: 查询评估任务列表，支持分页和筛选

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| patient_id | integer | 否 | 患者ID |
| nurse_id | integer | 否 | 护士ID |
| status | string | 否 | 任务状态：`pending`/`in_progress`/`completed`/`cancelled` |
| task_type | string | 否 | 任务类型：`questionnaire`/`ai_dialog` |
| page | integer | 否 | 页码，默认1 |
| page_size | integer | 否 | 每页数量，默认20，最大100 |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "items": [
      {
        "task_id": 100001,
        "task_no": "TASK-20260816-A1B2C3",
        "patient_id": 1001,
        "patient_name": "张三",
        "status": "in_progress",
        "created_at": "2026-08-16T10:30:00Z"
      }
    ],
    "total": 100,
    "page": 1,
    "page_size": 20
  }
}
```

---

## 2. 对话交互

### 2.1 发送消息

**接口**: `POST /api/dialog/message`

**描述**: 患者端发送消息给AI对话智能体

**请求体**:
```json
{
  "session_id": "sess_1a2b3c4d5e6f",
  "user_input": "我今天有点疼",
  "input_type": "text",
  "audio_data": null
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| session_id | string | 是 | 会话ID |
| user_input | string | 是 | 用户输入内容（文本） |
| input_type | string | 是 | 输入类型：`text`(文本) 或 `audio`(语音) |
| audio_data | string | 否 | 语音数据（base64编码），仅当input_type为audio时必填 |

**成功响应** (200):
返回SSE流式响应，Content-Type: `text/event-stream`

```
event: dialog_message
id: msg_1234567890
data: {"type": "text", "content": "您好，请问疼痛在哪个部位？", "timestamp": "2026-08-16T10:35:01Z"}

event: dialog_message
id: msg_1234567891
data: {"type": "text", "content": "疼痛等级从1到10，您觉得是几分？", "timestamp": "2026-08-16T10:35:03Z"}

event: progress_update
id: progress_1234567892
data: {"completed_fields": 3, "total_fields": 15, "percentage": 20.0}
```

---

### 2.2 获取对话历史

**接口**: `GET /api/dialog/{session_id}/history`

**描述**: 获取指定会话的对话历史记录

**路径参数**:
- `session_id` (string) - 会话ID

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| limit | integer | 否 | 返回条数，默认50，最大200 |
| offset | integer | 否 | 偏移量，默认0 |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "messages": [
      {
        "message_id": "msg_1234567890",
        "turn_number": 1,
        "role": "assistant",
        "content": "您好，我是AI护理助手小智，很高兴为您服务。请问我可以叫您什么？",
        "content_type": "text",
        "created_at": "2026-08-16T10:35:00Z"
      },
      {
        "message_id": "msg_1234567891",
        "turn_number": 1,
        "role": "user",
        "content": "叫我张大爷就好",
        "content_type": "text",
        "created_at": "2026-08-16T10:35:15Z"
      },
      {
        "message_id": "msg_1234567892",
        "turn_number": 2,
        "role": "assistant",
        "content": "好的张大爷，请问您今天身体感觉怎么样？",
        "content_type": "text",
        "tool_calls": null,
        "created_at": "2026-08-16T10:35:17Z"
      }
    ],
    "total": 50
  }
}
```

---

### 2.3 暂停对话

**接口**: `POST /api/dialog/{session_id}/pause`

**描述**: 暂停正在进行的对话

**路径参数**:
- `session_id` (string) - 会话ID

**成功响应** (200):
```json
{
  "code": 200,
  "message": "对话已暂停",
  "data": {
    "session_id": "sess_1a2b3c4d5e6f",
    "status": "paused"
  }
}
```

---

### 2.4 恢复对话

**接口**: `POST /api/dialog/{session_id}/resume`

**描述**: 恢复已暂停的对话

**路径参数**:
- `session_id` (string) - 会话ID

**成功响应** (200):
```json
{
  "code": 200,
  "message": "对话已恢复",
  "data": {
    "session_id": "sess_1a2b3c4d5e6f",
    "status": "active"
  }
}
```

---

## 3. SSE流式推送

### 3.1 患者端对话流订阅

**接口**: `GET /api/sse/dialog/{session_id}`

**描述**: 患者端订阅对话流，接收AI实时回复（支持断线重连）

**路径参数**:
- `session_id` (string) - 会话ID

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| last_event_id | string | 否 | 最后接收的事件ID，用于断线重连 |

**响应** (200):
Content-Type: `text/event-stream`

**事件类型**:

#### dialog_message - 对话消息
```
event: dialog_message
id: msg_1234567890
data: {
  "message_id": "msg_1234567890",
  "role": "assistant",
  "content": "您好，请问您是否吸烟？",
  "timestamp": "2026-08-16T10:35:01Z"
}
```

#### progress_update - 进度更新
```
event: progress_update
id: progress_1234567892
data: {
  "completed_fields": 8,
  "total_fields": 20,
  "percentage": 40.0,
  "latest_field": {
    "field_key": "smoking_status",
    "field_value": "是",
    "confidence": 0.95
  }
}
```

#### tool_call - 工具调用
```
event: tool_call
id: tool_1234567893
data: {
  "tool_name": "get_education_material",
  "args": {"category": "tobacco", "level": 2},
  "status": "executing"
}
```

#### education_material - 宣教材料推送
```
event: education_material
id: edu_1234567894
data: {
  "education_type": "tobacco",
  "level": 2,
  "material_id": "tobacco_edu_002",
  "content": "吸烟对健康的危害...",
  "should_play_audio": true
}
```

#### consent_form - 知情同意书推送
```
event: consent_form
id: consent_1234567895
data: {
  "form_id": "consent_tobacco_001",
  "form_type": "tobacco",
  "content": "烟草使用知情同意书...",
  "signature_required": true
}
```

#### error - 错误信息
```
event: error
id: error_1234567896
data: {
  "error_code": "MODEL_TIMEOUT",
  "message": "AI响应超时，正在重试...",
  "recoverable": true
}
```

#### heartbeat - 心跳保活
```
event: heartbeat
id: heartbeat_1234567897
data: {"timestamp": "2026-08-16T10:35:30Z"}
```

---

### 3.2 医护端监控流订阅

**接口**: `GET /api/sse/monitor`

**描述**: 医护端监控所有负责患者的对话情况

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| nurse_id | integer | 是 | 护士ID |

**响应** (200):
Content-Type: `text/event-stream`

```
event: monitor_message
id: monitor_1234567900
data: {
  "session_id": "sess_1a2b3c4d5e6f",
  "patient_id": 1001,
  "patient_name": "张三",
  "message_id": "msg_1234567890",
  "role": "assistant",
  "content": "您好，请问您是否吸烟？",
  "timestamp": "2026-08-16T10:35:01Z"
}

event: monitor_alert
id: alert_1234567901
data: {
  "session_id": "sess_1a2b3c4d5e6f",
  "alert_type": "patient_timeout",
  "message": "患者已超过5分钟无响应",
  "timestamp": "2026-08-16T10:40:01Z"
}
```

---

## 4. 字段抽取结果

### 4.1 获取抽取字段

**接口**: `GET /api/extraction/{session_id}/fields`

**描述**: 获取指定会话的字段抽取结果和进度

**路径参数**:
- `session_id` (string) - 会话ID

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "fields": [
      {
        "id": 10001,
        "form_id": "pain_scale",
        "field_key": "pain_location",
        "field_label": "疼痛部位",
        "field_value": "胸部",
        "confidence": 0.95,
        "is_confirmed": true,
        "source_message_id": "msg_1234567892",
        "extraction_time": "2026-08-16T10:35:20Z"
      },
      {
        "id": 10002,
        "form_id": "pain_scale",
        "field_key": "pain_level",
        "field_label": "疼痛等级",
        "field_value": "7",
        "confidence": 0.68,
        "is_confirmed": false,
        "source_message_id": "msg_1234567895",
        "extraction_time": "2026-08-16T10:36:10Z"
      }
    ],
    "progress": {
      "total_fields": 20,
      "completed_fields": 12,
      "confirmed_fields": 10,
      "pending_confirmation": 2,
      "percentage": 60.0
    }
  }
}
```

---

### 4.2 人工确认字段

**接口**: `POST /api/extraction/fields/{field_id}/confirm`

**描述**: 护士人工确认或修正抽取字段

**路径参数**:
- `field_id` (integer) - 字段ID

**请求体**:
```json
{
  "confirmed_value": "8",
  "nurse_id": 2001,
  "comment": "患者表情痛苦，疼痛等级应为8分"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| confirmed_value | string | 是 | 确认后的字段值 |
| nurse_id | integer | 是 | 确认人ID |
| comment | string | 否 | 确认备注 |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "字段已确认",
  "data": {
    "field_id": 10002,
    "field_value": "8",
    "is_confirmed": true,
    "confirmed_by": 2001,
    "confirmed_at": "2026-08-16T10:37:00Z"
  }
}
```

---

## 5. 护士评分

### 5.1 对消息评分

**接口**: `POST /api/rating`

**描述**: 护士对AI回复进行点赞/踩或提出意见

**请求体**:
```json
{
  "task_id": "3",
  "message_id": "msg_1234567890",
  "reviewer_id": 2001,
  "rating": "like",
  "score": 5,
  "issue_tags": [],
  "comment": "回复很自然，符合老年人沟通习惯"
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| task_id | string | 是 | 任务ID或任务编号 |
| message_id | string | 是 | 消息ID或消息编号 |
| reviewer_id | integer | 否 | 护士ID，未接入真实医护鉴权时为0 |
| rating | string | 否 | 评分类型：`like`(点赞) 或 `dislike`(踩) |
| score | integer | 否 | 1～5分；与 `rating` 至少填写一项 |
| issue_tags | array | 否 | 问题标签数组 |
| comment | string | 否 | 评价意见 |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "评分成功",
  "data": {
    "feedback_id": 50001,
    "task_id": "3",
    "message_id": "msg_1234567890",
    "reviewer_id": 2001,
    "rating": "like",
    "score": 5,
    "issue_tags": [],
    "comment": "回复很自然，符合老年人沟通习惯",
    "reviewed_at": "2026-08-16T10:38:00Z"
  }
}
```

### 5.2 查询任务逐条评分

**接口**: `GET /api/rating?task_id={task_id}&reviewer_id={reviewer_id}`

**描述**: 查询指定护士在任务下已经保存的逐条 AI 消息质评。

### 5.3 提交整体AI质量评价

**接口**: `POST /api/quality-reviews`

**描述**: 按对话质量和评估质量两个模板保存1～5分维度评价、维度意见、证据消息和总体意见。

### 5.4 查询整体AI质量评价

**接口**: `GET /api/quality-reviews/{task_id}?reviewer_id={reviewer_id}`

**描述**: 查询指定护士对任务的最新整体质量评价。

---

## 6. 宣教与知情同意书

### 6.1 获取宣教材料

**接口**: `GET /api/education/materials`

**描述**: 获取指定类别和级别的宣教材料

**查询参数**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| category | string | 是 | 宣教类别：`tobacco`/`alcohol`/`diabetes`/`allergy`等 |
| level | integer | 否 | 宣教级别：1-3，默认1 |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "material_id": "tobacco_edu_002",
    "category": "tobacco",
    "level": 2,
    "title": "吸烟对健康的危害",
    "content": "吸烟是导致多种疾病的重要危险因素...",
    "audio_url": "https://oss.example.com/education/tobacco_002.mp3",
    "duration": 120
  }
}
```

---

### 6.2 获取知情同意书

**接口**: `GET /api/consent-forms/{form_type}`

**描述**: 获取指定类型的知情同意书

**路径参数**:
- `form_type` (string) - 表单类型：`surgery`/`anesthesia`/`blood_transfusion`/`tobacco`等

**成功响应** (200):
```json
{
  "code": 200,
  "message": "success",
  "data": {
    "form_id": "consent_tobacco_001",
    "form_type": "tobacco",
    "title": "烟草使用知情同意书",
    "content": "本人已充分了解吸烟的危害，包括但不限于...",
    "signature_required": true,
    "version": "v1.0"
  }
}
```

---

### 6.3 提交签名

**接口**: `POST /api/consent-forms/{form_id}/sign`

**描述**: 患者提交知情同意书签名

**路径参数**:
- `form_id` (string) - 表单ID

**请求体**:
```json
{
  "session_id": "sess_1a2b3c4d5e6f",
  "signature_data": "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA..."
}
```

**参数说明**:
| 参数 | 类型 | 必填 | 说明 |
|------|------|------|------|
| session_id | string | 是 | 会话ID |
| signature_data | string | 是 | 签名图片（base64格式） |

**成功响应** (200):
```json
{
  "code": 200,
  "message": "签名成功",
  "data": {
    "form_id": "consent_tobacco_001",
    "is_signed": true,
    "signature_url": "https://oss.example.com/signatures/consent_tobacco_001_patient1001.png",
    "signed_at": "2026-08-16T10:40:00Z"
  }
}
```

---

## 7. 健康检查

### 7.1 健康检查

**接口**: `GET /api/health`

**描述**: 检查服务健康状态

**成功响应** (200):
```json
{
  "status": "healthy",
  "timestamp": "2026-08-16T10:45:00Z",
  "services": {
    "database": "healthy",
    "redis": "healthy",
    "celery": "healthy"
  }
}
```

---

## 附录

### A. 错误码列表

| 错误码 | 说明 |
|--------|------|
| 1001 | 参数缺失 |
| 1002 | 参数格式错误 |
| 2001 | 任务不存在 |
| 2002 | 会话不存在 |
| 2003 | 会话已过期 |
| 3001 | 模型推理失败 |
| 3002 | 模型推理超时 |
| 4001 | Redis连接失败 |
| 4002 | 数据库连接失败 |
| 5001 | 权限不足 |

### B. 前端EventSource示例

```javascript
// 患者端SSE订阅
let lastEventId = localStorage.getItem('last_event_id') || '';

function connectSSE() {
  const url = `/api/sse/dialog/${sessionId}${lastEventId ? '?last_event_id=' + lastEventId : ''}`;
  const eventSource = new EventSource(url);
  
  eventSource.addEventListener('dialog_message', (event) => {
    lastEventId = event.lastEventId;
    localStorage.setItem('last_event_id', lastEventId);
    
    const data = JSON.parse(event.data);
    displayMessage(data);
  });
  
  eventSource.addEventListener('progress_update', (event) => {
    const data = JSON.parse(event.data);
    updateProgress(data);
  });
  
  eventSource.addEventListener('consent_form', (event) => {
    const data = JSON.parse(event.data);
    showConsentForm(data);
  });
  
  eventSource.onerror = () => {
    eventSource.close();
    setTimeout(connectSSE, 5000); // 5秒后重连
  };
}

connectSSE();
```

---

**文档版本**: v1.0  
**最后更新**: 2026-08-16
