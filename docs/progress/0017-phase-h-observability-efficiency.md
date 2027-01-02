# 阶段 H：可观测性与执行质量

> 日期：2026-12-22
> 状态：H1 产品主路径已完成；H2 进行中（Task 7–11、13–16 已完成；Task 12 外部验收待执行）；
> H3-Task 1–9 已完成并提交（`c38626a`）；H4-Task 1–5 已完成代码与离线验证；H4 后续 P0/P1 已实现
> 并完成 H1 trace 复跑，`h2-v2-13` 已修复，但 H4 后续优化决策门未通过（Token/p95/工具失败仍有回退）。
> H1/H2 计划：
> [`docs/superpowers/plans/2026-12-14-phase-h-observability-efficiency.md`](../superpowers/plans/2026-12-14-phase-h-observability-efficiency.md)
> H3/H4 计划：
> [`docs/superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md`](../superpowers/plans/2026-12-22-phase-h3-h4-retrieval-mainline.md)

本文件是阶段 H 共用的进度日志。H1 和 H2 共用本文件，按分步记录开始前决策、实际完成内容、
未包含内容、测试与验证结果、遗留风险和下一步。

## 进度总览

| 分步 | 名称                   | 状态                                                           |
| ---- | ---------------------- | -------------------------------------------------------------- |
| H1   | 可观测性与运行证据     | 产品主路径完成                                                 |
| H2   | 执行效率与检索质量     | 进行中（Task 7–11、13–16 完成；Task 12 外部验收待执行）        |
| H3   | 回归暴露的 P0 收口     | 代码与离线验证完成；外部验收待执行                             |
| H4   | 检索主链路与默认路径   | 代码快照 `fe872cb` 已提交；决策门未执行/此前未通过，H4 不关闭  |
| H5   | 检索闭环与预算模型纠偏 | 进行中：阶段定义和设计完成，实施计划待确认；H5 是 I/J 的硬前置 |

## 开始前决策记录

用户已确认以下方向和边界：

1. 阶段 H 拆分为 H1、H2，二者属于同一个产品阶段，不新增顶级阶段；
2. H1 先解决可重建 trace、attempt 关联、上下文组成与分段时间、原始/投影大小、搜索/抓取/抽取/上下文
   召回、usage/错误归因、来源、公开进度摘要和脱敏；
3. H2 再解决页面快照与分段索引、工具结果预算、artifact、上下文压缩、精确/近似去重、执行与重定向
   预算档位、页面可用性分类、有界只读并行、后端健康 fan-out、来源独立性、多阶段检索和证据充分时
   的提前收束；
4. Runner 是外部调用方，只负责 Agent 可执行协议、标准输出、工作目录产物和 trace 格式转换；产品
   代码不得包含特定题目 ID、评分脚本或测试数据特判；
5. H1/H2 的目标是提升真实产品执行质量，并通过独立验证检查效果，不是为单次测试修改业务逻辑；
6. 阶段 H 不修改 `apps/tui` 的页面和交互；TUI 阶段再消费 H1/H2 的公开契约实现展示（原阶段 I；2027-01-02 起 TUI 改编号为阶段 J）；
7. 不保存、请求或暴露模型隐藏思维链；只定义可公开的步骤、进度摘要、工具状态和来源；
8. Provider 未报告 usage 时必须保持“未知”，不能伪装成真实零用量；
9. Runner 的 `output_error`、产品执行失败和答案语义错误必须分别分类：
   - Runner 适配器负责协议/输出格式错误；
   - Core 负责 Agent 执行状态和 Provider/Tool 错误；
   - 独立评测或人工标注负责答案正确性；
10. 最终效果必须用同一模型、网络环境和有效样本做前后对照，并保留原始证据。
11. 不引入浏览器自动化、登录态、代理、图片理解或跨进程任务队列；这些不属于阶段 H。
12. Session/Events/Result 是权威事实，trace 必须带 schema version 且可从权威文件重建；Provider 流式
    delta 必须携带 `attemptId`，不能靠时间戳关联；
13. H2 的页面快照、分段索引、预算档位、并行和多阶段检索都是通用执行质量能力，不写特定测试分支；
    表格、脚注、附录、分页和导航必须保留可恢复路径；
14. H 不实现 Research Agent 的 claim ledger、来源冲突判定、引用验证、跨 Run 研究记忆或最终答案
    可信度认证；这些属于独立 Research 方案。
15. Runner 适配器属于外部调用包装层，只负责进程协议、标准输出、工作目录产物和 trace 转换，不属于
    产品运行路径；其组件在独立分支维护，本日志只记录产品主路径。
16. 2026-12-22 外部适配组件继续独立维护，本日志不记录其运行与验收结果。
17. 2026-12-19 先补齐本阶段当前日志并把 Task 15–16 写入实施计划，不据此宣称两项完成；待
    Task 15–16 实现和验证完成后，再补写本进度日志。
18. 2026-12-19 Task 15–16 已完成并通过全量检查；本日志已补写两项收口记录，下一步进入 Task 12
    正式对照。
19. 2026-12-22 完成 H3-Task 1–4 的失败测试先行实现与离线验证；外部验证与运行记录不在本开发日志中
    维护；H3 的实际收益必须单独评审，不能回填 H2 Task 12 结果。
20. 2026-12-22 追加并完成 H3-Task 5–9：瞬时 fetch 失败 claim 回收与有界重试、Provider 可见安全响应
    元数据、HTML 内嵌 JSON 定向提取、snapshot find/outline 与 extract 查询去重、预算/步数耗尽前的
    压缩最终综合；仍只记录通用产品能力与离线验证。

21. 2027-01-01 用户确认不继续执行 H4 最终决策门，改为先进入 H5「检索闭环与预算模型纠偏」。H4 代码
    快照已提交为 `fe872cb`；H4 保持未关闭状态，不能把未执行的决策门记为通过，H5 不得通过后续结果
    回填 H4 验收。
22. 2027-01-01 阶段定义和状态文档已对齐：H2 实现落地但 Task 12 未完成，H3 实现/离线验证完成但外部
    验证待执行，H4 决策门未关闭，H5 开始；H5 完成前不进入阶段 I/J。H5 设计见
    `docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`。

## H1：可观测性与运行证据

状态：产品主路径已完成。Task 1–4 和 Task 6 的产品主路径验收已完成；Task 5（Runner 适配器）属于
外部调用包装层，保持独立维护。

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
- [x] 日志、trace、Session/Event 持久化通过统一脱敏测试；
- [~] 外部调用协议的 `output_error` 与产品执行错误分开分类；适配组件独立维护，当前不属于产品主路径验收；
- [x] `apps/tui` 没有页面/交互改动；
- [x] `npm run check` 通过。

## H2：执行效率与检索质量

