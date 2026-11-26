# 阶段验收日志 0001：最小可验收实现

> 日期：2026-11-26  
> 位置：`docs/progress/`  
> 状态：本阶段达到教师要求的最低实现基线，Mini Harness Core 阶段 0–5 具备最小可验收形态；阶段 6 正在收尾。  
> 本文件在本次 Git 提交后不再修改。后续每次验收都在 `docs/progress/` 中创建下一个编号递增的日志文件。

## 1. 本阶段定位

本阶段不是完整 Crawler Agent，也不是完整复刻 DeepSeek Harness（DSH）。它达成的目标是：

1. 教师安排的最低实现：
   - 实现 DSH core 思想的最小 Agent Harness；
   - 实现 WebSearch Tool；
   - 理解并落实 preset 插件管理；
   - 通过 TUI 成功启动一次 WebSearch 工具回复。
2. Mini Harness Core 阶段 0–5 的最小可运行形态：
   - Runtime；
   - Session / Message；
   - Tools；
   - LLM Adapter；
   - Agent Loop。
3. 阶段 6 的基础整理已经启动，但尚未完全收官。

教师要求是本项目的最低基线，不是项目终点。后续可以扩展更多功能，但必须通过插件化边界接入，不能把业务能力内置进 Core。

## 2. 已完成点

### 2.1 教师最低要求

| 要求                               | 完成情况   | 对应实现                                            |
| ---------------------------------- | ---------- | --------------------------------------------------- |
| DSH core 最简实现                  | 完成       | `packages/runtime`、`packages/core`、`packages/llm` |
| WebSearch Tool                     | 完成       | `packages/tools-websearch`                          |
| 理解 DSH preset 插件管理原理并落实 | 最小版完成 | `webSearchPreset()`、`tools-echo` 规范示例          |
| TUI 启动 WebSearch 工具回复        | 完成       | `apps/tui`、`packages/tui-core`                     |
| 项目可扩展性检查                   | 完成       | 独立 workspace、插件数组、公开接口、架构文档        |

TUI 已被明确为教师要求的最低实现，当前冻结，不在核心能力完善前继续增强。

### 2.2 阶段 0：源码调研与环境准备

完成点：

- 固定 DSH 分析基线 commit。
- 建立 `docs/dsh-analysis.md`。
- 建立 npm Workspaces。
- 使用 Node.js + TypeScript + ESM。
- 建立 Vitest 测试链路。
- 建立 Prettier 格式化链路。
- 建立 `.env.example`。
- README、架构文档、约束文档和阶段进度文档已经存在。

不足：

- 尚未做完整的新环境复现记录。
- 尚未记录干净依赖安装、测试和运行的详细输出。
- 版本策略尚未明确。

### 2.3 阶段 1：Mini Runtime

完成点：

- `Context`：
  - 服务注册；
  - 服务获取；
  - 服务存在性判断；
  - 必需服务缺失时报错。
- `Plugin`：
  - 最小安装函数；
  - 通过 `definePlugin()` 创建。
- `EventDispatcher`：
  - 事件订阅；
  - 取消订阅；
  - 事件发布。
- `createMiniHarness()` 已改为使用真实 `createContext(events)`。
- Harness 通过 Context 注册标准服务 `toolRegistry`。
- 应用通过 `plugins` 数组安装能力，不直接拼接 Core 内部对象。

不足：

- 插件没有 `dispose` 生命周期。
- 插件安装不是异步接口。
- 服务键仍是字符串，缺少类型化 service token。
- 事件名和事件 payload 还不是强类型事件表。
- `Context.dispose()` 尚未真正管理插件注册的副作用。
- 没有插件依赖顺序声明。
- 没有插件重复安装后的部分回滚机制。

### 2.4 阶段 2：Session 与 Message

完成点：

- 支持消息角色：
  - `system`；
  - `user`；
  - `assistant`；
  - `tool`。
- Assistant 消息可以携带结构化 `toolCalls`。
- Tool Message 使用 `toolCallId` 与工具调用配对。
- Session 是内存实现。
- Session 按追加顺序保存消息。
- Session 同时记录最小 run record。
- Agent Loop 可以通过 Session 获取上下文。
- Session 不执行工具、不请求模型、不处理 UI。

不足：

