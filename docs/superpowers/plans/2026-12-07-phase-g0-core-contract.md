# 阶段 G0：Core 契约收口实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 在阶段 G 前固化方案 A 的 Run/Session 生命周期，并收紧 Core 类型、运行收尾、Provider 响应和工具执行接口。

**Architecture:** Core 只接收调用方创建或恢复的 Session；MiniHarness 负责创建每个 Run 的独立 Session，RunStore 只负责持久化。AgentLoop 使用统一 ToolRuntime 和统一终态收尾路径，RunRecord/AgentRunResult 通过状态判别联合表达不变量；LlmRequest 只保留 messages 作为历史来源。

**Tech Stack:** Node.js 22、TypeScript strict + project references、npm workspaces、Vitest、Prettier。

**Spec:** `docs/superpowers/specs/2026-12-07-phase-g0-core-contract-design.md`

## Global Constraints

- 不实现 SessionStore、跨 Run 多轮上下文、取消、超时、重试、任务队列或阶段 H 的事件。
- Core 不得依赖 `node:fs`、run-store、具体爬虫、具体 UI；G0 完成后 Core 也不得直接依赖 `node:crypto`。
- `runId` 由调用方生成，并通过 `AgentRunOptions.runId` 显式传入。
- 运行结果必须满足：completed 有 `answer`，failed 有 `error`，max-steps-reached 不含成功答案或失败错误。
- 任何 Provider Tool Call 非法字段都必须在写入 Session 前被拒绝，并返回结构化 failed 结果。
- 不执行 commit、push 或 PR。
- 每个任务先写失败测试并观察红，再写最小实现；结束时运行相关测试。

## Review Focus

- Provider 返回的 tool call 缺失或空 `id`：不得写入半合法 assistant/tool 消息。
- Provider 返回 `arguments: null` 或数组：不得当作合法工具参数执行。
- RunStore 收到与结果不同 Session 的 writer：不得持久化不一致记录。
- failed 或 max-steps 结果被误读为有最终答案：调用方必须被告知正确状态。
- 初始化 Session 消息抛错：仍应产生 failed Run 记录，而不是让异常穿透。

---

### Task 1: 收紧 Session 与 Run 类型

**Files:**

- Modify: `packages/core/src/session/types.ts`
- Modify: `packages/core/src/session/session.ts`
- Modify: `packages/core/src/session/index.ts`
- Modify: `packages/core/test/session.test.ts`
- Modify: `packages/run-store/src/store.ts`
- Test: `packages/core/test/session.test.ts`, `packages/run-store/test/store-errors.test.ts`

**Interfaces:**

- Consumes: existing `Message`, `RecordedToolCall`, `RunEventRecord`.
- Produces: `SessionRecord` discriminated union; status-discriminated `RunRecord`; `AgentRunResult` with required `toolCalls` and `events`.

- [x] **Step 1: Add a failing session test for status payload requirements**

Add assertions that a completed record requires `answer`, a failed record requires `error`, and a max-steps record cannot carry `answer` or `error`. Use `expectTypeOf` if available, plus runtime append fixtures.

- [x] **Step 2: Run the focused test to verify RED**

Run: `npx vitest run packages/core/test/session.test.ts`
Expected: FAIL because the current type and session behavior do not enforce status-specific payloads.

- [x] **Step 3: Implement discriminated SessionRecord and RunRecord types**

Change `packages/core/src/session/session.ts` so message/run records each carry their required payload. Define `RunRecord` as a union with completed/failed/max-steps variants and keep `AgentRunResult` as the status union with required `toolCalls` and `events`. Update `messages()` to branch on `record.kind`.

- [x] **Step 4: Update RunStore validation to status-specific fields**

Change `validateSessionRecord`, `isRunRecord`, and `isAgentRunResult` so completed requires string `answer`, failed requires string `error`, and max-steps forbids both. Keep existing timestamp, sequence, identity, tool call, and event checks.

- [x] **Step 5: Run focused tests to verify GREEN**

Run: `npx vitest run packages/core/test/session.test.ts packages/run-store/test/store-errors.test.ts`
Expected: PASS.

### Task 2: Add unified ToolRuntime

