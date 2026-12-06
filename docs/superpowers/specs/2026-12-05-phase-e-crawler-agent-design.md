# 阶段 E：Crawler Agent 策略层设计

> 日期：2026-12-05
> 最后更新：2026-12-06
> 状态：待用户批准（D1 完成后修订）
> 选定方案：B，策略引擎主导 + 高层 `crawl_site` 工具 + Preset

## 1. 背景与意图

阶段 D 已提供 `WebFetchClient`、`fetch_page`、`parse_links` 和 `extract_content`。D1 进一步在 `WebFetchClient` 内完成 DNS 固定、非公网地址拦截、重定向安全、流式响应限额和完整 body 超时。这些能力仍然是页面级的，没有任务级的范围、预算、队列、去重、限速、重试和状态报告。直接让 LLM 逐个选择 URL 会导致抓取路径不可复现、成本不可预测，并且难以集中执行安全策略。

阶段 E 的目标是新增 `packages/crawler-agent`，由确定性策略引擎负责实际爬取，由 Agent 通过一个高层工具发起受控任务。LLM 不直接决定下一页 URL，也不直接控制 HTTP 细节。

## 2. 目标

1. 定义任务级爬取策略和任务输入。
2. 支持种子 URL、范围限制、最大页面数和最大深度。
3. 实现确定性 BFS 队列、URL 规范化和去重。
4. 在每次重定向、DNS 解析和请求发出前执行任务范围守卫，并在抓取完成后再次校验最终 URL。
5. 为页面级抓取失败提供可分类的错误契约，避免重试逻辑依赖错误字符串。
6. 实现按 host 串行限速，不引入并发调度。
7. 对页面级瞬时失败执行有限重试。
8. 返回页面摘要、计数、失败信息和停止原因。
9. 提供 `CrawlerAgent.run()` 库入口和 `crawl_site` 高层工具。
10. 通过 `crawlerPreset` 注册工具，不修改 Core Agent Loop。
11. 使用脚本化 Provider 验证 Agent 到策略层的端到端调用。

### 1.1 本次修订相对初稿的变化

- 设计文档继续使用本文件，不另建平行的 E 阶段设计。
- 将 D1 已完成的页面安全边界作为既有基础，不重复实现 DNS/IP 校验。
- 将“请求前 URL 守卫”定义为 `WebFetchClient` 的内部输入能力，只供策略层使用，不暴露给 LLM 工具参数。
- 增加结构化 `WebFetchErrorCode`，让 Crawler Agent 可以可靠地区分可重试和不可重试失败。
- E 仍然作为单一阶段交付，只在实现时按“核心与安全 → 运行控制 → Agent 集成”的顺序推进。
- 原稿中的 `docs/progress/0012-phase-e-crawler-agent.md` 编号已被 D1 使用，E 阶段改用 `0013` 这一个进度文件。

## 3. 非目标与防越界

以下内容不进入阶段 E：

- Session、Run 持久化、恢复和回放；留给阶段 F。
- 通用 Provider 重试、全链路 `AbortSignal`、流式输出、token/cost 统计；留给阶段 G。
- 通用任务队列、暂停、恢复和跨进程任务状态；留给阶段 G。
- 结构化日志、trace、指标；留给阶段 H。
- TUI、Web UI 和正式端到端产品 Demo；留给阶段 I。
- LLM 逐步选择下一页 URL。
- 浏览器自动化、JavaScript 渲染、登录态和 Cookie。
- `robots.txt` 解析和复杂站点规则。
- 多主机并发调度、分布式队列和多 Agent 协作。
- 数据库存储。
- 在 Core 中增加爬虫专用逻辑。

`crawl_site` 是 E 阶段唯一的 LLM 可见爬虫入口。E 不注册可绕过策略的公开 `fetch_page`、`parse_links` 或 `extract_content` 工具组合。

## 4. 方案比较与决策

### 方案 A：仅策略引擎

只实现库内队列和限制，不接入 Agent。实现最小，但不能验证 LLM 通过高层工具发起受控爬取，不满足 E 的完整集成目标。

