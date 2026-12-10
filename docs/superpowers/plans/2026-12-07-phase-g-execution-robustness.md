# 阶段 G 说明与分步执行计划

> 日期：2026-12-09
> 状态：G1-G5 已完成并验证；采用连续实施方案 G3-G5-A
> 范围：阶段 G「LLM 与任务执行鲁棒性」
> 前置阶段：[`阶段 G0：Core 契约收口`](../specs/2026-12-07-phase-g0-core-contract-design.md)
> 进度日志：[`阶段 G：LLM 与任务执行鲁棒性`](../../progress/0016-phase-g-execution-robustness.md)

## 1. 文档目的

本文是阶段 G 的唯一阶段级说明与执行计划。它负责：

1. 说明阶段 G 要解决的真实问题与最终边界；
2. 把阶段 G 划分为五个可以独立验收的开发分步；
3. 记录每一步开始前必须做出的关键决定；
4. 防止把 Provider 请求重试、任务级重试、取消和恢复混成同一种机制。

本文不是五个子阶段的重复设计文档。后续每进入一个分步，先在本文件补充该分步的接口决定和
TDD 任务清单，再修改源码。

## 2. 当前代码基线

阶段 G0-G5 已完成当前执行契约：

```text
一次用户输入
  -> 一个 Run
  -> 一个独立 Session
```

当前已经具备：

- `RunRecord` 对 `completed`、`failed`、`max-steps-reached`、`cancelled` 的判别联合；
- 调用方生成 `runId` 和 `sessionId`；
- 调用方创建并持有 `Session`；
- `ToolRuntime` 同时提供 `list()` 和 `execute()`；
- Provider Tool Call 和持久化记录的严格校验；
- Run 取消、Run/Provider/Tool timeout 和取消信号传播；
- 统一 Provider 错误分类、同 Run 请求级重试和 attempt 事件；
- RunStore 保存最终 Session、事件和结果，并兼容旧失败记录。

当前已补齐：

- Task / Run 的双层状态模型与任务级 retry；
- 单进程任务队列、并发限制、stop / resume 和安全检查点；
- Run/Task 资源预算、重启对账和单进程调度；
- 流式输出、token usage、cost 和运行指标；
- Run 级权威明细与 Task 级汇总。

阶段 H 才开始处理展示契约、日志/trace 导出和 TUI 可见性；阶段 J 才处理图片识别。

## 3. 阶段目标

把当前“单次任务执行器”升级为“可控的任务执行引擎”：

```text
Task：用户提出的一个完整任务，可以包含多次执行尝试
Run： Task 的一次实际执行尝试，拥有独立 runId 和 Session
```

示例：

```text
Task：爬取 example.com 并生成报告
  -> Run 1：Provider 网络失败
  -> Run 2：用户取消
  -> Run 3：完成
```

阶段 G 完成后，必须能够准确回答：

- 取消作用于 Task 还是当前 Run；
- 重试是复用旧 Run 还是创建新 Run；
- Provider 请求重试与任务级重试如何区分；
- `TaskStatus` 与 `RunStatus` 如何表达；
- 部分运行记录是否保存，如何恢复；
- 超时与取消如何传递到 Provider 和工具。

方案 A 下仍不解决的问题是“不同用户输入之间的多轮上下文复用”。该问题属于未来 B/C 升级，
不属于阶段 G。

## 4. 全局不变量

以下约束贯穿全部五个分步：

1. 一个 Task 可以包含多个 Run，但一个 Run 只属于一个 Task。
2. 每次 Run 使用独立 `runId` 和 Session。
3. 终态 Run 记录不可被后续执行修改。
4. 只有当前正在运行的 Run 可以被停止。
5. Provider 请求重试发生在同一个 Run 内。
6. 任务级重试创建新的 Run。
7. 取消后不得再发起新的 Provider 请求或工具调用。
8. 已完成的副作用工具不得在恢复时被静默重复执行。
9. 无法安全恢复时必须明确创建新 Run 并标记为重试，不能伪装成原地继续。
10. RunStore 只负责持久化和一致性校验，不决定队列、重试或调度策略。
11. Core 不依赖具体爬虫、搜索服务、存储实现、UI 或 TaskScheduler。
12. 不同用户输入默认不共享 Session。

## 5. 目标职责边界

