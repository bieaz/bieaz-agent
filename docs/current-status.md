# 当前项目状态

> 更新时间：2026-12-14

本文件是当前项目进度的权威说明。其他文档中的状态描述应与本文件一致。

## 当前定位

项目是一个可测试的 Agent Harness 和单进程任务执行引擎，已完成教师要求的最低实现基线。当前不是
完整爬虫产品，但已具备真实模型工具调用闭环、基础网页搜索、页面级 WebFetch、任务级受控爬虫、
Task / Run 双层状态、任务调度、运行取消与重试、安全 resume、流式事件、usage、成本和运行指标，
以及 Run / Task 的 JSON 持久化能力。

当前仍保持两个明确边界：

1. TaskScheduler 是单进程调度器，不提供跨进程队列、抢占或分布式一致性；
2. `apps/tui` 在阶段 H 保持冻结，页面、交互、工具卡片和来源展示留给阶段 I。

阶段 H 已拆分为 H1「可观测性与运行证据」和 H2「执行效率与检索质量」。H1 的产品主路径已经完成：
持久 trace、稳定标识、usage/错误归因、搜索/抓取诊断和统一脱敏已接入并通过全仓检查。Runner
只属于外部 Harness Bench 包装层，当前按用户决定跳过，不进入产品业务分支，也不阻塞 H2 决策。

## 已完成

| 能力                        | 状态   | 说明                                                               |
| --------------------------- | ------ | ------------------------------------------------------------------ |
| Runtime                     | 已完成 | Context、Plugin、EventDispatcher                                   |
| Session / Message           | 已完成 | Run 级 Session、结构化消息、状态判别运行记录                       |
| Tool Registry / Runtime     | 已完成 | 注册、查找、执行、参数校验、超时、取消 signal                      |
| Agent Loop                  | 已完成 | 工具调用闭环、事件、取消、超时、流式聚合、usage 和 metrics         |
| MockProvider                | 已完成 | 可脚本化，支持验证结构化 Provider 错误                             |
| DeepSeekProvider            | 已完成 | 工具调用协议、SSE 流式、请求 signal/timeout 和 Provider 错误映射   |
| WebSearch 单后端            | 已完成 | DuckDuckGo、Tavily 二选一                                          |
| WebSearch 多后端融合        | 已完成 | provider 去重、融合、独立超时和失败策略                            |
| WebFetch 页面工具           | 已完成 | fetch_page / parse_links / extract_content 与安全边界              |
| Crawler Agent 策略层        | 已完成 | 任务范围、BFS、去重、限速、重试、结构化报告、crawl_site            |
| Session / Run 持久化        | 已完成 | JSONL Session / Event 日志、结构化失败元数据、恢复和回放           |
| Task Engine                 | 已完成 | Task 状态、任务级 retry、队列、并发、stop/resume、检查点和资源预算 |
| 运行观测数据                | 已完成 | Run usage/metrics、Task 汇总、cost 注入和严格持久化校验            |
| TUI                         | 已完成 | 最小交互入口，已加载 WebSearch / WebFetch / Crawler                |
| Demo                        | 已完成 | 离线可复现搜索闭环                                                 |
| CI                          | 已完成 | Ubuntu、macOS、Windows 通过                                        |
| 阶段 A 工程收尾             | 已完成 | License、版本策略、真正离线 Demo、一键验收脚本                     |
| 阶段 B Agent Core 可靠性    | 已完成 | Provider 异常路径、事件隔离、object 校验、Run Record               |
| 阶段 C WebSearch 多后端     | 已完成 | MultiWebSearchClient、融合与失败策略                               |
| 阶段 D WebFetch 工具        | 已完成 | tools-webfetch、fetch / parse / extract                            |
| 阶段 D1 WebFetch 安全加固   | 已完成 | DNS 固定、非公网 IP 拦截、流式限额、完整 body 超时                 |
| 阶段 E Crawler Agent        | 已完成 | crawler-agent 包、crawl_site preset、端到端集成                    |
| 阶段 F Session / Run 持久化 | 已完成 | run-store 私有 workspace、运行元数据、恢复、回放和校验             |
| 阶段 G0 Core 契约收口       | 已完成 | 方案 A Run/Session 契约、状态判别联合、ToolRuntime                 |
| 阶段 G1 Run 控制            | 已完成 | 取消、Run/Provider/Tool timeout、`cancelled` 持久化                |
| 阶段 G2 Provider 鲁棒性     | 已完成 | 错误分类、同 Run 请求级重试、attempt 事件和失败元数据              |
| 阶段 G3 Task 状态与重试     | 已完成 | TaskStore、状态转换、Task event、任务级 retry、旧 Run 不可变       |
| 阶段 G4 TaskScheduler       | 已完成 | FIFO、并发/队列限制、stop/resume、检查点、预算和重启对账           |
| 阶段 G5 流式与指标          | 已完成 | `agent.delta`、DeepSeek SSE、usage/token、cost、Run/Task metrics   |
| 阶段 H1 可观测性            | 已完成 | 产品主路径 trace、关联标识、usage/召回/耗时证据、诊断和脱敏        |

