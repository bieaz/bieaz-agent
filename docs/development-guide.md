# 开发指南

> 本文件把当前开发方向整合为按字母命名的阶段，用于明确每个阶段该完成什么功能、如何验收，以及不能提前做什么。
> 阶段顺序是建议顺序，每次只推进一个阶段。

## 当前基线

项目已经具备：

- Runtime：Context、Plugin、EventDispatcher；
- Core：Session、Tool Runtime、Agent Loop；
- LLM：MockProvider、DeepSeekProvider，以及统一 Provider 错误分类、请求级重试和 SSE 流式；
- WebSearch：DuckDuckGo、Tavily 单后端；
- WebFetch：页面抓取、链接解析、正文提取和请求安全边界；
- Crawler Agent：任务级策略、BFS、限速、重试、报告和 `crawl_site`；
- Session / Run：JSONL 持久化、校验加载、Session 恢复和审计回放；
- Task Engine：Task / Run 双层状态、任务级 retry、单进程调度、stop/resume、检查点和资源预算；
- Execution Metrics：流式事件、token usage、cost、Provider/Tool/Run 指标和 Task 级汇总；
- TUI：最小交互入口；
- Demo：可复现的搜索工具闭环；
- CI：Ubuntu、macOS、Windows 验证；
- 文档：README、architecture、current status、release checklist、progress log。

## 阶段总览

| 阶段 | 名称                      | 状态                              | 目标                                                          |
| ---- | ------------------------- | --------------------------------- | ------------------------------------------------------------- |
| A    | 工程基线与可复现交付      | 完成                              | 让仓库可复现、可验证、文档一致、无密钥风险                    |
| B    | Agent Core 可靠性强化     | 完成                              | 补强 Agent 失败路径和运行记录                                 |
| C    | WebSearch 多后端融合      | 完成                              | 从单后端搜索升级为可融合、可去重、可失败降级的多后端搜索      |
| D    | WebFetch 与 Crawler Tools | 完成                              | 增加真正抓取页面和解析内容的能力                              |
| D1   | WebFetch 安全加固         | 完成                              | 固定 DNS、拦截非公网地址、限制流式响应和完整 body 超时        |
| E    | Crawler Agent 策略层      | 完成                              | 让 Agent 在受控任务策略下推进爬取                             |
| F    | Session / Run 持久化      | 完成                              | 保存、恢复和回放运行记录                                      |
| G0   | Core 契约收口             | 完成                              | 固化 Run 级 Session，并统一 Core 接口与终止记录               |
| G    | LLM 与任务执行鲁棒性      | 完成                              | Task/Run 状态、调度、取消/重试、resume、流式和指标            |
| H1   | 可观测性与运行证据        | 完成                              | 可重建 trace、attempt 关联、上下文/耗时/召回证据和脱敏        |
| H2   | 执行效率与检索质量        | 实现已落地，阶段未关闭            | 页面快照/分段、预算档位、去重、并行、多阶段检索和来源独立性   |
| H3   | 回归暴露的 P0 收口        | 实现/离线验证完成，外部验收待执行 | 回归 P0 收口与诊断记录                                        |
| H4   | 检索主链路与默认路径      | 代码快照已提交，决策门暂停        | H4 实现记录保留，不关闭阶段                                   |
| H5   | 检索闭环与预算模型纠偏    | 进行中（计划完成，代码未开始）    | 预算、证据、缓存、工具配置和评测口径纠偏                      |
| I    | 图像理解能力              | 待开始（H5 已收口）               | 图片来源安全处理、视觉模型适配（智谱 GLM-4V-Flash）、图片识别 |
| J    | 端到端 Demo 与 TUI 交互   | 阻塞，等待阶段 I 完成             | 升级视觉、布局、工具卡片、状态交互、来源链接和识别结果展示    |

### 未来能力落位

| 需求                 | H1：运行证据与契约                            | H2/H5：执行质量                  | I：TUI 展示                       | J：图像理解                                   |
| -------------------- | --------------------------------------------- | -------------------------------- | --------------------------------- | --------------------------------------------- |
| 页面美观、布局、主题 | 不负责视觉实现                                | 不负责视觉实现                   | 主责；G、H 期间不改最小 TUI       | 只适配后续图片来源展示                        |
| 工具调用显示         | 定义状态、参数摘要、耗时、错误和脱敏规则      | 约束结果大小、截断和压缩         | 实现工具调用卡片和增量状态        | 适配图片识别工具结果                          |
| 思考过程显示         | 定义可公开的进度摘要、步骤和状态事件          | 不增加隐藏思维链                 | 展示摘要和步骤，不展示隐藏思维链  | 展示图片识别处理进度                          |
| 信息来源链接         | 定义标题、URL、域名、时间、来源工具和引用关系 | 对来源做去重、相关性和可信度排序 | 展示可复制 / 可点击链接与来源列表 | 增加图片来源和识别结果                        |
| 图片识别             | H1 预留图片来源和识别结果的可展示结构         | 不实现图片处理                   | J 展示图片、来源和文本识别结果    | I 定义 image content part、图片引用和视觉适配 |

原则：H 先稳定数据，I 再做展示，J 再增加图片识别能力。不得让 TUI 直接解析非结构化日志，
也不得为了视觉效果把 Task、Run 或工具状态复制到 UI 私有模型。

## 阶段 A：工程基线与可复现交付

### 目标

- 仓库可以在干净环境复现；
- CI 可以验证核心检查；
- 文档与真实实现一致；
- 本地密钥不进入版本控制；
- 版本记录明确。

### 完成内容

1. 确认 `npm ci`、`npm run build`、`npm run check` 在干净环境通过；
2. 确认 `.env` 被忽略，只有 `.env.example` 被跟踪；
3. 确认 README 的启动、配置、测试命令与真实脚本一致；
4. 确认架构文档与当前依赖方向一致；
5. 建立版本策略；
6. 补充 License；
7. 整理并提交当前未提交改动。

