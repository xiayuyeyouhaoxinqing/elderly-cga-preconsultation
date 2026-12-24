# 任务 C：B7/B8 消费契约与合成样例 交付说明

时间：2026-12-24。分支 `docs/c-b7b8-consumption-contract`（基线 dev `5757421`），对应 A 方 `docs/prompts/C方_34消费契约修改提示词.md`。

## 1 结论

前端**暂无** B7 任务进度与 B8 现场记录的消费实现。本批不新增前端运行代码，交付消费契约说明、独立合成样例和离线校验脚本；未把旧 `standard-tools` 采集页冒充为 B7 消费，也未以合成样例推断接口已上线。

采用 B 方 PR #34 head `bd1c20f` 的 `TaskProgressDto` / `ToolProgressItemDto` / `FieldRecordDto` 草案，以及 A 方 `cga.tool-execution.v1` 的 `ToolResult` / `DispositionDecision` / `EvidenceRef`。

## 2 交付物

- `docs/api/C方B7_B8消费契约.md`：状态声明、现有代码盘点、前端 DTO 草案、三处口径规则、展示映射表、`bd1c20f` 差异复核、未来接入位置。
- `docs/api/samples/c-tool-progress-synthetic.json`：8 项用例。
- `docs/api/samples/validate-c-tool-progress.mjs`：离线断言脚本。
- `docs/plan/任务C_B7B8消费契约与样例.md`：计划与勾选。

## 3 三处口径的对应位置

| 口径 | 契约说明 | 样例用例 | 校验断言 |
| --- | --- | --- | --- |
| 例外原因 trim 后非空 + 词典 + 服务端操作员与时间 | §3.1 | cga_b03 拒绝、cga_b17 不能完成、cga_b06 不适用 | `例外原因非空且原因码匹配词典`、`操作员快照与带时区时间由服务端字段承载` |
| `evidence_refs` 为 `[{kind,id}]`；不适用须 rule_ref + ≥1 证据 | §3.2 | cga_b06 双类型证据与 `rule_ref` | `证据为类型化引用，未降级为 ID 数组`、`不适用须有规则引用与至少一条证据`、`互选须在允许配对组内` |
| 结果/流程/例外分离，0 分保持 0 | §3.3 | cga_b13（0 分）、cga_b16（未采集）、cga_b18（未触发）、cga_b07（非评分）、cga_b19（待复核） | `覆盖有效 0 分结果`、`覆盖未触发且分值保持 null`、`覆盖非评分结果且分值为 null`、`覆盖未采集`、`流程完成不等于已计分`、`applicability 与 disposition 分离`、`结果内层 disposition 固定为 null` |

## 4 校验结果

正向：

```
node docs/api/samples/validate-c-tool-progress.mjs
→ 16/16 项通过，exit=0
```

负向（临时破坏样例后恢复）：

```
reason_text 置为空白；cga_b06 rule_ref 置空、evidence_refs 改为 [90011]；cga_b13 total_score 改为 null
→ 4 项 FAIL（0 分缺失、原因空白、证据退化、不适用缺 rule_ref），12/16 通过，exit=1
恢复后 → 16/16 通过
```

说明：0 分仍为 0、null 不被当作 0、未触发保留 null、非评分不补造分值、空白原因与不完整不适用依据被拦截、类型化证据不被映射为文件下载。

## 5 与 B 方 `bd1c20f` 的差异复核

A 方复核基于 `392ac88`，记录三处差异；按 `bd1c20f` 重读 `docs/api/B方接口契约.md` §1 与 `docs/api/samples/b-task-progress-synthetic.json`，三处均已修订（原因非空、证据类型化、结果/流程/例外分离），并补齐拒绝、不能完成、有效 0 分用例。C 方样例另加 `requires_clinical_review` 一项，验证「流程完成 ≠ 已确认」。

## 6 未实现与限制

- 未实现 B7 进度页、B8 现场记录页、附件上传下载、Mock 演示数据；接入位置见契约 §7。
- 未跑 `pnpm check`：本批无前端代码改动，不制造无意义绿灯。
- `payload` 字段表、`field:record` 角色映射、患者侧 `progress` 可见性待 A/B 确认。
- 离线校验不是真实 API 联调，不启动 PostgreSQL/Redis，不写库。
