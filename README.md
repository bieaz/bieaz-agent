# Crawler Agent

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 一个面向学习、测试和后续爬虫任务的小型 Agent Harness。当前已达到教师要求的
> **最低实现基线**：插件化 Runtime、Session、Tools、Agent Loop、DeepSeek / Mock Provider、
> WebSearch Tool 和基础 TUI。后续方向是以可插拔能力扩展出完整爬虫 Agent，而不是把功能内置进 Core。

## 当前状态

> 教师要求是最低基线。后续开发优先扩展可插拔能力和工具边界，不继续增强 TUI。

- Runtime 提供 Context / Plugin / EventDispatcher。
- Core 提供 Session、Tool Registry / Executor 和 Agent Loop。
- LLM 适配器支持 MockProvider 和 DeepSeekProvider。
- WebSearch 预设支持 DuckDuckGo（默认，无 Key）和 Tavily（可选）。
- TUI 使用 Node.js 内置 readline，可以启动一次 websearch 工具闭环；它仅满足教师要求，后续冻结，不在功能完善前继续扩展。
- Preset 插件采用 DSH 的“预设组装能力，而不是在应用里手写装配”思想，但保留为轻量插件。

## 环境要求

- Node.js 22 或更高版本
- npm 10 或更高版本
- Git

## 快速开始

```sh
npm ci
npm run build
npm run check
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

## 可复现 Demo

Demo 默认使用 MockProvider 和真实 DuckDuckGo。无网络时，自动化测试会注入固定搜索响应验证完整工具调用闭环：

```sh
npm test -- apps/demo/test/demo.test.ts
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
```

## 阶段状态

- 阶段 0–5：最小实现已落地，但不是完整产品形态。
- 阶段 6：已完成；GitHub Actions 在 Ubuntu / macOS / Windows 通过。后续开发以 `docs/current-roadmap.md` 为准。
- 原始阶段路线已冻结在 `docs/archive/`；日常开发只读取 `docs/README.md` 与 `docs/current-roadmap.md`，真实进度以活跃 progress 记录和 `CHANGELOG.md` 为准。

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
  tools-echo/            最小 Echo 插件，作为后续插件开发规范示例
  tui-core/              Harness 组装层与 preset 注册表
  shared/                面向应用的公共导出
docs/                    架构、阶段路线与发布检查清单
.github/workflows/       GitHub Actions CI
```

## 扩展方式

新增工具或能力时，建议实现一个 Preset Plugin：

```ts
import { definePlugin } from '@crawler-agent/runtime/index.js'
import { toolRegistryToken } from '@crawler-agent/core/index.js'

const myPreset = definePlugin('my-tool', (context) => {
  const registry = context.require(toolRegistryToken)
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
