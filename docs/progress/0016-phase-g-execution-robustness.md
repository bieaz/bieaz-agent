# 阶段 G：LLM 与任务执行鲁棒性

> 日期：2026-12-09
> 状态：已完成
> 计划：
> [`docs/superpowers/plans/2026-12-07-phase-g-execution-robustness.md`](../superpowers/plans/2026-12-07-phase-g-execution-robustness.md)

本文件是阶段 G 共用的进度日志。G1 至 G5 均在本文件中记录：

- 开始前确认的决策；
- 实际完成内容；
- 未包含内容；
- 测试与验证结果；
- 遗留风险；
- 下一步。

## 进度总览

| 分步 | 名称                                               | 状态   |
| ---- | -------------------------------------------------- | ------ |
| G1   | Run 取消、超时与 `cancelled` 终态                  | 已完成 |
| G2   | 错误分类与 Provider 请求级重试                     | 已完成 |
| G3   | Task 状态模型与任务级重试                          | 已完成 |
| G4   | TaskScheduler、队列、stop/resume、检查点与资源限制 | 已完成 |
| G5   | 流式输出、token、cost 与运行指标                   | 已完成 |

## G1：决策记录

状态：已完成，采用 G1-A

用户已确认以下公共契约和行为：

1. `cancelled` Run 必须携带固定枚举 `RunCancelReason`，取值为 `user`、`timeout`、
   `shutdown` 或 `unknown`；不得携带普通 `answer` 或 `error`。
2. Provider 和 ToolExecutor 使用独立 options 传递控制参数：
   - `ProviderRequestOptions { signal?, timeoutMs? }`
   - `ToolExecutionOptions { signal?, timeoutMs? }`
3. `ToolDefinition.execute()` 增加可选第二参数 `ToolExecutionContext`，包含本次工具执行实际使用的
   `signal` 和 `timeoutMs`。
4. Run 整体超时结束为 `cancelled(timeout)`；Provider 单次请求超时是 Provider 错误，G1 不自动重试，
   留给 G2；Tool 单次执行超时返回带 `errorCode: 'timeout'` 的结构化 Tool Result，不直接终止 Run。
5. 工具执行中被取消时，记录 `tool.called` 和 `tool.cancelled`，不伪造 Tool Result，不将该调用写入
   已完成 `toolCalls` 或工具消息。
6. G1 只扩展 Harness/Core API；`apps/tui` 保持冻结的最小可用界面，不增加 `:stop`。

验收范围：

- 运行前和运行中的外部取消都能进入 `cancelled` 终态；
- 取消 signal 能传播到 Provider 请求和工具执行上下文；
- 取消后不再发起新的 Provider 请求或工具调用；
- Run 超时、Provider 请求超时和 Tool 超时不会互相误分类；
- `cancelled` Run 可以持久化、加载和严格校验；
- 新增取消事件可以被事件订阅者和 RunStore 审计；
- `MiniHarness.run(input, options?)` 暴露 API 级取消与 Run 超时，不修改 `apps/tui`。

G1 不包含：

- Provider 请求级重试与退避（G2）；
- Task 状态、任务级重试、队列和 stop/resume（G3/G4）；
- 运行中检查点、崩溃恢复和资源限制（G4）；
- 流式输出、token、cost 和运行指标（G5）。

## G1：完成记录

### 实际完成

1. Core 增加 Run 外部取消和整体超时控制：
   - `AgentRunOptions.signal`、`AgentRunOptions.timeoutMs`；
   - 外部 signal 与 Run 内部 `AbortController` 链接；
   - Run 在步骤开始、Provider 请求前后和每次 Tool 调用前检查取消；
   - Run 超时和外部取消进入 `cancelled` 终态，并记录固定原因。
2. 增加 `agent.cancelled` 和 `tool.cancelled` 事件；正在执行的工具被取消时保留
   `tool.called`，不生成伪造的 Tool Result，不把未完成工具写入已完成 `toolCalls` 或 Session 工具消息。
3. Provider 接口增加可选 `ProviderRequestOptions { signal?, timeoutMs? }`；DeepSeekProvider
   将 signal 透传到底层 `fetch`，并支持单次请求 timeout。该 timeout 仍是 Provider 错误，
   不会被误记为 Run 超时。
