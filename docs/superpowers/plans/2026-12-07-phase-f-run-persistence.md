# 阶段 F：Session / Run 持久化实施计划

> **给执行代理：** 必须使用 `superpowers:subagent-driven-development`（推荐）或 `superpowers:executing-plans`，按任务逐步执行本计划。使用 `- [ ]` 跟踪步骤。

**目标：** 将每次已完成的 Agent 运行保存为 JSONL Session 日志、JSONL 事件日志和 JSON 结果，并支持经过校验的恢复与审计回放。

**架构：** Core 增加稳定的运行标识、时间戳、事件序号和 Session 恢复能力。新增私有 workspace `@crawler-agent/run-store`，由它负责文件格式、读写和完整性校验；通过 Runtime Plugin 注册服务，`tui-core` 只在已安装该插件时使用持久化。

**技术栈：** Node.js 22、TypeScript ESM、`node:fs/promises`、`node:crypto`、Vitest、Runtime Plugin。

**设计文档：** `docs/superpowers/specs/2026-12-07-phase-f-run-persistence-design.md`

## 全局约束

- Core 不得导入 `node:fs` 或 `@crawler-agent/run-store`。
- 新 workspace 必须保持 `private: true`，不发布到 npm。
- 存储结构固定为 `runs/<run-id>/session.jsonl`、`events.jsonl` 和 `result.json`。
- 只持久化已完成的运行记录，不在阶段 F 实现运行中崩溃恢复。
- 回放只重新发送已保存事件并校验结果，不得重新调用 Provider 或工具。
- 未安装 run-store 插件的 MiniHarness 必须保持纯内存行为。
- 写入失败必须向调用方抛出，不能留下看起来已经完成的伪运行目录。
- 未经用户明确要求，不执行 commit、push，也不修改归档文档。
- run ID 和 session ID 使用 `crypto.randomUUID()` 生成。
- 遵守严格 TypeScript、ESM `.js` 导入后缀和现有 workspace/export 约定。

## 审查重点

- 包含路径分隔符或路径穿越段的 run ID 必须在访问文件系统前被拒绝。
- 空文件、损坏 JSON、截断 JSONL 或序号不连续的记录必须返回 `invalid-record`，不能返回部分运行。
- 已存在的运行目录必须拒绝复用，不能覆盖已有审计记录。
- 写入失败或权限失败必须让 `commit()` reject，并且不能留下可被误认为完整的最终文件。
- ID、事件序号、Session 中最后一个 RunRecord 或最终答案不一致时，必须返回 `inconsistent-run`。

---

## 文件结构

### Core

- 修改 `packages/core/src/events.ts`：事件 payload 增加 `runId`。
- 修改 `packages/core/src/session/session.ts`：增加运行元数据和 `restoreSession()`。
- 修改 `packages/core/src/session/index.ts`：导出新的 Session API。
- 修改 `packages/core/src/agent/types.ts`：增加运行选项和结果元数据。
- 修改 `packages/core/src/agent/agent.ts`：生成 ID、时间戳和带序号事件。
- 修改 `packages/core/test/session.test.ts`：覆盖恢复和序号连续性。
- 修改 `packages/core/test/agent-loop.test.ts`：覆盖运行元数据和事件序号。

### Run Store

- 创建 `packages/run-store/package.json`：私有 workspace 元数据和导出配置。
- 创建 `packages/run-store/tsconfig.json`：引用 Core 和 Runtime。
- 创建 `packages/run-store/src/types.ts`：store、writer、stored-run 和输入类型。
- 创建 `packages/run-store/src/errors.ts`：类型化错误码和错误类。
- 创建 `packages/run-store/src/store.ts`：文件写入、加载、校验和回放。
- 创建 `packages/run-store/src/preset.ts`：服务 token 和 Runtime Plugin。
- 创建 `packages/run-store/src/index.ts`：包内对外导出。
- 创建 `packages/run-store/test/store.test.ts`：保存、加载和回放正常路径。
- 创建 `packages/run-store/test/store-errors.test.ts`：损坏记录和不一致记录。

### Harness 与应用

- 修改 `packages/tui-core/package.json`：增加 run-store 依赖。
- 修改 `packages/tui-core/tsconfig.json`：增加 run-store 项目引用。
- 修改 `packages/tui-core/src/harness.ts`：检测服务、生成 UUID、提交结果、暴露 store。
- 创建 `packages/tui-core/test/run-persistence.test.ts`：持久化集成测试。
- 修改 `packages/tui-core/test/harness.test.ts`：覆盖纯内存模式回归。
- 修改 `apps/tui/package.json`：让应用可直接组合 run-store。
- 修改 `apps/tui/tsconfig.json`：增加 run-store 项目引用。
- 修改 `apps/tui/src/harness.ts`：默认在 `runs/` 安装 JSONL store。
- 修改 `apps/tui/src/index.ts`：输出已持久化的 `runId`。
- 修改 `apps/tui/test/harness.test.ts`：使用临时运行目录测试。
- 修改 `.gitignore`：忽略 `runs/`。

