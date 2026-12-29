# 老年预问诊与综合评估系统

本项目面向门诊老年患者和医院职工。患者在就诊前填写评估信息，职工在工作台查看任务和量表，为接诊时的核验和综合评估做准备。

## 当前版本

`main` 提供患者和职工双入口、职工登录与已发布量表查询，以及 B.1、B.2 各一道代表题的报告草稿演示。界面以医院蓝为主色，已在手机、平板、电脑和自助机模拟视口验证。门诊登记和患者会话的开发进展见 [第二周功能分支](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/tree/feat/week2-outpatient-portal)。

项目目标是接入全部 21 项工具，支持数据采集、人工核验、计分及综合报告。适用性、正式计分和报告审核按临床规则与权限执行。 [项目总需求](./项目构想总需求.md)

## 本地体验

使用 Node.js 22.12 或更高的 22.x 版本和 pnpm 10.26.2。在仓库根目录打开 PowerShell：

```powershell
Set-Location frontend
pnpm install --frozen-lockfile
if ($LASTEXITCODE -ne 0) { throw '安装前端依赖失败' }
$env:NEXT_PUBLIC_DATA_MODE = 'mock'
pnpm dev
```

打开终端显示的本机地址。首页可进入患者端、职工端或「体验评估样板」。职工端可用演示账号查看已发布量表。Mock 模式使用合成数据，可独立运行。

### 患者问卷朗读

进入患者端，选「传统问卷任务」，完成身份核验后打开问卷。在可填写的题目下点击「朗读本题」，浏览器会用中文读出题目及可见选项。点击「停止朗读」可手动停止。操作其他题目、切换问卷分组或离开问卷时，当前朗读会自动停止。

朗读使用浏览器的语音合成能力，在 Mock 和 API 模式下均可使用。浏览器不支持语音合成或朗读失败时，页面会显示提示，问卷仍可填写。

## 开发与验证

| 路径 | 内容 |
| --- | --- |
| `frontend/` | Next.js、React 和 TypeScript 页面，包含患者端、职工端和数据访问层 |
| `backend/` | FastAPI 服务、SQLAlchemy 模型、Alembic 迁移和测试 |
| `docs/` | 开发计划、接口和数据库设计 |
| `deploy/` | 安装与部署说明 |

前端在 `frontend/` 执行 `pnpm check`，运行测试、Lint、类型检查和构建。后端使用 Python 3.11 和 uv。真实服务模式需要 PostgreSQL 16、Redis 7 及隔离测试数据，启动和迁移步骤见 [工程指南](./AGENT.md)。职工登录和量表查询的复测方法见 [量表列表测试交接](./TESTING_SCALE_LIST.md)。

## 变更记录

### 2026-12-24 前端业务功能（C 方交付，`dev`）

| 编号 | 内容 | 位置 | 状态 |
| --- | --- | --- | --- |
| C1 | 任务列表按患者姓名/任务号本地搜索 | `/nurse/tasks`，`lib/taskListFilter.ts` | 已合入 |
| C2 | 医生报告审核列表排序（生成时间、版本号） | `/nurse/report-reviews`，`lib/reportListSort.ts` | 已合入 |
| C3 | 量表上传文件基础检查与中文错误提示 | `/nurse/config/scale-releases`，`lib/scaleUploadFile.ts` | 已合入 |
| C4 | 帮助中心（分类、搜索、可访问折叠） | `/help`，`components/help` | 已合入 |
| C5 | 操作说明、手工验收用例、测试包说明与截图 | `docs/acceptance/`，`frontend/tests/README.md` | 已交付 C1—C4、C6—C8 文档与截图；C2/C3 截图经仓库外 Mock 联调补齐，C6—C8 真实接口联调待 B1/B2 与集成环境 |
| C6 | 干预计划前端（版本链 + 四段编辑 + 提交/确认/退回/修订） | `/nurse/tasks/{id}/intervention-plans` | 已按 B1 契约重构，待 B1 进 dev 后联调 |
| C7 | 复评前端（批次列表/详情/结果对比/预约表单） | `/nurse/reassessments`、`/nurse/tasks/{id}/reassessments/new` | 已按 B2 实现校准并交付，待 B2 进 dev 后联调 |
| C8 | 报告归档前端（列表 + PDF 导出/下载/重试 + 导出明细） | `/nurse/report-archives` | 已按 B3/B4 实现校准并交付；B3/B4 已进 dev，待起后端做真实联调 |

前端测试基线：`pnpm -C frontend test` 46 个文件、271 项通过；检查命令 `pnpm -C frontend check`。手工验收步骤与实测记录见 [C5 手工验收用例](./docs/acceptance/C5手工验收用例.md)，功能操作说明见 [C5 操作说明](./docs/acceptance/C5操作说明.md)。

## 协作流程

从 `dev` 新建 `feat/...` 或 `fix/...` 分支。完成验证后，提交 Pull Request 合回 `dev`，并在描述中写明测试命令和结果。通过验收的版本从 `dev` 提交 Pull Request，由仓库所有者审核并合入受保护的 `main`。