状态：进行中。Task 7（工具结果信封、预算和 artifact 边界）、Task 8（页面快照、分段索引、默认提取与
页面可用性）、Task 9（跨调用去重、预算档位与有界只读并行）、Task 10（上下文投影与历史工具结果压缩）和
Task 11（来源独立性、有界多阶段检索与提前收束）已完成；Task 12 的外部验收延后至外部适配组件可用的
阶段。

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
- [ ] 相同模型、网络环境和有效样本下，Token 与总耗时中位数相对基线降低至少 `30%`；
- [ ] 答案正确率不低于基线；不能稳定测量时必须如实记录噪声和证据；
- [ ] 外部调用协议的 `output_error` 与执行失败、语义错误分开统计；
- [ ] 产品代码无特定测试专用分支、题目特判或测试数据硬编码；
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

- 跳过原因：Runner 只用于把产品包装成外部调用所需的单进程 CLI，不进入产品的搜索、工具调用、
  AgentLoop、TaskScheduler 或 RunStore 路径；
- 当前没有合入外部 Runner 适配分支，没有复制或修改 Runner 源码；
- 因此没有外部调用的 `output_error`、`<hb_result>` 和 trace 转换验证结果；
- 影响评估：不影响产品搜索、工具调用、Task/Run 执行、持久化、trace、脱敏或现有测试；
- 恢复条件：开始实际接入外部调用方时，再按 Task 5 接入统一 trace、脱敏和协议分类。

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
- 外部调用验证按用户决定跳过，因此 `output_error`、`<hb_result>` 和 trace 转换仍无证据；
- 结论：H1 产品主路径验收通过；外部调用适配属于后续集成，不阻塞当前产品运行。

### 未包含内容与遗留风险

- 未包含外部调用协议适配；
- 未执行外部对照；
- 外部调用输出和 trace 转换未验证；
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
实施计划并完成实现：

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

**Task 13/14 收口记录（2026-12-17）**

- Task 13 已完成：`fetch_page` 支持软/硬预算、部分快照、artifact、JSON/XML/CSV/文本结构化读取和
  `parallelSafe`；`extract_content` 支持定向提取并在无匹配时返回结构化失败，确定性/可重试失败语义
  已区分。`packages/tools-webfetch/test` 8 个测试文件、126 个测试通过，类型检查和格式检查通过。
- Task 14 已完成：`ToolResultSource` 已扩展 canonical/final/redirect/contentDigest/updatedAt 身份字段；
  Agent 证据与 RunStore trace 统一合并搜索和抓取来源，并保留旧记录和旧版 trace 的加载兼容；`websearch`
  默认使用 480 字节 snippet 与 6,144 字节结果预算，超预算写入完整 artifact，并声明
  `readOnly`/`parallelSafe`，支持可选新鲜度权重。
- 收口验证：全量 `npm run check` 通过（Prettier、14 个 workspace 类型检查、51 个测试文件/483 个测试、
  14 个 workspace 构建全部通过）；离线 T1/T5–T7/T8 机制诊断通过，覆盖真实 `websearch` + `fetch_page`
  并行、规范化 URL 去重、大页面恢复、结构化内容、载荷预算和 `extract_content` 无匹配失败。
- Task 12 的正式前后对照及 30% 降幅门槛尚未执行；当前结果仅作为机制诊断，不能替代正式验收结论；
  外部适配组件和独立验证环境不在本日志维护。

### H2 扩展：Task 15–16（2026-12-19 补入并完成）

针对 Task 13–14 后的回归复核显示，仍有五类通用效率问题：Provider 可见工具内容仍重复携带 diagnostics/recall 等审计元数据；`balanced` 与
`high-recall` 尚未真正改变搜索/抓取载荷预算；空 `?` URL 去重键不一致；Token 估算和非 ASCII 预算
偏乐观；以及大 JSON/文本/CSV/XML 已抓取后缺少按路径/范围恢复的定向提取。Task 15 和 Task 16 已按计划
完成实现、回归测试和全量检查；Task 12 仍保持为二者完成后的最终对照门。

**Task 15：H2 检索载荷与上下文效率收口（已完成）**

- 新增 `packages/core/src/context/token-estimate.ts` 与 `tool-profile-budget.ts`：实现保守 Token 估算
  （ASCII 4 字节/Token、非 ASCII 码点 1 Token）、UTF-8 安全预算截断，以及 `balanced` / `high-recall`
  的搜索、抓取、segment/navigation 和超时配置；未提供 profile 的直接调用保留兼容默认值；
- `websearch` 的 Provider `content` 已移除 diagnostics、backends、sourceIds、recall 和 resultEnvelope，
  只保留有界 results（标题/URL/snippet）与紧凑 recovery（截断、artifactRef、droppedResults）；完整
  审计信息继续写入 `ToolResult.diagnostics`，来源身份仍保留在 `ToolResult.sources`；
- `fetch_page` 的 Provider `content` 已移除 diagnostics、recall、redirects、contentLength、contentType、
  og 字段等审计元数据，只保留 `pageQuality.status`、snapshot/artifact/segment/navigation 恢复信息、
  有界正文与结构化摘要；总内容受 `maxFetchPayloadBytes` 限制，segment/navigation 数量受 profile 控制；
  `ToolResult.diagnostics` 保留完整 pageQuality、redirects、内容类型和 `recalls`（同时保留兼容的
  `recall` 字段供 trace 解析）；
- 修复 `canonicalizeToolUrl` 对空 `?` 的规范化：空查询分隔符与无 `?` URL 使用同一去重 key，非空 query
  和签名参数保持不变；
- Token 估算已统一接入上下文投影、工具结果预算、ToolExecutor、Agent 请求组成和搜索/抓取结果输出；
  Provider 报告 usage 仍是权威值，未知 usage 不伪装为 0；
- 搜索与抓取请求超时已落到真实 Abort 路径（DuckDuckGo、Tavily、Bing RSS、MultiWebSearch 及 Runner
  后端），`balanced` profile 的抓取超时上限会真正约束 fetch_page；
- `MiniHarness` / Runner 增加 `toolNames` 与 `CRAWLER_AGENT_TOOL_NAMES` 白名单，默认保留全部工具；
  `agent.started` 与 RunStore trace 记录解析后的 `toolProfile`，旧记录缺少该字段仍可加载；本轮未对
  题目数据、评分器或外部调用层做任何特判或修改；
- 验证：Token/URL/context/tool/agent/search/fetch/TUI/Runner 相关测试全部通过；具体全量结果见下方
  收口验证。

**Task 16：大 JSON/文本/CSV/XML 定向提取与范围恢复（已完成）**

- 新增 `packages/tools-webfetch/src/range-extraction.ts`：支持 JSON `$`、`.key`、`['key']`、`[index]` 路径
  与数组 item 范围恢复；文本 1-based 行范围、0-based UTF-8 字节范围、关键词窗口；CSV 逻辑记录行范围
  （支持引号内换行与表头）；XML 简单元素路径（0-based 同名索引）；
- 字节边界会向合法 UTF-8 边界调整并标记 `adjusted`，输出受 `maxBytes` 约束；成功结果提供 `range`、
  `truncated`、`hasMore`、`nextRange`、`recoveryRef` 和 `nextRecoveryRef`，未命中/越界/非法路径/空提取
  返回结构化失败，不静默返回空成功；
