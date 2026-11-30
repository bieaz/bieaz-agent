# 开发记录

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。

## 2026-11-16：阶段 0 基线

### 环境

| 项目               | 已验证值                                 |
| ------------------ | ---------------------------------------- |
| 操作系统           | Ubuntu 25.10，Linux 6.17，x86_64         |
| Node.js            | v22.23.4                                 |
| npm                | 10.9.9                                   |
| Git                | 2.51.0                                   |
| TypeScript         | 7.0.2                                    |
| VS Code Remote SSH | SSH 会话存在；VS Code 客户端版本 1.146.0 |

### 上游基线

- 官方仓库：`https://github.com/deepseek-ai/deepseek-harness`
- 核对 commit：`39163dd30f703a79079e2d2446545cff3c453738`
- 分析结论：[DSH 架构分析与项目基线](dsh-analysis.md)

### 工程链路

当前最小工程包含：

```text
apps/demo       应用入口，验证 workspace 导入和 ESM 运行
packages/shared 阶段 0 的无状态示例逻辑与单元测试
```

没有提前创建 Runtime、Session、Tools、LLM 或 Agent Loop 的空实现。后续模块应在对应阶段具备职责、
接口和测试后再加入。

使用以下命令验证整条链路：

```sh
npm install
npm run format:check
npm run typecheck
npm test
npm run build
npm run dev
npm start
```

验收时应满足：

- 格式检查通过。
- 两个 Workspace 均可通过严格 TypeScript 检查。
- 测试执行实际函数并断言成功与失败路径。
- `shared` 先构建，`demo` 能从包公开入口导入并构建。
- 开发模式和生产构建产物均输出阶段 0 就绪信息。

## 2026-11-26：最小 Harness 闭环

### 实现

- 新增 `@crawler-agent/runtime`：Context、Plugin、EventDispatcher。
- 新增 `@crawler-agent/core`：Session、Message、ToolRegistry、ToolExecutor、Agent Loop。
- 新增 `@crawler-agent/llm`：MockProvider 与 DeepSeekProvider。
- 新增 `@crawler-agent/tools-websearch`：DuckDuckGo / Tavily 客户端、工具定义和 Preset Plugin。
- 新增 `@crawler-agent/tui-core` 与 `@crawler-agent/tui`：组装 WebSearch preset 并提供终端交互。
- 新增 `.env.example`，支持可选 DeepSeek 和 Tavily Key；无 Key 时使用 MockProvider 和 DuckDuckGo。
- 根 `dev`、`start`、`build`、`typecheck` 改为跨 workspace 使用。

### Preset 原理落实

参考 DSH 中“插件向 Context 贡献服务，而不是由应用直接拼接内部对象”的思想，本项目使用
`definePlugin(name, install)` 实现 `websearch` preset：preset 在安装时获取或创建 `toolRegistry`
服务，并把 `websearch` ToolDefinition 注册进去。TUI/Demo 只组装 Provider、Search Client 和
preset，不直接操作 Agent Loop 内部。

### 验证

```sh
npm run format:check
npm run typecheck
npm test
npm run build
```

当前测试覆盖 Runtime 装配、Agent Loop 正常与失败路径、Mock/DeepSeek 协议、WebSearch 客户端与
工具校验，以及 TUI Harness 的 WebSearch preset 装配。

## 2026-11-26：Harness Context 重构

### 目的

修正 TUI Harness 手工拼装 Context 的偏差，并把具体 WebSearch 能力从 Harness 选项中解耦。

### 变更

- `createMiniHarness()` 使用 `createContext(events)`。
- Harness 拥有 `toolRegistry` 并通过 Context 注册该服务。
- `MiniHarnessOptions.webSearch` 改为 `plugins?: readonly Plugin[]`。
- TUI 和 Demo 显式安装 `webSearchPreset()`。
- 新增 `docs/architecture.md` 说明当前架构与阶段文档对应关系。
- 新增 `docs/development-constraints.md` 记录跨会话阶段性开发约束。
- 新增 `docs/progress/2026-11-26-harness-context-refactor.md` 阶段记录。

### 验证

`npm run check` 通过。未执行 Git 提交。

## 2026-11-26：文档收尾与最小 Echo 插件

### 目的

把教师要求定位为最低实现基线，避免文档把 TUI 或 WebSearch 描述成未来完成形态；同时用一个最小
独立插件固定后续工具插件的开发规范。

### 变更

- 新增 `CHANGELOG.md`。
- 新增 `packages/tools-echo/`，提供 `echoPreset()` 和最小 `echo` 工具。
- 更新 README、架构文档和长期开发约束。
- 新增本阶段进度记录 `docs/progress/2026-11-26-documentation-and-echo-plugin.md`。

### 方向调整

- TUI 保持教师要求的最低实现，冻结，不再增强。
- 教师要求只是最低基线，后续可以扩展功能，但必须保持插件化边界。
- `docs/stages/*.md` 不提前改写为完成状态；真实进度记录在 `docs/progress/` 和 `CHANGELOG.md`。

### 验证

`npm run check` 通过。未执行 Git 提交。
