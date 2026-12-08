# 阶段 G0：Core 契约收口与方案 A 设计

> 状态：已完成
> 日期：2026-12-07
> 适用范围：阶段 G 之前的 Core、RunStore、MiniHarness 与文档调整

## 1. 背景

阶段 F 已经完成 Run 元数据、JSONL 持久化、加载和审计回放，但当前实现实际上采用了
“Run 级 Session”，却没有把它定义成明确契约：

- Core 的 `AgentLoop` 可以在同一个 Session 上连续运行多次；
- `MiniHarness.run()` 每次输入都会创建新的 `runId` 和 `sessionId`；
- `RunStore.beginRun()` 自行创建 Session；
- TUI 每次输入都看不到上一次输入的消息；
- 文档使用“Session 持久化”，容易被理解为跨 Run 的多轮会话持久化。

这不会破坏当前任务型爬虫能力，但会让阶段 G 引入取消、重试和任务状态时继续放大接口歧义。

## 2. 已选方案

采用方案 A：**Run 级 Session**。

正式契约：

```text
一次用户输入
  -> 一个 Run
  -> 一个独立 Session
  -> Run 完成后保存该 Session 的完整快照
```

Run 内部的多次 Provider 调用和工具调用共享上下文；不同 Run 默认不共享上下文。

不采用：

- 方案 B：Session 跨多个 Run，并自动保留跨输入对话；
- 方案 C：同时支持独立 Run 和持久 Session 两种入口。

B/C 暂不实现，但本轮必须留下不增加当前复杂度的升级接缝。

## 3. 目标

1. 把方案 A 写入架构契约、代码入口和测试；
2. 明确 Session 归调用方所有，RunStore 不负责创建 Session；
3. 统一 Agent Loop 的完成、失败和最大步数收尾路径；
4. 用判别联合表达 SessionRecord、RunRecord 和 AgentRunResult；
5. 消除 `LlmRequest` 中 `systemPrompt` 与 `messages` 的双真相；
6. 补全 Provider Tool Call 响应校验；
7. 用统一的 ToolRuntime 取代 Agent Loop 同时依赖 Registry 和 Executor；
8. 移除 Core 对 `node:crypto` 的直接依赖；
9. 为未来升级到 B/C 留下明确接缝。

## 4. 非目标

本轮不做：

- 不增加 SessionStore；
- 不让 TUI 跨输入保留上下文；
- 不增加 `runInSession()` 或 `:continue`；
- 不增加 Provider 超时、重试、取消或错误分类；
- 不增加流式输出、token/cost 统计或任务队列；
- 不新增 `max-steps-reached` 事件，该项仍属于阶段 H；
- 不改变已完成 Run 的目录结构；
- 不执行 Git commit、push 或 PR。

## 5. 契约设计

### 5.1 Run 与 Session

`MiniHarness.run()` 明确执行：

```text
生成 runId
  -> 生成 sessionId
  -> 创建新的 Session
  -> 将 Session 交给 RunStore 写入器
  -> AgentLoop 在该 Session 上执行
  -> 提交结果
```

`RunStore.beginRun()` 改为接收调用方传入的 Session：

```ts
interface BeginRunInput {
  readonly runId: string
  readonly sessionId: string
  readonly session: Session
}
```

`RunWriter` 不再暴露或创建 `session`。RunStore 只校验、写入和恢复 Session，不拥有 Session 的生命周期。

这样未来升级到 B/C 时，调用方只需从“每次创建 Session”改为“加载或复用 Session”，
RunStore 的写入职责不需要重写。

### 5.2 SessionRecord

改为判别联合：

```ts
type SessionRecord =
  | { seq: number; at: string; kind: 'message'; message: Message }
  | { seq: number; at: string; kind: 'run'; run: RunRecord }
```

不再允许 `kind: 'message'` 缺少 `message`，或 `kind: 'run'` 缺少 `run`。

### 5.3 RunRecord 与 AgentRunResult

`RunRecord` 按状态区分：

- completed：必须包含 `answer`；
- failed：必须包含 `error`；
- max-steps-reached：不包含成功答案或失败错误。

`AgentRunResult` 在上述基础上强制包含：

- `toolCalls`；
- `events`。

失败和最大步数结果不再伪造空字符串 `answer`。TUI 只在 completed 状态输出答案。

### 5.4 Run 生命周期

