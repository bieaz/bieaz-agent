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

| 阶段 | 名称                      | 状态   | 目标                                                     |
| ---- | ------------------------- | ------ | -------------------------------------------------------- |
| A    | 工程基线与可复现交付      | 完成   | 让仓库可复现、可验证、文档一致、无密钥风险               |
| B    | Agent Core 可靠性强化     | 完成   | 补强 Agent 失败路径和运行记录                            |
| C    | WebSearch 多后端融合      | 完成   | 从单后端搜索升级为可融合、可去重、可失败降级的多后端搜索 |
| D    | WebFetch 与 Crawler Tools | 完成   | 增加真正抓取页面和解析内容的能力                         |
| D1   | WebFetch 安全加固         | 完成   | 固定 DNS、拦截非公网地址、限制流式响应和完整 body 超时   |
| E    | Crawler Agent 策略层      | 完成   | 让 Agent 在受控任务策略下推进爬取                        |
| F    | Session / Run 持久化      | 完成   | 保存、恢复和回放运行记录                                 |
| G0   | Core 契约收口             | 完成   | 固化 Run 级 Session，并统一 Core 接口与终止记录          |
| G    | LLM 与任务执行鲁棒性      | 完成   | Task/Run 状态、调度、取消/重试、resume、流式和指标       |
| H    | 可观测性与展示数据契约    | 待开发 | 提供稳定事件、来源、推理摘要、工具调用和运行指标         |
| I    | 端到端 Demo 与 TUI 交互   | 待开发 | 升级视觉、布局、工具卡片、状态交互和来源链接展示         |
| J    | 图像理解能力              | 待开发 | 图片来源安全处理、视觉模型适配、图片识别和结果展示       |

### 未来能力落位

| 需求                 | H：契约与数据                                 | I：TUI 展示                       | J：图像理解                                   |
| -------------------- | --------------------------------------------- | --------------------------------- | --------------------------------------------- |
| 页面美观、布局、主题 | 不负责视觉实现                                | 主责；G、H 期间不改最小 TUI       | 只适配后续图片来源展示                        |
| 工具调用显示         | 定义状态、参数摘要、耗时、错误和脱敏规则      | 实现工具调用卡片和增量状态        | 适配图片识别工具结果                          |
| 思考过程显示         | 定义可公开的推理摘要、步骤和进度事件          | 展示摘要和步骤，不展示隐藏思维链  | 展示图片识别处理进度                          |
| 信息来源链接         | 定义标题、URL、域名、时间、来源工具和引用关系 | 展示可复制 / 可点击链接与来源列表 | 增加图片来源和识别结果                        |
| 图片识别             | H 定义图片来源和识别结果的可展示结构          | I 展示图片、来源和文本识别结果    | J 定义 image content part、图片引用和视觉适配 |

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
阶段 I。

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

完成记录见 [`docs/progress/0014-phase-f-run-persistence.md`](../progress/0014-phase-f-run-persistence.md)。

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
- 不新增 `max-steps-reached` 事件，该项仍属于阶段 H。

### 完成标准

- 文档明确写出方案 A 的边界；
- TUI 每次输入仍创建不同的 runId 和 sessionId；
- RunStore 不再自行创建 Session；
- Core 类型不再允许缺少载荷的 SessionRecord；
- completed、failed、max-steps 的字段约束与终止记录一致；
- `npm run check` 通过。

详细设计见
[`docs/superpowers/specs/2026-12-07-phase-g0-core-contract-design.md`](superpowers/specs/2026-12-07-phase-g0-core-contract-design.md)。
完成记录见 [`docs/progress/0015-phase-g0-core-contract.md`](../progress/0015-phase-g0-core-contract.md)。

## 阶段 G：LLM 与任务执行鲁棒性

> 当前进度：G1-G5 已全部完成。G3 提供 Task 状态与任务级 retry，G4 提供单进程 TaskScheduler、
> 队列、stop/resume、检查点和资源预算，G5 提供流式输出、usage、cost 和运行指标。下一步进入阶段 H。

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

## 阶段 H：可观测性与展示数据契约

### 目标

出现问题时可定位，并为阶段 I 的 TUI 和后续图片识别展示提供稳定、结构化、可脱敏的数据来源。

阶段 G5 负责产生流式输出、usage 和运行指标等执行数据；阶段 H 不重复实现取消或重试，而是把
G 已产生的数据、工具调用、公开推理摘要、来源和日志关联关系收敛为稳定的展示 / 观测契约。

### 完成内容

1. 结构化日志；
2. Run / Session / Step / Task 标识；
3. 工具名称、状态、耗时、错误和经过脱敏的参数摘要；
4. Provider 请求耗时、尝试次数和错误分类；
5. token 使用量、cost 和运行预算；
6. 请求失败次数与重试记录；
7. 日志和事件脱敏；
8. trace 输出；
9. 可公开的 Agent 进度 / 推理摘要事件，不暴露模型隐藏思维链；
10. 来源信息事件，保留标题、URL、域名、抓取时间和来源工具；
11. Agent Loop 达到 `maxSteps` 时发出 `max-steps-reached` 事件。

H 的产出应是 Provider / UI 中立的事件和 DTO，不绑定某个终端渲染框架。至少要让阶段 I 能只靠
公开契约渲染工具调用、步骤进度、来源列表和运行指标；具体类型名和字段在 H 开始时按 TDD 设计，
不在路线文档中提前锁死。

### 完成标准

- 每次运行可追踪；
- 日志不包含密钥或敏感内容；
- 工具、Provider、来源和运行指标有稳定结构；
- UI 不需要解析非结构化日志或 Core 内部对象；
- 推理摘要与原始隐藏思维链明确区分。

## 阶段 I：端到端 Demo 与 TUI 交互

### 目标

展示完整爬虫任务闭环，并把当前最小 TUI 升级为可理解、可信、可操作的任务界面。

### 端到端 Demo 应展示

1. 用户输入爬虫任务；阶段 J 完成后再接入图片输入和识别结果；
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
- UI 通过阶段 H 的结构化事件、Run/Task 公开状态和结果模型展示数据；
- 页面状态、布局和渲染逻辑放在 `apps/tui` 或独立 presentation 包，不进入 Core；
- 先完成终端 TUI；Web UI 仍作为后续独立评估项。

### 完成标准

- Demo 可从输入到结构化结果完整运行；
- 工具调用、错误、运行指标和来源链接可追踪；
- 推理摘要与隐藏思维链有明确边界；
- stop / retry / resume 在 UI 中有明确状态反馈；
- run record 和事件日志可查看；
- UI 通过应用边界访问 Core。

## 阶段 J：图像理解能力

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

阶段 J 不强制细分子阶段，作为一个阶段完成以下三个任务：

1. **图片输入契约**：增加 Provider 中立的 image content part 和图片引用元数据，完成 MIME、大小、来源和校验规则；
2. **视觉模型适配**：实现至少一个真实视觉 Provider 的图像输入适配，并用 MockProvider 覆盖成功、非图片响应、超限和不支持输入等失败路径；
3. **爬虫与 TUI 接入**：从用户输入或爬取页面取得图片，安全获取后交给视觉模型识别，并在 TUI / 结果中展示来源和文本识别结果。

第一条端到端路径只选择一种图片来源；建议优先爬取页面图片，因为这与项目定位最直接。用户直接
提供图片作为同一阶段的增量，不另立阶段。具体选择在 J 开始时确认。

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
| Agent Loop 事件补全                           | 阶段 H            | 达到 `maxSteps` 时发出 `max-steps-reached` 事件。                      |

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