### 完成标准

```text
npm ci
npm run build
npm run check
node apps/demo/dist/index.js
```

全部通过，且 `git status` 干净或每个未提交改动都已理解。

## 工程脚本说明

### `npm run verify:clean`

- **做什么**：从干净依赖开始做一次完整、可复现的验收。执行顺序为
  `npm ci`、`npm run build`、`npm run check`、`node apps/demo/dist/index.js`。
- **什么时候用**：阶段收尾、发布前验证，或需要在本地复现 CI 核心检查时。
- **如何使用**：在仓库根目录执行 `npm run verify:clean`。`npm ci` 会先按
  `package-lock.json` 重建 `node_modules`，因此首次运行前确保 Node.js 22+、npm 10+ 可用。
- **与 `npm run check` 的区别**：`check` 只做格式检查、类型检查、测试和构建；
  `verify:clean` 在此基础上增加了 `npm ci` 的干净依赖安装和
  `node apps/demo/dist/index.js` 的离线 demo 验收。

## 阶段 B：Agent Core 可靠性强化

### 目标

让 Agent Loop 在异常输入、模型失败和工具失败时行为可预期。

### 完成内容

1. Provider 异常测试：
   - 网络失败；
   - 非法响应；
   - `request()` 抛错；
   - Agent 返回结构化 `failed`。
2. 核对 System Prompt 是否作为 Session 历史真源保存；
3. 核对 JSON Schema 校验是否覆盖：
   - 类型；
   - `required`；
   - `object`；
   - unknown 字段；
   - string / number / boolean / enum。
4. Run Record 增强：
   - 记录工具调用结果；
   - 记录失败原因；
   - 为后续回放保留事件序列。
5. 事件错误策略：
   - 单个 handler 抛错不影响其他 handler；
   - 聚合或记录错误。
6. 移除字符串服务键，只保留 `ServiceToken<T>`。

### 完成标准

- 新增失败路径测试全部通过；
- `npm run check` 通过；
- 事件系统在 handler 异常时有明确行为。

## 阶段 C：WebSearch 多后端融合

### 目标

让 `websearch` 从单后端选择升级为多后端组合。

### 完成内容

1. 结果携带 provider 标识；
2. canonical URL 去重；
3. 明确融合策略：
   - provider 顺序；
   - 加权；
   - 交错；
   - Reciprocal Rank Fusion。
4. 明确 backend 失败策略：
   - ignore；
   - degrade；
   - partial results；
   - fail overall。
5. 每个 backend 独立超时和取消；
6. 明确 `maxResults` 语义，推荐为融合后最终结果数；
7. 必要时增加 rank 或 score 元数据。

### 完成标准

- 多后端客户端有测试；
- 去重、超时、失败策略可复现；
- 单后端行为仍可作为默认路径。

## 阶段 D：WebFetch 与 Crawler Tools

### 目标

补齐真正抓取和解析页面的能力，而不是只搜索摘要。

### 新增包

```text
packages/tools-webfetch/
```

或统一为：

```text
packages/crawler-tools/
```

### 首批工具

1. `fetch_page`：抓取页面；
2. `parse_links`：提取链接；
3. `extract_content`：提取正文或字段。

### 必须实现的安全边界

- URL 协议白名单；
- DNS 解析后 IP 校验；
- 私有网络、环回和链路本地地址防护；
- 重定向次数限制；
- 请求超时；
- 响应大小限制；
- User-Agent 配置；
- Content-Type 检查；
- HTML 解析输入限制；
- 敏感信息脱敏；
- 结构化错误返回。

### 完成标准

- 每个工具都有成功和失败测试；
- SSRF 测试覆盖私网 IP、环回、链路本地；
- 大响应、超时、重定向均有测试。

## 阶段 E：Crawler Agent 策略层

> 状态：已完成。E 是一个单一交付阶段，不拆分为 E1 / E2 / E3，也不新增额外阶段进度文件。

### 目标

让 Agent 在受控策略下执行爬取任务，而不是随意调用工具。

### 新增包

```text
packages/crawler-agent/
```

### 完成内容

1. 新增 `packages/crawler-agent`，保持 Core 与业务策略解耦；
2. `CrawlTask` / `CrawlerPolicy` 支持 goal、多个种子 URL、origin / host / allowlist 范围、
   最大页面数、最大深度、请求超时、任务预算和每页摘要长度；
3. 实现确定性 FIFO BFS、URL 规范化、最小深度去重和页面级别失败隔离；
4. 在每次 fetch 和重定向 hop 前执行内部 `requestGuard`，并在最终 URL 返回后再次校验范围；
5. `WebFetchClient` 增加类型化 `WebFetchErrorCode`，支持 timeout / network-error 和指定
   HTTP 状态重试，永久 4xx 不重试；
6. 实现同 host 请求间隔、固定 250 ms 重试退避、重试限速和任务剩余预算限时；
7. 输出结构化 `CrawlReport`，包含页面结果、成功 / 失败计数、链接统计、停止原因和持续时间；
8. 新增唯一 LLM 可见爬虫工具 `crawl_site`，不暴露 DNS、`requestGuard` 或完整 HTML；
9. `crawlerPreset` 只注册 `crawl_site`，默认 3 页、深度 1、4 秒任务预算；
10. 使用 `createMiniHarness()` 和脚本化 Provider 验证 Agent → tool → crawler → report 闭环。

### 本次未做

- Session / Run 持久化、恢复和回放；
- 暂停、恢复、跨进程任务队列和多主机并发；
- `robots.txt`、浏览器渲染、Cookie、代理和登录态；
- 可观测性、统一日志脱敏和成本统计；
- 独立端到端 Crawler Demo；默认离线 Demo 仍只演示搜索闭环。

### 约束