## 最近验证

- 全量 `npm run check` 通过：格式检查、`13` 个 workspace 类型检查、`33` 个测试文件共 `334` 个
  测试、`13` 个 workspace 构建。
- H1 集成验收通过：`trace.json` schema version 为 `1`，删除后可从 Session/Events/Result 重建；
  Task/Run/Step/Provider attempt/Tool call/Source 关联、usage 未知状态、上下文组成/分段耗时、
  search/fetch/extract/context recall、搜索/抓取诊断和统一脱敏均有测试覆盖。
- Task Engine 全套通过：`3` 个测试文件、`15` 个测试，覆盖 Task 持久化、任务级 retry、FIFO、
  并发/队列限制、stop/resume、检查点、resource budget、重启对账和 Task usage/metrics 汇总。
- Core streaming + LLM Provider 通过：`2` 个测试文件、`37` 个测试，覆盖流式文本、Tool Call
  分片、usage/cost、流式取消和 DeepSeek SSE。
- RunStore 通过：`2` 个测试文件、`37` 个测试，覆盖 usage/metrics 保存、旧记录兼容和非法字段拒绝。
- MiniHarness controls 通过：`3` 个测试，覆盖新增配置透传。
- `git diff --check` 通过；`git diff --name-only -- apps/tui` 无输出，阶段 G 未修改冻结 TUI。
- `npm run verify:clean` 可用于阶段收尾和发布前的干净环境复现。
- 真实环境验证：加载 `.env` 后启动 `npm run dev`，输入搜索任务，返回 `status: completed` 和 Tavily
  搜索结果。
- GitHub Actions 三个平台均通过。

## 未完成

- 阶段 H1 Runner 扩展：Harness Bench 协议输出、`<hb_result>`、Runner trace 转换和 `output_error`
  分类留待真实接入时实现；
- 阶段 H2：Run 内页面快照缓存与分段索引，工具结果预算和 artifact，上下文压缩，跨调用精确/近似去重，
  搜索/抓取/重定向/字节/Token/时间预算与 `balanced`/`high-recall` 档位，有界只读并行，后端健康
  fan-out，页面分类，来源独立性，多阶段检索和证据充分时的一次无工具收束；
- 阶段 I：端到端爬虫 Demo、TUI 视觉与布局、工具卡片、状态交互、来源链接和流式展示；
- 阶段 J：图片识别、图片来源安全处理、图片引用持久化和识别结果展示；
- 跨进程任务队列、分布式 worker、任务抢占和多主机一致性；
- Safety 深化：`robots.txt`、浏览器渲染、Cookie、代理、登录态和凭据脱敏。

## 已知限制

- WebSearch 多后端融合已实现；DuckDuckGo 在部分网络环境下仍可能不可用。
- `apps/demo` 默认使用离线固定响应；只有设置 `CRAWLER_DEMO_LIVE=1` 才会访问真实 DuckDuckGo。
- TUI 当前保持最小交互形态；阶段 I 将重新设计页面、工具调用、推理摘要和来源链接展示。
- TaskScheduler 只在当前 Node.js 进程内调度。进程重启后，没有活动执行者的 `running` Task 会被
  标记为 `failed/interrupted`，保留检查点但不自动恢复。