### 方案 B：策略引擎 + 高层工具 + Preset（选定）

`CrawlerAgent` 在包内执行确定性 BFS。Preset 注册 `crawl_site`，LLM 只决定是否发起任务和任务参数。该方案可测试、可审计、成本低，符合当前阶段边界。

### 方案 C：LLM 逐步选择 URL

LLM 通过多个细粒度工具动态决定抓取路径。适应性更强，但可复现性、成本控制、策略集中性和测试成本明显更差。未来可以在 F/G/H 完成后作为受限混合能力加入，不作为 E 的基础架构。

## 5. 包与依赖

新增：

```text
packages/crawler-agent/
  src/
    index.ts
    agent.ts
    errors.ts
    policy.ts
    queue.ts
    normalize.ts
    report.ts
    preset.ts
    tool.ts
    types.ts
  test/
    agent.test.ts
    normalize.test.ts
    preset.test.ts
    tool.test.ts
```

依赖方向：

```text
@crawler-agent/crawler-agent
  -> @crawler-agent/core
  -> @crawler-agent/runtime
  -> @crawler-agent/tools-webfetch
```

Core 和 `tools-webfetch` 不反向依赖 `crawler-agent`。不新增顶级 `plugins/` 目录。

E 需要对 `tools-webfetch` 做一个最小接口补强：`WebFetchInput` 增加可选的请求前 URL 守卫，由 `WebFetchClient` 在每一跳请求前调用。该守卫不暴露给 `fetch_page` 工具参数，只供 `crawler-agent` 内部执行范围限制。

同时增加最小错误契约：

```ts
export type WebFetchErrorCode =
  | 'invalid-url'
  | 'unsafe-address'
  | 'timeout'
  | 'too-many-redirects'
  | 'redirect-missing-location'
  | 'unsupported-content-type'
  | 'response-too-large'
  | 'network-error'

export class WebFetchError extends Error {
  readonly code: WebFetchErrorCode
}
```

`WebFetchError` 只改变错误分类，不改变 D1 已有的安全行为和默认限制。范围守卫抛出的 `CrawlerScopeError` 必须原样透传，不能被包装成网络错误。

## 6. 公开 API

```ts
export interface CrawlTask {
  readonly goal: string
  readonly seedUrls: readonly string[]
  readonly policy?: Partial<CrawlerPolicy>
}

export type CrawlScope =
  | { readonly type: 'origin' }
  | { readonly type: 'host' }
  | { readonly type: 'allowlist'; readonly hosts: readonly string[] }

export interface CrawlerPolicy {
  readonly scope: CrawlScope
  readonly maxPages: number
  readonly maxDepth: number
  readonly minIntervalMs: number
  readonly maxRetries: number
  readonly requestTimeoutMs: number
  readonly maxDurationMs: number
  readonly maxContentCharsPerPage: number
}

export interface CrawlerAgent {
  run(task: CrawlTask): Promise<CrawlReport>
}

export interface CrawlerAgentOptions {
  readonly client: WebFetchClient
  readonly policy?: Partial<CrawlerPolicy>
}

export function createCrawlerAgent(options: CrawlerAgentOptions): CrawlerAgent
```

`WebFetchClient` 新增内部接口：

```ts
export type WebFetchRequestGuard = (url: URL) => void | Promise<void>

export interface WebFetchInput {
  readonly url: string
  readonly maxBytes?: number
  readonly timeoutMs?: number
  readonly requestGuard?: WebFetchRequestGuard
}
```

`requestGuard` 在每一跳的以下位置执行：

1. 解析当前 URL；
2. 执行 `requestGuard(url)`；
3. 如果守卫通过，再执行 DNS 安全解析和固定连接；
4. 发出请求。

守卫拒绝时不得发生 DNS 查询或网络请求。`fetch_page`、`parse_links` 和 `extract_content` 的公开工具 schema 不包含该参数。

默认策略：