Agent Loop 只负责任务推进，不直接知道 HTTP 细节。`crawl_site` 是 E 阶段唯一 LLM 可见
爬虫入口；`fetch_page`、`parse_links`、`extract_content` 不会被 Crawler preset 额外注册。

### 应用入口接入

后续补充（2026-12-06）：TUI 已完成应用入口接入。`apps/tui/src/harness.ts` 使用同一个
`WebFetchClient` 组合 `webSearchPreset`、`webFetchPreset` 和 `crawlerPreset`，因此
`npm run dev` 启动后注册以下工具：

- `websearch`
- `fetch_page`
- `parse_links`
- `extract_content`
- `crawl_site`

没有 `DEEPSEEK_API_KEY` 时，TUI 的 MockProvider 仍固定调用 `websearch`，只用于搜索演示；
真实模型会根据任务选择已加载工具。`crawl_site` 的离线端到端路径由
`apps/tui/test/harness.test.ts` 覆盖。默认离线 Demo 仍只演示搜索；独立 Crawler Demo 留到
阶段 J。

接入验收覆盖：目标工具已注册、Agent → `crawl_site` → Crawler → 报告闭环，以及原有范围与
SSRF 边界不回退。

### 完成标准

- 能执行一个受控的端到端抓取任务；
- 达到页面数或深度上限时停止；
- 去重、限速、重试、预算、越界重定向和最终 URL 范围可验证；
- `npm run check` 和离线 Demo 回归通过。

## 阶段 F：Session / Run 持久化

### 目标

保存运行记录，支持恢复和回放。

### 存储方案

先使用 JSONL，不引入数据库：

```text
runs/<run-id>/session.jsonl
runs/<run-id>/events.jsonl
runs/<run-id>/result.json
```

### 完成内容

1. 新增私有 workspace `@crawler-agent/run-store`，Core 不导入文件系统或存储包；
2. Session 记录增加连续 `seq`、时间戳、`runId` 和 `sessionId`；
3. Agent 事件增加 `runId`、序号和时间戳；
4. 写入 `session.jsonl`、`events.jsonl` 和 `result.json`；
5. 通过 Runtime Plugin 安装存储服务，MiniHarness 未安装插件时保持纯内存行为；
6. 使用临时文件写入和重命名提交，拒绝覆盖已有运行目录；
7. 实现 `loadRun()`、`restoreSession()` 和 `replayRun()`；
8. 覆盖路径安全、损坏记录、断序、身份不一致和最终答案不一致等失败路径；
9. TUI 默认写入 `runs/`，并输出 `run: <runId>`。

### 后续可选

等模型稳定后再评估 SQLite。

### 完成标准

- 已完成运行的 Session、事件和结果可以保存、加载和恢复；
- 可以按持久化顺序回放事件且不重新调用 Provider 或工具；
- 存储文件结构、失败路径和跨包集成有测试覆盖；
- `npm run check`、TUI 冒烟和离线 Demo 通过。

完成记录见 [`docs/progress/0014-phase-f-run-persistence.md`](progress/0014-phase-f-run-persistence.md)。

## 阶段 G0：Core 契约收口

### 目标

在增加取消、重试和任务状态之前，先固定 Run 与 Session 的生命周期，避免阶段 G 在模糊
模型上继续扩展接口。

### 范围

1. 正式采用方案 A：一次用户输入、一个 Run、一个独立 Session；
2. Session 归调用方所有，RunStore 只接收、校验和持久化调用方传入的 Session；
3. 为未来升级到 Session 跨多个 Run 的 B/C 方案保留接口接缝；
4. 将 SessionRecord、RunRecord 和 AgentRunResult 改为按状态区分的类型；
5. 统一 completed、failed 和 max-steps 的 Run 收尾路径；
6. 消除 `LlmRequest.systemPrompt` 与 messages 中 system message 的双真相；
7. 补全 Provider Tool Call 响应校验；
8. 收敛 Registry 与 Executor 为统一的 ToolRuntime；
9. 由调用方生成 runId，Core 不直接依赖 `node:crypto`。

### 明确不做

- 不实现跨 Run 的多轮 Session；
- 不增加 SessionStore、`runInSession()` 或 TUI 的继续会话命令；
- 不实现取消、超时、重试和任务队列；
- 不新增 `max-steps-reached` 事件，该项仍属于阶段 H1。

### 完成标准

- 文档明确写出方案 A 的边界；
- TUI 每次输入仍创建不同的 runId 和 sessionId；
- RunStore 不再自行创建 Session；
- Core 类型不再允许缺少载荷的 SessionRecord；
- completed、failed、max-steps 的字段约束与终止记录一致；
- `npm run check` 通过。

详细设计见
[`docs/superpowers/specs/2026-12-07-phase-g0-core-contract-design.md`](superpowers/specs/2026-12-07-phase-g0-core-contract-design.md)。
完成记录见 [`docs/progress/0015-phase-g0-core-contract.md`](progress/0015-phase-g0-core-contract.md)。

## 阶段 G：LLM 与任务执行鲁棒性

> 当前进度：G1-G5 已全部完成。G3 提供 Task 状态与任务级 retry，G4 提供单进程 TaskScheduler、
> 队列、stop/resume、检查点和资源预算，G5 提供流式输出、usage、cost 和运行指标。下一步进入 H1。

> **前置条件：** 先完成 G0。G 不得绕过 G0 的类型和生命周期契约，直接给现有 Agent Loop
> 叠加超时或重试。

### 目标

把当前“单次任务执行器”升级为“可控的任务执行引擎”，使长任务能够被取消、重试、暂停、
恢复，并且每次执行尝试都有可解释的状态和持久化记录。

### 核心概念

阶段 G 必须明确区分 Task 和 Run：

```text
Task：用户提出的一个完整任务，可以包含多次执行尝试
Run： Task 的一次实际执行尝试，拥有独立的 runId 和 Session
```

示例：

```text
Task：爬取 example.com 并生成报告
  -> Run 1：Provider 网络失败
  -> Run 2：用户取消
  -> Run 3：完成
```

