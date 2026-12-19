# 阶段 H：可观测性与执行质量实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 先建立带版本、可关联、可脱敏的运行证据，量化“原始结果 → 抽取 → 上下文 → Provider → 最终答案”的证据召回和资源损耗；再在保留页面快照、导航和可恢复 artifact 的前提下，降低无效 Token、重复调用、超时和低质量页面消耗，同时不降低答案正确率。

**Architecture:** H1 把 Session/Events/Result 作为权威事实，在 Core 固化 Provider/UI 中立的事件、usage 状态、attempt 关联、上下文组成、分段时间、来源、召回观测和脱敏契约，由 RunStore 持久化带 schema version 的派生 trace；Runner 适配器只转换协议和结果。H2 在工具结果信封、页面快照与分段索引、Run 级预算、上下文投影、受限多阶段检索和有界只读并行上优化执行，不把 Bench 或 Research Agent 的语义判断写入产品代码。

**Tech Stack:** TypeScript 7、Node.js 22+、ESM、Vitest、npm workspaces、JSONL、现有 Core/Runtime/Task Engine/RunStore/WebSearch/WebFetch。

**Spec:** [`docs/development-guide.md`](../../development-guide.md) 的「阶段 H：可观测性与执行质量」

**Progress:** [`docs/progress/0017-phase-h-observability-efficiency.md`](../../progress/0017-phase-h-observability-efficiency.md)

## Global Constraints

- H1 必须先验收，再开始 H2；不能同时改变观测口径和优化目标。
- Runner 是外部调用方。产品代码不得出现 Bench ID、题目 ID、评分脚本或测试数据特判。
- `apps/tui` 在 H1/H2 中保持冻结，不修改页面、布局或交互。
- Core 不依赖 Runner、TUI、具体日志系统、具体存储或具体搜索服务。
- 不保存、请求或暴露模型隐藏思维链；只允许公开的步骤、状态、进度摘要和来源。
- Provider 未报告 usage 时保持“未知”，不得写为真实 `0`。
- Runner `output_error`、产品执行失败和答案语义错误必须分别分类。
- 临时凭据、Bearer token、带签名 URL 和敏感 header 必须在持久化/输出前脱敏。
- 旧 Run/Task 记录缺少新增字段时仍可加载；新记录的新增结构化字段必须严格校验。
- `session.jsonl`、`events.jsonl`、`result.json` 是权威事实；trace 是带 `schemaVersion` 的派生、可重建视图，不能让 trace 成为唯一事实来源。
- Task → Run → Step → Provider attempt → Tool call → Source 必须使用稳定 ID 关联；Provider attempt 使用 `attemptId`，流式 delta 必须携带 `attemptId` 以抑制重试造成的重复显示。
- 每次 Provider 请求必须记录系统提示、消息、工具 schema、工具结果和投影后内容的字节/Token 估算；同时记录原始结果大小、进入 Provider 的大小和最终答案可用证据数量。
- H1 只观测检索、抽取、上下文和来源召回，不能把“最终答案正确”写成产品自证字段；答案正确性仍由 Bench 评分或人工标注决定。
- H2 第一版使用确定性截断、摘要和引用，不额外调用模型做全量上下文摘要。
- 原始 HTML、页面快照、分段正文和大结果可以存 artifact，但不能默认、反复进入 Provider 上下文；默认上下文必须保留指向完整页面和导航的恢复路径。
- 页面质量是排序和诊断信号，不是无条件删除规则；表格、列表、脚注、附录、分页和导航链接不能被默认提取策略静默丢弃。
- H2 至少提供 `balanced` 和 `high-recall` 两个通用预算档位；档位是产品配置，不是 Bench 分支。预算同时覆盖次数、字节、估算 Token 和时间。
- `balanced` / `high-recall` 必须真正影响工具载荷预算，而不只影响 Run 次数上限；搜索 snippet、搜索结果字节、抓取正文/总载荷、segment/navigation 数量和超时都必须有可审计的 profile 值。
- Provider 可见的工具 `content` 只保留完成当前任务所需的证据、截断状态和可恢复引用；`diagnostics`、`timings`、后端健康、`sourceIds`、`recall`、完整重定向链等审计元数据必须留在 `ToolResult.diagnostics`、Session 和 RunStore trace，不得在 `content` 中重复膨胀。
- Token 预算必须使用保守、确定性的估算器并在 UTF-8 安全边界截断；Provider 报告的 usage 仍是权威值，未知 usage 不得伪装为真实 0。
- 多阶段检索最多进行一次显式、增量的后续发现轮次；只读工具并行必须仅限相互独立的调用，使用有界并发和确定性合并顺序，同 host 抓取、限流和依赖调用保持串行。
- 精确重复和近似重复必须分别识别；重复结果应可解释地复用、跳过或降权，不能静默伪装成新证据。
- H 不实现 Research Agent 的 claim ledger、来源冲突判定、引用验证、跨 Run 研究记忆或最终答案可信度认证；这些属于独立 Research 方案，不能借 H2 优化之名混入。
- 不新增 workspace，除非实现时出现独立依赖、配置、发布或生命周期；优先演进现有 Core、RunStore、搜索和抓取包。
- 没有用户明确批准，不执行 `git commit`、`git push`、分支合并或历史修改。

## Review Focus

- **未知 usage：** Provider 缺失 usage、Provider 明确返回零 usage、部分 attempt 成功但最终失败，三种情况必须能从 trace 区分。
- **证据召回断层：** 搜索召回、抓取成功率、抽取召回、上下文投影召回和最终答案可用证据必须分别可观测；不能只用“Token 降低”证明优化有效。
- **重试与流式重复：** Provider attempt 失败后重试时，delta、usage、耗时和错误必须绑定同一 `attemptId`，消费者不能把旧 attempt 的增量拼入新 attempt。
- **敏感数据泄漏：** 错误消息、工具参数、搜索结果 URL、附件签名链接和 Runner stderr 都可能携带凭据，脱敏不能只覆盖 `authorization` header。
- **跨层归因：** 同一 Run 可能经历 Task retry、Provider retry 和多次 Tool call；不能把不同层级的 attempt 计数混在一起，也不能丢失父级关联。
- **大页面与重复动作：** 页面正文、导航、链接、原始 HTML、分段索引和 artifact 引用是不同数据；同一 URL/query 的精确或近似重复必须在进入 Provider 前被识别。
- **模型可见载荷膨胀：** 把 diagnostics、timings、backend 列表、sourceIds、recall 和重定向链同时塞进 Provider `content` 会重复计费并淹没证据；审计信息必须保留在 Trace/Session，模型只看到必要证据与恢复引用。
- **范围/路径提取错误：** JSON path 歧义、CSV 引号换行、纯文本多字节截断、XML 嵌套或未命中若静默成功或重新下载，都会制造错误证据；必须用确定性结构化失败、UTF-8 边界和网络请求计数测试。
- **隐藏证据损失：** 只按正文相似度或固定长度截断会丢掉表格、脚注、附录、分页入口和导航链接；H2 验收必须验证这些区域仍可发现和恢复。
- **提前结束的正确性：** H2 触发最终收束时必须保留来源和不确定性，不能把“预算耗尽”伪装成“任务成功且答案完整”。
- **并行副作用：** 只读并行结果合并后必须保持稳定顺序；失败、超时、限流和同 host 调用不能被并行化改变语义或绕过 Crawler 限速。

---

## File Structure

### H1

- Create: `packages/core/src/observability/contracts.ts` — usage 状态、公开来源、进度、错误和 trace 视图的规划边界；最终名称在 Task 1 的契约测试中确定。
- Create: `packages/core/src/observability/redaction.ts` — 字符串、对象、URL 和错误信息的统一脱敏。
- Create: `packages/core/src/observability/metrics.ts` — 上下文组成、分段耗时、原始/投影大小和证据召回观测的纯函数与类型。
- Create: `packages/core/test/observability-contract.test.ts` — 契约序列化、usage 状态、trace schema version、attemptId 和脱敏测试。
- Modify: `packages/core/src/events.ts` — 补齐关联字段、attemptId、公开进度、来源、上下文组成、分段耗时和 `max-steps-reached` 事件。
- Modify: `packages/core/src/agent/agent.ts`、`packages/core/src/agent/types.ts` — 传播 Task/Step/attempt/调用关联、上下文组成、终止事件和 agent 侧耗时。
- Modify: `packages/core/src/session/session.ts` — RunRecord 的 usage 状态、trace 摘要兼容字段和旧记录兼容。
- Modify: `packages/core/src/tools/types.ts`、`packages/core/src/tools/executor.ts` — 工具结果状态、原始/投影大小、截断、终止原因、artifact 引用和诊断元数据。
- Modify: `packages/tools-websearch/src/types.ts`、`multi.ts`、`tool.ts` — 后端 attempt、timeout/fallback/空结果、搜索召回和来源标识。
- Modify: `packages/tools-webfetch/src/types.ts`、`client.ts`、`tools.ts` — HTTP/空内容/重定向/内容类型诊断和 DNS/连接/TTFB/下载/解析分段时间；页面反爬分类留到 H2。
- Modify: `packages/run-store/src/types.ts`、`store.ts`、`test/store.test.ts` — 持久派生 trace、schema version、加载视图、大小统计和严格校验。
- Modify: `packages/task-engine/src/scheduler.ts`、`manager.ts`、`types.ts` — 把 taskId 与 Run 证据稳定关联。
- Modify: `apps/runner/src/index.ts`、`apps/runner/test/*.test.ts` — Runner 协议转换、trace 输出和 `output_error` 防护；该目录要求 Runner 分支已合入。
- Modify: `packages/core/src/index.ts`、`packages/tools-websearch/src/index.ts`、`packages/tools-webfetch/src/index.ts`、`packages/run-store/src/index.ts` — 公开导出。

### H2

