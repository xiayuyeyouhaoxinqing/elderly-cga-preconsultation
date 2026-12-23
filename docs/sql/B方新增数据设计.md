# B 方新增数据设计（P0：公共底座）

- 日期：2026-12-23
- 基线：`dev` 8483023
- 事实来源：`docs/sql/数据库表业务设计.md`、`docs/sql/出入院宣教与知情同意数据库设计补充.md`
- 范围：只记录 B 方 P0 的新增/落地表；P1（B7/B8）与 P2（B1/B2/B3/B4）的领域表在各自阶段追加设计后再迁移。

> 约定：所有表遵循《数据库表业务设计》§4 统一字段（`id`、`creator`、`updator`、`create_time`、`update_time`、`deleted`）。临床业务数据不做物理删除；审计只追加。

## 1. `operation_audit_log` 操作审计日志（落地既有设计）

B 方公共审计组件按 `docs/sql/ddl/09_nursing_audit.sql` 既有设计落库，不改变既有字段语义，供 B1/B4/B5/B7/B8/B9 写入与 B6 查询。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `trace_id` | VARCHAR(128) | 非空默认 `''`，请求链路标识 |
| `operator_id` | BIGINT | 非空默认 0；按 `operator_role` 解释命名空间：`staff`→`staff_account.id`，`patient`→`patient.id`，`system`→0 |
| `operator_name` | VARCHAR(128) | 操作者姓名/工号快照，非空默认 `''` |
| `operator_role` | VARCHAR(64) | 角色快照：`nurse` / `assessor` / `doctor` / `config_admin` / `patient` / `system` |
| `operation_type` | VARCHAR(64) | `create` / `update` / `confirm` / `approve` / `reject` / `sign` / `revoke` / `export` / `download` / `upload` / `publish` / `retry` 等 |
| `target_type` | VARCHAR(64) | `intervention_plan` / `reassessment_batch` / `report_revision` / `export_job` / `protected_file` / `consent_document_version` / `task_path` / `field_record` 等 |
| `target_id` | BIGINT | 非空默认 0，目标对象 ID |
| `target_no` | VARCHAR(64) | 目标业务编号快照，非空默认 `''` |
| `before_data` | JSONB | 非空默认 `{}`；仅记录变更字段，创建时为空对象 |
| `after_data` | JSONB | 非空默认 `{}`；删除/撤销时可为空对象 |
| `diff_summary` | TEXT | 非空默认 `''`，中文摘要 |
| `result_status` | VARCHAR(32) | `success` / `failure` / `denied`，非空默认 `success` |
| `error_message` | TEXT | 非空默认 `''` |
| `client_ip` | VARCHAR(64) | 非空默认 `''` |
| `user_agent` | VARCHAR(500) | 非空默认 `''` |
| `occurred_at` | TIMESTAMPTZ | 非空默认当前时间 |

索引：`(operator_id, occurred_at DESC)`、`(target_type, target_id)`、补充 `(trace_id)` 与 `(target_type, target_id, occurred_at DESC)`。

约束与规则：

- 只追加：不提供更新/删除接口，服务层不修改日志行；`deleted` 恒为 0。
- 与业务写入同一事务提交；业务失败回滚时是否补记“失败审计”由调用方在新的短事务中记录，不阻塞业务返回。
- `before_data`/`after_data` 不保存密钥、口令、完整身份证号、模型密钥或原始音频二进制；敏感字段只记录标识或摘要。
- 审计写入失败时业务默认回滚（临床关键操作要求可追溯）；仅查询/下载类操作允许“审计失败即拒绝”。

## 2. `protected_file` 受保护文件

用于现场证据、导出 PDF、机构文书源文件等需要授权访问的文件元数据；文件本体保存在 `backend/storage/protected/` 下的受控路径，不放公开静态目录，不提交 Git。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `file_no` | VARCHAR(64) | 非空，唯一（部分索引 `deleted=0`），系统生成业务编号 |
| `storage_key` | VARCHAR(255) | 非空，唯一；服务端生成相对路径键，不采用用户文件名，禁止 `..`/绝对路径 |
| `original_name` | VARCHAR(255) | 非空，仅展示用净化文件名 |
| `media_type` | VARCHAR(128) | 非空；按白名单校验并落库 |
| `byte_size` | BIGINT | 非空，`CHECK (byte_size > 0)`，单文件上限由配置控制 |
| `sha256` | VARCHAR(64) | 非空，文件内容摘要 |
| `category` | VARCHAR(32) | 非空：`field_evidence` / `report_export` / `consent_document_source` / `other` |
| `task_id` | BIGINT | 可空，外键 `care_task.id` ON DELETE RESTRICT；任务范围文件必填 |
| `patient_id` | BIGINT | 可空，外键 `patient.id` ON DELETE RESTRICT；患者范围文件必填 |
| `uploader_type` | VARCHAR(16) | 非空：`staff` / `patient` / `system` |
| `uploader_id` | BIGINT | 可空；按 `uploader_type` 解释 |
| `access_scope` | VARCHAR(24) | 非空默认 `task`：`task`（任务相关人员）/ `patient`（患者本人及授权人员）/ `config`（配置管理员） |