```text
应用层 / TaskScheduler
  -> 管理 Task、队列、并发、stop / resume 和任务策略

AgentLoop
  -> 管理当前 Run 的状态、步骤、取消检查、Provider 请求级重试和终态记录

Provider
  -> 识别请求错误、执行单次请求超时，并映射为统一错误

ToolExecutor / ToolRuntime
  -> 传播取消、执行单次工具超时并返回结构化错误

RunStore
  -> 持久化 Run、事件、结果、Task 索引和恢复检查点

TUI / Demo
  -> 只组装和展示，不复制执行引擎逻辑
```

## 6. 分步开发与决策门

阶段 G 分为五个内部分步：

```text
G1：Run 取消、超时与 cancelled 终态
G2：错误分类与 Provider 请求级重试
G3：Task 状态模型与任务级重试
G4：TaskScheduler、队列、stop/resume、检查点与资源限制
G5：流式输出、token、cost 与运行指标
```

它们不是五个新的顶层阶段，仍然都属于阶段 G。

每个分步开始前执行固定决策门：

1. 阅读当前代码和上一分步结果；
2. 在本文件中确认该分步需要决定的公共契约；
3. 由用户决定存在真实取舍的接口问题；
4. 把该分步补充为可执行的 TDD 任务清单；
5. 先写失败测试并观察 RED；
6. 写最小实现并观察 GREEN；
7. 运行该分步的局部测试；
8. 保持工作区可构建，再进入下一个分步。

## 7. G1：Run 取消、超时与 `cancelled` 终态

状态：已完成。实际实现、测试证据和遗留风险见
[`阶段 G 进度日志`](../../progress/0016-phase-g-execution-robustness.md)。

### 7.1 目标

建立统一的 Run 控制路径，使 Harness 可以取消当前 Run，并让取消传播到 Provider 和工具。

### 7.2 范围

- `AgentRunOptions` 增加 `AbortSignal`；
- Provider 请求接收取消 signal 和请求超时；
- ToolExecutor 接收取消 signal 和工具超时；
- `ToolDefinition.execute()` 增加可选执行上下文，允许工具感知取消；
- AgentLoop 在每个步骤开始前和每次工具调用前检查取消；
- `RunStatus` 增加 `cancelled`；
- 取消后保存已产生的消息、工具结果和事件；
- MiniHarness 提供 API 级取消入口；
- RunStore 校验和持久化取消结果。

### 7.3 最终公共契约

```ts
interface AgentRunOptions {
  readonly runId: string
  readonly maxSteps?: number
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

interface ProviderRequestOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

interface ToolExecutionOptions {
  readonly signal?: AbortSignal
  readonly timeoutMs?: number
}

interface ToolExecutionContext {
  readonly signal: AbortSignal
  readonly timeoutMs: number
}

interface ToolDefinition {
  execute(
    input: Record<string, unknown>,
    context?: ToolExecutionContext,
  ): Promise<ToolResult> | ToolResult
}
```

候选 Run 状态：

```ts
type RunCancelReason = 'user' | 'timeout' | 'shutdown' | 'unknown'

type RunStatus = 'completed' | 'failed' | 'cancelled' | 'max-steps-reached'
```

`cancelled` 终态携带 `cancelReason`，不得携带 `answer` 或普通 `error`。

控制参数使用独立 options，不把 Provider/Tool 的控制字段混入业务请求或工具参数：

```ts
interface Provider {
  request(request: LlmRequest, options?: ProviderRequestOptions): Promise<LlmResponse>
}

interface ToolExecutor {
  execute(call: ToolCall, options?: ToolExecutionOptions): Promise<ToolExecution>
}
```

工具 timeout 结果必须包含结构化 `errorCode: 'timeout'`；不能要求 AgentLoop 或 RunStore 通过
字符串内容猜测超时。

### 7.4 关键行为

- Run 级超时属于 `cancelled(timeout)`；
- Provider 单次请求超时属于 Provider 错误，不等同于 Run 取消；
- Tool 单次执行超时先返回结构化 Tool Result，是否终止 Run 由 AgentLoop 决定；
- 已取消的 Run 不再产生新的模型请求和工具调用；
- 工具是否真正停止取决于工具是否配合 signal；Executor 必须提供 signal，但不能假装使用
  `Promise.race()` 就能杀死仍在运行的副作用。

### 7.5 已确认决定

1. 取消原因使用固定字符串枚举 `RunCancelReason`，不做自由文本；
2. `AgentRunOptions.timeoutMs` 表示 Run 整体预算，到期进入 `cancelled(timeout)`；Provider 的
   `ProviderRequestOptions.timeoutMs` 表示单次请求超时，属于 Provider 错误，G2 再接入重试；
