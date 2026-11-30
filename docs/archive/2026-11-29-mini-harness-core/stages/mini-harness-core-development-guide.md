# Mini Harness Core 开发指导文档

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 项目代号：Crawler Agent  
> 当前里程碑：Mini Harness Core（最小 Harness 内核）  
> 技术路线：Node.js + 原生 TypeScript + ESM  
> 参考项目：[DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)  
> 文档状态：初始设计基线，随课程和源码分析持续修订

---

## 1. 项目目标

本项目的第一阶段不是直接开发完整爬虫，也不是复刻 DeepSeek Harness（以下简称 DSH），而是：

1. 阅读并理解 DSH 的核心架构和关键执行机制。
2. 提取适合本课程目标的设计思想。
3. 使用 Node.js 和 TypeScript，自主实现一个规模可控的 Mini Harness Core。
4. 验证最小 Agent 执行闭环，为后续爬虫 Agent 提供可扩展的运行基础。

最终，Mini Harness 应能接收一项任务、维护会话上下文、调用注册工具、保存工具结果，并在满足结束条件时返回结果。

### 1.1 非目标

第一阶段明确不做：

- 复制 DSH 源码或完整复刻其功能。
- 实现完整的 Cordis 插件系统。
- 开发 Web UI 或桌面 UI。
- 实现复杂的多 Agent 协作。
- 接入数据库或分布式任务队列。
- 实现完整的浏览器自动化爬虫。
- 过早引入复杂框架或大量第三方依赖。

这些能力可以在后续阶段按实际需求增加。

---

## 2. 设计原则

### 2.1 借鉴思想，不照搬实现

以 DSH 官方仓库及其实际源码为参考，重点理解模块边界、服务注册、事件流转、会话记录、工具调用和 Agent Loop。

在完成源码核对前，不将推测的内部实现当作 DSH 的既定事实。分析文档应区分：

- **上游事实**：能在官方文档或源码中定位到的设计。
- **本项目设计**：为了教学和爬虫场景做出的简化。
- **待确认事项**：尚未通过源码或课程材料核实的内容。

### 2.2 模块职责单一

每个模块只负责一类事情。Agent 不直接实现 HTTP 请求；Tool Registry 不负责决定 Agent 下一步做什么；Session 不负责执行工具。

### 2.3 接口优先，依赖倒置

模块通过明确的 TypeScript 接口协作。Core 依赖抽象，不依赖某个具体爬虫工具、LLM 服务或 UI 框架。

### 2.4 先跑通最小闭环，再扩展

优先完成可测试、可观察的同步或异步执行闭环。不要在最小闭环尚未稳定时加入复杂的插件热加载、持久化、并发和多 Agent 能力。

### 2.5 UI 后续独立接入

未来会增加用户交互界面。第一阶段不开发 UI，但要避免把 CLI 输入输出逻辑写进 Core。未来 CLI 和 Web UI 都应通过应用层/API 使用 Agent 能力，而不是直接操作 Core 内部状态。

---

## 3. 总体架构

第一阶段采用轻量的分层、模块化结构：

```text
用户 / CLI（当前演示入口）
          |
          v
      Application
   （任务调用与协调）
          |
          v
      Mini Runtime
   Context / Plugin / Event
          |
          v
       Harness Core
 Session / Tools / Agent / Agent Loop
          |
          v
   可替换的外部适配器
 Mock LLM / 后续真实 LLM / 爬虫工具
```

### 3.1 Runtime

提供最小运行环境和模块协作机制：

- `Context`：保存运行时服务实例和共享依赖。
- `Plugin`：定义插件的安装入口及其依赖。
- `EventDispatcher`：提供基本事件订阅和发布。

第一版不要求支持插件热卸载、动态依赖解析或复杂生命周期钩子。

### 3.2 Harness Core

提供 Agent 执行所需的核心能力：

- `Session`：管理一次任务执行中的消息/事件历史。
- `Tools`：定义工具接口、注册表和调用入口。
- `Agent`：组织一次 Agent 运行。
- `AgentLoop`：驱动模型请求、工具调用和后续轮次。
- `SystemPrompt`：按需组装系统提示词和工具说明。

### 3.3 LLM Adapter

