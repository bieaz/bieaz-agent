# 阶段 F：Session / Run 持久化设计

> 日期：2026-12-07
> 状态：已批准
> 范围：阶段 F（Session / Run 持久化）

## 1. 意图

当前 Harness 能完成一次 Agent 运行并返回最终结果，但 Session、事件和工具调用只存在内存中。
进程退出后无法检查这次运行，也无法从已有 Session 继续或进行审计回放。

阶段 F 的目标是把“一次运行”变成可长期保存、可重新加载、可回放的记录，同时保持 Core
不依赖具体存储实现。实现完成后，运行记录应成为后续任务恢复、可观测性和端到端 Demo 的
共同事实来源。

## 2. 目标

- 为每次运行生成稳定的 `runId` 和 `sessionId`。
- 记录 `startedAt`、`completedAt` 和运行状态。
- 使用 JSONL 保存 Session 记录和 Agent 事件。
- 使用 JSON 保存最终结果。
- 从持久化文件恢复 Session 和最终结果。
- 重新发送持久化事件并校验恢复结果与保存结果一致。
- 通过独立 workspace 和 Runtime Plugin 接入，不修改 Core 对存储的依赖方向。
- 覆盖正常完成、失败、恢复、回放和损坏文件路径。

## 3. 非目标

- 不实现进程崩溃后的“进行中运行”恢复；阶段 G 的任务状态和检查点负责该能力。
- 不重新调用 LLM 或工具来重跑任务。
- 不记录 Provider 的完整请求和响应，避免敏感信息和超出本阶段范围的数据留存。
- 不引入 SQLite、数据库或大型持久化框架。
- 不实现跨进程队列、暂停、取消、并发调度和任务重试。
- 不实现结构化日志、指标、trace 或统一脱敏；这些属于阶段 H。

## 4. 设计约束

- Core 不依赖 `node:fs`、`run-store` 或具体目录。
- 新能力放在 `packages/run-store`，通过 Runtime Context 注册服务。
- 存储格式必须可直接检查，使用普通 JSON/JSONL 文件。
- 不记录密钥、Cookie、请求头或环境变量。
- 写入失败不能静默吞掉；调用方必须知道持久化没有成功。
- 现有 `createMiniHarness()` 未配置存储时继续使用内存 Session，不破坏纯测试场景。

## 5. 当前相关结构

- `createSession(id)` 在内存中维护 `SessionRecord[]`。
- `AgentLoop.run(session, input)` 追加消息和 `RunRecord`，并生成事件。
- `RunRecord` 已保存工具调用、最终答案、失败原因和事件快照。
- `MiniHarness.run()` 当前每次创建 `tui-${Date.now()}` Session。
- Runtime `Context` 支持类型化服务注册和 Plugin 生命周期。

## 6. 方案选择

### 方案 A：运行结束后写入完整 JSONL（采用）

Harness 在一次运行开始前创建 `runId`、`sessionId` 和存储 writer。Session 在内存中按现有方式
工作；Agent Loop 结束后，由 `JsonlRunStore` 把完整记录写入：

```text
runs/<run-id>/session.jsonl
runs/<run-id>/events.jsonl
runs/<run-id>/result.json
```

文件先写临时文件再原子 rename，避免暴露半写入的最终文件。恢复时从 JSONL 重建 Session，
并从 `result.json` 读取最终结果。

优点：

- 不需要修改 Session 的同步 API；
- 不需要在 Core 中引入文件系统；
- 失败时不会留下半截 session/event 文件；
- 实现和测试较小，符合每阶段只推进一个模块的约束。

限制：

- 进程在运行中途被杀死时不会保留已完成的步骤；
- 该限制通过“恢复已完成运行”语义明确接受。

### 方案 B：逐条同步追加 JSONL

每次 `appendMessage()` / 事件发生时立即追加文件。

优点是进程崩溃后可能保留部分记录；缺点是 Session API 是同步的，Node 文件写入会进入 Core
或迫使 API 改为异步，而且需要定义半截 JSONL、并发写入和恢复边界。该复杂度更适合与阶段 G
的 checkpoint 一起设计，不进入阶段 F。

### 方案 C：记录 Provider 请求/响应后离线重跑

保存模型请求、工具调用和响应，再通过录制的 Provider/Executor 重新执行 Agent Loop。

该方案回放保真度最高，但会保存更多敏感内容、引入 Provider 协议版本兼容问题，并与阶段 G
的重试/取消设计重叠。当前需求的“回放一致结果”可以通过事件和结果校验实现，不需要重新执行。

## 7. 标识与运行元数据

- 每次 Harness 运行使用 `crypto.randomUUID()` 生成 `runId`。
- 每次 Harness 运行使用 `crypto.randomUUID()` 生成 `sessionId`。
- `RunRecord` 增加：
  - `runId`
  - `sessionId`
  - `startedAt`
  - `completedAt`
- Agent 事件 payload 增加 `runId`，保留现有 `sessionId`。
- `RunEventRecord` 使用可持久化的完整记录：

```ts
interface RunEventRecord {
  readonly seq: number
  readonly at: string
  readonly runId: string
  readonly type: string
  readonly payload: unknown
}
```

`seq` 在每个 run 内从 1 递增，`events.jsonl` 每行对应一个 `RunEventRecord`。

## 8. 文件格式

### `session.jsonl`

每行一个 `SessionRecord`：

```json
{
  "seq": 1,
  "at": "2026-12-07T10:00:00.000Z",
  "kind": "message",
  "message": { "role": "system", "content": "..." }
}
```

最后一个 record 是 `kind: "run"` 的 `RunRecord`。

### `events.jsonl`

每行一个 `RunEventRecord`，顺序由 `seq` 保证：