- System Prompt 目前作为 Provider 请求参数传入，没有稳定写入 Session 的 `system` 消息。
- 尚未实现持久化适配器。
- 尚未实现跨进程恢复。
- Session 记录还不是 DSH 式完整事件溯源。
- 还没有定义会话 fork、迁移、恢复等协议。
- run record 目前偏简单，不足以完整回放执行过程。

### 2.5 阶段 3：Tools

完成点：

- 定义 `ToolDefinition`。
- 定义 `ToolSchema`。
- 实现 `ToolRegistry`：
  - 注册；
  - 查找；
  - 必需查找；
  - 列出工具。
- 实现 `ToolExecutor`：
  - 未知工具错误；
  - 参数必须是对象；
  - required 参数检查；
  - 超时；
  - 执行异常转结构化结果。
- 新增 `packages/tools-echo`：
  - 最小插件包；
  - 通过 Context 获取 `toolRegistry`；
  - 注册 `echo` 工具；
  - 覆盖正常路径和空输入错误。
- 新增 `packages/tools-websearch`：
  - DuckDuckGo 客户端；
  - Tavily 客户端；
  - WebSearch Tool；
  - WebSearch preset。

不足：

- 参数校验仍是极简子集：
  - 只检查 required 是否存在；
  - 未完整校验字段类型；
  - 未完整处理 `additionalProperties`；
  - 未校验字符串长度、数字范围、enum 和格式。
- `websearch.maxResults` 的 integer 约束没有严格运行时校验。
- Tool execute 没有 `AbortSignal`。
- 工具错误没有结构化错误码或错误分类。
- 工具没有权限、准入、沙箱和审批机制。
- 没有工具级速率限制。
- 工具结果没有输出 schema 校验。
- 工具没有声明是否可并发执行。

### 2.6 阶段 4：LLM Adapter

完成点：

- 定义统一 `Provider` 接口。
- 定义统一 `LlmRequest`。
- 定义统一 `LlmResponse`：
  - final answer；
  - tool calls。
- 实现 `MockProvider`：
  - 第一轮返回 Tool Call；
  - 第二轮根据 Tool Result 返回 Final Answer。
- 实现 `DeepSeekProvider`：
  - 请求 DeepSeek chat completions；
  - 解析 tool calls；
  - 解析 final answer；
  - HTTP 状态错误。
- 不配置 API Key 时仍可通过 Mock Provider 运行验收。

不足：

- 没有流式输出。
- 没有统一 LLM 错误模型。
- 没有区分网络错误、认证错误、限流和响应格式错误。
- 没有重试策略。
- 没有请求取消。
- DeepSeek Provider 只做协议级测试，没有真实 API 集成测试。
- 请求和响应转换仍偏简化，尚未覆盖复杂多轮协议。
- 日志层还没有明确的脱敏策略。

### 2.7 阶段 5：Agent 与 Agent Loop

完成点：

- 实现单 Agent 最小循环。
- 支持 `maxSteps`。
- 支持 Tool Call 到 Tool Result 的闭环。
- 工具串行执行。
- Final Answer 会写入 Assistant Message。
- 工具错误会作为 Tool Result 交回模型。
- 未知工具不会导致进程崩溃。
- 模型请求异常会转为 failed 状态。
- 发布基础事件：
  - `agent.started`;
  - `agent.step`;
  - `tool.called`;
  - `tool.completed`;
  - `tool.failed`;
  - `agent.completed`;
  - `agent.failed`.

不足：

- Provider request throws 的专门测试不足。
- 没有 AbortSignal 或任务取消机制。
- 工具失败没有分类策略：
  - 参数错误可交回模型；
  - 网络错误可重试；
  - 内部不变量错误应终止；
  - 当前全部偏简单处理。
- 事件 payload 类型不严格。
- System Prompt 与 Session 历史的关系尚未统一。
- 多工具调用只能串行，这是当前设计决策，不是缺陷，但未来需要明确并发扩展策略。
- Agent Loop 还没有输入 inbox、turn / step 完整模型。
- 没有多 Agent、子 Agent 和任务委派。

### 2.8 WebSearch 工具

完成点：

- 支持 `WebSearchClient` 抽象。
- 支持 DuckDuckGo 客户端。
- 支持 Tavily 客户端。
- 支持通过 preset 插件注册 `websearch` 工具。
- TUI 无 Key 时默认使用 Mock Provider + DuckDuckGo。
- 设置 `TAVILY_API_KEY` 时优先使用 Tavily。
- 外部搜索网络失败时会作为 Tool Result 返回，不破坏 Agent Loop。