定义统一的模型适配接口。第一版使用 `MockProvider` 模拟模型返回，确保不依赖 API Key 就能测试完整流程。后续再增加 DeepSeek 或其他模型 Provider。

### 3.4 Application / Demo

负责创建 Runtime、安装必要模块、注册演示工具、创建 Agent 并启动任务。Demo 只用于验证，不应成为 Core 的依赖。

---

## 4. 建议项目目录

采用 npm Workspaces 管理一个 Git 仓库中的多个 package。初期保持 package 数量少，避免为了模块化而过度拆分。

```text
crawler-agent/
├── apps/
│   └── demo/
│       └── src/
│           └── index.ts
│
├── packages/
│   ├── runtime/
│   │   └── src/
│   │       ├── context.ts
│   │       ├── plugin.ts
│   │       ├── events.ts
│   │       └── index.ts
│   │
│   ├── core/
│   │   └── src/
│   │       ├── session/
│   │       │   ├── types.ts
│   │       │   ├── session.ts
│   │       │   └── index.ts
│   │       ├── tools/
│   │       │   ├── types.ts
│   │       │   ├── registry.ts
│   │       │   ├── executor.ts
│   │       │   └── index.ts
│   │       ├── agent/
│   │       │   ├── types.ts
│   │       │   ├── agent.ts
│   │       │   └── index.ts
│   │       ├── agent-loop/
│   │       │   ├── loop.ts
│   │       │   └── index.ts
│   │       ├── system-prompt/
│   │       │   └── builder.ts
│   │       └── index.ts
│   │
│   ├── llm/
│   │   └── src/
│   │       ├── types.ts
│   │       ├── mock-provider.ts
│   │       └── index.ts
│   │
│   └── shared/
│       └── src/
│           └── index.ts
│
├── docs/
│   ├── dsh-analysis.md
│   ├── architecture.md
│   ├── core-design.md
│   ├── development-log.md
│   └── roadmap.md
│
├── tests/
├── .env.example
├── .gitignore
├── package.json
├── package-lock.json
├── tsconfig.json
└── README.md
```

> 目录是建议基线，不要求在第一天创建所有空文件。应随着模块实现逐步建立。若源码分析发现 DSH 的真实边界与此不同，应先记录差异，再决定是否调整。

---

## 5. 核心模块职责

| 模块             | 职责                             | 不负责                |
| ---------------- | -------------------------------- | --------------------- |
| Runtime Context  | 注册和访问运行时服务             | Agent 决策            |
| Plugin           | 将模块能力装配进 Runtime         | 承担所有业务逻辑      |
| Event Dispatcher | 发布、订阅运行事件               | 保存完整会话历史      |
| Session          | 保存消息或事件记录、提供历史读取 | 调用工具或请求模型    |
| Tool             | 描述并执行单一能力               | 决定 Agent 的整体策略 |
| Tool Registry    | 注册、查找工具                   | 执行 Agent Loop       |
| LLM Provider     | 将统一请求转换为模型响应         | 管理工具实现          |
| Agent            | 组织一次 Agent 运行及配置        | 直接实现具体爬虫逻辑  |
| Agent Loop       | 推进模型响应与工具调用的循环     | 处理 CLI/Web 展示     |
| Application      | 组装服务并提供用例入口           | 复制 Core 内部逻辑    |

### 5.1 Message

消息是 Agent、Session 和 LLM 之间的基础数据结构。建议第一版至少支持：

- `system`
- `user`
- `assistant`
- `tool`

工具调用可以作为 Assistant 消息中的结构化字段，工具执行结果以 `tool` 消息记录。不要只把工具调用信息拼成普通文本。

### 5.2 Tool

工具应有稳定的名称、描述、输入定义和执行函数。工具执行结果应可被序列化，并能记录成功或失败。

工具执行必须设置合理的超时和错误边界。后续接入爬虫时，还需增加 URL 校验、请求大小限制、重定向限制和私有网络访问防护，避免形成 SSRF 风险。

### 5.3 Session

第一版使用内存存储即可。Session 应能追加事件/消息并按顺序读取历史。持久化接口可以后续抽象，不必现在接入数据库。

### 5.4 Event

第一版实现最简单的事件订阅与发布即可。建议先定义少量稳定事件：

- `agent.started`
- `agent.step`
- `tool.called`
- `tool.completed`
- `tool.failed`
- `agent.completed`
- `agent.failed`

