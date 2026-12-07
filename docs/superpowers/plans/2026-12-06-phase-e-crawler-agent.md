# 阶段 E：Crawler Agent 实施计划

> **给执行代理：** 必须使用 `superpowers:executing-plans`，按任务逐步执行本计划。使用 `- [ ]` 跟踪步骤。

**目标：** 在不修改 Core Agent Loop 的前提下，增加确定性的、受策略控制的爬虫层，并且只通过一个 `crawl_site` 工具暴露给 Agent。

**架构：** `@crawler-agent/crawler-agent` 负责 URL 规范化、范围策略、BFS、去重、限制、重试、限速、报告和 `crawl_site` preset。`@crawler-agent/tools-webfetch` 增加内部逐跳 `requestGuard` 和类型化抓取错误。D1 继续负责 DNS 固定和公网地址校验。

**技术栈：** TypeScript ESM、Node.js 22+、npm workspaces、Vitest，以及现有的 Core/Runtime/ToolRegistry/WebFetch 包。

**设计文档：** `docs/superpowers/specs/2026-12-05-phase-e-crawler-agent-design.md`

## 全局约束

- 不修改 `docs/archive/**`。
- 未经用户明确批准，不 commit、不 push、不创建 PR。
- 保持 Core 不依赖爬虫专用行为。
- crawler preset 中只有 `crawl_site` 对 LLM 可见。
- `requestGuard` 是内部能力，不得出现在公开工具参数中。
- E 是一个开发阶段，只创建一个进度文件：`docs/progress/0013-phase-e-crawler-agent.md`。
- 每个 RED/GREEN 循环后运行聚焦测试，整个阶段完成后运行 `npm run check`。

## 审查重点

- 重定向到范围外主机时，必须在 DNS 查询或第二次 fetch 之前拒绝。
- 最终 URL 超出策略范围时，不得解析其链接或加入队列。
- 超时、网络失败、可重试 HTTP 状态和永久失败必须正确分类。
- 限速必须同时覆盖首次请求和重试请求。
- 非法任务输入和失败页面必须生成结构化报告，不能产生未捕获异常。

---

### 任务 1：WebFetch 请求守卫和错误契约

**文件：**

- 创建：`packages/tools-webfetch/src/errors.ts`
- 修改：`packages/tools-webfetch/src/types.ts`
- 修改：`packages/tools-webfetch/src/client.ts`
- 修改：`packages/tools-webfetch/src/security.ts`
- 修改：`packages/tools-webfetch/src/index.ts`
- 修改：`packages/tools-webfetch/test/client.test.ts`
- 修改：`packages/tools-webfetch/test/security.test.ts`

**接口：**

- 产出：`WebFetchErrorCode`、`WebFetchError`、`WebFetchRequestGuard`、`WebFetchInput.requestGuard`。
- 使用：现有的 `WebFetchClient.fetchPage()` 和 D1 DNS/安全辅助函数。

- [ ] **步骤 1：编写失败的守卫测试**

增加测试，断言守卫在 DNS 查询前执行、每个重定向都会调用守卫，并且守卫抛错时不会发起重定向请求或 DNS 查询。

- [ ] **步骤 2：运行守卫测试并确认 RED**

运行：`npx vitest run packages/tools-webfetch/test/client.test.ts`
预期：FAIL，因为尚不支持 `requestGuard`。

- [ ] **步骤 3：增加失败的类型化错误测试**

覆盖 `invalid-url`、`unsafe-address`、`timeout`、`unsupported-content-type`、`response-too-large`、`network-error`、`too-many-redirects` 和 `redirect-missing-location`。同时断言现有错误消息和新增 `code`。

- [ ] **步骤 4：运行类型化错误测试并确认 RED**

运行：`npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/security.test.ts`
预期：FAIL，因为 `WebFetchError` 和错误码尚不存在。

- [ ] **步骤 5：实现守卫和类型化错误**

增加带 `code` 和可选 `cause` 的 `WebFetchError`。在每一跳解析 URL 后、调用 `resolveSafeAddress()`/fetch 前执行 `requestGuard(url)`。守卫错误必须原样保留。把客户端层失败转换为设计文档规定的错误码，不改变 D1 安全行为和现有错误消息。

- [ ] **步骤 6：运行聚焦测试并确认 GREEN**

运行：`npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/security.test.ts`
预期：全部通过。

### 任务 2：Crawler 包基础

