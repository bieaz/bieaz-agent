# 阶段 H5：检索闭环与预算模型纠偏实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修正 H2–H4 中把成本和轮次代理指标变成硬终止条件的行为，使检索在不牺牲证据完整性和可验证性的前提下受真实资源预算控制，并把停止原因、partial 状态、缓存恢复和评测口径统一。

**Architecture:** H5 只修改 Core 的 Run/Tool 预算与证据投影、WebFetch/WebSearch 的通用执行边界、Runner/TUI 的应用装配和本地评测器；不把 Bench 特判写进产品代码，不实现图片理解、浏览器自动化或 Research Agent。H4 代码快照 `fe872cb` 保留但不关闭，作为 H5 的 pre-correction baseline；H5 完成前不进入阶段 I/J。

**Tech Stack:** TypeScript 7、Node.js 22+、ESM、Vitest、npm workspaces、现有 Core/Runtime/WebSearch/WebFetch/ToolRuntime/RunStore/TUI/Runner。

**Design:** [`docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`](../specs/2027-01-01-phase-h5-retrieval-correction-design.md)

**Progress:** [`docs/progress/0017-phase-h-observability-efficiency.md`](../../progress/0017-phase-h-observability-efficiency.md)

## Global Constraints

- H4 代码快照 `fe872cb` 保留；H4 决策门未执行/此前未通过，不能把 H4 记为通过；H5 先于 I/J。
- 产品代码不得出现 Bench ID、题目 ID、Case ID、评分脚本、域名白名单特判或测试数据分支。
- 不以平均 Token/耗时下降单独宣称优化成功；答案质量、证据完整性和任务完成率不得下降。
- `Session`、`Events`、`Result` 是权威事实；H1 trace 必须可从权威文件重建；未知 usage 不能写成 0。
- 搜索/抓取 Key 只从环境变量读取；Key 不进入日志、Session、trace、artifact 或错误文本。
- 保留现有 SSRF 防护、DNS 固定、逐跳重定向校验、响应大小限制、artifact 去重、精确去重、真实 Abort 和只读并行上限。
- 所有超时/Run 预算必须分层明确，工具失败、预算终止、证据不足和答案错误不能合并。
- 每完成一个 Task 先运行目标测试、类型检查和必要的边界检查，再报告 diff 并等待用户批准 Git 操作；不要自行 commit/push/merge。

## Review Focus

- 一个已成功抓到页面但正文在导航之后的网页：`fetch_page` 必须保留可恢复正文线索，不能只把导航前缀发送给 Provider。
- 一个页面快照被缓存淘汰、随后需要 `extract_content` 的 Run：必须能通过 artifact 或重新抓取恢复，不能形成永久死引用。
- 一个需要超过两轮搜索/抓取/提取的普通多跳任务：不能在仍有实际搜索、抓取、墙钟和上下文预算时被固定轮次强制结束。
- 一个预算耗尽、但已取得部分证据的 Run：结果必须明确 `partial`、预算资源和未完成原因，不能只表现为普通 `answer-mismatch`。
- 一个没有真实搜索 Key 的 Runner 环境：DuckDuckGo demo 必须明确标记，不能伪装成真实 SERP；有 Key 时不能混入 demo 结果。
- 一个缺失 `BOCHA_API_KEY` 的评测：可以完成 Tavily/fake-client 预检，但必须保留 Bocha 实网 pending，不能宣称完整 H4/H5 通过。

## File Structure