- `PageSnapshotCache` 增加 `getRawContent`（`getRawHtml` 保持兼容别名）；`extract_content` 从已有
  `snapshotId` 或 `artifactRef` + `contentKind` 读取原始内容，不重新发起网络请求；缓存淘汰后可通过
  artifact 恢复，缺少 artifact store/类型/内容时返回结构化错误；
- `extract_content` 新参数覆盖 JSON/文本/CSV/XML 定向提取、`maxBytes` 与 continuation 字段；定向结果
  使用有界 JSON 信封，完整 diagnostics/匹配元数据保留在 `ToolResult.diagnostics`；未指定定向参数的
  非 HTML 调用仍保持有界全文提取兼容行为；
- 测试覆盖 Node.js release index 形状的 JSON 路径与分页、Unicode 文本行/字节/关键词窗口、CSV 引号内
  换行与表头、XML 路径、缺失路径结构化失败、artifactRef 回退无重新抓取和输出预算；
- 验证：`packages/tools-webfetch/test` 9 个测试文件、138 个测试通过；全量检查结果见下。

**Task 15–16 收口验证与边界**

- 全量 `npm run check` 通过：Prettier、14 个 workspace 类型检查、56 个测试文件/522 个测试、14 个
  workspace 构建全部通过；
- 本轮完成的是代码、单元/集成测试和全量回归；外部运行结果不在本日志维护，也不据此宣称实际
  Token/耗时降幅或 30% 门槛达成；
- 当前修改仍未提交、未推送、未合并；下一步先进入 Task 12 的机制诊断和正式前后对照，再根据原始
  trace 审核 Token、耗时、召回、正确率、`output_error === 0` 和未知 usage。

### Task 12：外部验收

外部验收和运行数据不在本开发日志中维护；本日志只记录产品实现和离线验证。

## H3：回归暴露的 P0 收口（2026-12-22 完成代码与离线验证）

**触发背景**

- H3 的四项 P0 问题来自 Task 13–14 后的回归复核；本日志只记录实现和离线验证，不重复保存运行数据。

**H3-Task 1（P0-1）：HTML 提取语义与 artifactRef 收口（已完成）**

- `extract_content` 对 HTML 快照支持对提取后的可见文本执行 `keyword`、`lineStart`/`lineEnd`、
  `byteStart`/`byteEnd` 范围提取，返回统一 `range`、`truncated`、`hasMore`、`nextRange` 和恢复引用；
  `jsonPath`/`xmlPath` 仍只适用于结构化内容；
- `PageSnapshot` 将 `webfetch:sha256:...` 记录为 `contentFingerprint`，只有真实
  `.artifacts/...` store 引用才进入 `artifactRef`/`artifactRefs`；`fetch_page` Provider 可见
  payload 不再输出伪 `artifactRef`，并在 `diagnostics` 保留 `contentDigest`/`contentFingerprint`；
- 将 `webfetch:sha256:...` 误传为 `artifactRef` 时返回结构化 `invalid-artifact-ref` 和
  `invalid-input`，并提示使用 `snapshotId`，不再误报缺少 artifact store；
- 关键词命中超长可见文本时返回围绕命中的 UTF-8 安全字节窗口，避免截断在命中之前丢失关键词。

**H3-Task 2（P0-2）：JSON 字段投影与大数组分页（已完成）**

- `extract_content` 新增 JSON `fields` 顶层字段投影，支持对象和对象数组；缺失字段不补默认值，
  非对象/非对象数组返回结构化 `invalid-range`，`maxBytes` 同时约束投影后的 Provider 可见内容；
- JSON 数组分页结果新增 `nextItemStart`，可直接作为下一轮 `itemStart`，并保持 `nextRange`/
  `nextRecoveryRef` 与原始 `total` 语义一致；
- Core 的 `ToolPropertySchema` 和 ToolExecutor 增加 `array` schema 校验（含元素递归校验），确保
  `fields` 参数从工具 schema 到执行期一致；
- 结构化结果构造器在信封超预算时回退缩小文本提取预算，避免 JSON 数组投影结果被截成无效 JSON 或产生
  错误的下一游标。

**H3-Task 3（P0-3）：fetch_page 端到端硬超时与结构化诊断（已完成）**

- `WebFetchClient.fetchPage` 以 profile timeout 作为绝对截止时间，覆盖 request guard、DNS、请求、
  响应体读取和 dispatcher 关闭；挂起 fetch/body 即使忽略 AbortSignal 也会在期限内结束；
- 超时后取消 in-flight 请求/响应体并请求关闭 dispatcher，不等待不返回的 transport close promise；
  超时结果保留 `failureKind: 'transient'`、`retryable: true`、`actionHint` 和 timings；
- `fetch_page` 在 balanced/high-recall 档位下先于 ToolExecutor 的泛化超时返回结构化 timeout，不再
  落到 `tool timed out after ...`；超时不改写为 `response-too-large` 或 deterministic failure。

**H3-Task 4（P0-4）：工具 schema 固定成本与提取预算校准（已完成）**

- `ToolProfileBudget` 新增 `maxExtractBytes`：balanced 4,096、high-recall 8,192、无 profile 默认
  8,192；`extract_content` 默认输出预算使用 `maxExtractBytes`，显式 `maxBytes` 仍可收紧且受档位上限
  约束；`fetch_page` 继续使用 `maxFetchTextBytes`；
- `extract_content` 工具定义压缩到 **1,777 字节**（目标 ≤1,800，压缩前 2,310），未删除参数或改变语义；
  `snapshotId`、`artifactRef` 与 `contentFingerprint`/`contentDigest` 的边界继续保留在工具描述中。

**H3-Task 5（P0-5）：瞬时 fetch 失败的 claim 回收与有界重试（已完成）**

- `ToolRunState` 新增 `releaseFetchClaim(url)`：按规范化 URL 删除本次 Run 的占位，不退还
  `usage.fetches`，因此重试仍受 `maxFetches`/`maxWallTimeMs` 约束；
- `fetch_page` 仅在 `classifyWebFetchFailure(...).retryable` 的 `WebFetchError` 路径释放占位，确定性
  失败继续保留 remembered-failure 语义，不把不可重试错误伪装成暂时失败。

**H3-Task 6（P0-6）：Provider 可见安全响应元数据（已完成）**

- `WebFetchClient` 记录有界 redirect hop（状态码与绝对 Location），并从响应头白名单提取
  `content-type`、`content-language`、`etag`、`last-modified`、`vary` 和 HTML canonical；
  `set-cookie`、authorization、任意请求/响应头均不进入结果；
- `PageSnapshot` 保留 `redirectHops`/`responseMetadata`；`fetch_page` Provider 可见内容只增加紧凑
  `responseMeta`，完整安全元数据留在 `ToolResult.diagnostics`，不泄露 diagnostics 或敏感 header。

**H3-Task 7（P0-7）：HTML 内嵌 JSON-LD / `__NEXT_DATA__` 定向提取（已完成）**

