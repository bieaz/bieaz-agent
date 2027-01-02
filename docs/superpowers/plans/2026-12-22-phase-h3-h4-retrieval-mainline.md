# 阶段 H3–H4：回归收口与检索主链路实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** H3 保留 H2 回归暴露的 P0 收口记录；H4 在固定基线之上修复默认检索主链路，接入博查与 Tavily 的真实网页搜索 fallback，修通工具超时链，调整 TUI 默认预算，并加入通用检索提示词。

**Architecture:** H3 只处理既有页面提取、超时、响应元数据、查询去重和最终综合缺口。H4 把搜索供应商适配留在 `packages/tools-websearch`，把默认装配留在 TUI/MiniHarness，把预算与超时留在现有 Core 契约；Core 不依赖具体搜索服务，应用不写题目或题型特判。

**Tech Stack:** TypeScript 7、Node.js 22+、ESM、Vitest、npm workspaces、现有 Core/Runtime/WebSearch/WebFetch/TUI/RunStore。

**Spec:** 阶段 H 基础约束见 [`docs/development-guide.md`](../../development-guide.md)；H3 完成记录见 [`docs/progress/0017-phase-h-observability-efficiency.md`](../../progress/0017-phase-h-observability-efficiency.md)；H4 依据 2026-12-22 检索主链路决策：先把真实搜索后端、超时、默认预算和检索提示词做对，再做正文抽取、查询规划和评测协议扩展。

**Progress:** [`docs/progress/0017-phase-h-observability-efficiency.md`](../../progress/0017-phase-h-observability-efficiency.md)

**H1/H2 Plan:** [`docs/superpowers/plans/2026-12-14-phase-h-observability-efficiency.md`](2026-12-14-phase-h-observability-efficiency.md)

## Scope Split

- 本文件只维护 H3、H4；H1/H2 计划保留在 H1/H2 文件中，不在这里重写 H2 Task 12 的 baseline/验收定义。
- H3 是已完成的回归收口记录，任务 1–9 均已完成，保留用于审计和独立对照。
- H4 是当前进行中的检索主链路 P0；Task 1–5 已有实现，Task 6 决策门尚未通过。2026-12-28 确认先完成
  Task 7–10 的评测校准、Runner/TUI 装配统一和成本收敛，再重新执行 Task 6 最终对照；不把正文抽取、
  查询规划、PDF/JS/OCR 或自动抓取塞入。
- H4 完成后，再评估 H5：正文抽取与 `focus` 片段、查询规划/gap query、Top 2–3 自动抓取、正常完成时的独立作答/verify、工具输出文本化和评测协议。
- 2027-01-01 用户决定不再先执行 H4 最终决策门，直接启动独立的 H5「检索闭环与预算模型纠偏」；H4 代码快照 `fe872cb` 保留但不关闭，未执行的 H4 决策门不得记为通过。H5 设计见 `docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`。
- 本轮只写计划和边界审计，不自动提交、推送或合并。

## Global Constraints

- Core 不依赖 Runner、TUI、具体日志系统、具体存储或具体搜索服务；博查、Tavily、DeepSeek Search 只能是 `tools-websearch` 中的可选适配器。
- 产品代码不得出现题目 ID、数据集分支、评分脚本或题型特判；不得复制竞品的 `BENCH_PERSONA`、关键词表或题目硬编码。
- `apps/tui` 只允许修改默认装配、配置和提示词，不修改页面、布局或交互。
- 保留现有 SSRF 防护、DNS 固定、逐跳重定向校验、响应大小限制、snapshot/artifact 恢复路径、审计 diagnostics 和未知 usage 语义。
- Provider 可见内容不得重新塞入原始 HTML、完整大 JSON 或 diagnostics；失败、截断和降级必须结构化可见。
- 搜索后端 Key 只能来自环境变量；Key 不得写入日志、Session、trace、artifact 或错误文本。
- 所有超时必须分层明确：客户端请求、搜索/抓取工具、ToolRuntime、Agent Run 和评测总时限；超时后必须真正 Abort 底层请求，而不是只做 `Promise.race`。
- Retry 仅用于 408/429/5xx/临时网络错误；400/401/403/无效参数不重试，空结果按 fallback 语义处理，不伪装成成功。
- H4 不包含 PDF/JS 渲染、OCR/视觉、站点适配器、查询规划、自动抓取 Top 页面、工具名强制改名或完整评测协议；这些进入 H5 或单独计划。
- 每完成一个 Task，先运行目标测试、类型检查和必要的边界检查，再报告 diff 并等待用户批准 Git 操作；不要自行 commit/push/merge。

## Review Focus

- 没有 `BOCHA_API_KEY`/`TAVILY_API_KEY` 时，默认路径必须可用且明确标记 DuckDuckGo 为 demo/降级，不得因缺 Key 抛错或伪装成真实 SERP。
- 主后端空结果、超时、429 或网络错误时，fallback 必须继续到下一个真实后端，且被跳过的后端不能把结果混入最终答案。
- 搜索客户端、MultiWebSearchClient、ToolRuntime 和 Agent Run 的超时值不能互相暗中截断；超时后不能留下仍在运行的 fetch。
- 默认 TUI 预算必须允许“搜索 → 打开原文 → 补查 → 作答”，但不得绕过 `maxSearches`/`maxFetches`/上下文/墙钟预算。
- 检索提示词必须让模型优先核对原文、第一句给结论、遵守格式/单位，并禁止编造 URL/数字/引文；不得写死某套题的答案规则。
- H4 前后对照必须使用固定题集和固定模型参数，记录搜索非空率、工具失败、max-steps、步数、时延、Token、答案正确率；单轮波动不能直接当收益。

## File Structure

### H3（已完成）

- Modify（H3-Task 1 / P0-1）: `packages/tools-webfetch/src/tools.ts`、`range-extraction.ts`、`page-snapshot.ts`、`types.ts`、`index.ts` 及测试 — HTML keyword/行/字节范围提取、artifactRef 与 contentFingerprint 语义分离。
- Modify（H3-Task 2 / P0-2）: `packages/tools-webfetch/src/range-extraction.ts`、`tools.ts`、`types.ts` 及测试 — JSON `fields` 投影、数组分页和 `nextItemStart`。
- Modify（H3-Task 3 / P0-3）: `packages/tools-webfetch/src/client.ts`、`tools.ts`、`packages/core/src/tools/executor.ts`（仅当需要保证诊断回传时）及测试 — fetch 端到端硬超时和结构化超时诊断。
- Modify（H3-Task 4 / P0-4）: `packages/core/src/context/tool-profile-budget.ts`、`packages/tools-webfetch/src/tools.ts`、`packages/tools-websearch/src/tool.ts`（如描述膨胀）及测试 — `maxExtractBytes`、schema 压缩和 `toolSchema` 固定成本测量。
- Modify（H3-Task 5–9）: `packages/core/src/tools/types.ts`、`executor.ts`、`packages/core/src/agent/agent.ts`；`packages/tools-webfetch/src/client.ts`、`page-snapshot.ts`、`types.ts`、`embedded-json.ts`、`range-extraction.ts`、`tools.ts`、`index.ts` 及对应测试 — claim 回收、响应元数据、内嵌 JSON、snapshot find/outline 与压缩最终综合。

### H4（进行中）

- Create: `packages/tools-websearch/src/request.ts` — 搜索客户端共享的 HTTP 请求封装：超时、外部 AbortSignal、JSON 读取和 408/429/5xx 有界重试。
- Create: `packages/tools-websearch/src/bocha.ts` — 博查网页搜索适配器。
- Modify: `packages/tools-websearch/src/types.ts`、`tavily.ts`、`duckduckgo.ts`、`multi.ts`、`tool.ts`、`index.ts` — 请求选项、真实后端参数、fallback mode、默认结果数和导出。
- Create: `packages/tui-core/src/retrieval-prompt.ts`、`apps/tui/src/search-client.ts`；Modify: `packages/tui-core/src/index.ts`、`harness.ts`、`apps/tui/src/harness.ts`、`apps/tui/src/index.ts` — 检索提示词、默认预算和默认搜索装配；不修改页面渲染。
- Modify: `packages/core/src/context/tool-profile-budget.ts`、`packages/tools-webfetch/src/client.ts` — ToolRuntime、搜索/抓取超时与 profile 上限对齐。
- Modify: `benchmarks/local-bench/evaluate.ts`、`run-local.ts` 及测试 — 失败分类和默认路径基线报告；不新增题目、不改 gold。
- Modify: `README.md`、`.env.example` — 说明 `TAVILY_API_KEY`、`BOCHA_API_KEY` 和无 Key 的 DuckDuckGo demo 路径。
- Create: `packages/tui-core/src/search-client.ts` — TUI/Runner 共用的环境变量搜索装配；不把供应商选择放回 Core。
- Modify: `packages/llm/src/deepseek-provider.ts`、`apps/runner/src/command.ts`、`benchmarks/local-bench/run-local.ts` — 固定采样参数、profile 透传和实际参数记录。
- Modify: `packages/core/src/context/tool-profile-budget.ts`、`packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts` — extract 调用预算与状态。
- Modify: `packages/core/src/agent/agent.ts`、`packages/tools-webfetch/src/tools.ts` — 软预算收束、fetch 重试上限和工具历史投影校验。