事件用于日志、调试和未来 UI 实时展示。不要让 UI 依赖内部对象引用或私有状态。

---

## 6. 最小 Agent Loop

### 6.1 执行流程

```mermaid
flowchart TD
    A[接收用户任务] --> B[创建或加载 Session]
    B --> C[追加 User Message]
    C --> D[调用 LLM Provider]
    D --> E{模型响应类型}
    E -->|Tool Call| F[Tool Registry 查找工具]
    F --> G[执行工具]
    G --> H[追加 Tool Result]
    H --> I{是否超过轮次限制}
    I -->|否| D
    I -->|是| J[以错误或受限状态结束]
    E -->|Final Answer| K[追加 Assistant Message]
    K --> L[返回结果]
```

### 6.2 必须具备的保护措施

- 最大循环轮数 `maxSteps`，防止无限循环。
- 工具不存在时返回明确错误。
- 工具执行失败时记录错误并按策略返回模型或终止。
- 模型请求失败时结束本次运行并保留可诊断信息。
- 每次工具调用都记录名称、参数摘要、执行结果和耗时。
- 不把 API Key、Cookie、Authorization Header 等敏感信息写入日志。
- 对工具参数进行运行时校验，不能只依赖 TypeScript 类型。

### 6.3 Mock 执行示例

第一版不接真实 LLM。Mock Provider 按预设脚本返回：

1. 第一轮：请求调用 `echo` 工具。
2. Tool Executor：执行 `echo`，返回 `Hello from Mini Harness`。
3. 第二轮：Mock Provider 根据工具结果返回最终回答。
4. Agent Loop：识别最终回答并结束。

预期输出：

```text
User: 请调用 echo 工具。
Tool: echo
Tool Result: Hello from Mini Harness
Assistant: Hello from Mini Harness
Status: completed
```

这个测试用于证明消息、工具、Session 和循环之间的数据流正确，不代表第一版已经具备自主规划能力。

---

## 7. 技术选型与工程规范

| 项目            | 第一阶段选择                              |
| --------------- | ----------------------------------------- |
| Runtime         | Node.js LTS                               |
| Language        | TypeScript                                |
| Module          | ESM                                       |
| Package Manager | npm                                       |
| Monorepo        | npm Workspaces                            |
| 开发执行        | `tsx`                                     |
| 测试            | Vitest                                    |
| HTTP            | 暂用 Node.js 内置 `fetch`，爬虫阶段再接入 |
| HTML 解析       | 后续按需引入 Cheerio                      |
| LLM             | Mock Provider 起步                        |
| UI              | 暂不开发                                  |
| 文档            | Markdown                                  |
| 版本管理        | Git + GitHub                              |

工程约定：

- 文件名使用 `kebab-case`。
- 类型和类使用 `PascalCase`。
- 变量与函数使用 `camelCase`。
- 使用严格 TypeScript 配置，避免滥用 `any`。
- package 之间通过公开入口导入，不随意引用其他 package 的内部文件。
- 统一格式化、Lint 和测试命令。
- `.env`、密钥、日志、缓存、构建产物和运行数据不提交到 Git。
- 每完成一个模块，至少补充一个对应测试和文档记录。

---

## 8. 开发阶段与验收标准

### 阶段 0：源码调研与环境准备

工作：

- 阅读 DSH 官方 README、架构文档和 Core 相关文档。
- 对照源码确认实际 package、服务、事件和执行流程。
- 在 `docs/dsh-analysis.md` 中记录上游事实、简化决策和待确认问题。
- 准备 Ubuntu、Node.js、npm、Git 和 VS Code Remote SSH 环境。

验收：

- 能说明 DSH 主要模块及其关系。
- 能区分 DSH 原有设计与本项目的简化设计。
- 工程环境可以运行 TypeScript 项目。

### 阶段 1：Mini Runtime

实现：

- Context 服务注册与获取。
- Plugin 基础接口及安装机制。
- Event Dispatcher 基础发布/订阅。

验收：

- 能安装一个示例插件。
- 插件注册的服务能从 Context 获取。
- 事件订阅者能收到事件。

### 阶段 2：Session 与 Message

实现：

- Message 类型。
- Session 创建。
- 消息/事件追加。
- 历史读取。