| 配置                     |   默认值 | 说明                                 |
| ------------------------ | -------: | ------------------------------------ |
| `scope`                  | `origin` | 只允许访问种子 URL 的 origin 集合    |
| `maxPages`               |        5 | 唯一页面任务尝试上限，失败页面也计数 |
| `maxDepth`               |        1 | 种子深度为 0                         |
| `minIntervalMs`          |      500 | 同一 host 相邻请求开始时间的最小间隔 |
| `maxRetries`             |        1 | 每个页面任务最多额外重试一次         |
| `requestTimeoutMs`       |     5000 | 单次页面请求超时                     |
| `maxDurationMs`          |    30000 | 任务级时间预算                       |
| `maxContentCharsPerPage` |     1000 | 报告中每页摘要上限                   |

输入校验规则：

- `goal.trim()` 不得为空；
- `seedUrls` 至少包含一个 URL；
- `maxPages >= 1`；
- `maxDepth >= 0`；
- `minIntervalMs >= 0`；
- `maxRetries >= 0`；
- `maxDurationMs > 0`；
- `maxContentCharsPerPage >= 1`。

配置失败或种子 URL 全部无效时返回 `failed` 报告，不抛出未结构化异常。

## 7. 策略语义

### 7.1 范围

- 协议只允许 `http:` 和 `https:`。
- 默认 `origin` 模式：允许集合由每个种子 URL 的 origin 构成。
- `host` 模式：允许集合由种子 URL 的 hostname 构成，允许协议和端口变化。
- `allowlist` 模式：只允许配置的 hostname；所有种子 URL 也必须属于该 allowlist。
- `WebFetchClient` 在每次 DNS 解析和请求前调用 `requestGuard`；越界重定向目标不得发生 DNS 查询或网络请求。
- 抓取完成后再次校验 `finalUrl`；越界结果记为失败，不继续发现其链接。
- 包含用户名或密码的 URL 直接拒绝，避免凭据进入报告或日志。
- DNS/IP 安全边界继续由 `WebFetchClient` 负责，不在本包重复实现。

### 7.2 URL 规范化与去重

- 去除 fragment。
- 使用 WHATWG `URL` 解析，默认端口由运行时自动规范化。
- 不合并尾斜杠，不重排 query 参数，不擅自删除 query，避免改变资源语义。
- 去重键为规范化后的完整 URL。
- 同一 URL 以最小发现深度入队；已抓取或已排队 URL 不重复入队。
- 非 HTTP(S)、越界、超过最大深度的链接计入跳过统计。

### 7.3 队列与深度

- 使用 BFS，保证确定性顺序。
- 种子按输入顺序入队，深度为 0。
- 页面发现的链接按 `parseLinks()` 返回顺序入队。
- `maxDepth = 0` 时只抓种子。
- `maxDepth = 1` 时抓种子及其直接链接。
- `maxPages` 统计唯一页面任务尝试数；同一页面的重试不额外占用 `maxPages`。

### 7.4 限速

- 全程串行处理，不引入 worker 并发。
- 同一 host 的相邻请求开始时间至少间隔 `minIntervalMs`。
- 重试请求同样受该 host 限速约束。
- 不同 host 在串行模式下也不会并发。
- 不跨 run 保存速率状态。

### 7.5 重试

仅对以下页面级瞬时失败重试：

- 网络异常；
- 请求超时；
- HTTP `408`、`425`、`429`、`500`、`502`、`503`、`504`。

网络异常和超时必须通过 `WebFetchError.code` 分类为 `network-error` 或 `timeout`；HTTP 状态直接来自 `FetchedPage.status`。禁止根据 `error.message` 判断是否重试。

不重试：

- 非法 URL；
- 范围越界；
- 不支持的内容类型；
- 其他 4xx；
- HTML 解析输入错误。

重试间隔使用固定的短退避，默认第一次 250ms。重试仍受任务级时间预算和 host 限速限制。

### 7.6 时间预算

