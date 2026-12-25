# 任务 C：C7/C8 消费契约与合成样例

- 目标：在 B2、B3/B4 契约尚未合入 dev 的情况下，先把 C7（复评）、C8（报告归档与导出）的前端消费口径、合成样例和离线校验做出来，B 侧合入后可直接开发，并提前暴露契约缺口。
- 依据：PR #34 head `bd1c20f` 的 `docs/api/B方接口契约.md` §3（B2，199–253 行）、§4（B3/B4，255–306 行）。
- 前置事实：`frontend/src` 检索 `reassessment`、`report-archives`、`export-jobs` 均为 0 命中，前端无相关实现；本任务不新增业务代码。

## 任务清单

- [X] 读 B2 全文（批次独立、不覆盖原任务、缺失值 null/missing_fields、6 个接口草案）
- [X] 读 B3/B4 全文（report_snapshot 追加字段、ReportArchiveItemDto、ExportJobDto、6 个导出接口、错误码）
- [X] 写 `docs/api/C7复评消费契约.md`（DTO、接口表、状态/取消/缺失值/预约表单规则、与 C6 耦合、待确认 4 项）
- [X] 写 `docs/api/C8报告归档消费契约.md`（DTO、接口表、列表/权限、版本绑定、进度与重试、旧快照、待确认 4 项）
- [X] 写合成样例 `docs/api/samples/c-reassessment-synthetic.json`（4 批次覆盖四态、4 工具、4 条对比项）
- [X] 写合成样例 `docs/api/samples/c-report-archive-synthetic.json`（6 归档项、4 个导出任务）
- [X] 写离线校验 `docs/api/samples/validate-c-c7c8-synthetic.mjs`（27 条正向 + 8 条负向注入）
- [X] 本地运行校验：正向 27/27、负向 8/8、exit 0
- [X] 更新 README 变更记录中 C7/C8 状态
- [ ] 开 PR 合入 dev
- [ ] 合并后删除分支并确认 dev 复跑

## 不做

- 不新增前端业务代码、不改 `contracts.ts`/`apiRepository.ts`。
- 不把离线样例校验写成真实接口联调通过。
- 不替代 C6 重构（仍等 B1 合入 dev）。