### 文档

- 修改 `README.md`：当前里程碑、运行文件、恢复和回放边界。
- 修改 `docs/architecture.md`：run-store 依赖和调用流程。
- 修改 `docs/current-status.md`：阶段 F 完成状态和已知限制。
- 修改 `docs/development-guide.md`：将 F 标记为完成，并明确下一步是 G。
- 创建 `docs/progress/0014-phase-f-run-persistence.md`：交付和验证记录。

### Task 1: Core 运行标识、事件日志和 Session 恢复

**文件：**

- 修改：`packages/core/src/events.ts`
- 修改：`packages/core/src/session/session.ts`
- 修改：`packages/core/src/session/index.ts`
- 修改：`packages/core/src/agent/types.ts`
- 修改：`packages/core/src/agent/agent.ts`
- 测试：`packages/core/test/session.test.ts`
- 测试：`packages/core/test/agent-loop.test.ts`

**接口：**

- 使用：现有的 `Session`、`RunRecord`、`AgentLoop` 和 `EventDispatcher` 契约。
- 产出：`restoreSession(id: string, records: readonly SessionRecord[]): Session`。
- 产出：`AgentRunOptions` 增加可选 `runId?: string`。
- 产出：`RunEventRecord` 包含 `seq`、`at`、`runId`、`type` 和 `payload`。
- 产出：`RunRecord` 必须包含 `runId`、`sessionId`、`startedAt` 和 `completedAt`。
- 产出：Agent 事件 payload 同时包含 `runId` 和 `sessionId`。

- [ ] **步骤 1：编写失败的 Session 恢复测试**

在 `packages/core/test/session.test.ts` 增加测试 `restores contiguous session records and continues sequence numbers`。断言 `restoreSession('restored', records)` 返回相同消息、保留已有时间戳、遇到重复或断序时抛出 `session records must be contiguous`，并且当输入末尾 `seq` 为 3 时，下一条记录使用 `seq` 4。

- [ ] **步骤 2：运行 Session 测试并确认失败**

运行：`npx vitest run packages/core/test/session.test.ts`
预期：FAIL，因为 `restoreSession` 尚未导出。

- [ ] **步骤 3：实现 Session 恢复**

在 `session.ts` 和 `session/index.ts` 导出 `restoreSession(id: string, records: readonly SessionRecord[]): Session`。校验 `record.seq === index + 1`，克隆输入数组，根据最后一条记录初始化下一个序号，并复用与 `createSession()` 相同的追加和快照行为。

- [ ] **步骤 4：运行 Session 测试并确认通过**

运行：`npx vitest run packages/core/test/session.test.ts`
预期：PASS。

- [ ] **步骤 5：编写失败的 Agent 元数据和事件测试**

在 `packages/core/test/agent-loop.test.ts` 增加测试 `records stable run metadata and sequenced events`。传入 `runId: 'run-core-1'`，创建 Session `session-core-1`，断言结果包含该 run ID 和 Session ID，`startedAt`/`completedAt` 可解析，事件 `seq` 为连续的 `1..n`。断言每个事件 payload 都包含 `runId: 'run-core-1'` 和 `sessionId: 'session-core-1'`。再运行一次不显式传 ID 的任务，断言得到不同的非空 `runId`。

- [ ] **步骤 6：运行 Agent 测试并确认失败**

运行：`npx vitest run packages/core/test/agent-loop.test.ts`
预期：FAIL，因为元数据和带序号事件字段尚不存在。

- [ ] **步骤 7：实现 Core 元数据和事件序号**

按接口定义更新 `RunEventRecord` 和 `RunRecord`。在 `AgentRunOptions` 增加可选 `runId`，缺省值使用 `crypto.randomUUID()`。在第一个事件前记录 `startedAt`，在每次追加结果前记录 `completedAt`。为事件生成从 1 开始的运行内序号和 ISO 时间戳，并在所有事件 payload 中加入 `runId`。保持现有 completed、failed 和 max-steps-reached 行为不变。

- [ ] **步骤 8：运行 Core 测试并确认通过**

运行：`npx vitest run packages/core/test/session.test.ts packages/core/test/agent-loop.test.ts`
预期：PASS，且现有 Agent 测试无回归。