4. Tool 接口增加可选执行上下文：
   - `ToolExecutionOptions { signal?, timeoutMs? }`；
   - `ToolExecutionContext { signal, timeoutMs }`；
   - `ToolDefinition.execute(input, context?)`。
     ToolExecutor 现在支持工具级 timeout，返回带 `errorCode: 'timeout'` 的结构化结果，并避免将
     工具 timeout 直接升级为 Run `cancelled`。
5. RunStore 支持持久化、加载和严格校验 `cancelled` Run：
   - `cancelReason` 只能是 `user`、`timeout`、`shutdown` 或 `unknown`；
   - 禁止取消结果携带 `answer` 或普通 `error`；
   - 校验结构化 Tool `errorCode`。
6. MiniHarness 增加向后兼容的 API 级控制入口：
   `run(input, { signal?, timeoutMs? })`。`apps/tui` 未修改，仍保持冻结的最小 TUI。

### 测试与验证

- 目标包测试：`9` 个测试文件、`86` 个测试通过。
- 全量测试：`24` 个测试文件、`240` 个测试通过。
- `npm run typecheck --workspaces --if-present` 通过。
- `npm run check` 通过，包括格式检查、类型检查、全量测试和全 workspace 构建。
- `git diff --check` 通过。
- `git diff --name-only -- apps/tui` 无输出，确认冻结 TUI 未被修改。

### 遗留风险

- Tool 是否真正停止取决于工具实现是否监听 `ToolExecutionContext.signal`；Executor 提供 signal
  和等待边界，但不能可靠地杀死不配合 signal 的外部副作用。
- Provider 请求级 timeout 的自动错误分类、退避和重试策略留给 G2，不在 G1 内自动重试。
- 当前 TUI 尚未暴露停止操作；API 级取消和 Run timeout 已可用。

## G2：决策记录

状态：已完成，采用 G2-A

用户已确认以下公共契约和行为：

1. `AgentErrorCode`、`ProviderRequestError`、`ProviderRetryPolicy` 和默认策略由 Core 统一定义；
   LLM adapter 只负责把具体厂商的错误映射为这套错误，不自行创建第二套错误类型。
2. Provider 请求重试发生在 AgentLoop 的同一个 Run 内。Provider 负责一次请求、错误分类、
   `signal` 和单次请求 timeout；AgentLoop 负责尝试次数、退避、预算和终态记录。
3. 每次 Provider 尝试都必须产生结构化事件，使运行经过可以持久化和审计，而不是把它压缩成一个
   最终错误字符串。
4. 可重试错误才允许再次请求；认证、授权、非法请求、无效响应、取消等错误必须立即终止。
5. 重试必须有最大尝试次数、单次请求 timeout、指数退避、最大退避时间和总预算；`Retry-After`
   优先于本地退避。
6. 取消的优先级最高。取消一旦发生，不得开始新的 Provider 尝试，也不得等待普通退避结束。
7. 失败 Run 记录结构化 `errorCode`、`retryable` 和 `attempts`；这三个字段成套出现，旧失败
   记录可以不带这些字段加载。
8. G2 只改变 Core、LLM、RunStore 和 MiniHarness 的公开契约；`apps/tui` 继续冻结，不增加重试
   按钮、停止按钮或新的交互状态。

## G2：完成记录

### 实际完成

1. Core 增加统一 Provider 错误与重试契约：
   - `AgentErrorCode` 增加 `invalid-response`，保留 `invalid-request`、`authentication`、
     `authorization`、`rate-limit`、`timeout`、`network`、`server-error`、`content-policy`、
     `cancelled` 和 `unknown`；
   - `ProviderRequestError` 携带 `code`、`retryable`、可选 `httpStatus`、`retryAfterMs` 和
     `cause`；
   - `ProviderRetryPolicy` 与 `DEFAULT_PROVIDER_RETRY_POLICY` 包含
     `maxAttempts`、`requestTimeoutMs`、`baseDelayMs`、`maxDelayMs`、`totalBudgetMs` 和
     `jitter`。
