# 前端测试包说明

运行环境：Node.js 22.12+、pnpm 10.26.2。在仓库根目录执行：

```powershell
pnpm -C frontend test        # 只跑单元测试
pnpm -C frontend check       # test + lint + typecheck + build
```

本批验证（基于`dev` @ `7bc647b`）：**46 个测试文件、271 项通过**。浏览器验收另行统计。

## 1 测试范围

只覆盖**纯函数与规则**，不渲染 React 组件、不访问网络、不启动后端：

- 关键词/条件筛选、排序、文件检查、表单校验、权限判定、结果文案映射；
- 数据映射与状态归一化（如报告状态、结构化答案、代答来源）；
- Repository 的 Mock 实现契约（`tests/repositories/`）。

页面布局、可访问性与真实交互走手工验收，见 `docs/acceptance/C5手工验收用例.md`。

## 2 文件清单

| 文件 | 覆盖内容 |
| --- | --- |
| `taskListFilter.test.ts` | C1 任务列表关键词归一化、单条匹配、状态+关键词组合 |
| `reportListSort.test.ts` | C2 四种排序、稳定排序、缺失时间置底、不改原数组 |
| `scaleUploadFile.test.ts` | C3 空文件、超限、非 UTF-8、空白、JSON 语法与 BOM |
| `helpFaq.test.ts` | C4 分类+关键词取交集、大小写与空格处理 |
| `interventionPlanForm.test.ts` | C6 措施必填、序列化与保存体字段 |
| `reassessmentForm.test.ts` | C7 复评状态文案、预约日期校验、工具多选、分数/等级变化与缺项标签 |
| `reportArchiveForm.test.ts` | C8 版本对照、导出禁用原因、尝试次数、字节/hash 格式化、cursor 分页与关键词匹配 |
| `reportStatusFilter.test.ts` | 报告状态筛选与计数 |
| `reportContentRender.test.ts` | 报告内容分段渲染规则 |
| `reportResultText.test.ts` | 结果文案（含 0 分与空值区分） |
| `scalePreviewSearch.test.ts` | 已发布量表检索 |
| `staffPermissions.test.ts` | 权限码判定与演示角色集合 |
| `standardTemplateUploadCompatibility.test.ts` | 21 份标准模板的读取兼容 |
| `standardToolDraft.test.ts` | 标准工具草稿与条件题清理 |
| `structuredAnswer.test.ts` | 结构化答案归一化 |
| `patientVoicePresentation.test.ts` | 患者语音呈现规则 |

`tests/dialogue/`、`tests/repositories/` 等子目录为既有模块测试，随对应功能维护；新增测试放在同一目录结构下。

## 3 数据约定

- 全部使用**合成数据**与虚构姓名、工号，不含真实患者信息。
- 不依赖时间与网络：涉及日期的用例固定传入字符串，避免本机时区造成抖动。
- 不 mock `Date.now()` 之外的全局对象；需要时用参数注入。

## 4 新增测试

1. 优先测纯函数：把判断逻辑抽到 `src/lib/*.ts`，组件只做状态与渲染。
2. 一个文件对应一个模块，`describe` 用中文场景名，`it` 写可观察结果。
3. 断言要能区分「0」与「空」：涉及分数、条数时用严格相等，不用真值判断。
4. 提交前跑 `pnpm -C frontend check`，确认 test/lint/typecheck/build 全部通过。

## 5 不在覆盖范围

以上单元测试不覆盖真实接口联调、越权与并发、数据库迁移、设备实机、PDF打印与文件下载、浏览器兼容性矩阵。

## 6 A5浏览器回归补充

报告版本页异步PDF用`tests/browser/report-pdf-progress.mjs`验证，先构建并启动API模式前端3000，
通过NODE_PATH指定独立playwright-core，BROWSER_OUTPUT指定合成目录。五种状态流程×六视口，
不访问真实数据库；真实Cookie/PG/Redis并发与唯一PDF由后端`test_bc_concurrency_live.py`验证。

B/C业务新增真实Cookie/PG/Redis端到端脚本为`tests/browser/bc-business-live.mjs`，必须由后端
`tests/integ-test/test_bc_business_live.py`提供隔离fixture及8317服务，不可直接对正式系统运行。
前端需以API模式连接8317并在3000启动，六页面×六视口检查正文不溢出、输入不裁切、按钮高度至少44px。
完整命令和业务覆盖见`docs/review/BC新增业务端到端与多设备验收.md`。

患者问卷路径另用`tests/browser/patient-path.mjs`：六视口检查受限/专业题目隐藏、0值保存、
409错误、取消重新加载保留输入、更新范围后无可填写项不冒认完成。
所有API由合成夹具拦截，仅允许两次内存模拟草稿请求，不连接实际业务服务；依赖及构建方法同下。

补充：A5共用职工导航使用 `tests/browser/staff-navigation.mjs` 自动浏览器验证，
拦截只读合成API响应，拒绝写请求；与以上纯函数单元测试分开统计。
先以 `NEXT_PUBLIC_DATA_MODE=api`、`NEXT_PUBLIC_API_BASE_URL=http://127.0.0.1:3000`
构建并启动隔离本机前端，再使用已安装的playwright-core和Edge运行该脚本。
可通过NODE_PATH指定独立QA依赖目录，BROWSER_OUTPUT指定截图/JSON结果目录。
覆盖7种视口、导航尺寸、权限过滤、Enter/Space/Escape、未保存离场取消与确认；
不启动后端、不验证真实权限服务。报告导航隐藏和打印还需运行既有report-reading及PDF检查脚本。
