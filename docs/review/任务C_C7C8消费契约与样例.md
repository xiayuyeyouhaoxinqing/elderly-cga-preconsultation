# 复查：C7/C8 消费契约与合成样例

## 交付内容

| 文件 | 说明 |
| --- | --- |
| `docs/api/C7复评消费契约.md` | C7 复评前端消费契约：4 态批次、工具 3 态、缺失值、预约表单、与 C6 耦合、待确认 4 项 |
| `docs/api/C8报告归档消费契约.md` | C8 归档与导出消费契约：列表权限、版本绑定、幂等、轮询与重试、旧快照、待确认 4 项 |
| `docs/api/samples/c-reassessment-synthetic.json` | 4 个批次（scheduled/in_progress/completed/cancelled）+ 4 条对比项 |
| `docs/api/samples/c-report-archive-synthetic.json` | 6 个归档项（signed/draft、已签后出新草稿）+ 4 个导出任务（failed/running/succeeded/次数用尽） |
| `docs/api/samples/validate-c-c7c8-synthetic.mjs` | 27 条正向断言 + 8 条负向注入 |

## 验证记录

```
node docs/api/samples/validate-c-c7c8-synthetic.mjs
正向 27/27 通过；负向 8/8 生效
exit=0
```

关键断言：`total_score=0` 保留为 0 且 `total_score=null` 必须伴随 `missing_fields`；`score_change=0` 与 `null` 分列；`version_diff=null` 与版本变化并存；cancelled 批次不可取消；从未签署项不可导出；`can_retry` 与 `attempt_count<max_attempts` 一致；非 succeeded 任务无文件。

## 范围与限制

- 仅文档与离线样例，未新增前端业务代码；`reassessment`/`report-archives`/`export-jobs` 在 `frontend/src` 仍为 0 命中。
- 未运行 `pnpm check`：改动不含 TS/TSX，`pnpm test` 基线不受影响。
- 样例为服务端 snake_case，前端映射为 camelCase，字段名以 B 契约原文为准。
- 契约缺口已写入两份文档的「待确认」：C7 的 `tool_codes` 可否为空、`scheduled_date` 边界、列表分页、`in_progress` 触发条件；C8 的列表分页、`state=all` 下 Word 权限、跨版本任务汇总、大文件下载进度。

## 依赖阻塞（未变）

- C6 重构等 B1（PR #34）；C7 开发等 B2；C8 开发等 B3/B4。#34 截至本次复查仍 open、head `bd1c20f`、最后一条评论为 C 方 09:08 的 B7/B8 反馈，A/B 未回复。