- 新增 `embedded-json.ts`，支持 `json-ld` 与 `next-data` 两类 HTML 内嵌 JSON block；只做 `JSON.parse`，
  不执行脚本，多 block 以数组返回，缺块/非法 JSON 分别返回 `embedded-json-not-found`/
  `invalid-embedded-json` 结构化失败；
- `extract_content` 新增 `embeddedJson` 路由，复用已有 `jsonPath`、`fields`、`itemStart`/`itemEnd` 和
  `maxBytes` 预算，不重新下载 snapshot；新增参数后 `extract_content` 工具定义保持 **1,772 字节**
  （目标 ≤1,800）。

**H3-Task 8（P1-8）：snapshot find/outline 与 extract 查询去重（已完成）**

- `extract_content` 新增 `find` 与 `maxMatches`（默认 5、上限 10），对已有 snapshot 的可见文本和 HTML
  heading 做 NFKC/大小写/空白/标点归一化查找，返回最多 `maxMatches` 个紧凑匹配
  `{ preview, range, recoveryRef, heading? }`，受 `maxBytes` 限制且不发起网络请求；
- `ToolRunState` 新增有界 `claimExtract(queryKey)`，同一 Run 内重复的 snapshot 提取返回轻量
  duplicate/skipped 结果，不重复向 Provider 注入相同内容；不同查询或分页参数仍可继续提取。

**H3-Task 9（P1-9）：预算/步数耗尽前的压缩最终综合（已完成）**

- AgentLoop 在即将达到 `maxSteps`、上下文/检索预算耗尽或普通 Provider 请求因超大上下文被拒绝
  （HTTP 400/413）且已有可用证据时，发起一次 tool-free finalization；
- 最终综合不再重发完整 Session/工具结果，而是发送有界的压缩证据摘要：原问题、最近进度、来源 URL、
  artifact/segment recovery refs 和未决不确定性；成功返回 `completed` 并保留 `partial`/`evidence`，
  失败保留 `max-steps-reached` 或预算错误与已有 evidence，不伪造答案；
- finalization 使用单次 Provider 尝试策略；仅当 Provider 拒绝超大最终请求时，使用更短的同一摘要重试
  一次。最终综合不携带 tools，不输出隐藏思维链。

**H3 后续：提取失败恢复与关键词规范化（2026-12-22）**

- `extract_content` 的 `keyword` 匹配增加 NFKC、大小写、空白和标点差异的归一化，例如 `7.8.  Upgrade`
  可以由 `7.8 upgrade` 命中；
- HTML snapshot 的关键词未命中时，结果现在返回最多 20 个 `available` heading previews、`actionHint` 和
  `snapshot:<id>#index` 恢复引用，便于模型改用 `heading` 或行/字节范围继续定位，而不是反复猜关键词；
- 验证：工具相关测试通过；该批恢复能力已并入 H3-Task 5–9 的离线收口验证。

**验证与边界**

- H3-Task 5–9 目标测试通过：Core tools、WebFetch、embedded JSON、large page、agent control/agent loop
  均通过；产品测试排除主线既有 Runner harness 用例后为 56 个测试文件、544 个测试通过；
- 格式检查、14 个 workspace 类型检查与 14 个 workspace 构建通过；
- main 完整 `npm run check` 仍会因独立维护的 Runner harness 用例（默认预算与 9 次检索脚本不一致）在测试
  阶段失败；本轮主线不修改 Runner，外部适配组件保留在独立分支；
- H3 修改已提交到当前主线（`c38626a`）；是否推送未在本日志记录。

**当前未完成项**

- H3-Task 1–9 已完成代码与离线验证；最终验收尚未执行；
- H3 已提交到主线（`c38626a`）；当前工作区保留 H4 未提交改动；外部适配组件保留在独立分支，
  未合并到本轮主线。

### 未包含内容与下一步

- H2 的 Task 7–11、13–16 已完成并记录；Task 12 的外部验收待执行；
- H3-Task 1–9 已完成代码与离线验证；H3 的收益与最终验收单独评审，不回填 H2 Task 12；
- H1/H2 的提交已分别存在于主线和外部适配分支；H3 已提交到主线（`c38626a`）；H4 修改尚未提交，
  是否提交由用户明确决定。

## 下一步

1. 先审查是否提交本轮 H4 修改；是否提交、是否推送由用户明确决定，不执行合并或推送；
2. 在独立验证环境中完成最终验收和收益复核；不要用单题结果写产品特判；
3. 通过 H2/H3 的证据审核后再更新 `docs/current-status.md`、路线图、架构和 release checklist，并关闭
   阶段 H；后续优化必须先用同模型、同网络的前后 trace 验证，不引入特定测试特判。

## H4：检索主链路与默认路径（代码与离线验证完成，Task 6 对照待执行）

状态：H4-Task 1–5 已完成代码、目标测试和离线检查；Task 6 的真实默认路径前后对照受外部 DNS
不可用与 `BOCHA_API_KEY` 未配置阻塞。本轮修改保持未提交，等待用户决定 Git 操作。

### H4-Task 1：默认路径失败分类基线（已完成代码与测试）

- `benchmarks/local-bench` 新增固定七类 `BenchFailureCategory` 与 `classifyBenchFailure`，区分
  `ok`、`tool-timeout`、`max-steps`、`execution-error`、`output-error`、`answer-mismatch` 和
  `format-error`；
- `BenchRunSummary` 聚合 `failureCategories`、`searchToolCalls`、`searchNonEmptyCases`；搜索非空只从
  `websearch` 工具 trace 的 `diagnostics.recall.retainedCount > 0` 提取，不混入机械评分；
- 目标测试：`benchmarks/local-bench/evaluate.test.ts`、`run-local.test.ts` 共 10 个通过；
- 2026-12-22 基线尝试 30/30 因外部 DNS 解析失败记为 `execution-error`，不是有效前后对照基线，
  详见 [`benchmarks/docs/local-dataset-runs.md`](../../benchmarks/docs/local-dataset-runs.md)。

### H4-Task 2：搜索客户端 HTTP 契约、博查与 Tavily 增强（已完成）

- 新增 `request.ts` 共享 HTTP JSON 请求层：组合外部 `AbortSignal` 与 timeout，仅对 408/429/5xx
  和临时网络错误做最多一次有界重试，400/401/403、无效 JSON 和已取消请求不重试；
- 新增 `BochaClient`，请求 `POST`、Bearer Key、`summary: true`、`count`、`page: 1`，映射
  `data.webPages.value`，优先 `summary`、回退 `snippet`；Key 不进入可序列化状态或错误文本；
- `TavilyClient` 仅在字段存在时发送 `search_depth`/`topic`/`time_range`，不默认发送
  `include_answer`；`DuckDuckGoClient` 保留 Instant Answer 映射并透传 signal/timeout；
- 当轮目标测试：`bocha.test.ts`、`websearch.test.ts`、`multi.test.ts` 共 45 个通过，类型检查通过。

### H4-Task 3：Fallback 编排与 TUI 默认搜索链（已完成）