**文件：**

- 创建：`packages/crawler-agent/package.json`
- 创建：`packages/crawler-agent/tsconfig.json`
- 创建：`packages/crawler-agent/src/types.ts`
- 创建：`packages/crawler-agent/src/errors.ts`
- 创建：`packages/crawler-agent/src/normalize.ts`
- 创建：`packages/crawler-agent/src/policy.ts`
- 创建：`packages/crawler-agent/src/index.ts`
- 创建：`packages/crawler-agent/test/normalize.test.ts`
- 创建：`packages/crawler-agent/test/policy.test.ts`

**接口：**

- 产出：`CrawlTask`、`CrawlScope`、`CrawlerPolicy`、`CrawlReport`、`CrawlerAgentOptions`、`CrawlerScopeError`、`normalizeCrawlUrl()`、`resolveCrawlerPolicy()`、`isUrlInScope()`。
- 使用：此时还没有 crawler 实现。

- [ ] **步骤 1：编写失败的规范化和范围测试**

覆盖移除片段、默认端口、保留查询参数和尾部斜杠、拒绝凭据 URL、拒绝非 HTTP(S) 协议、origin/host/allowlist 范围和非法策略值。

- [ ] **步骤 2：运行测试并确认 RED**

运行：`npx vitest run packages/crawler-agent/test/normalize.test.ts packages/crawler-agent/test/policy.test.ts`
预期：FAIL，因为包和函数尚不存在。

- [ ] **步骤 3：实现包基础**

增加 workspace 包和精确的公开类型。校验策略边界，使用 WHATWG `URL` 规范化 URL，拒绝凭据和非 HTTP(S) 协议。保持 `goal` 仅作为说明字段，不参与控制逻辑。

- [ ] **步骤 4：运行聚焦测试并确认 GREEN**

运行：`npx vitest run packages/crawler-agent/test/normalize.test.ts packages/crawler-agent/test/policy.test.ts`
预期：全部通过。

### 任务 3：BFS 爬虫核心和报告

**文件：**

- 创建：`packages/crawler-agent/src/queue.ts`
- 创建：`packages/crawler-agent/src/report.ts`
- 创建：`packages/crawler-agent/src/agent.ts`
- 创建：`packages/crawler-agent/test/agent.test.ts`
- 修改：`packages/crawler-agent/src/index.ts`

**接口：**

- 使用：任务 1 的 `WebFetchInput.requestGuard`，任务 2 的类型/策略/规范化，以及 `WebFetchClient`、`parseLinks()`、`extractContent()`。
- 产出：`createCrawlerAgent(options): CrawlerAgent`、`CrawlerAgent.run(task): Promise<CrawlReport>`。

- [ ] **步骤 1：编写失败的 BFS 和边界测试**

覆盖确定性 BFS 顺序、种子深度为 0、`maxDepth`、`maxPages`、去重、片段规范化、最终 URL 越界拒绝、失败页面计数，以及范围失败后不解析链接。

- [ ] **步骤 2：运行测试并确认 RED**

运行：`npx vitest run packages/crawler-agent/test/agent.test.ts`
预期：FAIL，因为 `createCrawlerAgent()` 尚不存在。

- [ ] **步骤 3：实现串行 BFS 爬虫**

使用 FIFO 队列和记录最小深度的 URL map。每次 fetch 的每一跳都执行请求守卫，并在 `finalUrl` 返回后再执行一次。构建页面结果，聚合报告计数和停止原因。配置失败或所有种子均非法时返回结构化 `invalid-task` 报告。

- [ ] **步骤 4：运行聚焦测试并确认 GREEN**

运行：`npx vitest run packages/crawler-agent/test/agent.test.ts`
预期：全部通过。

### 任务 4：限速、重试和任务预算

**文件：**

- 修改：`packages/crawler-agent/src/agent.ts`
- 修改：`packages/crawler-agent/test/agent.test.ts`

**接口：**

- 使用：任务 1 的类型化错误和任务 3 的爬虫循环。
- 产出：相同的公开 `CrawlerAgent` API，并补齐完整 `CrawlerPolicy` 行为。

- [ ] **步骤 1：编写失败的运行控制测试**

覆盖同 host 请求间隔、重试间隔、瞬时 `WebFetchError` 重试、HTTP 408/425/429/5xx 重试、永久 4xx 不重试、重试上限、任务超时和 `max-duration` 部分报告。

