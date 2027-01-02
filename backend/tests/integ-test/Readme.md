# PostgreSQL 集成测试

专业采集/附件联合验收入口为`test_professional_evidence_live.py`，使用同下方
`TEST_WEEK2_LIVE_SERVICES=1`及隔离`APP_DATABASE__*`/`APP_REDIS__*`配置。
执行`uv run pytest tests/integ-test/test_professional_evidence_live.py -q`，覆盖B.3/B.7/B.8/B.17、
实际角色Cookie、附件重试/并发/归属、核验退回补正、失效源及固定报告/Word。
文件根目录被限定到每个用例的临时目录，只操作合成文件，不重置数据库、不读取实际临床资料。

患者普通问卷路径回归为`test_patient_path_live.py`，使用下方相同的隔离PG/Redis与
`TEST_WEEK2_LIVE_SERVICES=1`设置。执行`uv run pytest tests/integ-test/test_patient_path_live.py -q`，
覆盖患者实际Cookie、混合请求回滚、必填范围、历史0分、已批准处置、恢复采集及全排除不建空记录。

路径与标准工具入口一致性使用`test_collection_path_live.py`，复用下方
`TEST_WEEK2_LIVE_SERVICES=1`及隔离`APP_DATABASE__*`/`APP_REDIS__*`配置。
运行`uv run pytest tests/integ-test/test_collection_path_live.py -q`，覆盖筛查/互选排除、
医生处置、0分保留、重放和恢复采集；职工登录实际经过Redis Cookie校验。

21项工具同任务回归入口为 `test_all_tools_task_live.py`。使用本节相同的隔离
PostgreSQL/Redis 配置并启用 `TEST_WEEK2_LIVE_SERVICES=1`，执行
`uv run pytest tests/integ-test/test_all_tools_task_live.py -q`。
覆盖同名题码隔离、11项患者/10项职工采集、不同工具并发与重试、报告原值和版本隔离；
只使用合成数据，不调用真实模型，不执行临床签署。完整范围见
[验收记录](../../../docs/review/21工具同任务统一验收.md)。

预问诊联调使用一次性本地 PostgreSQL 和 Redis。配置 `APP_DATABASE__*` 与 `APP_REDIS__*`，
数据库名以 `cga_week2_test` 开头，服务地址使用 `127.0.0.1`，Redis 使用独立端口。
执行 `uv run alembic upgrade head` 后设置 `TEST_WEEK2_LIVE_SERVICES=1`，
运行 `uv run pytest tests/integ-test/test_preconsultation_live.py -q`。
该用例写入合成记录，验证核验退回、授权来源、并发保存和重复请求。

前置条件：

- Docker 容器 `medical-evaluate-postgres` 正常运行。
- 数据库已执行 `uv run alembic upgrade head`。
- 演示账号登录测试还需 Redis，并先执行 `uv run python -m app.commands.seed_demo`。

默认连接：

```text
postgresql://medical:medical_dev_password@localhost:15432/medical_evaluate
```

可通过环境变量覆盖：

```powershell
$env:TEST_DATABASE_URL = "postgresql://user:password@localhost:5432/database"
uv run pytest tests/integ-test -v
```

CRUD 测试使用外层事务回滚，不保留测试数据。迁移测试创建独立临时数据库，结束后自动删除。

### B 方 P0 验证

在 `backend` 下运行，连接仅供测试的本机 PostgreSQL 16。测试账号需要创建临时数据库的权限。状态和并发测试为每个用例创建独立的 `cga_b_p0_test_*` 数据库，按当前 Alembic head 迁移，结束后清理。

```powershell
$env:TEST_DATABASE_URL = "postgresql+psycopg2://user:password@127.0.0.1:5432/postgres"
$env:TEST_B_P0_POSTGRES = "1"
uv run pytest tests/integ-test/test_alembic_migration.py tests/integ-test/test_b_common_foundation_sqlite.py tests/unit-test/test_b_common_foundation.py tests/unit-test/test_staff_permissions.py -q
```

覆盖迁移升级、降级和再次升级，受保护文件权限，JSONB 审计查询，并发创建幂等、行锁跳过和重试。未设置 `TEST_B_P0_POSTGRES` 时，业务流程仍可在 SQLite 上运行，并发锁用例跳过。