- `MultiWebSearchClient` 新增 `mode: 'fanout' | 'fallback'`，默认 `fanout` 兼容旧行为；`fallback`
  按配置顺序串行，首个非空结果获胜，后续后端记录 `skipped`，主后端空结果/超时/失败继续下一个，
  全部失败时保留结构化 `failures`/`diagnostics`；
- 新增 `createTuiSearchClient(env)`：无真实 Key 时只返回 DuckDuckGo demo；仅配置 Tavily 时只使用
  Tavily；同时配置博查与 Tavily 时按 `bocha → tavily` fallback，不混入 DuckDuckGo；
- `README.md` 与 `.env.example` 已同步说明 `BOCHA_API_KEY`、`TAVILY_API_KEY` 和无 Key demo 边界；
- 当轮目标测试：`multi.test.ts`、`apps/tui/test/search-client.test.ts` 共 27 个通过，类型检查通过。

### H4-Task 4：统一超时链与默认运行预算（已完成）

- `createMiniHarness` 默认 `maxSteps: 12`、`toolTimeoutMs: 30_000`，显式覆盖保持生效；直接调用
  `createToolExecutor`/`createToolRuntime` 的 5,000ms 兼容默认值未改；
- DEFAULT/balanced 搜索与抓取超时为 15,000ms、工具 30,000ms；high-recall 搜索与抓取 20,000ms、
  工具 30,000ms；非超时载荷预算保持不变；
- `websearch` 默认 `maxResults: 8`、上限 10，并向搜索客户端透传工具 AbortSignal；`WebFetchClient`
  默认超时 15,000ms；`MultiWebSearchClient` 单后端默认 15,000ms，并在超时时真正 Abort 底层客户端；
- 当轮目标测试：core profile、tui-core harness controls、websearch、multi、webfetch client 共 80 个
  通过；相关旧测试断言已同步到新 profile 数值。

### H4-Task 5：检索专用提示词与 TUI 默认装配（已完成）

- 新增通用 `RETRIEVAL_SYSTEM_PROMPT`，覆盖仅依据工具证据、摘要只作线索、关键事实核对原文、
  第一句给结论、遵守格式/单位/语言、禁止编造 URL/数字/引用、证据不足说明不确定性、不重复
  query/URL、在剩余预算内收敛；
- `createTuiHarness` 默认注入该提示词；普通 `createMiniHarness` 不传 prompt 时继续使用
  `DEFAULT_SYSTEM_PROMPT`；未修改 TUI 页面、布局或交互；
- 目标测试：`apps/tui/test/harness.test.ts`、`packages/tui-core/test/harness.test.ts` 共 8 个通过。

### H4-Task 7：固定采样参数与可重复评测基线（代码完成，基线待跑）

- `DeepSeekProvider` 新增可选 `temperature`、`topP`、`seed`，仅显式配置时写入请求体，`temperature: 0` 保持为有效值；
- Runner 从 `CRAWLER_AGENT_TEMPERATURE`、`CRAWLER_AGENT_TOP_P`、`CRAWLER_AGENT_SEED` 解析采样参数，非法值在
  Provider 请求前明确失败；local-bench summary 记录实际 model、显式采样参数、`gitCommit` 和 `gitDirtyFiles`；
- 目标测试与类型检查已通过；固定采样两轮 H3/优化前基线尚未执行，因此不据此判断 H4 收益。

### H4-Task 8：Runner/TUI 默认检索装配、提示词和预算透传统一（已完成）

- 新增共享 `createEnvSearchClient`：同时配置真实 Key 时按 `bocha → tavily` fallback，仅一个真实 Key 时只用该后端，
  无真实 Key 时才使用 DuckDuckGo demo；TUI 与 Runner 复用同一装配，不再维护 Runner 独立搜索链和固定 5 秒截断；
- `MultiWebSearchClient` 保留 `min(input, backend)` 语义；`WebFetchClient` 默认值与 balanced/high-recall profile
  的 15s/20s 链路一致；
- Runner 读取 `CRAWLER_AGENT_BUDGET_PROFILE`（默认 balanced）及可选 `CRAWLER_AGENT_MAX_STEPS`、
  `CRAWLER_AGENT_TOOL_TIMEOUT_MS`，非法值在 Provider 请求前失败；系统提示词复用
  `RETRIEVAL_SYSTEM_PROMPT` 并叠加 Runner 输出边界，trace 记录实际提示词；
- local-bench 将生效 profile 传入 Runner，记录 `budgetProfile`，并在 trace 缺失或 profile 不一致时直接失败；
- 目标测试 7 个文件、32 个测试通过；相关包与 Runner 类型检查通过。

### H4-Task 9：extract_content 调用预算、失败恢复与索引复用（已完成）

- `ToolProfileBudget` 增加 `maxExtractCalls`/`maxExtractCallsPerSnapshot`：默认与 balanced 为 8/3，high-recall 为 12/4；
  `ToolRunState.claimExtractAttempt` 在内存中维护整 Run 与单 snapshot 次数，不新增 RunStore 持久字段；
- `extract_content` 先做 query 去重，再扣 extract attempt；超预算返回结构化 `resource-limit`、`extract-budget-exhausted`、
  scope/limit/used 和 actionHint，不冒充成功也不把局部预算当成全局 Run 预算；
- `keyword-no-match`、`find-no-match`、越界/非法范围返回 headings、outline、ranges 和可操作提示；大页面优先引导 outline/分段；
- 同一 `PageSnapshot` 的 compact search index 使用 `WeakMap` 跨多次 `find` 复用，不再逐次重建整页索引；
- 目标测试 4 个文件、83 个测试通过；`core`、`tools-webfetch`、`run-store` 类型检查通过。

### H4-Task 10：收紧 fetch 重试与软预算收敛（已完成）

- `fetch_page` 的瞬态自动重试仍最多一次，但仅当首次失败耗时 ≤ 2,000ms 且剩余 wall budget > 5,000ms；确定性失败、
  `unsafe-address` 永不自动重试，claim、Run 预算和 SSRF 语义保持不变；
- `AgentLoop` 在开始下一轮 Provider 请求前，若已有可用证据且 wall time 已使用到 80% 或 context 剩余不足 20%，
  进入一次无工具最终综合；硬取消和硬预算仍优先，触发原因写入最终综合提示、证据不确定性和失败信息；
- 历史工具结果投影继续在 Runner/AgentLoop 共用路径生效；旧的超阈值 `extract_content` 结果不再被 rich 投影重新注入
  完整正文，保留确定性摘要、artifact/segment 恢复引用，同时 Session 继续保存完整结果；
- 目标测试 3 个文件、90 个测试通过；RunStore/Runner 路径投影回归与 Runner 类型检查通过。

### H4-Task 6：H4 最终对照与决策门（代码回归完成，外部对照待执行）

- 2026-12-28 Runner H1 RunStore trace 输出已恢复并完成 `phase-h-v2` 本地复跑；H4 后续 P0/P1 已实现并复跑，
  `h2-v2-13` 从 64.8s 失败恢复为 19.1s completed；完整结果和问题记录见
  [`benchmarks/docs/local-dataset-runs.md`](../../benchmarks/docs/local-dataset-runs.md)；总 Token、p95 和工具失败数
  仍有回退，H4 后续优化决策门未通过，不进入 H5；

