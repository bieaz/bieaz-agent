# 当前项目状态

> 更新时间：2027-01-02

本文件是当前项目进度的权威说明。其他文档中的状态描述应与本文件一致。

## 当前定位

项目是一个可测试的 Agent Harness 和单进程任务执行引擎，已完成教师要求的最低实现基线。当前不是
完整爬虫产品，但已具备真实模型工具调用闭环、基础网页搜索、页面级 WebFetch、任务级受控爬虫、
Task / Run 双层状态、任务调度、运行取消与重试、安全 resume、流式事件、usage、成本和运行指标，
以及 Run / Task 的 JSON 持久化能力。

当前仍保持两个明确边界：

1. TaskScheduler 是单进程调度器，不提供跨进程队列、抢占或分布式一致性；
2. `apps/tui` 在阶段 H 保持冻结，页面、交互、工具卡片和来源展示留给阶段 J（2027-01-02 起 TUI 由原阶段 I 改编号为 J）。

阶段 H 已拆分为 H1「可观测性与运行证据」、H2「执行效率与检索质量」、H3「回归暴露的 P0 收口」、
H4「检索主链路与默认路径」和 H5「检索闭环与预算模型纠偏」。H1 已完成；H2/H3/H4 的实现和离线验证
记录已落地，但 H2 Task 12 外部验收、H3 外部收益验证和 H4 决策门仍未完成。H4 的代码快照已提交为
`fe872cb`，当前不关闭 H4；H5 已完成 R1–R4 四轮实现和多轮本地跑分，2027-01-02 用户豁免决策门收口（机制修复完成、成本收敛未达标，遗留债务转 R5）；阶段 I（图像理解）解除阻塞，阶段 J（TUI）等待 I。Runner 属于外部调用包装层，
不进入产品业务分支；Bocha 实网验证和 H4 最终决策门仍为 pending。

## 已完成

| 能力                        | 状态                                | 说明                                                               |
| --------------------------- | ----------------------------------- | ------------------------------------------------------------------ |
| Runtime                     | 已完成                              | Context、Plugin、EventDispatcher                                   |
| Session / Message           | 已完成                              | Run 级 Session、结构化消息、状态判别运行记录                       |
| Tool Registry / Runtime     | 已完成                              | 注册、查找、执行、参数校验、超时、取消 signal                      |
| Agent Loop                  | 已完成                              | 工具调用闭环、事件、取消、超时、流式聚合、usage 和 metrics         |
| MockProvider                | 已完成                              | 可脚本化，支持验证结构化 Provider 错误                             |
| DeepSeekProvider            | 已完成                              | 工具调用协议、SSE 流式、请求 signal/timeout 和 Provider 错误映射   |
| WebSearch 单后端            | 已完成                              | DuckDuckGo、Tavily 二选一                                          |
| WebSearch 多后端融合        | 已完成                              | provider 去重、融合、独立超时和失败策略                            |
| WebFetch 页面工具           | 已完成                              | fetch_page / parse_links / extract_content 与安全边界              |
| Crawler Agent 策略层        | 已完成                              | 任务范围、BFS、去重、限速、重试、结构化报告、crawl_site            |
| Session / Run 持久化        | 已完成                              | JSONL Session / Event 日志、结构化失败元数据、恢复和回放           |
| Task Engine                 | 已完成                              | Task 状态、任务级 retry、队列、并发、stop/resume、检查点和资源预算 |
| 运行观测数据                | 已完成                              | Run usage/metrics、Task 汇总、cost 注入和严格持久化校验            |
| TUI                         | 已完成                              | 最小交互入口，已加载 WebSearch / WebFetch / Crawler                |
| Demo                        | 已完成                              | 离线可复现搜索闭环                                                 |
| CI                          | 已完成                              | Ubuntu、macOS、Windows 通过                                        |
| 阶段 A 工程收尾             | 已完成                              | License、版本策略、真正离线 Demo、一键验收脚本                     |
| 阶段 B Agent Core 可靠性    | 已完成                              | Provider 异常路径、事件隔离、object 校验、Run Record               |
| 阶段 C WebSearch 多后端     | 已完成                              | MultiWebSearchClient、融合与失败策略                               |
| 阶段 D WebFetch 工具        | 已完成                              | tools-webfetch、fetch / parse / extract                            |
| 阶段 D1 WebFetch 安全加固   | 已完成                              | DNS 固定、非公网 IP 拦截、流式限额、完整 body 超时                 |
| 阶段 E Crawler Agent        | 已完成                              | crawler-agent 包、crawl_site preset、端到端集成                    |
| 阶段 F Session / Run 持久化 | 已完成                              | run-store 私有 workspace、运行元数据、恢复、回放和校验             |
| 阶段 G0 Core 契约收口       | 已完成                              | 方案 A Run/Session 契约、状态判别联合、ToolRuntime                 |
| 阶段 G1 Run 控制            | 已完成                              | 取消、Run/Provider/Tool timeout、`cancelled` 持久化                |
| 阶段 G2 Provider 鲁棒性     | 已完成                              | 错误分类、同 Run 请求级重试、attempt 事件和失败元数据              |
| 阶段 G3 Task 状态与重试     | 已完成                              | TaskStore、状态转换、Task event、任务级 retry、旧 Run 不可变       |
| 阶段 G4 TaskScheduler       | 已完成                              | FIFO、并发/队列限制、stop/resume、检查点、预算和重启对账           |
| 阶段 G5 流式与指标          | 已完成                              | `agent.delta`、DeepSeek SSE、usage/token、cost、Run/Task metrics   |
| 阶段 H1 可观测性            | 已完成                              | 产品主路径 trace、关联标识、usage/召回/耗时证据、诊断和脱敏        |
| 阶段 H2 执行效率与检索质量  | 实现已落地，阶段未关闭              | Task 12 外部配对验收尚未完成                                       |
| 阶段 H3 回归 P0 收口        | 实现与离线验证完成                  | 外部收益验证待执行                                                 |
| 阶段 H4 检索主链路          | 代码快照已提交，决策门未执行/未通过 | `fe872cb` 已提交；H4 不关闭，Bocha/外部对照仍待验证                |
| 阶段 H5 检索闭环与预算纠偏  | 已收口（用户豁免决策门）            | R1–R4 机制修复完成；max-steps/Token 未达标转遗留债务（R5）         |

