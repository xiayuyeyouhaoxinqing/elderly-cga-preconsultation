# AI候选并发核对保护

从dev新建fix/ai-candidate-concurrency。候选ID可被原地更新，单靠ID和值不能证明操作者看到的是当前原话和置信信息。本轮增加核对快照摘要，确认期间锁定相关行，保持正式固定计分及已成功请求的重放。

- [X] 先验证旧快照的值/原话/置信度/选项变化、双会话重复确认。
- [X] 候选查询返回review_hash，确认请求携带逐题ai_candidate_hashes；新增确认缺少摘要或摘要不符返回409，手工采集不要求摘要。
- [X] 前端采用候选时固定ID与摘要，不在保存前自动刷新摘要；抽取选项写入共用父答案锁，避免检查与保存之间发生变化。
- [X] 回归、契约及记录已同步，本机服务已停止，经[PR #71](https://github.com/xiayuyeyouhaoxinqing/elderly-cga-preconsultation/pull/71)交付dev，具体合并状态以PR为准，main保持不变。

只使用隔离合成数据和真实PG/Redis，不调用真实模型，不变更量表临床规则或数据库结构。
