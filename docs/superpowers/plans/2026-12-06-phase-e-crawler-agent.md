# Phase E Crawler Agent Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a deterministic, policy-controlled crawler layer exposed to the Agent through one `crawl_site` tool without changing the Core Agent Loop.

**Architecture:** `@crawler-agent/crawler-agent` owns URL normalization, scope policy, BFS, deduplication, limits, retries, rate control, reporting, and the `crawl_site` preset. `@crawler-agent/tools-webfetch` gains an internal per-hop request guard and typed fetch errors. D1 remains responsible for DNS pinning and public-address enforcement.

**Tech Stack:** TypeScript ESM, Node.js 22+, npm workspaces, Vitest, existing Core/Runtime/ToolRegistry/WebFetch packages.

**Spec:** `docs/superpowers/specs/2026-12-05-phase-e-crawler-agent-design.md`

## Global Constraints

- Do not modify `docs/archive/**`.
- Do not commit, push, or create a PR without explicit user approval.
- Keep Core independent of crawler-specific behavior.
- Only `crawl_site` is LLM-visible from the crawler preset.
- `requestGuard` is internal and must not appear in public tool parameters.
- E is one development stage with one progress file: `docs/progress/0013-phase-e-crawler-agent.md`.
- Run focused tests after each red/green cycle and `npm run check` after the complete stage.

## Review Focus

- A redirect to an out-of-scope host must be rejected before DNS lookup or a second fetch.
- A final URL outside policy must not have its links parsed or queued.
- Timeouts, network failures, HTTP retry statuses, and permanent failures must be classified correctly.
- Rate limiting must apply to retries as well as first attempts.
- Invalid task input and failed pages must produce structured reports rather than uncaught exceptions.

---

### Task 1: WebFetch Request Guard and Error Contract

**Files:**

- Create: `packages/tools-webfetch/src/errors.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/src/security.ts`
- Modify: `packages/tools-webfetch/src/index.ts`
- Modify: `packages/tools-webfetch/test/client.test.ts`
- Modify: `packages/tools-webfetch/test/security.test.ts`

**Interfaces:**

- Produces: `WebFetchErrorCode`, `WebFetchError`, `WebFetchRequestGuard`, `WebFetchInput.requestGuard`.
- Consumes: existing `WebFetchClient.fetchPage()` and D1 DNS/security helpers.

- [ ] **Step 1: Write failing guard tests**

Add tests asserting that the guard runs before DNS, is called for every redirect, and a guard error prevents the redirected request and DNS lookup.

- [ ] **Step 2: Run guard tests and verify RED**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts`
Expected: FAIL because `requestGuard` is not supported.

- [ ] **Step 3: Add failing typed-error tests**

Cover `invalid-url`, `unsafe-address`, `timeout`, `unsupported-content-type`, `response-too-large`, `network-error`, `too-many-redirects`, and `redirect-missing-location`. Assert both the existing message and the new `code`.

- [ ] **Step 4: Run typed-error tests and verify RED**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/security.test.ts`
Expected: FAIL because `WebFetchError` and codes do not exist.

- [ ] **Step 5: Implement the guard and typed errors**

Add `WebFetchError` with `code` and optional `cause`. Execute `requestGuard(url)` after parsing each hop and before `resolveSafeAddress()`/fetch. Preserve guard errors unchanged. Convert client-level failures to the documented code without changing D1 security behavior or existing messages.

- [ ] **Step 6: Run focused tests and verify GREEN**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/security.test.ts`
Expected: all tests pass.

### Task 2: Crawler Package Foundation

**Files:**

- Create: `packages/crawler-agent/package.json`
- Create: `packages/crawler-agent/tsconfig.json`
- Create: `packages/crawler-agent/src/types.ts`
- Create: `packages/crawler-agent/src/errors.ts`
- Create: `packages/crawler-agent/src/normalize.ts`
- Create: `packages/crawler-agent/src/policy.ts`
- Create: `packages/crawler-agent/src/index.ts`
- Create: `packages/crawler-agent/test/normalize.test.ts`
- Create: `packages/crawler-agent/test/policy.test.ts`

**Interfaces:**

- Produces: `CrawlTask`, `CrawlScope`, `CrawlerPolicy`, `CrawlReport`, `CrawlerAgentOptions`, `CrawlerScopeError`, `normalizeCrawlUrl()`, `resolveCrawlerPolicy()`, `isUrlInScope()`.
- Consumes: no crawler implementation yet.

- [ ] **Step 1: Write failing normalization and scope tests**

Cover fragment removal, default ports, preserved query/trailing slash, credential rejection, protocol rejection, origin/host/allowlist scope, and invalid policy values.

- [ ] **Step 2: Run tests and verify RED**

Run: `npx vitest run packages/crawler-agent/test/normalize.test.ts packages/crawler-agent/test/policy.test.ts`
Expected: FAIL because the package and functions do not exist.

- [ ] **Step 3: Implement package foundation**

Add the workspace package and exact public types. Validate policy bounds and normalize URLs with WHATWG `URL`; reject credentials and non-HTTP(S) protocols. Keep `goal` inert.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run packages/crawler-agent/test/normalize.test.ts packages/crawler-agent/test/policy.test.ts`
Expected: all tests pass.

### Task 3: BFS Crawler Core and Reports

**Files:**

- Create: `packages/crawler-agent/src/queue.ts`
- Create: `packages/crawler-agent/src/report.ts`
- Create: `packages/crawler-agent/src/agent.ts`
- Create: `packages/crawler-agent/test/agent.test.ts`
- Modify: `packages/crawler-agent/src/index.ts`

**Interfaces:**

