# B/C新增业务端到端与多设备验收

## 1 交付范围与整合来源

本轮从 dev `833428b` 新建 `test/bc-business-e2e`，整合 B 方分支 `feat/b3-b4-report-pdf` 的 `9fd5b8e`。PR #55、#56 已经合并，但其目标仍为功能分支，不能据此认定 dev 已有这些业务。整合包含报告来源聚合、服务端中文 PDF、归档下载、业务操作记录及默认关闭的门诊 AI 入口。

保留 dev 的 C6 结构化问题/目标/措施/转诊表单、C7 独立复评页面、C8 归档页面，以及 A 方路径限制、受保护文件完整性、历史回放和移动导航修复。本轮不改变量表临床规则，不新增数据库迁移，不进入 main。

## 2 审查与修复

1. B 方旧分支中的扁平干预表单早于 C6 正式版本。解决冲突时保留 C6 四段结构、历史序号和并发令牌的区分，不将复杂计划压平。
2. 真实后端操作人快照使用 `staff_name`，C6/C7 仓储曾读取 `name`。先以真实字段样例重现姓名为空，再修正 DTO 和映射。
3. B1 支持转诊的 `problem_index`，C6 编辑时原先会丢弃。补齐 DTO、领域模型、表单、请求、Mock、范围校验和删除问题时索引调整；保留有效索引 0。回归覆盖已有转诊的读写，并通过真实浏览器退回重提验证关联仍在。
4. 320px 干预页的长计划编号横向溢出。改为局部可换行，并将桌面网格内容列设为 `minmax(0,1fr)`。六个新增业务页面同时提供长编号换行和至少 44px 的按钮高度，复评列表底部信息可折行。
5. 医生决定历史按后端 `confirmed/returned` 显示中文。保留最新服务端能力、锁版本和责任范围校验，不靠前端隐藏按钮代替权限。

## 3 实际验证

| 验证 | 实际结果 |
| --- | --- |
| 整合后的后端单元/集成回归 | 534通过、1跳过；已开启真实PostgreSQL与Redis相关隔离回归，旧P1浏览器用例按其独立开关跳过 |
| 新增真实Cookie联合验收 | `test_bc_business_live.py` 的接口用例与浏览器用例分别验证完整应用，不覆写鉴权依赖、不合成业务HTTP响应 |
| 前端 | 262项测试通过，Lint无错误（已有2条未使用参数警告），类型检查通过，API模式生产构建通过 |
| 业务多设备 | 6页面×6视口，共36项；390×844手机、820×1180平板、1440×960电脑、1080×1920自助机、320×640窄屏、844×390横屏 |
| 报告阅读 | 只读合成21工具报告，126项目录/视口检查，无写入 |
| 浏览器A4打印 | 默认与大字模式各11页；21工具齐全、无空白页、无文字越界，阅读控件不打印，两份分页与文本相同 |

接口用例实际执行：职工登录；计划创建、提交、医生退回、过期锁409、再次提交与确认、追加修订；无权限职工403；复评创建独立子任务、两侧实际0分及差值0、原任务提交保持不变；固定报告来源和签署；缺少字体造成真实导出失败、恢复字体后重试成功；未授权下载拒绝、实际中文PDF文本读取；归档责任范围与业务操作记录检查。

浏览器实际执行：真实职工Cookie登录，C6创建及编辑四段计划、退回重提、医生确认和修订；C7页面排期创建复评、跳转独立采集任务、读取前后对比和列表；医生审核列表签署报告；C8搜索、导出、浏览器下载实际PDF并展开导出详情。复评的固定计分通过真实HTTP采集接口提交，不冒称已逐题操作全部量表浏览器表单。

截图及原始视口统计见 [验收附件](assets/bc-business/results.json)。截图均为隔离合成资料；报告仅为工程验证，不作为临床报告。

新增两个用例最终均通过；36项视口统计同时记录无页面横向溢出、无裁切输入、无低于44px的业务按钮。
本轮Git交付见[PR #66](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/66)，目标为dev。

## 4 复现入口

先按现有部署说明配置隔离PostgreSQL 16及Redis 7。后端 `uv sync --frozen --extra dev` 使用锁定的ReportLab与pypdf；Windows默认读取黑体，Linux使用镜像内文泉驿，或通过 `APP_FILES__REPORT_PDF_FONT` 配置已授权的TTF/TTC字体。

后端完整回归：

```powershell
Set-Location backend
# 配置APP_DATABASE__*、APP_REDIS__*为隔离服务，不使用生产数据。
$env:TEST_WEEK2_LIVE_SERVICES='1'
$env:TEST_B_P0_POSTGRES='1'
# TEST_DATABASE_URL同样只能指向本机隔离测试库。
.venv/Scripts/python.exe -m pytest tests/unit-test tests/integ-test -m 'not real_llm' -v --tb=short
```

浏览器联合验收需要独立QA环境中的`playwright-core`和本机Edge；可通过`NODE_PATH`及`BROWSER_EXECUTABLE`指定，不将QA浏览器加入生产依赖。先在frontend执行：

```powershell
pnpm test
pnpm lint
pnpm typecheck
$env:NEXT_PUBLIC_DATA_MODE='api'
$env:NEXT_PUBLIC_API_BASE_URL='http://127.0.0.1:8317'
pnpm build
pnpm start --hostname 127.0.0.1 --port 3000
```

在配置好隔离服务的另一个后端终端执行：

```powershell
$env:TEST_WEEK2_LIVE_SERVICES='1'
$env:TEST_BC_BROWSER='1'
# BROWSER_OUTPUT可指定本次合成截图/PDF/JSON的输出目录。
.venv/Scripts/python.exe -m pytest tests/integ-test/test_bc_business_live.py -v --tb=short
```

测试自身临时监听8317，在退出时停止；前端3000由启动者停止。固定测试端口仅用于本机验收，不进入生产配置。旧生产服务必须在重新构建前停止，禁止复用旧Next进程读取新构建。

打印验证：在frontend运行`node tests/browser/report-reading.mjs`，再从仓库根目录用独立QA Python执行`python frontend/tests/browser/check-report-print.py --directory <BROWSER_OUTPUT>`。

## 5 验收边界

这是Edge浏览器视口与实际HTTP服务联合验收，不替代iOS Safari、Android WebView、实体自助机外设及院内网络的现场验收。门诊AI保持默认关闭；本轮后端回归包含受控模型失败、重试及核对候选等用例，未请求真实模型，不声称真实供应商、语音和临床问诊已经验收。

风险等级为空时维持“未记录/不可比”，不从0分推造临床等级。医院正式文书、资质审批及生产部署仍须按既有边界确认。main保持人工发布；本分支仅在验证通过后整合dev。
