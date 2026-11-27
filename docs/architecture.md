# 架构与阶段对应关系

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 本文档记录当前实现的真实架构，并说明它与 `docs/stages/` 各阶段文档的对应关系。
> 后续会话开发前应先阅读本文件和 `docs/development-constraints.md`。

## 1. 当前分层

```text
apps/
  demo/       无交互验证入口
  tui/        终端交互入口

packages/
  runtime/    Context、Plugin、EventDispatcher
  core/       Session、Message、Tools、Agent Loop、统一 LLM 类型
  llm/        MockProvider、DeepSeekProvider
  tools-websearch/  WebSearch 工具、搜索客户端、Preset Plugin
  tools-echo/       最小 Echo Preset Plugin，作为插件开发规范示例
  tui-core/   Harness 组装层
  shared/     面向应用的公共再导出层
```

依赖方向：

```text
apps/* -> tui-core -> core / runtime / llm / tools-websearch
tools-websearch -> core / runtime
tools-echo -> core / runtime
llm -> core
core -> runtime
```

不允许反向依赖。具体应用或业务工具不得修改 Core 内部循环。

## 2. 核心流程

```text
用户输入
  -> createMiniHarness() 创建一次 Session
  -> AgentLoop 调用 Provider
  -> Provider 返回 Tool Calls 或 Final Answer
  -> ToolExecutor 通过 ToolRegistry 执行工具
  -> Tool Result 追加到 Session
  -> Provider 继续请求
  -> Final Answer / max-steps-reached / failed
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

## 6. 阶段对应关系

| 阶段                | 当前状态   | 对应实现                                                                                      |
| ------------------- | ---------- | --------------------------------------------------------------------------------------------- |
| 0 源码调研与环境    | 完成       | `docs/dsh-analysis.md`、workspace、TS/ESM/Vitest 链路                                         |
| 1 Mini Runtime      | 完善版完成 | `packages/runtime`：类型化服务、异步插件、事件契约、生命周期与依赖顺序                        |
| 2 Session / Message | 收官完成   | `packages/core/src/session`：内存 Session、结构化消息和 System Prompt 历史真源；验收见 `0003` |
| 3 Tools             | 最小版完成 | `packages/core/src/tools`、`packages/tools-echo`、`packages/tools-websearch`                  |
| 4 LLM Adapter       | 最小版完成 | `packages/llm`：MockProvider、DeepSeekProvider                                                |
| 5 Agent Loop        | 最小版完成 | `packages/core/src/agent`：单 Agent、串行工具、`maxSteps`、事件                               |
| 6 整理与发布        | 部分完成   | README、CHANGELOG、架构文档和统一命令已具备；仍缺 CI、发布检查清单和干净环境复现记录          |

### 与阶段文档的差异

1. 教师本次安排要求先实现 WebSearch 和 TUI，因此 WebSearch 属于提前落地的教师最低要求。
   `echo` 已作为独立最小插件补齐，用于回归和后续插件开发示例。
2. TUI 属于教师新增需求，放在 `apps/tui` 和 `packages/tui-core`，未侵入 Core。
3. 阶段 1–5 的最小实现被合并落地。后续不应继续扩大一次性实现范围，应按
   `docs/development-constraints.md` 回到小步阶段开发。

## 7. 后续扩展方向

新增能力必须以独立包和 Preset Plugin 接入，例如：

```text
packages/plugins/
  crawler/
  storage/
```

也可以在能力数量仍少时暂用：

```text
packages/crawler-tools/
```

但不要新建顶级 `plugins/` 目录。

后续优先扩展顺序仍以原路线为准：

1. 补阶段 5 验收缺口：Provider `request throws` 的 Agent Loop 失败路径测试；
2. 补阶段 3 缺口：ToolExecutor 最小运行时参数校验；
3. 补齐阶段 6 的整理交付；
4. 设计 Crawler Tools 的最小接口边界；
5. 增加 Crawler Tools preset；
6. 增加 Session 持久化适配器；
7. 完善 TUI。
