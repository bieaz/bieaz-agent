# 阶段 H：可观测性与执行质量

> 日期：2026-12-17
> 状态：H1 产品主路径已完成；H2 进行中（Task 7–11 已完成；Task 13–14 已补入计划，准备并行开发）；Runner/Bench 适配已跳过并留待真实接入时恢复
> 计划：
> [`docs/superpowers/plans/2026-12-14-phase-h-observability-efficiency.md`](../superpowers/plans/2026-12-14-phase-h-observability-efficiency.md)

本文件是阶段 H 共用的进度日志。H1 和 H2 共用本文件，按分步记录开始前决策、实际完成内容、
未包含内容、测试与验证结果、遗留风险和下一步。

## 进度总览

| 分步 | 名称               | 状态                                            |
| ---- | ------------------ | ----------------------------------------------- |
| H1   | 可观测性与运行证据 | 产品主路径完成                                  |
| H2   | 执行效率与检索质量 | 进行中（Task 7–11 完成；Task 13–14 扩展已补入） |

## 开始前决策记录

用户已确认以下方向和边界：

1. 阶段 H 拆分为 H1、H2，二者属于同一个产品阶段，不新增顶级阶段；
2. H1 先解决可重建 trace、attempt 关联、上下文组成与分段时间、原始/投影大小、搜索/抓取/抽取/上下文
   召回、usage/错误归因、来源、公开进度摘要和脱敏；
3. H2 再解决页面快照与分段索引、工具结果预算、artifact、上下文压缩、精确/近似去重、执行与重定向
   预算档位、页面可用性分类、有界只读并行、后端健康 fan-out、来源独立性、多阶段检索和证据充分时
   的提前收束；
4. Runner 是外部调用方，只负责 Agent 可执行协议、标准输出、工作目录产物和 trace 格式转换；产品
   代码不得包含 Bench ID、题目 ID、评分脚本或测试数据特判；
5. H1/H2 的目标是提升真实产品执行质量，并通过 Bench 检查效果，不是为单次跑分修改业务逻辑；
6. 阶段 H 不修改 `apps/tui` 的页面和交互；阶段 I 再消费 H1/H2 的公开契约实现展示；
7. 不保存、请求或暴露模型隐藏思维链；只定义可公开的步骤、进度摘要、工具状态和来源；
8. Provider 未报告 usage 时必须保持“未知”，不能伪装成真实零用量；
9. Runner 的 `output_error`、产品执行失败和答案语义错误必须分别分类：
   - Runner 适配器负责协议/输出格式错误；
   - Core 负责 Agent 执行状态和 Provider/Tool 错误；
   - Bench 评测或人工标注负责答案正确性；
10. 最终效果必须用同一 Bench、模型、网络环境和有效样本做前后对照，并保留原始证据。
11. 不引入浏览器自动化、登录态、代理、图片理解或跨进程任务队列；这些不属于阶段 H。
12. Session/Events/Result 是权威事实，trace 必须带 schema version 且可从权威文件重建；Provider 流式
    delta 必须携带 `attemptId`，不能靠时间戳关联；
13. H2 的页面快照、分段索引、预算档位、并行和多阶段检索都是通用执行质量能力，不写 Bench 分支；
    表格、脚注、附录、分页和导航必须保留可恢复路径；
14. H 不实现 Research Agent 的 claim ledger、来源冲突判定、引用验证、跨 Run 研究记忆或最终答案
    可信度认证；这些属于独立 Research 方案。
15. Runner 适配器只服务外部 harness-bench 的进程、协议和输出格式转换，不属于产品运行路径；用户已
    决定跳过 Task 5，不安装、不合并该分支。跳过不影响搜索、工具调用、Task/Run 执行、
    Session/Events/Result 持久化或 RunStore trace；后续确实需要跑 Harness Bench 时再恢复。

## H1：可观测性与运行证据

状态：产品主路径已完成。Task 1–4 和 Task 6 的非 Runner 验收已完成；Task 5（Runner 适配器）按用户
决定跳过，留待真实 Harness Bench 接入时恢复。

### 目标

让每个 Task/Run 在进程退出后可加载、可关联、可解释，能回答：