AgentLoop 内部统一定义一次运行的状态与收尾：

```text
创建 Run 状态
  -> 记录 agent.started
  -> 初始化 Session 消息
  -> 执行循环
  -> completed / failed / max-steps-reached
  -> 统一构造 RunRecord
  -> 写入 Session
```

completed 和 failed 继续记录现有终端事件；max-steps 的终端事件仍留到阶段 H。

初始化 Session 消息也纳入失败处理边界。成功的收尾、失败的收尾和最大步数收尾不再分别手工拼装结果。

### 5.5 LLM 请求

`LlmRequest` 改为：

```ts
interface LlmRequest {
  readonly messages: readonly Message[]
  readonly tools: readonly ToolDefinition[]
}
```

System Prompt 由 AgentLoop 写入 Session，Session 消息是 Provider 看到的唯一历史真相。
Provider 不再自行决定 `systemPrompt` 与 system message 的优先级。

### 5.6 Provider 响应校验

Tool Call 响应必须逐项验证：

- `id` 是非空字符串；
- `name` 是非空字符串；
- `arguments` 是非数组对象；
- tool-calls 响应的可选 `content` 若存在必须是字符串。

任一字段非法时，本次 Run 返回结构化 failed 结果，不写入半合法 Tool Call 消息。

### 5.7 ToolRuntime

Core 增加统一接口：

```ts
interface ToolRuntime extends ToolExecutor {
  list(): readonly ToolDefinition[]
}
```

`createToolRuntime(registry, timeoutMs)` 保证工具列表和执行来自同一个 Registry。
AgentLoop 只依赖 ToolRuntime，不再同时接收 Registry 和 Executor。

### 5.8 Run ID 所有权

`runId` 由调用方生成并通过 `AgentRunOptions` 显式传入，Core 不再调用 `randomUUID()`。
MiniHarness 继续使用 `randomUUID()` 生成 Run ID 和 Session ID。

这样 Core 不依赖 Node 内置加密模块，运行身份也由应用组合层统一管理。

## 6. B/C 升级接缝

本轮留下的接缝：

1. `RunStore.beginRun()` 接受已有 Session，未来可以传入恢复或复用的 Session；
2. RunStore 目录仍以 `runId` 为单位，但 RunRecord 和 SessionRecord 已经保存 `sessionId`；
3. AgentLoop 保持只依赖 Session，不依赖 MiniHarness；
4. 在 MiniHarness 的 Session 创建位置保留明确升级注释；
5. 架构文档记录升级步骤。

升级到 B 时需要：

```text
新增 SessionStore 或 Session 索引
  -> MiniHarness 从 SessionStore 加载/保存 Session
  -> TUI 保持活动 Session
  -> RunStore 继续接收同一个 Session
  -> 解决同一 Session 的并发写入和恢复规则
```

升级到 C 是在 B 的基础上增加：

```text
run(input)                    // 临时 Session，一次任务
runInSession(sessionId, input) // 持久 Session，多轮运行
```

本轮不实现这些接口。

## 7. 验收标准

- 文档明确写出“一次输入 = 一个 Run = 一个 Session”；
- TUI 行为保持 A：每次输入仍生成不同 Session；
- RunStore 不再自行创建 Session；
- Core 类型中不再允许 SessionRecord 缺少对应载荷；
- completed、failed、max-steps 结果按状态满足各自字段约束；
- AgentLoop 的三种终止路径使用统一收尾逻辑；
- Provider Tool Call 的非法字段在 Core 边界被拒绝；
- `LlmRequest` 不再包含 `systemPrompt`；
- AgentLoop 不再依赖 `node:crypto`；
- 所有既有搜索、抓取、爬虫、TUI 和持久化行为保持可用；
- `npm run check` 通过；
- 新增 `docs/progress/0015-phase-g0-core-contract.md` 记录实施结果。

## 8. 风险与取舍

- 修改公共类型会要求更新全部 workspace 调用方；
- 删除失败结果中的空 `answer` 会要求 TUI 和测试按状态读取；
- RunStore 改为接收 Session 后会改变内部初始化顺序；
- 这些改动在当前私有 workspace 内可控，且能在进入阶段 G 前消除主要接口歧义。

## 9. 实施状态

本设计已按方案 A 实现，并通过 G0 的全量验证。阶段 G 以此契约为起点，不重新定义
Run / Session 生命周期、终止状态或 Provider 历史来源。