### Task 2: JSONL Run Store 写入和加载

**文件：**

- 创建：`packages/run-store/package.json`
- 创建：`packages/run-store/tsconfig.json`
- 创建：`packages/run-store/src/types.ts`
- 创建：`packages/run-store/src/errors.ts`
- 创建：`packages/run-store/src/store.ts`
- 创建：`packages/run-store/src/index.ts`
- 测试：`packages/run-store/test/store.test.ts`

**接口：**

- 使用：Core 的 `Session`、`RunEventRecord`、`AgentRunResult`、`createSession` 和 `restoreSession`。
- 产出：`createJsonlRunStore(options: { rootDir: string }): JsonlRunStore`。
- 产出：`RunWriter` 包含 `runId`、`sessionId`、`session` 和 `commit(result: AgentRunResult): Promise<void>`。
- 产出：`StoredRun` 包含 `runId`、`sessionId`、`session`、`events` 和 `result`。
- 产出：`RunStoreErrorCode`，值为 `invalid-run-id | run-not-found | invalid-record | inconsistent-run | write-failed`。
- 产出：`RunStoreError`，包含可读的 `code`、`message` 和可选 `cause`。

- [ ] **步骤 1：创建私有 workspace 清单和 TypeScript 引用**

创建 `packages/run-store/package.json`，遵循现有 workspace 导出约定，依赖 `@crawler-agent/core` 和 `@crawler-agent/runtime`，设置 `private: true`，并包含 build/typecheck 脚本。创建 `packages/run-store/tsconfig.json`，继承根配置并引用 `../core` 与 `../runtime`。

- [ ] **步骤 2：编写失败的保存/加载测试**

创建 `packages/run-store/test/store.test.ts`，使用 `mkdtemp(join(tmpdir(), 'crawler-run-store-'))`。增加测试 `writes session, events, and result files and loads an equivalent run`。使用 echo 工具和 `createAgentLoop` 构建有效的 completed 结果，用固定 UUID 调用 `beginRun()`，运行 loop，调用 `commit()`，断言三个精确文件存在；`loadRun()` 返回相同消息、事件、状态、答案和工具调用；恢复后的 Session 可以追加下一条记录且不会重复使用序号。

- [ ] **步骤 3：运行 run-store 测试并确认失败**

运行：`npx vitest run packages/run-store/test/store.test.ts`
预期：FAIL，因为包实现不存在。

- [ ] **步骤 4：实现类型、错误类和原子提交**

按接口定义创建类型和错误类。实现 `beginRun()`，创建内存 Session，并在任何文件系统操作前拒绝非法 ID。实现 `commit()`：在 `rootDir` 下创建 `<run-id>/`，把三个文件写入唯一临时路径，再 rename 为最终文件名；TUI 默认把 `rootDir` 设为 `runs`，所以项目中的最终路径是 `runs/<run-id>/`。任一步骤失败时删除临时文件和已经 rename 的部分文件，如果是空目录也删除，最后抛出 `RunStoreError('write-failed', ..., { cause })`。如果运行目录已经包含最终文件，必须拒绝。

- [ ] **步骤 5：实现带校验的加载**

实现 `loadRun()`：读取三个文件，解析每个 JSONL 行，要求 Session 和事件序号连续，调用 `restoreSession()`，并校验 `runId`/`sessionId`、事件数组、Session 中最后一个 RunRecord 和 completed 运行答案一致。文件不存在映射为 `run-not-found`，解析或序号问题映射为 `invalid-record`，跨文件不一致映射为 `inconsistent-run`。

- [ ] **步骤 6：运行保存/加载测试并确认通过**

运行：`npx vitest run packages/run-store/test/store.test.ts`
预期：PASS。

### Task 3: 回放和失败路径校验

**文件：**

- 修改：`packages/run-store/src/types.ts`
- 修改：`packages/run-store/src/store.ts`
- 修改：`packages/run-store/src/index.ts`
- 测试：`packages/run-store/test/store-errors.test.ts`

**接口：**

- 使用：任务 2 的 `JsonlRunStore`、`RunStoreError`、`StoredRun` 和 `RunEventRecord`。
- 产出：`replayRun(runId: string, options?: { onEvent?: (event: RunEventRecord) => void | Promise<void> }): Promise<StoredRun>`。

- [ ] **步骤 1：编写失败的回放测试**

增加测试 `replays persisted events in order without executing tools`。保存一次运行后，把 `onEvent` spy 传给 `replayRun()`，断言事件类型和序号与保存日志一致，返回的状态和答案与 `loadRun()` 一致，并且原工具 execute spy 没有被再次调用。断言 `onEvent` 抛错时 replay promise reject。