- Modify: `docs/development-guide.md`、`docs/current-roadmap.md`、`docs/current-status.md`、`docs/progress/0017-phase-h-observability-efficiency.md`、`docs/superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md` — 阶段定义、状态和 H4 暂停决策对齐。
- Modify: `packages/core/src/session/session.ts`、`packages/core/src/agent/agent.ts`、`packages/core/src/tools/executor.ts`、`packages/core/src/tools/types.ts` — Run 终止资源、预算记账、预算提示和检索循环。
- Modify: `packages/core/src/context/projector.ts`、`packages/core/src/agent/agent.ts` — 证据优先级、内容摘要和最终综合。
- Modify: `packages/tools-webfetch/src/page-snapshot.ts`、`packages/tools-webfetch/src/tools.ts`、`packages/tools-webfetch/src/client.ts` — 首屏内容、快照容量和原始内容保留。
- Modify: `apps/runner/src/budget.ts`、`apps/runner/src/harness.ts`、`apps/runner/src/command.ts`、`apps/tui/src/harness.ts`、`packages/tui-core/src/harness.ts` — 工具白名单和 Runner/TUI 默认装配。
- Modify: `benchmarks/local-bench/evaluate.ts`、`benchmarks/local-bench/run-local.ts` — partial、预算资源、最终综合触发和工具 schema 元数据。
- Modify tests: `packages/core/test/agent-control.test.ts`、`packages/core/test/agent-context-projection.test.ts`、`packages/core/test/tool-profile-budget.test.ts`、`packages/tools-webfetch/test/page-snapshot.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、`packages/tools-webfetch/test/large-page.test.ts`、`apps/runner/test/budget.test.ts`、`apps/runner/test/harness.test.ts`、`benchmarks/local-bench/evaluate.test.ts`、`benchmarks/local-bench/run-local.test.ts`。

---

### Task 1: 对齐 H1–H5 阶段定义与状态

**Files:**

- Modify: `docs/development-guide.md`
- Modify: `docs/current-roadmap.md`
- Modify: `docs/current-status.md`
- Modify: `docs/progress/0017-phase-h-observability-efficiency.md`
- Modify: `docs/superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md`

**Interfaces:**

- Produces: H1 已完成；H2 实现已落地但阶段未关闭；H3 实现/离线验证完成但外部验收待执行；H4 代码快照 `fe872cb` 保留、决策门未执行/未通过、不关闭；H5 开始并作为 I/J 硬前置。

- [x] **Step 1: 更新阶段定义和状态表**

Run: `rg -n 'H2|H3|H4|H5|阶段 I|阶段 J' docs/development-guide.md docs/current-roadmap.md docs/current-status.md docs/progress/0017-phase-h-observability-efficiency.md`  
Expected: 四处状态一致，H4 不写成通过，H5 位于 I/J 前。

- [x] **Step 2: 记录 H4 决策门暂停**

Run: `rg -n '已暂停|H4 决策门|H5' docs/superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md`  
Expected: H4 Task 6 记录暂停原因、`fe872cb` 快照和后续复验条件。

- [x] **Step 3: 格式检查和文档自审**

Run: `npx prettier --check docs/development-guide.md docs/current-roadmap.md docs/current-status.md docs/progress/0017-phase-h-observability-efficiency.md docs/superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`  
Expected: PASS；若仅格式问题，运行 Prettier 后重跑。

---

### Task 2: 显式记录预算停止原因和 partial 状态

**Files:**

- Modify: `packages/core/src/session/session.ts`, `packages/core/src/agent/agent.ts`
- Modify: `packages/run-store/src/store.ts`, `packages/run-store/src/trace.ts`
- Modify: `benchmarks/local-bench/evaluate.ts`, `benchmarks/local-bench/run-local.ts`
- Test: `packages/core/test/agent-control.test.ts`, `packages/run-store/test/store.test.ts`, `benchmarks/local-bench/evaluate.test.ts`, `benchmarks/local-bench/run-local.test.ts`

**Interfaces:**

- Add optional `budgetResource?: RunBudgetResource` and `finalizationTrigger?: 'soft-budget' | 'budget-exhausted' | 'max-steps-reached'` to `RunRecordBase`.
- Add `completionReason?: RunCompletionReason`, `partial?: boolean`, `budgetResource?: RunBudgetResource`, `finalizationTrigger?: 'soft-budget' | 'budget-exhausted' | 'max-steps-reached'` to `RunCaseResult`.
- Extend `BenchFailureCategory` with `'budget-exhausted'`; `classifyBenchFailure()` checks `partial` and `completionReason` before `answer-mismatch`.
- Add `partialCases`、`budgetExhaustedCases`、`budgetResources`、`finalizationTriggers` to `BenchRunSummary`.
- Add `toolSchemaBytes`、`estimatedToolSchemaTokens` to per-case results and `totalToolSchemaBytes`、`totalEstimatedToolSchemaTokens` to summary; when H1 trace has a tool-free finalization attempt, record `finalizationContextRetentionRatio` (final projected tokens divided by the maximum prior tool-enabled projected tokens).

- [ ] **Step 1: Write failing contract tests**

Assert that a run forced by `maxContextTokens` returns `partial: true`, `completionReason: 'budget-exhausted'`, and `budgetResource: 'maxContextTokens'`; assert local-bench classifies it as `budget-exhausted`, not `answer-mismatch`; assert an old trace without the new fields still loads.

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/run-store/test/store.test.ts benchmarks/local-bench/evaluate.test.ts benchmarks/local-bench/run-local.test.ts`  
Expected: FAIL.

- [ ] **Step 2: Implement RunRecord, AgentLoop, RunStore and local-bench propagation**

Populate `budgetResource`/`finalizationTrigger` from the actual `ToolBudgetExhausted`/`SoftBudgetTrigger`/`maxSteps` branch; persist and validate optional fields; copy them from H1 trace into `results.jsonl` and summary. Preserve old trace compatibility.

- [ ] **Step 3: Run target tests and typecheck**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/run-store/test/store.test.ts benchmarks/local-bench/evaluate.test.ts benchmarks/local-bench/run-local.test.ts`  
Expected: PASS.

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/run-store`  
Expected: PASS.

---

### Task 3: 将检索轮次改为可解释信号，真实资源成为硬预算

**Files:**

- Modify: `packages/core/src/tools/types.ts`, `packages/core/src/tools/executor.ts`, `packages/core/src/agent/agent.ts`
- Delete `packages/core/src/agent/retrieval-policy.ts` and its export/test; `AgentLoop` becomes the only retrieval policy implementation.
- Test: `packages/core/test/agent-control.test.ts`, `packages/core/test/tools.test.ts`

**Interfaces:**

- `ToolRunState.recordRetrievalRound()` records telemetry and returns `allowed`; `maxRetrievalRounds` no longer forces `RunBudgetExhaustedError`.
- `AgentLoop` continues after a third retrieval round while `maxSearches`、`maxFetches`、`maxWallTimeMs`、当前上下文预算仍允许。
- Add `ToolRunState.remainingSummary()` returning `{ searches, fetches, wallTimeMs, contextBytes, contextTokens }` and `remainingFetches(): number`; when any wall/context budget is below 20% remaining, append one compact system budget notice to the provider request without persisting it in Session.
- Hard stops remain `maxSearches`、`maxFetches`、`maxRedirects`、`maxContextBytes`、`maxContextTokens`、`maxWallTimeMs`; `maxRetrievalRounds` is advisory/legacy telemetry.

- [ ] **Step 1: Write failing loop tests**

Use a fake Provider and read-only tools to assert four retrieval rounds execute when resource budgets allow; assert `maxSearches` still stops a new search; assert the request under 20% wall/context pressure contains the budget notice.

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/tools.test.ts`  
Expected: FAIL.

- [ ] **Step 2: Implement the budget/loop change**

Remove the `newRetrievalKeys` hard round claim and forced finalization path; keep actual resource checks in `claimSearch()`/`claimFetch()`/`beforeAttempt()`; add `remainingSummary()` and the request-only budget notice helper; delete the unused second policy implementation and exports.

- [ ] **Step 3: Verify the change**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/tools.test.ts`  
Expected: PASS.

Run: `npm run typecheck -w @crawler-agent/core`  
Expected: PASS.

---

### Task 4: 保留证据并修复上下文投影、摘要和最终综合

**Files:**

- Modify: `packages/core/src/context/projector.ts`, `packages/core/src/agent/agent.ts`, `packages/core/src/tools/types.ts`, `packages/core/src/tools/executor.ts`
- Test: `packages/core/test/agent-context-projection.test.ts`, `packages/core/test/agent-control.test.ts`

**Interfaces:**

