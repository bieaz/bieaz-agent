# 阶段 B：Agent Core 可靠性强化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 补齐 Agent Core 在 Provider 异常、工具参数校验、Run Record、事件错误隔离和服务键类型方面的可靠性，满足阶段 B 验收。

**Architecture:** 改动集中在 `packages/runtime` 和 `packages/core`。EventDispatcher 增加可选的错误处理回调；Context 移除字符串键；ToolExecutor 增加递归 object 校验；RunRecord 扩展为可回放结构；AgentLoop 增加非法响应防御并采集事件/工具记录。

**Tech Stack:** TypeScript ESM、Vitest、Node.js 22+。

**Spec:** `docs/superpowers/specs/2026-12-03-phase-b-agent-core-reliability-design.md`

## Global Constraints

- Node.js `>=22`，npm `>=10.9.0`。
- 不引入新依赖。
- 不修改 TUI 最小形态。
- 不进入阶段 C/D/F/G。
- 用户没有明确要求时不执行 Git 提交或 push。
- 完成后执行 `npm run check`，默认 demo 必须输出 `status: completed`。

## Review Focus

- EventDispatcher 的 handler 抛错后，剩余 handler 仍必须执行，且默认不向上抛错。
- `Context.set/get/require/has` 不再接受字符串 key；调用字符串应产生 TypeScript 编译错误。
- 嵌套 object 参数校验必须递归拒绝 unknown 字段、缺少 required、类型错误。
- `RunRecord` 必须包含 `toolCalls`、`events`，且失败路径也保留已发生的工具记录和事件。
- Provider 返回 `null`、缺 `type`、`toolCalls` 非数组等非法响应时，Agent 返回 `failed`，不能崩溃。

---

### Task 1: EventDispatcher 错误隔离

**Files:**

- Modify: `packages/runtime/src/events.ts`
- Test: `packages/runtime/test/runtime.test.ts`

**Interfaces:**

- Produces:
  - `EventDispatcherOptions`
  - `createEventDispatcher<TEvents>(options?: EventDispatcherOptions)`
  - `EventDispatcher.emit` 继续返回 `Promise<void>`

**Steps:**

- [ ] 新增失败测试：两个 handler，第一个抛错，第二个仍执行，`onHandlerError` 收到错误。
- [ ] 运行测试确认失败。
- [ ] 修改 `createEventDispatcher`，在 `emit` 中捕获 handler 异常并调用 `onHandlerError`。
- [ ] 运行测试确认通过。
- [ ] 新增测试：未配置 `onHandlerError` 时，emit 不抛出，剩余 handler 仍执行。

### Task 2: 移除 Context 字符串服务键

**Files:**

- Modify: `packages/runtime/src/context.ts`
- Test: `packages/runtime/test/runtime.test.ts`

**Interfaces:**

- Produces:
  - `Context.set<T>(token: ServiceToken<T>, value: T): void`
  - `Context.get<T>(token: ServiceToken<T>): T | undefined`
  - `Context.require<T>(token: ServiceToken<T>): T`
  - `Context.has(token: ServiceToken<unknown>): boolean`

**Steps:**

- [ ] 修改 `Context` 接口和实现，移除字符串重载，`keyOf` 只接受 `ServiceToken<unknown>`。
- [ ] 运行 `npm run typecheck`，修复字符串调用。
- [ ] 运行 runtime 测试，确认服务解析和插件生命周期正常。

### Task 3: ToolPropertySchema 增加 object 校验

**Files:**

- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/core/src/tools/executor.ts`
- Test: `packages/core/test/tools.test.ts`

**Interfaces:**

- Produces:
  - `ToolPropertySchema` 递归 object 类型
  - `validateProperty` 支持 `object`

**Steps:**

- [ ] 新增失败测试：嵌套 object 的 required、unknown 字段、类型错误。
- [ ] 运行测试确认失败。
- [ ] 实现递归 object schema 和校验。
- [ ] 运行测试确认通过。

### Task 4: RunRecord 增强与 Agent Loop 记录

**Files:**

- Modify: `packages/core/src/session/session.ts`
- Modify: `packages/core/src/session/types.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Test: `packages/core/test/agent-loop.test.ts`

**Interfaces:**

- Produces:
  - `RecordedToolCall`
  - `RunEventRecord`
  - `RunRecord` 含 `answer?`、`toolCalls?`、`events?`
  - `AgentRunResult` 含 `answer` 和记录型 `toolCalls`

**Steps:**

- [ ] 新增失败测试：完成运行后 `result.toolCalls` 含调用、结果、耗时，`result.events` 含事件序列。
- [ ] 新增失败测试：工具失败后 Run Record 保留失败结果和失败原因。
- [ ] 运行测试确认失败。
- [ ] 扩展类型，AgentLoop 收集工具记录和事件。
- [ ] 更新旧断言到新记录结构。
- [ ] 运行测试确认通过。

### Task 5: Provider 非法响应防御与 System Prompt 真源测试

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Test: `packages/core/test/agent-loop.test.ts`

**Interfaces:**

- Produces:
  - AgentLoop 对 `LlmResponse` 的运行时校验。

**Steps:**

- [ ] 新增失败测试：Provider 返回非法响应时 Agent 返回 `failed` 且不崩溃。
- [ ] 新增失败测试：Session 已有 system message 时不重复写入。
- [ ] 运行测试确认失败。
- [ ] 实现响应校验；补充 System Prompt 逻辑测试。
- [ ] 运行测试确认通过。

### Task 6: 文档与阶段记录

**Files:**

- Modify: `docs/current-status.md`
- Modify: `CHANGELOG.md`
- Create: `docs/progress/0009-phase-b-agent-core-reliability.md`

**Steps:**

- [ ] 同步 current-status 的测试数和阶段 B 状态。
- [ ] CHANGELOG 记录 Unreleased 变更。
- [ ] 创建 progress 0009，写入验收结果和下一步。

### Task 7: 最终验收

**Files:**

- 全部改动

**Steps:**

- [ ] 运行 `npm run check`。
- [ ] 运行 `node apps/demo/dist/index.js`。
- [ ] 运行 `npm run verify:clean`。
- [ ] 确认工作区状态并报告，不擅自提交。