- 哪个 Task/Run/Step/Provider attempt/Tool call 消耗了 Token 和时间；
- usage 是 Provider 已报告、未知还是真实零值；
- 失败发生在产品执行、Runner 协议输出还是答案语义判断；
- 搜索后端是否失败、超时或 fallback，页面是否被反爬、登录或空内容阻断；
- 事件、trace、日志和 Runner 输出中是否残留临时凭据、Bearer token 或签名 URL。

### 验收门槛

- [x] 每个提交的 Run（含完成、失败、取消和 max-steps）有带 schema version、可加载、可由
      Session/Events/Result 重建的派生 trace；
- [x] Task/Run/Session/Step/Provider attempt/Tool call/Source 关联稳定，Provider 流式 delta 带
      `attemptId`，不依赖时间戳猜测；
- [x] 未知 usage 可以按 Run 和 Provider attempt 列出并解释；
- [x] 每次 Provider 请求可列出上下文组成、分段耗时、原始结果大小和投影后大小；
- [x] search/fetch/extract/context 各阶段可列出发现数、保留数、丢弃原因和恢复路径；
- [x] `max-steps-reached` 有明确事件，且与 Run 终态一致；
- [x] 工具结果包含状态、耗时、结果大小、截断/终止原因；
- [x] WebSearch 后端失败、timeout、fallback 和空结果有结构化原因；
- [x] 来源来自工具结果，包含标题、URL、域名、时间和来源工具；
- [x] 公开进度摘要不包含隐藏思维链；
- [x] 日志、trace、Session/Event 持久化通过统一脱敏测试；Runner 输出因 Task 5 跳过未验证；
- [~] Runner 验证记录中的 `output_error` 为 `0`（Task 5 已跳过，当前未验证；不属于产品主路径验收）；
- [x] `apps/tui` 没有页面/交互改动；
- [x] `npm run check` 通过。

## H2：执行效率与检索质量

状态：进行中。Task 7（工具结果信封、预算和 artifact 边界）、Task 8（页面快照、分段索引、默认提取与
页面可用性）、Task 9（跨调用去重、预算档位与有界只读并行）、Task 10（上下文投影与历史工具结果压缩）和
Task 11（来源独立性、有界多阶段检索与提前收束）已完成；Task 12 的 H2 前后对照与 Bench 验收延后至
Task 5 恢复。

### 历史暂停点与执行方式调整（2026-12-17，已恢复）

> 以下为恢复前的历史快照；恢复后 Task 9–11 已完成，见下方各 Task 记录。

- **已完成并可保留的部分**：H1 产品主路径，以及 H2 Task 7–8；对应代码、测试和验证记录均已写入本文件。
  当前工作区位于 `main`，这些改动仍未提交、未推送、未合并，暂停开发不会丢弃它们。
- **Task 9 的实际状态**：只完成了预算档位、Run 级状态、去重、预算耗尽和只读并行的设计决定，记录在
  `.superpowers/sdd/2026-12-14-phase-h-observability-efficiency/progress.md`；尚未修改 Task 9 的生产代码或
  测试，Task 10–12 也尚未开始。
- **这次为什么没有持续推进**：不是已经定位到某个 Task 9 功能红灯（当前没有 Task 9 失败测试或半成品实现），
  而是执行粒度失控。Task 9–12 被当成一个连续开发块，横跨 Core、WebSearch、WebFetch、Crawler、RunStore
  和多个兼容契约；每次上下文续接都需要重新读取计划、既有改动和大量测试边界，长期停留在分析/设计阶段，
  没有形成“先写失败测试、再最小实现、再验证”的可验收闭环。
- **后续约定**：按 Task 分步开发，一次只推进一个 Task；每个 Task 先写并确认失败测试，再实现、跑目标测试与
  类型检查、更新本日志后停下来确认，不把后续 Task 混入同一次实现。Task 7–8 的既有未提交改动保持不动。
- **验证口径**：下面记录的是各 Task 完成当时最后一次通过的验证结果；本次暂停没有重新运行测试，不能把
  历史结果表述为暂停时刻的重新验收。

### 目标