Task 用于表达用户提交的任务，Run 用于表达一次真实执行。不得再用同一个状态字段同时表示
“任务重试后成功”和“某次执行失败”。

### 状态模型

建议使用两套状态：

```ts
type TaskStatus = 'queued' | 'running' | 'completed' | 'failed' | 'cancelled'

type RunStatus = 'completed' | 'failed' | 'cancelled' | 'max-steps-reached'
```

状态必须满足：

- 一个 Task 可以包含多个 Run；
- 每次 Run 都有独立的 runId 和 Session；
- 任务级重试创建新的 Run，不修改旧的失败记录；
- 只有当前 Run 可以被取消；
- 终态记录不可被后续执行覆盖。

### 职责划分

- Provider：识别请求错误、执行单次请求超时，并映射为统一错误；
- ToolExecutor：执行单次工具超时、取消和结构化错误返回；
- AgentLoop：维护当前 Run 的状态、步骤、Provider 请求级重试和终止记录；
- TaskScheduler 或应用层：维护队列、任务级重试、stop/resume 和资源限制；
- RunStore：持久化 Run、事件、结果和恢复所需的检查点，不决定任务策略。

### 取消语义

1. 应用层创建 `AbortSignal` 并传入 AgentLoop；
2. AgentLoop 将 signal 透传给 Provider 和 ToolExecutor；
3. 取消只终止当前 Run；
4. 取消后不得再产生新的 Provider 请求或工具调用；
5. 已产生的消息和事件可以保存，Run 以 `cancelled` 终态结束；
6. 取消不是删除记录，也不能被伪装成普通 Provider 失败。

### 重试语义

必须区分两层重试：

```text
Provider 请求重试
  -> 发生在同一个 Run 内
  -> 只用于可重试的临时错误
  -> 记录每次请求尝试

任务级重试
  -> 创建新的 Run
  -> 保留旧 Run 的失败记录
  -> 可以由用户触发，也可以由任务策略触发
```

不可重试错误包括非法参数、认证失败、内容违规和已经取消等错误。重试必须有次数上限、
退避策略和总预算，不能无限重试。

### stop / resume 语义

- stop 触发当前 Run 的取消，并保存可验证的终止记录；
- resume 必须从明确的检查点继续，不能重新执行已经完成的副作用工具；
- 如果无法安全恢复，则创建新 Run 并明确告知这是重试，不是原地继续；
- 恢复所需的数据结构必须在进入阶段 G 前设计，不能依靠回放事件重新执行工具。

### 完成内容

1. 统一 LLM、Provider、工具和取消错误分类（G1/G2 已完成）；
2. 可重试错误与不可重试错误可区分（G2 已完成）；
3. Provider 请求超时与退避重试（G1/G2 已完成）；
4. `AbortSignal` 从 Harness 透传到 AgentLoop、Provider 和 ToolExecutor（G1 已完成）；
5. 工具执行接收取消 signal，是否停止由工具实现决定（G1 已完成）；
6. Task 与 Run 的状态模型（G3 已完成）；
7. 任务队列、stop、resume 和任务级 retry（G4 已完成）；
8. 运行预算、最大运行时间、并发限制和其他资源限制（G4 已完成）；
9. 流式输出、token 使用量和 cost 统计（G5 已完成）；
10. 取消、失败和重试路径的持久化与一致性规则（G3-G5 已完成）。

### 完成标准

- 取消能传播到当前 Run 的 Provider 和工具，且不会继续产生副作用；
- 可重试错误和不可重试错误有明确分类与测试；
- Provider 重试不会创建新 Run，任务级重试会创建新 Run；
- Task 和 Run 的状态可同时准确表达；
- 停止后可以安全恢复，或者明确转为新的 Run；
- 失败或取消的 Run 不会污染后续任务的 Session；
- 部分执行记录可以校验、加载和审计；
- 任务队列和资源限制有成功、失败和取消测试；
- `npm run check` 通过。

### 阶段完成后的结果

阶段 G 完成后，以下接口歧义必须消失：

- 取消作用于 Task 还是 Run；
- 重试是复用旧 Run 还是创建新 Run；
- Provider 请求重试与任务级重试如何区分；
- TaskStatus 与 RunStatus 如何表达；
- 部分运行记录是否保存，如何恢复；
- 超时与取消如何传递到 Provider 和工具。

方案 A 下仍不解决的问题是“跨输入多轮上下文”。该问题属于未来的 B/C 升级，不再是
阶段 G 的接口歧义。

### 阶段 G 实际落地结构

```text
TaskStore / TaskManager
  -> Task 状态、runIds、任务事件、任务级 retry

TaskScheduler
  -> 单进程 FIFO、并发/队列限制、stop、retry、safe resume、reconcile
  -> 安全检查点、resume-unsafe、Task 资源预算

AgentLoop
  -> Run 生命周期、取消/超时、Provider 请求级重试
  -> agent.delta、usage、cost、RunMetrics

RunStore / TaskStore
  -> Run 明细权威持久化
  -> Task usage/metrics 汇总与严格校验
```

边界：当前调度器不跨进程，不自动恢复崩溃中的 Task；TUI 在 G 阶段保持冻结。流式 delta 在
Provider attempt 完成前发出，若流中途失败后重试，展示层可能收到重复增量，需在 H/I 设计
attempt 级流标识或缓冲提交策略。

## 阶段 H：可观测性与执行质量

阶段 H 分为 H1、H2、H3、H4、H5 五个连续分步。H1 先回答“这次运行发生了什么、证据在哪里、为什么失败或用了
多少资源”；H2 再回答“如何减少无效上下文、重复检索和无效页面消耗”；H3 处理回归暴露的 P0；
H4 收口检索主链路和默认路径；H5 则纠正此前以成本代理指标替代证据完整性的优化方向。H1 必须先完成，
因为后续分步的效果和正确性必须依靠 H1 的 trace、usage、错误和来源证据验收。