- Create: `packages/core/src/tools/results.ts` — 工具结果信封、预算、截断和 artifact 引用。
- Create: `packages/core/src/context/projector.ts` — Provider 请求前的上下文压缩/投影。
- Create: `packages/core/test/tool-results.test.ts`、`context-projector.test.ts` — 结果预算、截断、旧结果压缩测试。
- Create: `packages/tools-webfetch/src/page-quality.ts` — 页面可用性分类、提取结果构造和页面质量信号。
- Create: `packages/tools-webfetch/src/page-snapshot.ts` — Run 内页面快照缓存、原始 HTML artifact 引用和复用键。
- Create: `packages/tools-webfetch/src/segment-index.ts` — 正文、标题层级、表格/列表、脚注/附录、元数据、导航和链接的分段索引。
- Create: `packages/tools-webfetch/test/page-quality.test.ts`、`page-snapshot.test.ts`、`segment-index.test.ts` — 可用性、缓存复用、分段、导航保留和召回测试。
- Modify: `packages/core/src/agent/agent.ts`、`types.ts` — Run 级搜索/抓取/上下文/时间预算、预算档位、多阶段检索和有界只读并行。
- Modify: `packages/core/src/tools/types.ts`、`executor.ts` — 跨调用 Run 状态、去重 key 和预算上下文。
- Modify: `packages/tools-websearch/src/tool.ts`、`packages/tools-webfetch/src/tools.ts`、`extract.ts`、`parse.ts` — 搜索/抓取去重、快照复用、分段结果和有界提取。
- Modify: `packages/tools-websearch/src/multi.ts`、`types.ts` — 来源排序、后端 fallback 信号、来源独立性和结果去重。
- Modify: `packages/crawler-agent/src/agent.ts`、`types.ts`、`packages/crawler-agent/test/agent.test.ts` — 将重定向 hop 纳入预算视角，并保持同 host 请求串行。
- Modify: `packages/run-store/src/store.ts`、`types.ts` — artifact 写入、读取、引用校验、去重和清理边界。
- Modify: `packages/tui-core/src/harness.ts` — 只透传 H2 配置，不增加 UI 行为。
- Modify: `packages/core/test/agent-*.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、`packages/tools-websearch/test/*.test.ts` — 行为与集成测试，覆盖预算档位、多阶段、并行和召回。
- Create（Task 13 扩展）: `packages/tools-webfetch/src/structured-content.ts`、`packages/tools-webfetch/src/failure-policy.ts` — JSON/XML/文本等结构化内容的有界提取和确定性失败策略。
- Create（Task 13 扩展）: `packages/tools-webfetch/test/structured-content.test.ts`、`large-page.test.ts` — 结构化内容类型、大页面部分恢复与失败语义测试。
- Modify（Task 13 扩展）: `packages/tools-webfetch/src/client.ts`、`errors.ts`、`types.ts`、`page-snapshot.ts`、`tools.ts`、`extract.ts`、`page-quality.ts`、`segment-index.ts`、`index.ts` — 大页面软/硬预算、部分快照、结构化内容、重定向/恢复与 payload 预算。
- Create（Task 14 扩展）: `packages/core/src/tools/source-identity.ts` — 跨搜索/抓取来源身份归一化与合并纯函数。
- Modify（Task 14 扩展）: `packages/core/src/tools/types.ts`、`packages/core/src/agent/agent.ts`、`packages/run-store/src/store.ts`、`trace.ts`、`types.ts` — 来源身份字段、证据合并、trace 持久化与旧记录兼容。
- Modify（Task 14 扩展）: `packages/tools-websearch/src/tool.ts`、`types.ts`、`multi.ts`、`source-ranking.ts`、`index.ts` — snippet/结果字节预算、只读并行标记和来源身份输出。
- Create/Modify（Task 14 扩展测试）: `packages/core/test/source-identity.test.ts`、`packages/run-store/test/store.test.ts`、`packages/tools-websearch/test/websearch.test.ts`、`packages/core/test/agent-control.test.ts` — 来源合并、载荷预算、并行标记与旧记录加载测试。
- Create（Task 15 扩展）: `packages/core/src/context/token-estimate.ts`、`packages/core/src/context/tool-profile-budget.ts` — 保守 Token 估算、UTF-8 安全预算截断，以及 `balanced`/`high-recall` 的工具载荷与超时配置。
- Modify（Task 15 扩展）: `packages/core/src/context/projector.ts`、`packages/core/src/tools/types.ts`、`executor.ts`、`results.ts`、`index.ts`、`packages/core/src/agent/agent.ts` — Token 预算统一、工具 payload 边界、空 `?` URL 规范化和审计元数据与 Provider content 分离。
- Modify（Task 15 扩展）: `packages/tools-websearch/src/tool.ts`、`multi.ts`、`types.ts`、`duckduckgo.ts`、`tavily.ts`、`packages/tools-webfetch/src/tools.ts`、`types.ts`、`client.ts` — profile 载荷上限、真实请求超时、Provider 可见内容精简和恢复引用保留。
- Modify（Task 15 扩展）: `packages/tui-core/src/harness.ts`、`apps/runner/src/harness.ts`、`search.ts`、`command.ts` — Runner 固定工具 schema 成本审计、可选工具集合配置与公平的 baseline/optimized 计时口径。
- Create/Modify（Task 15 扩展测试）: `packages/core/test/token-estimate.test.ts`、`packages/core/test/tools.test.ts`、`context-projector.test.ts`、`tool-results.test.ts`、`agent-control.test.ts`、`packages/tools-websearch/test/websearch.test.ts`、`multi.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、`large-page.test.ts`、`packages/tui-core/test/harness.test.ts`、`apps/runner/test/harness.test.ts`、`search.test.ts`、`command.test.ts` — 空 `?` 去重、payload 分离、profile 档位、Token 估算、超时和 Runner schema 成本测试。
- Create（Task 16 扩展）: `packages/tools-webfetch/src/range-extraction.ts`、`packages/tools-webfetch/test/range-extraction.test.ts` — 大 JSON/文本/CSV/XML 的路径、范围和关键词定向提取。
- Modify（Task 16 扩展）: `packages/tools-webfetch/src/page-snapshot.ts`、`tools.ts`、`types.ts`、`index.ts`、`test/structured-content.test.ts`、`large-page.test.ts`、`tools.test.ts`、`page-snapshot.test.ts` — 原始内容快照访问、`extract_content` 新参数、UTF-8 安全范围、结构化失败和恢复引用测试。

### H3

- Modify（H3-Task 1 / P0-1）: `packages/tools-webfetch/src/tools.ts`、`range-extraction.ts`、`page-snapshot.ts`、`types.ts`、`index.ts` 及测试 — HTML keyword/行/字节范围提取、artifactRef 与 contentFingerprint 语义分离。
- Modify（H3-Task 2 / P0-2）: `packages/tools-webfetch/src/range-extraction.ts`、`tools.ts`、`types.ts` 及测试 — JSON `fields` 投影、数组分页和 `nextItemStart`。
- Modify（H3-Task 3 / P0-3）: `packages/tools-webfetch/src/client.ts`、`tools.ts`、`packages/core/src/tools/executor.ts`（仅当需要保证诊断回传时）及测试 — fetch 端到端硬超时和结构化超时诊断。
- Modify（H3-Task 4 / P0-4）: `packages/core/src/context/tool-profile-budget.ts`、`packages/tools-webfetch/src/tools.ts`、`packages/tools-websearch/src/tool.ts`（如描述膨胀）及测试 — `maxExtractBytes`、schema 压缩和 `toolSchema` 固定成本测量。

---

## H1：可观测性与运行证据

### Task 1: 固化观测/脱敏契约与兼容边界

**Files:**

- Create: `packages/core/src/observability/contracts.ts`
- Create: `packages/core/src/observability/redaction.ts`
- Create: `packages/core/src/observability/metrics.ts`
- Create: `packages/core/test/observability-contract.test.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**

- Produces: 一个 usage 状态判别联合，明确区分 `reported`、`not-reported` 和真实零值；一个递归脱敏入口，接受未知值并返回可安全序列化的同构值。
- Produces: 公开 trace 视图只依赖 Run/Task 的稳定 ID、事件序号、时间、类型和脱敏 payload；trace 带 `schemaVersion`，并明确声明其由 Session/Events/Result 派生。
- Produces: 事件和 trace 可表达 `taskId → runId → step → attemptId → callId → sourceId` 的父子关系；具体类型名在这些测试中确定后再从 Core 导出。
- Produces: 可复用的上下文组成、分段时间和证据召回观测结构：至少包含系统提示、消息历史、tool schema、tool result 的字节/Token 估算，以及 search/fetch/extract/context 各阶段发现数、保留数、丢弃数和原因。
- Constraint: 该任务不决定 Runner 文件格式，也不决定 UI 类型名。

- [ ] **Step 1: 写失败的契约和脱敏测试**

在 `packages/core/test/observability-contract.test.ts` 覆盖以下精确行为：

```ts
expect(classifyUsage(undefined)).toEqual({ status: 'not-reported', reason: 'provider-omitted' })
expect(classifyUsage({ inputTokens: 0, outputTokens: 0 })).toEqual({
  status: 'reported',
  usage: { inputTokens: 0, outputTokens: 0 },
})
expect(
  redactValue({
    authorization: 'Bearer secret-token',
    url: 'https://example.com/file?X-Amz-Signature=abc&name=ok',
    nested: ['api_key=sk-live-123'],
  }),
).toEqual({
  authorization: '[REDACTED]',
  url: 'https://example.com/file?X-Amz-Signature=[REDACTED]&name=ok',
  nested: ['api_key=[REDACTED]'],
})
expect(TRACE_SCHEMA_VERSION).toBe(1)
expect(createTraceHeader({ runId: 'run-1', sessionId: 'session-1' })).toMatchObject({
  schemaVersion: 1,
  source: 'session-events-result',
})
expect(
  createRecallObservation({
    stage: 'extract',
    discoveredCount: 10,
    retainedCount: 4,
    droppedReasons: { 'outside-main-text': 6 },
  }),
).toMatchObject({ stage: 'extract', recall: 0.4, discoveredCount: 10, retainedCount: 4 })
```

同时断言：脱敏结果可被 `JSON.stringify`；未知对象不会保留循环引用；错误消息中的 `Bearer ...` 被移除；签名参数名大小写不敏感；attempt 关联结构在 Provider retry 后仍保持唯一；上下文组成中的各分项可相加，原始大小不小于进入 Provider 的大小。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/core/test/observability-contract.test.ts`
Expected: FAIL，因为契约和脱敏入口尚不存在。

- [ ] **Step 3: 实现最小契约和脱敏入口**

实现递归对象处理、敏感 key 匹配、Bearer/API key 文本匹配和 URL 查询参数脱敏。usage 判别必须使用显式状态字段，不能通过 `undefined` 隐式推导出所有场景。trace header 必须带版本和派生来源；召回结构只描述“发现了什么、保留了什么、为何丢弃”，不判断最终答案真假。只导出测试需要的公开类型与函数。

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run packages/core/test/observability-contract.test.ts`
Expected: PASS。

- [ ] **Step 5: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core`
Expected: PASS。向用户报告契约名称和兼容策略；获得明确批准后才提交。

### Task 2: 补齐关联标识、终止事件和 tool 结果元数据

**Files:**

- Modify: `packages/core/src/events.ts`
- Modify: `packages/core/src/agent/agent.ts:120-390`
- Modify: `packages/core/src/agent/types.ts:1-55`
- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/core/src/tools/executor.ts`
- Modify: `packages/core/src/session/session.ts`
- Test: `packages/core/test/agent-loop.test.ts`
- Test: `packages/core/test/agent-control.test.ts`

**Interfaces:**

- Consumes: Task 1 的 usage/脱敏契约。
- Produces: `AgentRunOptions` 可选 `taskId`；事件和 RunRecord 可关联 `taskId`、`runId`、`sessionId`、`step`、`attemptId` 和 `callId`。
- Produces: Provider attempt 事件和 `agent.delta` 携带同一 `attemptId`；重试不会把前一个 attempt 的流式增量混入当前 attempt。
- Produces: 每次 Provider 请求记录上下文组成（系统提示、消息历史、tool schema、tool result、投影总量）和分段耗时（排队、Provider 请求、流式、工具、解析、artifact I/O、重试等待）。
- Produces: 工具完成/失败事件包含原始结果字节数、进入后续上下文的字节数、是否截断、终止原因、artifact 引用和结构化诊断；工具被取消仍不伪造结果。
- Produces: 达到最大步数时发出明确事件，且最终 Run 状态仍为 `max-steps-reached`。

- [ ] **Step 1: 扩展现有事件顺序测试**

在 `packages/core/test/agent-loop.test.ts` 断言一个两步成功 Run 的事件顺序包含完整结束事件，并在 `maxSteps: 1` 场景断言：

```ts
expect(result.events?.map((event) => event.type)).toContain('agent.max-steps-reached')
expect(result.status).toBe('max-steps-reached')
expect(result.events?.at(-1)?.type).toBe('agent.max-steps-reached')
```

工具成功事件至少断言 `step`、`callId`、`rawResultBytes`、`providerContextBytes`、`truncated: false` 和 `terminationReason`；取消场景继续断言没有 `tool.completed` 或伪造 Tool Result。再让 Provider 在第一次 attempt 产生 delta 后超时并在第二次 attempt 成功，断言所有 delta 和 usage 都带有正确的 `attemptId`，而 trace 中的 `provider.attempt.failed`、`provider.retry.scheduled` 和 `provider.attempt.completed` 可按同一关系链排序。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/core/test/agent-loop.test.ts packages/core/test/agent-control.test.ts`
Expected: FAIL，新增字段和事件尚未实现。

- [ ] **Step 3: 实现事件和 RunRecord 关联**

只在 AgentLoop 已知边界填充字段，不从时间戳反推 step/attempt。`attemptId` 在每次真正调用 Provider 时生成并贯穿 started/delta/usage/completed/failed；TaskScheduler 后续传入 `taskId`，直接调用 AgentLoop 时 `taskId` 可为空。Provider 请求前由上下文边界计算组成和投影大小；工具执行边界记录原始结果、进入 Provider 的大小和 artifact 引用。RunRecord 增加向后兼容字段，旧记录不要求补齐。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/core/test/agent-loop.test.ts packages/core/test/agent-control.test.ts`
Expected: PASS。

- [ ] **Step 5: 运行 Core 回归**

Run: `npx vitest run packages/core/test`
Expected: PASS。

- [ ] **Step 6: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core`
Expected: PASS。获得明确批准后才提交。

### Task 3: 结构化 WebSearch 和 WebFetch 诊断

**Files:**

- Modify: `packages/tools-websearch/src/types.ts`
- Modify: `packages/tools-websearch/src/multi.ts`
- Modify: `packages/tools-websearch/src/tool.ts`
- Test: `packages/tools-websearch/test/multi.test.ts`
- Test: `packages/tools-websearch/test/websearch.test.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Test: `packages/tools-webfetch/test/client.test.ts`
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- Consumes: Task 2 的 ToolResult 诊断元数据。
- Produces: 每个 WebSearch 后端 attempt 包含稳定 `backendAttemptId`、name、status、duration、errorCode、fallbackReason、resultCount 和来源 ID；空搜索结果有显式 empty 原因。
- Produces: WebSearch 可记录搜索阶段召回观测：后端返回数、去重后保留数、被过滤数和原因；该观测不判断来源真假。
- Produces: WebFetch 结果区分 timeout、HTTP error、unsupported content type、empty body 和成功，并记录 redirect 次数、原始字节、进入解析的字节及 DNS/connect/TTFB/download/parse 分段时间。
- Produces: WebFetch 的原始 HTML、解析文本、导航链接和后续可恢复 artifact 引用是不同字段；页面反爬/登录分类留到 H2。
- Constraint: 旧 `WebSearchOutput.failures` 继续兼容；新增诊断不改变原有搜索结果排序。

- [ ] **Step 1: 写失败的后端诊断测试**

在 `packages/tools-websearch/test/multi.test.ts` 增加一个成功后端和一个超时后端，断言：

```ts
expect(output.diagnostics?.backends).toEqual([
  expect.objectContaining({
    name: 'slow',
    status: 'timeout',
    backendAttemptId: expect.any(String),
  }),
  expect.objectContaining({
    name: 'ok',
    status: 'succeeded',
    resultCount: 1,
    backendAttemptId: expect.any(String),
  }),
])
expect(output.diagnostics?.fallback).toBe('partial-results')
expect(output.diagnostics?.recall).toEqual(
  expect.objectContaining({
    stage: 'search',
    discoveredCount: expect.any(Number),
    retainedCount: expect.any(Number),
  }),
)
```

在 `packages/tools-webfetch/test/client.test.ts` 增加 timeout、HTTP 404、重定向和空 body 场景，断言错误类型或返回结果包含稳定的诊断原因、`redirects`、原始字节数和分段时间，且不包含响应 header 或原始凭据。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/tools-websearch/test packages/tools-webfetch/test`
Expected: FAIL，因为结构化 diagnostics 尚不存在。

- [ ] **Step 3: 实现诊断元数据**

捕获每个后端自己的错误和耗时，不用一个字符串覆盖全部失败。WebFetch 只记录安全的 URL、状态码、内容类型、重定向数量、字节数、分段时间和类别，不持久化 header。搜索/抓取召回只记录数量与过滤原因，不把“来源看起来可信”写成事实。保证异常仍按现有 failure policy 抛出或降级。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/tools-websearch/test packages/tools-webfetch/test`
Expected: PASS。

- [ ] **Step 5: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/tools-websearch -w @crawler-agent/tools-webfetch`
Expected: PASS。获得明确批准后才提交。

### Task 4: 持久 Run trace、usage 状态和 Task 关联

**Files:**

- Modify: `packages/run-store/src/types.ts`
- Modify: `packages/run-store/src/store.ts`
- Modify: `packages/run-store/src/index.ts`
- Test: `packages/run-store/test/store.test.ts`
- Test: `packages/run-store/test/store-errors.test.ts`
- Modify: `packages/task-engine/src/types.ts`
- Modify: `packages/task-engine/src/scheduler.ts`
- Modify: `packages/task-engine/src/manager.ts`
- Test: `packages/task-engine/test/scheduler.test.ts`
- Test: `packages/task-engine/test/store.test.ts`

**Interfaces:**

- Consumes: Task 1 的 usage 状态和 trace 契约、Task 2 的事件关联、Task 3 的工具诊断。
- Produces: RunStore 在每次 Run 提交后写入带 `schemaVersion` 的派生 trace，终态包括 `completed`、`failed`、`cancelled` 和 `max-steps-reached`；`loadRun()` 返回统一的 trace 视图，不需要消费方手工拼接 Session/Events/Result，原始三文件仍是权威来源。
- Produces: TaskScheduler 启动 Run 时传入 `taskId`；Task trace 可反查到全部 runIds，Run trace 可反查唯一 taskId。
- Produces: 新 Run 缺少 usage 时带 `not-reported` 状态；旧 Run 缺少该字段仍可加载。
- Produces: trace 可按 Task/Run/Step/Provider attempt/Tool call/Source 关联，并包含上下文组成、分段时间、原始/投影大小、证据召回观测、trace 文件大小和 artifact 占用比。

- [ ] **Step 1: 写失败的持久化和兼容测试**

扩展 `packages/run-store/test/store.test.ts`：

```ts
const loaded = await store.loadRun(runId)
expect(loaded.trace.runId).toBe(runId)
expect(loaded.trace.sessionId).toBe(sessionId)
expect(loaded.trace.events.map((event) => event.seq)).toEqual([1, 2, 3, 4, 5])
expect(loaded.trace.usage.status).toBe('not-reported')
expect(loaded.trace.schemaVersion).toBe(1)
expect(loaded.trace.authoritativeSources).toEqual(['session.jsonl', 'events.jsonl', 'result.json'])
expect(loaded.trace.size.traceBytes).toBeGreaterThan(0)
expect(loaded.trace.size.artifactBytes).toBeGreaterThanOrEqual(0)
await expect(store.loadTrace(runId)).resolves.toEqual(loaded.trace)
```

增加一个无新增 trace 字段的旧记录 fixture，断言仍可加载；增加一个非法 trace 序号、错误 schemaVersion 或未脱敏字段 fixture，断言返回 `RunStoreError`。加入两个 Provider attempt 和两个 Tool call，断言 trace 可按稳定 ID 从 Task 定位到 Run、Step、attempt、Tool call 和 Source，且 context composition/timing/recall/size 均有来源记录。Task Engine 测试断言每个 Run 事件带正确 `taskId`，且 retry 产生的新 Run 不覆盖旧 trace。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/run-store/test packages/task-engine/test`
Expected: FAIL，因为 trace 加载和 taskId 传播尚不存在。

- [ ] **Step 3: 实现 trace 持久化**

保持现有 `session.jsonl`、`events.jsonl`、`result.json` 兼容，新增持久 trace 文件和加载方法。trace 必须由已脱敏事件和 RunRecord 派生，带版本和权威来源声明，不在每个消费方重复拼接；实现必须提供从权威文件重建同一个 trace 的测试。文件写入继续使用临时文件加 rename，失败时清理，避免半写状态。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/run-store/test packages/task-engine/test`
Expected: PASS。

- [ ] **Step 5: 验证拒绝敏感数据**

在测试 fixture 中注入 Bearer token、签名 URL 和 `authorization` 字段，断言 Session、Events、Result、trace、artifact 索引、Runner 输出和 `loadTrace()` 结果均不包含原始 secret。不要只断言内存对象；同一 secret 必须在所有边界有相同的脱敏结果。

- [ ] **Step 6: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/run-store -w @crawler-agent/task-engine`
Expected: PASS。获得明确批准后才提交。

### Task 5: Runner 适配器消费公开 trace 并消除 `output_error`

**Precondition:** `feat/runner-bench-adapter` 已合入当前开发分支，且 `apps/runner` 的产品适配器可用；不得在本任务把 Runner 代码复制进 Core。

**Files:**

- Modify: `apps/runner/src/index.ts`
- Modify/Create: `apps/runner/test/protocol.test.ts`
- Modify/Create: `apps/runner/test/trace.test.ts`
- Modify: `apps/runner/package.json`

**Interfaces:**

- Consumes: Task 1 的脱敏、Task 2 的事件、Task 3 的诊断、Task 4 的 trace。
- Produces: Runner 适配器把产品 Run 结果映射为 `<hb_result>` JSON 和带 schema version 的 Harness `trace.jsonl`；对格式错误在适配器内分类为 `output_error`，产品执行失败不误标为协议错误。
- Produces: 答案语义正确性不写入产品 trace；由 Bench 评分或人工标注决定。
- Produces: Runner stdout/stderr、结果文件和 trace 使用与 RunStore 相同的脱敏与关联字段；Runner 不重新计算 Core 的 attempt、上下文、召回或来源语义。

- [ ] **Step 1: 写失败的协议测试**

覆盖以下精确行为：

```ts
expect(
  formatRunnerResult({
    answer: '42',
    outputs: [{ path: 'answer.txt', content: '求和结果' }],
    trace: '/tmp/run/trace.jsonl',
  }),
).toContain('<hb_result>')
expect(parseRunnerResult('log only')).toMatchObject({ errorCategory: 'output_error' })
expect(parseRunnerResult('<hb_result>{"answer":"42"}</hb_result>')).toMatchObject({
  answer: '42',
})
```

再增加 secrets fixture，断言 stdout、stderr、产物列表和 trace 文件中均无 Bearer token/签名 URL。增加一个产品 trace 含 `attemptId`、上下文组成和召回观测的 fixture，断言 Runner 原样保留字段类型，并把 `output_error` 与产品 `failed`/`cancelled` 分开。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run apps/runner/test`
Expected: FAIL，因为协议转换和分类尚未实现。

- [ ] **Step 3: 实现薄适配器**

适配器只负责参数解析、调用产品入口、收集答案/产物/轨迹、脱敏、格式化标准输出和退出码。不得读取 Bench 数据集、不得识别具体题型、不得修改 Core 的答案、不得为了跑分添加预算或召回策略。无法解析的 Runner 输出归入 `output_error`；产品 Run `failed`/`cancelled` 保留原分类。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run apps/runner/test`
Expected: PASS。

- [ ] **Step 5: 本地协议自测**

在空临时工作目录中，用一个 Mock 产品响应运行适配器，检查标记唯一、JSON 字段完整、每个 output 路径可读、trace 文件为绝对路径且逐行合法。记录实际命令、退出码和输出。

- [ ] **Step 6: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/runner`
Expected: PASS。获得明确批准后才提交。

### Task 6: H1 集成验收

**Files:**

- Modify: `docs/progress/0017-phase-h-observability-efficiency.md`
- Modify: `docs/current-status.md`（仅在 H1 验收完成后）
- Test: 现有全部测试；不新增 Bench 专用测试

**Interfaces:**

- Consumes: Task 1-5 的全部产出。
- Produces: 一个可审阅的 H1 验收记录：Task→Run→Step→Provider attempt→Tool call→Source 可追溯，unknown usage 可列明，上下文组成/分段时间/证据召回可列举，Runner 无 `output_error`，无敏感信息泄漏。

- [ ] **Step 1: 运行全量检查**

Run: `npm run check`
Expected: PASS，格式、类型、测试和所有 workspace 构建通过。

- [ ] **Step 2: 运行一次 Runner 协议验证**

使用测试模型地址、临时凭据和空工作目录执行 Runner 入口。保存 HARNESS_BENCH_HOME、run_id、每题 trace、Token/耗时和错误分类。凭据只通过临时环境传递，不写入文档。

- [ ] **Step 3: 审核 trace 与脱敏**

逐项检查：trace 可加载且 schemaVersion 正确；可从 Session/Events/Result 重建 trace；事件 seq 连续；Task/Run/Session/Step/attempt/tool/source 关联正确；usage 未知/已报告可区分；每次 Provider 请求的上下文组成和分段时间完整；原始结果大小、进入 Provider 的大小和 search/fetch/extract/context 召回观测可列出；工具和搜索诊断完整；trace 文件大小与 artifact 比例可解释；所有输出无 secret、Bearer 或签名 URL。

- [ ] **Step 4: 更新阶段记录**

在 H1 完成记录中写入实际文件、trace schema version、权威来源与派生的关系、契约名称、兼容策略、测试数量、验证命令、Runner 证据、召回观测样例和遗留风险。H1 未全部满足时不得把状态改为完成，也不得开始 H2。

- [ ] **Step 5: H1 决策门**

向用户提交 H1 验收摘要，确认是否进入 H2。获得明确批准后才提交并开始 H2。

---

## H2：执行效率与检索质量

### Task 7: 工具结果信封、预算和 artifact 边界

**Files:**

- Create: `packages/core/src/tools/results.ts`
- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/core/src/tools/executor.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Test: `packages/core/test/tool-results.test.ts`
- Modify: `packages/run-store/src/types.ts`
- Modify: `packages/run-store/src/store.ts`
- Test: `packages/run-store/test/store.test.ts`

**Interfaces:**

- Consumes: H1 的 ToolResult 元数据和 trace。
- Produces: 工具结果信封包含 `content`、`rawResultBytes`、`providerContextBytes`、`estimatedTokens`、`truncated`、`terminationReason`、内容摘要、可选 artifact/segment 引用、重复分类和结构化来源/诊断。
- Produces: Run 级结果预算同时约束字节、估算 Token 和时间；超限结果被截断或写入 artifact，Session 只保存引用、摘要和恢复路径。
- Produces: artifact 使用内容寻址或稳定 dedupe key，能区分相同内容的复用与真正新增文件；清理只删除未被任何 Run trace 引用的临时/孤立 artifact。
- Constraint: artifact 必须是普通文件、相对引用安全、不可读/空内容时明确报错；不把大正文或原始页面快照写入 Session JSONL。

- [ ] **Step 1: 写失败的结果预算测试**

```ts
const result = createToolResult({ content: 'x'.repeat(1000) }, { maxBytes: 100 })
expect(result.truncated).toBe(true)
expect(result.rawResultBytes).toBe(1000)
expect(result.providerContextBytes).toBeLessThanOrEqual(100)
expect(result.estimatedTokens).toBeGreaterThan(0)
expect(Buffer.byteLength(result.content, 'utf8')).toBeLessThanOrEqual(100)
expect(result.terminationReason).toBe('size-limit')
```

增加 UTF-8 中文边界、空结果、artifact 写入失败、大结果恢复、相同内容 dedupe、近似重复和孤立 artifact 清理测试；断言 Run trace 记录 artifact 引用、字节/Token 用量和去重原因，而不是正文全文。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/core/test/tool-results.test.ts packages/run-store/test/store.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现结果信封和 artifact**

按 UTF-8 字节和估算 Token 双上限计算，避免切断多字节字符。artifact 名称去重并防止路径穿越；精确重复按规范化内容 hash 复用，近似重复只标记和降权，不能自动当作同一事实。无法保存 artifact 时返回结构化错误，不静默丢失事实。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/core/test/tool-results.test.ts packages/run-store/test/store.test.ts`
Expected: PASS。

- [ ] **Step 5: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/run-store`
Expected: PASS。获得明确批准后才提交。

### Task 8: 页面快照、分段索引、默认提取与页面可用性

**Files:**

- Create: `packages/tools-webfetch/src/page-quality.ts`
- Create: `packages/tools-webfetch/src/page-snapshot.ts`
- Create: `packages/tools-webfetch/src/segment-index.ts`
- Create: `packages/tools-webfetch/test/page-quality.test.ts`
- Create: `packages/tools-webfetch/test/page-snapshot.test.ts`
- Create: `packages/tools-webfetch/test/segment-index.test.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/src/extract.ts`
- Modify: `packages/tools-webfetch/src/parse.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- Consumes: H1 WebFetch 诊断和 Task 7 的结果信封。
- Produces: 每个 Run 维护一个有界页面快照缓存：同一规范化 URL 和同一抓取策略复用 `snapshotId`，`fetch_page`、`parse_links`、`extract_content` 不重复下载；原始 HTML 只通过 artifact 引用按需恢复。
- Produces: `fetch_page` 默认返回 `snapshotId`、`finalUrl`、title、description、有界正文、导航/链接摘要、分段索引引用、artifact 引用、recall、truncated 和 pageQuality；原始 HTML 不作为默认字段进入模型。
- Produces: 分段索引至少区分正文、标题层级、表格/列表、脚注/附录、元数据、导航和链接；分段保留稳定 ID、字节范围、抽取置信度和恢复引用，供后续按需读取，而不是一次性全部塞入 Provider。
- Produces: `pageQuality` 至少区分 `ok`、`empty`、`captcha`、`anti-bot`、`login-required`、`http-error`；分类只依据可验证页面信号，不做答案判断。
- Constraint: 页面质量只用于排序、重试和诊断，不能因为分类为低质量或正文预算较小就未经记录地丢弃表格、脚注、附录、分页链接或导航。

- [ ] **Step 1: 写失败页面质量测试**

测试 HTML fixture：

- 正常文章 → `ok`，正文包含文章文本，不返回 script/style；
- 含表格、列表、脚注、附录和导航链接的文章 → 正文默认输出有界，但分段索引和 artifact 仍能找到这些区域；
- 同一 URL 连续调用 `fetch_page`、`parse_links`、`extract_content` → 只发生一次页面下载，三次调用共享 `snapshotId`；
- 仅 captcha 表单 → `captcha`；
- “Access denied / verify you are human” 页面 → `anti-bot`；
- 登录表单且正文很少 → `login-required`；
- HTTP 错误或空 body → 对应状态；
- 原始 HTML 很大但正文很短 → 默认结果不超过正文预算，原始 HTML 只在显式 opt-in 时保留/落 artifact。

增加断言 `recall` 至少记录 `fetch`、`extract` 和 `context` 的发现数、保留数、丢弃原因；默认 Provider 结果不得包含完整原始 HTML，但 `artifactRef` 可恢复。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/tools-webfetch/test/page-quality.test.ts packages/tools-webfetch/test/page-snapshot.test.ts packages/tools-webfetch/test/segment-index.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现默认提取和分类**

保持 WebFetch 的 DNS、SSRF、类型、大小和超时安全边界。分类使用标题、正文、表单和短文本等组合信号，并保留 `reason`；避免通过单一关键词误判普通包含 “captcha” 的教程页面。快照缓存必须在 Run 或显式注入的 scope 内释放；分段索引先保存结构再按预算投影，不能先截断全文再假装没有丢内容。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/tools-webfetch/test`
Expected: PASS。

- [ ] **Step 5: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/tools-webfetch`
Expected: PASS。获得明确批准后才提交。

### Task 9: 跨调用去重、预算档位与有界只读并行

**Files:**

- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/core/src/tools/executor.ts`
- Modify: `packages/core/src/agent/types.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/tools-websearch/src/multi.ts`
- Modify: `packages/tools-websearch/src/types.ts`
- Modify: `packages/tools-websearch/src/tool.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Test: `packages/core/test/agent-control.test.ts`
- Test: `packages/core/test/tools.test.ts`
- Test: `packages/tools-websearch/test/multi.test.ts`
- Test: `packages/tools-websearch/test/websearch.test.ts`
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Interfaces:**

- Consumes: Task 7 的 Run 级结果预算、Task 8 的页面快照/分类。
- Produces: `RunBudgetProfile` 支持 `balanced` 和 `high-recall` 两个通用档位，并允许应用显式覆盖 `maxSearches`、`maxFetches`、`maxRedirects`、`maxContextBytes`、`maxContextTokens`、`maxRetrievalRounds`、`maxWallTimeMs`、`maxParallelReadOnlyCalls`；`balanced` 是默认档位。
- Produces: ToolExecutionContext 在单个 Run 内共享有界状态：已见 query、规范化 URL、精确/近似重复、搜索计数、抓取计数、重定向 hops、上下文字节/Token 和时间预算。
- Produces: 重复 query/URL 返回带 `duplicate`/`near-duplicate` 原因的轻量结果，不再次调用外部服务；预算耗尽返回结构化 `budget-exhausted`，不伪造成功。
- Produces: 只有标记为 `parallel-safe` 的只读工具可在独立调用之间使用有界并发；同 host 抓取、限流、依赖调用和写操作保持串行，结果按原始 Tool call 顺序确定性合并。
- Produces: WebSearch 可根据最近后端健康和延迟限制 fan-out；该策略只影响调度，不能删除合法来源或把健康状态写成来源可信度。

- [ ] **Step 1: 写失败的去重和预算测试**

在 AgentLoop 工具夹具中让 Provider 连续请求同 query 两次，断言第二次 WebSearch client 调用次数仍为 1；连续抓取规范化后相同 URL 两次，断言 client 只调用一次。增加近似 query、规范化后相同 URL、不同 fragment/tracking 参数和重定向 hop 的测试；断言 `balanced` 与 `high-recall` 的计数、字节、Token 和时间上限不同，且 trace 记录实际档位。增加：

```ts
expect(result.events).toEqual(
  expect.arrayContaining([
    expect.objectContaining({
      type: 'tool.skipped',
      payload: expect.objectContaining({ reason: 'duplicate' }),
    }),
  ]),
)
```

超过 `maxSearches`/`maxFetches`/`maxRedirects`/`maxContextBytes`/`maxWallTimeMs` 时断言独立终止原因，且 Run 不进入无限循环。构造两个 `parallel-safe` 只读工具和一个串行工具，断言并行调用有上限、串行工具不重叠、完成顺序打乱时最终结果仍按原始 call 顺序写入 Session；不同 Run 的同一个 tool 实例不能共享去重或预算状态。增加两个搜索后端一快一慢的测试，断言后端健康策略会限制 fan-out，但不会删除合法来源或将延迟等同于来源可信度。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/tools.test.ts packages/tools-websearch/test/multi.test.ts packages/tools-websearch/test/websearch.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现 Run 级状态和规范化 key**

query 规范化只做 trim、连续空白折叠和大小写归一；URL 复用现有 canonicalize 规则，并移除 fragment、追踪参数和安全的默认端口。不要把带签名 URL 的查询参数误删或写入 trace。近似重复只生成 `near-duplicate` 诊断并进行有理由的降权/跳过，不能把一个近似结果冒充为精确复用。重定向预算同时约束单次抓取的跳转和 Crawler 的任务级累计 hop。ToolDefinition 默认 `serial`，只有明确声明 `parallel-safe` 的只读工具进入有界并发；结果必须按输入 call 顺序提交。状态在 Run 结束时释放。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/core/test/agent-control.test.ts packages/core/test/tools.test.ts packages/tools-websearch/test/multi.test.ts packages/tools-websearch/test/websearch.test.ts packages/tools-webfetch/test/tools.test.ts`
Expected: PASS。

- [ ] **Step 5: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-websearch -w @crawler-agent/tools-webfetch`
Expected: PASS。获得明确批准后才提交。

### Task 10: 上下文投影与历史工具结果压缩

**Files:**

- Create: `packages/core/src/context/projector.ts`
- Create: `packages/core/test/context-projector.test.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/src/agent/types.ts`
- Modify: `packages/core/src/index.ts`

**Interfaces:**

- Consumes: Task 7 的结果信封和 artifact 引用、Task 9 的上下文预算。
- Produces: AgentLoop 在每次 Provider 请求前用上下文投影生成消息列表；Session 保留完整记录，Provider 只收到预算内的最近消息、确定性摘要、分段引用、导航摘要和旧工具结果引用。
- Produces: 投影按 `balanced` 或 `high-recall` 使用不同分段配额；`high-recall` 提升表格、脚注、附录和导航摘要的可见性，但仍保持字节/Token 上限。
- Produces: 投影不新增 Provider 调用，不丢失最近错误、用户输入、来源 URL、未完成动作和可恢复 artifact/segment 路径；输出顺序与原始消息顺序一致。

- [ ] **Step 1: 写失败的投影测试**

构造一个包含大正文、5 个旧工具结果和 1 个最近工具结果的消息序列，断言：

```ts
const projection = projectContext(messages, { maxBytes: 2000 })
expect(Buffer.byteLength(JSON.stringify(projection.messages), 'utf8')).toBeLessThanOrEqual(2000)
expect(projection.messages.at(-1)).toEqual(messages.at(-1))
expect(projection.omittedToolCalls).toBeGreaterThan(0)
expect(projection.contextComposition.estimatedTokens).toBeGreaterThan(0)
expect(projection.artifacts).toEqual(
  expect.arrayContaining([
    expect.objectContaining({ toolCallId: expect.any(String), artifactId: expect.any(String) }),
  ]),
)
expect(projection.segments).toEqual(
  expect.arrayContaining([
    expect.objectContaining({ kind: 'navigation', ref: expect.any(String) }),
  ]),
)
```

同时断言原始 `session.messages()` 未被修改，系统提示和最近用户输入始终保留，URL/来源和导航不会因压缩被删除；同一输入在相同预算下重复投影结果完全一致；`high-recall` 档位保留更多表格/脚注/附录引用，但不能突破总预算。

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run packages/core/test/context-projector.test.ts`
Expected: FAIL。

- [ ] **Step 3: 实现确定性投影**

优先级固定为：系统提示和当前用户意图 > 最近错误/未完成工具调用 > 来源与引用 > 导航/分页/可恢复 segment 引用 > 最近工具结果摘要 > 更早的正文。超预算时按优先级裁剪，不使用模型摘要；`high-recall` 只改变分段配额，不绕过安全边界或总预算。trace 记录投影前后字节数、估算 Token、省略的 segment、artifact 引用和档位。

- [ ] **Step 4: 运行目标测试**

Run: `npx vitest run packages/core/test/context-projector.test.ts`
Expected: PASS。

- [ ] **Step 5: 运行 Agent 回归**

Run: `npx vitest run packages/core/test/agent-loop.test.ts packages/core/test/agent-streaming.test.ts`
Expected: PASS，正常答案、流式输出、取消和重试行为不变。

- [ ] **Step 6: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core`
Expected: PASS。获得明确批准后才提交。

### Task 11: 来源独立性、有界多阶段检索与提前收束

**Files:**

- Modify: `packages/tools-websearch/src/multi.ts`
- Modify: `packages/tools-websearch/src/types.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/core/src/agent/types.ts`
- Modify: `packages/core/src/events.ts`
- Test: `packages/tools-websearch/test/multi.test.ts`
- Test: `packages/core/test/agent-control.test.ts`

**Interfaces:**

- Consumes: Task 8 的页面质量、Task 9 的预算、Task 10 的投影。
- Produces: 来源排序输入来自搜索结果 rank、页面质量、query 相关性、来源独立性、精确/近似重复惩罚和可选应用注入白名单；来源独立性至少考虑规范化 URL、重定向链、canonical URL、内容 hash、发布域和明显转载关系，不把不同域名当作天然独立来源。
- Produces: 有界多阶段检索：第一轮搜索/抓取产生的新 query、链接或术语可以在显式 `maxRetrievalRounds` 内触发一次后续发现轮次；每轮都受搜索、抓取、时间、字节和 Token 预算约束，不进行无限 reflection 或自动重排整个计划。
- Produces: 达到搜索/抓取/上下文/时间预算或检测到足够可回答证据时，Agent 最多发起一次无工具最终综合请求；Run 记录 `completionReason`/`partial`、实际证据来源、被省略证据和不确定性。

- [ ] **Step 1: 写失败的来源排序测试**

构造重复 URL、同一域名多结果、不同域名高质量结果和反爬页面，断言排序稳定、去重、白名单只作为应用配置、无硬编码权威域名。输出必须保留 provider、rank、domain、quality、sourceIndependence 和排序 reason。再构造两个不同域名但 canonical URL/内容 hash/转载链相同的页面，断言独立性分数下降；构造 canonical URL 不同且内容独立的页面，断言不会被误合并。

- [ ] **Step 2: 写失败的提前收束测试**

让 Provider 在第一次工具结果后返回“可回答”，断言 Agent 不再发起第二次搜索；让页面发现一个新链接后，断言只有在 `maxRetrievalRounds` 允许时发起一次后续轮次，且第二轮耗尽后不会继续搜索；让 budget 在工具结果后耗尽，断言只发起一次无工具最终请求，并返回带 `partial`/预算原因的完成结果，而不是 `max-steps-reached`。最终请求失败时保留原错误、已有来源和省略证据，不伪造答案或声称研究已完成。

- [ ] **Step 3: 运行测试确认失败**

Run: `npx vitest run packages/tools-websearch/test/multi.test.ts packages/core/test/agent-control.test.ts`
Expected: FAIL。

- [ ] **Step 4: 实现排序和收束**

排序函数必须是纯函数、可测试、可解释；不得因为域名未在白名单就丢弃合法来源。多阶段只允许由已验证的发现结果触发一次受预算约束的后续轮次，不能把“模型想继续查”变成无限循环。提前收束只在有可用证据和明确 agent/finish 信号时发生。预算触发的最终请求数量上限为 1，且不能启用工具。H2 不判断 claim 真伪、冲突归属或引用完整性；只确保证据路径可恢复、来源排序可解释和预算语义诚实。

- [ ] **Step 5: 运行目标测试**

Run: `npx vitest run packages/tools-websearch/test/multi.test.ts packages/core/test/agent-control.test.ts`
Expected: PASS。

- [ ] **Step 6: 阶段检查点**

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-websearch`
Expected: PASS。获得明确批准后才提交。

> 执行顺序说明：Task 12 保留为 H2 最终验收门，不重新编号；实际执行顺序为 Task 13、Task 14 → Task 15、Task 16 → Task 12。

### Task 13（H2 扩展）：大页面可恢复抓取与结构化内容类型

> 背景：2026-12-17 的 8 场景测试暴露了“大页面全有或全无”“JSON 被直接拒绝”“确定性
> `response-too-large` 反复重试”“`extract_content` 无匹配静默成功”和默认 `fetch_page` 载荷过重等问题。
> 本任务与 Task 14 可并行开发，但必须在 Task 12 正式前后对照前完成。

**Parallel Ownership（Task 13 会话）：**

- 只修改 `packages/tools-webfetch/**`（含其测试）。
- 不修改 `packages/core/**`、`packages/tools-websearch/**`、`packages/run-store/**`、
  `packages/task-engine/**`、`packages/crawler-agent/**`、`apps/**`。
- 不修改共享进度文档；完成后由单一收口会话更新阶段进度。
- Task 9 的 `AgentLoop` 已经支持 `readOnly: true && parallelSafe: true` 的有界并发和同 host 串行化；
  Task 13 只负责把 `fetch_page` 标为 `parallelSafe: true`，不修改 Agent 调度器。

**Files:**

- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/src/errors.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/src/page-snapshot.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/src/extract.ts`
- Modify: `packages/tools-webfetch/src/page-quality.ts`
- Modify: `packages/tools-webfetch/src/segment-index.ts`
- Modify: `packages/tools-webfetch/src/index.ts`
- Create: `packages/tools-webfetch/src/structured-content.ts`
- Create: `packages/tools-webfetch/src/failure-policy.ts`
- Create: `packages/tools-webfetch/test/structured-content.test.ts`
- Create: `packages/tools-webfetch/test/large-page.test.ts`
- Modify: `packages/tools-webfetch/test/client.test.ts`、`page-snapshot.test.ts`、`tools.test.ts`、`segment-index.test.ts`、`page-quality.test.ts`

**Interfaces:**

- Consumes: Task 7 的结果信封和 artifact、Task 8 的页面快照/分段/页面质量、Task 9 的 Run 状态和重定向预算、Task 10 的上下文投影边界。
- Produces: 支持 `application/json`、`text/plain`、`text/csv`、`application/xml`、`text/xml` 等安全结构化文本；HTML/XHTML 原有行为保持兼容，不支持的类型返回结构化指导。
- Produces: 大页面抓取提供“软/硬”两级预算：直接调用 `WebFetchClient.fetchPage({ maxBytes })` 保持硬失败安全语义；`fetch_page` 工具在 Run 内以模型可见的 `maxBytes` 作为投影软预算、以可配置传输硬上限保护内存和网络；超过软预算但在硬上限内时创建 `partial` 快照，保留有界正文、标题/表格/导航摘要、artifact/segment 恢复引用，不把原始 HTML 放入 Session/Provider；超过硬上限或解析失败时返回确定性失败，并尽可能保留已读部分 artifact。
- Produces: 结构化内容快照带 `kind`（html/json/xml/text/csv）、有界文本/结构摘要和 artifact 引用；JSON/文本不套用 HTML 的 `pageQuality`/`segmentIndex` 语义，不被误判为 `empty` 或 `anti-bot`。
- Produces: `fetch_page` 默认 payload 预算：对 `segmentIndex`、segment 预览和 `navigation` 设置默认字节/条目上限，并返回 `totalSegments`、`returnedSegments`、`segmentsTruncated`、`returnedByKind`、`navigation.totalLinks`/`linksTruncated`，完整索引仍可通过 `snapshot:<id>#index` 或 artifact 恢复；核心正文预算不得被辅助元数据压过。
- Produces: `extract_content` 支持从快照按 selector/heading/anchor 做定向章节提取；selector 无匹配时返回 `matched: false`、`reason: 'selector-no-match'`、`isError: true`，并附 selector 和可用标题/候选区域，不静默返回空成功。
- Produces: `WebFetchDiagnostics` 区分 `failureKind: 'deterministic' | 'transient'`、`retryable` 和 `actionHint`：`response-too-large`（硬上限）、`unsupported-content-type`、`invalid-url`、`unsafe-address`、确定性 HTTP 4xx 不诱导重试；`timeout`、`network-error`、429/5xx 保持 `failureKind: 'transient'`、`retryable: true` 且不写入确定性失败记忆，但同一 Run 内是否再次发起请求仍受 Task 9 `claimFetch` 去重与预算约束。Run 内用 `WeakMap<ToolRunState, ...>` 保存确定性失败记忆，不修改 Core 的 `ToolRunState` 接口；Task 9 的 `claimFetch` 继续阻止同 URL 重复请求，不通过静默绕过去重来制造无限重试。
- Produces: `fetch_page` 声明 `readOnly: true` 和 `parallelSafe: true`；同 host 抓取仍由 Task 9 调度器串行化，`crawl_site` 保持串行。

**Parallel Contract（与 Task 14）：**

- Task 14 在 Step 0 先扩展 `ToolResultSource` 和 RunStore 校验；Task 13 只读消费该契约，不修改 Core/RunStore。
- Task 13 负责 `fetch_page` 的 `parallelSafe` 标记和抓取结果字段；Task 14 负责从 `fetch_page` 现有 payload（`finalUrl`、`redirects`、`title`、`contentDigest`）以及 `ToolResult.sources` 统一归并来源身份；Task 13 不实现跨工具来源合并。
- 两会话在并行期间只跑各自包的目标测试和 typecheck，不并发运行全量 `npm run check`，避免同时写 `dist` 或格式化共享文件。

- [ ] **Step 1: 写失败的结构化内容、大页面恢复与确定性失败测试**

在 `packages/tools-webfetch/test` 增加测试 fixtures：

- 正常 JSON/文本/XML/CSV 页面在安全上限内返回结构化快照，`kind`、有界文本/摘要、artifact 引用完整；不支持的二进制/未知类型返回结构化 `unsupported-content-type` 和 `actionHint`，且 `retryable: false`；
- HTML 页面超过 `fetch_page` 软预算但未超过传输硬上限时返回 `partial: true`、`truncated: true`、`truncationReason`、有界正文/标题/导航/segment 恢复引用和 artifact 引用；原始 HTML 不进入结果正文；`WebFetchClient.fetchPage({ maxBytes })` 直接调用仍保持既有硬上限失败测试；
- 大页面可通过 `extract_content` 按 heading/anchor/selector 读取目标章节；selector 无匹配返回 `matched: false`、`reason: 'selector-no-match'`、`isError: true` 和可用标题；
- 同一 Run 对同一 URL 的确定性失败（硬上限/不支持类型）不重复请求外部服务，返回 `failureKind: 'deterministic'`、`retryable: false`、`actionHint`；可重试的 timeout/network 仍按策略允许重试；
- `fetch_page` 的 `segmentIndex`/`navigation` 不超过默认字节预算，`totalSegments`/`returnedSegments`/`segmentsTruncated`/`returnedByKind` 与完整 `#index` 可恢复性一致；
- 断言 `fetch_page.readOnly === true` 且 `fetch_page.parallelSafe === true`。

Run: `npx vitest run packages/tools-webfetch/test`
Expected: FAIL。

- [ ] **Step 2: 实现结构化内容与部分快照**

在 `structured-content.ts` 实现内容类型识别和确定性有界投影（JSON 结构摘要/有界格式化文本、XML/CSV/纯文本有界文本，JSON/XML 不使用 HTML 解析器）；在 `client.ts`/`page-snapshot.ts` 区分软投影预算和传输硬上限，并对部分内容保留安全诊断、`partial` 标记和恢复信息。不得放松 DNS 固定、SSRF、安全重定向、content-type、超时或流式硬上限。

- [ ] **Step 3: 实现确定性失败策略与定向提取**

在 `failure-policy.ts` 实现确定性/可重试分类、`actionHint` 和 Run 内失败记忆；在 `extract.ts`/`tools.ts` 实现 selector/heading/anchor 的匹配元数据和无匹配结构化失败，不静默返回空成功；保留表格、列表、脚注、附录、分页和导航的可恢复引用。

- [ ] **Step 4: 收紧 fetch_page 默认载荷并标记并行安全**

为默认 `segmentIndex`/segment 预览/`navigation` 增加字节和条目预算及明确的总量/截断字段；确保完整索引仍可从快照恢复；将 `fetch_page` 标记为 `readOnly: true`、`parallelSafe: true`，不修改 Agent 调度器。

- [ ] **Step 5: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-webfetch/test`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch`
Expected: PASS。

- [ ] **Step 6: 阶段检查点与交接**

记录本任务改动、测试数、未包含项和与 Task 14 的共享契约状态；不自行 commit/push/merge。等待 Task 14 完成后由单一会话运行全量 `npm run check` 和 Task 12 机制复测。

### Task 14（H2 扩展）：检索载荷、来源身份与并行收口

> 背景：8 场景测试暴露了搜索 snippet 过长、默认搜索结果 6–8KB、websearch/fetch_page 未实际并行、
> `websearch` 的 URL 型 `sourceId` 与 `fetch_page` 的内容指纹型 `sourceId` 语义不统一，以及
> `segmentIndex` 统计口径需要澄清。本任务与 Task 13 可并行开发。

**Parallel Ownership（Task 14 会话）：**

- 拥有 `packages/tools-websearch/**`、`packages/core/src/tools/types.ts`、
  `packages/core/src/tools/source-identity.ts`、`packages/core/src/agent/agent.ts`、
  `packages/run-store/**` 及对应测试。
- 不修改 `packages/tools-webfetch/**`、`packages/crawler-agent/**`、`packages/task-engine/**`、`apps/**`。
- 不修改共享进度文档；完成后由单一收口会话更新阶段进度。
- Step 0 先落 `ToolResultSource` 和 RunStore 校验的共享契约（约 15–30 分钟），并通知 Task 13 会话；随后独立推进。

**Files:**

- Create: `packages/core/src/tools/source-identity.ts`
- Modify: `packages/core/src/tools/types.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/run-store/src/store.ts`
- Modify: `packages/run-store/src/trace.ts`
- Modify: `packages/run-store/src/types.ts`
- Modify: `packages/tools-websearch/src/tool.ts`
- Modify: `packages/tools-websearch/src/types.ts`
- Modify: `packages/tools-websearch/src/multi.ts`
- Modify: `packages/tools-websearch/src/source-ranking.ts`
- Modify: `packages/tools-websearch/src/index.ts`
- Modify/Create: `packages/core/test/source-identity.test.ts`、`packages/core/test/agent-control.test.ts`、`packages/run-store/test/store.test.ts`、`packages/tools-websearch/test/websearch.test.ts`、`packages/tools-websearch/test/multi.test.ts`

**Interfaces:**

- Consumes: Task 9 的 Run 状态/并行调度器、Task 10 的投影边界、Task 11 的来源排序/提前收束、Task 13 的 `fetch_page` 现有 payload 与 `parallelSafe` 标记。
- Produces: `ToolResultSource` 扩展可选字段：`canonicalUrl`、`redirectChain`、`contentDigest`、`updatedAt`；保留 `sourceId`、`title`、`url`、`finalUrl`、`domain`、`publishedAt`、`snippet`、`provider`、`score`、`rank`。旧记录缺少新字段仍可加载，新字段严格校验。
- Produces: 统一来源身份语义：`sourceId` 是稳定来源标识，`canonicalUrl`/`finalUrl`/`url`/`redirectChain`/`contentDigest` 提供可解释关联；`collectEvidenceSources` 与 RunStore trace 能按 canonical/final/URL/contentDigest 合并“搜索来源”和“抓取内容”，不因 sourceId 形式不同而拆成两个来源；保留每个关联字段供审计。
- Produces: `websearch` 工具支持单条 snippet UTF-8 预算（默认建议 480 字节，可配置）和单次结果总字节预算（默认建议 6,144 字节，可配置）；确定性折叠空白后再截断，不破坏 URL/title；超预算写入完整结果 artifact（有 artifact store 时），返回 `snippetTruncated`/`resultsTruncated`、`rawResultBytes`、`providerContextBytes`、`estimatedTokens` 和 recall 丢弃量。
- Produces: `websearch` 声明 `readOnly: true` 和 `parallelSafe: true`；与 Task 13 的 `fetch_page` 组合后，同一 Step 的独立搜索/抓取受 `maxParallelReadOnlyCalls` 有界并发，同 host 抓取和 `crawl_site` 仍串行，结果按原始 Tool call 顺序合并；无需修改 Agent 调度器。
- Produces: 来源新鲜度增强为可选信号：`publishedAt`/`updatedAt` 缺失时不视为过时；`rankSearchSources` 可接受应用配置的新鲜度权重（默认关闭或 0，不改变现有排序），权威域名只允许应用注入 `preferredDomains`，不在 Core 硬编码官方域名。
- Constraint: 不实现来源冲突判定、claim ledger、引用验证或跨 Run 研究记忆；这些仍属于独立 Research 方案。

**Parallel Contract（与 Task 13）：**

- Task 14 Step 0 只修改 `ToolResultSource`、`packages/core/src/tools/source-identity.ts`（如已创建）和 RunStore 校验；完成后通知 Task 13。Task 13 不修改这些文件。
- Task 14 不修改 `packages/tools-webfetch/src/tools.ts`；`fetch_page` 的 `parallelSafe`、部分内容字段和默认 payload 预算由 Task 13 负责。Task 14 的 evidence collector 只读取 `fetch_page` 现有 payload（`finalUrl`、`redirects`、`title`、`contentDigest`、`sources`）。
- 并行期间只跑本任务相关包测试和 typecheck；Task 13/14 都完成后，由单一收口会话运行全量 `npm run check` 和 T1/T8 机制复测。

- [ ] **Step 0: 先落共享来源契约（最小改动）**

在 `packages/core/src/tools/types.ts` 扩展 `ToolResultSource` 可选字段 `canonicalUrl`、`redirectChain`、`contentDigest`、`updatedAt`；在 `packages/core/src/tools/source-identity.ts` 实现纯函数形式的规范化/合并 key（例如 canonical/final/url/contentDigest 组合）；在 `packages/run-store/src/store.ts` 严格校验新字段并保持旧记录兼容。运行 `npm run typecheck -w @crawler-agent/core -w @crawler-agent/run-store` 和 RunStore 旧记录加载测试，通知 Task 13 会话契约已就绪。

- [ ] **Step 1: 写失败的载荷、来源身份与并行测试**

在 `packages/tools-websearch/test/websearch.test.ts`、`packages/core/test/agent-control.test.ts`、`packages/core/test/source-identity.test.ts`、`packages/run-store/test/store.test.ts` 增加：

```ts
const result = await websearch.execute({ query: 'node', maxResults: 5 }, context)
expect(result.providerContextBytes).toBeLessThanOrEqual(6_144)
expect(result.diagnostics?.snippetTruncated).toBe(true)
expect(websearch.readOnly).toBe(true)
expect(websearch.parallelSafe).toBe(true)
expect(result.sources?.[0]).toEqual(
  expect.objectContaining({
    sourceId: expect.any(String),
    canonicalUrl: expect.any(String),
    contentDigest: expect.any(String),
  }),
)
```

同时覆盖：单条 snippet 超预算截断、总结果超预算且完整结果写入 artifact、UTF-8 中文边界、无 artifact store 时结构化降级、搜索来源与 `fetch_page` 来源通过 canonical/final/contentDigest 合并、不同来源不被误合并、缺失发布时间不降级、旧 RunStore 记录无新字段仍可加载、`websearch`/`fetch_page` 组合并行与同 host 串行（可使用 Task 9 已有夹具并断言工具元数据）。

Run: `npx vitest run packages/tools-websearch/test packages/core/test/agent-control.test.ts packages/core/test/source-identity.test.ts packages/run-store/test`
Expected: FAIL。

- [ ] **Step 2: 实现 snippet/结果预算与来源身份**

在 `websearch` 工具实现确定性 snippet 清理/截断、总字节预算、artifact 保存和投影统计；在 `source-ranking.ts`/`multi.ts` 保留 `canonicalUrl`、`redirectChain`、`contentDigest`、`domain`、`publishedAt`/`updatedAt` 等字段（不硬编码权威域名、不实现冲突判定）；在 `websearch` 工具标记 `readOnly: true`、`parallelSafe: true`。

- [ ] **Step 3: 实现统一来源收集与 trace 持久化**

在 `packages/core/src/tools/source-identity.ts`、`AgentLoop.collectEvidenceSources`、RunStore `trace.ts` 中按 canonical/final/url/contentDigest 合并来源并保留关联字段；RunStore 严格校验新字段，旧记录保持兼容；`fetch_page` 来源由现有 payload 和 `ToolResult.contentDigest` 归并，不修改 WebFetch 文件。

- [ ] **Step 4: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-websearch/test packages/core/test/agent-control.test.ts packages/core/test/source-identity.test.ts packages/run-store/test`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-websearch -w @crawler-agent/run-store`
Expected: PASS。

- [ ] **Step 5: 阶段检查点与交接**

记录本任务改动、测试数、来源身份契约与 Task 13 的接口状态；不自行 commit/push/merge。等待 Task 13 完成后由单一收口会话运行全量 `npm run check` 和 T1/T8 机制复测。

### Task 15（H2 扩展）：检索载荷、预算与上下文效率收口

> 背景：2026-12-18 的 `phase-h-v1` optimized/balanced 本地运行及后续复核显示：Provider 可见工具
> 内容仍重复携带 diagnostics/recall/后端元数据；`balanced`/`high-recall` 只改变 Run 次数上限，未
> 真正改变搜索/抓取载荷；空 `?` URL 的去重键不同；`bytes/4` 对非 ASCII 偏乐观；搜索/抓取/工具
> 超时与 Runner 固定工具 schema 成本尚未统一校准。本任务在 Task 13/14 之后、Task 16 之前顺序执行，
> 只做通用产品能力，不按 Bench、题目或数据集分支。

**Files:**

- Create: `packages/core/src/context/token-estimate.ts`
- Create: `packages/core/src/context/tool-profile-budget.ts`
- Modify: `packages/core/src/context/projector.ts`
- Modify: `packages/core/src/tools/types.ts`、`executor.ts`、`results.ts`、`index.ts`
- Modify: `packages/core/src/agent/agent.ts`
- Modify: `packages/tools-websearch/src/tool.ts`、`multi.ts`、`types.ts`、`duckduckgo.ts`、`tavily.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`、`types.ts`、`client.ts`
- Modify: `packages/tui-core/src/harness.ts`
- Modify: `apps/runner/src/harness.ts`、`search.ts`、`command.ts`
- Create: `packages/core/test/token-estimate.test.ts`
- Modify: `packages/core/test/tools.test.ts`、`context-projector.test.ts`、`tool-results.test.ts`、`agent-control.test.ts`
- Modify: `packages/tools-websearch/test/websearch.test.ts`、`multi.test.ts`
- Modify: `packages/tools-webfetch/test/tools.test.ts`、`large-page.test.ts`
- Modify: `packages/tui-core/test/harness.test.ts`、`apps/runner/test/harness.test.ts`、`search.test.ts`、`command.test.ts`

**Interfaces:**

- Consumes: Task 7 的工具结果预算/artifact、Task 9 的 `ToolRunState`/profile、Task 10 的上下文投影、Task 13/14 的搜索/抓取工具、Runner 适配器和 H1 trace。
- Produces: `resolveToolProfileBudget(profile?: RunBudgetProfileName): ToolProfileBudget`；`ToolProfileBudget` 包含 `maxSearchSnippetBytes`、`maxSearchResultBytes`、`maxSearchTimeoutMs`、`maxFetchTextBytes`、`maxFetchPayloadBytes`、`maxFetchSegments`、`maxFetchNavigationLinks`、`maxFetchNavigationBytes`、`maxFetchSegmentPreviewBytes`、`maxFetchTimeoutMs`、`maxToolTimeoutMs`。返回 `balanced`、`high-recall` 或未提供 profile 时的兼容默认值，初始值固定为：
  - `balanced`：search snippet `320` 字节、search 结果 `4,096` 字节、fetch 正文 `3,000` 字节、fetch 总载荷 `8,192` 字节、fetch segment `12`、navigation link `8`、navigation 字节 `800`、segment preview `64` 字节、search timeout `3,500ms`、fetch timeout `7,500ms`、tool timeout `9,000ms`；
  - `high-recall`：search snippet `640` 字节、search 结果 `8,192` 字节、fetch 正文 `6,000` 字节、fetch 总载荷 `16,384` 字节、fetch segment `24`、navigation link `16`、navigation 字节 `1,600`、segment preview `128` 字节、search timeout `5,000ms`、fetch timeout `10,000ms`、tool timeout `12,000ms`；
  - 无 Run/profile 的直接工具调用保持当前默认量级（search `480`/`6,144`，fetch 正文 `4,000`、总载荷 `12,288`、segment `24`、navigation link `12`），避免破坏兼容调用。
- Produces: `estimateTextTokens(value: string): number`、`estimateSerializedTokens(value: unknown): number` 与 `fitTextToTokenBudget(value: string, options: { readonly maxBytes?: number; readonly maxEstimatedTokens?: number }): { readonly text: string; readonly bytes: number; readonly estimatedTokens: number; readonly truncated: boolean }`。估算器必须确定性、保守处理非 ASCII：ASCII 字节按 `4` 字节/Token，非 ASCII 码点按 `1` Token，向上取整；Provider 实际 usage 仍单独记录，未知 usage 不得写为 0。
- Produces: `websearch` 的 Provider `content` 不再包含 `diagnostics`、`backends`、`sourceIds`、`recall`、`resultEnvelope` 审计对象；只保留 `provider`、`query`、有界 `results`（标题、URL、snippet）和紧凑恢复信息（`truncated`、`snippetTruncated`、`artifactRef`、`droppedResults`）。完整诊断继续放在 `ToolResult.diagnostics`、Session 与 RunStore trace。
- Produces: `fetch_page` 的 Provider `content` 保留任务所需证据与恢复路径：`snapshotId`、`finalUrl`、标题/描述、`text`、`partial`/`truncated`/`truncationReason`、`structuredSummary`、有界 `navigation`/`segmentIndex`、artifact/segment 恢复引用和 `pageQuality.status`；`diagnostics`、`timings`、完整 `pageQuality` 细节、`recall`、`redirects`、`contentLength` 等只放在 `ToolResult.diagnostics`/trace。Provider content 必须同时满足 `maxFetchPayloadBytes`。
- Produces: `canonicalizeToolUrl` 将空查询分隔符规范化掉，使 `https://nodejs.org/dist/index.json` 与 `https://nodejs.org/dist/index.json?` 使用同一去重 key；非空查询和签名参数保持不变。
- Produces: `WebSearchInput.timeoutMs` 与搜索后端真实 Abort 超时；`fetch_page`/`websearch` 从 `context.runState.budget.profile` 读取 payload 与 timeout 上限，显式工具选项可覆盖默认值但不能绕过 profile 上限。`ToolExecutor` 以 `min(runtime timeout, run wall remaining, profile maxToolTimeoutMs)` 作为实际工具超时。
- Produces: `MiniHarnessOptions.toolNames?: readonly string[]`、`RunnerHarnessOptions.toolNames?: readonly string[]` 和 `CRAWLER_AGENT_TOOL_NAMES`（逗号分隔、去重、拒绝未知工具名）。未配置时保留全部现有工具；配置时只向 Provider 暴露并允许执行白名单工具。Task 12 的 baseline/optimized 必须使用相同工具集合。
- Constraint: 不修改 `benchmarks/phase-h-v1` 数据、评分器或 `benchmarks/harness-bench`，不注册 Bench 专属工具或按题目切换 profile。

- [ ] **Step 1: 写失败的载荷分离、URL、profile、Token 与超时测试**

在核心、搜索、抓取和 Runner 测试中至少加入以下断言：

```ts
const fetched = JSON.parse(fetchResult.content)
expect(fetched).not.toHaveProperty('diagnostics')
expect(fetched).not.toHaveProperty('recall')
expect(fetched).not.toHaveProperty('redirects')
expect(fetched.pageQuality).toEqual({ status: 'ok' })
expect(fetched.snapshotId).toEqual(expect.any(String))
expect(fetchResult.diagnostics).toEqual(
  expect.objectContaining({ recall: expect.any(Object), timings: expect.any(Object) }),
)
expect(canonicalizeToolUrl('https://nodejs.org/dist/index.json?')).toBe(
  canonicalizeToolUrl('https://nodejs.org/dist/index.json'),
)
expect(estimateTextTokens('中文'.repeat(100))).toBe(200)
```

同时覆盖：`websearch`/`fetch_page` 的审计字段只存在于 `ToolResult.diagnostics`/trace、Provider `content` 保留 `pageQuality.status`/`truncated`/`partial`/snapshot/artifact/segment 恢复路径；`balanced` 与 `high-recall` 在相同大结果 fixture 下产生不同且有上限的 `providerContextBytes`；空 `?` 与普通 URL 去重、追踪参数被移除但签名参数保留；`maxEstimatedTokens` 对中文和 JSON 内容按新估算器截断；DuckDuckGo/Tavily/Bing 在超时后真正 abort；`CRAWLER_AGENT_TOOL_NAMES` 配置后 `MiniHarness`/Runner 只暴露并允许白名单工具，未配置时工具集合不变。

Run: `npx vitest run packages/core/test/token-estimate.test.ts packages/core/test/tools.test.ts packages/core/test/context-projector.test.ts packages/core/test/tool-results.test.ts packages/core/test/agent-control.test.ts packages/tools-websearch/test packages/tools-webfetch/test packages/tui-core/test/harness.test.ts apps/runner/test`
Expected: FAIL。

- [ ] **Step 2: 分离 Provider content 与审计元数据，并修复空 `?` URL 去重**

在 `websearch`/`fetch_page` 的结果构造中移除 Provider `content` 里的 diagnostics、recall、timings、后端列表、sourceIds、完整 redirect chain 等审计字段，把完整事实继续写入 `ToolResult.diagnostics`（以及已有的 Session/RunStore 路径）；仅保留完成任务所需的证据、状态和恢复引用。修改 `canonicalizeToolUrl`，在移除 fragment、追踪参数和默认端口后，若 URL 只有一个空 `?` 分隔符，则清除该空查询分隔符；非空查询、重复参数和签名参数不得被误删。同步更新 `source-identity` 相关测试，确保规范化变化不会合并不同合法来源。

- [ ] **Step 3: 实现 profile 驱动的载荷预算和总载荷上限**

实现 `tool-profile-budget.ts` 并把 profile 预算接入 `websearch`、`fetch_page` 和 `ToolExecutor`。`websearch` 先按 `maxSearchSnippetBytes` 截断 snippet，再按 `maxSearchResultBytes` 选择结果并保留紧凑恢复引用；`fetch_page` 按 `maxFetchTextBytes`、`maxFetchSegments`、`maxFetchNavigationLinks`/`maxFetchNavigationBytes`、`maxFetchSegmentPreviewBytes` 和 `maxFetchPayloadBytes` 投影，先保留正文和恢复引用，再保留辅助摘要，不能因辅助元数据挤掉正文或 snapshot/artifact 恢复路径。未提供 `runState` 的库调用维持兼容默认值；profile 始终是通用产品配置。

- [ ] **Step 4: 统一 Token 估算、真实超时和 Runner 工具白名单**

实现 `token-estimate.ts`，把 `context/projector.ts`、`tools/results.ts`、`tools/executor.ts`、`agent/agent.ts`、搜索/抓取工具中的 `bytes/4` 和 `maxTokens * 4` 预算换算替换为统一估算器；`maxContextBytes` 与 `maxEstimatedTokens` 必须分别成立，并在 UTF-8 字符边界截断。为 DuckDuckGo/Tavily/Bing 及 `MultiWebSearchClient` 增加可传入的 `timeoutMs` 和真实 Abort；在工具执行上下文把 profile 的 search/fetch/tool timeout 应用到实际请求与执行上限。实现 `MiniHarnessOptions.toolNames`、Runner 的 `CRAWLER_AGENT_TOOL_NAMES` 解析和白名单执行限制，默认保持全部工具；Runner 记录固定工具 schema/上下文字节，供 Task 12 对比。

- [ ] **Step 5: 运行目标测试、类型检查和阶段检查点**

Run: `npx vitest run packages/core/test/token-estimate.test.ts packages/core/test/tools.test.ts packages/core/test/context-projector.test.ts packages/core/test/tool-results.test.ts packages/core/test/agent-control.test.ts packages/tools-websearch/test packages/tools-webfetch/test packages/tui-core/test/harness.test.ts apps/runner/test`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-websearch -w @crawler-agent/tools-webfetch -w @crawler-agent/tui-core -w @crawler-agent/runner`
Expected: PASS。

Run: `npm run check`
Expected: PASS。记录本任务测试数、profile 值和已知取舍；不自行 commit/push/merge，不更新阶段进度日志，等待 Task 16 完成后统一写入。

### Task 16（H2 扩展）：大 JSON/文本/CSV/XML 定向提取与范围恢复

> 背景：Task 13 已能读取和缓存大 JSON/文本/CSV/XML，但 `extract_content` 对非 HTML 只能返回前缀或
> 整段有界文本，模型无法从已抓取快照中按路径、行或字节范围恢复目标片段，容易重复抓取整页。本任务
> 依赖 Task 15 的 snapshot/artifact 边界和 profile payload 预算，顺序执行，不修改 Bench 数据。

**Files:**

- Create: `packages/tools-webfetch/src/range-extraction.ts`
- Create: `packages/tools-webfetch/test/range-extraction.test.ts`
- Modify: `packages/tools-webfetch/src/page-snapshot.ts`
- Modify: `packages/tools-webfetch/src/tools.ts`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/src/index.ts`
- Modify: `packages/tools-webfetch/test/structured-content.test.ts`、`large-page.test.ts`、`tools.test.ts`、`page-snapshot.test.ts`

**Interfaces:**

- Consumes: Task 13 的 `PageSnapshotCache`、`structured-content.ts`、`fetch_page` snapshot/artifact、Task 15 的 profile payload 上限和 Token 截断工具。
- Produces: `PageSnapshotCache.getRawContent(snapshotId: string): string | undefined`，返回 HTML 或结构化内容原始正文；`getRawHtml` 保留为兼容别名。重复调用只读内存快照，不发起网络请求。
- Produces: `extractStructuredRange(input: StructuredRangeExtractionInput): StructuredRangeExtractionResult`，输入包含 `rawContent`、`contentKind`（json/text/csv/xml）、`snapshotId`、可选 `jsonPath`、`xmlPath`、`lineStart`、`lineEnd`、`byteStart`、`byteEnd`、`keyword`、`contextLines`、`includeHeader`、`maxBytes`；输出包含 `matched`、`text`、`reason`（`json-path-no-match`、`xml-path-no-match`、`keyword-no-match`、`line-range-out-of-bounds`、`byte-range-out-of-bounds`、`invalid-path`、`invalid-range`、`empty-extraction`）、`contentKind`、`path`、`range`（`{ unit: 'bytes' | 'lines' | 'rows'; start: number; end: number; total: number; adjusted: boolean }`）、`truncated`、`recoveryRef`、`available`。
- Produces: 定向提取语义：
  - JSON `jsonPath` 支持 `$`、`.key`、`['key']`、`[index]`（0-based）和组合路径；不支持通配符/过滤器，非法路径返回 `invalid-path`；
  - 文本支持 1-based 闭区间行号、0-based 半开 UTF-8 字节范围、或 `keyword` 加 `contextLines` 窗口；字节边界落在多字节字符内时向合法边界调整并记录 `adjusted: true`，空或越界返回结构化失败；
  - CSV 行范围按逻辑记录计数（引号内换行不拆行，表头为第 1 行），`includeHeader: true` 时在非第 1 行范围前附带表头；
  - XML `xmlPath` 支持 `/root/child[0]/name` 形式的本地元素名和 0-based 同名索引，保留原始 XML 片段；
  - 未指定定向参数时保持现有有界全文提取兼容行为；任何未命中、越界、非法参数或空提取都返回 `isError: true`、`errorCode: 'not-found' | 'invalid-input'` 和稳定 `reason`，不得静默空成功。
- Produces: `extract_content` 的 Provider 可见定向结果使用有界 JSON 信封（`matched`、`contentKind`、`path`、`text`、`range`、`truncated`、`recoveryRef`），不使用 `diagnostics`/`recall`/timings 等审计字段；详细信息写入 `ToolResult.diagnostics`。默认最大输出为 profile 的 `maxFetchTextBytes`，且不得超过 `maxBytes`。
- Produces: `recoveryRef` 使用稳定快照引用（如 `snapshot:<id>#json=...`、`snapshot:<id>#bytes=...`、`snapshot:<id>#lines=...`、`snapshot:<id>#rows=...`、`snapshot:<id>#xml=...`），供后续 `extract_content` 针对同一 `snapshotId` 缩小范围恢复。
- Constraint: 不把完整原始大 JSON/文本/CSV/XML 放入 Session/Provider；不实现任意 XPath、完整 JSONPath、表达式执行或外部解析服务；不修改 `benchmarks/phase-h-v1` 数据。

- [ ] **Step 1: 写失败的 JSON 路径、文本范围、CSV/XML 与恢复测试**

在 `range-extraction.test.ts` 和 `tools.test.ts` 中使用内联 fixture，至少覆盖：

```ts
const result = await extractTool.execute(
  { snapshotId, jsonPath: '$[0].version', maxBytes: 256 },
  context,
)
expect(result.isError).not.toBe(true)
expect(JSON.parse(result.content)).toMatchObject({
  matched: true,
  path: '$[0].version',
  text: 'v20.0.0',
  truncated: false,
})
expect(result.diagnostics).toEqual(
  expect.objectContaining({ matched: true, contentKind: 'json', path: '$[0].version' }),
)
```

同时覆盖：Node.js release index 形状的大 JSON 可按路径/数组项提取，缺失路径返回结构化失败；Unicode `NameAliases.txt` 的行范围、byte 范围、关键词窗口和中文/emoji 多字节边界均返回合法 UTF-8；CSV 引号内逗号/换行不拆行、表头附带正确；XML 嵌套同名元素按 `xmlPath` 返回原始片段；未命中/越界/非法路径/空提取均为 `isError: true`；超 `maxBytes` 时 UTF-8 安全截断并返回 `recoveryRef`；`fetch_page` 后连续两次 `extract_content` 不增加 mock fetch 调用次数。

Run: `npx vitest run packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/structured-content.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/page-snapshot.test.ts`
Expected: FAIL。

- [ ] **Step 2: 实现快照原始内容读取与纯函数范围提取器**

在 `page-snapshot.ts` 增加 `getRawContent`（保留 `getRawHtml` 兼容），确保结构化内容原始正文在缓存淘汰前可读。在 `range-extraction.ts` 实现 JSON 路径、文本行/字节/关键词窗口、CSV 逻辑记录和 XML 简单路径的纯函数提取；统一处理 1-based/0-based 语义、UTF-8 字节边界、空输入、越界、最大字节截断和稳定恢复引用。解析失败不得把错误当空文本返回。

- [ ] **Step 3: 接入 `extract_content` 参数、profile 预算和结构化失败**

扩展 `extract_content` 的 JSON schema 与执行路径：按 `snapshotId` 从缓存读取原始内容，不触发 `WebFetchClient`；根据 `contentKind` 将定向参数分派到范围提取器；未指定定向参数时保留既有全文提取行为。将有界定向结果的 `matched`/`contentKind`/`path`/`text`/`range`/`truncated`/`recoveryRef` 写成 Provider 可见 JSON 信封；完整 diagnostics、可用路径/标题/标签等审计信息写入 `ToolResult.diagnostics`；失败返回 `isError: true` 和明确的 `errorCode`/`reason`，不返回空成功。

- [ ] **Step 4: 运行目标测试与类型检查**

Run: `npx vitest run packages/tools-webfetch/test/range-extraction.test.ts packages/tools-webfetch/test/structured-content.test.ts packages/tools-webfetch/test/large-page.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-webfetch/test/page-snapshot.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/tools-webfetch -w @crawler-agent/core`
Expected: PASS。

- [ ] **Step 5: 全量检查、Task 15–16 阶段收口与进度日志更新**

Run: `npm run check`
Expected: PASS；记录实际 workspace/测试数量和 Task 15–16 的已知限制。仅当 Task 15 与 Task 16 均完成并通过验证后，再更新 `docs/progress/0017-phase-h-observability-efficiency.md`，记录两项完成内容、测试证据和未执行项；不自行 commit/push/merge。Task 12 的正式对照在本步骤之后由用户确认执行。

### Task 12: H2 前后对照与阶段验收

> 前置条件：Task 13、Task 14、Task 15、Task 16 完成，Runner Task 5 已恢复，且 baseline/optimized 使用同一份 Runner 协议、trace 适配和 Runner-only Task 15 配置。正式对照前冻结两侧代码快照，不在脏工作区混跑；Task 12 是 H2 最终验收门，不阻塞 Task 13–16 开发。

**Files:**

- Modify: `docs/progress/0017-phase-h-observability-efficiency.md`
- Modify: `docs/current-status.md`（仅在 H2 验收完成后）
- Modify: `docs/architecture.md`（记录最终落地边界）
- Modify: `docs/development-guide.md`、`docs/current-roadmap.md`（记录实际完成范围和剩余边界）
- Modify: `README.md`（仅当用户可见行为/配置发生变化）
- Create/Modify: `benchmarks/local-bench/**`（通用本地启动、评分与汇总工具，支持 `--dataset <dir>`；不得修改 `benchmarks/phase-h-v1/cases.jsonl`、`gold.jsonl`、`manifest.json`）
- Do not commit: `benchmarks/harness-bench`（本地可执行文件；只记录实际路径、版本或 hash）

**Interfaces:**

- Consumes: H1 的 trace 验收、Task 7–16 的产品优化与扩展补强、Runner Task 5 的协议/trace 适配。
- Produces: Task 15/16 的 payload 分离、profile 预算、Token 估算、超时、Runner 工具集合和大内容定向提取证据。
- Produces: 同一官方 Harness Bench、同一模型、同一网络环境下的 baseline 与 optimized 原始数据、失败样本和结论。
- Produces: `benchmarks/phase-h-v1` 20 题本地专项数据：结构化内容、大型规范、结构化字段、来源冲突、中文网页和时效性问题的 baseline/optimized 原始结果与评分摘要。
- Produces: 提取/上下文召回、导航发现、artifact 可恢复性、并行确定性和预算档位行为的独立验收记录；不使用最终答案自证召回。

- [ ] **Step 0: Task 13–16 机制诊断复测**

正式对照前在最终代码快照上复测 2026-12-17 报告中的 T1–T8 场景，并复测 Task 15/16 的载荷、URL、Token/超时和定向提取补强。Task 13/14 收口已提供的离线 T1/T5–T7/T8 证据先归档，若最终 Runner/Task13–16 代码再变则只重跑受影响场景；同时把 T2–T4 映射到具体测试文件或机制记录。确认：

- T8：`https://example.com/`、`?utm_source=test#frag` 等规范化重复 URL 不再重复下载；
- T1：同一 Step 的 `websearch` 与 `fetch_page` 在都声明为只读并行安全时可按预算并发，结果顺序稳定；
- T5–T7：大页面可通过部分快照/定向章节提取恢复，或返回明确的确定性失败与下一步建议，不反复调大 `maxBytes`；
- JSON/文本/XML 等结构化内容可安全读取，不支持类型有结构化提示；
- `extract_content` 无匹配返回结构化失败而不是空成功；
- `fetch_page`/`websearch` 默认载荷在字节预算内，`segmentIndex` 总量/截断口径清晰，snippet 不无限膨胀；
- 步数/预算耗尽时 Task 11 的单次无工具最终综合与 `partial`/`evidence` 语义生效，不再返回 undefined。
- 空 `?` 与普通 URL 使用同一去重 key，签名参数不被误删；
- `websearch`/`fetch_page` 的 Provider `content` 不再携带 diagnostics、timings、后端列表、`sourceIds`、`recall` 或完整 redirect chain，但 `ToolResult.diagnostics`/trace 仍完整；
- `balanced`/`high-recall` 真正改变搜索/抓取载荷和超时上限，Token 估算与 Provider 实际 usage 分开报告；
- `extract_content` 能从同一 `snapshotId` 对 JSON/文本/CSV/XML 按路径/范围恢复，且不重新下载。

该步骤只做机制诊断，不替代 Step 1–3 的同 Bench、同模型、同网络正式对照，也不能用来宣称 30% 降幅。

- [ ] **Step 1: 建立优化前基线**

从 `e44fbed` 创建独立 baseline worktree，应用同一份 Runner Task 5 协议/trace 适配、Runner-only Task 15 变更和 `toolTimeoutMs`，不带入 Task 9–16 产品改动。记录 worktree 路径、`git rev-parse HEAD`、工作区 dirty 状态或 patch hash、实际 `harness-bench` 路径/hash、`HARNESS_BENCH_HOME`、`CRAWLER_AGENT_TOOL_NAMES` 和 Runner 工具集合。

用同一官方 Harness Bench 执行 baseline，并运行 `benchmarks/local-bench/run-local.ts --dataset benchmarks/phase-h-v1` 保存 20 题本地结果。记录 run_id、每题 Token、总耗时、搜索/抓取次数、Provider attempts、页面分类、错误分类、原始结果大小、进入 Provider 大小、上下文组成、分段时间、来源独立性和答案评分；保存原始 trace 和 artifact 索引，不只保存汇总。

- [ ] **Step 2: 执行优化后对照**

H2 实现完成后冻结 optimized 代码快照，使用与 baseline 相同的 Runner 代码、命令、`CRAWLER_AGENT_TOOL_NAMES`、工具集合和数据 ID 再跑；官方 Bench 分别记录默认 profile 与 `high-recall`，Runner 六参数 CLI 不变，档位通过 `CRAWLER_AGENT_BUDGET_PROFILE=balanced|high-recall` 传入。再用同一本地工具运行 `benchmarks/phase-h-v1` optimized 结果。凭据只通过临时环境传递；`HARNESS_BENCH_HOME` 使用明确目录并记录。不得修改 Bench 数据、评分标准或题目顺序来制造提升，也不得只给优化侧缩小工具 schema 或放宽超时。

- [ ] **Step 3: 审核硬门槛**

逐项确认：

- `output_error === 0`；
- 答案正确率不低于 baseline；
- Token 和总耗时按同题配对口径，中位数相对 baseline 降低至少 `30%`；同时报告全量中位数、逐题降幅中位数、IQR/重复运行方差和未知 usage 数量；`not-reported` 不得当成 0；
- official Bench 和 `phase-h-v1` 均保留每题原始结果、trace、错误分类和人工/规则评分数据；失败题不得从正确率门禁中静默剔除；
- `balanced` 下重复 query/fetch、anti-bot/空页面、timeout、重定向 hop、预算耗尽和 artifact 使用均有 trace 证据；
- provider 可见工具 `content` 不含 diagnostics/timings/后端列表/sourceIds/recall/完整 redirect chain，审计信息仍可从 `ToolResult.diagnostics`、Session 和 trace 恢复；
- `balanced`/`high-recall` 的搜索/抓取载荷、segment/navigation 数量和超时确实不同，Token 估算与实际 Provider usage 的偏差有记录且不把 unknown 当 0；
- 空 `?` URL 不重复下载；大 JSON/文本/CSV/XML 可按路径/范围从同一 snapshot 恢复且不增加网络请求；
- `high-recall` 下表格、列表、脚注、附录、分页入口和导航链接的发现/保留/恢复独立测试通过，不能仅因正文抽取或上下文压缩而静默丢失；
- search/fetch/extract/context 各阶段有发现数、保留数、丢弃原因和可恢复路径；证据召回不因 Token 降低而明显下降；
- 只读并行结果顺序稳定，同 host 抓取保持串行，没有因并行导致限速绕过或副作用；
- Task→Run→Step→Provider attempt→Tool call→Source 关联和 trace 重建测试通过；
- 产品代码无 Bench/题目特判；
- H2 未实现 claim ledger、冲突判定、引用验证或 Research Agent 的最终可信答案语义；
- 大结果未进入 Session 全量正文。

网络噪声导致指标不稳定时，重复有效样本并记录方差；不能在没有证据时宣称 `30%` 达成。

- [ ] **Step 4: 运行全量检查**

Run: `npm run check`
Expected: PASS；另运行 Runner 专项 `npm run typecheck -w @crawler-agent/runner`、`npx vitest run apps/runner/test`、Task 15/16 专题测试（`packages/core/test/token-estimate.test.ts`、`packages/tools-webfetch/test/range-extraction.test.ts`）和 `benchmarks/local-bench` 测试，记录实际 workspace/测试数量。

- [ ] **Step 5: 更新文档和阶段日志**

写入 H2 实际完成内容、未包含内容、测试数量、baseline/optimized 原始数据与汇总、失败样本、`phase-h-v1` 本地专项结果、遗留风险、最终公共配置和兼容性变化。记录实际使用的 `harness-bench` 二进制路径/hash，但不提交该二进制。只更新当前文档，不修改 `docs/archive/**`。

- [ ] **Step 6: H2 决策门**

向用户提交 H1/H2 完整验收摘要。获得明确批准后才更新阶段状态、提交或进入阶段 I。

## H3：v1 回归暴露的 P0 收口（2026-12-19 补入）

> 背景：2026-12-19 对 Task 15/16 后的代码重新执行 `phase-h-v1` optimized/balanced，发现 Token
> 中位数已明显下降（15,360.5 → 10,164.5），但墙钟回退、`extract_content` 大量调用未命中、
> `fetch_page` 超时未在端到端结构化收口，且 Runner 工具 schema 固定成本上升。以下四项是本轮
> P0 发现，作为 H2 之后的增量产品收口写入计划；H3 不重新定义 H2 Task 12 的验收状态，H3 的收益
> 必须单独用新的 v1/v2 对照记录，不能回填或冒充已有 H2 Task 12 结果。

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

- [ ] **Step 1: 写失败的 HTML 范围提取与 artifactRef 语义测试**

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

- [ ] **Step 2: 实现 HTML 可见文本范围提取和字段语义分离**

在 `range-extraction.ts` 为 HTML 可见文本复用行/字节/关键词窗口算法；在 `tools.ts` 将 HTML 的 `keyword`/行/字节参数路由到该路径，保留最近 HTML 的 selector/heading/anchor 行为；调整 `fetch_page` Provider 内容和 ToolResult diagnostics 的字段命名，确保只有真实 artifact store ref 进入可读 `artifactRef`。同步更新工具 description 和错误 `actionHint`，避免模型再把 `contentFingerprint` 当 `snapshotId` 或 `artifactRef`。

- [ ] **Step 3: 运行目标测试与类型检查**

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

- [ ] **Step 1: 写失败的大 JSON 字段投影与分页测试**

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

- [ ] **Step 2: 实现 JSON 字段投影和显式分页游标**

在 `range-extraction.ts` 的 JSON 数组/对象分支先完成 item 选择，再按 `fields` 投影；分页预算按投影后的序列化结果计算；在结果中填入 `nextItemStart`，并保持 `range`、`hasMore`、`nextRange`、`nextRecoveryRef` 一致。`tools.ts` 增加 `fields` schema 和 description，限制其为顶层字段数组，并在最终 envelope 上继续执行 `maxBytes` 约束。

- [ ] **Step 3: 运行目标测试与类型检查**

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

- [ ] **Step 1: 写失败的悬挂 fetch/body 与结构化超时测试**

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

- [ ] **Step 2: 实现端到端硬截止时间和资源释放**

在 `client.ts` 以 profile timeout 为绝对截止时间，覆盖 DNS、请求、响应体读取和 dispatcher 关闭；在 `tools.ts` 保留结构化 `WebFetchError` 诊断，必要时避免 ToolExecutor 提前以泛化超时覆盖它。不要改变安全校验、redirect budget 或现有错误分类。

- [ ] **Step 3: 运行目标测试与类型检查**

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

- [ ] **Step 1: 写失败的 profile 预算与 schema 大小测试**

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

- [ ] **Step 2: 收紧提取预算并压缩工具描述**

增加 `maxExtractBytes`、接入 `extract_content` 默认预算；压缩 `extract_content` 参数描述，保持字段名、语义和默认值不变；在 H1 trace/本地 v1 汇总中保留 `toolSchema` 字节测量，不把 schema 压缩做成 Bench 特判。

- [ ] **Step 3: 运行目标测试、类型检查和 H3 阶段检查点**

Run: `npx vitest run packages/core/test/tool-profile-budget.test.ts packages/tools-webfetch/test/tools.test.ts packages/tools-websearch/test/websearch.test.ts`
Expected: PASS。

Run: `npm run typecheck -w @crawler-agent/core -w @crawler-agent/tools-webfetch -w @crawler-agent/tools-websearch`
Expected: PASS。

Run: `npm run check`
Expected: PASS。记录 H3 目标测试数、schema 字节数和未执行的真实模型对照；不自行 commit/push/merge。

> H3 执行顺序：H3-Task 1 → H3-Task 2 → H3-Task 3 → H3-Task 4。H3-Task 1/2 共享 `range-extraction.ts`/`tools.ts`，不得并行；H3 完成后先用 `phase-h-v1` 重跑验证，再按用户确认运行 `phase-h-v2`；H3 不修改 benchmark 数据、不把单次题目结果写进产品逻辑。

---

## Verification Matrix

| 能力                          | 主要测试                                                                                                                                                         | 验收证据                                                               |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| usage 未知/零值               | `packages/core/test/observability-contract.test.ts`                                                                                                              | trace 中按 Run/attempt 列出状态                                        |
| trace 版本/权威来源           | `packages/core/test/observability-contract.test.ts`、`packages/run-store/test/*.test.ts`                                                                         | schemaVersion、派生来源和旧记录兼容                                    |
| 关联标识                      | `packages/core/test/agent-loop.test.ts`、`packages/task-engine/test/scheduler.test.ts`                                                                           | Task→Run→Step→attempt→Tool→Source 可追溯                               |
| Provider 重试/delta           | `packages/core/test/agent-retry.test.ts`、`packages/core/test/agent-streaming.test.ts`                                                                           | attemptId 贯穿 started/delta/usage/failed/completed                    |
| 上下文组成/分段时间           | `packages/core/test/observability-contract.test.ts`、`packages/tools-webfetch/test/*`                                                                            | 提示、消息、schema、结果、投影和网络/解析耗时均有记录                  |
| max steps                     | `packages/core/test/agent-loop.test.ts`                                                                                                                          | 事件与 Run 终态一致                                                    |
| 脱敏                          | Core、RunStore、Runner 测试                                                                                                                                      | 持久文件、trace、artifact 索引和 stdout 无 secret                      |
| 搜索/抓取召回                 | `packages/tools-websearch/test/*.test.ts`、`packages/tools-webfetch/test/*.test.ts`                                                                              | timeout、fallback、空结果、发现数、保留数和丢弃原因                    |
| 页面诊断                      | `packages/tools-webfetch/test/page-quality.test.ts`                                                                                                              | HTTP/empty/captcha/login/anti-bot 分类                                 |
| 页面快照/分段/导航            | `packages/tools-webfetch/test/page-snapshot.test.ts`、`segment-index.test.ts`                                                                                    | 共享快照、表格/脚注/附录/分页/导航可恢复                               |
| 工具结果预算                  | `packages/core/test/tool-results.test.ts`                                                                                                                        | 字节、Token、截断、artifact 和 dedupe                                  |
| 跨调用去重                    | `packages/core/test/agent-control.test.ts`                                                                                                                       | 同 Run 不重复 query/URL，精确/近似重复可区分                           |
| 预算档位/时间预算             | `packages/core/test/agent-control.test.ts`、`tools.test.ts`                                                                                                      | balanced/high-recall 配置生效，时间与次数均有上限                      |
| 上下文投影                    | `packages/core/test/context-projector.test.ts`                                                                                                                   | Provider 上下文有界、导航/artifact 可恢复、Session 不变                |
| 来源排序/独立性               | `packages/tools-websearch/test/multi.test.ts`                                                                                                                    | 去重、相关性、独立性、重复惩罚，无硬编码权威域名                       |
| 多阶段检索                    | `packages/core/test/agent-control.test.ts`                                                                                                                       | 最多一次显式后续轮次，预算耗尽不无限循环                               |
| 只读并行                      | `packages/core/test/tools.test.ts`                                                                                                                               | 有界并发、串行隔离、确定性合并                                         |
| 提前收束                      | `packages/core/test/agent-control.test.ts`                                                                                                                       | 一次无工具最终请求，partial 和证据省略语义明确                         |
| 大页面部分恢复                | `packages/tools-webfetch/test/large-page.test.ts`、`tools.test.ts`                                                                                               | 软/硬预算、partial 快照、artifact 和章节恢复                           |
| 结构化内容类型                | `packages/tools-webfetch/test/structured-content.test.ts`、`client.test.ts`                                                                                      | JSON/文本/XML/CSV 有界读取，不支持类型结构化提示                       |
| 确定性失败策略                | `packages/tools-webfetch/test/client.test.ts`、`tools.test.ts`                                                                                                   | deterministic/transient 区分，不重复 `response-too-large`              |
| 默认载荷预算                  | `packages/tools-webfetch/test/tools.test.ts`、`packages/tools-websearch/test/websearch.test.ts`                                                                  | segment/navigation/snippet/总结果预算与截断标记                        |
| 工具错误语义                  | `packages/tools-webfetch/test/tools.test.ts`                                                                                                                     | `extract_content` 无匹配结构化失败，不静默成功                         |
| 来源身份统一                  | `packages/core/test/source-identity.test.ts`、`packages/run-store/test/store.test.ts`                                                                            | sourceId/canonical/final/hash/domain 合并与旧记录兼容                  |
| 混合只读并行                  | `packages/core/test/agent-control.test.ts`、`packages/tools-webfetch/test/tools.test.ts`、`packages/tools-websearch/test/websearch.test.ts`                      | websearch+fetch_page 有界并发、同 host 串行、顺序稳定                  |
| Provider 载荷分离             | `packages/core/test/tools.test.ts`、`packages/tools-websearch/test/websearch.test.ts`、`packages/tools-webfetch/test/tools.test.ts`                              | content 不含审计元数据，diagnostics/trace 完整保留                     |
| 空 `?` URL 去重               | `packages/core/test/tools.test.ts`、`packages/core/test/source-identity.test.ts`                                                                                 | 空查询分隔符归一，签名参数和非追踪 query 保留                          |
| 工具 profile 预算             | `packages/core/test/tools.test.ts`、`context-projector.test.ts`、`packages/tools-websearch/test/websearch.test.ts`、`packages/tools-webfetch/test/tools.test.ts` | balanced/high-recall 实际改变载荷、segment/navigation 和超时           |
| Token 估算/超时               | `packages/core/test/token-estimate.test.ts`、`packages/tools-websearch/test/multi.test.ts`、`apps/runner/test/*.test.ts`                                         | 非 ASCII 保守估算、真实 abort、unknown usage 不伪装为 0                |
| Runner 工具集合               | `packages/tui-core/test/harness.test.ts`、`apps/runner/test/harness.test.ts`、`apps/runner/test/command.test.ts`                                                 | 可配置白名单、默认不丢工具、baseline/optimized 配置一致                |
| 定向范围提取                  | `packages/tools-webfetch/test/range-extraction.test.ts`、`structured-content.test.ts`、`large-page.test.ts`                                                      | JSON 路径/文本范围/CSV/XML 无重下载，越界或未命中结构化失败            |
| Runner 输出                   | `apps/runner/test/*.test.ts`                                                                                                                                     | 标记/JSON/trace 合法，`output_error` 可归因                            |
| 本地 Phase H 数据             | `benchmarks/local-bench/*.test.ts`                                                                                                                               | 通用本地运行、答案规则评分、trace/usage 汇总和脱敏                     |
| H3 HTML 提取/artifactRef 语义 | `packages/tools-webfetch/test/large-page.test.ts`、`range-extraction.test.ts`                                                                                    | HTML keyword/行/字节提取，只有真实 `.artifacts/...` 才暴露 artifactRef |
| H3 JSON 字段投影/分页         | `packages/tools-webfetch/test/range-extraction.test.ts`、`large-page.test.ts`                                                                                    | `fields`、`nextItemStart`、大数组无重复抓取且不超预算                  |
| H3 fetch 端到端超时           | `packages/tools-webfetch/test/client.test.ts`、`tools.test.ts`                                                                                                   | profile timeout 返回结构化 WebFetch 诊断，不落到泛化 tool timeout      |
| H3 schema/提取预算            | `packages/core/test/tool-profile-budget.test.ts`、`packages/tools-webfetch/test/tools.test.ts`                                                                   | `maxExtractBytes`、schema 字节目标和 baseline/optimized 一致工具集合   |
| 全量回归                      | `npm run check`                                                                                                                                                  | 格式、类型、测试、构建全部通过                                         |

## Execution Notes

- H1 Task 1 的公共类型名称是规划名称；实现者应先让契约测试通过，再统一从 `packages/core/src/index.ts` 导出，禁止在多个包复制类型。
- 任何新增事件都必须同时更新事件类型、AgentLoop 发射点、RunStore 严格校验、Task 汇总和测试；不得只改消费者。
- 任何新增持久字段都必须提供旧记录加载测试。
- trace 始终是 Session/Events/Result 的派生、可重建视图；任何只能从 trace 读取、无法从权威文件重建的事实都视为设计缺陷。
- `attemptId` 必须在真正发起 Provider 请求时生成并贯穿流式 delta；不得从时间戳、消息顺序或重试次数反推。
- 页面质量和上下文预算只能影响排序、投影和诊断；表格、列表、脚注、附录、分页入口和导航必须保留可恢复引用，不能静默删除。
- `balanced` 与 `high-recall` 是通用产品配置，不是 Bench 模式；任何 Budget 或 profile 都不得按题目、数据集或评分器分支。
- 只有显式声明为 `parallel-safe` 的独立只读调用可以有界并发；同 host 抓取、限流、依赖调用、写操作和 Crawler 状态更新保持串行。
- H2 可以为最终综合准备更好的证据和召回，但不得实现 claim ledger、来源冲突判定、引用验证、跨 Run 研究记忆或最终答案可信度认证；这些只属于独立 Research 方案。
- H2 的性能收益必须先由 H1 trace 证明来源，再进入实现；不能只看总 Token 猜测。
- 每完成一个 Task，先运行目标测试和类型检查，再请求用户批准 Git 操作；不要自行提交。
- `benchmarks/harness-bench` 是本地可执行文件，不提交 Git；Task 12 记录实际路径、版本或 hash。
- Task 12 的 baseline 代码状态固定为 `e44fbed` + Runner Task 5 协议/trace 适配 + Runner-only Task 15 配置；该口径衡量 Task 9–16 的收益，不宣称是纯 H1 到完整 H2 的隔离对照。
- Task 13/14 并行开发按文件所有权切分：Task 13 只改 `packages/tools-webfetch/**`；Task 14 只改 `packages/core/src/tools/types.ts`、`packages/core/src/tools/source-identity.ts`、`packages/core/src/agent/agent.ts`、`packages/run-store/**`、`packages/tools-websearch/**` 及其测试。双方不得修改对方文件。
- Task 14 Step 0 先落 `ToolResultSource` 扩展字段和 RunStore 校验契约并通知 Task 13；Task 13 只读消费，不修改 Core/RunStore。
- 并行期间各自运行本包测试和 typecheck，不在两个会话同时运行 `npm run check`（避免并发写 `dist`/格式化共享文件）；两者完成后由单一收口会话运行全量检查。
- 大页面/部分内容只保存有界投影与 artifact 引用，不把原始 HTML 或完整大 JSON 放入 Session/Provider；失败或截断必须保留可恢复路径和明确终止原因。
- 成功 URL 去重与确定性失败记忆分离：Task 9 的 `claimFetch` 在 Run 内阻止同 URL 重复请求；Task 13 不得通过静默绕过去重制造无限重试，也不得把确定性失败伪装成可重试网络错误。
- 权威来源只能通过应用注入配置参与排序；来源冲突判定、引用验证、claim ledger 仍属于独立 Research 方案，不并入 H2 Task 13/14。
- Task 15 和 Task 16 必须顺序执行：Task 15 先完成任务 7–14 之后的载荷、预算、Token/超时和 Runner 固定成本收口，Task 16 再在相同 snapshot/artifact 与 profile 预算边界上增加定向提取；两者都修改 `packages/tools-webfetch/src/tools.ts`，不得并行开发。
- Provider 可见 `content` 与审计 `diagnostics` 的分离是硬约束：可以移除重复元数据以节省 Token，但不能删除 trace/Session 中的诊断、recall、artifact/snapshot 恢复路径或未知 usage 语义。
- Token 估算器是保守的确定性预算工具，不是 Provider 的真实 tokenizer；报告时必须区分估算值与 Provider 报告 usage，`not-reported` 不得写成 0。
- Task 15 增加的任何 Runner-only 变更（工具白名单、固定上下文压缩、超时或记录口径）必须在 baseline 与 optimized 两侧保持一致并在 Task 12 记录；否则不能用于 30% 降幅结论。
- Task 16 的定向提取只能读取已有 `snapshotId`/artifact/原始缓存内容，不得为了补齐路径或范围重新发起网络请求；所有输出必须按 UTF-8 边界有界截断，未命中/越界/非法参数必须返回结构化失败。
- 用户已明确：Task 15–16 完成前不开始本阶段后续代码验收，Task 15 单独完成不更新完成日志；两项都通过目标测试、类型检查和用户确认后，再统一补写 `docs/progress/0017-phase-h-observability-efficiency.md`。

- H3 是 H2 之后的增量 P0 收口，不回头重写 H2 Task 12 的 baseline/验收定义；H3 的 Token、耗时和正确率收益必须用新的 v1/v2 对照单独记录，不能回填为 H2 Task 12 的证据。
- H3 的产品代码（H3-Task 1–4）进入主线 H 阶段提交；`apps/runner`、`benchmarks/README.md` 等 harness-bench Runner 组件与本地 `benchmarks/harness-bench` 可执行文件分开处理，后者永不提交。Runner 的 `CRAWLER_AGENT_TOOL_NAMES` 配置不是产品特判，baseline/optimized 两侧必须完全一致。
- H3-Task 1/2 共享 `range-extraction.ts`/`tools.ts`，必须按 H3-Task 1 → H3-Task 2 → H3-Task 3 → H3-Task 4 顺序执行；不得并行修改同一提取边界。
- `artifactRef` 只表示可由 artifact store 读取的 `.artifacts/...` 引用；`webfetch:sha256:...` 是内容指纹，不得在 Provider 可见内容中伪装成可读 artifactRef。
- `fetch_page` 的超时必须在 `maxFetchTimeoutMs` 附近以结构化 `WebFetchError('timeout')` 结束并保留 `failureKind`/`retryable`/`actionHint`/timings；不能把泛化的工具执行超时当作文档化超时结果。
- H3 完成后先重跑 `phase-h-v1` 验证 Token、墙钟、提取成功率和 schema 字节变化；`benchmarks/phase-h-v2` 仅在用户确认后运行，H3 任务不得修改 v1/v2 的题目、gold 或评分器。
