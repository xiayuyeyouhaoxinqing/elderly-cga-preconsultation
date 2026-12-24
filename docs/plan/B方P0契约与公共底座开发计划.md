# B方 P0：契约与公共底座开发计划

- 日期：2026-12-23
- P0 初始基线：`dev` 提交 `8483023`（PR #33，标准量表第二批）
- PR #34 契约修订基线：`dev` 提交 `5757421`，包括 PR #41 的执行契约和 PR #44 的 B7/B8 对齐说明
- 依据：Issue #31、`docs/plan/交接B_另一GPT账号中坚研发.md`、`docs/plan/三方协作剩余工作总表.md`、根目录 `AGENT.md`
- 批次关系：**P0 契约与公共底座（本计划）** → P1 B7+B8 → P2 B1+B2+B3+B4 → P3 B9

## 1. 目标

1. 让 A（量表/规则）和 C（前端）先拿到可编码的契约：字段、状态语义、权限能力、错误码、合成响应样例，不被后端实现阻塞。
2. 落地跨工作包复用的公共能力：操作审计、受保护文件存取、导出任务与幂等重试、统一错误码与存储配置；B4/B5/B7/B8/B9 只接入不重复实现。
3. 完成 B5 机构文书的配置与版本接入（院方文件缺失时使用合成文书并标注“临床待配置”），复用现有任务绑定与同意/拒绝流程。

不在 P0 内：A 的量表内容/固定计分/适用性与互选规则；C 的页面与前端组件；B1/B2/B3/B7/B8/B9 的业务表迁移和业务接口实现；真实模型调用；服务端 PDF 生成（P2/B4）。

## 2. 前置依赖与确认项

- B7/B8 的结果、状态、例外、原因字典和类型化证据以 [A 方执行契约](../api/B7_B8与A方执行契约对齐.md) 为准。现场测量 `payload` 的专业字段还需 A 确认。
- C 核对 B7/B8 消费 DTO 和合成样例，并对 C6—C8 的业务 DTO、状态和错误场景给出反馈。B/C 契约经复核一致后启动 B7/B8 入库、迁移和真实联调。
- 本地需 Python 3.11 + uv + PostgreSQL/Redis（当前机器待配置）；未执行的真实数据库验证在 PR 中如实写明，不宣称通过。

## 3. 实施步骤

### 1. 设计文档与契约（PR1）

- [X] 1.1 新增 `docs/sql/B方新增数据设计.md`，先记录 P0 新增表再迁移：
  - 复用既有设计的 `operation_audit_log`（§13.2）并补全落库字段与索引；
  - 新增 `protected_file`（受保护文件元数据与归属/授权范围）；
  - 新增 `export_job`（报告导出任务、状态、幂等键、重试次数、结果文件）；
  - 声明 B1/B2/B7/B8 领域表在 P1/P2 再追加设计，P0 不预建。
  - 在 `docs/sql/数据库表业务设计.md` 增加一行指向本文件的入口。
- [X] 1.2 新增 `docs/api/B方接口契约.md`：
  - 通用约定：`{code,message,data}`、错误码、幂等请求标识、权限能力、时间与空值语义；
  - B7 任务编排：分别定义采集流程、采集结果、例外处置、适用性与人工覆盖依据；
  - B8 现场记录：测量原值、重复测量、证据、操作者、限制、版本；
  - B1/B2/B3/B4/B6 给 C6—C8 的 DTO、接口路径草案、权限、错误场景（标“v0.1 待确认”）；
  - 提供可复制的合成响应样例，覆盖成功、校验失败、越权、状态冲突、重试中。
