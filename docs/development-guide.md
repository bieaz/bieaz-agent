# Development Guide

> 本文件把当前开发方向整合为按字母命名的阶段，用于明确每个阶段该完成什么功能、如何验收，以及不能提前做什么。
> 阶段顺序是建议顺序，每次只推进一个阶段。

## 当前基线

项目已经具备：

- Runtime：Context、Plugin、EventDispatcher；
- Core：Session、Tool Registry / Executor、Agent Loop；
- LLM：MockProvider、DeepSeekProvider；
- WebSearch：DuckDuckGo、Tavily 单后端；
- WebFetch：页面抓取、链接解析、正文提取和请求安全边界；
- Crawler Agent：任务级策略、BFS、限速、重试、报告和 `crawl_site`；
- Session / Run：JSONL 持久化、校验加载、Session 恢复和审计回放；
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
| G    | LLM 与任务执行鲁棒性      | 下一步 | 增加错误分类、重试、超时、取消和任务状态                 |
| H    | 可观测性                  | 待开发 | 增加结构化日志、trace 和指标                             |
| I    | 端到端 Demo 与 UI         | 待开发 | 展示完整任务闭环并决定 UI 边界                           |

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

## 阶段 G：LLM 与任务执行鲁棒性

### 目标

处理长任务、失败重试和资源限制。

### 完成内容

1. 统一 LLM 错误分类；
2. 重试和退避策略；
3. Provider 超时；
4. AbortSignal 取消（Agent Loop 与 Provider 之间透传 `AbortSignal`）；
5. 流式输出；
6. token / cost 统计；
7. 任务队列；
8. 任务状态；
9. stop / resume / retry；
10. 资源限制。

### 完成标准

- 可重试错误与不可重试错误可区分；
- 取消请求能传播到任务；
- 失败任务可以恢复或安全结束。

## 阶段 H：可观测性

### 目标

出现问题时可定位，而不是只能看到最终成功或失败。

### 完成内容

1. structured log；
2. run ID / session ID / step ID；
3. 工具耗时；
4. 工具错误；
5. Provider 请求耗时；
6. token 使用量；
7. 请求失败次数；
8. 日志脱敏；
9. trace 输出；
10. Agent Loop 达到 `maxSteps` 时发出 `max-steps-reached` 事件。

### 完成标准

- 每次运行可追踪；
- 日志不包含密钥或敏感内容；
- 工具和 Provider 关键指标可见。

## 阶段 I：端到端 Demo 与 UI

### 目标

展示完整爬虫任务闭环。

### 端到端 Demo 应展示

1. 用户输入爬虫任务；
2. Agent 调用 `crawl_site` 发起受控爬取；
3. Crawler Agent 执行 BFS、范围校验、去重、限速和重试；
4. 输出结构化 `CrawlReport`；
5. 保存 run record；
6. 展示事件日志和关键运行指标。

### UI 边界

- 先做 CLI Demo；
- 核心稳定后再评估 Web UI；
- TUI 已完成基础工具接入，本阶段不继续扩展交互形态。

### 完成标准

- Demo 可从输入到结构化结果完整运行；
- run record 和事件日志可查看；
- UI 通过应用边界访问 Core。

## 核心代码优化待办（按阶段归档）

| 优化项                                        | 建议阶段         | 说明                                                                   |
| --------------------------------------------- | ---------------- | ---------------------------------------------------------------------- |
| Agent Loop 响应校验细化                       | 阶段 B 收尾补丁  | `assertLlmResponse` 逐个校验 `id`、`name`、`arguments`。               |
| Context 生命周期错误隔离                      | 阶段 B 收尾补丁  | `rollback` / `dispose` 中单个 disposer 抛错不中断后续清理。            |
| ToolExecutor 默认 `additionalProperties` 策略 | 阶段 B 收尾补丁  | 统一默认策略，避免新工具漏写导致 unknown 字段静默通过。                |
| DeepSeek 非法 tool_calls 参数处理             | 阶段 B 收尾补丁  | 对非法 JSON 参数返回结构化错误或跳过，而不是回退为 `{ value }`。       |
| Mini Harness session id 唯一性                | 已完成（阶段 F） | 改用 `crypto.randomUUID()`，避免高并发 session id 冲突。               |
| Run / Session 标识与时间戳                    | 已完成（阶段 F） | 增加 `runId`、`startedAt`、`completedAt`，供持久化和观测使用。         |
| ToolExecutor 超时可控与取消                   | 阶段 G           | Mini Harness 暴露 timeout；Agent Loop 与 Provider 透传 `AbortSignal`。 |
| Provider / Agent 之间取消透传                 | 阶段 G           | 与 ToolExecutor 取消一起在任务执行鲁棒性阶段落地。                     |
| Agent Loop 事件补全                           | 阶段 H           | 达到 `maxSteps` 时发出 `max-steps-reached` 事件。                      |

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
6. 每个阶段完成后新增编号递增的 `docs/progress/*.md`。
7. 每个阶段关闭前执行：

```sh
npm run check
```