- `ToolRunState.replaceContextUsage(bytes: number, tokens: number)` updates the active projected-window usage after each `projectContext()` instead of keeping a non-decreasing lifetime sum.
- `projector.ts` compact summaries preserve meaningful body/table/list/heading/source content before navigation/metadata; errors no longer outrank successful evidence groups.
- `buildFinalizationMessages()` uses the current projected evidence messages, not a 160-byte last-tool prefix; finalization retry is at least two attempts when the provider retry policy permits.

- [ ] **Step 1: Write failing projection/finalization tests**

Build a nav-heavy tool result with a body/table answer at the end and assert compact projection retains a body/table snippet; assert a failed tool message is not selected ahead of a successful source-bearing message; assert budget-exhausted finalization includes an earlier tool result body and uses a non-empty evidence window.

Run: `npx vitest run packages/core/test/agent-context-projection.test.ts packages/core/test/agent-control.test.ts`  
Expected: FAIL.

- [ ] **Step 2: Implement context usage replacement and evidence-aware summarization**

Change `consumed` accounting to use `replaceContextUsage(projection.contextComposition.afterBytes, projection.contextComposition.estimatedTokens)` after projection; introduce content-aware summary selection for `text`/`body`/table/list/heading fields and segment previews; adjust group priority so source/body evidence outranks error-only groups.

- [ ] **Step 3: Preserve the projected evidence in finalization**

Replace the 2,400-byte metadata reconstruction with a final prompt built from the latest `projectContext()` messages plus the no-tool instruction and uncertainty; set `finalizationProviderRetry.maxAttempts` to `Math.min(2, providerRetry.maxAttempts)`; keep omitted/uncertainty diagnostics in evidence.

- [ ] **Step 4: Run target tests**

Run: `npx vitest run packages/core/test/agent-context-projection.test.ts packages/core/test/agent-control.test.ts`  
Expected: PASS.

Run: `npm run typecheck -w @crawler-agent/core`  
Expected: PASS.

---

### Task 5: 修复页面首屏、快照缓存和 artifact 恢复

**Files:**

- Modify: `packages/tools-webfetch/src/page-snapshot.ts`, `packages/tools-webfetch/src/tools.ts`, `packages/tools-webfetch/src/client.ts`
- Test: `packages/tools-webfetch/test/page-snapshot.test.ts`, `packages/tools-webfetch/test/tools.test.ts`, `packages/tools-webfetch/test/large-page.test.ts`

**Interfaces:**

- `PageSnapshotCache` default capacity covers the Run fetch budget (`16` entries / `32_000_000` bytes minimum).
- When `context.artifactStore` is available, successful `fetch_page` calls retain raw HTML by default unless `retainRawHtml: false`; Provider content exposes `rawHtmlArtifactRef` without embedding raw HTML.
- `fetch_page` bounded text prefers body/table/list/heading segments over navigation-only prefixes; when no meaningful segment exists, it falls back to the current prefix.
- `extract_content` can recover an evicted snapshot through its raw HTML `artifactRef` with explicit `contentKind`.

- [ ] **Step 1: Write failing cache/recovery/readable-payload tests**

Assert 5+ distinct fetches remain recoverable; assert an evicted snapshot can be extracted from an artifact store; assert a nav-first page returns body/table content before navigation; assert raw HTML is not placed in Provider `content`.

Run: `npx vitest run packages/tools-webfetch/test/page-snapshot.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts`  
Expected: FAIL.

- [ ] **Step 2: Implement capacity, auto-retention and preferred excerpt selection**

Increase cache capacity, add automatic raw-HTML retention when an artifact store exists, expose the artifact reference, and add a bounded preferred-excerpt helper that uses segment kinds before raw text prefix.

- [ ] **Step 3: Run target tests and typecheck**

Run: `npx vitest run packages/tools-webfetch/test/page-snapshot.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts`  
Expected: PASS.

Run: `npm run typecheck -w @crawler-agent/tools-webfetch`  
Expected: PASS.

---

### Task 6: 接入工具白名单、统一搜索/抓取配置并审查固定阈值

**Files:**

- Modify: `apps/runner/src/budget.ts`, `apps/runner/src/harness.ts`, `apps/runner/src/command.ts`
- Modify: `apps/tui/src/harness.ts`, `packages/tui-core/src/harness.ts`, `packages/tui-core/src/search-client.ts`
- Modify: `packages/tools-websearch/src/tool.ts`, `packages/tools-websearch/src/multi.ts`, `packages/tools-webfetch/src/tools.ts`, `packages/crawler-agent/src/tool.ts`, `apps/runner/src/trace.ts`, `apps/runner/src/redaction.ts`
- Test: `apps/runner/test/budget.test.ts`, `apps/runner/test/harness.test.ts`, `apps/tui/test/search-client.test.ts`, `packages/tui-core/test/search-client.test.ts`, `packages/crawler-agent/test/tool.test.ts`, `apps/runner/test/trace.test.ts`, `apps/runner/test/redaction.test.ts`

**Interfaces:**

- `parseRunnerBudgetEnv()` accepts `CRAWLER_AGENT_TOOL_NAMES` as a comma-separated deduplicated list and rejects unknown names.
- `RunnerHarnessOptions.toolNames` and `TuiHarnessOptions.toolNames` pass through to `createMiniHarness`; no key means the current default tool set remains.
- H5 benchmark configuration records the exact tool names and schema bytes on both baseline and optimized sides.
- Fixed review decisions are recorded in comments/tests for `maxSearchSnippetBytes`/`maxSearchResultBytes`, `2_000ms` fetch retry threshold, near-query threshold `0.8`, `maxExtractCallsPerSnapshot`, and crawl policy defaults; values are not changed without paired benchmark evidence. `crawl_site` rejects when `remainingFetches()` is zero and caps effective `maxPages` to the remaining fetch budget. Runner trace/redaction tests retain actual tool timing and necessary non-secret URL query metadata.

- [ ] **Step 1: Write failing configuration tests**