2. AgentLoop 在同一个 Run 内执行 Provider 请求级重试：
   - `maxAttempts` 包含第一次请求；
   - 仅对 `retryable: true` 的结构化 Provider 错误重试；
   - 使用指数退避、可配置 jitter 和总预算，`Retry-After` 优先；
   - 退避期间监听 Run signal，取消后不启动下一次请求；
   - 普通异常和无效 Provider 响应分别归类为 `unknown` 和 `invalid-response`，不自动重试。
3. 增加 Provider attempt 事件：
   - `provider.attempt.started`；
   - `provider.attempt.completed`；
   - `provider.attempt.failed`；
   - `provider.retry.scheduled`。
     事件记录 step、attempt、最大尝试次数、耗时、错误分类、HTTP 状态和计划退避时间；失败终态
     同时写入 `agent.failed` 和 Run 结果。
4. DeepSeekProvider 负责状态码和网络错误映射：
   - 401 -> `authentication`，不重试；
   - 403 -> `authorization`，不重试；
   - 408 -> `timeout`，可重试；
   - 429 -> `rate-limit`，可重试；
   - 500 / 502 / 503 / 504 -> 可重试 `server-error`；501 等不可恢复 5xx 不重试；
   - 其他 4xx -> `invalid-request`，不重试；
   - 网络异常和请求 timeout -> `network` / `timeout`；外部取消 -> `cancelled`；
   - 无效 JSON 或无效响应结构 -> `invalid-response`；
   - 解析秒数和 HTTP date 形式的 `Retry-After`。
5. RunStore 支持新的失败元数据：
   - 严格校验 `errorCode`、`retryable` 和正整数 `attempts`；
   - 三个字段必须同时存在或同时不存在；
   - 不带结构化字段的旧 failed Run 仍可加载。
6. MiniHarness 透传 `providerRetry` 和单次请求 timeout 配置；MockProvider 现有脚本机制可以抛出
   `ProviderRequestError`，测试已验证结构化错误不会在脚本执行时丢失。

### 测试与验证

- G2 目标包测试：`11` 个测试文件、`121` 个测试通过。
- 覆盖第三次尝试成功、认证失败不重试、最大尝试次数、预算不足、`Retry-After`、退避中取消、
  DeepSeek 状态码/网络/timeout/取消/无效响应、RunStore 新旧格式兼容和 MiniHarness 策略透传。
- 全量 `npm run check` 通过：格式检查、类型检查、`26` 个测试文件和 `275` 个测试、全 workspace
  构建。

- 补充取消竞态验证：Provider 尝试开始、失败事件和完成事件期间触发取消时，不会启动新的 Provider
  请求，不会伪造完成结果，也不会在取消后继续安排重试。

### 未包含

- Task 状态、任务级重试、队列和 stop/resume（G3/G4）；
- 运行中检查点、崩溃恢复和资源调度（G4）；
- 流式输出、token、cost 和完整运行指标（G5）；
- TUI 重试/停止控件和新的视觉交互（冻结至阶段 I）。

### 遗留风险

- `totalBudgetMs` 当前用于限制重试调度窗口；单次请求仍由 `requestTimeoutMs` 约束。Provider 必须
  遵守传入的 `signal` 和 timeout，否则无法从外部可靠终止其内部 I/O。
- 失败结果中的 `attempts` 表示产生终态的那次 Provider 请求周期内的尝试次数，不等同于整个
  多步骤 Run 中所有 Provider 请求的累计次数；跨 Run/步骤的累计指标留给 G5。
- Provider 错误响应体目前只用于状态码和 `Retry-After` 分类，没有保存可能包含敏感信息的原始
  body。该策略保持安全，但也意味着诊断细节有限。

## G3：决策记录

状态：已完成，采用 G3-A

公共契约和行为：

1. 引入 `TaskStatus = queued | running | completed | failed | cancelled`，Task 与 Run 使用两套
   独立状态。一个 Task 可包含多个 Run，一个 Run 只属于一个 Task。
2. Task 通过 `runIds` 和 `currentRunId` 表达执行历史；旧 Run 记录不可被任务级 retry 修改。
3. 任务级 retry 只允许从 `failed` 进入 `queued`，随后创建新的 `runId` 和新 Session。
4. Task 使用独立 JSON Store：`task.json` 保存当前状态，`task-events.jsonl` 保存不可变任务事件。
   Task 写入采用临时文件加 rename，并通过 `version` 拒绝过期更新。