- 调度器的 `resume` 依赖安全 checkpoint；工具批次未完成、工具不响应取消或工具执行中被取消时，
  checkpoint 会标记为 `resume-unsafe`，此时必须显式 retry 或新建 Task。
- 流式 `agent.delta` 在 Provider attempt 完整成功前发出。如果流中途失败并触发同 Run 的请求级
  重试，事件消费者可能看到重复文本增量；最终 answer/usage 不会重复。后续可通过 attempt 级流
  标识或“缓冲后提交”解决。
- Provider 未报告 usage 时保持 `undefined`，不伪造 token；cost 依赖应用注入的 `CostEstimator`。
- RunStore 和 TaskStore 只负责本地 JSON / JSONL 持久化；RunStore 已提供可加载、可重建的派生
  trace，但不提供外部日志/metrics 导出器，也不包含 Runner Harness trace 转换。
- usage 未知状态已进入 trace 并能归因到 Provider attempt；TUI 展示和跨 Task 聚合视图留待阶段 I。
- `fetch_page` 当前返回 `FetchedPage`，其中包含原始 `body` HTML；大页面可能反复进入 Provider
  上下文，尚无工具结果预算、artifact 引用或历史结果压缩。
- WebSearch 已有后端 attempt、timeout、fallback、空结果原因和 recall 诊断；更细的页面反爬/登录/
  空页可用性分类和进一步检索预算属于 H2。
- Crawler Agent 当前仍是任务内部串行 BFS；尚未提供浏览器渲染、Cookie、代理或登录态能力。
- Crawler Agent 尚未解析 `robots.txt`；同 host 调度以页面请求为起点，单次 `fetchPage()` 内部
  的重定向 hop 不单独经过 Crawler 的 `RequestScheduler`，其数量受 `maxRedirects` 和任务 deadline
  限制。
- TUI 已加载 `runStorePreset`、`webFetchPreset` 和 `crawlerPreset`；没有 `DEEPSEEK_API_KEY` 时
  MockProvider 仍固定调用 `websearch`。每次完成运行会输出 `run: <runId>`。
- 阶段 G0 采用方案 A：每次 TUI 输入创建独立 Run 和 Session，尚不支持跨输入上下文；升级到
  B/C 方案需要引入 SessionStore 或显式持久 Session。
- 默认离线 Demo 仍只演示搜索，独立 Crawler Demo 尚未实现。
- `crawl_site` 的任务报告中会保留 URL；统一凭据脱敏留给 H1。
- `.env` 不会被 Node.js 自动读取，启动前需要 `source .env`。
- Run 取消 signal 会传播到 Provider 和工具执行上下文，但工具是否真正停止取决于工具是否配合
  signal；当前没有强制终止内部副作用的机制。
- Provider 请求级重试只覆盖同一 Run 内的单次 Provider 请求周期；任务级 retry 和 safe resume
  则会创建新的 Run。Provider 必须配合传入的 signal 和 timeout，否则外部无法可靠终止其内部 I/O。

## 下一步

阶段 A-F、G0-G5 和 H1 产品主路径已完成。下一步等待用户确认是否进入 H2「执行效率与检索质量」；
Runner Task 5 仅在开始实际 Harness Bench 接入时恢复，不作为当前产品主路径的前置条件。
H1/H2 共用 [`docs/progress/0017-phase-h-observability-efficiency.md`](progress/0017-phase-h-observability-efficiency.md)，
执行计划见
[`docs/superpowers/plans/2026-12-14-phase-h-observability-efficiency.md`](superpowers/plans/2026-12-14-phase-h-observability-efficiency.md)。
H 不重做取消/重试核心逻辑，不修改 `apps/tui` 页面；阶段 I 再实现 UI 视觉、工具卡片、状态交互和
来源链接。阶段 J 只做图片识别，不包含图片生成、视频、音频或文档解析。

## 相关文档

- `README.md`
- `docs/current-roadmap.md`
- `docs/architecture.md`
- `docs/development-guide.md`
- `docs/release-checklist.md`
- `docs/progress/0017-phase-h-observability-efficiency.md`
- `docs/archive/README.md`（仅历史审计时阅读）