### 阶段 H 总览

阶段 G5 已经产生流式输出、usage、cost、Provider/Tool/Run metrics 和 Run/Task 持久化数据，但
这些数据尚未形成统一、可脱敏、可导出的运行证据链。H 不重复实现取消、重试、调度或 Session
持久化，而是在现有能力上补齐可观测契约，并解决大结果、重复调用和低质量页面导致的执行浪费。

阶段 H 的明确边界：

- Runner 是外部调用方，只做 Runner 协议与产品公开结果之间的转换；产品代码不得出现 Bench ID、
  题目 ID、评分脚本或针对测试数据的特殊分支；
- H 不修改 `apps/tui` 的页面和交互，TUI 展示留给阶段 J；
- 不请求、持久化或暴露模型隐藏的原始思维链；只能定义可公开的进度、步骤和摘要；
- 不引入浏览器自动化、登录态、代理或图片理解；这些分别留给后续评估或阶段 I；
- H1 先固定“证据是否完整、是否能归因”，H2 再改动执行策略，避免同时改变观测口径和优化对象。

## 阶段 H1：可观测性与运行证据

### 目标

让每次 Task/Run 在进程退出后仍能被加载、关联和解释，并为阶段 J 与 Runner 提供 Provider / UI
中立的结构化数据。出现 Token 异常、耗时异常或错误时，必须能定位到具体 Task、Run、Step、
Provider attempt、Tool call 和检索后端，而不是只看一段非结构化日志。

### 范围

1. 持久化、可加载的 Run trace：带 `schemaVersion`，明确 Session/Events/Result 是权威事实，trace 是派生、可重建视图；
2. 稳定关联标识：Task、Run、Session、Step、Provider attempt、Tool call 和 Source 的作用域与父子关系，Provider 流式 delta 必须携带 `attemptId`；
3. 每次 Provider 请求的上下文组成，以及排队、请求、流式、工具、解析、artifact I/O 和重试等待的分段耗时；
4. Tool 开始/结束时间、耗时、状态、原始结果大小、进入 Provider 的投影大小、截断信息和终止原因；
5. search、fetch、extract、context 各阶段的发现数、保留数、丢弃数和原因；
6. WebSearch 后端名称、成功/失败、timeout、fallback、空结果原因，以及 WebFetch HTTP、空内容、重定向和解析诊断；
7. usage 的显式状态：已由 Provider 报告、未知、真实的零用量，三者不能混用；
8. 运行结果分类边界：
   - Core 只报告协议/执行状态和 Agent 错误；
   - Runner 适配器识别 `output_error` 等 Runner 协议错误；
   - 答案语义正确性由 Bench 评测或人工标注判断，不能由 Agent 自行声明；
9. trace、artifact 索引和原始/投影结果的大小统计；
10. 凭据、Bearer token、签名 URL 等敏感字段在 Session、事件、日志、trace 和 Runner 输出前使用同一套脱敏规则；
11. `max-steps-reached` 事件，与 Run 终态保持一致；
12. 可公开的进度摘要事件和结构化来源事件：不包含隐藏思维链，来源必须来自工具结果；
13. 阶段 J 能只依赖公开事件和 DTO 渲染工具调用、步骤进度、来源和运行指标。

### 关键决策

1. **契约和导出分层**：稳定事件/DTO 属于 Core 或明确契约层；JSONL trace、文件落盘和外部导出
   属于 RunStore/适配器。Core 不依赖具体日志系统或 UI。
2. **先脱敏再持久化**：事件进入 RunStore、Runner trace 或 stderr 前完成脱敏，不能依赖消费方
   事后清洗。
3. **未知用量必须显式表达**：Provider 没有报告 usage 时保留“未知”，不得写成 `0`；真实 `0`
   只有在 Provider 明确报告时成立。
4. **分类不越界**：`output_error` 是 Runner 协议分类；`failed`/`cancelled` 等是产品执行状态；
   “答案错误”是评测结论，三者不能合并成同一个 error 字段。
5. **公开摘要不是思维链**：只记录可验证的步骤、工具状态、来源和面向用户的进度文本，不保存
   Provider 的隐藏推理。
6. **标识作用域固定**：Task 可以对应多个 Run，Run 可以对应多个 Step；Provider attempt 和 Tool
   call 必须在其 Run 内可唯一关联，不能只靠时间戳猜测。
7. **向后兼容**：旧 Run 缺少新增观测字段时仍可加载；新 Run 的结构化字段则严格校验。
8. **trace 不是新的事实源**：任何 trace 字段都必须能从 Session、Events 和 Result 重建；不能出现只有 trace 才知道的尝试、错误或来源。
9. **召回只描述证据流**：H1 测量发现、保留、投影和可恢复路径，不自行判定最终答案正确或引用完整。

### 完成标准

- 每个完成的 Task/Run 都有可加载的持久 trace，进程退出后仍可定位输入、关键步骤、工具调用、
  Provider attempt、终态和来源；
- 同一 Run 的 trace 可以从 Session/Events/Result 完整重建，Task→Run→Step→Provider attempt→
  Tool call→Source 关系不依赖时间戳推断；
- 能明确列出哪些 Task/Run 的 usage 是未知，以及未知发生在哪次 Provider 请求；
- 每次 Provider 请求都能列出上下文组成、分段耗时、原始结果大小和投影后大小；
- search、fetch、extract、context 各阶段都能列出发现数、保留数、丢弃原因和可恢复路径；
- Runner 跑分结果中不再出现由标记、JSON 结构、文件路径或 trace 格式导致的 `output_error`
  （Task 5 当前跳过，待实际 Harness Bench 接入时补齐验证）；
- 事件、日志、trace 和 Runner 标准输出中不出现临时凭据、Bearer token 或带签名附件链接；
- Tool timeout、Provider timeout、空搜索结果、后端失败和反爬页面可以被不同字段区分；
- 阶段 H1 结束前，`apps/tui` 不发生页面/交互改动；
- `npm run check` 通过。