5. Task 资源计数先记录 steps、Provider 实际尝试次数、Tool 调用数和 Run 墙钟时间，供 G4
   资源预算和 G5 usage/metrics 汇总复用。
6. `apps/tui` 继续冻结；G3 只提供 API 和持久化契约。

### G3：完成记录

1. 新建私有 workspace `packages/task-engine`，提供：
   - `TaskRecord`、`TaskStatus`、`TaskFailureReason`、`TaskStore`；
   - `createJsonTaskStore()`；
   - `createTaskManager()` 和显式状态转换；
   - Task 级 `retryTask()`、`cancelTask()`。
2. `createJsonTaskStore()` 支持原子写入、事件序号校验、重复 Task 拒绝和并发更新版本冲突。
3. 任务级 retry 创建新 Run，失败 Run 保留在原 `runIds` 中；完成、失败、取消和
   `max-steps-reached` 都有明确 Task 映射。
4. 旧 Task 记录缺少后续新增字段时仍可加载。

未包含：

- 队列、并发限制、stop/resume 和运行检查点（G4）；
- 流式输出、usage、cost 和指标汇总（G5）；
- TUI 的 retry/cancel 控件（冻结至阶段 I）。

## G4：决策记录

状态：已完成，采用 G4-A

公共契约和行为：

1. 新增单进程 `TaskScheduler`，负责 FIFO 队列、`maxConcurrentRuns`、`maxQueueLength`、stop、
   retry、resume、重启对账和资源预算。
2. Task 级 retry 创建新 Run；safe resume 也从最后一个安全 checkpoint 创建新 Run 和新 Session。
3. stop 立即向当前 Run 发送取消信号。工具批次尚未完成、工具不响应取消或取消发生在工具执行中时，
   checkpoint 标记为 `resume-unsafe`，此时拒绝自动 resume。
4. 安全检查点只在初始输入完成之后、当前 Tool 批次完成并写入 Session 之后、下一次 Provider
   请求之前保存。
5. `AgentRunOptions.inputMode` 支持 `append` 与 `existing`，避免 resume 重复追加用户输入。
6. 资源预算按 Task 累计，覆盖 Run 时间、steps、Provider 尝试次数和 Tool 调用数；resume 使用
   剩余预算，不能借新 Run 重置上限。
7. 进程重启后，没有活动执行者的 `running` Task 标记为 `failed/interrupted`，保留最后检查点，
   不自动恢复。
8. 调度器只解决单进程内并发和队列；跨进程 worker、分布式锁和任务抢占不在本阶段。

### G4：完成记录

1. `TaskScheduler` 提供 `enqueue`、`stop`、`retry`、`resume`、`waitFor`、`reconcile`、
   `waitForIdle` 和 `dispose`。
2. Core 增加：
   - `AgentCheckpoint` 与 checkpoint 回调；
   - `inputMode`；
   - Provider/Tool 资源上限；
   - Tool 事件的稳定 `callId`；
   - `resource-limit` 错误分类。
3. Scheduler 持久化 Session/Event 快照和检查点，恢复时不重新执行已完成的副作用工具。
4. 测试覆盖 FIFO、并发、队列满、运行中 stop、resume-unsafe、safe resume、预算跨 Run 累计、
   dispose 结算和重启对账。

未包含：

- Provider 流式输出、token/cost 和 Task 级 usage/metrics（G5）；
- 跨进程持久队列或分布式调度；
- TUI stop/retry/resume 控件（冻结至阶段 I）。

## G5：决策记录

状态：已完成，采用 G5-A

公共契约和行为：

1. `StreamingProvider` 是可选能力，不强制所有既有 Provider 实现流式接口。
2. 公开 `agent.delta` 文本事件；Provider 的 Tool Call 分片只在 AgentLoop 内部拼接，UI 不解析
   厂商原始分片。
3. Provider 报告 token usage，AgentLoop 聚合；Provider 未报告时保持 `undefined`，不伪造估算。
4. `CostEstimator` 由应用层注入，Core 不硬编码厂商价格。估算异常或非法结果只影响可选 cost
   元数据，不导致 Run 失败。