Assert `CRAWLER_AGENT_TOOL_NAMES` filters Provider-visible and executable tools, rejects unknown names, and remains unchanged when absent; assert both Runner and TUI factories pass the same tool list to MiniHarness.

Run: `npx vitest run apps/runner/test/budget.test.ts apps/runner/test/harness.test.ts apps/tui/test/search-client.test.ts packages/tui-core/test/search-client.test.ts`  
Expected: FAIL.

- [ ] **Step 2: Implement env parsing and factory pass-through**

Add the parser, narrow filtering before Provider schema creation, and expose the selected tool names in local benchmark metadata. Do not introduce a provider-specific Core branch.

- [ ] **Step 3: Run target tests and typecheck**

Run: `npx vitest run apps/runner/test/budget.test.ts apps/runner/test/harness.test.ts apps/tui/test/search-client.test.ts packages/tui-core/test/search-client.test.ts`  
Expected: PASS.

Run: `npm run typecheck -w @crawler-agent/runner -w @crawler-agent/tui-core -w @crawler-agent/tui`  
Expected: PASS.

---

### Task 7: H5 对照验证和阶段决策门

**Files:**

- Modify: `benchmarks/docs/local-dataset-runs.md` only for actual run records.
- Modify: `docs/progress/0017-phase-h-observability-efficiency.md` only after runs and review.
- Modify: `README.md` and `docs/architecture.md` only if implementation changes user-visible configuration or dependency boundaries.
- No product source changes unless a verification defect is found.

**Interfaces:**

- H5 pre-correction baseline is H4 commit `fe872cb`; H5 optimized is the completed H5 commit.
- Both sides use the same `phase-h-v2` 30-question dataset, model, sampling parameters, profile, tool set, network path and evaluator; each side runs at least two rounds.
- H4 gate is not backfilled; H5 gate compares H4 baseline vs H5 optimized and reports Bocha/Tavily coverage separately.

- [ ] **Step 1: Freeze the baseline and run regression suite**

Run: `npm run check` on H5 changes and record the exact commit/working-tree snapshot.  
Expected: 0 formatting/type/test/build failures.

- [ ] **Step 2: Run two paired H4-baseline and two H5-optimized rounds**

Use `benchmarks/local-bench/run-local.ts` with `benchmarks/phase-h-v2`, `CRAWLER_AGENT_BUDGET_PROFILE=balanced`, `CRAWLER_AGENT_TEMPERATURE=0`, fixed seed/top-p, same model and keys. Write each output to a distinct directory; do not overwrite prior runs.

- [ ] **Step 3: Compare quality, evidence, cost and failure causes**

Report at minimum: completed/failed/max-steps, mechanical pass, total/p95 Token, median/p95/max wall time, tool calls/extract calls, tool failures/timeouts, search non-empty coverage, fallback/backend use, `partial`, `completionReason`, `budgetResource`, finalization trigger, evidence retention and round-to-round variance.

- [ ] **Step 4: Apply the H5 decision gate**

Require: no execution regressions, answer quality not below baseline, no unexplained `partial`/budget termination, evidence recovery tests passing, no hidden `budget-exhausted`, and paired metrics recorded. If Bocha key is missing, mark Bocha real-network verification pending and do not claim H5 fully passed.

- [ ] **Step 5: Update progress only after the gate result**

Append actual results to `docs/progress/0017-phase-h-observability-efficiency.md` and `benchmarks/docs/local-dataset-runs.md`; do not rewrite prior H1–H4 records.

---

## H5 第二轮：上下文准入、工具长尾和评测加固（2027-01-01）

### Task 8: 上下文准入控制器

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/src/tools/executor.ts`, `packages/core/src/tools/types.ts`
- Test: `packages/core/test/agent-control.test.ts`

**Interfaces:**

- 工具结果超过当前剩余上下文时，不直接把它标成 `budget-exhausted` 并触发 Run 终止；保留有界内容、`size-limit` 和 `contextAdmission` 诊断，让下一次 `projectContext()` 决定是否可以压缩旧结果。
- 保留真实 hard budget：工具自身返回 `budget-exhausted`、工具 claim 失败和 Run 资源上限仍按原有语义终止。

- [x] **Step 1: 写上下文准入失败测试**

断言一个被上下文裁剪的工具结果仍允许下一轮 Provider 完成回答，不产生 `partial` 或 `budget-exhausted`；旧行为在测试中必须失败。

- [x] **Step 2: 实现结果准入和投影同步**

在 `finalizeToolResult()` 中把上下文裁剪改为 `size-limit` 结果并继续运行；在 Provider 请求投影后同步投影后的工具结果上下文占用。

- [x] **Step 3: 验证**

Run: `npx vitest run packages/core/test/agent-control.test.ts`  
Expected: PASS。

### Task 9: 工具失败收敛

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/src/session/session.ts`
- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/run-store/src/store.ts`
- Modify: `benchmarks/local-bench/evaluate.ts`
- Test: `packages/core/test/agent-control.test.ts`, `benchmarks/local-bench/evaluate.test.ts`

**Interfaces:**

- 连续 3 次工具调用结果为 error/timeout/budget-exhausted 时，停止继续扩大工具循环；已有证据通过无工具最终综合处理，结果标记 `partial: true`、`completionReason: 'tool-failure-limit'`、`finalizationTrigger: 'tool-failure-limit'`。
- local-bench 把该状态分类为 `tool-failure-limit`，不混入普通 `answer-mismatch`；RunStore trace 保留对应终止原因。

- [x] **Step 1: 写工具失败收敛测试**

断言连续三次工具失败后只发起一次无工具最终请求，且返回 `partial`、`completionReason` 和 `finalizationTrigger`。

- [x] **Step 2: 实现失败收敛和状态传播**

加入连续失败计数、终止触发类型、RunRecord/RunStore 校验和本地评测分类。

- [x] **Step 3: 验证**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/run-store/test/store.test.ts benchmarks/local-bench/evaluate.test.ts`  
Expected: PASS。

### Task 10: 评测和第一轮问题闭环

**Files:**

