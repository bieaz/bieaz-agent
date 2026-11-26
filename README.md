# Crawler Agent

一个面向学习、测试和后续爬虫任务的小型 Agent Harness。当前里程碑已经实现
**Mini Harness Core 的最小可运行版本**：插件化 Runtime、Session、Tools、Agent Loop、
DeepSeek / Mock Provider、WebSearch Tool 和基础 TUI。

## 当前状态

- Runtime 提供 Context / Plugin / EventDispatcher。
- Core 提供 Session、Tool Registry / Executor 和 Agent Loop。
- LLM 适配器支持 MockProvider 和 DeepSeekProvider。
- WebSearch 预设支持 DuckDuckGo（默认，无 Key）和 Tavily（可选）。
- TUI 使用 Node.js 内置 readline，可以启动一次 websearch 工具闭环。
- Preset 插件采用 DSH 的“预设组装能力，而不是在应用里手写装配”思想，但保留为轻量插件。

## 环境要求

- Node.js 22 或更高版本
- npm 10 或更高版本
- Git

## 快速开始

```sh
npm install
npm run build
npm run dev
```

默认没有 API Key 时，TUI 使用 MockProvider 和 DuckDuckGo。复制环境变量模板后可切换真实服务：

```sh
cp .env.example .env
```

| 变量                | 说明                                             |
| ------------------- | ------------------------------------------------ |
| `DEEPSEEK_API_KEY`  | 可选；设置后使用 DeepSeekProvider                |
| `DEEPSEEK_BASE_URL` | 可选；默认 `https://api.deepseek.com`            |
| `DEEPSEEK_MODEL`    | 可选；默认 `deepseek-chat`                       |
| `TAVILY_API_KEY`    | 可选；设置后优先使用 Tavily，否则使用 DuckDuckGo |

> Node.js 不会自动读取 `.env`；使用 `set -a; source .env; set +a; npm start`，或在启动命令前导出变量。

## TUI 使用

启动后输入任务并回车：

```text
Crawler Agent TUI
Type a task, or :quit to exit.
> search Node.js
tool called: websearch
tool completed: websearch
agent completed in 2 step(s)
...
status: completed
```

输入 `:quit` 或 `:exit` 退出。

## 常用命令

```sh
npm run format
npm run format:check
npm run typecheck
npm test
npm run build
npm run check
```

## 目录

```text
apps/
  demo/                  无交互验证入口
  tui/                   终端交互入口
packages/
  runtime/               Context、Plugin、EventDispatcher
  core/                  Session、Tools、Agent Loop
  llm/                   Mock 与 DeepSeek Provider
  tools-websearch/       WebSearch 工具与预设插件
  tui-core/              Harness 组装层与 preset 注册表
  shared/                面向应用的公共导出
docs/                    架构分析与阶段路线
```

## 扩展方式

新增工具或能力时，建议实现一个 Preset Plugin：

```ts
import { definePlugin } from '@crawler-agent/runtime/index.js'

const myPreset = definePlugin('my-tool', (context) => {
  const registry = context.require<ToolRegistry>('toolRegistry')
  registry.register(myToolDefinition)
})
```

当前 `websearch` preset 就是这个模式。Core 不依赖具体业务工具；后续爬虫 Fetch / Parse / Extract
可以按同样方式加入，保持内核边界清晰。

## 安全边界

当前 WebSearch 是最简实现。接入真实爬虫前，还需要增加：

- URL 校验和重定向限制；
- 响应大小和超时限制；
- 私有网络访问防护；
- 凭据脱敏与日志安全；
- 站点规则和速率控制。
