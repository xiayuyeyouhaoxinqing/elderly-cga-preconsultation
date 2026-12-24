# C 方 B7/B8 消费契约（前端占位，暂无消费实现）

状态：**前端暂无 B7 任务进度与 B8 现场记录的消费实现**。本文件是 C 方（前端）对齐 A 方三条边界、B 方 `TaskProgressDto` / `FieldRecordDto` 草案后的消费口径说明，用于后续接入时不必再谈判字段语义；不表示接口已上线、样例已联调。

- 采用 B 方版本：PR #34 分支 `docs/b-contract-foundation`，head `bd1c20f`（2026-12-24 08:32，`docs(backend-api): 对齐B7和B8执行契约及合成样例`）。
- 契约版本：`cga.tool-execution.v1`（A 方 `docs/api/工具执行与现场采集契约.md`）。
- A 方对齐边界：`docs/api/B7_B8与A方执行契约对齐.md`；A 方复核：`docs/review/BC接口同步复核_34.md`（基于旧 head `392ac88`，其三条差异在 `bd1c20f` 已由 B 修订，见第 5 节）。
- C 方合成样例：`docs/api/samples/c-tool-progress-synthetic.json`；离线校验：`node docs/api/samples/validate-c-tool-progress.mjs`。

## 1 现有代码盘点（为什么是「暂无」）

| 位置 | 实际消费内容 | 是否 B7/B8 消费 |
| --- | --- | --- |
| `frontend/src/lib/repositories/standardToolRepository.ts` | `GET/POST /api/tasks/{task}/standard-tools`，旧 `StandardTool`（instance_id / version_hash / answers / total_score） | 否。只覆盖采集录入，无 `applicability`、`collection_state`、`disposition`、`evidence_refs` |
| `frontend/src/components/assessment/StandardToolWorkspace.tsx` | 标准工具答题与提交界面 | 否。无进度/例外/证据字段 |
| `frontend/src/components/chat/ToolResultHistoryCard.tsx`、`frontend/src/app/nurse/monitor/[taskId]/page.tsx` | 知情同意/宣教卡片与监控侧展示 | 否。与工具进度无关，仅名称相近 |
| `frontend/src` 全量检索 `progress_stage|collection_state|applicability|disposition|evidence_refs` | 0 命中 | 否 |

结论：B7 的 `GET /api/tasks/{task_ref}/progress` 与 B8 的 `field-records` / `files` 均无 Repository、类型、页面或 Mock。接入时按第 3、4 节落位，不得把现有 `standard-tools` 页面标注为已消费 B7。

## 2 消费 DTO 草案（前端 camelCase）

```ts
export type ToolProgressStage = 'collecting' | 'pending_onsite' | 'pending_review' | 'completed';
export type ToolApplicability = 'pending_rule' | 'applicable' | 'not_applicable';
export type ToolCollectionState = 'pending' | 'in_progress' | 'pending_onsite' | 'pending_review' | 'completed';
export type DispositionKind = 'not_applicable' | 'refused' | 'cannot_complete';
export type EvidenceKind = 'screening_record' | 'field_record' | 'assessment_answer' | 'assessment_submission' | 'protected_file';
export type ToolResultKind = 'not_collected' | 'draft' | 'score' | 'qualitative' | 'not_triggered'
  | 'manual_judgment_pending' | 'requires_clinical_review' | 'unrecognized' | 'unverified_computation';

export interface StaffRef { staffId: number; staffNo: string; staffName: string }
export interface EvidenceRef { kind: EvidenceKind; id: number }

export interface DispositionDecision {
  toolCode: string;
  disposition: DispositionKind;
  reasonCode: string;
  reasonText: string;
  operator: StaffRef;
  decidedAt: string;                 // 带时区
  ruleRef: string | null;
  evidenceRefs: EvidenceRef[];
  alternativeToolCode: string | null;
}

export interface ToolResultSnapshot {
  taskId: number; instanceId: number;
  scaleCode: string; standardToolCode: string | null;
  versionId: number; versionCode: string; versionHash: string; source: string;
  calculatorId: string | null;
  submissionId: number | null; submissionStatus: string | null; submissionType: string | null;
  submitterType: string | null; submitterId: number | null; operatorSnapshot: StaffRef | null;
  submittedAt: string | null;
  rawValues: Record<string, unknown>; answers: unknown[];
  totalScore: number | null;         // 0 是有效得分，必须与 null 区分
  resultSummary: string | null; riskLevel: string | null;
  resultKind: ToolResultKind; clinicalNote: string | null;
  latestReview: { submissionId: number; appliesToSelectedSubmission: boolean } | null;
  disposition: null;                 // 内层固定 null，例外只读外层
}

export interface ToolProgressItem {
  toolCode: string; toolName: string;
  applicability: ToolApplicability;
  collectionState: ToolCollectionState;
  collectionResult: ToolResultSnapshot | null;
  disposition: DispositionDecision | null;
  overrideReason: string | null;
  requiresOnsite: boolean;
  updatedBy: string | null; updatedAt: string | null;
}

export interface TaskToolProgress {
  taskId: number; taskNo: string;
  progressStage: ToolProgressStage;
  pathVersion: string | null; screeningCompleted: boolean;
  tools: ToolProgressItem[];
  updatedAt: string;
}
```