在 H1 证据基础上减少无效 Token、重复动作、超时和低质量页面消耗，同时保持或提升证据召回与答案正确率：

- 每个 Run 维护有界页面快照缓存，`fetch_page`、`parse_links`、`extract_content` 复用同一
  `snapshotId`，原始 HTML 只通过 artifact 按需恢复；
- `fetch_page` 默认返回提取后的标题、正文、导航/链接摘要、分段索引和 artifact 引用，而不是全量原始 HTML；
- 分段索引区分正文、标题层级、表格/列表、脚注/附录、元数据、导航和链接，并保留稳定 ID 与恢复引用；
- 工具结果和累计上下文有字节/Token 预算、截断与 artifact 记录；历史工具结果使用确定性摘要/引用压缩；
- 搜索次数、抓取次数、重定向 hop、时间、字节、Token 和多阶段轮次有 Run 级预算，并提供
  `balanced` 与 `high-recall` 两个通用档位；
- 同一 Run 内的重复/近似重复 query、规范化 URL、页面和来源可检测并限制；
- 只有显式 `parallel-safe` 的独立只读调用可以有界并发，结果按原调用顺序合并；同 host 抓取和写操作串行；
- WebSearch 可依据后端健康限制 fan-out，但不能删除合法来源或把后端健康当成来源可信度；
- captcha、anti-bot、login、HTTP 错误、空页面和低文本页面有独立分类；
- 来源按去重后的排名、相关性、来源独立性和可解释的重复惩罚排序；独立性考虑 canonical、内容 hash 和转载关系；
- 有界多阶段检索最多进行一次显式后续发现轮次；有效证据足够或预算耗尽时，最多发起一次无工具最终
  综合请求，并明确 `partial`、省略证据和不确定性。

### 验收门槛

- [ ] 原始 HTML 不会在多个 Step 中重复进入 Provider 上下文；
- [ ] 同一 Run 的页面快照可复用，正文、标题、表格/列表、脚注/附录、元数据、导航和链接均可恢复；
- [ ] 单次工具结果和单次 Run 上下文有上限，并保留截断/artifact 元数据；
- [ ] 重复 query、重复 URL 和重复来源有检测记录与限制，精确重复和近似重复可区分；
- [ ] `balanced` 与 `high-recall` 的计数、字节、Token、时间和重定向预算生效且可观察；
- [ ] 只有 `parallel-safe` 的读写边界正确并发，乱序完成仍按原调用顺序合并；
- [ ] 来源独立性可识别 canonical、内容 hash 和转载关系，不把不同域名自动视为独立来源；
- [ ] 多阶段检索受轮次和预算约束，最终综合请求最多一次且不启用工具；
- [ ] 反爬、登录、空页面和搜索 timeout 不会造成大量无意义步骤；
- [ ] 相同 Bench、模型和网络环境下，Token 与总耗时中位数相对基线降低至少 `30%`；
- [ ] 答案正确率不低于基线；不能稳定测量时必须如实记录噪声和证据；
- [ ] Runner `output_error` 为 `0`，执行失败与语义错误分开统计；
- [ ] 产品代码无 Bench 专用分支、题目特判或测试数据硬编码；
- [ ] `npm run check` 通过。

## H1：完成记录

### Task 1：观测契约、脱敏与 metrics

- 新增 `packages/core/src/observability/`；
- 固化 `TRACE_SCHEMA_VERSION = 1`、usage 的 `reported` / `not-reported` 状态、recall/context/timing
  契约和递归脱敏；
- 验证：`npx vitest run packages/core/test/observability-contract.test.ts`，7/7 通过。

### Task 2：Agent 事件、attempt、上下文和工具观测

- 建立 `taskId → runId → sessionId → step → attemptId → callId` 关联；
- 增加 Provider attempt/usage/retry 事件、流式 delta 的 `attemptId`、上下文组成和分段时间；
- 工具事件记录原始/投影字节、终止原因、artifact 引用、诊断信息和 max-steps 事件；
- 验证：Core 测试 72/72 通过，Core 类型检查通过。

### Task 3：WebSearch / WebFetch 结构化诊断