---

## H3：v1 回归暴露的 P0 收口（2026-12-19 补入）

> 背景：2026-12-19 对 Task 15/16 后的代码重新执行 `phase-h-v1` optimized/balanced，发现 Token
> 中位数已明显下降（15,360.5 → 10,164.5），但墙钟回退、`extract_content` 大量调用未命中、
> `fetch_page` 超时未在端到端结构化收口，且 Runner 工具 schema 固定成本上升。以下四项是初始
> P0 发现，作为 H2 之后的增量产品收口写入计划；H3 不重新定义 H2 Task 12 的验收状态，H3 的收益
> 必须单独用新的 v1/v2 对照记录，不能回填或冒充已有 H2 Task 12 结果。
>
> 2026-12-22 根据本地 v2 诊断追加 H3-Task 5–9：失败 fetch 的 claim 回收/重试、安全响应元数据、
> 内嵌 JSON 提取、snapshot find/outline 与 extract 查询去重、预算耗尽前的压缩最终综合。它们仍属于
> H3 产品能力，不写题目或测试集特判；本地测试数据与评分器的维护记录单独保存在 `benchmarks/docs/`。

### H3-Task 1（P0-1）：HTML 提取语义与 artifactRef 收口

**Files:**

- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/src/range-extraction.ts`
- Modify: `packages/tools-webfetch/src/page-snapshot.ts`
- Modify: `packages/tools-webfetch/src/types.ts`、`index.ts`
- Modify: `packages/tools-webfetch/test/large-page.test.ts`、`range-extraction.test.ts`、`tools.test.ts`

**Interfaces:**

- Consumes: Task 16 的 `extractStructuredRange`、`PageSnapshotCache.getRawContent`、`maxBytes` 和 continuation 语义。
- Produces: `extract_content` 对 HTML 快照除 `selector`/`heading`/`anchor` 外，支持对提取后的可见文本执行 `keyword`、`lineStart`/`lineEnd`、`byteStart`/`byteEnd` 范围提取；返回与结构化内容一致的 `range`、`truncated`、`hasMore`、`nextRange`、`recoveryRef`。`jsonPath`/`xmlPath` 仍只适用于结构化内容。
- Produces: Provider 可见 `fetch_page` 内容不再把 `webfetch:sha256:...` 伪装成可读 `artifactRef`；该值改名为 `contentFingerprint` 或只留在 diagnostics，只有在真实 `.artifacts/...` 引用存在时才输出 `artifactRef`。`contentDigest` 仍留在身份/诊断字段。
- Produces: 工具描述与错误提示明确区分 `snapshotId`（可读快照）、`contentFingerprint`/`contentDigest`（身份）、`artifactRef`（需要 artifact store 的 `.artifacts/...` 引用），并明确 `fetch_page` 不接受 `keyword`，应使用 `extract_content`。
- Constraint: 不把 `webfetch:sha256:...` 当作 artifact store 可读引用；不因兼容历史字段而继续误导 Provider；不增加 Bench 特判。

- [x] **Step 1: 写失败的 HTML 范围提取与 artifactRef 语义测试**

在 `large-page.test.ts`、`range-extraction.test.ts` 和 `tools.test.ts` 增加：

```ts
const fetched = await executor.execute({
  id: 'fetch-rfc',
  name: 'fetch_page',
  arguments: { url: 'https://example.com/rfc' },
})
const payload = JSON.parse(fetched.result.content)
expect(payload).not.toHaveProperty('artifactRef')
expect(fetched.result.diagnostics).toMatchObject({
  contentDigest: expect.any(String),
  snapshotId: payload.snapshotId,
})

const keyword = await executor.execute({
  id: 'extract-keyword',
  name: 'extract_content',
  arguments: { snapshotId: payload.snapshotId, keyword: '426 Upgrade Required', contextLines: 20 },
})
expect(JSON.parse(keyword.result.content)).toMatchObject({
  matched: true,
  contentKind: 'html',
  truncated: expect.any(Boolean),
})
expect(fetchImpl).toHaveBeenCalledTimes(1)
```

同时覆盖：HTML `lineStart/lineEnd`、`byteStart/byteEnd`、UTF-8 边界和无命中失败；`extract_content` 接收真实 `.artifacts/...` ref 时仍可走 artifact store 回退；把 `webfetch:sha256:...` 当 artifactRef 时返回明确的结构化错误而不是误报“缺少 artifact store”。

Run: `npx vitest run packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现 HTML 可见文本范围提取和字段语义分离**

在 `range-extraction.ts` 为 HTML 可见文本复用行/字节/关键词窗口算法；在 `tools.ts` 将 HTML 的 `keyword`/行/字节参数路由到该路径，保留最近 HTML 的 selector/heading/anchor 行为；调整 `fetch_page` Provider 内容和 ToolResult diagnostics 的字段命名，确保只有真实 artifact store ref 进入可读 `artifactRef`。同步更新工具 description 和错误 `actionHint`，避免模型再把 `contentFingerprint` 当 `snapshotId` 或 `artifactRef`。

- [x] **Step 3: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H3-Task 2（P0-2）：JSON 字段投影与大数组分页

**Files:**

- Modify: `packages/tools-webfetch/src/range-extraction.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/test/range-extraction.test.ts`、`large-page.test.ts`

**Interfaces:**

- Consumes: Task 16 的 `jsonPath`、`itemStart`/`itemEnd`、`maxBytes`、`hasMore`、`nextRange`、`nextRecoveryRef`；H3-Task 1 的错误语义。
- Produces: `extract_content` 的 JSON 输入新增 `fields?: readonly string[]`。对选中的对象或对象数组，只返回列出的顶层字段；缺失字段不补默认值；对非对象/非对象数组使用 `fields` 返回结构化 `invalid-range`。
- Produces: JSON 数组分页结果明确返回 `nextItemStart`（以及既有 `nextRange`/`nextRecoveryRef`）；`nextItemStart` 可直接作为下一轮的 `itemStart`，避免模型手动猜测范围。
- Produces: `maxBytes` 同时约束投影后的 Provider 可见文本；字段投影不得改变原始 snapshot、artifact 或 `total` 语义。
- Constraint: 不实现完整 JSONPath 过滤器、通配符或表达式执行；只支持简单 `$`/`.key`/`['key']`/`[index]` 路径与顶层字段投影。

- [x] **Step 1: 写失败的大 JSON 字段投影与分页测试**

使用 892 或足够大的 Node.js release index 形状 fixture：

```ts
const page = await executor.execute({
  id: 'extract-release-page',
  name: 'extract_content',
  arguments: {
    snapshotId: payload.snapshotId,
    jsonPath: '$',
    itemStart: 0,
    itemEnd: 100,
    fields: ['version', 'date', 'lts'],
    maxBytes: 4_096,
  },
})
const result = JSON.parse(page.result.content)
expect(result).toMatchObject({ matched: true, contentKind: 'json' })
expect(result.text).not.toContain('"files"')
expect(result.nextItemStart).toEqual(expect.any(Number))
expect(result.nextRange).toMatchObject({ unit: 'items' })
```

同时覆盖：第二页从 `nextItemStart` 开始且与第一页不重叠；字段缺失不伪造；非数组/空数组的结构化失败；投影后仍不超过 `maxBytes`；整个过程只触发一次 `fetch_page`、不增加网络请求。

Run: `npx vitest run packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/large-page.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现 JSON 字段投影和显式分页游标**

在 `range-extraction.ts` 的 JSON 数组/对象分支先完成 item 选择，再按 `fields` 投影；分页预算按投影后的序列化结果计算；在结果中填入 `nextItemStart`，并保持 `range`、`hasMore`、`nextRange`、`nextRecoveryRef` 一致。`tools.ts` 增加 `fields` schema 和 description，限制其为顶层字段数组，并在最终 envelope 上继续执行 `maxBytes` 约束。

- [x] **Step 3: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/large-page.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H3-Task 3（P0-3）：fetch_page 端到端硬超时与结构化诊断

**Files:**

- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/core/src/tools/executor.ts`（仅当需要把结构化超时诊断安全传回时）
- Modify: `packages/tools-webfetch/test/client.test.ts`、`tools.test.ts`

**Interfaces:**

- Consumes: Task 9 的 Run 墙钟预算、Task 15 的 `maxFetchTimeoutMs`/`maxToolTimeoutMs`、现有 `WebFetchError` 和 `WebFetchDiagnostics`。
- Produces: `WebFetchClient.fetchPage({ timeoutMs })` 必须在 profile timeout 附近可靠结束并抛出结构化 `WebFetchError('timeout')`；`failureKind: 'transient'`、`retryable: true`、`actionHint` 和 timings 必须保留，不能落到 ToolExecutor 的泛化 `tool timed out`。
- Produces: 超时后必须取消 in-flight request/body、关闭 dispatcher，且不留下悬挂 Promise 或未释放连接；`fetch_page` 的 `ToolResult` 在 `maxFetchTimeoutMs` 之后、`maxToolTimeoutMs` 之前返回。
- Constraint: 不通过直接放宽 ToolExecutor 上限掩盖问题；不把超时改写为确定性失败；不重试同一 Run 内已去重的 URL。