- `run()` 在开始前计算绝对截止时间。
- 每次 fetch 的 `timeoutMs` 取 `requestTimeoutMs` 与剩余预算的较小值。
- 截止后不再开始新页面任务，返回已有结果和 `max-duration` 停止原因。
- 当前页面因截止时间被中止时，该页面记为失败，整体停止原因为 `max-duration`。
- `crawl_site` 在现有 Core `ToolExecutor` 的 5 秒外层超时内运行，自身默认使用 4000ms 预算。
- 通用 `ToolExecutor` 超时配置和取消不属于 E；仍由阶段 G 处理。

## 8. 页面处理与报告

每个页面任务：

1. 调用 `WebFetchClient.fetchPage()`，并传入范围守卫。
2. 校验 `finalUrl` 范围。
3. 检查 HTTP 状态并判断是否重试。
4. 使用 `extractContent()` 生成受限摘要。
5. 使用 `parseLinks({ html, baseUrl: finalUrl })` 发现链接。
6. 过滤并规范化链接后入队。
7. 记录页面结果并继续下一个任务。

报告结构：

```ts
export interface CrawlPageResult {
  readonly requestedUrl: string
  readonly finalUrl?: string
  readonly depth: number
  readonly status: 'succeeded' | 'failed'
  readonly httpStatus?: number
  readonly title?: string
  readonly excerpt?: string
  readonly discoveredLinks: number
  readonly attempts: number
  readonly error?: string
}

export type CrawlStopReason = 'queue-empty' | 'max-pages' | 'max-duration' | 'invalid-task'

export interface CrawlReport {
  readonly goal: string
  readonly status: 'completed' | 'partial' | 'failed'
  readonly stopReason: CrawlStopReason
  readonly pagesAttempted: number
  readonly pagesSucceeded: number
  readonly pagesFailed: number
  readonly linksDiscovered: number
  readonly linksQueued: number
  readonly linksSkippedDuplicate: number
  readonly linksSkippedOutOfScope: number
  readonly linksSkippedMaxDepth: number
  readonly durationMs: number
  readonly pages: readonly CrawlPageResult[]
}
```

状态语义：

- `completed`：任务正常结束，且没有页面失败。
- `partial`：至少一个页面成功，同时存在失败或时间预算耗尽。
- `failed`：没有页面成功，或任务配置无效。

停止原因优先级：`invalid-task` > `max-duration` > `max-pages` > `queue-empty`。达到 `maxPages` 且队列仍有待处理任务时为 `max-pages`；队列自然耗尽时为 `queue-empty`。

单个页面失败不会中止整个任务，除非已无继续执行条件。

## 9. `crawl_site` 工具与 Preset

现有工具 schema 不声明数组类型，因此工具入口只接受单个种子 URL：

```ts
{
  goal: string
  seedUrl: string
  scope?: 'origin' | 'host'
  maxPages?: integer
  maxDepth?: integer
  minIntervalMs?: integer
  maxRetries?: integer
}
```

库 API 支持多个种子 URL；`crawl_site` 只构造单种子任务。`allowlist` 和更长任务保留给库 API 及后续阶段。

```ts
export interface CrawlerPresetOptions {
  readonly client: WebFetchClient
  readonly policy?: Partial<Omit<CrawlerPolicy, 'scope'>>
}

export function crawlerPreset(options: CrawlerPresetOptions): Plugin
```

Preset 只注册 `crawl_site`。工具返回 JSON 序列化的 `CrawlReport`，不返回完整 HTML。`crawl_site` 的 `scope` 只接受 `origin` 或 `host`；`allowlist` 仅由库 API 使用。

`crawl_site` 默认 `maxPages = 3`、`maxDepth = 1`、`maxDurationMs = 4000`，以适应现有 ToolExecutor 的 5 秒外层限制。库 API 保持 30 秒默认预算。

## 10. 错误与安全边界

- 错误信息不得包含凭据、Cookie、完整 HTML 或完整响应体。
- `goal` 只记录在报告中，不参与本阶段的 URL 排序，不向确定性引擎注入模型判断。
- 不记录 query 中的敏感凭据；当前只记录 URL，若未来需要更严格脱敏，应在 H 阶段统一实现。
- 页面摘要严格截断到 `maxContentCharsPerPage`。
- 报告中的页面数量受 `maxPages` 约束。
- 除请求前 URL 守卫和错误分类外，不修改 `tools-webfetch` 的现有安全算法；若发现 D1 缺陷，另立小修复阶段。