- WebSearch 记录 backend attempt、状态、耗时、来源、fallback 和 recall；
- WebFetch 记录状态、重定向、字节数及 DNS/TTFB/下载/解析耗时；
- 增加 timeout、HTTP、空正文等结构化错误分类；
- 验证：工具测试 102/102 通过，两个工具包类型检查通过。

### Task 4：持久 Run trace、usage 状态和 Task 关联

- RunStore 每次 Run 写入 `trace.json`，`loadRun()` / `loadTrace()` 返回派生 trace；
- `session.jsonl`、`events.jsonl`、`result.json` 保持权威事实地位，缺失 trace 时可由它们重建；
- 持久 trace 与重建结果进行深度一致性校验，持久化前统一脱敏；
- Scheduler 向 Run、事件和 trace 传播 `taskId`，retry 的每个 Run 保留独立 trace；
- 验证：RunStore/TaskEngine 测试 55/55 通过，两个包类型检查通过，`git diff --check` 通过；
- 边界决策：RunStore 当前只保存 artifact 引用而不保存 artifact 载荷，因此
  `trace.size.artifactBytes` 如实保持为 `0`。

### Task 5：Runner 适配器（已跳过）

- 跳过原因：Runner 只用于把产品包装成 harness-bench 所需的单进程 CLI，不进入产品的搜索、工具调用、
  AgentLoop、TaskScheduler 或 RunStore 路径；
- 当前没有合入 `feat/runner-bench-adapter`，没有复制或修改 Runner 源码；
- 因此没有 Runner `output_error`、`<hb_result>` 和 Bench trace 转换的 H1 验证结果；
- 影响评估：不影响产品搜索、工具调用、Task/Run 执行、持久化、trace、脱敏或现有测试；
- 恢复条件：开始实际接入或运行 Harness Bench 时，再按 Task 5 接入统一 trace、脱敏和协议分类。

### Task 6：H1 产品主路径集成验收（通过）

- 首次 `npm run check` 在 `format:check` 阶段失败，原因是 H1 新文件未按 Prettier 格式化；修正后重新
  运行完整检查通过；
- 验证结果：Prettier 全部通过；13 个 workspace 类型检查通过；33 个测试文件、334 个测试全部通过；
  13 个 workspace 构建通过；
- trace 审核：`schemaVersion = 1`；`trace.json` 可加载，删除后可从 Session/Events/Result 重建并与原
  trace 深度一致；事件顺序、Task/Run/Step/Provider attempt/Tool call/Source 关联由测试覆盖；
- usage 审核：Provider 省略 usage 时记录为 `not-reported`，显式零值记录为 `reported`，两者不混用；
- 执行证据审核：Provider 上下文组成、分段时间、工具原始/投影字节、截断/终止原因、search/fetch/
  extract/context recall、WebSearch/WebFetch 结构化诊断均有契约测试或集成测试覆盖；
- 脱敏审核：嵌套凭据、Bearer token、签名 URL、Session/Event/Result/trace 持久化均通过统一测试；
- 边界审核：`git diff --name-only -- apps/tui` 无输出；产品代码和 workspace 依赖不引用
  `apps/runner`；
- Runner 验证按用户决定跳过，因此 `output_error`、`<hb_result>` 和 Harness trace 转换仍无证据；
- 结论：H1 产品主路径验收通过；Runner/Bench 适配属于后续外部集成，不阻塞当前产品运行。

### 未包含内容与遗留风险

- 未包含 Runner/Bench 协议适配；
- 未执行一次真实或其他 Agent 的 Bench 对照；
- Runner 输出和 Harness Bench trace 转换未验证；
- 当前修改仍未提交、未推送，也没有执行合并。

## H2：完成记录

### Task 7：工具结果信封、预算和 artifact 边界（已完成）

- 新增 `createToolResult`、`processToolResult`、`createToolResultDeduplicator` 和
  `createToolResultBudgetTracker`，支持 UTF-8 安全的字节/估算 Token 截断、规范化内容 SHA-256 摘要、
  有界内容摘要、精确/近似重复分类（近似重复仅标记并降权）以及结果预算原语；