## 阶段 H2：执行效率与检索质量

### 目标

在 H1 的可观测证据之上，降低无效 Token、重复调用和超时占总耗时的比例，同时不降低答案正确性。
优化对象是产品执行链路，不是某个 Benchmark 的分数。

### 范围

1. 每个 Run 维护有界页面快照缓存；同一规范化 URL 和抓取策略复用 `snapshotId`，`fetch_page`、`parse_links`、`extract_content` 不重复下载；
2. `fetch_page` 默认返回标题、描述、有界正文、导航/链接摘要、分段索引和 artifact 引用，不把原始 HTML 默认送入模型；
3. 分段索引至少区分正文、标题层级、表格/列表、脚注/附录、元数据、导航和链接，并保留稳定 ID、字节范围和恢复引用；
4. 工具结果信封同时记录原始字节、投影字节、估算 Token、截断原因、artifact/segment 引用和重复分类；
5. 大结果和页面快照落入内容寻址或稳定去重的 artifact，Session/Run JSONL 只保存摘要和引用；
6. 历史工具结果按确定性规则压缩，优先保留来源、关键事实、错误、未完成动作和可恢复路径；
7. Run 级预算同时覆盖搜索次数、抓取次数、重定向 hop、字节、估算 Token、时间和多阶段轮次；
8. 提供 `balanced` 与 `high-recall` 两个通用预算档位，允许应用覆盖，不同档位不能突破安全边界；
9. 同一 Run 内识别精确重复和近似重复的 query、URL、页面和来源，并记录复用、跳过或降权原因；
10. 有界多阶段检索最多进行一次显式、增量的后续发现轮次，不能无限 reflection；
11. 只有显式 `parallel-safe` 的独立只读调用可以有界并发；同 host 抓取、限流、依赖调用和写操作保持串行，结果按原始调用顺序合并；
12. WebSearch fan-out 可依据后端健康和延迟做调度，但不得删除合法来源或把健康状态当成来源可信度；
13. 来源排序考虑搜索结果排名、页面质量、query 相关性、来源独立性和重复惩罚；独立性至少覆盖规范化 URL、重定向链、canonical URL、内容 hash 和发布域；
14. 预算耗尽或证据足够时，最多发起一次无工具最终综合请求，并明确记录 `completionReason`、`partial`、省略证据和不确定性。

### 关键决策

1. **先限制数据，再考虑摘要模型**：第一版使用确定性截断、结构化摘要和引用，不额外调用模型做
   全量摘要，避免为了省 Token 又增加一次 Provider 成本。
2. **原始内容与模型上下文分离**：原始 HTML/大正文可以存 artifact，但 Provider 默认只接收提取后
   的有限文本；Session JSONL 不塞入大体积二进制或重复原始页面。
3. **预算是 Run 级行为约束**：预算包含搜索、抓取、重定向、工具结果和累计上下文，并通过公开
   事件报告消耗和终止原因；不能只在 TUI 或 Runner 层截断。
4. **去重要覆盖跨工具调用**：同一 Run 内重复 query、规范化 URL 和重复 fetch 都要有明确原因，
   不能只依赖单一搜索后端或 Crawler 内部 BFS；精确重复可复用，近似重复只能有理由地降权或跳过。
5. **页面分类不是答案判断**：反爬、登录页和空页面是网页可用性分类，不直接等同于任务失败；
   Agent 可以继续换来源或基于已有证据总结。
6. **隐藏证据必须可恢复**：页面质量、正文抽取和上下文投影不能静默删除表格、列表、脚注、附录、
   分页入口或导航链接，必须保留分段和 artifact 恢复路径。
7. **“可信来源”不等于白名单**：排序使用可解释信号，禁止未经配置的硬编码权威域名；应用层可以
   注入业务白名单，但不能污染 Core。
8. **档位是产品配置**：`balanced` 和 `high-recall` 都不是 Bench 专用模式；`high-recall` 扩大
   证据配额但不绕过总预算、安全边界或来源可追溯性。
9. **并行只属于显式安全的调用**：默认串行；只有独立、无副作用且声明 `parallel-safe` 的只读
   工具可以有界并发，合并顺序必须稳定。
10. **最优结果是提前完成**：当有效证据已能回答时，应主动结束并输出答案，而不是继续搜索；若达到
    预算仍未完成，应保留部分证据和明确的不确定性说明。

### 完成标准

- 单次工具结果和单次 Run 的模型上下文有可配置上限，超限有截断/artifact 记录；
- 同一 Run 的 `fetch_page`、`parse_links`、`extract_content` 可以复用页面快照，原始 HTML 不需要重复下载或进入 Provider；
- 正文、标题、表格/列表、脚注/附录、元数据、导航和链接均有分段索引与恢复引用，不能因抽取或投影静默丢失；
- 原始 HTML 不会在多个 Step 中重复进入 Provider 上下文；
- 同一 Run 的重复 query、重复 URL fetch 和重复来源可被检测并限制，精确重复和近似重复有不同原因；
- `balanced` 和 `high-recall` 的计数、字节、Token、时间和重定向预算均可观察且不同；
- 只有 `parallel-safe` 的只读调用并发，同 host 抓取和写操作保持串行，乱序完成仍按原调用顺序合并；
- captcha、anti-bot、login、空页面和 HTTP 错误不会消耗大量无意义步数；
- 来源独立性会识别重复 URL、canonical、内容 hash 和转载关系，不会把不同域名自动视为独立来源；
- 有界多阶段检索不会超过轮次和预算，预算耗尽时最多一次无工具最终综合请求；
- search/fetch/extract/context 各阶段有召回观测和可恢复路径；Token 优化不能以明显降低证据召回为代价；
- 相同 Bench、模型、网络环境和有效运行样本下，Token 与总耗时的基线目标为降低至少 `30%`，
  且答案正确率不下降；若网络噪声导致无法稳定测量，必须保留原始证据并解释，不得伪造提升；