- Modify: `benchmarks/docs/local-dataset-runs.md`
- Modify: `docs/progress/0017-phase-h-observability-efficiency.md`
- Modify: `docs/current-status.md`, `docs/current-roadmap.md`
- No product source changes for this task.

**Interfaces:**

- H5 第一轮三组结果必须同时记录 completed、mechanical、partial、预算资源、Token、墙钟、工具调用和失败分类。
- 评测必须标注不具可比性的历史运行：DNS/执行错误、unknown usage、缺少 temperature/seed 的伪固定采样运行。
- Bocha Key 缺失时保留 pending，不以 Tavily-only 结果冒充完整外部验收。

- [x] **Step 1: 记录第一轮跑分和异常**

记录 v1、v2 两次运行、16 题运行及历史存档不可比项。

- [x] **Step 2: 记录第二轮代码和待验证项**

把上下文准入、工具失败收敛写入进度；第二轮跑分尚未通过，待重跑后更新。

---

## H5 第二轮验证结果（2027-01-01）

- [x] `npm run check` 通过（62 个测试文件、632 个测试和构建）；
- [x] 第二轮 `phase-h-v1`、`phase-h-v2` 和 16 题运行并记录；
- [ ] H5 决策门：未通过。第二轮虽然提高了 16 题机械通过率，但 v2 Token/工具调用继续上升，
      上下文预算和工具循环成本未收敛；
- [ ] 下一轮目标见“H5 第三轮：预算协调与证据窗口收敛”。

---

## H5 第三轮：预算协调与证据窗口收敛（目标定义）

### 目标

在保留 H1/H2 观测契约、H5 证据保留和失败收敛的前提下，把上下文预算、工具循环和最终综合协调成
单一预算模型；目标是同时降低 `maxContextBytes` partial、工具调用和 Token，而不是恢复固定轮次硬停。

### 需要解决的 R2 问题

1. v2 11 个 partial 中 8 个是 `maxContextBytes`；多题总 Token 超过 90,000；
2. 工具调用 243 次、失败 47 次；`extract_content` 达到 103 次，其中 keyword/range/path 类失败 19；
3. `fetch_page` 83 次中 network-error 18、unsafe-address 3；
4. 16 题 15 个 partial，其中 5 个 `maxContextBytes`、3 个 `tool-failure-limit`；
5. 同代码 `temperature=0` 两轮 v2 仍有明显波动，需要真正的固定 seed/top-p 和重复运行。

### 工作包 A：预算协调器（P0）

- 在 Run 内建立显式预算分配：检索阶段、单次工具结果、证据窗口和最终综合各有预留；
- 单次工具结果超过剩余检索预算时执行内容准入，不再以最终综合预算为代价保留全文；
- 最终综合预留预算不允许被工具结果耗尽；
- 上下文压缩后必须重新计算当前窗口，而不是依赖累计消耗。

### 工作包 B：证据窗口压缩（P0）

- 对旧工具结果按来源、正文、表格、列表、标题和恢复引用保留有界证据窗口；
- 保留每个来源的最小证据片段和 artifact/segment 恢复路径；
- 避免同一来源或同一页面重复占据大量上下文；
- 当窗口紧张时优先保留来源与关键数值/日期/结论片段，而不是完整工具 JSON。

### 工作包 C：工具循环策略（P0）

- 连续失败阈值保留 3 次，但对 extract_content 的 keyword/path/range 失败提供自动回退：
  - 未命中时优先按 heading/outline/ranges 提示选择一次有界回退提取；
  - 回退仍失败则关闭该 snapshot 的重复提取；
- `fetch_page` 网络失败按 host/Run 记录有界冷却，防止同一来源反复尝试；
- 精确 URL/query/extract 去重继续生效，不针对具体站点或 Bench 写分支。

### 工作包 D：评测与验收（P0）

- 修复 fixed sampling 配置：显式记录 `temperature`、`topP`、`seed`，缺 seed 时禁止称为固定采样；
- v1/v2 至少两轮、16 题至少一轮，逐 case 记录 partial、预算资源、Token、墙钟、工具调用和失败；
- 配置 `BOCHA_API_KEY` 或保持 Bocha pending；不得用 Tavily-only 结果冒充完整外部验收；
- H5 决策门标准：
  - 机械通过不低于 H5 R2 中最佳轮；
  - `maxContextBytes` partial 明显下降；
  - v2 总 Token 和工具调用不高于 R2；
  - `tool-failure-limit` 逐题复核，不允许因过早收敛造成可避免的答案缺失。

### 非目标

- 不实现图片识别、OCR、浏览器渲染、登录态、代理或站点特判；
- 不进入 Research Agent 的 claim ledger、冲突判定或引用验证；
- 不恢复固定检索轮次硬停；
- 不以牺牲机械通过率或证据保留来换取 Token 下降。

---

## H5 第三轮实现记录（2026-01-02）

### Task 11: 修正 max-steps 与预算耗尽的归因

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Modify: `benchmarks/local-bench/evaluate.ts`
- Test: `packages/core/test/agent-control.test.ts`, `benchmarks/local-bench/evaluate.test.ts`

**问题:** R2 的 v2 结果中 8 个被标为 `maxContextBytes` 的 case，实际 `completionReason` 都是
`max-steps-reached`。软预算提示在最终结果里覆盖了真实终止原因，导致后续优化误判为主要问题是上下文
硬耗尽，而实际是 12 步内的工具循环浪费。

**实现:**

- `max-steps-reached` 且没有真实预算耗尽时，不再写入 `budgetResource`；
- `finalizationTrigger` 正确写为 `max-steps-reached`；
- local-bench 只在 `completionReason === 'budget-exhausted'` 时归类 budget，不再把所有 partial 都当作预算耗尽。

- [x] 失败测试：max-steps partial 不应标记为 context budget
- [x] 实现归因修正
- [x] 目标测试通过

### Task 12: fetch_page 载荷收敛（保留安全/证据契约）

**Files:**

- Modify: `packages/tools-webfetch/src/tools.ts`
- Test: `packages/tools-webfetch/test/tools.test.ts`

**问题:** 单个 `fetch_page` 结果常达到 7.3–8.1KB，几乎占满 balanced 的 8KB payload，重复进入上下文后
快速消耗窗口。