- AgentLoop 和 ToolExecutor 可配置 `resultBudget`、`artifactStore` 与 `deduplicator`；未配置预算时保持旧
  `ToolResult`/事件/Session 精确形状。Run 级跨调用累计预算、预算档位和 `maxWallTimeMs` 留给 Task 9；
- RunStore 新增内容寻址 artifact 存储（`rootDir/.artifacts/sha256/...`），支持普通文件与相对引用校验、
  相同内容复用、篡改冲突检测和 fail-closed 孤立 artifact 清理；artifact 写入失败返回
  `errorCode: 'artifact-error'`，不静默丢失超限事实；
- 工具结果、Session 工具消息、事件和 Run trace 记录 `rawResultBytes`、`providerContextBytes`、
  `estimatedTokens`、`truncated`、`terminationReason`、`contentDigest`、`contentSummary`、
  `artifactRefs`、重复分类和结构化来源；超限结果正文不写入 Session/Result/trace；
- `trace.size.artifactBytes` 保持 `0`：RunStore trace 只记录 artifact 引用，不复制 artifact 正文；
- 验证：Task 7 目标测试 3 个文件、59 个测试通过；`npm run check` 通过（Prettier、13 个 workspace 类型
  检查、34 个测试文件/353 个测试、13 个 workspace 构建全部通过）；`git diff --check` 通过；
- 边界审核：`apps/tui` 无改动；当前修改仍未提交、未推送、未合并；
- 当前边界：`maxTimeMs` 作为结果预算原语由调用方通过 `elapsedMs` 约束结果信封/artifact 处理；Task 9
  将接入 Run 级跨调用累计预算和 `maxWallTimeMs`。页面快照、分段索引、上下文投影、并行、来源独立性、
  多阶段检索仍待 Task 8–11。

### Task 8：页面快照、分段索引、默认提取与页面可用性（已完成）

- 新增 `PageSnapshotCache`、`classifyPageQuality`、`buildSegmentIndex` 和 `recoverSegmentHtml`；快照缓存按
  规范化 URL 与抓取策略复用 `snapshotId`，合并并发加载，按条目/原始 HTML 字节做 LRU 有界淘汰，并在
  `webFetchPreset` 的 `dispose` 或显式注入的缓存 scope 内释放；
- `fetch_page` 默认只返回有界正文投影、标题/描述、导航摘要、分段索引与恢复引用、页面质量、recall 和
  artifact 指纹，不再把 `html`/`body` 作为模型默认字段；`parse_links`、`extract_content` 接受
  `snapshotId`，通过共享快照读取而不重复下载；
- 分段索引保留正文、标题、表格、列表、脚注、附录、元数据、导航、分页和链接的稳定 ID、UTF-8 字节
  范围、置信度、预览与 `snapshot:<id>#segment=<id>` 恢复引用；`#index` 与 segment 恢复引用均可通过缓存
  解析；
- `pageQuality` 区分 `ok`、`empty`、`captcha`、`anti-bot`、`login-required`、`http-error`，仅作为诊断、
  排序和重试信号，与 H1 的 `WebFetchDiagnosticStatus` 分离；短页面登录、验证码和反爬分类使用结构化
  信号，避免脚本/样式或教程文本误判；
- 原始 HTML 默认不进入 Provider payload，也不默认写 artifact；只有显式 `retainRawHtml: true` 且存在
  `ToolArtifactStore` 时才写入 `.artifacts/sha256/...` 并返回引用。`webfetch:sha256:...` 保留为兼容的
  内容指纹，不冒充 `.artifacts/...` 可读取引用；
- `extractContent` 不再在快照建立前静默截断为 10,000 字符；完整正文由 `fetch_page` 按 UTF-8 字节预算
  投影，并在 recall 中记录 `context` 的发现数、保留数和 `content-budget` 丢弃量；selector 提取同样过滤
  `script`/`style`/`noscript`；
- `ToolExecutionContext` 增加可选 `artifactStore`，`ToolExecutor` 与 `AgentLoop` 仅在配置时向下传递，
  保持旧调用的精确形状；`fetch_page` 的 `recall` 同时包含 `fetch`、`extract`、`context` 三个阶段；
