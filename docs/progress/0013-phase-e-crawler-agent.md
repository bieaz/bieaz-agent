# 阶段 E：Crawler Agent 策略层

> 日期：2026-12-06
> 状态：已完成
> 交付形态：单一阶段，不拆分 E1 / E2 / E3

## 目标

在阶段 D / D1 的页面级 `WebFetchClient` 之上增加任务级策略层，让 Agent 通过一个高层
`crawl_site` 工具发起确定性、可审计、受预算约束的爬取任务，同时不修改 Core Agent Loop。

## 完成内容

- 新增 `packages/crawler-agent`，提供 `CrawlerAgent.run()`、`CrawlTask`、`CrawlerPolicy`、
  `CrawlReport`、URL 规范化、范围策略、FIFO BFS 队列和 preset。
- 支持多个种子 URL、origin / host / allowlist 范围、最大页面数、最大深度、同 host 请求间隔、
  最大重试次数、单请求超时、任务总预算和每页摘要长度。
- 使用完整规范化 URL 去重，并保留查询参数和尾斜杠；片段、默认端口、相对链接和凭据 URL
  按策略处理。
- 页面抓取后再次校验最终 URL；最终 URL 越界时页面记为失败，不解析链接、不入队。
- `WebFetchClient` 增加每个 hop 的 `requestGuard`，在 DNS 解析和请求发出前执行；越界重定向
  不会触发目标 host 的第二次 DNS 查询或 fetch。
- `WebFetchClient` 的 DNS 等待与统一 abort signal 竞争；DNS 解析挂起时仍按 `timeoutMs`
  返回类型化 timeout，不会绕过任务请求预算。
- 增加 `WebFetchError` / `WebFetchErrorCode`，Crawler 依据错误码判断 timeout / network-error
  是否重试，不依赖错误字符串。
- 对 HTTP `408`、`425`、`429`、`500`、`502`、`503`、`504` 执行有限重试，永久 4xx 不重试。
- 重试使用固定 250 ms 退避，并继续受同 host 请求间隔和任务 deadline 约束。
- 每次请求超时取 `min(requestTimeoutMs, remainingBudget)`；预算耗尽返回 `max-duration` 和
  已完成的页面结果。
- `CrawlReport` 记录页面结果、尝试次数、成功 / 失败计数、链接发现 / 入队 / 跳过计数、
  `stopReason`、状态和耗时；单页失败不会终止其他队列项。
- 新增 `crawl_site`，schema 只暴露 `goal`、`seedUrl`、`scope`、`maxPages`、`maxDepth`、
  `minIntervalMs` 和 `maxRetries`；不暴露 `requestGuard`、DNS、超时等内部能力。
- `crawlerPreset` 只注册 `crawl_site`，默认 3 页、深度 1、4000 ms 任务预算，以兼容
  ToolExecutor 的 5 秒外层超时。
- 使用 `createMiniHarness()` 和脚本化 `MockProvider` 验证一次完整 Agent → `crawl_site` →
  Crawler → 结构化报告 → 最终回答闭环。

## 后续补充：TUI 应用入口接入（2026-12-06）

- 新增 `apps/tui/src/harness.ts`，用一个共享 `WebFetchClient` 组合 `webSearchPreset`、
  `webFetchPreset` 和 `crawlerPreset`。
- `npm run dev` 启动后注册 `websearch`、`fetch_page`、`parse_links`、`extract_content` 和
  `crawl_site`，并在启动时打印工具列表。
- 没有 `DEEPSEEK_API_KEY` 时，MockProvider 仍固定调用 `websearch`；真实 DeepSeek 才会根据
  任务选择页面级或任务级工具。
- 增加 `apps/tui/test/harness.test.ts`，覆盖 TUI 组合层工具注册和
  Agent → `crawl_site` → Crawler → 报告闭环。

## 作者自审补强

- 覆盖 malformed runtime task：缺失 `goal`、`seedUrls` 或 `policy` 时返回结构化
  `invalid-task` 报告，而不是抛 `TypeError`。
- 覆盖非 HTML 的可重试 HTTP 错误体：`WebFetchClient` 对非 2xx 响应保留状态和错误体，
  Crawler 能识别 `429` / `5xx` 并重试，而不是提前因 Content-Type 失败。
- 覆盖全重定向链共享 timeout 预算，以及 DNS 解析挂起时仍按 `timeoutMs` 结束。
- 记录一个 deferred minor：单次 `fetchPage()` 内部的重定向 hop 不单独经过 Crawler 的
  `RequestScheduler`；请求数量受 `maxRedirects` 和任务 deadline 限制。

## 关键决策

- Ruling: `parseLinks()` 增加可选 `dedupe`，默认仍为 `true`，Crawler 使用 `dedupe: false`
  统计原始链接数 — 避免改变现有页面工具默认行为，同时让任务级重复统计真实可验证 —
  若下游误传 `dedupe: false`，链接数会包含重复项。
- Ruling: Crawler 使用结构化 `isWebFetchError()` 判断错误码，而不是依赖跨包
  `instanceof` — 跨 workspace dist / Vitest 加载时构造器身份不稳定 — 若未来新增无关错误对象
  也带同名字符串 `code`，可能被误判为可重试错误。
- Ruling: `requestGuard` 只放在内部 `WebFetchInput`，不进入 `crawl_site` schema — 保证 LLM
  不能覆盖安全边界 — 若未来公开该类型，调用方必须保持它不可由模型参数注入。
- Ruling: `allowlist` 只由库 API 使用，`crawl_site` schema 只接受 origin / host — 当前工具
  任务默认是单种子，不允许模型自行扩大主机集合 — 后续若增加多主机工具需重新定义审计边界。
- Ruling: `linksDiscovered` 和页面 `discoveredLinks` 统计原始链接，包含重复 — 让去重效果在
  报告里可见 — 若消费者把它当唯一链接数，需要结合 `linksSkippedDuplicate` 解读。

## 未做内容

- Session / Run 持久化、恢复、回放；
- 暂停、恢复、跨进程任务队列、多主机并发；
- `robots.txt`、浏览器渲染、Cookie、代理和登录态；
- 结构化日志、trace、指标和统一凭据脱敏；
- 独立端到端 Crawler Demo；默认离线 Demo 仍只演示搜索。

## 验证结果

| 命令                                                                                                                                                  | 结果                                       |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------ |
| `npx vitest run packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/security.test.ts` | 通过，3 个文件、81 个测试                  |
| `npx vitest run packages/crawler-agent/test`                                                                                                          | 通过，5 个文件、38 个测试                  |
| `npx vitest run packages/tui-core/test/crawler.test.ts`                                                                                               | 通过，1 个测试                             |
| `npx vitest run apps/tui/test/harness.test.ts`                                                                                                        | 通过，2 个测试                             |
| `npm test`                                                                                                                                            | 通过，21 个测试文件、195 个测试            |
| `npm run check`                                                                                                                                       | 通过：格式检查、类型检查、195 个测试、构建 |
| `npm run dev`（stdin 输入 `:quit`）                                                                                                                   | 通过，启动后注册 5 个工具并正常退出        |
| `node apps/demo/dist/index.js`                                                                                                                        | 通过，默认离线路径输出 `status: completed` |
| `git diff --check`                                                                                                                                    | 通过，无空白错误                           |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux
- 当前工作区包含 D1、E 与 TUI 接入的未提交改动。

## 下一步

按 `docs/development-guide.md` 进入阶段 F：Session / Run 持久化。阶段 E 不自动 commit、
push 或创建 PR；只有用户明确要求时才执行 Git 提交。
