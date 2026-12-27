# B3 报告聚合与 B4 服务端 PDF 归档

- [X] 核对现有报告签署、P1 现场版本、B1 已确认计划和 P0 导出状态机。
- [X] 冻结预问诊、量表、现场和计划来源，保留旧版本读写兼容。
- [X] 接入归档、服务端 PDF、受控下载与失败重试。
- [X] 验证签署快照、中文、长文分页、权限和幂等。

从 PR #54 的同一文件树继续。沿用报告签署与受保护文件表，业务数据库无新增迁移。PDF 使用嵌入的 TrueType 中文字体、共享 Word 报告内容和 A4 排版。PDF 生成使用导出任务行锁，在一次本地事务内完成状态与审计写入，生成进程中断后待执行任务可重新领取。

## 接口交接

| 接口 | 行为 |
| --- | --- |
| `GET /api/report-archives` | 按 `keyword` 搜索患者姓名、任务号或报告编号。支持 `patient_id`、`state=signed\|all`、`limit`、`cursor`。默认查询存在可见签署版本的任务。按 `latest_revision_id` 降序，下一页将上一页末项的 `latest_revision_id` 传为 `cursor`。 |
| `POST /api/report-versions/{revision_id}/exports` | 传 `{ "export_type": "pdf" }` 或 `{}`。同一签署版本复用同一任务，返回任务状态和尝试次数。 |
| `GET /api/report-versions/{revision_id}/exports/latest` | 指定报告版本最近的任务，尚未创建时 `data` 为 `null`。 |
| `GET /api/export-jobs/{job_id}` | 查询 `state`、`error_code`、`error_message`、`file` 和 `capabilities`。 |
| `POST /api/export-jobs/{job_id}/retry` | 重试失败且仍有剩余次数的任务，继续使用原任务 ID。 |
| `GET /api/export-jobs/{job_id}/download` | 校验版本访问权限及文件完整性，返回 PDF 附件并记录下载审计。 |

归档索引按任务返回 `latest_revision_id` 与 `signed_revision_id`。预览或下载时使用用户选中的版本 ID。导出请求可以在当前请求内完成。若返回 `pending` 或 `running`，可以查询任务状态。旧签署版本可直接生成 PDF，旧快照里缺失的聚合字段采用空值或空列表。

服务端镜像安装文泉驿正黑。独立部署可在 `files.report_pdf_font` 指定覆盖报告中文字的 TrueType 字体文件。字体或存储故障记为可重试的导出失败。

## 验证记录

- 后端回归共 76 项通过，包含 PostgreSQL 16.16 上的迁移、报告和导出集成测试。PDF 解析验证中文、嵌入字体、A4 分页及签署后内容固定。
- 前端 Vitest 共 209 项通过，TypeScript 检查和 Next.js 生产构建通过。ESLint 有两项既有警告。