- 2026-12-29 H4-Task 7–10 代码回归：`npm run check` 通过，包含格式检查、全部 workspace 类型检查、
  62 个测试文件共 621 个测试和构建；`apps/runner` 单独类型检查通过；
- 2026-12-28 历史复跑见 `benchmarks/docs/local-dataset-runs.md`；该轮结果早于 Task 7–10，不作为固定采样后的最终对照；
- 真实默认路径对照未完成：外部 DNS 解析失败导致基线 30/30 `execution-error`，博查 Key 也未配置；
  fake-client、Tavily 参数映射和 fallback 装配测试通过，但不能替代真实网络验收；
- H4 决策门尚未通过，不进入 H5，不更新 `docs/current-status.md` 宣称阶段 H 关闭；
- 待网络恢复后，用同一题集、模型参数和网络条件重跑 H4 前/后默认路径，按计划记录搜索非空率、
  fallback 次数、工具失败/超时、max-steps、步数、时延、Token、机械通过率和失败分类，再决定是否
  进入 H5。

> 2027-01-01 决策更新：用户决定暂停 H4 最终决策门并直接启动 H5；此前 H4-Task 6 中“未达到就继续在 H4 下补充任务、不进入 H5”的表述是当轮暂停点，现已被本次纠偏阶段决策取代。H4 仍不关闭，后续可在 H5 稳定后单独复验。

## H5：检索闭环与预算模型纠偏

状态：进行中。阶段定义、状态对齐、设计和实施计划已完成；H5 第一轮代码实现与三组本地跑分已完成，
但 H5 决策门未通过，上下文预算和长尾成本仍需第二轮迭代；H5 不关闭，不进入 I/J。

### 启动前边界

- H4 代码快照 `fe872cb` 保留，不关闭 H4；H4 决策门未执行不能伪装为通过；
- H5 的目标不是继续压低 Token/耗时，而是在明确资源预算内完成可验证的检索任务；
- 保留快照缓存、compact index 复用、artifact 去重、精确去重、真实 Abort、SSRF 安全和只读并行上限；
- 不进入阶段 I/J，不实现浏览器自动化、登录态、图片识别或 Research Agent 能力。

### 计划覆盖

- 预算与检索循环：处理 `maxRetrievalRounds` 的硬终止语义、上下文累计记账和最终综合预算；
- 证据保留：修正 160 字节前缀摘要、最终综合丢证据、证据优先级和恢复引用；
- 抓取与缓存：修正 `fetch_page` 首屏、PageSnapshotCache、URL 去重和 artifact 恢复断裂；
- 工具与配置：实际接通工具白名单、Runner/TUI 默认装配、搜索 fallback/fanout 和固定阈值审查；
- 评测与观测：记录 `completionReason`、`partial`、预算资源、最终综合触发器、证据保留和工具 schema 成本；
- 前后对照：以 `fe872cb` 为 H5 pre-correction baseline，同题集、同模型参数、同网络条件验证。

### H5 第一轮实现记录（2027-01-01）

- `AgentLoop` 不再因 `maxRetrievalRounds` 硬停；`recordRetrievalRound()` 保留为遥测，真实搜索、抓取、
  上下文、墙钟和步骤预算仍生效；
- 软墙钟/上下文压力不再强制进入无工具综合，改为在请求中附加有界 `Budget pressure` 系统提示；
- `RunRecord`、RunStore trace 和本地评测记录增加 `budgetResource`、`finalizationTrigger`、`partial`、
  `completionReason` 及预算资源/最终综合统计；
- 最终综合使用当前投影证据窗口，不再只依赖 160 字节前缀摘要；最终综合重试上限调整为最多两次；
- 上下文投影优先保留来源、正文、表格、列表和恢复引用；上下文消耗改为同步投影后的工具结果用量；
- 缓存默认容量提升到 16 条/32MB；有 artifact store 时默认保留原始 HTML；`fetch_page` 首屏优先正文、
  表格、列表和标题内容；缓存淘汰后可通过 artifact 恢复；
- Runner 支持 `CRAWLER_AGENT_TOOL_NAMES` 白名单并透传到 MiniHarness/TUI；
- 目标测试与全仓 `npm run check` 曾通过（62 个测试文件、629 个测试），随后进行的本地跑分见下节。

### H5 第一轮跑分记录（2027-01-01）

- `phase-h-v1`：20/20 completed，机械通过 16/20，partial=6（`maxContextBytes=4`、`maxContextTokens=2`），
  总 Token 735,890，中位 Token 31,041.5，中位墙钟 18,313ms；
- `phase-h-v2` 重跑：30/30 completed，机械通过 23/30，partial=11（`maxContextBytes=7`、
  `maxContextTokens=3`、`maxWallTimeMs=1`），总 Token 875,423，中位 Token 25,291，中位墙钟
  13,829ms；failureCategories 为 `ok=13`、`budget-exhausted=11`、`answer-mismatch=6`；
- 用户 16 题：16/16 completed，机械通过 5/16，partial=15（`maxContextBytes=5`、
  `maxContextTokens=9`、`maxWallTimeMs=1`），总 Token 516,411，中位墙钟 8,674.5ms；
- 同代码 `temperature=0` 的两次 `phase-h-v2` 也存在明显波动：机械 26/30 与 23/30、总 Token
  1,176,026 与 875,423、partial 9 与 11；说明仅固定 temperature 不能替代 seed/top-p、重复运行和
  逐 case 对照。历史 H4 `2026-12-29-...fixed-sampling` 的 summary 未记录 temperature/seed，不能作为
  严格固定采样基线；
- 主要发现：最终综合证据保留率已从旧版约 5%–13% 提高到约 75%–97%，机械通过率明显提升；但去掉软
  终止后，上下文硬预算、工具调用次数、失败/长尾和 Token 成本出现回退。H5 未通过决策门，不进入 I/J。
- 运行明细见 `benchmarks/docs/local-dataset-runs.md` 和本机忽略记录
  `benchmarks/docs/2027-01-01-user-supplied-16-questions.md`；Bocha Key 仍缺失，相关实网验证为 pending。

### H5 下一轮需要解决的问题

1. 上下文窗口与单次工具结果/多轮工具累积不匹配，导致 11/30、15/16 仍触发 context budget；
2. 移除软强制后工具调用和长尾上升，需增加有界证据窗口/压缩和工具策略，而不是恢复硬轮次；
3. `fetch_page` 网络失败/长尾和 `extract_content` 未命中仍有较高数量，需要改进入口选择、重试策略和页面摘要；
4. Bocha 实网验证仍缺失，H5/H4 对照不能宣称完成；
5. 本地跑分需补齐工具 schema 成本、证据保留率和失败阶段汇总，随后重新做配对验证。

### H5 第二轮实现记录（2027-01-01）

- 新增上下文准入语义：单个工具结果超过当前剩余上下文时，保留有界内容和 `contextAdmission`
  诊断，标记 `size-limit` 而不立即把 Run 判成 budget failure；真实工具 claim/硬预算仍可终止；