- [ ] **步骤 2：运行回放测试并确认失败**

运行：`npx vitest run packages/run-store/test/store-errors.test.ts -t "replays persisted events"`
预期：FAIL，因为 `replayRun` 尚未实现。

- [ ] **步骤 3：实现审计回放**

基于 `loadRun()` 实现 `replayRun()`，按存储顺序遍历事件，对每个事件等待 `onEvent`，最后返回已加载的 `StoredRun`。不得实例化或调用 Provider、ToolExecutor 或任何工具。

- [ ] **步骤 4：编写失败的损坏和不一致测试**

增加测试：`rejects unsafe run ids before filesystem access`、`rejects missing and malformed JSONL records`、`rejects duplicate run directories without overwriting`、`rejects mismatched identities and event sequences`、`rejects a final answer inconsistent with the Session`。断言它们产生审查重点中要求的精确错误码，并断言重复/覆盖尝试后原始文件不变。

- [ ] **步骤 5：运行失败路径测试并确认失败**

运行：`npx vitest run packages/run-store/test/store-errors.test.ts`
预期：FAIL，因为校验逻辑尚未完成。

- [ ] **步骤 6：完成校验和清理行为**

增加路径安全的 run ID 校验、重复运行目录拒绝、严格记录形状检查、身份/序号/最终答案交叉校验，以及写入失败后的清理，确保不会留下看起来完整的结果文件。保留原始 cause，但不得暴露密钥。

- [ ] **步骤 7：运行全部 run-store 测试并确认通过**

运行：`npx vitest run packages/run-store/test`
预期：PASS。

### Task 4: Runtime Plugin 和 MiniHarness 集成

**文件：**

- 创建：`packages/run-store/src/preset.ts`
- 修改：`packages/run-store/src/index.ts`
- 修改：`packages/tui-core/package.json`
- 修改：`packages/tui-core/tsconfig.json`
- 修改：`packages/tui-core/src/harness.ts`
- 修改：`packages/tui-core/test/harness.test.ts`
- 测试：`packages/tui-core/test/run-persistence.test.ts`

**接口：**

- 使用：`RunStore`、`createJsonlRunStore()` 和 `runStorePreset()`。
- 产出：`runStoreToken: ServiceToken<RunStore>`。
- 产出：`runStorePreset(options: { store: RunStore }): Plugin`。
- 产出：`MiniHarness.runStore?: RunStore`。
- 产出：`MiniHarness.run(input: string): Promise<AgentRunResult>`；结果包含 UUID `runId`/`sessionId`，安装 store 时自动提交。

- [ ] **步骤 1：编写失败的插件和 Harness 持久化测试**

创建 `packages/tui-core/test/run-persistence.test.ts`。增加测试 `installs run-store through the runtime context and commits each harness run`：创建临时 store，传入 `runStorePreset({ store })`，运行脚本化 MockProvider，断言 `harness.runStore === store`、`store.loadRun(result.runId)` 成功，连续两次运行的 run/session ID 不同。增加测试 `keeps harness memory-only when no run-store plugin is installed`，断言 `harness.runStore` 为 undefined，但运行仍能完成。

- [ ] **步骤 2：运行集成测试并确认失败**

运行：`npx vitest run packages/tui-core/test/run-persistence.test.ts`
预期：FAIL，因为 preset、token 和 harness 集成尚未实现。

- [ ] **步骤 3：实现 Runtime Plugin 服务**

创建 `packages/run-store/src/preset.ts`，定义 `runStoreToken = createServiceToken<RunStore>('runStore')`。使用 `definePlugin('run-store', ...)` 实现 `runStorePreset({ store })`，把 store 注册到 context。从 `run-store/src/index.ts` 导出 token 和 preset。

- [ ] **步骤 4：将服务集成到 MiniHarness**

给 `tui-core` 增加 run-store 依赖和项目引用。安装插件后读取 `runStoreToken`，仅在存在时暴露到 harness。在 `run()` 中生成 UUID run/session ID，配置 store 时调用 beginRun，把 writer Session 和 `runId` 传给 Agent Loop，返回前等待 `commit(result)`。没有 store 时保持现有内存路径和 dispose 行为。

- [ ] **步骤 5：运行 Harness 测试并确认通过**

运行：`npx vitest run packages/tui-core/test/harness.test.ts packages/tui-core/test/run-persistence.test.ts`
预期：PASS，包括现有纯内存插件和 dispose 测试。

### Task 5: TUI 默认持久化和运行目录忽略规则

**文件：**