- [x] **Step 1: 写失败的悬挂 fetch/body 与结构化超时测试**

在 `client.test.ts` 和 `tools.test.ts` 使用不响应、挂起 body、慢 dispatcher 的 fake fetch：

```ts
const client = new WebFetchClient({ fetchImpl, resolveHostname: publicDns })
await expect(
  client.fetchPage({ url: 'https://example.com/slow', timeoutMs: 20 }),
).rejects.toMatchObject({
  code: 'timeout',
  diagnostics: {
    status: 'timeout',
    failureKind: 'transient',
    retryable: true,
    actionHint: expect.any(String),
  },
})
```

同时覆盖：`fetch_page` 在 balanced profile 下返回结构化 timeout，而不是 `tool timed out after 9000ms`；超时后 fetch/dispatcher 已结束；不得把超时当成 `response-too-large` 或 deterministic failure。

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现端到端硬截止时间和资源释放**

在 `client.ts` 以 profile timeout 为绝对截止时间，覆盖 DNS、请求、响应体读取和 dispatcher 关闭；在 `tools.ts` 保留结构化 `WebFetchError` 诊断，必要时避免 ToolExecutor 提前以泛化超时覆盖它。不要改变安全校验、redirect budget 或现有错误分类。

- [x] **Step 3: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H3-Task 4（P0-4）：工具 schema 固定成本与提取预算校准

**Files:**

- Modify: `packages/core/src/context/tool-profile-budget.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-websearch/src/tool.ts`（仅当搜索工具描述需要压缩时）
- Modify: `packages/core/test/tool-profile-budget.test.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`、`packages/tools-websearch/test/websearch.test.ts`

**Interfaces:**

- Produces: `ToolProfileBudget` 增加 `maxExtractBytes`；初始值固定为 `balanced: 4,096`、`high-recall: 8,192`，无 profile 的直接调用保持兼容默认 `8,192`。`extract_content` 的默认输出预算使用 `maxExtractBytes`，仍受显式 `maxBytes` 约束；`fetch_page` 继续使用 `maxFetchTextBytes`。
- Produces: 压缩 `extract_content` 的参数 description，使序列化后的完整 tool definition 目标不超过 `1,800` 字节（当前实测约 `2,154` 字节）；不删除参数或改变语义。
- Produces: H3 之后的 v1/v2 汇总必须记录每次 Provider 请求的 `toolSchema` 字节；Runner 侧通过 `CRAWLER_AGENT_TOOL_NAMES=websearch,fetch_page,extract_content` 移除未使用工具，且 baseline/optimized 两侧配置完全一致。Runner 配置属于 harness-bench 分支，不在主 H3 产品提交中修改。
- Constraint: 不允许通过缩减必要参数能力来“省 schema”；不得把工具白名单写进产品核心逻辑或 Bench 分支判断。

- [x] **Step 1: 写失败的 profile 预算与 schema 大小测试**

在 `tool-profile-budget.test.ts` 和 `tools.test.ts` 断言：

```ts
expect(resolveToolProfileBudget('balanced').maxExtractBytes).toBe(4_096)
expect(resolveToolProfileBudget('high-recall').maxExtractBytes).toBe(8_192)
const tool = createExtractContentTool()
expect(
  Buffer.byteLength(
    JSON.stringify({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
    }),
  ),
).toBeLessThanOrEqual(1_800)
```

同时覆盖 `extract_content` 的 `maxBytes` 上限、balanced/high-recall 差异、未提供 profile 的兼容默认值，以及工具 allowlist 配置的现有测试。

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-websearch/test/websearch.test.ts`
Expected: FAIL（schema 超限或 `maxExtractBytes` 未定义）。

- [x] **Step 2: 收紧提取预算并压缩工具描述**

增加 `maxExtractBytes`、接入 `extract_content` 默认预算；压缩 `extract_content` 参数描述，保持字段名、语义和默认值不变；在 H1 trace/本地 v1 汇总中保留 `toolSchema` 字节测量，不把 schema 压缩做成 Bench 特判。

- [x] **Step 3: 运行目标测试、类型检查和 H3 阶段检查点**

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-websearch/test/websearch.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-webfetch -w @crawler-agent/tools-websearch`
Expected: PASS。

Run: `npm run check`
Expected: PASS。记录 H3 目标测试数、schema 字节数和未执行的真实模型对照；不自行 commit/push/merge。

> H3 执行顺序：H3-Task 1 → H3-Task 2 → H3-Task 3 → H3-Task 4。H3-Task 1/2 共享 `range-extraction.ts`/`tools.ts`，不得并行；H3 完成后先用 `phase-h-v1` 重跑验证，再按用户确认运行 `phase-h-v2`；H3 不修改 benchmark 数据、不把单次题目结果写进产品逻辑。

### H3-Task 5（P0-5）：瞬时 fetch 失败的 claim 回收与有界重试

**Files:**

- Modify: `packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts`
- Modify: `packages/core/test/tools.test.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- Produces: `ToolRunState.releaseFetchClaim(url: string): boolean`。按 `canonicalizeToolUrl` 删除本次 Run 的
  URL 占位；返回值表示是否确实删除了占位。**不减少** `usage.fetches`，因此重试仍受 Run 的
  `maxFetches`/`maxWallTimeMs` 和 Agent 步数上限约束。
- Consumes: `classifyWebFetchFailure(...).retryable`。`fetch_page` 只在 `retryable === true` 的
  `WebFetchError` 路径调用 `releaseFetchClaim`；deterministic failure 保持原有 remembered-failure 语义。
- Constraint: 不回收成功 fetch、不绕过 `maxFetches`/`maxWallTimeMs`，不把 deterministic failure 变成可重试。

- [x] **Step 1: 写失败的 claim 回收与重试测试**

在 `packages/core/test/tools.test.ts` 写：

```ts
const runState = createToolRunState(resolveRunBudget('balanced'))
expect(runState.claimFetch('https://example.com/a')).toMatchObject({ status: 'allowed' })
expect(runState.releaseFetchClaim('https://example.com/a')).toBe(true)
expect(runState.claimFetch('https://example.com/a')).toMatchObject({ status: 'allowed' })
expect(runState.usage.fetches).toBe(2)
```

同时验证未释放时第二次 `claimFetch` 仍返回 `duplicate`；在 `tools.test.ts` 用 fake `WebFetchClient`
第一次抛 `WebFetchError('timeout')`、第二次成功，同一 `runState` 下连续调用 `fetch_page` 应调用两次 client
并最终成功；确定性 `unsupported-content-type` 第二次仍走 remembered failure，不再调用 client。

Run: `npx vitest run packages/core/test/tools.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现 claim 回收和 transient retry 接线**

在 `createToolRunState` 增加 `releaseFetchClaim`，在 `fetch_page` 捕获 retryable `WebFetchError` 后释放占位，
再返回原结构化失败；不改变确定性失败记忆和现有日志/trace 字段。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/core/test/tools.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-webfetch`
Expected: PASS。

### H3-Task 6（P0-6）：Provider 可见安全响应元数据

**Files:**

- Modify: `packages/tools-webfetch/src/types.ts`、`client.ts`、`page-snapshot.ts`、`tools.ts`、`index.ts`
- Modify: `packages/tools-webfetch/test/client.test.ts`、`large-page.test.ts`、`tools.test.ts`

**Interfaces:**

- Produces: `WebFetchRedirectHop { readonly status: number; readonly location: string }` 和
  `WebFetchResponseMetadata { contentType?: string; contentLanguage?: string; etag?: string;
lastModified?: string; vary?: readonly string[]; canonical?: string }`。
- Produces: `FetchedPage` / `PageSnapshot` 保留 `redirectHops` 和 `responseMetadata`；
  `fetch_page` Provider 可见 JSON 增加一个紧凑的 `responseMeta` 对象（仅含实际存在字段和 redirects），
  完整对象同时保留在 `ToolResult.diagnostics`。
- Constraint: 只白名单响应头（`content-type`、`content-language`、`etag`、`last-modified`、`vary`、
  `location`）和 HTML canonical；绝不输出 set-cookie、authorization、任意请求/响应头或完整 diagnostics；
  redirects 数量沿用 `maxRedirects` 上限。

- [x] **Step 1: 写失败的响应元数据测试**

在 `client.test.ts` 构造 301→200 响应，设置
`content-language: zh-CN`、`etag: "v1"`、`last-modified: ...`、`vary: Accept-Language`、HTML
`<link rel="canonical" href="https://example.com/final">`，并加 `set-cookie: secret=1`；断言
`page.redirectHops` 包含 `{ status: 301, location: ... }`，`page.responseMetadata` 包含上述字段，
且 JSON 序列化中不含 `set-cookie`/`secret`。

在 `tools.test.ts` 断言 `fetch_page` Provider 可见内容有 `responseMeta`，但不含
diagnostics/timings/recall/set-cookie；`result.diagnostics.responseMetadata` 保留安全元数据。

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现白名单采集和紧凑投影**

在 `WebFetchClient` 的 redirect 循环记录 hop 状态码/绝对 Location；在最终响应提取安全 header；
用 `extractMetadata` 读取 HTML canonical。通过 `PageSnapshot` 传递到 `fetch_page`，只在内容中输出紧凑
`responseMeta`，在 diagnostics 保留同一安全元数据。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H3-Task 7（P0-7）：HTML 内嵌 JSON-LD / `__NEXT_DATA__` 定向提取

**Files:**

- Create: `packages/tools-webfetch/src/embedded-json.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`、`range-extraction.ts`、`types.ts`、`index.ts`
- Modify: `packages/tools-webfetch/test/large-page.test.ts`、`range-extraction.test.ts`、`tools.test.ts`

**Interfaces:**

- Produces: `extractEmbeddedJsonBlocks(html: string, kind: 'json-ld' | 'next-data'): readonly unknown[]`；
  对 `json-ld` 匹配 `script[type="application/ld+json"]`，对 `next-data` 匹配
  `script#__NEXT_DATA__`/`application/json`；只 `JSON.parse`，不执行脚本，非法块返回结构化失败。