验收：

- 能按顺序保存并读取一轮对话和工具调用记录。

### 阶段 3：Tools

实现：

- Tool 类型。
- Tool Registry。
- 工具查找与执行。
- 参数校验和错误处理。

验收：

- 能注册并调用 `echo` 工具。
- 未注册工具和执行异常都有明确结果。

### 阶段 4：LLM Adapter

实现：

- 统一 Provider 接口。
- 统一请求和响应类型。
- Mock Provider。

验收：

- Mock Provider 能先返回 Tool Call，再返回 Final Answer。

### 阶段 5：Agent 与 Agent Loop

实现：

- Agent 创建和配置。
- Session 与 Provider 连接。
- Agent Loop。
- 最大步数和错误处理。
- 执行事件。

验收：

- 完整跑通“用户输入 → 模型响应 → 工具调用 → 工具结果 → 最终回答”。
- 有自动化测试覆盖正常流程、工具错误、模型错误和循环上限。

### 阶段 6：整理与发布

实现：

- README 和架构文档。
- 测试、构建和类型检查脚本。
- GitHub 仓库整理。
- 版本与变更记录。

验收：

- 新环境按 README 能安装、测试和运行 Demo。
- 没有提交密钥或本地运行数据。

---

## 9. 后续爬虫 Agent 与 UI 的扩展方向

Mini Harness Core 验收后，再增加独立模块，不把爬虫逻辑塞进 Core。

```text
packages/
├── runtime/
├── core/
├── llm/
├── shared/
├── crawler-tools/       # Fetch、Parse、Extract
├── crawler-agent/       # 爬虫任务策略与流程
└── storage/             # 结果持久化适配器

apps/
├── demo/
├── cli/
└── web/                 # 后续 Web UI
```

未来 Web UI 建议通过 Application/API 层访问 Agent：

```text
Web UI
  |
  v
Backend API
  |
  v
Application Service
  |
  v
Agent / Harness Core
```

UI 可通过 SSE 或 WebSocket 接收任务状态和执行事件。UI 不应直接访问 Agent Loop、Tool Registry 的内部实现。

---

## 10. 课程协作与代码交付约定

后续每次开发按以下节奏进行：

1. **先解释目标**：说明本节实现哪个模块、解决什么问题。
2. **先看设计**：确认职责、接口、依赖关系和验收标准。
3. **再动手编码**：一次推进一个小模块，避免一次生成整个项目。
4. **逐步运行**：每个关键步骤给出终端命令和预期输出。
5. **解释关键代码**：重点说明类型、异步流程、依赖方向和设计取舍。
6. **补充测试**：至少验证主要成功路径和关键失败路径。
7. **更新 Markdown**：将确定的架构和实现状态写入文档。
8. **提交 Git**：使用清晰的 Conventional Commits 风格提交信息。

建议提交信息：

```text
chore: initialize workspace
docs: add dsh architecture analysis
feat(runtime): add service context
feat(runtime): add plugin installation
feat(core): add in-memory session
feat(core): add tool registry
feat(llm): add mock provider
feat(core): implement agent loop
test(core): cover tool execution flow
```

### 变更原则

- 不因单个功能需求随意改变模块边界。
- 如果需要调整架构，先说明现有设计的问题、替代方案和迁移影响。
- 不假设上游 DSH 的实现细节；涉及 DSH 的结论应附官方文档或源码路径。
- 不为未来可能出现的需求提前实现复杂抽象。
- 任何新增依赖都应说明必要性。
- 保持每个阶段都能独立运行和测试。

---

## 11. 当前下一步

当前只启动**阶段 0：DSH 源码调研与开发环境确认**，暂不开始编写完整 Core。

建议先完成：

1. 核对 DSH 官方仓库的目录结构和 Core 相关源码。
2. 建立 `docs/dsh-analysis.md`，列出上游模块、职责、依赖和可简化部分。
3. 确认 Ubuntu 上 Node.js LTS、npm 和 Git 可用。
4. 初始化 npm Workspaces 和 TypeScript 最小工程。
5. 通过一个空白 Demo 验证开发、构建和测试链路。

**第一阶段最终目标：交付一个结构清晰、可测试、可扩展的 Mini Harness Core，而不是一个功能堆叠的爬虫应用。**
