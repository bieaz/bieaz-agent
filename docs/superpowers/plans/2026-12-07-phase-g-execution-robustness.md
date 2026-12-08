# 阶段 G 说明与分步执行计划

> 日期：2026-12-07
> 状态：待确认总体设计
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

阶段 G0 已完成 Run / Session 契约收口：

```text
一次用户输入
  -> 一个 Run
  -> 一个独立 Session
```

当前已经具备：

- `RunRecord` 对 `completed`、`failed`、`max-steps-reached` 的判别联合；
- 调用方生成 `runId` 和 `sessionId`；
- 调用方创建并持有 `Session`；
- `ToolRuntime` 同时提供 `list()` 和 `execute()`；
- Provider Tool Call 和持久化记录的严格校验；
- RunStore 保存最终 Session、事件和结果。

当前仍不具备：

- `AbortSignal` 从 Harness 到 AgentLoop、Provider 和 ToolExecutor 的传播；
- Run 的 `cancelled` 终态；
- 结构化错误分类与 Provider 请求级重试；
- Task / Run 的双层状态模型；
- 任务队列、任务级重试、stop / resume；
- 运行中检查点、崩溃恢复和资源限制；
- 流式输出、token 使用量和 cost 统计。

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
  -> 管理当前 Run 的状态、步骤、取消检查和终态记录

Provider
  -> 识别请求错误、执行单次请求超时和请求级重试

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

### 7.3 候选公共契约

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

### 7.4 关键行为

- Run 级超时属于 `cancelled(timeout)`；
- Provider 单次请求超时属于 Provider 错误，不等同于 Run 取消；
- Tool 单次执行超时先返回结构化 Tool Result，是否终止 Run 由 AgentLoop 决定；
- 已取消的 Run 不再产生新的模型请求和工具调用；
- 工具是否真正停止取决于工具是否配合 signal；Executor 必须提供 signal，但不能假装使用
  `Promise.race()` 就能杀死仍在运行的副作用。

### 7.5 开始前待决定

1. 取消原因使用简单字符串，还是结构化对象；
2. 请求超时放在 AgentLoop 还是 Provider 内部处理；
3. 工具执行上下文使用第二个参数，还是修改为单一 options 对象；
4. 取消时是否保存“正在执行但未完成”的工具调用记录；
5. TUI 本轮是否只暴露 Harness API，还是增加 `:stop` 命令。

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

### 8.1 目标

把“任何异常都变成字符串”升级为可判断、可测试、可审计的错误模型，并在同一个 Run 内执行
有上限的 Provider 请求重试。

### 8.2 范围

- 定义统一错误分类；
- 定义可重试与不可重试判断；
- DeepSeek HTTP 状态和网络异常映射；
- MockProvider 支持可观察的失败脚本；
- 请求超时与退避重试；
- 记录每次 Provider 请求尝试及其结果；
- 限制最大尝试次数、退避时间和总预算。

### 8.3 候选错误分类

```ts
type AgentErrorCode =
  | 'invalid-request'
  | 'authentication'
  | 'authorization'
  | 'rate-limit'
  | 'timeout'
  | 'network'
  | 'server-error'
  | 'content-policy'
  | 'cancelled'
  | 'unknown'
```

候选重试策略：

```ts
interface ProviderRetryPolicy {
  readonly maxAttempts: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
  readonly totalBudgetMs: number
}
```

### 8.4 关键行为

- 401 / 403 不重试；
- 400 / 422 等非法请求不重试；
- 429、408 和可恢复的 5xx 可以重试；
- 临时网络错误可以重试；
- 已取消不重试；
- Provider 重试不会创建新的 Run；
- 每次尝试都必须进入事件记录；
- 超过重试预算后以 `failed` 结束当前 Run。

### 8.5 开始前待决定

1. 重试实现放在具体 Provider、RetryingProvider 装饰器，还是 AgentLoop；
2. 错误模型放在 Core 还是 LLM workspace；
3. 成功但经过重试的请求需要记录哪些 attempt 字段；
4. 退避是否加入 jitter，测试如何保持确定性；
5. DeepSeek 的错误响应体解析到什么程度。

### 8.6 验收

- 可重试和不可重试错误有明确测试；
- 429、5xx、网络错误和取消路径可区分；
- 重试次数和总时间有硬上限；
- 请求尝试记录可持久化；
- Provider 重试不会产生新 Run；
- 局部测试和 `npm run check` 通过。

### 8.7 不包含

- Task 状态；
- 任务级重试；
- 队列和资源调度；
- stop / resume。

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
provider.retry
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

## 15. 当前决策点

下一步只进入 **G1：Run 取消、超时与 cancelled 终态**。

在开始写 G1 代码前，需要先确定：

1. `cancelled` 是否必须携带 `cancelReason`；
2. Provider 与 ToolExecutor 的取消参数采用何种签名；
3. Provider 请求超时和 Run 级超时如何区分；
4. 取消时如何处理正在执行但尚未完成的工具；
5. Harness 本轮是否只提供 API，不添加 TUI `:stop`。

在这些决定写入本文并确认前，不修改 G1 的生产代码。