- Runner 外部记录中 `output_error` 为 `0`，执行失败和语义错误能分别统计；
- 不出现 Bench 专用逻辑、题目特判或针对测试数据的硬编码；
- `npm run check` 通过。

### H1/H2 非目标

- 不在 H 重做 TUI 视觉、布局、卡片或交互；
- 不实现图片理解、浏览器渲染、Cookie、代理或登录态；
- 不实现跨进程队列、抢占或分布式一致性；
- 不为了降低跑分 Token 而牺牲安全边界、来源真实性或错误可追踪性；
- 不将隐藏思维链写入日志、Run record 或任何用户可见输出；
- 不实现 claim ledger、来源冲突判定、引用验证、跨 Run 研究记忆或最终答案可信度认证；这些属于独立
  Research 方案，不借 H2 优化混入。

## 阶段 H3：回归暴露的 P0 收口

H3 是 H2 之后针对回归暴露的 P0 进行的收口，已完成代码和离线验证；外部收益验证仍待执行。H3 的
结果不能回填 H2 Task 12 的验收口径。

## 阶段 H4：检索主链路与默认路径

H4 的目标是让默认路径能够稳定搜到、抓到并作答，覆盖搜索请求契约、fallback、统一超时、检索
提示词、固定采样、Runner/TUI 默认装配和 extract 调用预算。H4 代码快照已于 2027-01-01 提交为
`fe872cb`，但 H4 决策门尚未执行且此前结果显示 Token、p95 和工具失败仍有回退，因此 H4 不关闭。
经用户确认，H4 决策门暂不作为进入 H5 的前置条件，H4 保持“未关闭、证据已保留”的状态。

## 阶段 H5：检索闭环与预算模型纠偏

### 目标

纠正 H2–H4 中把成本和轮次压缩成硬终止条件的倾向，在明确资源预算内完成可验证的检索任务，并
保证证据、来源、恢复引用和失败原因在投影、缓存和最终综合阶段不被静默丢失。

### 范围

1. 对齐 H1–H5 的阶段状态与文档口径；
2. 将 `maxRetrievalRounds` 从硬终止代理指标改为可解释信号或移除默认硬限制，使用实际资源和证据状态决定继续/收敛；
3. 修复累计上下文记账、上下文投影和最终综合之间的证据丢失；
4. 修复 `fetch_page` 首屏内容、页面快照缓存、URL 去重和 artifact 恢复之间的断裂；
5. 实际接通工具白名单、Runner/TUI 默认装配和搜索后端 fallback/fanout 配置；
6. 让评测记录 `completionReason`、`partial`、预算资源、最终综合触发原因、证据保留情况和工具 schema 成本；
7. 用同一题集、模型参数、网络条件和 Runner 配置执行 H5 前后配对验证。

### 关键决策

- 不以平均 Token 或耗时下降单独宣称优化成功；答案质量和任务完成率不得下降；
- 不把 `budget-exhausted`、`partial`、证据不足伪装为普通 `completed`；
- 不针对 Bench ID、Case ID、域名或评分器写产品分支；
- 保留有效优化：快照缓存、compact index 复用、artifact 去重、精确去重、真实 Abort、SSRF 安全
  和只读并行上限；
- H5 完成前不进入阶段 I/J，除非用户明确撤销该门禁（2027-01-02 用户已行使该条款：H5 以
  用户豁免收口，未达标项转遗留债务，见 H5 计划「H5 收口决策」节）。

### 完成标准

- H1–H5 状态在 `current-status.md`、`current-roadmap.md`、`development-guide.md` 和进度日志中一致；
- 正常检索不因固定 2 轮限制直接进入无工具最终综合；
- 预算耗尽或证据不足明确标记 `partial`、预算资源、停止阶段和未完成原因；
- 最终综合能读取当前证据窗口，不依赖 160 字节前缀摘要；
- Run 内快照不会因默认缓存容量和 URL 去重变成不可恢复死引用；
- 工具/搜索/抓取配置有单一可测试来源；
- 目标测试、回归测试和 `npm run check` 通过；
- 同一数据集上的 H5 前后配对记录完整，不能用单侧结果宣称收益。

## 阶段 I：图像理解能力

### 目标

让爬虫 Agent 能够读取并识别图片内容，用于理解用户提供的图片，以及分析爬取页面中发现的图片。
识别结果是文本或结构化文本，不生成、编辑或转换图片。图像理解必须先稳定输入、来源和安全边界，
再接入 Provider 和 TUI。

### 范围

包含：

1. 用户随任务提供的图片（本地文件或受控 URI）；
2. 爬取页面中发现、且通过 WebFetch 安全边界获取的图片；
3. 图片描述、OCR、标签或基于图片的文本问答等识别结果；
4. TUI 展示图片来源、图片引用和识别结果。

不包含：

- 图片生成、图片编辑、修复、截图生成或任何媒体生产；
- 视频、音频、PDF / Office 文档解析；
- 通用媒体编辑器或媒体内容生产平台。

### 实施任务

阶段 I 不强制细分子阶段，作为一个阶段完成以下三个任务：

1. **图片输入契约**：增加 Provider 中立的 image content part 和图片引用元数据，完成 MIME、大小、来源和校验规则；
2. **视觉模型适配**：实现至少一个真实视觉 Provider 的图像输入适配，并用 MockProvider 覆盖成功、非图片响应、超限和不支持输入等失败路径；
3. **爬虫与 TUI 接入**：从用户输入或爬取页面取得图片，安全获取后交给视觉模型识别，并在 TUI / 结果中展示来源和文本识别结果。

第一条端到端路径只选择一种图片来源；建议优先爬取页面图片，因为这与项目定位最直接。用户直接
提供图片作为同一阶段的增量，不另立阶段。具体选择在 I 开始时确认。

