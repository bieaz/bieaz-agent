# 架构与阶段对应关系

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 本文档记录当前实现的真实架构。原始阶段路线已冻结在 `docs/archive/`，本文件不依赖历史日志作为当前事实。
> 后续会话开发前应先阅读 `AGENTS.md`、`docs/current-status.md`、`docs/current-roadmap.md`、
> 本文件、`docs/development-constraints.md`、`docs/development-guide.md` 和当前
> `docs/progress/*.md`。

## 1. 当前分层

```text
apps/
  demo/       无交互验证入口
  tui/        终端交互入口

packages/
  runtime/    Context、Plugin、EventDispatcher
  core/       Session、Message、Tools / ToolRuntime、Agent Loop、统一 LLM 类型
  llm/        MockProvider、DeepSeekProvider
  tools-websearch/  WebSearch 工具、搜索客户端、Preset Plugin
  tools-webfetch/   WebFetch 抓取、链接解析、正文提取工具
  crawler-agent/    任务级爬虫策略、BFS、报告与 crawl_site Preset
  run-store/        私有 JSONL 运行存储、完整性校验与审计回放
  tools-echo/       最小 Echo Preset Plugin，作为插件开发规范示例
  tui-core/   Harness 组装层
  shared/     面向应用的公共再导出层
```

依赖方向：

```text
apps/* -> tui-core -> core / runtime / llm / run-store / tools-websearch / tools-webfetch / crawler-agent
run-store -> core / runtime
crawler-agent -> core / runtime / tools-webfetch
tools-websearch -> core / runtime
tools-webfetch -> core / runtime
tools-echo -> core / runtime
llm -> core
core -> runtime
```

不允许反向依赖。具体应用或业务工具不得修改 Core 内部循环。

## 2. 核心流程

```text
用户输入
  -> createMiniHarness() 生成 runId / sessionId 并创建 Session
  -> 调用方把 Session 交给 RunStore 建立 writer（未启用持久化时跳过）
  -> AgentLoop 接收调用方持有的 Session，并调用 Provider
  -> Provider 返回 Tool Calls 或 Final Answer
  -> ToolRuntime 列出并执行 ToolRegistry 中的工具
  -> Tool Result 追加到 Session
  -> Provider 继续请求
  -> Final Answer / max-steps-reached / failed
  -> 已安装 run-store 时：commit(result) 写入 Session、事件和最终结果
```

## 3. 插件机制

Runtime 提供最小插件接口：

```ts
interface Plugin {
  readonly name: string
  readonly dependencies?: readonly string[]
  install(context: Context): void | Promise<void>
  dispose?(context: Context): void | Promise<void>
}
```

Harness 现在使用真实 Runtime Context：

```text
createEventDispatcher<AgentEventMap>()
  -> createContext(events)
  -> context.set(toolRegistryToken, registry)
  -> await installPlugins(context, plugins)
  -> await context.dispose()
```

插件不得绕过 Context 直接修改 Harness 私有状态。当前标准服务键为：

```text
toolRegistry -> ToolRegistry
runStore -> RunStore（仅在安装 run-store Preset 时存在）
```

## 4. Echo preset

`packages/tools-echo` 是最小、无外部依赖的插件开发规范示例。它展示：

1. 通过 `context.require(toolRegistryToken)` 获取类型化标准服务；
2. 定义一个无外部副作用的 `ToolDefinition`；
3. 通过异步 Runtime Context 安装并注册；
4. 覆盖成功路径和输入失败路径；
5. 支持作为后续带 dispose 插件的参考模板。

后续新增插件包可以以它为最小模板。

## 5. WebSearch preset

`packages/tools-websearch` 是第一个 preset 包。它负责：

1. 接收 `WebSearchClient`；
2. 创建 `websearch` `ToolDefinition`；
3. 向 Context 中的 `toolRegistry` 注册工具。

应用层负责选择具体客户端：

- 有 `TAVILY_API_KEY` 时使用 `TavilyClient`；
- 否则使用 `DuckDuckGoClient`；
- 无真实网络时不影响 Harness 闭环，错误会作为 Tool Result 返回。

## 5b. WebFetch preset

`packages/tools-webfetch` 提供：

- `WebFetchClient`：抓取页面并执行安全边界；
- `fetch_page` / `parse_links` / `extract_content` 三个 `ToolDefinition`；
- `webFetchPreset` 向 `toolRegistry` 注册这三个工具。