## 最近验证

- 全量 `npm run check` 通过：格式检查、`13` 个 workspace 类型检查、`62` 个测试文件共 `621` 个
  测试、`13` 个 workspace 构建；H4 代码快照提交为 `fe872cb`。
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

- 阶段 H2：实现已落地，Task 12 外部配对验收待执行，阶段未关闭；
- 阶段 H3：实现与离线验证完成，外部收益验证待执行；
- 阶段 H4：代码快照已提交，决策门未执行/此前未通过，不关闭阶段；
- 阶段 H5：检索闭环、预算模型、证据保留、缓存恢复、工具配置和评测口径纠偏，当前进行中；
- 阶段 I：图片识别、图片来源安全处理、图片引用持久化和识别结果（首选智谱 GLM-4V-Flash 免费档）；
- 阶段 J：端到端爬虫 Demo、TUI 视觉与布局、工具卡片、状态交互、来源链接、识别结果和流式展示；
- 跨进程任务队列、分布式 worker、任务抢占和多主机一致性；
- Safety 深化：`robots.txt`、浏览器渲染、Cookie、代理、登录态和凭据脱敏。

## 已知限制

- WebSearch 多后端融合已实现；DuckDuckGo 在部分网络环境下仍可能不可用。
- `apps/demo` 默认使用离线固定响应；只有设置 `CRAWLER_DEMO_LIVE=1` 才会访问真实 DuckDuckGo。
- TUI 当前保持最小交互形态；阶段 J 将重新设计页面、工具调用、推理摘要和来源链接展示。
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
- usage 未知状态已进入 trace 并能归因到 Provider attempt；TUI 展示和跨 Task 聚合视图留待阶段 J。
- H5 R1–R4 已修复：检索轮次硬停、最终综合证据丢失、投影摘要、快照容量/恢复、工具白名单、
  max-steps 归因、fetch 载荷、extract 回退和工具循环（duplicate 恢复引用/host 冷却）；
  剩余长尾主要是登录态/图片证据缺口，分别留给登录态小阶段和阶段 I（图像理解）；
