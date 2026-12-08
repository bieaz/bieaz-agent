# 阶段 G0：Core 契约收口

> 日期：2026-12-07
> 状态：已完成

- 设计：
  [`docs/superpowers/specs/2026-12-07-phase-g0-core-contract-design.md`](../superpowers/specs/2026-12-07-phase-g0-core-contract-design.md)
- 计划：
  [`docs/superpowers/plans/2026-12-07-phase-g0-core-contract.md`](../superpowers/plans/2026-12-07-phase-g0-core-contract.md)

## 目标

在阶段 G 引入取消、重试、超时和任务状态之前，先固定 Run 与 Session 的生命周期，并消除
完成、失败、达到步数上限三种终止状态之间的类型歧义。

## 采用的边界：方案 A

```text
一次用户输入
  -> 一个 Run
  -> 一个独立 Session
```

- Run 内共享完整消息和工具调用上下文。
- 不同用户输入默认不共享 Session。
- Session 由调用方创建并持有，AgentLoop 和 RunStore 接收同一个 Session 实例。
- RunStore 只校验、快照和持久化该 Session，不再隐式创建 `writer.session`。
- TUI 每次输入仍生成新的 `runId`、`sessionId` 和 Session。

升级到跨 Run、跨输入复用 Session 的 B/C 方案时，可以保留显式 `sessionId`、调用方拥有的
Session 和 `BeginRunInput.session` 接缝，再增加 SessionStore 或 `runInSession()`。G0 不提前
实现这些能力。

## 完成内容

### 1. SessionRecord 与 RunRecord

- `SessionRecord` 改为 `kind` 判别联合：`message` 必须携带 `message`，`run` 必须携带 `run`。
- `RunRecord` 改为按状态判别：
  - `completed` 必须携带 `answer`，不得携带 `error`；
  - `failed` 必须携带 `error`，不得携带 `answer`；
  - `max-steps-reached` 不得携带 `answer` 或 `error`。
- JSONL 加载和 RunStore 结果校验使用相同状态约束。
- 持久化的 Tool Call 参数必须是对象且不能是数组，与 AgentLoop 的 Provider 响应校验一致。

### 2. AgentLoop 终止路径

- `AgentRunOptions.runId` 改为必填，由调用方生成。
- Core 删除 `node:crypto` 依赖。
- Session 初始化纳入失败边界，初始化异常返回结构化 failed。
- completed、failed、max-steps-reached 统一只追加一次 RunRecord。
- failed 和 max-steps 不再伪造 `answer: ''`。
- Provider Tool Call 在写入 Session 前完成校验：
  - `id` 为非空字符串；
  - `name` 为非空字符串；
  - `arguments` 为非数组对象；
  - 可选 `content` 若存在必须为字符串。

### 3. LLM 请求单一真源

- `LlmRequest` 只保留 `messages` 和 `tools`。
- 删除 `LlmRequest.systemPrompt`。
- DeepSeekProvider 不再合成 system message；System Prompt 由 AgentLoop 明确写入 Session。

### 4. ToolRuntime

- 新增统一 `ToolRuntime`：同时提供 `list()` 和执行能力。
- `createToolRuntime(registry)` 的 `list()` 与执行共享同一个 Registry。
- AgentLoop 依赖从分离的 `registry` / `executor` 收敛为一个 `runtime`。

### 5. RunStore Session 所有权

- `BeginRunInput` 增加调用方传入的 `session`。
- `beginRun()` 校验 `session.id === sessionId`。
- `RunWriter` 不再暴露 `session`。
- `commit()` 使用调用方 Session 的 records，并校验 Session 最后一条 RunRecord 与提交结果一致。

## 验证

- `packages/core/test/agent-loop.test.ts`：16/16 通过。
- `packages/llm/test/providers.test.ts`：11/11 通过。
- `packages/run-store/test/store.test.ts` 与 `store-errors.test.ts`：15/15 通过。
- 全量 `npm test`：24 个测试文件、224 项测试通过。
- 全量 `npm run build`：通过。

## 下一步

进入阶段 G：LLM 与任务执行鲁棒性。G 将以本阶段固定的 Run / Session 契约、
状态判别联合、Provider 响应边界和 ToolRuntime 为前置条件。

## 明确不在 G0 范围

- 跨 Run 的多轮 Session / SessionStore；
- Provider 或工具取消、超时与重试；
- Task 状态机、任务队列和崩溃恢复；
- `max-steps-reached` 终端事件，仍属于阶段 H；
- 修改 Provider 的 Tool Call JSON 解析策略，留待阶段 G 处理。