安全边界集中在 `WebFetchClient`：每次请求只解析一次 hostname，并通过 undici dispatcher
将连接固定到已校验的公网单播地址；随后手动处理重定向，在同一个 AbortController 生命周期内
完成 DNS 等待、响应头和 body 的流式读取；DNS 解析挂起时同样按请求 timeout 结束，超过大小
限制立即取消。应用层不直接处理 DNS、重定向和大小限制。

## 5c. Crawler Agent preset

`packages/crawler-agent` 提供任务级策略层：

- `CrawlerAgent.run()`：执行确定性 FIFO BFS、URL 规范化和去重；
- `CrawlTask` / `CrawlerPolicy`：约束种子、范围、页面数、深度、限速、重试和预算；
- `crawl_site`：唯一暴露给 LLM 的爬虫工具；
- `crawlerPreset`：只向 `toolRegistry` 注册 `crawl_site`。

Crawler Agent 不绕过页面安全边界。每次 `WebFetchClient` 请求和重定向 hop 前，都会通过内部
`requestGuard` 再次校验任务范围；最终 URL 返回后还会校验一次，越界页面不解析链接、不入队。
`requestGuard` 只存在于内部 `WebFetchInput`，不会出现在工具 schema 中。

## 5d. TUI 应用组合

`apps/tui/src/harness.ts` 通过一个共享 `WebFetchClient` 组合 `webSearchPreset`、
`webFetchPreset`、`crawlerPreset` 和 `runStorePreset`。TUI 默认注册 `websearch`、
`fetch_page`、`parse_links`、`extract_content` 和 `crawl_site`，并将每次完成运行写入
`runs/<run-id>/`。没有 `DEEPSEEK_API_KEY` 时，MockProvider 仍固定发起 `websearch` 调用；
真实模型才会根据任务选择已加载的页面级或任务级工具。

`apps/tui` 在阶段 G、H 保持最小交互形态；`packages/tui-core` 只负责 Harness 组装和公开接口
适配。阶段 H 先把工具调用、公开推理摘要、来源和运行指标稳定为结构化事件 / DTO；阶段 I 再把
布局、主题、卡片、状态交互和链接展示放到 `apps/tui` 或独立 presentation 包。这样 UI 不需要
读取 Core 私有对象、解析非结构化日志或依赖模型隐藏的原始思维链。

运行控制包括同 host 请求间隔、固定 250 ms 重试退避、瞬时错误有限重试、任务剩余预算限制和
结构化部分报告。当前按单任务串行推进；运行结果可持久化和审计回放，但不支持运行中崩溃恢复、
暂停后续跑或跨进程队列。

## 5e. Run Store preset

`packages/run-store` 是私有 workspace，不发布到 npm。它通过 `runStorePreset({ store })` 将
`RunStore` 注册为 Runtime 服务，`MiniHarness` 检测到该服务后才启用持久化；未安装时保持纯内存
行为。存储格式固定为：

```text
runs/<run-id>/session.jsonl
runs/<run-id>/events.jsonl
runs/<run-id>/result.json
```

`createJsonlRunStore({ rootDir })` 负责写入、加载和回放：

1. `beginRun()` 接收调用方创建的 Session，并校验 `session.id === sessionId`；
2. `commit()` 先写临时文件，再原子重命名到最终文件；
3. `loadRun()` 校验 JSONL 形状、连续序号、身份和终止状态一致性，并调用
   `restoreSession()` 重建 Session；
4. `replayRun()` 只按顺序发送已保存事件，不重新调用 Provider 或工具。

已存在的运行目录不会被覆盖。缺失文件、损坏记录、重复目录、序号或身份不一致分别返回类型化
`RunStoreError`。Session 所有权属于调用方，RunStore 不创建或替换 Session。Core 不导入
`node:fs`、`node:crypto` 或 `run-store`，存储实现不进入 Core。

## 6. 阶段对应关系

当前路线阶段状态：

| 阶段                        | 状态   | 对应实现                                                              |
| --------------------------- | ------ | --------------------------------------------------------------------- |
| A 工程基线与可复现交付      | 完成   | LICENSE、版本策略、离线 Demo、`verify:clean`                          |
| B Agent Core 可靠性强化     | 完成   | Provider 异常路径、事件隔离、object 校验、Run Record                  |
| C WebSearch 多后端融合      | 完成   | `MultiWebSearchClient`、融合与失败策略                                |
| D WebFetch 与 Crawler Tools | 完成   | `packages/tools-webfetch`：fetch_page / parse_links / extract_content |
| D1 WebFetch 安全加固        | 完成   | DNS 固定、公网地址校验、流式限额、完整 body 超时                      |
| E Crawler Agent 策略层      | 完成   | `packages/crawler-agent`：BFS、策略、限速、重试、报告与 crawl_site    |
| F Session / Run 持久化      | 完成   | `packages/run-store`：JSONL 写入、校验加载、恢复和审计回放            |
| G0 Core 契约收口            | 完成   | Run 级 Session、状态判别联合、ToolRuntime、Provider 单一消息真源      |
| G LLM 与任务执行鲁棒性      | 下一步 | 错误分类、重试、超时、取消、任务状态和资源限制                        |