- 新增连续 3 次工具失败收敛：进入一次无工具最终综合，结果显式记录 `completionReason`/
  `finalizationTrigger: 'tool-failure-limit'`，本地评测同步增加该分类；
- 最终综合、上下文投影、快照/artifact 恢复、工具白名单和固定采样配置保持第一轮实现；
- 全仓 `npm run check` 通过：62 个测试文件、632 个测试和构建通过。

### H5 第二轮跑分记录（2027-01-01）

- `phase-h-v1`：20/20 completed，机械通过 15/20（第一轮 16/20），partial=6（5 budget、1
  tool-failure-limit），总 Token 761,440，中位 Token 23,226，中位墙钟 17,412.5ms；
- `phase-h-v2`：30/30 completed，机械通过 23/30（第一轮重跑 23/30），partial=11（8
  maxContextBytes、3 tool-failure-limit），总 Token 1,258,101，中位 Token 24,944.5，工具 243；
- 用户 16 题：16/16 completed，机械通过 9/16（第一轮 5/16），partial=9（5 maxContextBytes、
  1 maxWallTimeMs、3 tool-failure-limit），总 Token 1,142,874，中位 Token 76,293.5，工具 214；
- 结论：上下文准入和失败收敛让更多证据能进入最终综合，16 题机械通过明显提高；但没有解决工具循环
  和 Token 成本问题，v2 Token 和工具调用继续上升，H5 决策门未通过，不能关闭 H5 或进入 I/J。

### H5 第三轮实现记录（2026-01-02）

- 修正终止归因：R2 中 8 个标为 `maxContextBytes` 的 v2 case 实际为 `max-steps-reached`；
  现已避免把 max-steps partial 误标为 budget exhaustion，local-bench 分类同步修正；
- `fetch_page` 载荷在保留 responseMeta/contentDigest/contentFingerprint/artifactRef 等契约的前提下，
  自动裁剪 segment/navigation/summary/description/title，使单次结果不超过 profile envelope；
- `extract_content` keyword 未命中时自动返回有界 outline/heading/ranges fallback，不再只返回 not-found；
- 实现当时按用户指令未运行 v1/v2/16 题测试；`npm test` 62 个文件、638 个测试通过，
  `npm run check` 全部通过；跑分已于 2027-01-02 按用户指令补跑，见下节「H5 第三轮跑分记录」。

### H5 第三轮跑分记录（2027-01-02）

- 配置：`balanced`、首次完整固定采样 `temperature=0, topP=1, seed=42`、默认五工具、仅 Tavily Key
  （Bocha 实网 pending）；代码为 `fe872cb` 加 R1–R3 未提交改动；
- `phase-h-v1`：20/20 completed，机械 16/20（R2 15），partial=5（2 max-steps、2 budget、
  1 tool-failure-limit），总 Token 647,326（R2 761,440，约 -15%），工具 143（R2 160）；
- `phase-h-v2`：30/30 completed，机械 26/30（R2 23），partial=9（5 max-steps、2 maxWallTimeMs、
  2 tool-failure-limit），总 Token 1,190,360（R2 1,258,101），工具 239（R2 243）；
- 用户 16 题：16/16 completed，机械 2/16，语义复核约 5/16 实质正确；partial=10（7 max-steps、
  2 maxContextTokens、1 tool-failure-limit），总 Token 1,030,511（R2 1,142,874），工具 191；
  数据集从 R2 trace 与本机日志重建，机械分组口径与 R1/R2 不同，跨轮机械分只能作参考；
- 关键证实：v1/v2 的 `maxContextBytes` partial 归零，R2 的 8 个 v2 "context partial" 确为
  max-steps；当前主要瓶颈是 12 步内的工具循环浪费（同 URL 重抓、同 snapshot 反复 extract 触发
  `extract-budget-exhausted` 22 次、网络失败无 host 冷却），不是上下文硬预算；
- v1/v2 机械未通过题中约半数为快照漂移（Node.js/TypeScript/IANA 官方数据在冻结快照后更新，
  模型抓取和报告本身正确），应与真实语义失败分开统计；
- 16 题失败集中于能力边界（图片内榜单/图表、登录态、JS 渲染、403），模型未编造答案；R2 与 R3
  采样配置不同（R2 无 seed/topP），16 题单轮下降不能断言质量回退，需同采样复跑；
- 运行明细见 `benchmarks/docs/local-dataset-runs.md` 2027-01-02 节；
- H5 决策门仍未通过：Bocha pending、16 题需同采样复跑、max-steps 工具循环未解决；H5 不关闭，
  I/J 继续阻塞。下一轮（R4）方向：工具循环策略（extract 耗尽后换源/换段、同 URL 重抓去重、
  host 失败冷却、证据充分提前作答），不扩大上下文/步数预算，不恢复轮次硬停。

### H5 第四轮实现记录（2027-01-02）

- 计划：[`docs/superpowers/plans/2027-01-01-phase-h5-retrieval-correction.md`](../superpowers/plans/2027-01-01-phase-h5-retrieval-correction.md)
  的「H5 第四轮（R4）」节（原独立 R4 计划文件已按用户指令合并进 H5 总计划）；
  目标是消除 R3 跑分暴露的 12 步内工具循环浪费，不改任何预算数字；
- duplicate fetch 现在返回可恢复引用：同 URL（含 fragment 变体）二次抓取返回原 snapshotId 与
  extract_content 续用提示，模型不再需要盲目重抓（对应 R3 v2 中 rfc9110.txt 抓 5 次的模式）；
- `extract-budget-exhausted`（snapshot 级与 run 级）改为有界 outline/headings/ranges fallback，
  显式标记 `fallbackReason`/`budgetScope`，无恢复线索时保持原错误；不消耗次数、不发网络请求；
- 新增 host 级 transient 失败冷却：同 host ≥2 次网络/超时/429/5xx 失败后，本 Run 内拦截该 host
  的后续 fetch 并提示换源（`host-cooldown` 结构化错误）；记忆随 runState 生命周期释放；
- AgentLoop：duplicate/skipped 结果对连续失败计数中性（不重置），且不计入可用证据；
- 全部改动失败测试先行（6 个新测试均先 RED 后 GREEN）；2 个既有 extract 耗尽测试按新行为更新；
- `npm run check` 通过：62 个测试文件、644 个测试、类型检查与构建；
- 本轮未运行跑分；H5 决策门仍未验证，H5 不关闭，I/J 继续阻塞。跑分待用户指令，
  同采样（temperature=0, topP=1, seed=42）对照 R3。

### H5 R4 + Bocha 首跑记录（2027-01-02）

- 用户提供 BOCHA_API_KEY，冒烟通过；按现有装配 Bocha 为主、Tavily 为备（fallback/order）；
- 16 题（与 R3 同数据集、同采样 seed=42）：16/16 completed，机械 1/16（R3 Tavily-only 2/16），
  partial=11，总 Token 1,154,378（R3 1,030,511），工具 246（R3 191），websearch 109（R3 73）；