**实现:**

- 元数据裁剪顺序改为优先保留正文、恢复引用和 snapshot；
- 在 profile envelope 内自动压缩 segment/navigation/summary/description/title；
- 保留 `responseMeta`、`contentDigest`、`contentFingerprint`、`artifactRef` 等已有安全/证据契约字段；
- 不把 raw HTML 放入 Provider payload。

- [x] 失败测试：大页面 payload 不超过 balanced 8KB 且仍含正文与 recoveryRef
- [x] 实现有界载荷收敛
- [x] WebFetch 全部测试通过

### Task 13: extract_content 未命中的有界自动回退

**Files:**

- Modify: `packages/tools-webfetch/src/tools.ts`
- Test: `packages/tools-webfetch/test/tools.test.ts`, `packages/tools-webfetch/test/large-page.test.ts`

**问题:** R2 v2 中 `extract_content` 调用 103 次，keyword/range/path 类失败 19 次，很多失败只返回错误，
模型需要再花一轮才能读取 outline。

**实现:**

- keyword 精确未命中时，不再只返回 `not-found`；
- 自动返回一次有界 fallback，包含 `availableHeadings`、`outline`、`ranges` 和 actionHint；
- fallback 标记 `matched: true, fallback: true, fallbackReason: 'keyword-no-match'`；
- 不额外发起网络请求，不增加 snapshot 提取次数。

- [x] 失败测试：keyword miss 自动返回 outline/heading
- [x] 实现有界 fallback
- [x] 既有恢复测试同步更新

### Task 14: 本轮验证状态

- [x] `npm test`：62 个测试文件、638 个测试通过；
- [x] `npm run check`：格式、类型、测试、构建全部通过；
- [ ] 按用户指令，本轮暂不运行 `phase-h-v1`、`phase-h-v2` 或 16 道测试题；
- [ ] H5 决策门尚未重新验证，H5 不关闭，不进入 I/J。

### 下一轮建议（等待用户指令）

1. 使用修正后的归因重新跑 v1/v2/16 题，确认 R2 的“context partial”实际多少是 max-steps；
2. 重点验证 fetch payload 收敛和 extract fallback 是否降低工具调用、Token 与 partial；
3. 若 max-steps 仍是主要终止原因，下一步应优化证据充分性判断与提前作答，而不是继续扩大上下文预算。

---

## H5 第四轮（R4）：工具循环策略（2027-01-02）

> 本节由 `2027-01-02-phase-h5-r4-tool-loop-policy.md` 合并而来（2027-01-02，按用户指令合并，
> 原独立计划文件已删除）。R4 是第三轮工作包 C「工具循环策略」的落地。

**Goal:** 消除 R3 跑分暴露的 12 步内工具循环浪费（重复结果无恢复路径、extract 预算耗尽无有界回退、网络失败无 host 冷却），让 max-steps partial 显著下降，同时不改动任何预算数字。

**Architecture:** 只修改 Core 工具去重的返回契约、WebFetch 的失败记忆与 extract 回退，以及 AgentLoop 对"无进展批次"的收敛判断；不引入新预算、不恢复轮次硬停、不写 Bench 特判。R3 代码快照（`fe872cb` + 未提交 R1–R3 改动）作为 pre-R4 baseline，跑分对照用同采样 `temperature=0, topP=1, seed=42`。

**Tech Stack:** TypeScript、Node.js 22+、ESM、Vitest、npm workspaces；现有 Core/ToolRuntime/WebFetch/AgentLoop/local-bench。

**Spec:** [`docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`](../specs/2027-01-01-phase-h5-retrieval-correction-design.md)（H5 总设计，R4 落实其 H5-D 与工作包 C）
**Progress:** [`docs/progress/0017-phase-h-observability-efficiency.md`](../../progress/0017-phase-h-observability-efficiency.md)
**Baseline 证据:** `benchmarks/docs/local-dataset-runs.md` 2027-01-02 节（R3 跑分）

### Global Constraints

- 不修改任何预算数字：`maxSteps=12`、`maxExtractCalls=8`、`maxExtractCallsPerSnapshot=3`、
  balanced 上下文/搜索/抓取/墙钟预算全部保持不变。修行为，不调参数。
- 双指标门槛：机械通过/语义质量不得下降；Token/工具调用下降只是附带结果，不单独作为成功依据。
- 产品代码不得出现 Case ID、Bench 名称、域名白名单特判或测试数据分支。
- 失败不伪装成功：duplicate 复用、extract 回退、host 冷却都必须带显式诊断标记；
  冷却拦截是 isError 失败，不得计入成功证据。
- 保留既有安全/去重边界：SSRF、真实 Abort、精确 URL/query 去重、只读并行上限、脱敏。
- 每完成一个 Task 运行目标测试；全部完成后 `npm run check`；不自行 commit/push。

### Review Focus

- 同 URL 二次 fetch（含 fragment 变体）：模型必须拿到可继续工作的 snapshotId/恢复引用，而不是只有 opaque digest。
- 同 snapshot 第 4 次 extract：必须得到有界 outline/ranges 回退（显式 fallback 标记），而不是纯错误。
- 同 host 连续 2 次网络失败后的第 3 次 fetch：必须被冷却拦截并提示换源；不同 host 不受影响。
- 一个批次全部是 duplicate/skipped 结果：不得重置连续失败计数，也不得算作"新证据"。
- runState 复用/Dispose：host 冷却记忆不得泄漏到下一个 Run。

### 证据 → 改动映射（防扭曲锚点）

| trace 证据（2027-01-02 R3 跑分）                                                                     | 改动   |
| ---------------------------------------------------------------------------------------------------- | ------ |
| `h2-v2-09`：rfc9110.txt 抓 5 次，duplicate 结果只有 digest，模型无法定位旧 snapshot，继续换 URL 重抓 | Task 1 |
| v2 `extract-budget-exhausted` 22 次（R2 18），耗尽后模型只会重抓                                     | Task 2 |
| v2 `fetch_page network-error` 22 次，wikipedia/knowyourmeme 反复失败；`h2-v2-16/23` 烧穿 60s 墙钟    | Task 3 |
| `h2-v2-15` 等：失败批次间夹着 duplicate“成功”，连续失败计数被重置，收敛变慢                          | Task 4 |