## 11. 测试与验收

### 单元测试

- URL 规范化：fragment、默认端口、尾斜杠、query 保持。
- origin/host/allowlist 范围判断。
- 请求前守卫阻止越界重定向，并验证越界目标没有发生第二次 fetch。
- 抓取完成后最终 URL 越界。
- 凭据 URL 拒绝。
- BFS 顺序、最小深度去重和最大深度。
- `maxPages` 包括失败页面但不包括重试。
- 同一 host 限速与重试限速。
- 瞬时错误重试、永久错误不重试、重试上限。
- 时间预算停止。
- 报告计数和停止原因。
- 错误分类：网络错误、超时、内容类型错误、大小超限、越界守卫和 HTTP 状态重试决策。

### 集成测试

- `crawlerPreset` 只注册 `crawl_site`。
- 通过 `createToolExecutor()` 执行 `crawl_site`，在默认 5 秒内完成。
- 使用 `createMiniHarness()` 和脚本化 `MockProvider` 完成一次端到端调用。
- 工具结果可被 Provider 作为最终答案引用。

### 阶段完成标准

```sh
npm run check
```

必须通过，并验证：

- 能执行一个受控的端到端抓取任务；
- 达到页面数或深度上限时停止；
- 去重和速率限制可验证；
- 越界重定向被拒绝；
- 页面级失败形成结构化报告；
- Core 没有新增爬虫依赖。

## 12. 实现顺序

E 阶段作为一个交付阶段一次规划、一次验收，不在项目进度中拆成 E1/E2/E3。实现时按以下顺序推进，避免同时引入过多行为：

1. **核心与安全**
   - 新建 `packages/crawler-agent`；
   - `CrawlTask`、`CrawlerPolicy`、`CrawlReport` 和错误类型；
   - URL 规范化、origin/host/allowlist 范围判断；
   - 确定性 BFS 队列、`maxPages`、`maxDepth` 和 URL 去重；
   - `WebFetchInput.requestGuard`、越界重定向拦截和最终 URL 校验；
   - `WebFetchErrorCode` 及对应测试。
2. **运行控制**
   - 同 host 串行限速；
   - 瞬时错误有限重试和固定退避；
   - `requestTimeoutMs` 与任务剩余预算联动；
   - `maxDurationMs`、部分报告和页面摘要长度限制；
   - 完整失败计数、重试次数和停止原因测试。
3. **Agent 集成**
   - `crawl_site` 工具和 `crawlerPreset`；
   - 工具 JSON schema 和默认小预算；
   - `ToolExecutor` 5 秒外层超时兼容验证；
   - `MockProvider` 驱动的端到端工具调用。

整个 E 阶段完成后统一执行 `npm run check`，并一次性更新 README、架构、状态和进度记录。实现过程中不得静默忽略已经公开但尚未实现的操作性策略字段。

## 13. 文档与阶段收尾

实现完成后更新：

- `README.md`：E 阶段能力和边界；
- `docs/architecture.md`：新包、依赖方向和 Preset；
- `docs/current-status.md`：E 完成状态和已知限制；
- `docs/development-guide.md`：仅在真实实现与计划有差异时更新；
- `docs/progress/0013-phase-e-crawler-agent.md`：E 阶段完成内容、未做事项、验证结果和下一步。

不修改 `docs/archive/**`。不自动 commit 或 push。

## 14. 留给实现者的决定

1. 限速测试使用 fake timer 还是注入 clock；优先选择不扩大公开 API 的 fake timer。
2. 重试退避是否统一固定 250ms；在没有证据需要配置前保持固定。
3. URL 规范化是否抽为独立纯函数模块；默认抽出，便于边界测试。
4. `CrawlReport` 是否复用现有 `RunRecord`；不复用，避免把爬虫状态混入 Core 的 Agent Run 语义。
5. `WebFetchError` 的构造函数保留原始 `cause`，但不把完整响应体或凭据写入错误信息。