3. Tool 使用第二个可选 `ToolExecutionContext` 参数，避免破坏现有只接收 input 的工具实现；
4. 执行中的工具被取消时记录 `tool.cancelled`，但不写入未完成的 Tool Result；
5. G1 只增加 Harness API，不修改冻结的 `apps/tui`，也不增加 `:stop`。

取消事件契约：

```ts
'agent.cancelled': { runId, sessionId, steps, cancelReason }
'tool.cancelled': { runId, sessionId, callId, name, durationMs, cancelReason }
```

### 7.8 TDD 任务清单

1. **Run 取消与超时**：先写运行前取消、Provider 等待中取消、Run timeout 的失败测试；实现内部
   AbortController、外部 signal 链接、原因规范化和 `agent.cancelled`。
2. **Provider 控制参数**：先写 Provider 收到 signal、DeepSeek 透传 signal 和请求 timeout 的失败
   测试；再扩展 `Provider.request()` options。
3. **Tool 执行上下文**：先写工具收到 `ToolExecutionContext`、取消时不产生结果的失败测试；再扩展
   ToolExecutor、ToolRuntime 和 ToolDefinition。
4. **工具超时分类**：先写 Tool timeout 返回 `errorCode: 'timeout'` 的失败测试；再实现可控 signal 和
   结构化错误，不把工具超时升级为 Run 取消。
5. **终态与持久化**：先写 `cancelled` 类型、RunStore 加载/校验和 MiniHarness API 测试；再补
   判别联合、validator 和 Harness options。
6. **回归验证**：运行目标测试、`npm run check` 和 `git diff --check`，确认冻结 TUI 未被修改。

### 7.6 验收

- 取消 signal 能传播到 Provider 和 ToolExecutor；
- 取消后 Provider 不会被再次调用；
- 取消后工具不会收到新的调用；
- `cancelled` Run 可以持久化、加载和审计；
- 取消不会被记录成普通失败；
- 失败、取消和 completed 的类型约束一致；
- 局部测试和 `npm run check` 通过。

### 7.7 不包含

- Provider 请求级重试；
- Task 模型；
- 队列；
- stop / resume；
- 运行中检查点和崩溃恢复。

## 8. G2：错误分类与 Provider 请求级重试

状态：已完成并验证。采用 G2-A；实际实现、测试证据和遗留风险见
[`阶段 G 进度日志`](../../progress/0016-phase-g-execution-robustness.md)。

### 8.1 目标

把“任何异常都变成字符串”升级为可判断、可测试、可审计的错误模型，并在同一个 Run 内执行
有上限的 Provider 请求重试。

### 8.2 范围

- 定义统一错误分类和可重试与不可重试判断；
- DeepSeek HTTP 状态、网络异常、请求 timeout 和无效响应映射；
- MockProvider 脚本可以抛出结构化 Provider 错误；
- AgentLoop 在同一个 Run 内执行请求重试、指数退避和总预算限制；
- 记录每次 Provider 请求尝试及其结果；
- 将失败元数据持久化到 Run 结果和事件。

### 8.3 最终公共契约

错误分类：

```ts
type AgentErrorCode =
  | 'invalid-request'
  | 'authentication'
  | 'authorization'
  | 'rate-limit'
  | 'timeout'
  | 'network'
  | 'server-error'
  | 'invalid-response'
  | 'content-policy'
  | 'cancelled'
  | 'unknown'
```

Provider 错误与重试策略：

```ts
class ProviderRequestError extends Error {
  readonly code: AgentErrorCode
  readonly retryable: boolean
  readonly httpStatus?: number
  readonly retryAfterMs?: number
}

interface ProviderRetryPolicy {
  readonly maxAttempts: number
  readonly requestTimeoutMs: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
  readonly totalBudgetMs: number
  readonly jitter: 'none' | 'full'
}

const DEFAULT_PROVIDER_RETRY_POLICY: ProviderRetryPolicy = {
  maxAttempts: 3,
  requestTimeoutMs: 30_000,
  baseDelayMs: 500,
  maxDelayMs: 5_000,
  totalBudgetMs: 60_000,
  jitter: 'full',
}
```

`AgentRunOptions` 增加可选的 `providerRetry?: Partial<ProviderRetryPolicy>`；MiniHarness 将该
配置透传给 AgentLoop。单次请求和 Run 整体超时继续使用 G1 定义的独立边界。