### File Structure

- Modify: `packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts` — duplicate claim 携带恢复引用。
- Modify: `packages/tools-webfetch/src/tools.ts` — fetch duplicate 复用、extract 耗尽回退。
- Modify: `packages/tools-webfetch/src/failure-policy.ts` — host 级 transient 失败冷却。
- Modify: `packages/core/src/agent/agent.ts` — skipped 结果不重置连续失败计数。
- Test: `packages/core/test/tool-profile-budget.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、
  `packages/core/test/agent-control.test.ts`。

---

#### Task 1: duplicate fetch 返回可恢复引用

**Files:**

- Modify: `packages/core/src/tools/types.ts`（`ToolRunState.claimFetch` 返回值、新增可选 recovery 字段）
- Modify: `packages/core/src/tools/executor.ts`（`seenUrls` 值结构、`createDuplicateToolResult`）
- Modify: `packages/tools-webfetch/src/tools.ts`（fetch_page duplicate 分支）
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- `claimFetch` 的 duplicate claim 增加可选 `recovery?: { snapshotId?: string; finalUrl?: string }`；
  `createDuplicateToolResult(claim, recovery?)` 把 recovery 与 actionHint 写入 content JSON。
- fetch_page 成功抓取后调用 `runState.recordFetchSnapshot(url, snapshotId, finalUrl)`（新增方法，可选实现于 core）。

**Steps:**

- [x] 失败测试：同 run 内二次 fetch 同 URL，结果 content 含第一次的 `snapshotId` 与 actionHint（提示用 extract_content 继续），`duplicate: 'exact'` 契约保留。
- [x] 失败测试：带 `#fragment` 的变体 URL 二次 fetch 同样返回恢复引用。
- [x] 实现：executor 记录 url→{digest,snapshotId,finalUrl}；fetch_page 成功后登记；duplicate 分支透传。
- [x] 目标测试通过（core + webfetch 全量）。

#### Task 2: extract 预算耗尽的有界回退

**Files:**

- Modify: `packages/tools-webfetch/src/tools.ts`（snapshot 级与 run 级 `extract-budget-exhausted` 分支）
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- 耗尽时返回 `buildAutomaticExtractionFallback` 同款有界 payload，追加
  `fallback: true, fallbackReason: 'extract-budget-exhausted', budgetScope: 'snapshot' | 'run'`；
  不消耗 extract 次数、不发网络请求；恢复引用不可得时保持现有错误结果。

**Steps:**

- [x] 失败测试：同 snapshot 第 4 次 keyword extract 返回 outline/headings/ranges + fallbackReason，而非纯错误。
- [x] 失败测试：run 级 extract 耗尽同样返回有界回退（有 snapshot 时）。
- [x] 实现并保证既有 `extract-budget-exhausted` 测试语义更新一致。
- [x] webfetch 全量测试通过。

#### Task 3: host 级网络失败冷却

**Files:**

- Modify: `packages/tools-webfetch/src/failure-policy.ts`（transient 失败按 host 记账 + 冷却查询）
- Modify: `packages/tools-webfetch/src/tools.ts`（fetch 前检查冷却；transient 失败后记账）
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- `rememberTransientFetchFailure(runState, url, failure)`：同 host `network-error/timeout` 计数；
- `getHostFetchCooldown(runState, url)`: 同 host 累计 ≥2 次 transient 失败后返回冷却记录（含 host、失败次数、actionHint）。
- 冷却拦截返回 `isError: true, errorCode: 'execution-error'`，diagnostics 带
  `hostCooldown: { host, failures }`；记忆存于 WeakMap keyed by runState，随 Run 生命周期释放。

**Steps:**

- [x] 失败测试：同 host 两个不同 URL 各网络失败一次后，第三次 fetch（同 host 新 URL）被冷却拦截，返回换源提示。
- [x] 失败测试：不同 host 的 fetch 不受冷却影响；单次失败不触发冷却。
- [x] 实现记账与拦截；deterministic 失败记忆行为不变。
- [x] webfetch 全量测试通过。

#### Task 4: skipped 结果不重置连续失败计数

**Files:**

- Modify: `packages/core/src/agent/agent.ts`（tool 批次后的 consecutiveToolFailures 更新）
- Test: `packages/core/test/agent-control.test.ts`

**Interfaces:**

- `result.duplicate !== undefined` 或 content JSON `skipped: true` 的批次结果视为中性：
  不递增也不重置 `consecutiveToolFailures`；真实成功仍重置；`hasUsableEvidence` 不把 duplicate 当证据。

**Steps:**

- [x] 失败测试：失败→duplicate→失败→失败 的序列在第 3 个真实失败后触发 tool-failure-limit（当前实现会被 duplicate 重置而延迟）。
- [x] 失败测试：仅有 duplicate 结果时不得进入“有证据”的最终综合。
- [x] 实现中性分类；既有 tool-failure-limit/max-steps 测试保持通过。
- [x] core 全量测试通过。

#### Task 5: 全量验证与日志

**Steps:**

- [x] `npm run check` 全部通过。
- [x] 进度日志补写「H5 第四轮实现记录」；本计划勾选完成状态。
- [ ] 跑分（v1/v2/16 题，同采样 seed=42）等待用户指令后执行；结果写
      `benchmarks/docs/local-dataset-runs.md`，与本计划「证据 → 改动映射」逐条对照验收。

### 验收标准（决策门输入，不作为本轮自行宣称成功的依据）

1. v2 max-steps partial 从 5 显著下降（目标 ≤2）；机械通过 ≥26/30。
2. v2 `extract-budget-exhausted` 后的重抓次数下降；`network-error` 重复失败次数下降。
3. v1/v2/16 题机械通过与语义复核不低于 R3；Token/工具调用不高于 R3。
4. 任何回退/冷却/复用都有显式诊断，trace 可解释；无新增固定预算数字。