索引：`(task_id)`、`(patient_id)`、`(category, task_id)`、`(storage_key)` 唯一。

规则：

- 上传时校验非空、大小上限、类型白名单、文件名净化、SHA-256；写入失败清理临时文件。
- 下载必须经服务层鉴权：匿名拒绝；跨任务/跨患者拒绝；`config` 范围仅 `config:read` 及以上可读；不提供公开 URL 或静态目录访问。
- 文件与业务记录的绑定由业务表引用 `protected_file.id`；删除/归档业务记录不物理删除文件，是否清理由后续数据保留制度决定。
- 文件下载、上传、授权拒绝均写 `operation_audit_log`。

## 3. `export_job` 报告导出任务

服务端导出（P2/B4 生成 PDF）的任务与状态载体；P0 只落表与状态机，不生成 PDF。

| 字段 | 类型 | 约束/说明 |
| --- | --- | --- |
| `job_no` | VARCHAR(64) | 非空，唯一（部分索引 `deleted=0`），系统生成 |
| `report_revision_id` | BIGINT | 非空，外键 `assessment_report_revision.id` ON DELETE RESTRICT；仅允许已签署且有快照的版本 |
| `task_id` | BIGINT | 非空，外键 `care_task.id` ON DELETE RESTRICT；冗余便于任务范围查询与权限校验 |
| `export_type` | VARCHAR(16) | 非空默认 `pdf`；保留扩展 |
| `idempotency_key` | VARCHAR(160) | 非空，唯一；服务端按 `report:{revision_id}:{export_type}:{content_hash}` 生成，重复请求返回同一任务 |
| `state` | VARCHAR(16) | 非空默认 `pending`：`pending` / `running` / `succeeded` / `failed` |
| `requested_by_staff_id` | BIGINT | 非空，外键 `staff_account.id` ON DELETE RESTRICT |
| `attempt_count` | INTEGER | 非空默认 0；领取时加 1 |
| `max_attempts` | INTEGER | 非空默认 3；`CHECK (max_attempts > 0)` |
| `file_id` | BIGINT | 可空，外键 `protected_file.id` ON DELETE RESTRICT；仅 `succeeded` 时写入，`category=report_export` |
| `error_code` | VARCHAR(64) | 可空；失败错误码 |
| `error_message` | TEXT | 可空；失败原因（不含敏感数据） |
| `started_at` | TIMESTAMPTZ | 可空；最近一次领取开始时间 |
| `finished_at` | TIMESTAMPTZ | 可空；成功或最终失败时间 |

索引：`(report_revision_id, state)`、`(task_id, state)`、`(state, update_time)`；唯一约束 `idempotency_key`。

状态与幂等规则：

- `pending → running → succeeded`；`running → failed`（可重试）；`failed → pending`（重试同一条记录，不新建行）；`succeeded` 终态。
- 领取使用行锁（PostgreSQL `SELECT … FOR UPDATE SKIP LOCKED` 或等价事务锁），并发只允许一个 worker 进入 `running`；`attempt_count` 达到 `max_attempts` 后拒绝再次重试。
- 重复导出请求按幂等键返回已有任务，不产生新业务记录；`file_id` 写入前校验 `sha256` 与报告版本 `content_hash`/输出摘要一致并写审计。
- 仅已签署报告允许创建导出任务；对象级权限与现有 `get_version` 访问规则一致（负责护士或分派审核医生），P2 接入时在 `report_version_service` 外层校验，不修改既有签署状态机。

## 4. `consent_document_version` 扩展（B5，PR3 追加）

复用既有 `consent_document` / `consent_document_version` / `consent_clause`，不新建文书表：

- 为 `consent_document_version` 增加可空 `source_file_id BIGINT REFERENCES protected_file(id) ON DELETE RESTRICT`；历史版本为 NULL，不影响既有记录。
- 增加 `clinical_status VARCHAR(24) NOT NULL DEFAULT 'pending_clinical'`：取值 `pending_clinical`（合成/待临床确认）或 `confirmed`（临床来源已确认），历史记录回填为 `pending_clinical`，不声称已经临床确认。
- 版本新增/修订只追加新行或仅编辑未发布草稿；已发布版本不得改写全文、条款和源文件，保持任务绑定时的版本快照语义。发布新版本时旧已发布版本标记 `retired` 并写 `expire_time`，历史任务绑定与原 `consent_record` 保留原版本。
- 发布与配置变更写 `operation_audit_log`；院方文件缺失时使用合成文件，在文书名称/备注中明确标注“合成测试文书，临床待配置”，不得当作正式文书发布到生产。

## 5. 后续阶段预留（本阶段不建表）

- P1（B7/B8）：任务路径/工具状态、筛查答案、人工改选依据、路径版本快照；现场记录及修订版本、附件绑定。字段口径以 A 确认版本为准，P1 计划再落表。
- P2（B1/B2/B3/B4）：干预计划主表及修订记录、复评批次与工具对比；报告快照扩展字段沿用 `assessment_report_revision.report_snapshot` JSONB，不新增平行报告表。