**Files:**

- Modify: `packages/core/src/tools/executor.ts`
- Modify: `packages/core/src/tools/index.ts`
- Modify: `packages/core/test/tools.test.ts`
- Modify: call sites in `packages/core/test/agent-loop.test.ts`, `packages/run-store/test/store.test.ts`, `packages/run-store/test/store-errors.test.ts`, `packages/tui-core/src/harness.ts`

**Interfaces:**

- Consumes: `ToolRegistry`, `ToolExecutor`, `ToolDefinition`.
- Produces: `interface ToolRuntime extends ToolExecutor { list(): readonly ToolDefinition[] }` and `createToolRuntime(registry, timeoutMs?): ToolRuntime`.

- [x] **Step 1: Add failing ToolRuntime tests**

Test that `runtime.list()` returns the registry's tools and `runtime.execute()` uses the same registry. Test that a runtime can be passed without a separate executor or registry.

- [x] **Step 2: Run the focused test to verify RED**

Run: `npx vitest run packages/core/test/tools.test.ts`
Expected: FAIL because `ToolRuntime` and `createToolRuntime` are absent.

- [x] **Step 3: Implement ToolRuntime**

Keep `createToolExecutor(registry, timeoutMs)` as the execution primitive for compatibility. Add `createToolRuntime` that delegates execute and exposes `registry.list()`. Export the new interface and factory.

- [x] **Step 4: Update AgentLoop dependency and call sites**

Change `AgentLoopDependencies` to require `runtime: ToolRuntime`; replace `registry`/`executor` usage with `runtime.list()` and `runtime.execute()`. Update all in-repo tests and MiniHarness construction.

- [x] **Step 5: Run focused tests to verify GREEN**

Run: `npx vitest run packages/core/test/tools.test.ts packages/core/test/agent-loop.test.ts`
Expected: PASS after the AgentLoop test setup is migrated to `runtime`.