- H4/H5 的真实默认路径对照仍需固定采样、同题集和同网络条件；当前只有 Bocha key 缺失、
  Tavily 路径可用的验证结果，不能把单侧结果当作最终收益。
- Crawler Agent 当前仍是任务内部串行 BFS；尚未提供浏览器渲染、Cookie、代理或登录态能力。
- Crawler Agent 尚未解析 `robots.txt`；同 host 调度以页面请求为起点，单次 `fetchPage()` 内部
  的重定向 hop 不单独经过 Crawler 的 `RequestScheduler`，其数量受 `maxRedirects` 和任务 deadline
  限制。
- TUI 已加载 `runStorePreset`、`webFetchPreset` 和 `crawlerPreset`；没有 `DEEPSEEK_API_KEY` 时
  MockProvider 仍固定调用 `websearch`。每次完成运行会输出 `run: <runId>`。
- 阶段 G0 采用方案 A：每次 TUI 输入创建独立 Run 和 Session，尚不支持跨输入上下文；升级到
  B/C 方案需要引入 SessionStore 或显式持久 Session。
- 默认离线 Demo 仍只演示搜索，独立 Crawler Demo 尚未实现。
- `crawl_site` 的任务报告中会保留 URL；敏感信息由 H1 的统一脱敏边界处理，H5 继续检查 trace 中非敏感 URL 参数的可恢复性。
- `.env` 不会被 Node.js 自动读取，启动前需要 `source .env`。
- Run 取消 signal 会传播到 Provider 和工具执行上下文，但工具是否真正停止取决于工具是否配合
  signal；当前没有强制终止内部副作用的机制。
- Provider 请求级重试只覆盖同一 Run 内的单次 Provider 请求周期；任务级 retry 和 safe resume
  则会创建新的 Run。Provider 必须配合传入的 signal 和 timeout，否则外部无法可靠终止其内部 I/O。

## 下一步

阶段 A-F、G0-G5 和 H1 产品主路径已完成。H2/H3/H4 的实现和验证记录已保留，H4 不关闭。
H5 已完成 R1–R4 四轮实现并于 2027-01-02 由用户豁免决策门收口：轮次硬停移除、证据投影、缓存/白名单、上下文准入、失败收敛、
max-steps 归因修正、fetch 载荷收敛、extract 自动回退和 R4 工具循环策略（duplicate 恢复引用、
extract 耗尽有界回退、host 冷却、skipped 中性），零预算数字改动；另有 EXP-1 Firecrawl 渲染
后备（免费档，16 题无通过率收益，登录态页面不可获取）。R3/R4 已完成 16 题同采样对照（质量持平、
Token 下降）；R4 的 v2（30 题）验收已执行：机械 26/30 持平、机制全部生效，但 max-steps 与 Token 未达标；用户裁定豁免门禁收口，未达标项转为遗留债务（R5 证据充分性，阶段 I 期间穿插）。下一步 commit 存档后进入阶段 I（图像理解）；后续总计划见
[`docs/superpowers/plans/2027-01-02-phase-i-vision-understanding.md`](superpowers/plans/2027-01-02-phase-i-vision-understanding.md)。H4 决策门不再阻塞 H5，但不得把 H4 记为通过；Bocha Key 已到位并完成 16 题首跑
（英文召回回退，定位待对照决策），H4 的后续外部对照可在 H5 稳定后单独复验。

H 阶段进度见
[`docs/progress/0017-phase-h-observability-efficiency.md`](progress/0017-phase-h-observability-efficiency.md)；
H5 设计见
[`docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`](superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md)。
H5 不重做取消/重试核心逻辑，不修改 `apps/tui` 页面。2027-01-02 用户确认 I/J 顺序对调：阶段 I
先做图像理解（视觉模型首选智谱 GLM-4V-Flash，免费档；只做识别，不做图片生成、视频、音频或文档
解析），阶段 J 再做 UI 视觉、工具卡片、状态交互、来源链接和识别结果展示。

## 相关文档

- `README.md`
- `docs/current-roadmap.md`
- `docs/architecture.md`
- `docs/development-guide.md`
- `docs/release-checklist.md`
- `docs/progress/0017-phase-h-observability-efficiency.md`
- `docs/superpowers/specs/2027-01-01-phase-h5-retrieval-correction-design.md`
- `docs/archive/README.md`（仅历史审计时阅读）
