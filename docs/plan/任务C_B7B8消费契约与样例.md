# 任务 C：B7/B8 消费契约与合成样例（A 方 #34 提示词）

时间：2026-12-24。分支：`docs/c-b7b8-consumption-contract`（基线 dev `5757421`）。

## 1 目标

按 A 方 `docs/prompts/C方_34消费契约修改提示词.md` 与 `docs/api/B7_B8与A方执行契约对齐.md`，就 B7 任务进度、B8 现场记录给出 C 方前端消费口径，并提交与 B 方 #34（`bd1c20f`）一致的独立合成样例与离线校验。不重构 C6，不改动 C1—C4 代码。

## 2 范围与判定

- 前端检索 `progress_stage|collection_state|applicability|disposition|evidence_refs` 为 0 命中；`standardToolRepository` 仅覆盖旧 `standard-tools` 采集录入，`ToolResultHistoryCard` 为知情同意/宣教卡片。判定：**暂无 B7/B8 消费实现**，本批不新增前端运行代码，只交付消费契约说明、合成样例、离线校验。
- 不实现 B8 现场记录表单：`payload` 字段表未由 A 给出；不实现附件上传下载：`field:record` 权限角色映射未定。
- 不改 C6 干预计划（等 B1 合入 dev 后另开分支）。

## 3 交付清单

- [X] `docs/api/C方B7_B8消费契约.md`：采用版本、前端 DTO 草案、三处口径消费规则、展示映射、与 `bd1c20f` 差异复核、未来接入位置。
- [X] `docs/api/samples/c-tool-progress-synthetic.json`：8 项用例（0 分待复核、待临床复核、未触发、非评分、未采集、拒绝、不能完成、不适用含双类型证据与互选）。
- [X] `docs/api/samples/validate-c-tool-progress.mjs`：16 条离线断言，覆盖原因非空与词典、证据类型化、不适用依据、0/null/未触发分离、`completed` 不等于已计分。
- [X] 正向校验 `node docs/api/samples/validate-c-tool-progress.mjs` → 16/16 通过；负向校验（空白原因、`evidence_refs=[90011]`、去规则引用、0 分改 null）→ 4 项 FAIL、exit 1。
- [X] `docs/review/任务C_B7B8消费契约与样例.md`：验证记录与限制说明。
- [X] PR #50 已提交并勾选本条：`https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/50`。

## 4 验证与边界

- 离线样例校验不等于真实接口联调：未启动后端，未写库，未证明 B7/B8 已上线。
- 本批无前端代码改动，未跑 `pnpm check`；如后续接入实现，再按仓库要求跑前端检查与桌面验证。
- 未决项（已随 #34 回复提出）：患者侧 `progress` 可见字段裁剪、B8 `payload` 字段表、`field:record` 角色映射。