- [ ] **步骤 2：运行测试并确认 RED**

运行：`npx vitest run packages/crawler-agent/test/agent.test.ts`
预期：至少一个尚未实现的运行控制行为导致 FAIL。

- [ ] **步骤 3：实现运行控制**

按 host 记录最后一次请求开始时间。每次尝试前都应用请求间隔，包括重试。只重试类型化的 timeout/network 错误和指定 HTTP 状态。使用固定 250 ms 重试延迟，并受任务剩余时间限制。每次 fetch 超时值使用 `min(requestTimeoutMs, remainingBudget)`。超过 deadline 后不再开始新工作，并返回 `max-duration`。

- [ ] **步骤 4：运行聚焦测试并确认 GREEN**

运行：`npx vitest run packages/crawler-agent/test/agent.test.ts`
预期：全部通过。

### 任务 5：`crawl_site` 工具和 Preset

**文件：**

- 创建：`packages/crawler-agent/src/tool.ts`
- 创建：`packages/crawler-agent/src/preset.ts`
- 创建：`packages/crawler-agent/test/tool.test.ts`
- 创建：`packages/crawler-agent/test/preset.test.ts`
- 修改：`packages/crawler-agent/src/index.ts`

**接口：**

- 使用：`CrawlerAgent`、`WebFetchClient`、`ToolRegistry`。
- 产出：`createCrawlSiteTool()`、`crawlerPreset(options): Plugin`。

- [ ] **步骤 1：编写失败的工具和 preset 测试**

断言 schema 只暴露 `goal`、`seedUrl`、`scope`、`maxPages`、`maxDepth`、`minIntervalMs` 和 `maxRetries`，并且不包含 `requestGuard`。断言 preset 只注册 `crawl_site`，返回 JSON 报告，并默认 3 页、深度 1、4000 ms 任务预算。

- [ ] **步骤 2：运行测试并确认 RED**

运行：`npx vitest run packages/crawler-agent/test/tool.test.ts packages/crawler-agent/test/preset.test.ts`
预期：FAIL，因为工具和 preset 尚不存在。

- [ ] **步骤 3：实现工具和 preset**

根据模型参数构建单种子任务，只合并模型可安全覆盖的配置，运行 crawler 并序列化报告。通过标准 registry token 只注册 `crawl_site`。

- [ ] **步骤 4：运行聚焦测试并确认 GREEN**

运行：`npx vitest run packages/crawler-agent/test/tool.test.ts packages/crawler-agent/test/preset.test.ts`
预期：全部通过。

### 任务 6：Agent 集成、文档和完整验证

**文件：**

- 创建：`packages/tui-core/test/crawler.test.ts`
- 修改：`packages/tui-core/package.json`
- 修改：`packages/tui-core/tsconfig.json`
- 修改：`README.md`
- 修改：`docs/architecture.md`
- 修改：`docs/current-status.md`
- 修改：`docs/development-guide.md`
- 创建：`docs/progress/0013-phase-e-crawler-agent.md`

**接口：**

- 使用：之前所有任务，以及 `createMiniHarness()`/`MockProvider`。
- 产出：端到端证明和最终项目文档。

- [ ] **步骤 1：编写失败的端到端测试**

使用 `createMiniHarness()`、`crawlerPreset()` 和脚本化 Provider。验证 Agent 调用 `crawl_site`、收到报告并生成最终回答。验证默认工具执行能在 Core 的 5 秒超时内完成。

- [ ] **步骤 2：运行测试并确认 RED**

运行：`npx vitest run packages/tui-core/test/crawler.test.ts`
预期：FAIL，直到依赖和集成路径接通。

- [ ] **步骤 3：接通依赖并记录已完成阶段**

给 `tui-core` 增加 crawler/webfetch workspace 依赖，更新 architecture/status/README/development guide，并创建唯一的 E 进度记录。不得创建 E1/E2/E3 进度文件，也不得修改归档文件。

- [ ] **步骤 4：运行完整验证**

运行：`npm run check`
预期：格式检查、类型检查、全部测试和所有构建通过。

- [ ] **步骤 5：运行 Demo 回归**

运行：`node apps/demo/dist/index.js`
预期：正常退出并输出 `status: completed`。

- [ ] **步骤 6：检查最终差异**

运行：`git diff --check && git status --short`
预期：无空白错误；只存在预期的 D1 和 E 改动。
