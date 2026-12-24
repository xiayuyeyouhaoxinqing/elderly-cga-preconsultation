# B7/B8与A方执行契约对齐

对照B方#34草案（392ac886）与已合入#41。本文件只冻结A方给B/C的三条边界和可验证样例，不表示B/C已同步或B7/B8已实现。B/C需在#34及各自消费代码/样例中确认同步后，再设计入库与迁移。

1. 拒绝、不能完成、不适用均要求非空且去除空白后仍有内容的`reason_text`，以及匹配的`reason_code`、服务端操作员和带时区时间。删除“原因可空”的旧约定。
2. `evidence_refs`统一为`[{kind,id}]`，类型沿用#41 `EvidenceRef`，不能是文件ID数组；`protected_file`只是其中一种。`not_applicable`另需非空`rule_ref`与至少一条证据，互选只能采用标准允许的配对。`evidence_files`可以作为展示摘要，但不能替代证据关联。B8负责验证引用存在、版本与对象权限。
3. 采集结果、流程进度和例外处置分别建模：`collection_result`沿用#41 `ToolResult`，`collection_state`表示待采集/采集/待现场/待复核/完成，`disposition`为#41 `DispositionDecision|null`。适用性另设`applicability`，人工覆盖另记依据；不得把`not_applicable/refused/cannot_complete`混入采集状态枚举，不以`if(total_score)`判断有结果。0分、null和未触发分别保留。

给B方的进度项建议采用以下独立字段（正式B响应还需B/C确认；不是新上线接口）：

```text
ToolProgressItemDto {
  tool_code: string
  applicability: pending_rule | applicable | not_applicable
  collection_state: pending | in_progress | pending_onsite | pending_review | completed
  collection_result: ToolResult | null
  disposition: DispositionDecision | null
  override_reason: string | null
}
```

`manual_override`是决策来源，不是适用性；处置存在不等于采集完成。合法处置是否满足路径终止由B7规则明确决定，且须保留“未采集/例外终止”而非伪造得分或确认。报告签署保持独立。服务端不得信任客户端的操作员、时间或证据权限。

合成样例见[samples/tool-progress-alignment-synthetic.json](samples/tool-progress-alignment-synthetic.json)，包含有效0分待复核、拒绝、不能完成、不适用（混合类型证据）和未采集；样例用#41模型自动校验。B方修改其`b-task-progress-synthetic.json`和数据设计，C方同步消费DTO/Mock与展示，完成后在#34说明同步提交号及验证结果。A不代为宣称他们已确认。