### Task 3: Unify AgentLoop finalization and response validation

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/src/llm.ts`
- Modify: `packages/core/src/agent/index.ts`
- Modify: `packages/core/test/agent-loop.test.ts`

**Interfaces:**

- Consumes: `ToolRuntime`, `Provider`, `LlmResponse`, `AgentRunOptions`.
- Produces: `AgentRunResult` status-specific union; `runId` required in `AgentRunOptions`; shared finalize helper for completed/failed/max-steps.

- [x] **Step 1: Add failing tests for finalization and invalid tool calls**

Add tests that:

- failed results have `error` and no `answer`;
- max-steps results have neither `answer` nor `error`;
- each terminal path appends exactly one run record;
- malformed tool call fields (`id`, `name`, `arguments`, optional `content`) produce a failed run and do not append the tool-call assistant message.

- [x] **Step 2: Run the focused test to verify RED**

Run: `npx vitest run packages/core/test/agent-loop.test.ts`
Expected: FAIL on missing status invariants and/or invalid tool-call validation.

- [x] **Step 3: Implement unified finalize and required runId**

Remove `node:crypto` and `randomUUID` from Core. Make `AgentRunOptions.runId` required. Implement one internal finalize path that builds a status-specific result, appends it once, and returns it. Keep terminal event behavior: completed emits `agent.completed`, failed emits `agent.failed`, max-steps emits no new terminal event. Include Session initialization inside the failure boundary.

- [x] **Step 4: Validate tool-call responses strictly**

In `packages/core/src/llm.ts` keep only `messages` and `tools` in `LlmRequest`. Extend `assertLlmResponse` to reject non-string final content, non-array toolCalls, non-string optional content, empty `id`/`name`, and non-object or array `arguments`. Ensure validation happens before appending the assistant tool-call message.

- [x] **Step 5: Run focused tests to verify GREEN**

Run: `npx vitest run packages/core/test/agent-loop.test.ts`
Expected: PASS.

### Task 4: Migrate LLM providers to message-only requests

**Files:**

- Modify: `packages/llm/src/deepseek-provider.ts`
- Modify: `packages/llm/test/providers.test.ts`
- Modify: `packages/llm/src/mock-provider.ts` if request fixtures need adjustment
- Test: `packages/llm/test/providers.test.ts`

**Interfaces:**

- Consumes: `LlmRequest` with `messages` and `tools` only.
- Produces: DeepSeek wire messages exactly matching the supplied `messages`, with no implicit system prompt.

- [x] **Step 1: Add a failing provider test**

Assert that `DeepSeekProvider` sends the supplied messages unchanged when no system message is present, and sends a supplied system message exactly once.

- [x] **Step 2: Run the focused test to verify RED**

Run: `npx vitest run packages/llm/test/providers.test.ts`
Expected: FAIL because the current request type and provider still read `systemPrompt`.

- [x] **Step 3: Remove systemPrompt fallback**

Delete `request.systemPrompt` use from `toWireMessages`; map `request.messages` directly. Update all provider test request fixtures to use message arrays.

- [x] **Step 4: Run provider tests to verify GREEN**

Run: `npx vitest run packages/llm/test/providers.test.ts`
Expected: PASS.

### Task 5: Move Session ownership to MiniHarness and RunStore callers

**Files:**

- Modify: `packages/run-store/src/types.ts`
- Modify: `packages/run-store/src/store.ts`
- Modify: `packages/run-store/test/store.test.ts`
- Modify: `packages/run-store/test/store-errors.test.ts`
- Modify: `packages/tui-core/src/harness.ts`
- Modify: `packages/tui-core/test/run-persistence.test.ts`
- Modify: `packages/core/test/agent-loop.test.ts`

**Interfaces:**

- Consumes: caller-owned `Session`.
- Produces: `BeginRunInput = { runId; sessionId; session }`; `RunWriter` no longer exposes or creates `session`; MiniHarness creates a fresh Session before calling `beginRun`.

- [x] **Step 1: Add failing RunStore ownership tests**

Assert that `beginRun` rejects a session whose `id` differs from `sessionId`, and that the writer commits the records from the caller-owned session. Assert that MiniHarness passes the created session to RunStore and still creates different session IDs per run.

- [x] **Step 2: Run focused tests to verify RED**

Run: `npx vitest run packages/run-store/test/store.test.ts packages/tui-core/test/run-persistence.test.ts`
Expected: FAIL because `BeginRunInput` and `RunWriter` still expose the old shape.

- [x] **Step 3: Implement caller-owned Session contract**

Change `BeginRunInput` to require `session`; remove `RunWriter.session`; make `beginRun` validate `session.id === sessionId` and commit `session.records()`. Update every test helper and MiniHarness call to construct/pass the Session.

- [x] **Step 4: Verify harness remains Run-level Session**

Keep `createMiniHarness.run()` generating a new `runId` and `sessionId` for every input, creating a new Session, passing it to `beginRun`, running the loop, and committing the result. Keep TUI behavior A: no cross-input context.

- [x] **Step 5: Run focused tests to verify GREEN**

Run: `npx vitest run packages/run-store/test/store.test.ts packages/run-store/test/store-errors.test.ts packages/tui-core/test/run-persistence.test.ts`
Expected: PASS.

### Task 6: Clean up Core runtime and record the stage

**Files:**

- Delete: `packages/core/src/runtime.ts`
- Create: `docs/progress/0015-phase-g0-core-contract.md`
- Modify: `docs/development-guide.md`
- Modify: `docs/architecture.md` if its RunStore/Session description is stale
- Test/verification: all workspace tests

- [x] **Step 1: Remove the unused Core runtime re-export**

Confirm no source or test imports `packages/core/src/runtime.ts`, then delete it.

- [x] **Step 2: Update stage documentation**

Record the implementation, tests, non-goals, B/C upgrade seam, and next step in `docs/progress/0015-phase-g0-core-contract.md`. Update G0 status to completed and G status to next step in `docs/development-guide.md`. Update any architecture sentence that says RunStore creates the Session.

- [x] **Step 3: Run formatting and full verification**

Run:

```sh
npm run format
npm run check
```

Expected: formatting check, typecheck, all tests, and build pass with exit code 0.

- [x] **Step 4: Inspect final diff and report**

Run `git diff --check` and `git status --short`. Do not commit or push. Report any deferred risks, notably that cross-input context remains a B/C upgrade.