- Produces: `extract_content` 新增单一参数 `embeddedJson?: 'json-ld' | 'next-data'`；复用现有
  `jsonPath`、`fields`、`itemStart`、`itemEnd`、`maxBytes`，不重新下载 snapshot；多个 block 时以数组返回
  并在 diagnostics 记录 `blockCount`；无匹配/解析失败返回 `embedded-json-not-found` 或
  `invalid-embedded-json` 的结构化错误。
- Constraint: 输出仍受 `maxBytes` 和 JSON 投影/分页预算限制；新增参数后重新测量工具定义字节数，
  保持目标 ≤1,800 字节或记录并解释必要的固定成本增长。

- [x] **Step 1: 写失败的 JSON-LD 与 `__NEXT_DATA__` 测试**

在 `large-page.test.ts` 使用含 JSON-LD 的 HTML fixture（含 `@type`、`name`、`author.name`、
`genre`），调用：

```ts
const result = await executor.execute({
  id: 'extract-json-ld',
  name: 'extract_content',
  arguments: {
    snapshotId: payload.snapshotId,
    embeddedJson: 'json-ld',
    jsonPath: '$.author.name',
  },
})
expect(JSON.parse(result.result.content)).toMatchObject({ matched: true, text: 'NHS website' })
expect(fetchImpl).toHaveBeenCalledTimes(1)
```

同时覆盖 `__NEXT_DATA__`、多个 script block、缺字段、非法 JSON、`fields` 投影与 `maxBytes`。

Run: `npx vitest run packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现内嵌 JSON 提取和路由**

新增 `embedded-json.ts`；在 `createExtractContentTool` 将 `embeddedJson` 路由到解析后的 JSON 块，复用
`extractStructuredRangeWithinBudget` 的 JSON 路径/投影/分页/信封预算逻辑；保留 HTML 快照读取和结构化错误。

- [x] **Step 3: 运行目标测试、schema 大小检查和类型检查**

Run: `npx vitest run packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H3-Task 8（P1-8）：snapshot find/outline 与 extract 查询去重

**Files:**

- Modify: `packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts`
- Modify: `packages/core/test/tools.test.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`、`range-extraction.ts`
- Modify: `packages/tools-webfetch/test/large-page.test.ts`、`tools.test.ts`

**Interfaces:**

- Produces: `extract_content` 新增 `find?: string` 和 `maxMatches?: number`（默认 5、上限 10）；
  对已有 snapshot 的可见文本/HTML heading 进行归一化查找，返回最多 `maxMatches` 个紧凑匹配对象
  `{ preview, range?, recoveryRef, heading? }`，受 `maxBytes` 限制且不发起网络请求。
- Produces: `ToolRunState.claimExtract(queryKey: string): ToolRunClaim`，按 exact key 阻止同一 Run 内重复的
  snapshot 提取；重复调用返回轻量 duplicate 结果，不重复向 Provider 注入相同内容。
- Constraint: 不把 raw HTML、完整页面或大量 match 注入上下文；`find` 结果必须保留稳定 recoveryRef；
  查询去重不得改变成功提取结果的内容或来源语义。

- [x] **Step 1: 写失败的 find/outline 与去重测试**

在 `large-page.test.ts` 写对存在 heading 的关键词查询，断言 `find` 返回最多 5 个短匹配、每个带
`recoveryRef`、不增加抓取次数；对重复的 `snapshotId + find` 第二次返回 duplicate/skipped 结果。
在 `core/test/tools.test.ts` 断言相同 `claimExtract` key 第二次为 `duplicate`、不同 key 为 `allowed`。

Run: `npx vitest run packages/core/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现 find/outline、查询签名和去重接线**

在 `createToolRunState` 增加有界 `claimExtract`；在 `extract_content` 进入重提取前构造稳定 query key，
重复时返回 `createDuplicateToolResult`；实现 snapshot 内归一化 `find` 的紧凑匹配结果，不重新抓取。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/core/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/range-extraction.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-webfetch`
Expected: PASS。

### H3-Task 9（P1-9）：预算/步数耗尽前的压缩最终综合

**Files:**

- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/test/agent-control.test.ts`、`agent-loop.test.ts`
- Modify: `packages/core/src/llm.ts`（仅在需要时补充最终综合消息构造契约）

**Interfaces:**

- Produces: 当 Agent 即将达到 `maxSteps`、或上下文/检索预算耗尽且已有可用证据时，在返回
  `max-steps-reached`/HTTP 400 之前执行一次 tool-free finalization；finalization 使用压缩证据摘要
  （问题、最近可用答案、来源 URL、artifact/segment 引用、未决不确定性），不把历史完整工具结果重新发送。
- Produces: finalization 最多尝试一次；若 Provider 拒绝超大请求，使用更短的同一证据摘要重试一次；
  成功后返回 `completed` 且保留 `partial`/`evidence` 语义，失败则保留原因和已有 evidence，不伪造答案。
- Constraint: 不隐藏预算耗尽，不把失败伪装成 completed；不修改工具执行或搜索重试策略；最终综合请求
  不携带 tools，不输出隐藏思维链。

- [x] **Step 1: 写失败的 max-steps/上下文耗尽 finalization 测试**

在 `agent-control.test.ts` / `agent-loop.test.ts` 使用 fake provider：模拟即将达到 `maxSteps` 仍有
可用来源，断言发起一次无 tools 的最终综合请求，且完成状态不再只是 `max-steps-reached`；模拟上下文耗尽后
provider 首次因请求过大报错、二次成功，断言最终请求消息显著缩小且保留 evidence/partial；断言不会重复
finalization 或编造答案。

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/agent-loop.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现压缩最终综合和触发条件**

在 AgentLoop 的 max-steps 分支前增加一次性 finalization 触发；实现有界证据摘要构造函数，复用现有
`FINALIZATION_INSTRUCTION`、provider 重试和 budgetExhaustion/evidence 结果字段；避免将完整历史工具
内容再次送入 Provider。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/agent-loop.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core`
Expected: PASS。

> H3 扩展执行顺序（2026-12-22）：H3-Task 5 → H3-Task 6 → H3-Task 7 → H3-Task 8 → H3-Task 9。
> 这些任务仍是通用产品能力，不写题目/测试集特判；验证对比需固定模型采样参数或重复运行，避免把模型随机波动
> 当作优化收益。H3-Task 5–9 完成后先运行目标测试、类型检查和全量 `npm run check`，再按用户确认重跑本地
> 对照；测试运行记录写入 `benchmarks/docs/`，不写入主线开发日志。

## H4：检索主链路与默认路径（进行中）

> H4 只做“默认路径能不能稳定搜到、抓到、作答”的 P0。H4 不改变 H3 的 snapshot/extract 语义，
> 不重写 Core 的可观测性、Session、RunStore 或 TaskScheduler。
> 2026-12-28 复核：先完成 Task 7–10，再用固定采样参数、重复运行和统一的 Runner/TUI 装配执行
> Task 6 的最终对照；不再另起子阶段编号。

### H4-Task 1：建立默认路径失败分类基线

**Files:**

- Modify: `benchmarks/local-bench/evaluate.ts`、`benchmarks/local-bench/evaluate.test.ts`
- Modify: `benchmarks/local-bench/run-local.ts`、`benchmarks/local-bench/run-local.test.ts`

**Interfaces:**

- Produces: `BenchFailureCategory = 'ok' | 'tool-timeout' | 'max-steps' | 'execution-error' | 'output-error' | 'answer-mismatch' | 'format-error'`
- Produces: `classifyBenchFailure(result: RunCaseResult): BenchFailureCategory`
- Produces: `BenchRunSummary.failureCategories: Readonly<Record<BenchFailureCategory, number>>`
- Produces: `RunCaseResult.searchToolCalls?: number`、`RunCaseResult.searchNonEmpty?: boolean`；`BenchRunSummary.searchToolCalls: number`、`searchNonEmptyCases: number`（从 `websearch` tool diagnostics/recall 提取，不混入机械失败分类）

- [ ] **Step 1: 写失败分类测试**

在 `evaluate.test.ts` 覆盖以下断言：