B8 现场记录与文件（`FieldRecordDto` / `ProtectedFileDto`）字段较多，接入时按 B 方 §1.2 原样映射；本批不预置表单，`payload` 字段必须等 A 给出字段表后再渲染，前端不得自行补造判定或分值。

## 3 三处口径的消费规则

### 3.1 例外原因：非空 + 词典 + 服务端审计

- 前端提交 `refused` / `cannot_complete` / `not_applicable` 前必须校验 `reasonText.trim().length > 0`，空白或仅空格一律拦截，不落请求。
- `reasonCode` 只能取 A 方原因字典：`not_applicable` → `screening_negative` / `alternative_selected` / `manual_not_applicable`；`refused` → `declined`；`cannot_complete` → `physical_limitation` / `communication_barrier` / `unable_to_understand` / `acute_safety_risk` / `equipment_unavailable` / `cannot_obtain_measurement` / `left_before_completion` / `other`。
- `operator` 与 `decidedAt` 只读服务端返回值；前端请求体不携带，也不允许用当前登录人 + `Date.now()` 伪造。展示时若缺失，显示「服务端未提供」，不得补造。
- `overrideReason` 是人工改选依据，单独展示；有 `overrideReason` 不代表 `applicability` 被改写。

### 3.2 证据：类型化关联，不降级为文件 ID

- `evidenceRefs` 一律 `[{ kind, id }]`：`kind` ∈ `screening_record` / `field_record` / `assessment_answer` / `assessment_submission` / `protected_file`；`id` 为正整数。禁止映射为 `number[]`、逗号串或文件 ID 数组。
- `not_applicable` 必须同时具备非空 `ruleRef` 与至少一条 `evidenceRefs`；缺任一即视为样例/数据不合法，不渲染「不适用」结论。
- `alternative_selected` 必须带合法 `alternativeToolCode`，仅允许 B.6/B.7、B.14/B.15、B.18/B.19 互选。
- 仅凭 `evidenceRefs` 不显示「已核验」「有权下载」；只有 `ProtectedFileDto`（B8 返回的已授权摘要）才可给出下载入口，且下载失败按真实错误提示。
- `evidenceFiles` 只是展示摘要，不能替代 `evidenceRefs` 的关联语义。

### 3.3 结果 / 流程 / 例外分离，0 分保持 0

- `collectionResult` 与 `collectionState`、`disposition`、`applicability` 分别读取，任一为 `null` 不影响其余字段的解释。
- 分值渲染必须用空值合并（`totalScore ?? '—'`），禁止 `totalScore || '未采集'`：有效 `0` 显示 `0 分`；`null` 显示 `未采集`。
- `resultKind` 决定结果语义，不按 `totalScore` 真假推断：`score`（0 有效）、`qualitative`（非评分）、`not_triggered`（初筛全否、终筛未触发，不是 0 分）、`requires_clinical_review`（有分数仍待临床复核）、`manual_judgment_pending`、`draft`（草稿不等于完成）、`not_collected`、`unrecognized`、`unverified_computation`。
- `collectionState=completed` 只表示该工具流程结束，不等于已计分、已确认或报告已签署；`progressStage=completed` 同理，签名状态仍读报告接口。
- 例外项（`refused` / `cannot_complete` / `not_applicable`）保留其 `collectionState` 原值，不把例外写进采集状态枚举，也不因处置存在就标记「已采集」。

## 4 展示映射（接入时按此实现）

