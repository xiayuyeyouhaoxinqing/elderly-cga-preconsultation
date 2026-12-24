# B 方 P1 初筛编排与现场记录

- 基线为 `dev` 5757421。开发分支叠在 B5 `e60391f` 上，使公共底座、B5 和 P1 迁移保持单一链。P1 使用公共底座的文件和审计能力。
- 接口采用 PR #34 的 `bd1c20f` 草案，并复用 [A 方执行契约](../api/工具执行与现场采集契约.md)。按用户指示，B7/B8 开发已启动，消费侧联调作为后续验收。

## 实施清单

- [X] 1. 核对现有任务访问、量表来源、采集复核、工作分工与数据库边界。
- [X] 2. 记录 [P1 数据设计](../sql/数据库表业务设计.md#17-b7b8-评估路径与现场记录) 和回退边界。
- [X] 3. B7 实现初筛、互选、路径版本、例外决策和只读进度。
- [X] 4. B8 实现现场记录版本、证据验证、提交与确认、受保护附件。
- [X] 5. 验证 AC03 前置条件/互选、AC06 缺失/例外、AC08 重试/并发及对象权限，并验证真实 PostgreSQL 迁移、行锁和 JSONB。
- [X] 6. 用医护页面在浏览器联调，验证现场记录和例外被既有报告版本与 Word 消费。

初筛和互选沿用已有执行契约的前置条件，缺少前置事实时保留待定。路径对任务已绑定的标准工具编排，结果继续读取实际量表提交与复核，现场记录保存原始资料和限制。接口见 [P1 医护评估工作流](../api/B方P1评估工作流.md)。

P1 写入同一任务时通过任务行锁串行化，客户端传版本号及幂等键。部署前可回到 B5 代码。应用已写 P1 数据的环境先备份 P1 版本和引用，再执行移除 P1 表及附件扩展字段的迁移回退。

## 验证记录

在一次性 PostgreSQL 16.16 上从空库迁移到 `20261224_assessment_workflow`，验证 P1 降级、再次升级与 Alembic 模型一致性。使用独立合成数据库复核两个请求争用同一路径版本时只有一个写入、同键重试、零分及空值、分派权限、现场退回和重新提交、历史版本、附件内容类型及跨任务隔离。P1 和 P0/API 相关回归共 **89 项通过**。

在 `backend` 设置指向测试实例的 `TEST_DATABASE_URL` 与 `TEST_B_P0_POSTGRES=1` 后执行：

```powershell
python -X utf8 -m pytest tests/integ-test/test_b_p1_assessment_workflow.py tests/integ-test/test_alembic_migration.py tests/integ-test/test_b_common_foundation_sqlite.py tests/integ-test/test_b_consent_document_sqlite.py tests/unit-test/test_tool_execution_contract.py tests/unit-test/test_standard_tools.py tests/unit-test/test_b16_collection_policy.py tests/unit-test/test_b_common_foundation.py tests/unit-test/test_staff_permissions.py -q
```

### 浏览器与报告消费

- 按 [C 方消费契约 PR #50](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/50) 接入任务页，合成样例校验 **16/16**。页面读取现有工具元数据并按服务端权限显示操作。
- Edge 桌面与 390px 手机视口连接实际 FastAPI 路由和 PostgreSQL 16.16。验收覆盖初筛保存及重载、有效 0 分、附件上传下载、现场提交与医生确认、处置原因及报告消费。现场核验变化后旧快照拒签，重新生成并签署后，新增现场限制只进入实时报告，旧签署版及 Word 保留原内容。
- Browser 夹具仅使用合成资料，职工登录走实际 Cookie 和数据库身份校验，会话存储用内存测试替身。现场权限、报告、版本、Word 和附件路由使用实际实现。
- 收尾回归为 **97 项后端测试通过**、**209 项前端测试通过**，Lint 无错误（两条既有警告），TypeScript 和生产构建通过。本机 pnpm 11 的自动依赖检查停在现有安装脚本策略，各检查使用已经安装的锁定依赖分项运行。

运行方法：以 `NEXT_PUBLIC_DATA_MODE=api`、`NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:8317` 启动本机前端端口 `3307`。配置独立 PostgreSQL 的 `TEST_DATABASE_URL`、`TEST_B_P0_POSTGRES=1`、`TEST_P1_BROWSER=1`，并以 `NODE_PATH` 指向独立安装的 Playwright Core。在 `backend` 运行：

```powershell
python -X utf8 -m pytest tests/integ-test/test_b_p1_assessment_workflow.py -k browser -q
```
