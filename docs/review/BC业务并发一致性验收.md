# B/C业务并发一致性验收（A7）

基线dev `a2ccefd`，分支`test/bc-business-concurrency`。延续PR #66，补齐独立登录会话下的并发一致性及报告PDF状态消费，不修改临床算法和数据库结构，不发布main。

交付见[PR #67](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/67)，目标dev，main另待人工确认。

## 1 发现与修复

**复评建批与原任务采集可能发生数据库死锁。** 原工作流先锁父任务，新增复评子任务时再等待就诊外键锁；正式采集则先锁就诊，再等待同一父任务。受控重叠请求的真实PostgreSQL返回`psycopg2.errors.DeadlockDetected`。失败用例为`test_reassessment_creation_and_source_collection_use_same_lock_order`，不是仅根据源码推断。

`assessment_workflow_access.workflow_task`的写请求现统一为就诊→任务，等待后重新读取任务并复核归属；取消复评再按父任务→子任务加锁。保持读取、权限、幂等和历史边界，不通过放宽断言或跳过用例规避失败。

兼容性复核另发现，直接复用患者问卷的锁方法会附带“就诊仍在进行”校验，误拦既有出院后干预计划管理。新增失败用例后改为只锁就诊行，不迁移问卷专用业务限制；结束就诊的正式采集仍按原入口返回401，未重新开放采集。

**报告版本页未跟踪另一会话正在生成的PDF。** 后端正确返回同一pending任务，前端原先只查询一次，仍显示可点击的“生成归档PDF”，完成后不会自动显示下载入口。浏览器合成状态基线用例在等待“正在生成PDF”时失败。

报告版本页现提供有限串行只读轮询，每2秒查询、每轮最多30次。超限或查询失败保留真实状态并提供手动刷新。生成中不重复提交POST，失败重试沿用同一作业；换版本和离页取消查询及计时器，旧响应不得更新新版本。

## 2 真实PG/Redis/Cookie并发

`backend/tests/integ-test/test_bc_concurrency_live.py`为同一职工建立不同的Redis Cookie会话，不覆写鉴权。使用同步屏障、事件及实际文件渲染制造重叠请求；仅测试时间点受控，不替换数据库、事务、API响应和成功PDF。

| 场景 | 断言 |
| --- | --- |
| 相同/不同内容同时新建计划 | 相同内容复用一条计划；不同内容只一方成功，另一方409；仅一条新建审计 |
| 同锁版本提交不同修改 | 一方成功、一方409；最终内容与成功响应一致，无静默覆盖 |
| 医生同时确认/退回 | 仅一个决定生效，历史只追加一次 |
| 同/不同原因同时修订 | 不重复创建V2，V1确认历史保持不变 |
| 医生同时签署/退回报告 | 一方成功、一方409；快照哈希不变 |
| 同请求键同时建立复评 | 相同内容复用一个批次/子任务；不同内容409 |
| 复评取消与正式采集 | 只允许取消或采集一方生效，不生成“已取消且有新采集” |
| 建批与原任务追加采集 | 无死锁、两个请求成功；复评基线固定为建批时旧提交，原任务追加不覆盖基线 |
| 重叠请求导出同一快照 | 同一作业、一次实际渲染、一份受保护文件和一次成功审计；生成中越权查询仍403 |
| 失败后两会话同时重试 | 仅一次重试和一次成功生成，沿用原作业，attempt_count为2 |
| 已结束就诊的兼容性 | 保留既有职工干预计划管理范围，不重新开放正式采集 |

修复后专项14项通过。测试仅删除自己创建的合成患者、子任务、文件及审计，不清空共享测试库。

## 3 前端与浏览器

新增轮询单元用例9项，覆盖pending→running→succeeded、终态/空状态停止、上限不冒认成功、失败中断、旧版本迟到响应、已取消任务不请求、离页立即清除计时器。

`frontend/tests/browser/report-pdf-progress.mjs`明确使用合成状态响应，覆盖已有pending、创建后pending、生成失败重试、查询失败手动刷新、切换报告版本5种情况，每种运行6视口，共30项。验证无需重载即可显示真实成功状态、生成中按钮禁用、无额外POST、离页停止查询，脚本错误0。这部分是UI异步消费验证，不冒称真实数据库端到端。

另重新运行`test_bc_business_live.py`两个完整应用用例：真实Cookie/PG/Redis、计划退回/确认/修订、复评独立采集及0分、报告签署/实际PDF生成下载，六个业务页面36项视口检查通过。生成中的后端返回及唯一文件由前述真实并发用例另行验证。

截图与统计见[PDF进度附件](assets/pdf-progress/results.json)。

最终全量后端549项通过、2项按独立浏览器开关跳过；14项并发/兼容性用例已包含在549项内。
真实业务浏览器另跑2项通过。前端271项通过，Lint无错误（2条既有未使用参数警告）、类型检查及API模式生产构建通过。
汇总见[验证结果](assets/pdf-progress/verification.json)，真实业务视口统计见[36项记录](assets/pdf-progress/bc-business-results.json)。

## 4 复现与边界

使用既有隔离服务配置，设置`TEST_WEEK2_LIVE_SERVICES=1`后，在backend执行：

```powershell
.venv/Scripts/python.exe -m pytest tests/integ-test/test_bc_concurrency_live.py -v --tb=short -o faulthandler_timeout=30
```

后端全量回归另开启`TEST_B_P0_POSTGRES=1`及隔离`TEST_DATABASE_URL`，严禁指向生产库。前端执行`pnpm test`、`pnpm lint`、`pnpm typecheck`和API模式`pnpm build`。启动3000后，用独立QA环境中的playwright-core和本机Edge：

```powershell
# NODE_PATH指向独立QA依赖，BROWSER_OUTPUT指向合成截图目录。
node tests/browser/report-pdf-progress.mjs
```

真实业务浏览器命令、8317测试服务和清理沿用[上轮验收](BC新增业务端到端与多设备验收.md)。构建前停止旧Next服务，全部结束后停止本次前后端及本机隔离服务。

这不是生产压测或所有调度组合的穷举证明，不给出未经测量的吞吐指标。视口验证不等同真机；医院资质、临床操作、正式文书、模型供应商和main发布保留既有确认边界。未请求真实模型、未使用真实患者资料。
