# B1 干预计划与 B2 复评后端

任务归属由服务端检查。责任护士或评估员维护计划和复评，已分派的医生确认或退回计划。列表按当前职工可访问的任务过滤。

## 干预计划

- `POST /api/tasks/{task_ref}/intervention-plans` 创建任务的第一份草稿。路径接受任务 ID 或业务编号；`GET /api/intervention-plans?task_id=&state=` 的 `task_id` 只接受数字 ID。
- `GET /api/intervention-plans/{id}` 查看具体版本，`GET /api/intervention-plans/{id}/revisions` 查看整份计划的历史。
- `PUT /api/intervention-plans/{id}` 编辑，`POST .../{id}/submit` 提交，`POST .../{id}/decision/{confirm|return}` 由医生填写 `note` 处理。请求的 `expected_version_no` 取最新响应的 `lock_version`，用于检测同一计划版本内的并发修改。响应的 `version_no` 表示历史版本序号。发生冲突后刷新。
- `POST .../{id}/revisions` 从最新的已确认版本创建新草稿，传入 `revision_reason`。确认和退回均保留职工、时间和意见；重复提交相同医生决定返回已有结果。
- `problems`、`goals`、`measures`、`referrals` 保持独立数组。目标和措施可通过零起始的 `problem_index` 关联本版本问题。编辑时提交整份草稿。

## 复评

- `GET /api/reassessments/options?source_task_id=` 返回原任务绑定的可选标准工具、已确认计划版本和建议复评日期。B1 的 `reassessment_date` 只提示排期，确认计划不会创建批次。
- `POST /api/reassessments` 接收 `source_task_id`、可选的 `source_plan_version_id`、`scheduled_date` 和 `tool_codes`。独立排期时传不同的 `request_key`，同一请求的重试沿用原键；未传键时以请求内容判定重复提交。日期按项目所在的中国标准时间校验。
- `GET /api/reassessments` 查列表，`GET /api/reassessments/{id}` 查详情，`GET .../{id}/comparison` 对比，`POST .../{id}/cancel` 取消尚无采集记录的批次。
- C7 使用返回的 `collection_task_id` 进入既有问卷或标准工具采集，详情一并提供每项的原实例和复评实例 ID。复评实例使用原任务绑定的量表版本，原任务与历史报告独立保留。历史基线在批次创建时截取；当前结果取复评子任务的实际提交。只有相同版本和计算器的有效数值结果才给出分差，缺失值单独列出。