- 验证：`npx vitest run packages/tools-webfetch/test` 通过（6 个测试文件、111 个测试）；`npx vitest run
packages/core/test/agent-loop.test.ts` 通过（1 个测试文件、23 个测试）；`tools-webfetch` 与 `core`
  workspace 的 `typecheck` 通过；完整 `npm run check` 通过（Prettier、13 个 workspace 类型检查、37 个
  测试文件/380 个测试、13 个 workspace 构建全部通过）；
- 边界审核：`apps/tui` 无改动；当前修改仍未提交、未推送、未合并；
- 当前边界：快照缓存当前由 preset/显式注入的 `PageSnapshotCache` 管理，Run 级共享状态、跨调用去重和
  预算档位由 Task 9 接入；`fetch_page` 的低质量分类不删除表格、脚注、附录、分页链接或导航，仅记录
  诊断和召回信号。

### Task 9：跨调用去重、预算档位与有界只读并行（已完成）

- 新增 `RunBudgetProfile` 与 `ResolvedRunBudget`，提供通用 `balanced`（默认：搜索 8、抓取 8、重定向
  12、上下文 32,768 字节/8,192 估算 Token、检索轮次 2、墙钟 60,000ms、只读并行 2）和
  `high-recall`（16/16/24/65,536 字节/16,384 Token/3 轮/120,000ms/3）档位；
  `AgentRunOptions.budgetProfile`、`budgetOverride`、`budget` 支持显式覆盖，`agent.started` 事件与
  RunStore 派生 trace 记录解析后的实际档位与上限；
- 新增 Run 级 `ToolRunState`，仅在单次 `AgentLoop.run` 内通过可选 `ToolExecutionContext.runState`
  共享，Run 结束时释放；状态有界保存已见 query、规范化 URL、精确/近似重复、搜索/抓取计数、重定向
  hops、上下文字节/估算 Token、检索轮次和墙钟预算；
- query 规范化只做 trim、连续空白折叠与大小写归一；URL 规范化移除 fragment、追踪参数和默认端口，
  保留签名参数，重复结果只保存摘要而不是原始 URL；近似 query 标记为 `duplicate: 'near'`，不冒充精确
  复用；
- `websearch`、`fetch_page` 对精确/近似重复 query 和规范化重复 URL 返回轻量跳过结果且不再次调用外部
  服务；`crawl_site` 接入 Run 重定向预算；预算耗尽返回结构化 `budget-exhausted`（独立
  `ToolErrorCode`/`ToolTerminationReason`/`RunCompletionReason`），Run 以 `resource-limit` +
  `completionReason: 'budget-exhausted'` 终止，不伪造成功且不进入无限循环；
- 工具结果超过剩余 `maxContextBytes`/`maxContextTokens` 时按 UTF-8 边界截断并标记
  `terminationReason: 'budget-exhausted'`；`maxWallTimeMs` 与调用方 `timeoutMs` 分离，作为 Run 墙钟
  预算约束工具执行并在超时时返回预算耗尽；
- 新增 `tool.skipped` 事件与 RunStore trace `skipped` 状态、`skipReason`、重复分类字段，记录
  `duplicate`/`near-duplicate`/`budget-exhausted` 原因且不计为新增 source/retained recall；TaskEngine
  会在 `tool.skipped` 时清理活动工具状态；
- 只读并行仅对显式 `readOnly: true` 且 `parallelSafe: true` 的工具启用，受
  `maxParallelReadOnlyCalls` 限制；串行工具和依赖调用作为 barrier，同 host 的并行安全调用保持串行，
  Session、`toolCalls` 和完成事件按原始 Tool call 顺序合并；`websearch`、`fetch_page`、`crawl_site`
  保持串行；
- `MultiWebSearchClient` 维护最近后端健康/延迟状态，在健康后端已满足 `maxResults` 时跳过退化后端以
  限制 fan-out；需要更多结果或健康后端失败时仍会查询退化后端，其合法来源不被删除，也不因延迟被降
  权或标记为低可信；