```json
{
  "seq": 1,
  "at": "2026-12-07T10:00:00.000Z",
  "runId": "...",
  "type": "agent.started",
  "payload": { "sessionId": "...", "runId": "...", "input": "..." }
}
```

### `result.json`

保存最终 `AgentRunResult`，包括状态、步骤数、答案或错误、工具调用和事件快照：

```json
{
  "runId": "...",
  "sessionId": "...",
  "status": "completed",
  "steps": 2,
  "startedAt": "2026-12-07T10:00:00.000Z",
  "completedAt": "2026-12-07T10:00:01.000Z",
  "answer": "...",
  "toolCalls": []
}
```

## 9. 包对外接口

新增 workspace。该包保持 `private: true`，只供仓库内部 workspace 和测试导入，
不在阶段 F 发布到 npm：

```text
packages/run-store
```

核心接口：

```ts
interface JsonlRunStore {
  beginRun(input: { runId: string; sessionId: string }): Promise<RunWriter>
  loadRun(runId: string): Promise<StoredRun>
  replayRun(
    runId: string,
    options?: { onEvent?: (event: RunEventRecord) => void | Promise<void> },
  ): Promise<StoredRun>
}

interface RunWriter {
  readonly session: Session
  commit(result: AgentRunResult): Promise<void>
}

interface StoredRun {
  readonly runId: string
  readonly sessionId: string
  readonly session: Session
  readonly events: readonly RunEventRecord[]
  readonly result: AgentRunResult
}
```

同时提供：

```ts
runStorePreset({ store })
runStoreToken
createJsonlRunStore({ rootDir })
```

`runStorePreset` 只把 store 注册到 Runtime Context；Agent Loop 不依赖它。

`createJsonlRunStore({ rootDir })` 的 `rootDir` 直接作为运行记录根目录；TUI 默认传入 `runs`，
因此默认文件路径保持为 `runs/<run-id>/`。

## 10. Harness 集成

`MiniHarnessOptions` 增加可选的 `runStore` 服务入口。`createMiniHarness()`：

1. 安装 plugins；
2. 如果存在 `runStoreToken`，读取 store；
3. 每次 `run(input)` 生成 UUID 标识；
4. 调用 `beginRun()` 获取 Session；
5. 调用 Agent Loop 并传入 `runId`；
6. 无论状态为 completed、failed 还是 max-steps-reached，都调用 `commit(result)`；
7. commit 失败时向调用方抛出明确错误，不伪造成功。

`apps/tui/src/harness.ts` 增加 `runStorePreset`，默认根目录为 `runs`，允许通过构造参数覆盖。
`runs/` 加入 `.gitignore`。

## 11. 恢复与回放语义

### 恢复

`loadRun(runId)`：

- 读取并解析 `session.jsonl`；
- 要求 `seq` 连续；
- 使用 `createSession()` 的恢复入口重建消息和记录；
- 读取 `events.jsonl` 和 `result.json`；
- 校验 `runId`、`sessionId`、事件序列和最终 `RunRecord` 一致；
- 返回可供后续新运行继续使用的 Session。

阶段 F 不提供“从中断步骤继续执行”的功能，但允许调用方基于恢复的 Session 发起下一次
Harness 运行。

### 回放

`replayRun(runId, { onEvent })`：

- 执行与恢复相同的完整性校验；
- 按 `seq` 顺序把每个持久化事件传给 `onEvent`；
- 不调用 Provider、ToolExecutor 或 Crawler；
- 返回同一个 `StoredRun`；
- 如果事件顺序、结果状态或最终答案不一致，返回结构化错误。

## 12. 错误处理

引入 `RunStoreError` 和稳定错误码：

- `invalid-run-id`
- `run-not-found`
- `invalid-record`
- `inconsistent-run`
- `write-failed`

读取时遇到损坏 JSON、空文件、不连续 `seq`、缺少 result 或 ID 不一致时，不返回部分成功。
写入时使用临时文件加 rename；失败后清理临时文件，并保留原始错误信息。

## 13. 测试计划

- Core：
  - UUID 由 Harness 生成且不同运行不同；
  - RunRecord 包含运行标识、时间戳和事件序号；
  - 现有 Agent Loop 行为不回归。
- run-store：
  - 完整运行生成三个文件且内容可解析；
  - completed / failed / max-steps-reached 都能保存；
  - load 后 Session 消息和记录一致；
  - replay 事件顺序一致且不调用 Provider/工具；
  - 不存在 run、坏 JSON、断序、结果不一致时返回类型化错误；
  - 临时文件写入失败不会留下伪完成目录。
- TUI harness：
  - 默认启用 run-store；
  - 运行后能读取生成的记录；
  - 未配置 run-store 的 MiniHarness 仍保持纯内存行为。
- 整体：
  - `npm run check` 通过；
  - 离线 Demo 不依赖 `runs/`。

## 14. 验收标准

- 一次 Harness 运行可在 `runs/<run-id>/` 下找到 Session、事件和结果文件。
- 使用 `loadRun()` 能恢复相同 Session 和最终结果。
- 使用 `replayRun()` 能按顺序重放事件并校验结果一致。
- 损坏或不一致的记录不会被当作成功运行。
- Core 不依赖文件系统或 `run-store`。
- 文档同步更新 `README.md`、`docs/architecture.md`、`docs/current-status.md`、
  `docs/development-guide.md` 和阶段进度记录。

## 15. 待确认的决策

本设计采用以下默认决策：

1. 恢复仅针对已完成运行；
2. 回放只重放持久化事件，不重新执行 LLM 或工具；
3. 默认 TUI 使用 `runs/`，库调用不配置 store 时保持内存行为；
4. 结果文件和 Session 中的 RunRecord 允许保留事件快照，优先保证可审计性。