### 8.4 尝试事件与失败终态

每次 Provider 请求必须记录以下事件：

```text
provider.attempt.started
provider.attempt.completed
provider.attempt.failed
provider.retry.scheduled
```

事件公共字段至少包含 `runId`、`sessionId`、`step` 和 `attempt`。开始/完成/失败事件还记录
`maxAttempts`；完成/失败事件记录 `durationMs`；失败事件记录 `errorCode`、`retryable`，有 HTTP
状态或 `Retry-After` 时记录对应字段；计划重试事件记录 `nextAttempt` 和 `retryDelayMs`。

失败 Run 的结构化元数据为：

```ts
{
  error: string
  errorCode: AgentErrorCode
  retryable: boolean
  attempts: number
}
```

`errorCode`、`retryable` 和 `attempts` 必须成套存在；`attempts` 表示产生终态的那次 Provider
请求周期内的尝试次数。旧 failed Run 不带这三个字段仍可加载。

### 8.5 关键行为

- `maxAttempts` 包含第一次请求；
- 401 / 403 / 400 / 422 等不可恢复错误不重试；
- 429、408、可恢复 5xx 和临时网络错误重试；
- 已取消不重试，取消优先于退避和下一次请求；
- `Retry-After` 优先于指数退避；
- 每次尝试都进入事件记录，且 Provider 重试不创建新 Run；
- 超过最大尝试次数或重试预算后，以本次 Run 的 `failed` 终态结束；
- 无效 Provider 响应归类为 `invalid-response`，普通未知异常归类为 `unknown` 且不自动重试；
- Provider 重试只作用于请求边界，不改变 Run 的 `runId` 或 Session。

### 8.6 已确认决定

1. 错误模型和重试策略放在 Core，DeepSeek/Mock 只做映射或脚本化模拟；
2. 重试放在 AgentLoop，不放在具体 Provider，也不新增 RetryingProvider 装饰器；
3. 使用结构化 attempt 事件和失败元数据，不靠错误字符串判断；
4. 默认启用 full jitter；测试通过显式 `jitter: 'none'` 和短延迟保持确定性；
5. DeepSeek 只解析状态码、网络/取消/timeout 和 `Retry-After`，不保存原始错误 body；
6. `apps/tui` 继续冻结，G2 不增加重试或停止控件。

### 8.7 TDD 任务清单

1. 先写可重试失败在第三次成功的 RED 测试，再实现同 Run 重试和 attempt 事件；
2. 先写认证失败、最大尝试次数和预算不足的 RED 测试，再实现终止和失败元数据；
3. 先写 `Retry-After`、退避中取消和无效响应的 RED 测试，再实现退避、取消优先级和错误映射；
4. 先写 DeepSeek 状态码、网络、timeout、取消和无效响应测试，再实现 adapter 映射；
5. 先写 RunStore 新旧格式和 MiniHarness 策略透传测试，再补 validator 和 Harness options；
6. 运行目标测试、`npm run check`、`git diff --check`，确认冻结 TUI 未被修改。

### 8.8 验收

- 可重试和不可重试错误有明确测试；
- 429、5xx、网络错误、无效响应和取消路径可区分；
- 重试次数和重试调度预算有硬上限；
- 请求尝试记录可持久化；
- Provider 重试不会产生新 Run；
- 局部测试和 `npm run check` 通过。

### 8.9 不包含

- Task 状态；
- 任务级重试；
- 队列和资源调度；
- stop / resume；
- 跨步骤累计 token、cost 或指标。

## 9. G3：Task 状态模型与任务级重试

### 9.1 目标

正式区分 Task 和 Run，使一个任务可以拥有多次实际执行尝试，同时保持旧 Run 记录不可变。

### 9.2 范围

- 定义 `TaskStatus`；
- 定义 Task 与 Run 的关系；
- 创建 Task 记录和 Task 级状态转换；
- 实现任务级重试；
- 持久化 Task 索引和 Run 关联；
- 保证失败、取消或 max-steps 的 Run 不会丢失。

### 9.3 候选模型

```ts
type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

interface TaskRecord {
  readonly taskId: string
  readonly input: string
  readonly status: TaskStatus
  readonly runIds: readonly string[]
  readonly currentRunId?: string
  readonly createdAt: string
  readonly updatedAt: string
}
```

### 9.4 关键行为