### 已确认决策（2027-01-02）

- 用户确认阶段顺序对调：先图像理解（阶段 I），后 TUI（阶段 J）；
- 视觉模型首选智谱 GLM-4V-Flash（免费档）；Provider 适配保持中立契约，厂商格式只在 adapter 内转换；
- 首条端到端路径优先"爬取页面图片"（微博榜单、博客示意图/折线图是当前 16 题的主要证据缺口）。

### 关键约束

- Session JSONL 默认保存图片 ID、URI、MIME、大小和校验信息，不直接保存大体积 base64；
- Provider 只接收统一的 image content part，厂商私有格式在 LLM adapter 内转换；
- 图片必须经过路径、来源、类型和大小校验；远程图片必须复用 WebFetch 安全边界；
- 图片来源和识别结果必须可审计，不得由 UI 猜测或拼接；
- 没有真实 Provider 支持时，使用 MockProvider 固定契约和失败路径；
- 不把视觉模型协议、二进制存储或安全检查写进具体爬虫或 TUI。

### 完成标准

- 文本能力不被破坏；
- 至少一种图片来源可以端到端识别图片并返回文本结果；
- 图片引用可持久化、校验和回放；
- Provider 适配和 Mock 路径有测试；
- TUI 可以展示图片来源和识别结果；
- 不产生任何图片生成、视频、音频或文档处理依赖；
- `npm run check` 通过。

## 阶段 J：端到端 Demo 与 TUI 交互

### 目标

展示完整爬虫任务闭环，并把当前最小 TUI 升级为可理解、可信、可操作的任务界面。

### 端到端 Demo 应展示

1. 用户输入爬虫任务；阶段 I 完成后再接入图片输入和识别结果；
2. Agent 调用 `crawl_site` 发起受控爬取；
3. Crawler Agent 执行 BFS、范围校验、去重、限速和重试；
4. 输出结构化 `CrawlReport`；
5. 保存 run record；
6. 展示事件日志和关键运行指标。

### TUI 展示范围

1. 页面布局、层级、间距、主题和状态视觉设计；
2. Task / Run 状态、步骤进度、耗时和资源使用；
3. 工具调用卡片：名称、状态、参数摘要、耗时、结果和错误；
4. 可公开的推理摘要 / 进度展示，不展示模型隐藏的原始思维链；
5. 信息来源列表：标题、域名、URL、来源工具和引用关系；
6. stop / retry / resume 等阶段 G 提供的操作入口；
7. 终端不支持点击时仍能以可复制文本展示链接；
8. 流式文本和工具调用状态的增量更新。

### 技术边界

- TUI 技术选型在本阶段开始时决定，不在阶段 G 提前引入大型 UI 依赖；
- UI 通过阶段 H1/H2 的结构化事件、Run/Task 公开状态和结果模型展示数据；
- 页面状态、布局和渲染逻辑放在 `apps/tui` 或独立 presentation 包，不进入 Core；
- 先完成终端 TUI；Web UI 仍作为后续独立评估项。

### 完成标准

- Demo 可从输入到结构化结果完整运行；
- 工具调用、错误、运行指标和来源链接可追踪；
- 推理摘要与隐藏思维链有明确边界；
- stop / retry / resume 在 UI 中有明确状态反馈；
- run record 和事件日志可查看；
- UI 通过应用边界访问 Core。

## 核心代码优化待办（按阶段归档）

| 优化项                                        | 建议阶段          | 说明                                                                   |
| --------------------------------------------- | ----------------- | ---------------------------------------------------------------------- |
| Agent Loop 响应校验细化                       | 已完成（阶段 G0） | `assertLlmResponse` 逐个校验 `id`、`name`、`arguments` 和 `content`。  |
| Context 生命周期错误隔离                      | 阶段 B 收尾补丁   | `rollback` / `dispose` 中单个 disposer 抛错不中断后续清理。            |
| ToolExecutor 默认 `additionalProperties` 策略 | 阶段 B 收尾补丁   | 统一默认策略，避免新工具漏写导致 unknown 字段静默通过。                |
| DeepSeek 非法 tool_calls 参数处理             | 阶段 B 收尾补丁   | 对非法 JSON 参数返回结构化错误或跳过，而不是回退为 `{ value }`。       |
| Mini Harness session id 唯一性                | 已完成（阶段 F）  | 改用 `crypto.randomUUID()`，避免高并发 session id 冲突。               |
| Run / Session 标识与时间戳                    | 已完成（阶段 F）  | 增加 `runId`、`startedAt`、`completedAt`，供持久化和观测使用。         |
| ToolExecutor 超时可控与取消                   | 已完成（G1）      | Mini Harness 暴露 timeout；Agent Loop 与 Provider 透传 `AbortSignal`。 |
| Provider / Agent 之间取消透传                 | 已完成（G1/G2）   | 取消、单次请求 timeout 和 Provider 请求级重试已落地。                  |
| Agent Loop 事件补全                           | H1                | 达到 `maxSteps` 时发出 `max-steps-reached` 事件。                      |

## 暂缓项

以下功能不进入当前阶段路线：

- 插件市场；
- 插件热卸载；
- 动态插件发现；
- 复杂 IoC 容器；
- 分布式任务队列；
- 多 Agent 协作；
- 浏览器自动化爬虫；
- Web UI 提前开发；
- 提前引入数据库；
- 插件版本管理。

## 阶段推进规则

1. 每次只推进一个阶段。
2. 每个阶段先写目标、边界、验收标准和测试。
3. 完成后再进入下一阶段。
4. 用户可见的变化必须同步更新 README。
5. 架构或依赖方向变化必须同步更新 architecture 文档。
6. 新阶段默认新增编号递增的 `docs/progress/*.md`；同一大阶段内的子阶段共用一份日志并分章节记录。
7. 每个阶段关闭前执行：

```sh
npm run check
```