- `crawl_site`/Crawler 增加兼容的 `maxRedirects` policy 与 `redirectsFollowed` report 字段，按单次抓取
  上限和任务级累计 hop 共同约束；`tools-webfetch` 支持按调用传入 `maxRedirects` 并将剩余 hop 传入
  快照抓取；
- 验证：Task 9 目标测试 5 个文件、88 个测试通过（`agent-control`、`tools`、`multi`、
  `websearch`、`tools-webfetch/tools`）；受影响包回归 31 个测试文件、352 个测试通过；完整
  `npm run check` 通过（Prettier、13 个 workspace 类型检查、40 个测试文件/422 个测试、13 个 workspace
  构建全部通过）；`git diff --check` 通过；
- 边界审核：`apps/tui` 无改动；当前修改仍未提交、未推送、未合并；
- 当前边界：`maxRetrievalRounds` 已进入预算契约和 Run 状态，但多阶段检索的消费逻辑由 Task 11 接入；
  上下文投影与历史工具结果压缩仍由 Task 10 接入；预算耗尽时的无工具最终综合由 Task 11 接入，Task 9
  先明确失败并保留已产生的工具记录，不伪装成功。

### Task 10：上下文投影与历史工具结果压缩（已完成）

- 新增 `packages/core/src/context/projector.ts`，提供确定性的 `projectContext(messages, options)`：
  显式接收 `maxBytes`/`maxEstimatedTokens` 与 `balanced`/`high-recall` 档位，按“系统与当前用户意图 >
  最近错误/未完成动作 > 来源与 artifact > 导航/分页与 segment > 最近工具结果摘要 > 旧正文”的固定
  优先级裁剪，不引入额外模型调用，且不修改原始 Session 消息；
- 投影保留来源 URL、artifact 引用、可恢复 segment、navigation/分页摘要、最近错误和未完成工具调用；
  `balanced` 每个 segment kind 保留 1 个、`high-recall` 保留 3 个，二者都受总字节/估算 Token 预算约束；
  Session 继续保存完整工具结果，Provider 只接收投影后的消息序列；
- `AgentLoop` 在每次 Provider 请求前按 ResolvedRunBudget 的上下文预算和档位执行投影，并将投影统计写入
  `provider.attempt.started.contextProjection`（前后字节、估算 Token、省略消息/工具调用/segment、artifact、
  segment 与档位）；原有 `contextComposition` 同时记录真实 raw 与 projected 组成，RunStore trace 的
  events 因此可重建投影证据；
- 当前边界/取舍：系统提示与最新用户输入始终优先保留；当它们自身已超过极小预算时，投影仍保留必需消息并
  跳过可选内容，而不是让 Provider 请求在启动前静默失败；其余内容在预算内确定性压缩或省略；
- 验证：新增 `context-projector.test.ts`（5）和 `agent-context-projection.test.ts`（1），覆盖预算内投影、
  高召回配额、来源/segment/artifact 保留、Session 不变、未完成动作与最近错误；完整 `npm run check` 见下方
  Task 11 记录。

### Task 11：来源独立性、有界多阶段检索与提前收束（已完成）

- 新增纯函数 `rankSearchSources`，通过规范化 URL、canonical URL、重定向链、内容 digest、发布域和同域
  多结果计算来源独立性；保留 provider、原始排名、最终排名、域名、页面质量、独立性和排序 reason；应用
  `preferredDomains` 只作为加分配置，不硬编码权威域名，也不丢弃白名单外合法来源；
- `MultiWebSearchClient` 在融合后执行来源排序并输出 `domain`、`quality`、`sourceIndependence`、
  `sourceIndependenceGroup`、`rankingScore`、`rankingReasons`；`websearch` 工具把排序后的结果写入
  `ToolResult.sources`，供 Run 证据与后续 trace 使用；
- `AgentLoop` 对检索型工具按 Run 记录唯一检索轮次，重复 query/URL 仍先进入 Task 9 去重链路而不被轮次
  预算误杀；超过 `maxRetrievalRounds`、搜索/抓取/上下文/墙钟预算或工具结果预算后，如已有可用证据，则最多
  发起一次 `tools: []` 的最终综合请求，返回 `partial: true`、`completionReason: 'budget-exhausted'`；