- `completed` 且 `mechanical.mechanicalPass === true` → `ok`；
- `max-steps-reached` → `max-steps`；
- `failed` 且 `error` 包含 timeout → `tool-timeout`，其他 failed → `execution-error`；
- `completed` 且 `mechanical.missingGroups` 非空 → `answer-mismatch`；
- `completed` 且 `mechanical.violations` 非空 → `format-error`；
- `output_error` → `output-error`，`cancelled` → `execution-error`，不伪装成成功；
- 搜索非空率不属于 result-level 失败分类，后续由搜索 diagnostics/独立统计字段记录。

在 `run-local.test.ts` 断言 summary 的 `failureCategories` 与结果逐题聚合一致；并断言 `websearch` 的 diagnostics/recall `retainedCount > 0` 时 `searchNonEmpty` 为 true，空结果或无搜索调用时正确统计 `searchToolCalls`/`searchNonEmptyCases`。

Run: `npx vitest run benchmarks/local-bench/evaluate.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现分类和汇总**

在 `evaluate.ts` 新增纯函数 `classifyBenchFailure`，在 `summarizeRunResults` 聚合固定七类计数；
在 `run-local.ts` 将 summary 写入现有 JSON 输出，保持 `resultsPath`/`summaryPath` 和脱敏逻辑不变。
不新增题目、不修改 gold、不改变评分器规则。

- [ ] **Step 3: 验证并记录默认路径基线**

Run: `npx vitest run benchmarks/local-bench/evaluate.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-websearch -w @crawler-agent/tools-webfetch -w @crawler-agent/tui-core`
Expected: PASS。

使用现有本地题集和当前默认配置记录一版基线：答案正确率、搜索非空率、工具失败/超时、max-steps、
平均步数、p95 时延、Tokens、各失败分类。基线记录写入 `benchmarks/docs/` 的本地测试记录，不写入
主线开发日志；不把单轮结果写成产品特判。

### H4-Task 2：搜索客户端 HTTP 契约、博查与 Tavily 增强

**Files:**

- Create: `packages/tools-websearch/src/request.ts`
- Create: `packages/tools-websearch/src/bocha.ts`、`packages/tools-websearch/test/bocha.test.ts`
- Modify: `packages/tools-websearch/src/types.ts`、`tavily.ts`、`duckduckgo.ts`、`index.ts`
- Modify: `packages/tools-websearch/test/websearch.test.ts`

**Interfaces:**

- Produces: `WebSearchInput.signal?: AbortSignal`、`topic?: 'general' | 'news'`、`timeRange?: 'day' | 'week' | 'month' | 'year'`、`searchDepth?: 'basic' | 'advanced'`
- Produces: `BochaClientOptions { apiKey: string; baseUrl?: string; timeoutMs?: number; fetchImpl?: typeof fetch }`
- Produces: `BochaClient implements WebSearchClient`
- Produces: `requestSearchJson<T>(input: { url: URL | string; init: RequestInit; timeoutMs: number; signal?: AbortSignal; fetchImpl?: typeof fetch; maxAttempts?: number }): Promise<T>`：组合外部 `AbortSignal` 和 timeout，读取 JSON，对 408/429/5xx/临时网络错误做有界重试；400/401/403 和已取消请求不重试。

- [ ] **Step 1: 写请求契约和适配器测试**

在 `bocha.test.ts` 用 fake `fetch` 断言：

- 请求为 `POST`，携带 Bearer Key、`summary: true`、`count`、`page: 1`；
- 把 `data.webPages.value` 映射为 `title`/`url`/`snippet`（优先 `summary`，回退 `snippet`）；
- 429/5xx 最多重试一次，400/401/403 不重试；
- `AbortSignal` 触发时不再重试，且 fetch 收到 abort signal。

在 `websearch.test.ts` 断言：

- `TavilyClient` 仅在字段存在时发送 `search_depth`/`topic`/`time_range`，不默认发送 `include_answer`；
- `DuckDuckGoClient` 仍走现有 Instant Answer 映射，但尊重 `signal` 和 timeout；
- 所有客户端保留原 query、provider、结果顺序和脱敏边界。

Run: `npx vitest run packages/tools-websearch/test/bocha.test.ts packages/tools-websearch/test/websearch.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现共享请求层和适配器**

在 `request.ts` 实现 `requestSearchJson<T>`：创建 `AbortController`，把 timeout 和外部
`signal` 合并，定时器触发时 abort 请求；仅对明确的临时错误做一次有界重试，并清理监听器/定时器。

在 `bocha.ts` 实现 `BochaClient`，默认 endpoint 和字段映射以申请 Key 时确认的官方契约为准，
代码允许通过 `baseUrl` 注入测试地址；不得打印或保留 Key。`tavily.ts` 增加上述可选参数透传；
`duckduckgo.ts` 保持 Instant Answer 语义，但改为尊重传入 `signal`。

- [ ] **Step 3: 运行目标测试、类型检查和 Abort 边界测试**

Run: `npx vitest run packages/tools-websearch/test/bocha.test.ts packages/tools-websearch/test/websearch.test.ts packages/tools-websearch/test/multi.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-websearch`
Expected: PASS。

### H4-Task 3：Fallback 编排与 TUI 默认搜索链

**Files:**

- Modify: `packages/tools-websearch/src/multi.ts`、`packages/tools-websearch/src/index.ts`
- Create: `apps/tui/src/search-client.ts`、`apps/tui/test/search-client.test.ts`
- Modify: `apps/tui/src/index.ts`、`README.md`、`.env.example`
- Modify: `packages/tools-websearch/test/multi.test.ts`

**Interfaces:**

- Produces: `MultiWebSearchClientOptions.mode?: 'fanout' | 'fallback'`（默认 `fanout` 保持旧调用兼容）
- Produces: `createTuiSearchClient(env?: NodeJS.ProcessEnv): WebSearchClient`
- 默认链：配置了 `BOCHA_API_KEY`/`TAVILY_API_KEY` 时只使用真实后端；两者都存在时顺序为 `bocha → tavily`，失败/空结果才继续；没有真实 Key 时只返回 DuckDuckGo demo 客户端。

- [ ] **Step 1: 写 fallback 和装配测试**

在 `multi.test.ts` 覆盖：

- `mode: 'fallback'` 时主后端非空后不再调用后续后端，后续后端诊断状态为 skipped；
- 主后端空结果/超时/失败时继续下一个后端；
- 所有后端都失败时保留结构化 failures/diagnostics，不无限循环；
- `mode: 'fanout'` 保持现有融合行为不变。

在 `search-client.test.ts` 覆盖：

- 无 Key → 仅 DuckDuckGo；
- 仅 `TAVILY_API_KEY` → Tavily，不含 DuckDuckGo；
- 同时有 `BOCHA_API_KEY`/`TAVILY_API_KEY` → fallback 顺序为博查、Tavily；
- Key 不出现在可序列化的输出或错误文本中。

Run: `npx vitest run packages/tools-websearch/test/multi.test.ts apps/tui/test/search-client.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现 fallback mode 和 TUI 装配**

在 `multi.ts` 中新增 fallback 执行路径：按配置顺序检测结果，首个非空真实结果获胜；
保留 `WebSearchDiagnostics`、`backendAttemptId`、健康状态、失败原因和 skipped 记录。
在 `apps/tui/src/search-client.ts` 封装 `createTuiSearchClient(env)`，把搜索供应商选择从
`apps/tui/src/index.ts` 中移出，便于测试和 Runner 复用；不操作 UI 输出。

DuckDuckGo 只在没有 `BOCHA_API_KEY`/`TAVILY_API_KEY` 时接入，不能与真实后端做弱结果 interleave。
同步更新 `README.md`/`.env.example` 的 Key 说明；不得写入真实 Key。

- [ ] **Step 3: 验证 fallback、Key 边界和类型检查**

Run: `npx vitest run packages/tools-websearch/test/multi.test.ts apps/tui/test/search-client.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-websearch -w @crawler-agent/tui`
Expected: PASS。

### H4-Task 4：统一超时链与默认运行预算

**Files:**

- Modify: `packages/core/src/context/tool-profile-budget.ts`、`packages/core/test/tool-profile-budget.test.ts`
- Modify: `packages/tui-core/src/harness.ts`、`packages/tui-core/test/harness-controls.test.ts`
- Modify: `packages/tools-websearch/src/multi.ts`、`packages/tools-websearch/src/tool.ts`、`packages/tools-websearch/test/multi.test.ts`、`websearch.test.ts`
- Modify: `packages/tools-webfetch/src/client.ts`、`packages/tools-webfetch/test/client.test.ts`

**Interfaces:**

- Produces: `createMiniHarness` 默认 `maxSteps: 12`，`toolTimeoutMs: 30_000`；仍允许调用方显式覆盖。
- Produces: profile 超时：`DEFAULT`/`balanced` 搜索和抓取 15,000ms、工具 30,000ms；`high-recall` 搜索和抓取 20,000ms、工具 30,000ms。
- Produces: `websearch` 默认 `maxResults: 8`（上限 10）；`WebFetchClient` 默认超时 15,000ms；`MultiWebSearchClient` 单后端超时默认 15,000ms。
- Constraint: 直接调用 `createToolExecutor`/`createToolRuntime` 的默认 5,000ms 保持兼容；MiniHarness/TUI 必须显式传 30,000ms，不能让 runtime 的旧默认值暗杀 profile 超时。

- [ ] **Step 1: 写超时链和默认值测试**

在 `tool-profile-budget.test.ts` 断言新的默认/balanced/high-recall 超时值，并断言非超时载荷预算不变。
在 `harness-controls.test.ts` 用捕获 `context.timeoutMs` 的工具断言默认 30,000ms、显式覆盖生效、
默认 maxSteps 为 12。
在 `websearch.test.ts` 断言默认 maxResults 为 8 且上限仍为 10；在 `multi.test.ts` 断言单后端默认
超时和 AbortSignal 透传；在 `client.test.ts` 断言 WebFetch 默认超时更新。

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/tui-core/test/harness-controls.test.ts packages/tools-websearch/test/websearch.test.ts packages/tools-websearch/test/multi.test.ts packages/tools-webfetch/test/client.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现超时和默认预算调整**

把 MiniHarness 的 `createToolRuntime` 调用改为 `options.toolTimeoutMs ?? 30_000`，默认 `maxSteps` 改为 12；
调整 profile 超时和 WebFetchClient 默认值；提高搜索默认结果数但保留显式参数和 1–10 限制。
确认 `runState.remainingWallTimeMs()` 仍能进一步收紧，且不会出现“客户端 15s、ToolRuntime 5s”的隐性截断。

- [ ] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/tui-core/test/harness-controls.test.ts packages/tools-websearch/test/websearch.test.ts packages/tools-websearch/test/multi.test.ts packages/tools-webfetch/test/client.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tui-core -w @crawler-agent/tools-websearch -w @crawler-agent/tools-webfetch`
Expected: PASS。

