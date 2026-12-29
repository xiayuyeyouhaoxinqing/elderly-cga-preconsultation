# AI候选并发核对保护

基线dev `7bc647b`，分支`fix/ai-candidate-concurrency`。不改变临床计分、人工确认职责及数据库结构，不调用真实模型。

交付见[PR #71](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/71)，目标dev。

## 问题与实现

真实PG/Redis/Cookie用例复现：同一候选ID及答案值不变，置信度、原话文本或ASR变化后，旧页面仍可提交成功。ID和值核对不足以证明职工核对了当前证据。

候选接口现返回`review_hash`及同一快照的`review_sources`。摘要覆盖答案、置信信息、选项快照、引用原话及工具版本；页面采用候选时固定ID和摘要，直接展示快照原话，不再另取可能已变化的对话历史来搭配候选。保存前不会自动刷新摘要。

新确认请求发送逐题`ai_candidate_hashes`。缺失、题目范围不一致或摘要变化均409，需重新加载并人工核对；拒绝时不追加正式提交。旧版客户端仅发送ID的新确认也会409，升级时需同时发布前后端。普通手工采集不要求摘要，既有成功旧请求仍按原输入指纹重放，不修改旧数据。

确认过程按稳定顺序锁定绑定事件、候选答案、选项和原话，直到正式提交事务结束。抽取选项更新先锁父答案，防止确认期间改写选项；重复相同确认复用原提交。最终来源仍为职工核对，保留0分与原有固定规则。

正式计分记录的calculation_detail同时保存ai_candidate_ids与ai_candidate_hashes，便于追溯本次核对快照；不额外复制原话正文。该入库元数据另有真实双会话用例复核。

复核还发现新增原话展示需限制范围，已补充同会话查询，仅向页面投影未删除的患者消息。跨会话引用、删除消息及AI消息均不作为患者原话展示，确认仍拒绝无效证据。

## 验证

新增11项真实PG/Redis专项：置信度、文本、ASR、引用和选项标签变化；缺少摘要；两份真实Redis会话重复确认只生成一条正式记录；确认事务内并发更新等待行锁，正式记录保留已核对置信度；跨会话、删除及AI消息不泄露到快照。合法变化在重新核对后可保存，0分保留。另回归上轮11项证据用例。

前端增加仓储协议测试。浏览器采用明确的合成响应，验证390px及1440px下采用旧快照→409保留输入→重新加载核对→成功提交，断言提交旧摘要、0值及零独立历史请求，脚本错误为0。真实数据库并发由上述后端用例独立验证，不将合成浏览器响应冒认为真实端到端。

## 复现与边界

最终结果：后端全量571通过、2个独立浏览器开关跳过；其中包含新增11项并发/隔离用例。证据专项合计22通过，计分记录保存核对摘要另补充复测通过。前端272项通过，Lint无错误（2条既有警告）、类型检查及API模式生产构建通过。手机390px和电脑1440px合成浏览器流程通过，零脚本错误。

截图、浏览器统计及汇总见[验收附件](assets/ai-candidate-review/verification.json)。已同步C方PR #69/#70的文档及截图，仅文档差异，无业务代码覆盖。

按既有隔离配置启用`TEST_WEEK2_LIVE_SERVICES=1`，在backend执行：

```powershell
.venv/Scripts/python.exe -m pytest tests/integ-test/test_ai_candidate_concurrency_live.py tests/integ-test/test_ai_evidence_live.py -v --tb=short
```

前端运行`pnpm test`、`pnpm lint`、`pnpm typecheck`及API模式生产构建。启动3000后，用独立playwright-core/Edge执行`node tests/browser/ai-candidate-review.mjs`，通过`NODE_PATH`和`BROWSER_OUTPUT`指定QA依赖和合成截图目录。

本轮不是生产压测或所有数据库管理员直接改表行为的穷举证明。真实模型与语音供应商、实体设备、临床资质及main发布仍需后续验收；main不在本轮改动范围。