- 任务级重试创建新 `runId` 和新 Session；
- 旧 Run 不修改；
- Task 可以在多个失败 Run 之后最终 completed；
- Task cancelled 不删除已有 Run；
- 任务级重试可以由用户触发；
- 自动任务级重试策略暂不进入本分步。

### 9.5 开始前待决定

1. Task 与 Run 类型放在 Core，还是放入新的 task-engine workspace；
2. Task 持久化由 RunStore 扩展，还是由独立 TaskStore 负责；
3. 任务级重试默认创建全新上下文，还是允许从同一 Task 的安全检查点恢复上下文；
4. Task 状态由显式转换写入，还是根据 Run 历史派生；
5. Task 完成后是否允许再次 retry。

### 9.6 验收

- 一个 Task 可以关联多个 Run；
- 任务级 retry 创建新 Run；
- 旧 Run 及旧 Session 不被修改；
- TaskStatus 与 RunStatus 不混用；
- Task 和 Run 关联可以持久化、加载和审计；
- 局部测试和 `npm run check` 通过。

### 9.7 不包含

- 任务队列；
- 并发控制；
- stop / resume；
- 运行中检查点。

## 10. G4：TaskScheduler、队列、stop/resume、检查点与资源限制

### 10.1 目标

把 Task 模型变成可实际调度、可停止、可安全恢复的执行引擎。

### 10.2 范围

- TaskScheduler / 任务执行入口；
- FIFO 队列和并发限制；
- queued / running Task 的 stop；
- 当前 Run 取消；
- 任务级 retry；
- 安全检查点；
- 根据检查点 resume；
- 进程重启后的未完成任务识别；
- 最大运行时间、最大步骤、最大 Tool 调用数和其他资源预算。

### 10.3 建议架构

```text
TaskScheduler
  -> 读取队列和资源策略
  -> 为 Task 创建 Run
  -> 调用 AgentLoop
  -> 持久化 checkpoint 和终态
  -> 根据策略决定 retry 或停止
```

无论选择哪个实现，TaskScheduler 都不应修改 Core 内部循环；它通过公开 API 组合 AgentLoop 和
RunStore。

### 10.4 stop / resume 建议契约

推荐：

```text
stop
  -> 取消当前 Run
  -> Run 保存 cancelled 终态

resume
  -> 检查最后安全检查点
  -> 创建新的 Run
  -> 用检查点构造新 Session
  -> 从检查点继续，不重跑已完成工具
```

理由：

- 终态 Run 不可变；
- 恢复行为与新 Run 有清晰审计边界；
- 与任务级 retry 共用 Run 历史结构；
- 不把 `cancelled` 临时改回 `running`。

如果检查点不安全：

```text
不自动原地恢复
  -> 标记 resume-unsafe
  -> 要求用户确认任务级重试
  -> 明确说明可能重新执行哪些操作
```

### 10.5 检查点建议边界

只在以下条件满足时认为检查点安全：

- 当前没有正在执行的工具；
- 最近一次工具结果已经写入 Session；
- Session record 和 event sequence 都完整；
- RunStore 可以验证数据和索引一致；
- 恢复点不依赖内存中的临时 Promise 或未完成流。

### 10.6 资源限制候选

- 最大 Task 数；
- 最大并发 Run 数；
- 单个 Run 最大时间；
- 单个 Task 最大运行时间；
- 最大 Agent 步数；
- 最大 Provider 请求次数；
- 最大 Tool 调用次数；
- 队列最大长度；
- 取消后的清理超时。

### 10.7 开始前待决定

1. TaskScheduler 放入新 workspace，还是放在应用层；
2. resume 创建新 Run（推荐）还是继续原 Run；
3. 检查点刷新频率：每个步骤、每个工具结果，还是仅安全边界；
4. 运行中是否同时追加 Session 和 Event，还是只在检查点原子快照；
5. 资源预算按 Task、Run 还是全局计算；
6. stop 是否等待当前工具完成，还是立即中断并标记不安全状态。

### 10.8 验收

- queue、并发和资源限制有成功、失败、取消测试；
- stop 只影响当前 Run；
- 取消后不再产生新副作用；
- 安全 resume 不重复执行已完成工具；
- 不安全 resume 会明确拒绝或转为显式 retry；
- 进程重启后可以识别可恢复和不可恢复任务；
- 取消、失败、重试和恢复记录保持一致；
- 局部测试和 `npm run check` 通过。

### 10.9 不包含

