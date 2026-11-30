# DeepSeek Harness 架构分析与项目基线

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 调研快照：DeepSeek Harness `master`，commit
> [`39163dd30f703a79079e2d2446545cff3c453738`](https://github.com/deepseek-ai/deepseek-harness/tree/39163dd30f703a79079e2d2446545cff3c453738)
> 调研日期：2026-11-16

本文服务于 Crawler Agent 的 Mini Harness Core，不试图完整复刻 DeepSeek Harness（下文简称
DSH）。内容明确区分三类信息：

- **上游事实**：可由固定 commit 的官方文档或源码定位。
- **本项目决策**：为教学、测试和后续爬虫场景做出的选择。
- **待确认问题**：在进入相关阶段前仍需用实现或实验决定的事项。

## 1. 结论摘要

DSH 的核心不是一个大而全的 Agent 类，而是一组通过 Cordis Context 组合的服务和扩展点。
会话日志保存持久事实，Agent Loop 持有推进逻辑，模型适配、工具和执行策略都可以沿事件
waterfall 插入或被替换。官方架构文档把这一点概括为“一切皆插件”，并说明产品中连模型适配器、
工具注册表、会话日志和 Agent Loop 本身都是插件的一部分。参见
[官方架构文档：Cordis](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#cordis)。

对本项目最有价值的四个设计思想是：

1. **唯一历史真源**：模型历史从 Session 事件日志派生，不另存一份互相竞争的对话数组。
2. **职责分离**：Session、Prompt、Tools、Agent Registry、Agent Loop 与 LLM Adapter 各自拥有
   清晰的服务边界。
3. **可插拔 seam**：模型、工具和各执行阶段通过注册表与事件扩展，而不是修改循环内部。
4. **显式生命周期**：服务注册、事件监听和资源释放绑定到上下文或 fiber，失败与取消都有明确边界。

本项目会保留这些机制的教学内核，但不会引入 DSH 的 Cordis 插件树、配置层次、持久化版本迁移、
PTC 执行器、UI 资源系统、子 Agent 和遥测体系。第一目标是让一个小型 Agent Loop 可理解、可测试、
可替换。

## 2. DSH 的上游模块关系

### 2.1 组合与启动

**上游事实**

- 运行中的 DSH 是一棵由 profile、bundle 和 patch 逐层组合的插件树。
- `dsh-base` 提供模型适配器、工具、持久化、沙箱与审批策略、设置、凭据和遥测等共享能力。
- `web`、`headless`、`sdk`、`acp` 等 profile 在 base 之上增加不同的应用载体。
- 插件向共享 Context 贡献服务、类型化事件和可逆副作用；插件卸载时注册随之撤销。

依据：

- [Profile 与组合包](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#profile-与组合包)
- [应用启动](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#应用启动)

**本项目决策**

应用层只保留一个直接组装的入口：创建 Runtime、注册模块、创建 Agent、调用一次任务。第一版不实现
profile、bundle、YAML patch、热加载和插件动态卸载。插件只表示一个安装函数，副作用通过 Context
持有，以避免 Application 直接拼接 Core 内部对象。

### 2.2 核心包

| 上游包               | 上游职责                                              | Context 服务键     | 主要依赖方向                   |
| -------------------- | ----------------------------------------------------- | ------------------ | ------------------------------ |
| `core/session`       | 仅追加的 Session 事件日志和内存 store                 | `ctx.sessions`     | 不执行模型或工具               |
| `core/system-prompt` | Prompt 段落、运行时上下文、工具 schema 组装           | `ctx.systemPrompt` | 消费工具定义，不执行工具       |
| `core/tools`         | 作用域化工具注册表、准入集合和受保护执行流水线        | `ctx.tools`        | 消费 Prompt 服务；可委托执行器 |
| `core/agent`         | Agent 接口、活跃 Agent 注册表和 `agent/*` 事件        | `ctx.agents`       | 管理 Agent 身份与生命周期      |
| `core/agent-loop`    | 默认 Agent 驱动器，连接 Session、Prompt、LLM 和 Tools | `ctx.agentLoop`    | 依赖前述主要服务               |
| `core/scope`         | 按 Agent 隔离注册的底层原语                           | 无，纯库           | 被 Session、Prompt 等复用      |
| `llm/llm`            | 消息、内容块、流式协议与适配器 seam                   | `ctx.llm`          | 不做工具执行或循环控制         |

依据：

- [核心包表](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#核心包)
- [`AgentLoop` 声明的服务注入](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/agent-loop/src/index.ts#L290-L293)
- [核心子系统逐包说明](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/core.zh.md)

`AgentLoop` 源码中的依赖声明是：

```ts
static inject = ['agents', 'sessions', 'llm', 'tools', 'systemPrompt', 'sessionProjections']
```

这比“所有逻辑放在 loop 中”更清楚地表达了集成边界：loop 负责推进，但不拥有会话存储、工具实现、
Prompt 注册或模型协议。

### 2.3 服务注册与作用域

**上游事实**

- Cordis 服务通过 Context 贡献，注册本身是绑定生命周期的可逆副作用。
- Agent 拥有自己的作用域 Context；通过该 Context 注册的内容只在对应 Agent 内生效。
- 生命周期销毁会停止 Agent、等待退出、撤销作用域注册，并移除 Session。
- Session 与 Agent 的创建顺序经过 prepare、enter、announce 等阶段，以便初始化失败时回滚。

依据：

- [创建与所有权](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/core.zh.md#creation-and-ownership)
- [`AgentLoop` 创建和回滚流程](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/agent-loop/src/index.ts#L628-L720)
- [`SessionStore`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/session/src/index.ts#L1144)

**本项目决策**

阶段 1 只实现 `Context` 的 `set/get/has`、基础插件安装和引用计数式释放，不做 fiber 调度、依赖
注入图、作用域继承和热替换。阶段 3 再按 Agent 或任务隔离工具注册；在尚不需要该能力时，不提前
照搬复杂的 scope 系统。

## 3. 事件模型

DSH 把事件分为三类，这个分类值得保留：

| 事件域       | 用途                                           | 是否需要持久化 | 本项目第一版                      |
| ------------ | ---------------------------------------------- | -------------- | --------------------------------- |
| Session 事件 | 轮次、用户/助手消息、工具结果等历史事实        | 是             | 由 Session 保存消息与轻量运行记录 |
| Agent 事件   | 步骤、状态、请求和停止边界等活动观察           | 不一定         | 映射为 `agent.*` 领域事件         |
| 能力事件     | 给工具、文件系统、模型等 seam 增加策略或适配器 | 否             | 只保留必要的事件分发              |

上游关键持久事件包括 `turn/start`、`turn/end`、`step/start`、`step/end`、`system/message`、
`user/message`、`assistant/message`、`tool/call` 和 `tool/result`。上游 Agent 扩展事件包括
`agent/pre-step`、`agent/request`、`agent/assistant-stream`、`agent/turn-stopping`、
`agent/created`、`agent/error` 等。工具能力事件包括 `tools/pre-execute`、`tools/execute`、
`tools/post-execute` 和 `tools/result`。

依据：

- [事件分类与轮次事件](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#事件)
- [Session 事件类型](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/session/src/types.ts)
- [工具流水线事件](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/tools/src/events.ts)

**本项目决策**

第一版使用指南中已经固定的稳定事件：

```text
agent.started
agent.step
tool.called
tool.completed
tool.failed
agent.completed
agent.failed
```

它们使用点分命名，和 Core 内部消息类型解耦。Session 历史与 EventDispatcher 广播不混为一套机制：
前者用于重建模型上下文，后者用于日志、调试和未来 UI。若后续需要精确回放模型请求，再升级为更细的
事件溯源模型。

## 4. 轮次与 Agent Loop

### 4.1 上游执行流程

**上游事实**

1. Agent Loop 从 inbox 领取输入并开启 `turn/start`。
2. 步骤准备阶段读取固定的模型选择，解析工具准入集合并组装 system prompt。
3. `agent/pre-step` waterfall 可以接纳、改写或拒绝本次步骤的消息。
4. 打开 `step/start`，绑定模型适配器，提交 system 和 user 可见消息，并记录请求头。
5. 流式调用模型，把成功响应记录为 `assistant/message`；失败尝试记录为 `assistant/attempt`。
6. Assistant 消息中的工具调用批次交给 `ctx.tools.execute()`。
7. 工具结果写回 Session；若仍有工具调用或新的 next-step 输入，则继续下一个步骤。
8. 不再欠工作后执行 `agent/turn-stopping`，再提交 `turn/end`。
9. 模型错误、工具错误、取消和最大输出限制都映射到明确的结束原因。

依据：

- [轮次流程图](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md#轮次流程)
- [`AgentLoop.turn()`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/agent-loop/src/agent.ts#L329-L430)
- [`step()` 的模型与工具链路](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/agent-loop/src/agent.ts#L455-L620)

这里的“turn”和“step”不是同一个概念：

- **step**：一次模型请求，以及它请求的工具执行。
- **turn**：一个可包含零个或多个 step 的闭环，从输入被领取到不再欠工作时结束。

### 4.2 本项目执行流程

第一版只保留单 Agent、单 task、串行推进的最小闭环：

```text
user message
  -> provider.request(messages, tools)
  -> final answer
  或
  -> assistant tool calls
  -> tool registry lookup
  -> tool executor
  -> tool messages
  -> provider.request(...)
  -> final answer
```

循环使用 `maxSteps` 限制模型请求次数。每次 step 发布事件；只有在没有待执行工具调用且模型返回最终
回答时结束。工具不存在或参数无效时，第一版向模型返回结构化错误，让修复仍受 `maxSteps` 约束。
模型请求失败则结束当前运行并保留可诊断错误。

**待确认问题**

- `maxSteps` 是只统计模型请求，还是把工具恢复重试也计入？阶段 5 应在类型和测试中写死一种口径。
- 同一响应包含多个工具调用时，第一版串行执行还是并发执行？建议先串行，降低日志顺序和错误恢复复杂度。
- 工具异常默认交回模型，还是按错误码终止？爬虫网络错误可交回模型；参数校验失败可交回；内部不变量
  损坏应终止。阶段 3 需要确定错误分类。

## 5. Session 与消息

### 5.1 上游事实

DSH 的 `Session` 是一份仅追加的 `SessionEvent` 日志，是 Agent 完整交互历史的唯一真源。模型消息
历史由 `deriveMessages()` 从日志投影得到，不另行维护。日志事件是 lossless JSON，序号连续；流式
Assistant 尝试也会持久化紧凑 stream。系统提示、用户消息、助手消息和工具结果都属于产生模型可见
surface 的事件。

依据：

- [Session 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/session.zh.md)
- [`Session.deriveMessages()`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/session/src/index.ts#L1079)
- [`Session.append()`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/session/src/index.ts#L809)

DSH 的工具调用是 Assistant 消息中的结构化 `tool-call` 内容块，同时在 Session 中记录 `tool/call`；
工具结果是一等 `ToolResultMessage`，并以 `tool/result` 事件进入日志。本项目不需要通过拼接普通
文本猜测调用关系。

### 5.2 本项目决策

阶段 2 按课程摘要实现 `system`、`user`、`assistant`、`tool` 四类消息：

- Assistant 消息可携带结构化 `toolCalls`。
- Tool 消息必须携带与调用对应的 `toolCallId`。
- Session 仅追加消息和运行记录，按顺序读取；不执行工具、不请求模型。
- 第一版使用内存存储，不定义数据库和跨进程恢复协议。

这比 DSH 的完整事件溯源模型更小，但保留了两个关键不变量：历史顺序不可变，工具调用与结果使用稳定
ID 配对。若将来需要持久化，应先把 Session 的公开接口稳定下来，再实现 adapter，而不是让 Core
直接依赖某种存储格式。

## 6. 工具系统

### 6.1 上游事实

DSH 的 `ToolDefinition` 包含模型可见 schema、规范输出声明和执行函数。执行不是直接调用工具函数，
而是经过以下流水线：

```text
argument snapshot
  -> tools/pre-execute
  -> guard
  -> tools/execute
  -> tool body
  -> output validation
  -> tools/post-execute
  -> freeze and materialize
  -> tools/result
```

未知工具和抛异常的工具会变成结构化错误，工具失败通常不会直接终止整个 turn。工具参数和输出都做
运行时校验；`timeoutMs`、并发安全和展示元数据不会泄漏到模型 schema。执行批次还携带取消信号和
步骤级准入集合。

依据：

- [工具定义与流水线](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/tools.zh.md)
- [`ToolsService`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/tools/src/index.ts#L99)
- [工具事件源码](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/tools/src/events.ts)

### 6.2 本项目决策

阶段 3 保留：

- 稳定的工具名、描述、参数 schema、执行函数和超时。
- 工具注册表、未知工具明确错误和参数运行时校验。
- 每次调用记录名称、参数摘要、耗时、结果和失败状态。
- 默认串行执行；以后只有在工具声明可并发时才扩展并发。

暂不实现：

- PTC 代码执行器、嵌套调用树和工具动态增删。
- 文件 diff、终端、搜索等 UI 展示模型。
- 细粒度 waterfall 策略系统和沙箱审批。
- 爬虫工具。Fetch/Parse/Extract 在 Mini Harness Core 完成后独立接入。

未来爬虫工具必须额外处理 URL 校验、重定向链、响应大小、超时、私有网络访问和凭据脱敏，不能因为
“工具可以调用网络”就跳过这些边界。

## 7. LLM Adapter

### 7.1 上游事实

DSH 的 `LlmRuntime` 是适配器注册表加模型调用入口。每个 `LlmAdapter` 只需实现流式调用；运行时
负责选择 provider、处理适配器失败，并通过 `llm/stream` waterfall 允许外层包装。消息由类型化内容块
组成，工具调用参数在协议中保持原始 JSON 字符串。流结束事件区分完成、达到最大输出、错误和取消。

依据：

- [LLM 流式协议与适配器约定](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/llm-streaming.zh.md)
- [`LlmRuntime`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/llm/llm/src/index.ts#L369)

### 7.2 本项目决策

阶段 4 先定义非流式的统一 `Provider`：

```text
request(messages, tools, signal) -> assistant response
response = final answer | tool calls | provider error
```

这是本项目明确的教学简化，不代表 DSH 不支持流式输出。第一版不处理 token delta、reasoning block、
多模态、provider replay state、模型目录、重试策略和请求头拦截。真实模型接入放到 Core 闭环稳定之后。

## 8. 保留、简化与暂不实现

| 能力            | DSH 上游事实                               | 本项目决策                               | 理由                                   |
| --------------- | ------------------------------------------ | ---------------------------------------- | -------------------------------------- |
| 会话历史        | 仅追加事件日志，消息由日志派生             | 保留内存、仅追加、顺序历史；第一版存消息 | 保留真源原则，减少事件版本和投影复杂度 |
| 服务组合        | Cordis Context、fiber、插件树、可逆注册    | 保留轻量 Context 和插件安装              | 证明依赖边界，不实现完整框架           |
| Agent Loop      | 可替换，处理 turn、step、inbox、取消和重试 | 保留单 Agent 最小循环与 `maxSteps`       | 先验证闭环                             |
| 工具执行        | 注册表、准入、waterfall、schema 校验       | 保留 registry、executor、校验和错误边界  | 这是 Core 必需能力                     |
| 模型适配        | 统一 adapter、流式协议、多 provider        | 先实现非流式接口与 Mock Provider         | 无 API Key 也可验证流程                |
| 事件            | 持久 Session、Agent、能力三类事件          | 保留少量稳定运行事件                     | 提供调试和后续 UI 扩展点               |
| 持久化          | JSONL generation、迁移、恢复、fork         | 暂不实现                                 | 当前验收不依赖跨进程恢复               |
| UI / Remote     | Web client、slot、资源协议、RPC            | 暂不实现                                 | UI 后续独立接入                        |
| 子 Agent / Team | 复杂所有权、任务板和委派                   | 暂不实现                                 | 超出单闭环范围                         |
| 爬虫            | 有独立 Web、Browser 和文件等 seam          | 里程碑完成后另建工具包                   | 避免 Crawler 逻辑侵入 Core             |

## 9. 对项目后续阶段的约束

1. **Application 不复制 Core**：Demo 只组装和展示，不自行决定工具循环。
2. **Session 不越权**：只保存和读取历史，不调用 Provider 或 Tool Executor。
3. **Tools 不决定策略**：工具只执行单一能力，Agent Loop 决定下一步。
4. **Provider 不执行工具**：Adapter 只把统一请求转换为模型协议并返回结构化响应。
5. **事件不替代持久历史**：EventDispatcher 负责可观察性，Session 负责上下文事实。
6. **接口先于实现**：模块之间只依赖导出的类型和公开入口。
7. **先串行后并发**：在没有稳定事件顺序、错误恢复和取消语义前，不引入并发工具执行。

## 10. 待确认问题

1. 第一版 Session 是否同时保存消息和运行记录？建议保存最小 `kind`、`timestamp`、`message` 或
   工具摘要，避免把事件完整复制成第二套状态机。
2. Provider 返回多个工具调用时，是否允许部分成功？建议第一阶段“批次内串行，每个结果独立记录”，
   但批次整体有明确完成/失败状态。
3. `maxSteps` 按模型请求计数还是按工具轮次计数？建议按模型请求计数，并在文档与测试中使用同一名称。
4. 工具参数 schema 第一版是否引入第三方校验器？建议先实现项目实际需要的 JSON Schema 子集，
   等工具数量增加后再评估依赖。
5. 是否需要中断信号贯穿 Tool 和 Provider？接口阶段就应保留可选 `AbortSignal`，即使第一版 Demo
   不主动触发取消。

## 11. 证据索引

所有链接均固定到本次核对的上游 commit：

- [README.zh.md](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/README.zh.md)
- [架构总览](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/architecture.zh.md)
- [核心子系统](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/core.zh.md)
- [Session 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/session.zh.md)
- [Tools 子系统](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/tools.zh.md)
- [LLM 流式子系统](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/docs/subsystems/llm-streaming.zh.md)
- [`agent-loop/src/agent.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/agent-loop/src/agent.ts)
- [`session/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/session/src/index.ts)
- [`tools/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/core/tools/src/index.ts)
- [`llm/src/index.ts`](https://github.com/deepseek-ai/deepseek-harness/blob/39163dd30f703a79079e2d2446545cff3c453738/packages/llm/llm/src/index.ts)
