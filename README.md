# Crawler Agent

一个小型、可测试、面向学习和后续爬虫任务的 Agent Harness。

项目当前已达成教师要求的最低实现基线，并完成受控爬虫策略层、Task/Run 执行引擎与运行持久化：
插件化 Runtime、Session、Tool Registry / Runtime、Agent Loop、DeepSeek / Mock Provider、
WebSearch、WebFetch、Crawler Agent、Task Engine、JSONL Run Store 和基础 TUI。后续方向是通过
可插拔能力逐步扩展为完整爬虫产品，而不是把业务功能写进 Core。

## 目录

- [当前进度](#当前进度)
- [项目定位](#项目定位)
- [技术栈](#技术栈)
- [系统架构](#系统架构)
- [核心工作逻辑](#核心工作逻辑)
- [完整调用循环](#完整调用循环)
- [快速开始](#快速开始)
- [配置 API Key](#配置-api-key)
- [使用 TUI](#使用-tui)
- [可复现 Demo](#可复现-demo)
- [常用命令](#常用命令)
- [项目结构](#项目结构)
- [工具调用与扩展](#工具调用与扩展)
- [开发逻辑与约束](#开发逻辑与约束)
- [技术方向](#技术方向)
- [当前边界与安全说明](#当前边界与安全说明)
- [贡献与开发约定](#贡献与开发约定)
- [License](#license)

## 当前进度

- 阶段 0–5：最小实现已落地，但不是完整产品形态。
- 阶段 6：整理与发布收尾已完成；GitHub Actions 在 Ubuntu、macOS、Windows 通过。
- 阶段 6 后补充：已修复 DeepSeek 工具调用协议转换问题，真实 DeepSeek + Tavily 搜索可返回结果。详见 [`docs/current-status.md`](docs/current-status.md)。
- 阶段 A-F、G0-G5 已完成：工程基线、Core 可靠性、多后端搜索、WebFetch、Crawler Agent、Run 持久化、Task 状态/调度/重试、取消/超时、流式输出、usage 和运行指标均已落地。
- 当前已具备页面级 Fetch / Parse / Extract，任务级 BFS、范围限制、页面 / 深度限制、去重、限速、有限重试和结构化报告，以及 Run / Task 的 JSON 持久化、调度、暂停后安全恢复和审计回放。
- 阶段 G0 仍采用方案 A：一次用户输入对应一个 Run 和一个独立 Session，因此尚不支持跨输入上下文。G1-G5 已提供 Run 取消/超时、Provider 请求级重试、Task 状态与任务级 retry、单进程调度、安全检查点、流式输出、usage/cost/metrics；跨进程队列和自动崩溃恢复仍不在当前范围。
- G 之后计划先推进 H1 运行证据与 H2 执行/检索质量，再进入 I 端到端 Demo 与 TUI 交互、J 图像理解能力。阶段 I 将重新设计页面视觉、工具调用、推理摘要和来源链接展示；阶段 J 只做图片识别，不包含图片生成、视频、音频或文档解析。
- 权威进度说明见 [`docs/current-status.md`](docs/current-status.md)。

## 项目定位

本项目提供的是一个 **Agent 运行基座**：

- Runtime：Context、Plugin、EventDispatcher；
- Core：Session、Message、Tool Registry / Runtime、Agent Loop；
- LLM Adapter：MockProvider、DeepSeekProvider；
- WebSearch：博查 / Tavily（可选真实后端，按配置顺序 fallback）、DuckDuckGo（无 Key demo 路径）；
- WebFetch：页面抓取、链接解析、正文提取和安全边界；
- Crawler Agent：确定性 BFS、任务级策略、运行控制和 `crawl_site` 工具；
- Run Store：JSONL Session / Event 日志、最终结果、完整性校验和审计回放；
- TUI：基于 Node.js 内置 readline 的最小终端入口。

它强调模块边界和可测试性，而不是一次性堆叠功能。

## 技术栈

| 层面     | 技术                             |
| -------- | -------------------------------- |
| 运行时   | Node.js 22+                      |
| 语言     | TypeScript，ESM，`strict` 模式   |
| 包管理   | npm 10+，npm workspaces          |
| 构建     | `tsc -b`，project references     |
| 测试     | Vitest                           |
| 开发执行 | tsx                              |
| 格式化   | Prettier                         |
| TUI      | Node.js 内置 `readline/promises` |
| CI       | GitHub Actions                   |

项目没有引入 Web 框架、数据库或大型运行时依赖。

## 系统架构

### 分层与依赖方向

```text
apps/*
  demo/                  无交互验证入口
  tui/                   终端交互入口

packages/
  runtime/               Context、Plugin、EventDispatcher
  core/                  Session、Tools、Agent Loop、统一 LLM 类型
  llm/                   MockProvider、DeepSeekProvider
  tools-websearch/       WebSearch 工具、搜索客户端、Preset Plugin
  tools-webfetch/        WebFetch、链接解析、正文提取与 Preset Plugin
  crawler-agent/         任务级 BFS、策略控制、报告与 crawl_site Preset
  run-store/             私有 JSONL 运行存储、加载校验和审计回放
  task-engine/           Task 状态、单进程调度、任务级 retry、检查点与资源预算
  tools-echo/            最小 Echo Preset Plugin，作为插件开发示例
  tui-core/              Harness 组装层与 preset 注册表
  shared/                面向应用的公共导出层
```

依赖方向保持单向：

```text
apps/* -> tui-core -> core / runtime / llm / run-store / tools-websearch / tools-webfetch / crawler-agent
task-engine -> core / runtime / run-store
run-store -> core / runtime
crawler-agent -> core / runtime / tools-webfetch
tools-websearch -> core / runtime
tools-webfetch -> core / runtime
tools-echo -> core / runtime
llm -> core
core -> runtime
```

Core 不依赖具体搜索服务、具体模型、具体 UI 或具体存储实现。`@crawler-agent/run-store` 和
`@crawler-agent/task-engine` 都是私有 workspace，不会发布到 npm；Core 不导入它们，也不直接访问
文件系统。

## 核心工作逻辑

### Runtime

`packages/runtime` 提供：

- `Context`：类型化服务容器；
- `Plugin`：`install(context)` 和可选 `dispose(context)`；
- `EventDispatcher`：Agent 事件发布与订阅。

### Session

`packages/core/src/session` 使用内存 Session 保存：

- system / user / assistant / tool 消息；
- 带连续 `seq` 和时间戳的每次 Agent 运行记录；
- `runId` / `sessionId` / `startedAt` / `completedAt` 运行元数据。

`restoreSession(id, records)` 会校验连续序号并恢复可继续追加的 Session。Session 本身仍不
直接读写文件；持久化由独立 Run Store 完成。

### Tools

`packages/core/src/tools` 提供：

- `ToolRegistry`：注册、查找和列出工具；
- `ToolRuntime`：向 AgentLoop 提供统一工具列表和执行能力；
- `ToolExecutor`：执行工具、参数校验、超时和结构化错误；
- `ToolDefinition`：工具名称、描述、参数 schema 和执行函数。

### Agent Loop

`packages/core/src/agent` 维护最小闭环：

1. 接收调用方创建并持有的 Session；
2. 写入 system 和 user 消息；
3. 调用 Provider；
4. 如果 Provider 返回 `final`，写入答案并结束；
5. 如果返回 `tool-calls`，逐个执行工具并把结果写回 Session；
6. 重复请求，直到得到最终答案、达到 `maxSteps` 或失败。

### Run Store

`@crawler-agent/run-store` 通过 Runtime Plugin 接入，把每次已完成的运行写入：

```text
runs/<run-id>/session.jsonl
runs/<run-id>/events.jsonl
runs/<run-id>/result.json
```

- `createJsonlRunStore({ rootDir })` 创建存储适配器；
- `runStorePreset({ store })` 把存储服务注册到 Runtime Context；
- `loadRun(runId)` 校验并加载恢复后的 Session、事件和最终结果；
- `replayRun(runId, { onEvent })` 按持久化顺序回放事件，不重新调用 Provider 或工具。

提交使用临时文件后重命名，已存在的运行目录不会被覆盖。缺失文件、损坏 JSONL、序号不连续、
身份不一致、终止状态不一致或 Session 与结果不一致都会返回类型化错误。TUI 默认把运行写到 `runs/`，该目录已被
`.gitignore` 忽略。

## 完整调用循环

```mermaid
flowchart TD
  A[用户输入] --> B[createMiniHarness 创建独立 Session]
  B --> C[AgentLoop 写入 system + user 消息]
  C --> D[Provider.request]
  D --> E{响应类型}
  E -->|final| F[写入最终答案]
  F --> G[agent.completed]
  E -->|tool-calls| H[遍历 toolCalls]
  H --> I[ToolRuntime 执行工具]
  I --> J[工具结果写入 Session]
  J --> C
  I -->|失败| K[tool.failed]
  K --> J
  C -->|异常| L[agent.failed]
  C -->|超过 maxSteps| M[max-steps-reached]
```

文字流程：

```text
用户输入
  -> createMiniHarness() 为本 Run 创建独立 Session
  -> AgentLoop 接收该 Session 并写入 system + user 消息
  -> Provider 返回 final 或 tool-calls
  -> 如果是 tool-calls：
       ToolRuntime 通过 ToolRegistry 执行工具
       工具结果追加到 Session
       Provider 继续请求
  -> final answer / max-steps-reached / failed
  -> 若已安装 run-store：提交 Session、事件和最终结果到 runs/<run-id>/
```

### WebSearch 调用循环

```text
用户搜索任务
  -> Provider 决定是否调用 websearch 以及 query / maxResults
  -> ToolRuntime 调用 websearch 工具
  -> WebSearchClient 请求已配置搜索后端（无 Key 时为 DuckDuckGo demo）
  -> 搜索结果 JSON 写回 Session
  -> Provider 基于结果生成最终回答
```

### Crawler Agent 调用循环

```text
用户爬取任务
  -> Provider 决定是否调用 crawl_site 以及安全任务参数
  -> ToolRuntime 调用 crawl_site
  -> CrawlerAgent 执行确定性 BFS
  -> WebFetchClient 在每个请求和重定向 hop 前执行任务范围守卫
  -> CrawlerAgent 汇总页面、失败、计数和停止原因
  -> CrawlerReport JSON 写回 Session
  -> Provider 基于报告生成最终回答
```

`crawl_site` 是阶段 E 唯一的 LLM 可见爬虫入口。内部 `requestGuard`、DNS 和 HTTP 细节
不进入工具 schema。

## 快速开始

环境要求：

- Node.js 22+
- npm 10+（`package.json` 中固定 `npm@10.9.9`）
- Git

```sh
npm ci
npm run dev
```

如只需验证仓库可复现，可运行：

```sh
npm run verify:clean
```

默认没有 API Key 时，TUI 使用 MockProvider 和 DuckDuckGo demo 搜索路径，首次输入可演示
一次搜索工具闭环。设置 `BOCHA_API_KEY` 或 `TAVILY_API_KEY` 后，TUI 只使用真实搜索后端，
不会把 DuckDuckGo 弱结果混入真实结果；两个 Key 都存在时按博查 → Tavily 顺序 fallback。
TUI 已加载 WebSearch、WebFetch 和 Crawler preset；真实模型会根据任务选择已注册工具。

## 配置 API Key

需要真实模型或博查 / Tavily 搜索时，复制模板并填写：

```sh
cp .env.example .env
```

| 变量                | 说明                                                          |
| ------------------- | ------------------------------------------------------------- |
| `DEEPSEEK_API_KEY`  | 可选；设置后使用 DeepSeekProvider                             |
| `DEEPSEEK_BASE_URL` | 可选；默认 `https://api.deepseek.com`                         |
| `DEEPSEEK_MODEL`    | 可选；默认 `deepseek-chat`                                    |
| `BOCHA_API_KEY`     | 可选；博查网页搜索 Key，设置后作为真实后端                    |
| `TAVILY_API_KEY`    | 可选；Tavily Key；与博查同时存在时位于博查之后，作为 fallback |

Node.js 不会自动读取 `.env`。启动前在当前 shell 中加载：

```sh
set -a
source .env
set +a
```

确认 Key 已生效：

```sh
node -e "console.log(process.env.DEEPSEEK_API_KEY ? 'DEEPSEEK_API_KEY=SET' : 'DEEPSEEK_API_KEY=UNSET')"
```

然后启动：

```sh
npm run dev
```

### 编译产物启动

如果需要运行编译后的 TUI：

```sh
npm run build
npm start
```

## 使用 TUI

启动后输入任务并回车：

```text
Crawler Agent TUI
Tools: websearch, fetch_page, parse_links, extract_content, crawl_site
Type a task, or :quit to exit.
> search Node.js
tool called: websearch
tool completed: websearch
agent completed in 2 step(s)
...
status: completed
run: 5b5f5d7d-9db6-4f58-bc3f-26c9aee8a1f0
```

没有 `DEEPSEEK_API_KEY` 时，MockProvider 固定调用 `websearch`；要由模型选择
`fetch_page` 或 `crawl_site`，需要设置 API Key。无密钥的 `crawl_site` 闭环由 TUI 集成测试
覆盖。

输入 `:quit` 或 `:exit` 退出。

## 可复现 Demo

Demo 默认使用 MockProvider 和固定假搜索响应，不访问外网，因此可在离线环境复现完整工具调用闭环：

```sh
npm test -- apps/demo/test/demo.test.ts
```

如需让 demo 显式使用真实 DuckDuckGo：

```sh
CRAWLER_DEMO_LIVE=1 node apps/demo/dist/index.js
```

CI 会额外执行：

```sh
npm run build
npm run check
node apps/demo/dist/index.js
```

## 常用命令

```sh
npm run format
npm run format:check
npm run typecheck
npm test
npm run build
npm run check
npm run verify:clean
```

`npm run check` 等价于：

```text
format:check -> typecheck -> test -> build
```

## 项目结构

```text
apps/
  demo/                  无交互验证入口
  tui/                   终端交互入口
packages/
  runtime/               Context、Plugin、EventDispatcher
  core/                  Session、Tools、Agent Loop
  llm/                   Mock 与 DeepSeek Provider
  tools-websearch/       WebSearch 工具与预设插件
  tools-webfetch/        WebFetch 抓取、解析与正文提取工具
  crawler-agent/         任务级爬虫策略、BFS 与 crawl_site 预设插件
  run-store/             JSONL 运行存储、加载校验与审计回放
  task-engine/           Task 状态、调度、任务级 retry、检查点与资源预算
  tools-echo/            最小 Echo 插件，作为后续插件开发规范示例
  tui-core/              Harness 组装层与 preset 注册表
  shared/                面向应用的公共导出
docs/                    架构、路线、约束与进度记录
.github/workflows/       GitHub Actions CI
```

## 工具调用与扩展

### 谁决定工具调用

- 设置了 `DEEPSEEK_API_KEY`：由 DeepSeek 模型决定是否调用已加载的 `websearch`、`fetch_page`、`parse_links`、`extract_content` 或 `crawl_site`，以及对应任务参数。
- 没有设置 `DEEPSEEK_API_KEY`：由 `MockProvider` 返回固定工具调用，用于测试和演示。
- Agent Loop 本身不决定工具调用，只执行 Provider 返回的 `toolCalls`。

### Crawler preset

`crawlerPreset({ client })` 只注册 `crawl_site`。它会构造单种子任务，并允许模型选择
`scope`、`maxPages`、`maxDepth`、`minIntervalMs` 和 `maxRetries`。默认使用 3 页、深度 1、
4 秒任务预算，以适配 ToolExecutor 的 5 秒外层超时。

```ts
import { crawlerPreset } from '@crawler-agent/crawler-agent/index.js'
import { WebFetchClient } from '@crawler-agent/tools-webfetch/index.js'

const crawler = crawlerPreset({ client: new WebFetchClient() })
```

爬取范围、DNS / 非公网地址防护、重定向检查和最终 URL 校验由 Crawler Agent 与
`WebFetchClient` 共同执行，不暴露为模型可覆盖的 HTTP 参数。

### 搜索后端选择

- 同时设置 `BOCHA_API_KEY` 与 `TAVILY_API_KEY`：按 `bocha → tavily` 顺序 fallback，
  前一个后端失败或空结果时才继续；
- 只设置任一真实 Key：只使用该真实后端，不接入 DuckDuckGo；
- 两个真实 Key 都未设置：只使用 DuckDuckGo demo 路径，结果不会被描述为真实 SERP；
- `MultiWebSearchClient` 默认保持 `fanout` 兼容；TUI 默认使用 `fallback`；
- 搜索后端由应用层根据环境变量选择，不是模型决定的。

TUI 默认使用通用检索提示词、最多 12 步和 30 秒工具超时；`balanced` 默认搜索/抓取超时为
15 秒，`high-recall` 为 20 秒；`websearch` 默认返回 8 条结果，最多 10 条。

### 接入新的搜索后端

新增一个搜索后端只需要两步：实现 `WebSearchClient`，然后把它放进
`MultiWebSearchClient`。

#### 1. 实现 `WebSearchClient`

```ts
import type {
  WebSearchClient,
  WebSearchInput,
  WebSearchOutput,
} from '@crawler-agent/tools-websearch/index.js'

class ExampleSearchClient implements WebSearchClient {
  constructor(private readonly apiKey: string) {}

  async search(input: WebSearchInput): Promise<WebSearchOutput> {
    // 在这里调用目标搜索 API。
    // 输入：input.query、input.maxResults
    // 返回：provider、query、results
    return {
      provider: 'example',
      query: input.query,
      results: [
        {
          title: 'Example result',
          url: 'https://example.com/result',
          snippet: 'A short snippet.',
        },
      ],
    }
  }
}
```

#### 2. 放入 `MultiWebSearchClient`

```ts
import {
  DuckDuckGoClient,
  MultiWebSearchClient,
  webSearchPreset,
} from '@crawler-agent/tools-websearch/index.js'

const client = new MultiWebSearchClient({
  backends: [
    {
      name: 'example',
      client: new ExampleSearchClient(process.env.EXAMPLE_API_KEY ?? ''),
      timeoutMs: 3000, // 3 秒超时
    },
    {
      name: 'duckduckgo',
      client: new DuckDuckGoClient(),
      timeoutMs: 1500, // 1.5 秒超时，避免拖慢整体
    },
  ],
  strategy: 'interleave', // order | interleave | weighted | rrf
  failurePolicy: 'partial', // ignore | degrade | partial | fail
})

const harness = await createMiniHarness({
  provider,
  plugins: [webSearchPreset({ client })],
})
```

每个 backend 都可以单独设置 `timeoutMs`；默认是 `5000`。`strategy` 控制结果融合方式，
`failurePolicy` 控制某个后端失败时的行为。

### 新增工具

新增 Agent 需要直接调用、需要向模型暴露 schema 的工具时，应实现 `ToolDefinition`，通过
Preset Plugin 注册，而不是修改 Core：

```ts
import { definePlugin } from '@crawler-agent/runtime/index.js'
import { toolRegistryToken } from '@crawler-agent/core/index.js'

const myPreset = definePlugin('my-tool', (context) => {
  const registry = context.require(toolRegistryToken)
  registry.register(myToolDefinition)
})
```

`websearch`、`webfetch` 和 `crawler` preset 都采用这一模式。应用只加载需要的 preset；
`crawlerPreset` 不会额外暴露 `fetch_page`、`parse_links` 或 `extract_content`。

这不是“所有新能力都必须做成插件”的规则：

- 外部搜索、抓取、模型、存储和监控适配器按依赖与生命周期决定是否拆 workspace；
- 取消、错误分类、Task / Run 状态、检查点和展示 DTO 留在 Core 或明确契约层；
- TUI 视觉、布局和交互位于应用 / presentation 层，通过公开事件和结果读取数据；
- 图像输入协议属于 Provider 中立契约层，二进制资产由独立存储层管理，识别结果展示属于 UI。

## 开发逻辑与约束

- 每次只推进一个明确的小阶段或小模块。
- 每个阶段必须有目标、边界、验收标准和测试。
- 阶段记录放在 `docs/progress/`，编号递增。
- 只有 Agent 直接调用的工具才必须实现 `ToolDefinition`；执行状态、展示 DTO 和 UI 功能不为此强行走插件。
- 新模型实现 `Provider`。
- 新搜索或外部服务实现对应 Client 接口。
- 应用层只组装，不复制 Core 逻辑。
- 不擅自 commit、push 或修改历史；提交信息使用 Conventional Commits，并在用户确认后执行。
- 阶段 G、H 保持最小可用 TUI；阶段 I 再实现页面美观、布局、工具调用卡片、公开推理摘要和来源链接展示。
- “思考过程”只展示可公开的推理摘要、执行步骤和状态，不展示模型隐藏的原始思维链。
- 阶段 J 只支持图片识别，不强制细分子阶段；内部完成图片输入契约、视觉模型适配、爬虫 / TUI 接入三个任务。

## 技术方向

按 [`docs/current-roadmap.md`](docs/current-roadmap.md) 与
[`docs/development-guide.md`](docs/development-guide.md)，阶段 A-F、G0-G5 和 H1 产品主路径已完成，
后续能力优先级如下：

1. 阶段 H2：页面快照/分段索引、结果与 artifact 预算、预算档位、去重、受限并行、多阶段检索和来源独立性。
2. 阶段 I：端到端 Demo，以及 TUI 视觉、布局、工具卡片、状态交互、流式展示和来源链接。
3. 阶段 J：Provider 中立的图片输入、视觉模型适配、图片识别结果持久化和 TUI 展示；不包含生成能力。
4. 后续 Safety：`robots.txt`、更完整的域名策略、凭据脱敏和代理 / Cookie 等受控能力。

每次只选择一个小阶段推进。

## 当前边界与安全说明

当前已实现页面级 WebFetch、任务级 Crawler Agent、已完成运行的 JSONL 持久化、方案 A 的 Run 级 Session 契约，以及 Provider 错误分类与同 Run 请求级重试。WebFetch
包含 URL 协议白名单、DNS 结果固定、非公网地址拦截、手动重定向、响应 Content-Type 检查、
流式大小限制和完整 body 超时。Crawler Agent 增加任务级 URL 队列、origin / host /
allowlist 范围、深度 / 页面数限制、去重、同 host 请求间隔、有限重试和结构化报告。Run Store
保存已完成运行的 Session、事件和最终结果，并支持校验加载与审计回放；失败 Run 带有结构化错误码、重试标记和尝试次数。

当前仍不是完整爬虫产品，后续还需要：

- `robots.txt` 解析与更完整的站点规则；
- 运行中崩溃恢复、暂停后继续和跨进程任务队列；
- 结构化日志、trace、指标与统一凭据脱敏；
- 多主机并发调度与更完整的资源限制；
- Cookie、代理或浏览器渲染能力（如确有需要）。

## 贡献与开发约定

- 新开发先阅读 `docs/architecture.md`、`docs/development-constraints.md`、`docs/current-status.md` 和 `docs/development-guide.md`。
- 历史阶段路线已冻结在 `docs/archive/`；日常开发不读取归档内容。
- 每个阶段完成前至少执行：

```sh
npm run check
```

- 干净环境验证：

```sh
npm ci
npm run build
npm run check
node apps/demo/dist/index.js
```

## License

本项目使用 [MIT License](LICENSE)。