- 流式输出；
- token / cost 统计；
- 完整 UI 队列管理界面。

## 11. G5：流式输出、token、cost 与运行指标

### 11.1 目标

让 Run 的执行过程可以被观测，并为阶段 H 的可观测性提供稳定数据。

### 11.2 范围

- Provider 流式文本增量；
- 流式 Tool Call 拼接；
- token usage；
- 请求耗时；
- 重试次数；
- Tool 调用次数和耗时；
- 估算 cost；
- Run / Task 资源使用汇总；
- 可持久化的运行指标。

### 11.3 候选指标模型

```ts
interface RunUsage {
  readonly inputTokens?: number
  readonly outputTokens?: number
  readonly totalTokens?: number
  readonly estimatedCostUsd?: number
}
```

流式事件候选：

```text
provider.attempt.started
provider.attempt.completed
provider.retry.scheduled
agent.delta
agent.completed
agent.failed
agent.cancelled
```

### 11.4 开始前待决定

1. 流式能力是否作为 `Provider` 的必需能力，还是可选 `StreamingProvider`；
2. 流式事件只输出文本，还是同时输出工具调用增量；
3. token usage 由 Provider 返回，还是 AgentLoop 统一估算；
4. cost 只支持静态价格表，还是允许应用层注入；
5. TUI 是否展示流式输出，还是本阶段只提供事件。

### 11.5 验收

- Provider 可以报告 usage；
- Run 可以汇总 token、耗时和 cost；
- 流式输出不破坏非流式 Provider；
- 流式 Tool Call 最终可以形成合法 Tool Call；
- 指标可以持久化和审计；
- local tests 和 `npm run check` 通过。

## 12. 分步依赖关系

```text
G1 Run 控制契约
  -> G2 错误分类与请求级重试
  -> G3 Task 模型与任务级重试
  -> G4 Scheduler / stop / resume / 检查点 / 资源限制
  -> G5 流式输出与指标
```

不能调换的关键依赖：

- G1 必须先于 G2，因为取消不能被普通重试吞掉；
- G2 必须先于 G4，因为请求级重试是资源预算的一部分；
- G3 必须先于 G4，因为调度器需要稳定的 Task 状态模型；
- G5 最后做，因为它依赖前四步产生的执行状态和事件。

## 13. 阶段 G 完成标准

- 取消能传播到当前 Run 的 Provider 和工具，且不会继续产生新副作用；
- 可重试错误和不可重试错误有明确分类与测试；
- Provider 重试不会创建新 Run，任务级重试会创建新 Run；
- Task 和 Run 的状态可同时准确表达；
- 停止后可以安全恢复，或者明确转为新的 Run；
- 失败或取消的 Run 不会污染其他任务；
- 部分执行记录可以校验、加载和审计；
- 任务队列和资源限制有成功、失败和取消测试；
- 全量 `npm run check` 通过。

## 14. 明确不在阶段 G 范围

- 不同用户输入之间的通用多轮上下文；
- 完整图形界面或复杂 TUI 任务管理器；
- 分布式任务队列；
- 跨主机调度；
- 浏览器渲染、Cookie、代理和登录态；
- 自动判断任意工具副作用是否幂等；
- 完整监控平台和告警系统。

## 15. 已批准决策：G3-G5-A

用户已批准以下整体方案：一次性锁定 G3、G4、G5 的决策，按连续分阶段方式开发，
不再为同一类接口问题逐阶段重复确认。`apps/tui` 在阶段 G 保持冻结。

### 15.1 G3：Task 引擎与任务级重试

1. 新建 `packages/task-engine` workspace，承载 `TaskStatus`、`TaskRecord`、`TaskStore`、
   状态转换和后续 `TaskScheduler`；Core 不依赖 Task 引擎。
2. Task 使用独立持久化存储：每个 Task 一个目录，原子写入 `task.json`，并追加写入
   `task-events.jsonl`。RunStore 继续只保存不可变终态 Run。
3. Task 状态由显式转换写入，不从 Run 历史临时派生。状态机为：
   `queued -> running`、`running -> completed | failed | cancelled`、
   `failed -> queued`（显式 retry）、`cancelled -> queued`（G4 安全 resume）。
4. 任务级 retry 创建新的 `runId` 和新 Session；旧 Run 和旧 Session 不修改。
5. G3 只允许 `failed` Task 显式 retry；`completed` 永远终态；`cancelled` 的恢复入口
   在 G4 通过安全检查点提供。