### H4-Task 5：检索专用提示词与 TUI 默认装配

**Files:**

- Create: `packages/tui-core/src/retrieval-prompt.ts`
- Modify: `packages/tui-core/src/index.ts`、`packages/tui-core/src/harness.ts`
- Modify: `apps/tui/src/harness.ts`、`apps/tui/test/harness.test.ts`
- Modify: `packages/tui-core/test/harness.test.ts`

**Interfaces:**

- Produces: `RETRIEVAL_SYSTEM_PROMPT` 常量，仅包含通用检索纪律，不含题目/数据集/答案规则。
- `createTuiHarness` 默认把 `RETRIEVAL_SYSTEM_PROMPT` 传给 `createMiniHarness`；非 TUI 的 `createMiniHarness` 仍保留 `DEFAULT_SYSTEM_PROMPT` 兼容行为。

提示词必须覆盖：只依据工具证据、摘要只作线索、关键数字/日期/引文需打开原文核对、第一句给结论、
遵守题目格式/单位和语言、不得编造 URL/数字/引用、证据不足时说明不确定性、不要重复相同 query/URL、
在预算内收敛。

- [ ] **Step 1: 写提示词和装配测试**

在 `apps/tui/test/harness.test.ts` 用一个记录请求的 Provider 断言 TUI 首次请求的 system message 包含
`RETRIEVAL_SYSTEM_PROMPT` 的关键约束；在 `packages/tui-core/test/harness.test.ts` 断言普通
`createMiniHarness` 不传 prompt 时仍使用 `DEFAULT_SYSTEM_PROMPT`。

Run: `npx vitest run apps/tui/test/harness.test.ts packages/tui-core/test/harness.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现提示词模块并接线**

在 `retrieval-prompt.ts` 导出 `RETRIEVAL_SYSTEM_PROMPT`，内容保持短而通用，不硬编码题型；
在 `apps/tui/src/harness.ts` 通过 `systemPrompt` 注入。不得修改 TUI 页面、布局或渲染逻辑。

- [ ] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run apps/tui/test/harness.test.ts packages/tui-core/test/harness.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tui-core -w @crawler-agent/tui`
Expected: PASS。

### H4-Task 7：固定采样参数与可重复评测基线

**Files:**

- Modify: `packages/llm/src/deepseek-provider.ts`、`packages/llm/test/providers.test.ts`
- Modify: `apps/runner/src/command.ts`、`apps/runner/test/command.test.ts`
- Modify: `benchmarks/local-bench/run-local.ts`、`benchmarks/local-bench/run-local.test.ts`

**Interfaces:**

- `DeepSeekProviderOptions` 增加可选 `temperature?: number`、`topP?: number`、`seed?: number`；只有显式提供时才写入 request body，默认请求行为保持不变；
- Runner 从 `CRAWLER_AGENT_TEMPERATURE`、`CRAWLER_AGENT_TOP_P`、`CRAWLER_AGENT_SEED` 读取可选采样参数；非法值在发起 Provider 请求前返回明确错误；
- `LocalBenchSummary.sampling` 记录实际 `model` 和显式采样参数；评测报告同时保留 `gitCommit`/`gitDirtyFiles`；
- 固定参数下的 H3 基线必须先重复 2 轮记录；同一代码两轮机械通过差异目标 ≤ 2/30，总 Token 差异目标 ≤ 5%，否则先调查非确定性来源，不做收益结论。

- [x] **Step 1: 写采样参数与 summary 测试**

在 `providers.test.ts` 断言默认 request body 不包含 temperature/topP/seed；显式提供时按原名发送。在
`run-local.test.ts` 断言 summary 记录 model 与实际采样参数，Runner command 测试断言 Provider 收到环境变量值。

Run: `npx vitest run packages/llm/test/providers.test.ts apps/runner/test/command.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现采样参数解析和 summary**

在 Runner 构造 `DeepSeekProvider` 时传入可选采样参数；在 local-bench 的 child env 和 summary 中记录实际参数。
若真实 Provider 不接受某一可选参数，必须明确报告不支持，不能静默忽略后仍宣称该参数生效。

- [ ] **Step 3: 运行目标测试并建立固定采样基线**

Run: `npx vitest run packages/llm/test/providers.test.ts apps/runner/test/command.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/llm`
Expected: PASS。

使用同一代码、同一网络、`CRAWLER_AGENT_TEMPERATURE=0` 连续跑两轮 H3/当前基线，将参数、两轮结果和差异写入
`benchmarks/docs/local-dataset-runs.md`。后续 H4 对照都必须复用这组参数。

> 2026-12-29 状态：目标测试与类型检查已通过；固定采样两轮基线尚未执行，因此 Task 7 尚未收口。

### H4-Task 8：Runner/TUI 默认检索装配、提示词和预算透传统一

**Files:**

- Create: `packages/tui-core/src/search-client.ts`
- Create: `packages/tui-core/test/search-client.test.ts`
- Modify: `packages/tui-core/src/index.ts`、`apps/tui/src/search-client.ts`、`apps/runner/src/search.ts`
- Modify: `apps/runner/src/command.ts`、`apps/runner/src/harness.ts`
- Modify: `apps/tui/test/search-client.test.ts`、`apps/runner/test/search.test.ts`、`apps/runner/test/harness.test.ts`
- Modify: `benchmarks/local-bench/run-local.test.ts`

**Interfaces:**

- 新增 `createEnvSearchClient(env: NodeJS.ProcessEnv = process.env, options?: EnvSearchClientOptions): WebSearchClient`，放在共享装配层 `packages/tui-core`；TUI 和 Runner 都复用，不在 Core 中出现供应商分支；
- 选择规则：同时有 `BOCHA_API_KEY`/`TAVILY_API_KEY` 时顺序为 `bocha → tavily`，只用一个真实 Key 时只用该后端，无真实 Key 时显式使用 DuckDuckGo demo；有真实 Key 时不混入 DuckDuckGo；
- Runner 默认不再维护独立的 Tavily → Bing RSS → DuckDuckGo 搜索链；`FallbackWebSearchClient` 如无其它消费者则删除或只作为测试辅助；
- `MultiWebSearchClient.resolveBackendTimeout` 保留 `min(input, backend)` 语义；显式 `backend.timeoutMs` 仍是单后端上限。修复 Runner/共享工厂中硬编码的 5s 后端上限，使 balanced 15s、high-recall 20s 的输入超时能真正到达后端；
- Runner 读取 `CRAWLER_AGENT_BUDGET_PROFILE`（`balanced`/`high-recall`，默认 `balanced`），将它传入 `harness.run`；可选读取 `CRAWLER_AGENT_MAX_STEPS`/`CRAWLER_AGENT_TOOL_TIMEOUT_MS`，非法值明确失败；
- Runner 系统提示词复用 `RETRIEVAL_SYSTEM_PROMPT` 的检索纪律，再叠加 Runner 输出协议边界；Runner trace 记录实际使用的 system prompt；
- `local-bench` 结果中的 `budgetProfile` 必须与实际 trace 的 `budget.profile` 一致；如果 `--profile` 与 trace 不一致，测试或运行必须失败，不能静默记录成另一档位。

- [x] **Step 1: 写共享装配、profile 和超时测试**

在 `search-client.test.ts` / `apps/runner/test/search.test.ts` 覆盖：

- 两个 Key 时 Bocha 优先、失败后 Tavily；
- 单 Key 时只用真实后端，无 Key 时 DDG demo；
- 工具传入 `timeoutMs=15_000` 时，底层搜索请求不会在 5s 被 Runner 配置截断；
- 显式 backend timeout 仍按 `min(input, backend)` 生效，不被错误地改成 input 优先。

在 `apps/runner/test/harness.test.ts` / `run-local.test.ts` 覆盖：

- `CRAWLER_AGENT_BUDGET_PROFILE=high-recall` 时 trace 的 `budget.profile` 为 `high-recall`，`maxSearches` 上限为 16；
- Runner 首次 system message 包含检索提示词的关键约束；
- `--profile high-recall` 的 local-bench summary/result 与 trace 一致。

Run: `npx vitest run packages/tui-core/test/search-client.test.ts apps/tui/test/search-client.test.ts apps/runner/test/search.test.ts apps/runner/test/harness.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: FAIL。