历史阶段对应关系：

| 阶段                | 当前状态   | 对应实现                                                                                      |
| ------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| 0 源码调研与环境    | 完成       | workspace、TS/ESM/Vitest 链路；历史分析见归档                                                 |
| 1 Mini Runtime      | 完善版完成 | `packages/runtime`：类型化服务、异步插件、事件契约、生命周期与依赖顺序                        |
| 2 Session / Message | 收官完成   | `packages/core/src/session`：内存 Session、结构化消息和 System Prompt 历史真源；验收见 `0003` |
| 3 Tools             | 收官完成   | `packages/core/src/tools`：注册、查找、执行、运行时参数校验和结构化错误边界                   |
| 4 LLM Adapter       | 收官完成   | `packages/llm`：MockProvider 可脚本化、DeepSeekProvider 协议转换和错误边界                    |
| 5 Agent Loop        | 收官完成   | `packages/core/src/agent`：最小闭环、`maxSteps`、事件和 Provider 失败路径测试                 |
| 6 整理与发布        | 完成       | README、CHANGELOG、架构文档、统一命令、发布检查清单、CI、离线 Demo 测试和干净环境记录已完成   |

### 与阶段文档的差异

1. 教师本次安排要求先实现 WebSearch 和 TUI，因此 WebSearch 属于提前落地的教师最低要求。
   `echo` 已作为独立最小插件补齐，用于回归和后续插件开发示例。
2. TUI 属于教师新增需求，放在 `apps/tui` 和 `packages/tui-core`，未侵入 Core。
3. 阶段 1–5 的最小实现被合并落地。后续不应继续扩大一次性实现范围，应按
   `docs/development-constraints.md` 回到小步阶段开发。

## 7. 后续扩展方向

扩展按职责和生命周期拆包，不以“所有能力都必须插件化”为绝对规则。是否新增 workspace、
是否使用 Plugin、是否进入 Core 是三个独立决定：

```text
Agent 可见工具
  -> ToolDefinition + Preset Plugin
  -> 有独立依赖 / 生命周期时进入独立 workspace
  -> 例如 websearch、webfetch、crawl_site

跨模块执行契约
  -> 留在 Core 或明确的契约层
  -> 例如取消、错误分类、Task / Run 状态、检查点、可观测事件和展示 DTO

外部适配器 / 存储
  -> 独立 workspace 或适配器层
  -> 例如 Provider、搜索客户端、run store、日志 / trace / 指标导出器

UI / 展示
  -> 位于 apps 或独立 presentation 包
  -> 阶段 H 稳定输入契约，阶段 I 实现视觉和交互
```

能力数量增多后可以把外部能力适配器收敛到：

```text
packages/plugins/
  observability/
```

但不要新建顶级 `plugins/` 目录。只有当能力具有独立依赖、配置、生命周期或复用边界时才新增
workspace；仅为形式上的解耦而增加包会提高维护成本。

图像理解按同样规则拆分：Provider 中立的 image content part 和图片引用属于契约层；二进制文件、
对象存储和视觉模型适配属于独立适配层；图片来源、引用和文本识别结果的视觉呈现属于 UI。远程图片
必须复用 WebFetch 的协议、DNS、SSRF、重定向、类型和大小边界。大体积二进制不直接进入 Session
JSONL，Provider 私有格式只在 LLM adapter 内转换。阶段 J 不包含图片生成、编辑、视频、音频或文档解析。

未来阶段顺序以 `docs/development-guide.md` 为准：

- 阶段 H 提供可观测性和 UI 所需的稳定事件、工具调用、公开推理摘要、来源和指标契约；
- 阶段 I 完成端到端 Demo，并实现 TUI 视觉、布局、工具卡片、状态交互和来源链接展示；
- 阶段 J 完成图片来源安全处理、视觉模型适配、图片识别结果持久化和展示；只输出文本或结构化文本，不生产媒体资产。

当前项目进度以 `docs/current-status.md` 为权威说明。