6. `max-steps-reached` Run 映射为 Task `failed`，具体 Run 仍保留在 `runIds` 中。

### 15.2 G4：调度、停止、恢复与资源限制

1. `TaskScheduler` 放入 `packages/task-engine`；应用层通过依赖注入提供 `AgentLoop`、
   `RunStore`、`TaskStore`、ID 工厂和时钟。
2. 队列为单进程 FIFO，支持 `maxConcurrentRuns`、`maxQueueLength`；队列满返回
   `queue-full`，不静默丢弃。
3. `stop` 对 queued Task 直接取消；对 running Task 立即发送取消信号，不等待工具自然结束。
   如果工具不响应取消，标记 `resume-unsafe`，不声称底层副作用已经停止。
4. 检查点只在安全边界产生：初始输入完成之后、当前一批 Tool 全部完成并写入 Session
   之后、下一次 Provider 请求之前。检查点原子保存 Session 快照、事件快照和计数器。
5. resume 创建新 Run 和新 Session，从安全检查点继续；旧 Run 保持不可变。检查点不安全时
   返回 `resume-unsafe`，要求显式 retry 或新建 Task。
6. 为避免 resume 重复追加用户输入，Core 增加 `AgentRunOptions.inputMode`：
   `append`（默认）或 `existing`。
7. 进程重启后将没有活动执行者的 `running` Task 标记为 `failed/interrupted`，保留最后
   检查点，不自动恢复。
8. 资源预算按 Task 统计，Run 是嵌套执行单元；实现队列、并发、Run 时间、步骤、Provider
   请求数、Tool 调用数和取消清理宽限期限制。token/cost 留给 G5。

### 15.3 G5：流式输出、usage 与指标

1. 流式能力使用可选 `StreamingProvider`，不强制已有 Provider 实现。
2. 公开 `agent.delta` 文本增量事件；Provider 流式 Tool Call 分片在内部拼接，最终只产生
   稳定的 Tool Call，不把厂商原始参数分片暴露给 UI。
3. Provider 报告 token usage，AgentLoop 聚合；Provider 未报告时保持 `undefined`，不伪造估算。
4. cost 通过应用层注入的 `CostEstimator` 计算，Core 不硬编码厂商价格。
5. Run 持久化可选 `usage` 和 `metrics`；TaskStore 汇总 Task 级 usage/metrics，Run 明细仍是
   权威来源。
6. G5 只提供事件、DTO 和持久化契约，不修改 `apps/tui`；H/I 再负责展示。

## 16. 连续实施任务清单

> 约束：按 TDD 执行；每个任务先写失败测试、观察 RED，再写最小实现、观察 GREEN。
> 用户未要求提交，因此不执行 `git commit` 或 `git push`。

### Task 1：`task-engine` 与 Task 状态持久化

**文件**

- 新建：`packages/task-engine/package.json`、`tsconfig.json`、`src/types.ts`、`src/errors.ts`、
  `src/store.ts`、`src/manager.ts`、`src/index.ts`
- 新建测试：`packages/task-engine/test/task-manager.test.ts`、`store.test.ts`
- 修改：根 `package-lock.json`（如 npm workspace 解析需要）

**产出契约**

- `TaskStatus`、`TaskRecord`、`TaskStore`、`TaskStoreError`、`createJsonTaskStore()`。
- `createTaskManager()`：`createTask`、`getTask`、`listTasks`、`beginRun`、`recordRunResult`、
  `retryTask`、`cancelTask`。
- Task 文件写入采用临时文件 + rename；任务事件追加到 `task-events.jsonl`。

- [x] 写 Task 创建、显式状态转换、失败 retry、旧 Run 不变和持久化重载测试。
- [x] 运行 Task 测试并确认因缺少 production API 失败。
- [x] 实现 TaskStore、TaskManager 和 workspace 配置。
- [x] 运行 Task 测试确认 GREEN。

### Task 2：G4 Core 执行控制契约

**文件**

- 修改：`packages/core/src/llm.ts`、`packages/core/src/events.ts`、
  `packages/core/src/agent/agent.ts`、`packages/core/src/session/session.ts`、
  `packages/core/src/index.ts`
- 修改测试：`packages/core/test/agent-loop.test.ts`、`agent-retry.test.ts`

**产出契约**