- `RunRecord` 与 `agent.completed`/`agent.failed` 事件新增 `partial` 和 `evidence`：记录实际来源、
  省略工具调用数、省略 segment 数、省略字节数与不确定性说明；最终请求失败或 Provider 在无工具请求中仍
  返回工具调用时，保留原预算错误、已有来源和省略证据，不生成答案、不声称完成；
- 当前边界/取舍：没有可用证据时不发起无工具最终综合，直接保留 `resource-limit` 失败，避免伪造答案；
  多阶段检索仍由 Provider 的显式工具调用触发，AgentLoop 只做轮次/预算约束与收束，不自动猜测下一步查询；
- 验证：`source-ranking.test.ts`、`multi.test.ts`、`agent-control.test.ts` 覆盖来源排序、白名单、反爬
  质量、重复、轮次上限、单次无工具收尾与最终请求失败；完整 `npm run check` 通过（Prettier、13 个
  workspace 类型检查、41 个测试文件/428 个测试、13 个 workspace 构建全部通过）。

### H2 扩展：Task 13–14（2026-12-17 依据测试报告补入）

2026-12-17 的 8 场景真实测试暴露出 Task 7–11 未覆盖或仍不充分的缺口。经核对，以下问题已补入
实施计划，但尚未实现：

- Task 13（P0，`packages/tools-webfetch/**`）：大页面可恢复抓取（软/硬预算、部分快照、artifact 与
  章节定向提取）、`application/json`/文本/CSV/XML 安全读取、确定性失败与可重试失败区分、`extract_content`
  无匹配结构化失败、`fetch_page` 默认 `segmentIndex`/`navigation` 载荷预算与总量/截断口径，以及
  `fetch_page` 的只读并行安全标记；
- Task 14（P1，`packages/core` + `packages/run-store` + `packages/tools-websearch`）：搜索 snippet
  单条/总字节预算与完整结果 artifact、`ToolResultSource` 统一来源身份（canonical/final/redirect/
  contentDigest/domain/freshness）及旧记录兼容、来源证据合并、`websearch` 只读并行安全标记和可选
  新鲜度排序信号；
- 两项任务按文件所有权完全切分以便两会话并行：Task 13 只改 `packages/tools-webfetch/**`，Task 14 只改
  Core/RunStore/WebSearch 及测试；Task 14 Step 0 先落共享 `ToolResultSource` 契约，双方不改对方文件，
  并行期间只跑各自包测试/typecheck，完成后由单一会话跑全量 `npm run check` 和 T1/T8 机制复测。

不属于 H2 扩展的事项：来源冲突判定、引用验证、claim ledger、研究记忆仍属于独立 Research 方案；TUI
非交互 EOF 退出码属于测试基础设施/阶段 I，不在 H2 修改 `apps/tui`。

### 未包含内容与下一步

- H2 的 Task 7–11 已全部完成；Task 13–14 扩展已补入计划，尚未实现；Task 12 的正式前后对照与 Bench
  验收需在 Task 13–14 完成且 Runner Task 5 恢复后补齐；
- H2 效果验收仍需使用 H1 trace 建立同环境基线，再验证 Token、耗时、召回和正确率变化；
- 当前修改仍未提交、未推送、未合并，是否提交由用户明确决定。

## 下一步

1. 保持当前 H1/H2 未提交改动；是否提交由用户明确决定，不执行合并或推送；
2. 按计划并行开发 Task 13 和 Task 14：Task 13 负责 `packages/tools-webfetch/**`，Task 14 负责
   Core/RunStore/WebSearch 域；Task 14 先落共享 `ToolResultSource` 契约，双方按文件所有权避免冲突；
3. Task 13/14 完成后，先运行全量 `npm run check` 和 T1–T8 机制诊断复测，再恢复 Runner Task 5 并执行
   Task 12 的同 Bench/同模型/同网络正式前后对照；
4. 阶段 H 关闭前更新 `docs/current-status.md`、路线图、架构和 release checklist 记录；
5. 后续优化必须先用同模型、同网络、同 Bench 的前后 trace 验证 Token、耗时和正确率变化，不引入 Bench
   特判。