---

### H5 第四轮实现记录（2027-01-02）

- Task 1–4 全部按失败测试先行完成；每个新测试先确认 RED（4 个 webfetch + 2 个 core 均先失败），
  再实现到 GREEN；
- Task 1：`claimFetch` duplicate claim 携带 `recovery`（snapshotId/finalUrl），fetch_page 成功后
  通过 `recordFetchSnapshot` 登记；duplicate 结果 content 含 snapshotId 与
  "continue with extract_content" actionHint，`duplicate: 'exact'` 契约不变；
- Task 2：snapshot 级与 run 级 `extract-budget-exhausted` 均返回有界 outline/headings/ranges
  fallback（`fallback: true, fallbackReason: 'extract-budget-exhausted', budgetScope`），
  无恢复线索时保持原错误结果；不消耗 extract 次数、不发网络请求；
- Task 3：`failure-policy` 新增 host 级 transient 失败记忆（WeakMap keyed by runState）；
  同 host ≥2 次 transient 失败后拦截该 host 后续 fetch，返回 `host-cooldown` 结构化错误
  （isError，含 host/failures/actionHint）；不同 host 与单次失败不受影响；
- Task 4：AgentLoop 中 duplicate 结果对 `consecutiveToolFailures` 中性（不递增、不重置），
  且不再计入 `hasUsableEvidence`；
- 既有测试同步：2 个 extract 预算耗尽测试从"断言错误结果"更新为"断言有界 fallback"（行为变更
  即计划目标）；其余全部保持不变；
- 验证：webfetch 174/174、core agent-control 40/40；全仓 `npm run check` 通过：
  62 个测试文件、644 个测试（较 R3 +6）、类型检查与构建通过；
- 本轮未运行 v1/v2/16 题跑分；等待用户指令后按同采样（temperature=0, topP=1, seed=42）执行，
  结果将写入 `benchmarks/docs/local-dataset-runs.md` 并与本计划验收标准逐条对照；
- 预算数字零改动：maxSteps=12、maxExtractCalls=8、maxExtractCallsPerSnapshot=3、balanced
  全部资源预算保持不变。

---

## H5 附加实验（EXP-1）：Firecrawl 渲染后备（2027-01-02）

> 用户提供 FIRECRAWL_API_KEY（免费档 1000 credits/月）。冒烟已验证：华工 JS 列表页可完整
> 渲染（拿到通知标题+日期），抖音/知乎登录墙仍不可过；API 必须用 v2（v1 已 410 废弃）。
> 本实验是独立附加变量，不与 R4 验收混算；对照基线为同日 R4 Tavily-only 16 题。

### 目标与边界

- `fetch_page` 增加"渲染后备"：自有 WebFetch 先行；结果为空壳/反爬/登录提示/网络失败时，
  若配置了 Firecrawl Key，则调用 Firecrawl v2 scrape 一次，把 markdown 包装为 text/html
  snapshot 返回，显式标记 `renderFallback: 'firecrawl'`；
- 每 Run 后备次数上限 3（保护免费额度；这是新外部付费资源的资源上限，不是既有预算调整）；
- Key 只从环境变量读取，不进日志/trace/artifact/错误文本；
- 不改变既有 SSRF/DNS 固定/大小限制路径：Firecrawl 是显式配置的第三方出口，仅对模型给出的
  http(s) URL 生效，回传内容仍走既有大小/投影/脱敏边界；
- 无 Key 时行为与现在完全一致（零开销路径）；
- 不写 Bench 特判；后备触发条件是通用页面质量分类，不是题目分支。

### Files

- Create: `packages/tools-webfetch/src/firecrawl-fallback.ts`（客户端 + Run 级配额 WeakMap）
- Modify: `packages/tools-webfetch/src/tools.ts`（fetch_page 后备分支）
- Modify: `packages/tools-webfetch/src/preset.ts`、`packages/tui-core/src/harness.ts`、
  `apps/runner/src/harness.ts`（透传可选 fallback 配置；runner 从 env 装配）
- Test: `packages/tools-webfetch/test/firecrawl-fallback.test.ts`

### Steps

- [ ] 失败测试：空壳页 + 配置后备 → 返回 Firecrawl 内容且带 renderFallback 标记
- [ ] 失败测试：正常页不触发后备；无后备配置行为不变；每 Run 超过 3 次后不再调用
- [ ] 失败测试：Firecrawl 失败时返回原始失败结果（不伪装成功）
- [ ] 实现客户端与 fetch_page 分支；runner env 装配
- [ ] webfetch 全量 + `npm run check`
- [ ] 同采样 16 题对照跑分（等用户指令），结果与 R4 Tavily-only 基线配对记录

---

## H5 收口决策（2027-01-02，用户裁定）

- R4 v2 验收结果：机械 26/30 持平、机制全部生效（extract 错误 22→1、冷却 5 次、恢复引用
  5 次、网络失败 22→17），但 max-steps 5→6、Token +7.3%，**按原定标准决策门未通过**；
- **用户明确选择豁免决策门（方案 B），H5 以"机制修复完成、成本收敛未达标"的状态收口**；
  依据 development-guide「除非用户明确撤销该门禁」条款；
- 诚实记录：本收口不是"验收通过"。未达标项（max-steps 收敛、Token 不高于 R3）与根因
  （证据充分性判断缺失，decideRetrievalAction() 未接入）作为**遗留债务**转入后续阶段：
  - R5「证据充分性/提前作答」不再作为 H5 阻塞项，改为阶段 I 期间的独立小轮次，
    与图像理解并行或穿插，验收沿用 R4 计划的双指标门槛；
  - 16 题/v2 的剩余失败按"快照漂移 / 登录态 / 图片证据 / 真实语义失败"分类跟踪，
    登录态 Cookie 注入与阶段 I 图像理解分别认领对应缺口；
- H4 决策门与 Bocha 完整外部对照仍为 pending，不因本次豁免追认通过；
- 收口后立即 commit 存档（R1–R4 + EXP-1 + 文档），随后进入阶段 I（图像理解）。