- [x] **Step 2: 统一装配并验证**

让 TUI 和 Runner 都调用 `createEnvSearchClient`；移除 Runner 默认搜索链和固定 5s 配置；读取并传递
`CRAWLER_AGENT_BUDGET_PROFILE`；复用 `RETRIEVAL_SYSTEM_PROMPT`；更新 `run-local` 的实际 profile 校验。
博查没有 Key 时只保留适配器和 fake-client 测试，真实网络验证标记 pending。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/tui-core/test/search-client.test.ts apps/tui/test/search-client.test.ts apps/runner/test/search.test.ts apps/runner/test/harness.test.ts apps/runner/test/command.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tui-core -w @crawler-agent/tools-websearch`
Expected: PASS。

### H4-Task 9：extract_content 调用预算、失败恢复与索引复用

**Files:**

- Modify: `packages/core/src/context/tool-profile-budget.ts`
- Modify: `packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/core/test/tool-profile-budget.test.ts`、`packages/core/test/tools.test.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`、`packages/tools-webfetch/test/large-page.test.ts`

**Interfaces:**

- `ToolProfileBudget` 增加 `maxExtractCalls` 和 `maxExtractCallsPerSnapshot`：默认/balanced 初始值 8/3，
  high-recall 12/4；现有非 extract 预算字段不变；
- `ToolRunState.claimExtractAttempt(snapshotId: string, limits: { maxCalls: number; maxCallsPerSnapshot: number }): ExtractAttemptClaim`，返回 allowed 或带 `scope: 'run' | 'snapshot'`、`limit`、`used` 的 `budget-exhausted`；
- 保留 `claimExtract(queryKey)` 的精确/近似重复 query 语义；extract attempt 预算不新增 `RunBudgetResource` 或 RunStore 持久字段，避免破坏旧记录加载；
- 超过预算时 `extract_content` 返回结构化 `isError: true`、`errorCode: 'resource-limit'`、诊断
  `reason: 'extract-budget-exhausted'`、scope、limit、used 和 actionHint；
- `keyword-no-match`、`find-no-match`、越界/非法范围返回可操作的 headings/ranges/outline 提示，大页面优先引导 outline/分段读取；
- 同一 `PageSnapshot` 的 compact search index 在多次 `extract_content find` 之间复用（使用有界/WeakMap 缓存），不按调用重复构建整页索引。

- [x] **Step 1: 写预算、恢复和索引复用测试**

在 `packages/core/test/tools.test.ts` 覆盖同 snapshot 与整 Run 的 extract 次数上限；在
`packages/tools-webfetch/test/tools.test.ts` 覆盖重复 query 仍返回 duplicate、超预算返回结构化失败、
keyword/find 未命中返回 outline/heading 提示；在 `large-page.test.ts` 覆盖同一大 snapshot 两次 find 的性能回归。

Run: `npx vitest run packages/core/test/tools.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现预算和恢复提示**

在 `ToolRunState` 增加 extract attempt 计数；在 `extract_content` 中先做 query 去重、再做 attempt 预算检查；
缓存 compact index 并按 snapshot 复用；大页面失败路径返回 outline/分段建议而不是让模型继续猜关键词。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/core/test/tools.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/large-page.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-webfetch`
Expected: PASS。

### H4-Task 10：收紧 fetch 重试与软预算收敛

**Files:**

- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`
- Modify: `packages/core/test/agent-control.test.ts`、`packages/core/test/agent-loop.test.ts`

**Interfaces:**

- 瞬态 fetch 自动重试仍最多一次，但只有第一次失败耗时 ≤ 2,000ms 且剩余 wall budget > 5,000ms 时才重试；确定性失败和 `unsafe-address` 永不重试；claim、Run 预算和 SSRF 语义不变；
- AgentLoop 在开始下一轮 Provider 请求前，若已有可用证据且 wall time 已使用到 80% 或 context 剩余不足 20%，
  复用 H3-Task 9 的无工具最终综合路径，不再开启新的研究步骤；硬取消和硬预算仍然优先；
- 确认 H2-Task 10 的工具历史投影在 Runner 路径生效；对旧的大型 extract 结果使用确定性摘要/artifact 恢复引用，
  不把完整 diagnostics 或原始大文本重新注入 Provider context；
- 参考验收目标（固定采样基线建立后按同口径重设）：总 Token ≤ 511,195、p95 Token ≤ 47,141、p95 墙钟 ≤ 17,878ms、
  最大墙钟 ≤ 45s；30 题 completed 不下降。

- [x] **Step 1: 写慢失败不重试与软预算测试**

在 `packages/tools-webfetch/test/tools.test.ts` 用可控时钟/定时器覆盖：

- 快速瞬态失败自动重试一次；
- 慢失败（超过 2s）不重试；
- 确定性失败不重试。

在 `packages/core/test/agent-control.test.ts` / `agent-loop.test.ts` 覆盖 80% 墙钟或 20% 剩余上下文时只进入一次
无工具最终综合，已有证据保留、不伪造答案。

Run: `npx vitest run packages/tools-webfetch/test/tools.test.ts packages/core/test/agent-control.test.ts packages/core/test/agent-loop.test.ts`
Expected: FAIL。

- [x] **Step 2: 实现重试上限、软收敛和历史投影检查**

在 fetch tool 中记录首次尝试耗时并限制重试条件；在 AgentLoop 中复用现有 finalization 路径并填充触发原因；
检查 Runner 的上下文投影和历史工具结果清理是否生效，必要时补接线和回归测试。

- [x] **Step 3: 运行目标测试和类型检查**