- Consumes: Task 1 `WebFetchInput.requestGuard`, Task 2 types/policy/normalization, `WebFetchClient`, `parseLinks()`, `extractContent()`.
- Produces: `createCrawlerAgent(options): CrawlerAgent`, `CrawlerAgent.run(task): Promise<CrawlReport>`.

- [ ] **Step 1: Write failing BFS and boundary tests**

Cover deterministic BFS order, seed depth 0, `maxDepth`, `maxPages`, deduplication, fragment normalization, final URL out-of-scope rejection, failed page counting, and no link parsing after a scope failure.

- [ ] **Step 2: Run tests and verify RED**

Run: `npx vitest run packages/crawler-agent/test/agent.test.ts`
Expected: FAIL because `createCrawlerAgent()` does not exist.

- [ ] **Step 3: Implement the sequential BFS crawler**

Use a FIFO queue and a minimum-depth URL map. Enforce the request guard on every fetch hop and once more on `finalUrl`. Build page results and aggregate report counters/stop reasons. Return structured `invalid-task` reports for configuration failures or all-invalid seeds.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run packages/crawler-agent/test/agent.test.ts`
Expected: all tests pass.

### Task 4: Rate Limiting, Retries, and Task Budget

**Files:**

- Modify: `packages/crawler-agent/src/agent.ts`
- Modify: `packages/crawler-agent/test/agent.test.ts`

**Interfaces:**

- Consumes: Task 1 typed errors and Task 3 crawler loop.
- Produces: same public `CrawlerAgent` API with complete `CrawlerPolicy` behavior.

- [ ] **Step 1: Write failing operational-control tests**

Cover same-host spacing, retry spacing, transient `WebFetchError` retries, HTTP 408/425/429/5xx retries, permanent 4xx non-retry, retry limit, task timeout, and `max-duration` partial reports.

- [ ] **Step 2: Run tests and verify RED**

Run: `npx vitest run packages/crawler-agent/test/agent.test.ts`
Expected: FAIL on at least one unimplemented operational-control behavior.

- [ ] **Step 3: Implement controls**

Track the last request start per host. Apply the interval before every attempt, including retries. Retry only typed timeout/network errors and specified HTTP statuses. Use a fixed 250 ms retry delay capped by remaining task time. Pass `min(requestTimeoutMs, remainingBudget)` as each fetch timeout. Stop before starting work after the deadline and return `max-duration`.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run packages/crawler-agent/test/agent.test.ts`
Expected: all tests pass.

### Task 5: `crawl_site` Tool and Preset

**Files:**

- Create: `packages/crawler-agent/src/tool.ts`
- Create: `packages/crawler-agent/src/preset.ts`
- Create: `packages/crawler-agent/test/tool.test.ts`
- Create: `packages/crawler-agent/test/preset.test.ts`
- Modify: `packages/crawler-agent/src/index.ts`

**Interfaces:**

- Consumes: `CrawlerAgent`, `WebFetchClient`, `ToolRegistry`.
- Produces: `createCrawlSiteTool()`, `crawlerPreset(options): Plugin`.

- [ ] **Step 1: Write failing tool and preset tests**

Assert the schema exposes only `goal`, `seedUrl`, `scope`, `maxPages`, `maxDepth`, `minIntervalMs`, and `maxRetries`; `requestGuard` is absent. Assert the preset registers only `crawl_site`, returns JSON reports, and defaults to 3 pages, depth 1, and a 4000 ms task budget.

- [ ] **Step 2: Run tests and verify RED**

Run: `npx vitest run packages/crawler-agent/test/tool.test.ts packages/crawler-agent/test/preset.test.ts`
Expected: FAIL because the tool and preset do not exist.

- [ ] **Step 3: Implement tool and preset**

Build a single-seed task from the model arguments, merge only model-safe overrides, run the crawler, and serialize the report. Register only `crawl_site` through the standard registry token.

- [ ] **Step 4: Run focused tests and verify GREEN**

Run: `npx vitest run packages/crawler-agent/test/tool.test.ts packages/crawler-agent/test/preset.test.ts`
Expected: all tests pass.

### Task 6: Agent Integration, Documentation, and Full Verification

**Files:**

- Create: `packages/tui-core/test/crawler.test.ts`
- Modify: `packages/tui-core/package.json`
- Modify: `packages/tui-core/tsconfig.json`
- Modify: `README.md`
- Modify: `docs/architecture.md`
- Modify: `docs/current-status.md`
- Modify: `docs/development-guide.md`
- Create: `docs/progress/0013-phase-e-crawler-agent.md`

**Interfaces:**

- Consumes: all previous tasks and `createMiniHarness()`/`MockProvider`.
- Produces: end-to-end proof and final project documentation.

- [ ] **Step 1: Write the failing end-to-end test**

Use `createMiniHarness()` with `crawlerPreset()` and a scripted provider. Verify the Agent calls `crawl_site`, receives a report, and produces a final answer. Verify the default tool execution completes under the Core 5-second timeout.

- [ ] **Step 2: Run test and verify RED**

Run: `npx vitest run packages/tui-core/test/crawler.test.ts`
Expected: FAIL until the package dependencies and integration path are wired.

- [ ] **Step 3: Wire dependencies and document the completed stage**

Add crawler/webfetch workspace dependencies to `tui-core`, update architecture/status/README/development guide, and create the single E progress record. Do not create E1/E2/E3 progress files or modify archived files.

- [ ] **Step 4: Run full verification**

Run: `npm run check`
Expected: formatting, typecheck, all tests, and all builds pass.

- [ ] **Step 5: Run demo regression**

Run: `node apps/demo/dist/index.js`
Expected: exits successfully and reports `status: completed`.

- [ ] **Step 6: Review final diff**

Run: `git diff --check && git status --short`
Expected: no whitespace errors; only intended D1 and E changes are present.