5. Run 持久化可选 `usage` 和 `metrics`；Task 汇总跨 Run、retry 和 safe resume 的 usage、cost 与
   metrics，Run 明细仍是权威来源。
6. G5 只提供事件、DTO 和持久化契约，不修改 `apps/tui`；展示留给 H/I。

### G5：完成记录

1. Core 增加：
   - `LlmUsage`、`RunUsage`、`RunMetrics`、`CostEstimator`；
   - 流式文本聚合和 Tool Call 分片拼接；
   - `agent.delta`；
   - Provider/Tool/Run 指标；
   - 等待下一流事件时的取消检查。
2. DeepSeekProvider 实现 `stream()`：
   - 自动发送 `stream: true` 和 `stream_options.include_usage: true`；
   - 跨 chunk 缓冲并解析 SSE UTF-8 文本；
   - 支持文本、Tool Call 分片、usage 和 `[DONE]`；
   - 映射外部取消、timeout、HTTP、网络和无效响应错误；
   - 非流式响应同时读取 usage。
3. RunStore 严格校验并持久化 `usage`、`metrics` 和 `resource-limit`：
   - token 必须是非负安全整数；
   - cost 必须是非负有限数；
   - metrics 字段必须完整合法；
   - 旧 Run 和缺少 usage/metrics 的新 Run 仍可加载。
4. TaskStore 严格校验并持久化 Task 级 usage/metrics；`addUsage()` 跨 Run 累计 token、cost、
   Provider attempt/retry、Tool 调用和耗时。TaskScheduler 支持注入 `costEstimator`。
5. MiniHarness 透传 `maxProviderRequests`、`maxToolCalls`、`inputMode`、`costEstimator` 和
   checkpoint 回调，未修改 `apps/tui`。

### G5：测试与验证

- Task Engine 全套：`3` 个测试文件、`15` 个测试通过。
- Core streaming + LLM Provider：`2` 个测试文件、`37` 个测试通过。
- RunStore：`2` 个测试文件、`37` 个测试通过。
- MiniHarness controls：`1` 个测试文件、`3` 个测试通过。
- 全量 `npm run check` 通过：格式检查、全部 workspace 类型检查、`32` 个测试文件共 `315`
  个测试、全 workspace 构建。
- `git diff --check` 通过；`git diff --name-only -- apps/tui` 无输出。

未包含：

- TUI 的流式文本、工具调用卡片、推理摘要和来源展示（H/I）；
- 日志 / trace / 指标导出器和跨进程持久队列（H 或后续基础设施）；
- 图片识别、来源安全处理和多模态展示（阶段 J）。

### 遗留风险

1. 流式 delta 在 attempt 完成前就发出。若流中途失败并触发同一 Run 内的 Provider 请求重试，
   事件消费者可能看到重复增量；最终 Run answer/usage 不会重复，但 UI 需要按 attempt 去重或
   等待后续“缓冲后提交”能力。
2. Provider 未报告 usage 时，Task 只保留缺失状态，不进行 token 估算；成本统计依赖 Provider
   协议和显式配置的估算器。
3. 当前调度器是单进程 FIFO。进程崩溃后只做对账，不自动恢复；跨进程队列、抢占和分布式一致性
   尚未实现。
4. `resume-unsafe` 只表示不能证明副作用安全完成，不代表可以强制中止底层 I/O；工具仍需响应
   signal 或 timeout。
5. RunStore 和 TaskStore 只接受严格结构，外部日志/trace 导出器尚未接入。

## 验证记录

G1-G5 均已完成。G1/G2 的验证记录见上方各节；G3-G5 验证以最终全量检查为准：

- `npm run check` 通过：`32` 个测试文件、`315` 个测试，类型检查和所有 workspace 构建通过；
- `git diff --check` 通过；
- `git diff --name-only -- apps/tui` 无输出，阶段 G 未修改冻结的 TUI。

下一步进入阶段 H：稳定工具调用、公开推理摘要、来源、运行指标和脱敏的可展示契约；H 不重做
取消/重试核心逻辑，也不提前引入大型 UI 框架。