Run: `npx vitest run packages/tools-webfetch/test/tools.test.ts packages/core/test/agent-control.test.ts packages/core/test/agent-loop.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

### H4-Task 6：H4 最终对照与决策门（已暂停，等待 H5 稳定后复验）

> 2027-01-01 用户决定：H4 代码快照 `fe872cb` 先保留，H4 决策门暂不执行；H5「检索闭环与预算模型纠偏」先行。H4 不关闭，后续可在 H5 稳定后使用固定采样重新复验，届时不得把本次暂停写成通过。

**Files:**

- Modify: `benchmarks/docs/local-dataset-runs.md`（仅记录本地测试结果；不改题目和 gold）
- No product source changes required unless verification finds a defect.

**Interfaces:**

- Consumes: H4-Task 1 的 `failureCategories`、H4-Task 2–5 的默认装配与预算、H4-Task 7–10 的固定采样、Runner/TUI 统一装配和成本收敛。
- Produces: 一份同题集、同模型参数、同网络条件的 H4 baseline/optimized 对照记录。

> 2026-12-28 复核：Task 1–5 的代码能力已落地，但 Runner 评测路径尚未吃到完整装配、采样参数也未固定。
> 因此先完成 H4-Task 7–10，再重新执行本 Task 的 Step 3/4；未完成前不得按单轮结果判定 H4 收益。

- [x] **Step 1: 运行 H4 相关回归**

Run: `npx vitest run packages/tools-websearch/test packages/tui-core/test packages/core/test/tool-profile-budget.test.ts packages/core/test/tools.test.ts packages/core/test/agent-control.test.ts packages/tools-webfetch/test apps/runner/test/search.test.ts apps/runner/test/command.test.ts benchmarks/local-bench/run-local.test.ts`
Expected: PASS。

- [x] **Step 2: 运行全量产品检查**

Run: `npm run format:check && npm run typecheck && npm run build`
Expected: PASS。

Run: `npm run check`
Expected: 产品测试通过；若因独立维护的 Runner harness 既有预算用例失败，则记录为外部组件边界问题，
不得在本轮修改 Runner 或把该失败伪装成产品通过。

> 2026-12-29 状态：H4-Task 7–10 的代码实现与全仓 `npm run check`（62 个测试文件、621 个测试）已通过；
> 已复跑一次 `phase-h-v2`（结果目录 `2026-12-29-h4-v2-fixed-sampling-balanced`），但该轮未显式设置
> `CRAWLER_AGENT_TEMPERATURE=0`，不是严格固定采样基线；固定采样两轮基线、Task 6 Step 3/4 与 H4
> 决策门尚未执行；2027-01-01 用户决定暂停 H4 决策门，H5 纠偏先行，详见下方决策更新。复跑后修复 RunStore trace 对 `maxExtractBytes`、
> `maxExtractCalls` 和 `maxExtractCallsPerSnapshot` 的解析漏项。

- [ ] **Step 3: 运行默认路径对照**

在 H4-Task 7–10 完成后，用同一题集、同一模型采样参数（至少 `CRAWLER_AGENT_TEMPERATURE=0`）、同一网络条件，
分别记录固定参数下的 H3/优化前默认路径与 H4 当前默认路径，至少运行两轮并报告：

- 搜索非空率、真实后端使用比例和 fallback 次数（来自 `searchToolCalls`/`searchNonEmptyCases` 和搜索 diagnostics，不混入 result-level 失败分类）；
- 工具失败/超时率、max-steps 率、平均步数和 p95 时延；
- p95 Token、最大墙钟、`extract_content` 调用数和两轮之间的波动；
- Provider inputs/outputs/total tokens（未知 usage 保持未知）；
- 机械通过率/答案正确性、格式错误、引用不可追溯和失败分类；
- 无 Key demo 路径与有 Bocha/Tavily Key 路径的差异。

若 `BOCHA_API_KEY` 尚未到位，可以完成 fake-client 和 Tavily 路径验证，但必须明确把博查实网验证标为
pending，不能宣称 H4 全部完成。测试运行记录写入 `benchmarks/docs/`，不写入主线开发日志。

- [ ] **Step 4: H4 决策门**

以固定采样重新测得的 H3 基线为最终比较基准。参考门槛为：30/30 completed、无 failed/max-steps；
机械通过不低于固定采样 H3 基线；总 Token 不高于约 511,195、p95 Token 不高于约 47,141、p95 墙钟
不高于约 17,878ms、最大墙钟不高于约 45s；`extract_content` 不超过 40 次、工具失败/超时不超过 10 次；
搜索非空覆盖率达到约 28/30；同一代码连续两轮机械通过差异不超过 2/30、总 Token 差异不超过约 5%。
这些数值先作为目标，固定采样基线建立后按同口径校准。按原计划未达到应继续在 H4 补任务；2027-01-01 用户决定改为暂停 H4 决策门、启动 H5 纠偏，H4 不关闭，后续可在 H5 稳定后单独复验。

只有默认路径的搜索非空率、工具失败/超时和 max-steps 指标改善，且安全/预算/恢复回归通过，才可将 H4 记为通过。
H5 另行计划：正文抽取与 `focus` 片段、查询规划/gap query、Top 2–3 自动抓取、正常完成时的独立
作答/verify、搜索输出文本化/工具名兼容和完整评测协议。不得把 DeepSeek Search 写进 H4 的必需依赖，
先确认官方接口、Key 和计费边界后再作为可选适配器评估。

---

## Verification Matrix（H3/H4）

| 能力                          | 主要测试                                                                                                                                           | 验收证据                                                               |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| H3 HTML 提取/artifactRef 语义 | `packages/tools-webfetch/test/large-page.test.ts`、`range-extraction.test.ts`                                                                      | HTML keyword/行/字节提取，只有真实 `.artifacts/...` 才暴露 artifactRef |
| H3 JSON 字段投影/分页         | `packages/tools-webfetch/test/range-extraction.test.ts`、`large-page.test.ts`                                                                      | `fields`、`nextItemStart`、大数组无重复抓取且不超预算                  |
| H3 fetch 端到端超时           | `packages/tools-webfetch/test/client.test.ts`、`tools.test.ts`                                                                                     | profile timeout 返回结构化 WebFetch 诊断，不落到泛化 tool timeout      |
| H3 schema/提取预算            | `packages/core/test/tool-profile-budget.test.ts`、`packages/tools-webfetch/test/tools.test.ts`                                                     | `maxExtractBytes`、schema 字节目标和 baseline/optimized 一致工具集合   |
| H3 瞬时 fetch 重试            | `packages/core/test/tools.test.ts`、`packages/tools-webfetch/test/tools.test.ts`                                                                   | 可重试失败释放 URL 占位、不退还 fetches；确定性失败仍记忆              |
| H3 响应元数据                 | `packages/tools-webfetch/test/client.test.ts`、`tools.test.ts`                                                                                     | redirect hops 与安全 header 白名单；无 cookie/敏感 header              |
| H3 内嵌 JSON                  | `packages/tools-webfetch/test/embedded-json.test.ts`、`large-page.test.ts`                                                                         | JSON-LD/next-data 不执行脚本、不重新下载 snapshot                      |
| H3 snapshot find/outline      | `packages/tools-webfetch/test/large-page.test.ts`、`packages/core/test/tools.test.ts`                                                              | 归一化紧凑匹配、稳定 recoveryRef、`claimExtract` 去重                  |
| H3 压缩最终综合               | `packages/core/test/agent-control.test.ts`、`agent-loop.test.ts`                                                                                   | 无 tools、压缩摘要、超大请求仅缩短重试一次、不伪造答案                 |
| H4 基线失败分类               | `benchmarks/local-bench/evaluate.test.ts`、`run-local.test.ts`                                                                                     | `failureCategories` 聚合与逐题分类一致，不伪装成功                     |
| H4 搜索请求契约               | `packages/tools-websearch/test/bocha.test.ts`、`websearch.test.ts`                                                                                 | 博查/Tavily 参数映射、重试边界、AbortSignal 真正透传                   |
| H4 fallback                   | `packages/tools-websearch/test/multi.test.ts`、`apps/tui/test/search-client.test.ts`                                                               | 博查/Tavily 顺序 fallback；DDG 只在无 Key 时 demo 兜底                 |
| H4 超时链                     | `packages/core/test/tool-profile-budget.test.ts`、`packages/tui-core/test/harness-controls.test.ts`、`packages/tools-webfetch/test/client.test.ts` | MiniHarness 30s、profile 15/20s、工具层不再被旧 5s 暗杀                |
| H4 提示词                     | `apps/tui/test/harness.test.ts`、`packages/tui-core/test/harness.test.ts`                                                                          | TUI 使用通用检索提示词，普通 MiniHarness 保持兼容                      |
| H4 固定采样与重复基线         | `packages/llm/test/providers.test.ts`、`benchmarks/local-bench/run-local.test.ts`                                                                  | 采样参数可显式设置并记录，两轮基线可比较                               |
| H4 Runner/TUI 装配统一        | `packages/tui-core/test/search-client.test.ts`、`apps/runner/test/search.test.ts`、`apps/runner/test/harness.test.ts`                              | 搜索链、提示词、profile、超时由同一装配驱动                            |
| H4 extract 预算与恢复         | `packages/core/test/tools.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、`packages/tools-webfetch/test/large-page.test.ts`                | 单 snapshot/整 Run 次数受限，失败给出 outline/分段恢复提示             |
| H4 fetch 收束与长尾           | `packages/tools-webfetch/test/tools.test.ts`、`packages/core/test/agent-control.test.ts`                                                           | 慢失败不重试，80% 预算时进入压缩最终综合                               |

## Execution Notes

- H3 是已完成的回归收口，不在本轮重写其已通过的测试或回填 H2 Task 12 的 baseline；H3 的收益与
  H4 的收益分别记录，不能混成一个“总提升”。
- H4 先做基线和默认搜索/超时/提示词，不把正文抽取、查询规划、自动抓取、PDF/JS/OCR 或完整
  Runner 协议一起塞入；H5 另写计划并重新确认指标。
- H4 当前收口统一使用 `H4-Task 7` 起的任务编号，不另起子阶段编号；方向调整时继续在
  本文件内追加或修订 H4-Task。
- Runner 是评测包装层，但评测路径必须使用与 TUI 相同的默认搜索装配、检索提示词、预算 profile 和超时链；
  否则不能把 TUI 的收益写成 H4 的验证证据。
- `MultiWebSearchClient.resolveBackendTimeout` 的 `min(input, backend)` 语义是显式后端上限，不要改成
  input 无条件优先；应修正 Runner/共享工厂中硬编码的 5s 后端超时。
- 先固定模型采样参数并重复运行，再做优化收益判断；单轮分数波动不能作为 H4 结论。
- 搜索供应商选择必须由应用装配层完成；Core 不出现 `bocha`、`tavily`、`deepseek-search` 等
  供应商分支，也不把某个供应商的字段写进 Session/Evidence 公共契约。
- `MultiWebSearchClient` 的 fallback 顺序和 `mode` 是产品配置，不是题面或数据集分支；如需调整顺序，
  修改配置并重跑同一份基线，而不是按具体题目打补丁。
- 缺 Key、空结果、超时、429、401、Abort 和全部后端失败都必须有独立测试和结构化输出；失败不能被
  伪装成 `completed`，降级不能静默隐藏。
- 搜索输出在 H4 保持现有结构化契约和审计 diagnostics；是否改成编号文本、是否改名为 `web_search`
  留给 H5，并且必须先保留兼容别名、再评估评测入口。
- 所有外部 Key 只来自环境变量；`.env` 不提交，日志、Session、trace、artifact 和错误消息不得包含 Key。
- `apps/tui` 只允许装配层默认值/提示词变化；页面、布局、卡片和交互仍留给阶段 I。
- 每完成一个 Task，先报告改动、测试结果和未完成项，等待用户批准 Git 操作；不要自行 commit/push/merge。
- `benchmarks/harness-bench` 本地二进制和 `benchmarks/docs/harness-bench-runs.md` 永远不提交；本地
  评测结果仅写入允许提交的本地测试记录，不写入主线开发日志。