- 本轮同时引入 R4 代码与 Bocha 两个变量，不是 R4 纯净对照；回退主因是 Bocha 英文/国际内容
  召回差（custom-04 由通过变为无法确认：同查询 Tavily 命中原文、Bocha 只有中文转载），
  中文题表现与 R3 相当；
- R4 机制按设计生效：duplicate 恢复引用 5 次、host 冷却 1 次、extract 耗尽 fallback 4 次、
  `extract-budget-exhausted` 错误 0（R3 7）；未见同 URL 重抓循环；
- 待办：Tavily-only 同采样复跑以单独验收 R4；Bocha 定位（中文专用/fanout/降为备）需对照后决策；
  运行明细见 `benchmarks/docs/local-dataset-runs.md` 2027-01-02 R4+Bocha 节；
- H5 决策门未通过，H5 不关闭，I/J 继续阻塞。

### H5 R4 纯净验收记录（2027-01-02，Tavily-only 16 题）

- 运行时 unset BOCHA_API_KEY（产品代码未改），与 R3 同采样/同数据集/同分组口径对照；
- 16/16 completed，机械 4/16（R3 2/16，其中 custom-14 为机械假阳性须剔除），语义复核 4/16
  实质正确（R3 约 5/16，轮间波动区间内持平）；总 Token 959,593（R3 1,030,511，约 -7%），
  工具 194（R3 191），中位墙钟 17,370.5ms（R3 19,974.5ms）；
- R4 机制验证：extract 耗尽 fallback 7 次、错误 0（R3 7 次错误）；host 冷却 2 次；
  16 题能力边界题居多，对循环修复不敏感，dup 恢复引用未触发；
- R4 的主要验收对象是 v2 的 5 个 max-steps 长文档案例，v2 同采样复跑待用户指令；
  Bocha 协同策略（fanout/中文启用/备用）同样待对照决策；
- 明细见 `benchmarks/docs/local-dataset-runs.md` 2027-01-02 R4 纯净验收节；
- H5 决策门未通过，H5 不关闭，I/J 继续阻塞。

### EXP-1 Firecrawl 渲染后备记录（2027-01-02）

- 用户提供 Firecrawl 免费档 Key；实现 `fetch_page` 渲染后备（空壳/反爬/登录提示触发，
  每 Run ≤3 次，`renderFallback` 显式标记，Key 不进日志）；失败测试先行 6 个新测试；
  `npm run check` 63 文件 650 测试通过；
- 冒烟证实：JS 渲染公开页（华工列表）可完整获取，登录态页面（抖音/知乎）仍不可获取；
- 16 题对照（Tavily-only 同采样）：机械 2/16、Token 1,017,872（基线 959,593）；后备仅触发
  3 次且均为登录态页面，无题目因此通过；唯一正面变化是 custom-09 更早收敛（Token 51k→13k）；
- 结论：16 题的主要能力边界是登录态而非 JS 渲染；登录态能力留给后续 Safety/浏览器阶段；
  EXP-1 不影响 H5 决策门，R4 v2 验收待执行；明细见 local-dataset-runs.md EXP-1 节。

### 阶段顺序调整记录（2027-01-02）

- 用户确认：I/J 顺序对调——**阶段 I = 图像理解**（先做），**阶段 J = 端到端 Demo 与 TUI**（后做）；
- 视觉模型首选：智谱 GLM-4V-Flash（免费档）；Provider 中立契约不变，厂商格式只在 adapter 内转换；
- 理由：16 题中图片内证据（微博榜单、Transformer 示意图、fast.ai 折线图）是当前最大能力缺口，
  先补齐识别能力再实现界面；TUI 可一次性纳入识别结果展示，避免重复设计；
- 已同步：`development-guide.md`（阶段表、两大节对调、已确认决策）、`current-roadmap.md`、
  `current-status.md`、`architecture.md`、`development-constraints.md`、`release-checklist.md`；
- 门禁不变：H5 决策门通过前不进入 I/J；本日志中历史章节的 I/J 字样保留当时含义
  （I=TUI、J=图像理解），不回改历史记录；
- 阶段 I 的首条端到端路径优先"爬取页面图片"；登录态 Cookie 注入作为独立小阶段另行排期。

### H5 R4 v2 验收记录（2027-01-02）

- Tavily-only、同采样 seed=42、与 R3 v2 配对；结果目录
  `2027-01-02-h5-round4-v2-tavily`；
- 30/30 completed，机械 26/30（持平），partial 9（持平）；max-steps 5→6（未达 ≤2 目标），
  总 Token 1,277,709（R3 1,190,360，+7.3%，未达"不高于"目标），工具 255（R3 239）；
- R4 机制全部验证生效：extract-budget-exhausted 错误 22→1（fallback 20 次）、host 冷却 5 次、
  duplicate 恢复引用 5 次、network-error 22→17、墙钟长尾被截断（16/23 由 60s 耗尽变快速收敛）；
- R3 的 max-steps 案例 11/18 本轮 completed；但 09 改为 .html/.txt 双源重复消耗仍 max-steps，
  12/13/14 等案例轮间漂移；机械未通过的 max-steps 案例两轮均为 3 例；
- **决策门未通过**：成本与 max-steps 未收敛。下一层根因是证据充分性判断缺失（缺少
  "证据足够即收敛"的停止判断），对应 H5 设计中未接入的 decideRetrievalAction()；R5 方向为证据充分性/提前作答，
  不再加机制或调预算；后续验收需至少两轮重复以对冲逐 case 漂移；
- H5 不关闭，I/J 继续阻塞；明细见 local-dataset-runs.md R4 v2 验收节。

### H5 收口记录（2027-01-02，用户豁免决策门）

- 用户明确选择方案 B：豁免 H5 决策门，H5 以"机制修复完成、成本收敛未达标"状态收口；
- 收口依据：R4 v2 机械 26/30 持平、全部机制验证生效、真实语义失败两轮均 3 例未恶化；
  未达标项为 max-steps（5→6）与 Token（+7.3%）；
- 遗留债务显式转移：R5「证据充分性/提前作答」（decideRetrievalAction 接入）改为阶段 I
  期间独立小轮次，不再阻塞阶段推进；登录态 Cookie 注入独立排期；H4/Bocha 完整外部对照
  仍 pending，不追认通过；
- 阶段 H 状态：H1 完成；H2/H3 实现+离线验证完成、外部验收 pending；H4 代码收口、决策门
  pending；H5 用户豁免收口（非验收通过）；
- 下一步：commit 存档后进入阶段 I（图像理解，智谱 GLM-4V-Flash），阶段 J（TUI）随后。

### H5 收口提交（2027-01-02）

- 用户批准提交，H5 全部改动作为单次提交收口（main）；
- 提交前验证：`npm run check` 63 个测试文件、650 个测试通过；无敏感文件或硬编码 Key；
- H5 以用户豁免决策门收口，不是验收通过；未达标项与根因见「H5 收口决策」；
- 下一步进入阶段 I（图像理解），视觉模型 Key 由用户配置后开工。