- [X] 1.3 新增 `docs/api/samples/` 合成 JSON 样例（不含真实患者数据）。
- [X] 1.4 提交 [PR #34](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/34) 到 `dev`，接收 A 方评审意见。
- [X] 1.5 修订接口契约、原进度样例及数据设计。校验 B 方实际样例的零分、空值、未触发和非评分，以及例外原因、证据、规则和互选约束。
- [ ] 1.6 A 复核修订结果，C 核对消费 DTO 和样例并反馈同步提交号与验证结果。

### 2. 公共底座（PR2）

- [X] 2.1 错误码与配置：`app/errors/codes.py` 增加文件、导出、计划、复评域错误码；`app/configs/app_config.py` 增加受保护文件存储根目录、单文件大小上限、允许类型（带默认值并与 `config.example.yaml` 同步，不写密钥）。
- [X] 2.2 操作审计：新增 `app/models/audit.py`、`app/services/audit_service.py`；只追加不修改删除；与业务写入同一事务；记录 `trace_id`、操作者类型/ID、动作、对象类型/ID、前后数据、结果、原因、IP；查询接口按权限限制。
- [X] 2.3 受保护文件：新增 `protected_file` 模型与 `app/services/file_storage_service.py`；实现大小/类型/空文件校验、文件名净化、内容 SHA-256、受控路径存储；下载授权由业务传入校验回调，匿名与跨任务访问拒绝；文件不进入公开静态目录。
- [X] 2.4 导出任务与幂等：新增 `export_job` 模型与 `app/services/export_job_service.py`；幂等键唯一；状态 `pending/running/succeeded/failed`；行锁领取、失败可重试、重复请求返回同一任务、超过次数拒绝；P0 只提供状态机与任务框架，不生成 PDF。
- [X] 2.5 迁移：从当前 Alembic head 派生一条迁移，创建上述公共表与约束；记录升级与回退说明。
- [ ] 2.6 测试：单元测试覆盖审计只追加、文件校验与路径穿越、匿名/跨任务拒绝、导出幂等与并发领取、失败重试；涉及行锁与 JSONB 的用真实 PostgreSQL 验证（SQLite 仅作辅助）。

### 3. B5 机构文书（PR3，可在公共底座后独立合入）

- [X] 3.1 基于既有 `consent_document` / `consent_document_version` / `consent_clause` 增加配置与版本接口：配置管理员维护文书与版本，发布后新任务绑定，旧任务保留原版本；写入操作留审计。
- [X] 3.2 文书源文件走受保护文件存取；院方正式文件缺失时用合成文件并在页面/接口标注“临床待配置”。
- [X] 3.3 复用 `bind_outpatient_consent` 与患者同意/拒绝流程，不改变既有权限与状态语义；补回归测试。

### 4. 验证与交付

- [ ] 4.1 后端单测：在独立测试环境执行 `uv run pytest tests/unit-test -m 'not real_llm'`。
- [ ] 4.2 后端集成测试：SQLite 流程验证 + 真实 PostgreSQL 验证行锁/JSONB/唯一约束/迁移升级；Redis 仅在涉及的导出/队列路径验证。
- [ ] 4.3 如改动前端契约文件则执行 `pnpm check`（P0 以文档和公共后端为主，不主动改前端页面）。
- [ ] 4.4 PR 描述统一写清：变更、迁移、验证命令、实际结果、限制与待确认项。

## 4. 主要文件与范围

- 文档：`docs/plan/B方P0契约与公共底座开发计划.md`、`docs/sql/B方新增数据设计.md`、`docs/api/B方接口契约.md`、`docs/api/samples/*`、`docs/sql/数据库表业务设计.md`（仅入口）
- 后端新增：`backend/app/models/audit.py`、`attachment.py`、`export_job.py`（或合并为公共模块）；`backend/app/services/audit_service.py`、`file_storage_service.py`、`export_job_service.py`、机构文书配置服务
- 后端修改：`app/models/__init__.py`、`app/errors/codes.py`、`app/configs/app_config.py`、`app/api/*`（仅新增路由）、`alembic/versions/*`
- 测试：`backend/tests/unit-test/`、`backend/tests/integ-test/`
- 不改：A 的量表与计分代码；C 的前端页面；`ReportVersionWorkspace`；既有签署状态机。

## 5. 验收标准（P0）

1. 契约文档与合成样例齐全，B7/B8 状态、权限、错误场景和 C6—C8 DTO 能被 A/C 直接评审并开始并行开发。
2. 审计、受保护文件、导出任务三个公共组件有模型、迁移、服务、单测；匿名、越权和重复请求均被拒绝或幂等。
3. B5 使用合成文书跑通“配置/发布 → 新任务绑定 → 患者同意/拒绝”的工程流程，历史任务不受新版本影响，记录明确标注临床待配置。
4. 所有验证结果如实记录；未执行项（如真实 PostgreSQL 或前端检查）在 PR 中说明原因与补做计划。

## 6. 风险与待确认

- 尚待确认：现场测量的专业字段、C 方消费契约以及仍处于草案的业务接口，分别在相应工作包评审。
- 本地缺少 Python 3.11/uv/PostgreSQL 时无法完成运行验证，需负责人提供环境；在此之前只提交可静态检查的代码和文档并如实标注。
- 与 A 共享文件（`models/__init__.py`、错误码、配置）采用最小增量合并，避免同时大改；新迁移从同步后的 `dev` head 派生。
- 机构正式文书、模板版式与电子签章不在 P0；当前沿用系统内签署。


## 7. 执行记录（2026-12-23）

- PR1 文档：`docs/sql/B方新增数据设计.md`、`docs/api/B方接口契约.md` 与 5 份合成样例已完成并提交（分支 `docs/b-contract-foundation`）。
- PR2 公共底座：分支 `feat/b-common-foundation`（父提交 8483023）完成错误码/配置/权限映射、审计服务与 `/api/audit-logs`、受保护文件服务、导出任务服务、迁移 `20261223_b_common_foundation`。
- PR3 B5 机构文书：分支 `feat/consent-document-config`（父提交为 PR2 提交，迁移依赖 PR2）完成文书配置/版本/发布接口、`consent_document_version` 两列与迁移 `20261223_consent_document_config`、合成文书绑定回归。
- 验证环境：本机使用 Python 3.11.18 创建 `backend/.venv` 并安装依赖；执行
  `python -m pytest tests/unit-test/test_b_common_foundation.py tests/integ-test/test_b_common_foundation_sqlite.py tests/integ-test/test_b_consent_document_sqlite.py tests/unit-test/test_staff_permissions.py tests/integ-test/test_outpatient_assessment_report_sqlite.py -q`，结果 **40 passed**。
- 未执行项：真实 PostgreSQL/Redis 不可用（15432/6379 未监听），行锁并发领取、JSONB 与迁移升级/降级未在真实 PostgreSQL 验证；完整 `tests/unit-test` 全量运行未完成（存在长时间运行用例被中止）。PR 中不得宣称上述项已通过。

### PR #34 契约复核修订（2026-12-24）

- [接口契约 §1](../api/B方接口契约.md) 与 [数据设计 §5](../sql/B方新增数据设计.md) 对齐三项口径：三类例外原因去除空白后必填；证据使用类型与 ID，不适用还需规则和证据；采集结果、流程、例外、适用性和人工覆盖各自记录。
- [B 方进度样例](../api/samples/b-task-progress-synthetic.json) 包含 7 个合成工具条目，覆盖有效零分、未采集、未触发终筛、非评分、拒绝、不能完成和多种证据类型的不适用。
- 在 `backend` 执行 `python -X utf8 -m pytest tests/unit-test/test_b_task_progress_sample.py tests/unit-test/test_tool_execution_contract.py tests/unit-test/test_b16_collection_policy.py -q`，结果 **21 passed**。B 方 12 项样例测试覆盖结果保真、流程与例外独立，以及空白原因、原因码不匹配、操作员缺失、时间缺少时区、整数证据、不适用缺规则或证据和非法互选的拒绝行为。
- 待复核项：C 方 DTO 消费确认、现场专业采集字段、实际 API 对象权限和证据版本核验、业务入库及迁移。后四类运行行为需在对应实现分支联调验证。