- `AgentRunOptions.inputMode?: 'append' | 'existing'`。
- `AgentCheckpoint` 与 `AgentRunOptions.checkpoint`，回调接收 Session/Event 快照和计数器。
- Tool 事件增加 `callId`；新增 `resource-limit` 错误分类。
- `maxProviderRequests`、`maxToolCalls` 资源限制。

- [x] 写 `existing` 不重复追加输入、检查点安全回调、Tool `callId`、资源限制失败测试。
- [x] 运行 Core 测试确认 RED。
- [x] 实现契约和循环逻辑。
- [x] 运行 Core 测试确认 GREEN。

### Task 3：TaskScheduler 队列、stop、resume 与检查点

**文件**

- 新建：`packages/task-engine/src/scheduler.ts`、`packages/task-engine/src/checkpoint.ts`
- 新建测试：`packages/task-engine/test/scheduler.test.ts`
- 修改：`packages/task-engine/src/index.ts`

**产出契约**

- `createTaskScheduler()`：`enqueue`、`stop`、`retry`、`resume`、`waitFor`、`reconcile`、
  `waitForIdle`、`dispose`。
- FIFO、并发上限、安全的 Tool 批次检查点、旧 Run 不可变、`resume-unsafe` 拒绝。
- 进程重启对账不自动恢复。

- [x] 写队列/并发、stop、安全检查点、resume 不重复 Tool、resume-unsafe、重启对账测试。
- [x] 运行 Scheduler 测试确认 RED。
- [x] 实现 Scheduler 和检查点持久化。
- [x] 运行 Scheduler 测试确认 GREEN。

### Task 4：G5 流式 Provider、usage 与运行指标

**文件**

- 修改：`packages/core/src/llm.ts`、`packages/core/src/agent/agent.ts`、
  `packages/core/src/events.ts`、`packages/core/src/session/session.ts`、
  `packages/core/src/index.ts`
- 修改：`packages/llm/src/deepseek-provider.ts`、`packages/llm/test/providers.test.ts`
- 修改：`packages/task-engine/src/types.ts`、`scheduler.ts`、`store.ts`
- 新建测试：`packages/core/test/agent-streaming.test.ts`

**产出契约**

- `StreamingProvider`、`ProviderStreamEvent`、`LlmUsage`、`RunUsage`、`RunMetrics`、
  `CostEstimator`。
- AgentLoop 支持文本增量、Tool Call 分片拼接、usage 聚合、metrics 和 cost 注入。
- DeepSeekProvider 支持 SSE 流式响应和非流式 usage。

- [x] 写流式文本、Tool Call 拼接、usage 聚合、cost、取消和 DeepSeek SSE 测试。
- [x] 运行相关测试确认 RED。
- [x] 实现 Core 和 DeepSeek 流式/指标逻辑。
- [x] 运行相关测试确认 GREEN。

### Task 5：RunStore 指标持久化与兼容性

**文件**

- 修改：`packages/run-store/src/store.ts`、`packages/task-engine/src/store.ts`
- 修改测试：`packages/run-store/test/store.test.ts`、`store-errors.test.ts`、
  `packages/task-engine/test/store.test.ts`

**产出契约**

- 校验并保存 `usage`、`metrics` 和 `resource-limit` 错误码。
- 旧 Run、没有 usage/metrics 的 Run 继续可加载。
- 非法 token、metrics 和 cost 被拒绝。

- [x] 写 usage/metrics 成功持久化、旧记录兼容和非法字段拒绝测试。
- [x] 运行 RunStore 测试确认 RED。
- [x] 实现 validator 和类型支持。
- [x] 运行 RunStore 测试确认 GREEN。

### Task 6：Harness 透传与文档收口

**文件**

- 修改：`packages/tui-core/src/harness.ts`、`packages/tui-core/src/index.ts`
- 修改：`docs/current-status.md`、`docs/current-roadmap.md`、`docs/architecture.md`、
  `docs/progress/0016-phase-g-execution-robustness.md`

**产出契约**

- MiniHarness 透传 `maxProviderRequests`、`maxToolCalls`、`inputMode`、`CostEstimator` 和
  可选 checkpoint 回调；不改变 TUI 页面。
- 文档记录 G3-G5 的实际实现、验证证据、遗留风险和升级提示。

- [x] 写 Harness 配置透传测试。
- [x] 运行目标测试确认 RED。
- [x] 实现 Harness 配置透传。
- [x] 更新进度和架构文档。
- [x] 运行目标测试、`npm run check`、`git diff --check`、TUI 冻结检查。