不足：

- DuckDuckGo 是最简 API 调用，不是完整搜索适配层。
- 搜索结果质量没有排序或过滤策略。
- 没有缓存。
- 没有请求重试。
- 没有搜索结果去重。
- 没有内容提取或页面爬取。
- 没有完整日志脱敏。
- 没有第三方搜索服务的配额管理。

### 2.9 TUI

完成点：

- 使用 Node.js 内置 readline。
- 可以输入任务。
- 可以触发 WebSearch 工具调用。
- 可以输出最终回答和状态。
- 支持 `:quit` / `:exit`。
- UI 没有侵入 Core。
- TUI 通过 `plugins` 数组安装 WebSearch preset。

不足：

- TUI 是教师要求的最低实现，不是完整交互产品。
- 没有全屏界面。
- 没有命令帮助系统。
- 没有任务列表。
- 没有流式输出。
- 没有取消任务。
- 没有多会话管理。
- 当前应冻结，不再继续增强，等核心能力临近收官后再重新设计。

### 2.10 工程与文档

完成点：

- workspace 分层：
  - `apps/*`；
  - `packages/*`。
- 核心依赖方向清晰。
- 具体工具不在 Core 内。
- 新增 `CHANGELOG.md`。
- 新增 `docs/architecture.md`。
- 新增 `docs/development-constraints.md`。
- 新增 `docs/progress/`。
- README 已说明当前定位和运行方式。
- 已明确不擅自提交 Git。
- 已明确阶段文件不提前改写为完成状态。
- 已明确教师要求是最低基线。
- 已明确 TUI 冻结。

不足：

- 阶段 6 尚未完成。
- 还没有 `docs/release-checklist.md`。
- 还没有完整干净环境复现记录。
- 还没有最终阶段收官文档。
- 仍未最终确认版本和发布策略。
- 仍有未提交变更，本次提交将一并纳入本阶段最小可验收实现。

## 3. 当前阶段总体判断

### 已经达到

- 教师最低要求：完成。
- Mini Harness Core 阶段 0：完成。
- Mini Harness Core 阶段 1–5：最小可验收形态完成。
- 阶段 6：基础整理进行中。

### 尚未达到

- 完整生产级 Agent Harness。
- 完整爬虫 Agent。
- 完整工具安全体系。
- 完整持久化体系。
- 完整 TUI / Web UI。
- 完整事件类型系统。
- 完整模型错误和重试策略。

因此本阶段只能称为：

> 最小可验收实现。

不能称为：

> 完整实现。

## 4. 验收记录

当前验证命令：

```sh
npm run check
```

包含：

```sh
npm run format:check
npm run typecheck
npm test
npm run build
```

当前结果：

- Prettier 检查通过。
- 所有 workspace 严格 TypeScript 检查通过。
- 6 个测试文件通过。
- 14 个测试通过。
- 所有 workspace 构建通过。

TUI 曾验证：

```text
tool called: websearch
agent completed in 2 step(s)
status: completed
```

本机当前访问 DuckDuckGo 超时，因此工具结果可能是 `fetch failed`。这属于外部网络问题，不是 Agent Loop 逻辑失败。工具错误被作为 Tool Result 返回，闭环仍然完成。

## 5. 后续跨会话开发建议

后续会话应先阅读：

1. `docs/development-constraints.md`
2. `docs/architecture.md`
3. `docs/stages/README.md`
4. `docs/progress/` 中编号最大的日志文件。

推荐下一步只选择一个小阶段：

1. 新增 `docs/release-checklist.md`，完成阶段 6 基础收尾。
2. 补 Provider request throws 的 Agent Loop 失败测试。
3. 将 System Prompt 写入 Session，统一历史真源。
4. 增强最小 JSON Schema 参数校验。
5. 设计 Crawler Tools 的接口边界，但不实现真实网络请求。

不要在一次会话中同时推进多个大模块。

## 6. 本日志文件规则

- 本文件在本次 Git 提交后不再修改。
- 后续每次验收都在 `docs/progress/` 中创建下一个编号递增的日志文件。
- 后续日志应详细记录：
  - 完成点；
  - 不足；
  - 与整体方向的关系；
  - 验收命令和结果；
  - 下一步建议。
- 这样可以配合 Git 回滚时了解每个阶段的真实状态。