- 修改：`apps/tui/package.json`
- 修改：`apps/tui/tsconfig.json`
- 修改：`apps/tui/src/harness.ts`
- 修改：`apps/tui/src/index.ts`
- 修改：`apps/tui/test/harness.test.ts`
- 修改：`.gitignore`

**接口：**

- 使用：`createJsonlRunStore()`、`runStorePreset()` 和 `MiniHarness.runStore`。
- 产出：`TuiHarnessOptions.runsDir?: string`，默认值为 `runs`。
- 产出：每次 TUI 运行都保存到 `runsDir/<run-id>/`；默认 `runsDir` 为 `runs`，因此默认路径是
  `runs/<run-id>/`。

- [ ] **步骤 1：编写失败的 TUI Harness 测试**

在 `apps/tui/test/harness.test.ts` 增加测试 `persists runs under the configured directory`。通过 `runsDir` 使用临时目录，运行一次脚本化工具调用，断言 `harness.runStore` 已定义，`result.runId` 下三个文件存在，同时断言默认组合仍注册原有五个工具。

- [ ] **步骤 2：运行 TUI 测试并确认失败**

运行：`npx vitest run apps/tui/test/harness.test.ts`
预期：FAIL，因为 `runsDir` 和默认持久化尚未接入。

- [ ] **步骤 3：实现 TUI 组合和输出**

增加 run-store 依赖和项目引用。在 `createTuiHarness()` 中创建 `createJsonlRunStore({ rootDir: options.runsDir ?? 'runs' })`，并在工具 preset 前安装 `runStorePreset({ store })`。这里的 `runsDir` 直接是运行记录根目录。保持五个现有工具不变。每次 TUI 结果后输出 `run: <runId>`。把 `runs/` 加入 `.gitignore`。

- [ ] **步骤 4：运行 TUI 测试并确认通过**

运行：`npx vitest run apps/tui/test/harness.test.ts`
预期：PASS。

- [ ] **步骤 5：运行 TUI 冒烟检查**

运行：`printf ':quit\n' | npm run dev`
预期：进程正常退出，并列出原来的五个工具。

### Task 6: 文档、状态和完整验证

**文件：**

- 修改：`README.md`
- 修改：`docs/architecture.md`
- 修改：`docs/current-status.md`
- 修改：`docs/development-guide.md`
- 创建：`docs/progress/0014-phase-f-run-persistence.md`

**接口：**

- 使用：任务 1–5 的 Phase F 行为和验证结果。
- 产出：与已实现存储格式和边界一致的当前项目文档。

- [ ] **步骤 1：更新当前文档**

记录 run-store package、依赖方向、三个文件的布局、`runs/` 运行目录、`loadRun()`、`replayRun()`、不支持运行中恢复的边界，以及不会发布 npm 的事实。在状态和路线表中把阶段 F 标为完成，并指定阶段 G 为下一步。

- [ ] **步骤 2：增加阶段 F 进度记录**

记录目标、已完成内容、明确非目标、关键决策、验证命令和精确通过数量、环境、工作区状态及下一步。说明没有执行 commit 或 push。

- [ ] **步骤 3：格式化修改文件**

运行：`npm run format`
预期：退出码 0。

- [ ] **步骤 4：运行完整验证**

运行：`npm run check`
预期：格式检查、类型检查、全部测试和所有 workspace 构建全部通过。

- [ ] **步骤 5：运行持久化和 TUI 冒烟检查**

运行：`node apps/demo/dist/index.js`
预期：离线 Demo 输出 `status: completed`。

运行：`printf ':quit\n' | npm run dev`
预期：TUI 启动、列出五个工具并退出，不产生被 Git 跟踪的运行文件。

- [ ] **步骤 6：检查最终工作区**

运行：`git status --short` 和 `git diff --check`
预期：只有预期的源码、测试、配置、设计和文档改动；没有空白错误或 `runs/` 下被跟踪的文件。

## 自审

- 设计覆盖：任务 1–3 覆盖标识、时间戳、JSONL 文件、校验、恢复和回放；任务 4 覆盖插件隔离和可选 Harness 行为；任务 5 覆盖 TUI 集成和运行时目录忽略；任务 6 覆盖文档和验收。
- 失败路径覆盖：审查重点由任务 3 的损坏/路径/重复/错误测试，以及任务 1 的身份和序号测试覆盖。
- 类型一致性：`RunEventRecord`、`RunRecord`、`RunStore`、`RunWriter`、`StoredRun`、`runStoreToken` 和 `runStorePreset` 与已批准设计一致。
- 篇幅比例：计划只定义接口和测试意图，不复制实现函数体。