B5 分支额外运行 `uv run pytest tests/integ-test/test_b_consent_document_sqlite.py -q`，验证源文件关联、文书发布、原任务版本锁定、新任务选择新版本，以及患者同意或拒绝。迁移测试同时验证已有文书默认临床待配置及回滚保留原文。

门诊电子确认联调使用一次性 PostgreSQL 和 Redis。将应用的
`APP_DATABASE__*` 与 `APP_REDIS__*` 指向 `127.0.0.1`，数据库名以
`cga_week2_test` 开头，Redis 使用独立端口。迁移后设置
`TEST_WEEK2_LIVE_SERVICES=1`，运行
`uv run pytest tests/integ-test/test_outpatient_assessment_consent.py -q`。
该用例写入合成身份、评估任务和测试文书。

Schedule Agent 与 Dialog Agent 还需要本机 Redis：

```text
localhost:6379/0
```

Docker Desktop 默认容器：

```powershell
docker ps --filter "name=medical-evaluate-postgres"
docker ps --filter "name=medical_redis"
uv run pytest tests/integ-test/test_assessment_catalog_import.py -v
uv run pytest tests/integ-test/test_schedule_agent_redis.py -v
uv run pytest tests/integ-test/test_dialog_agent_redis.py -v
uv run pytest tests/integ-test/test_dialog_agent_postgres.py -v
uv run pytest tests/integ-test/test_demo_account_login.py -v
```

量表导入测试使用 PostgreSQL 外层事务回滚；Redis 测试使用 UUID 临时键并在测试结束时清理。

Dialog Agent 集成测试验证：

- Schedule `ConstraintEvent` 只注入一次并持久化消费游标；
- Dialog 轮次/工具事件符合 Schedule runner 的统一 Stream 契约；
- 活动时间戳 TTL 与结束清理；
- 一轮真实 PostgreSQL 患者/AI 消息同轮持久化。

完整验收还需启动 Windows `solo` Celery worker，向 `schedule_queue` 或
`dialog_queue` 提交一个不存在量表编码的烟测任务。预期 worker 完成数据库和
Redis 初始化、查询真实 PostgreSQL，并返回
`{"status": "failed", "reason": "no_questions_loaded"}`；
烟测配置、Redis 结果键和 worker 进程必须在验证后清理。

## 传统采集有限HTTP负载

入口`test_traditional_http_load.py`，使用真实本机TCP HTTP、PostgreSQL和Redis。无需模型、语音或Celery Worker。复用真实登录与发布流程，1/8/16个独立客户端分别处理不同合成患者的B.13/B.21任务，再同时向同一新任务提交相同快照，检查0分、非评分结果、来源、报告快照、幂等及401/403。登录、模板发布和造数不计入业务吞吐。

先准备专用空测试库、独立本机Redis端口及具备所需建表权限的账号，在本机私有配置中填写连接。数据库名必须以`cga_week2_test_http_`开头，PG/Redis host必须为`127.0.0.1`，Redis端口不能是6379，HTTP测试的staff_session_secure须为false。不要复用共享库、演示库或正式服务，不删除用户已有数据。完成配置后在backend执行：

```powershell
uv run alembic upgrade head
if ($LASTEXITCODE -ne 0) { throw '隔离测试库迁移失败' }
$env:TEST_WEEK2_LIVE_SERVICES='1'
$env:TEST_TRADITIONAL_HTTP_LOAD='1'
# 可选：将TEST_LOAD_OUTPUT设为仓库外的结果目录；未指定时使用pytest临时目录。
uv run pytest tests/integ-test/test_traditional_http_load.py -v --tb=short
```

未同时启用两个开关时3项明确skip；启用但环境不符时，在合成发布fixture写入前拒绝。测试自行绑定空闲HTTP端口、使用真实独立Cookie会话，不覆写鉴权。请求超时10秒，预设各操作p95及health最大延迟预算均为5秒，超出即失败，不为通过而临时调高阈值。

每档输出`traditional-load-N.json`，只记录计数、状态、延迟、吞吐和运行版本，不记录患者身份、Cookie、口令或正文。测试按自建对象ID清理并退出会话，停止临时HTTP服务；测试人员仍需停止自己启动的隔离PG/Redis。输出目录重复使用会覆盖同档指标，应每轮使用独立目录保存证据。

这是单机单API进程的短时基线，不是生产SLA、并发人数承诺、长期压测、实体设备或临床验收。HTTPS代理、多Worker、数据规模、附件/PDF重任务及目标医院负载需独立验证。