| 字段值 | 文案 | 禁止 |
| --- | --- | --- |
| `progressStage=collecting / pending_onsite / pending_review / completed` | 采集中 / 待现场 / 待复核 / 路径已结束 | 用「已完成」替代 `completed` |
| `applicability=pending_rule / applicable / not_applicable` | 规则待定 / 适用 / 不适用 | 用 `disposition` 反推适用性 |
| `collectionState=pending / in_progress / pending_onsite / pending_review / completed` | 未开始 / 采集中 / 待现场 / 待复核 / 采集完成 | 把 `completed` 显示成「已计分」 |
| `collectionResult=null` | 未采集 | 显示 0 分 |
| `resultKind=score` + `totalScore=0` | 0 分（+ 原始值） | 用 `||` 兜底成未采集 |
| `resultKind=not_triggered` | 初筛全否，终筛未触发 | 显示 0 分或「阴性」 |
| `resultKind=qualitative` | 非评分结果 | 补造分值 |
| `resultKind=requires_clinical_review` | 待临床复核（附分数） | 显示已确认 |
| `disposition=refused / cannot_complete` | 拒绝 / 无法完成 + 原因 + 时间 | 隐藏原因或标记完成 |
| `disposition=not_applicable` | 不适用 + 规则 + 证据类型列表 | 仅显示文件下载 |

## 5 与 B 方 head `bd1c20f` 的差异复核

A 方 `docs/review/BC接口同步复核_34.md` 基于 `392ac88`，记录三处差异。按 `bd1c20f` 重读 `docs/api/B方接口契约.md` §1 与 `docs/api/samples/b-task-progress-synthetic.json`：

| A 方原差异（392ac88） | bd1c20f 现状 | C 侧判断 |
| --- | --- | --- |
| `reason_text` 可空 | §1.2 明确「去除首尾空白后非空」，样例三种例外均有非空 `reason_text` | 已对齐 |
| `evidence_refs: [int]` | 改为 `[{kind,id}]`，样例为 `screening_record` + `protected_file` 两条 | 已对齐 |
| `disposition` 混合采集状态、无 `collection_state` / `collection_result` | 独立 `applicability` / `collection_state` / `collection_result` / `disposition`，样例覆盖 0 分、未采集、未触发、非评分、拒绝、不能完成、不适用 | 已对齐 |

另核对 B 样例覆盖缺口：`392ac88` 缺拒绝、不能完成、有效 0 分；`bd1c20f` 已补齐（cga_b03 拒绝、cga_b17 不能完成、cga_b13 0 分）。C 方样例在此之上另加 `requires_clinical_review`（B.19 有分数仍待复核）一项，用于验证「流程完成 ≠ 已确认」。

C 侧仍待确认（已随 #34 回复提出，非本文件结论）：

1. `progress` 接口对患者只返回可见字段的裁剪口径（B 方标注「待 A 确认」），前端是否需要患者视图。
2. B8 `payload` 字段表未由 A 给出，现场记录表单不可先行实现。
3. `field:record` 权限码与现有 `staffPermissions.ts` 的角色映射尚未提供，接入前需 B/A 给定角色-权限表。

## 6 合成样例与校验

- 样例：`docs/api/samples/c-tool-progress-synthetic.json`，8 个工具项，覆盖 0 分待复核、待临床复核（流程完成）、未触发、非评分、未采集（规则待定 + 待现场）、拒绝、不能完成、不适用（双类型证据 + 互选）。
- 校验：`node docs/api/samples/validate-c-tool-progress.mjs`，逐条断言三条口径（原因非空与词典、证据类型化与不适用依据、0/null/未触发分离、`completed` 不等于已计分）。
- 该校验是离线样例校验，**不是**真实接口联调，不启动后端，也不证明 B7/B8 已实现。

## 7 未来接入位置（接入时按此落位）

| 内容 | 目标位置 |
| --- | --- |
| 类型与常量（含原因字典、证据枚举、互选组） | 新增 `frontend/src/lib/types/toolProgress.ts`，从 `types/index.ts` 导出 |
| DTO 映射与校验 | `frontend/src/lib/api/contracts.ts` 追加 `TaskProgressDto`，新增 `mapTaskProgress`、`validateDispositionInput` |
| 数据访问 | `frontend/src/lib/repositories/types.ts`、`apiRepository.ts`（`GET /api/tasks/{task_ref}/progress`）、`mockRepository.ts`（按本文件样例的 8 类合成项） |
| B7 进度页 | `frontend/src/app/nurse/tasks/[id]/progress/page.tsx`，并在任务详情页加入口 |
| B8 现场记录 | `frontend/src/app/nurse/tasks/[id]/field-records/page.tsx`，等 A 给出 `payload` 字段表后实现表单 |
| 权限 | `frontend/src/lib/staffPermissions.ts` 增加 `field:record`（待 B/A 给角色映射） |
| 测试 | `frontend/tests/toolProgressDisplay.test.ts`（0/null/未触发/例外文案）、`frontend/tests/dispositionValidation.test.ts`（空白原因、证据类型、互选组） |

接入顺序建议：先 B7 只读进度（无写操作，风险低）→ 再 B8 现场记录草稿与提交 → 最后附件上传与下载。写操作必须等 B 的 `field-records` 接口在 dev 可用，不以前端 Mock 冒充联调。
