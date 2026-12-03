# 阶段 B：Agent Core 可靠性强化（设计文档）

日期：2026-12-03
状态：待确认

## 意图与原因

阶段 B 的目标是让 Agent Loop 在异常输入、模型失败、工具失败和事件失败时行为可预期。
当前最小闭环已经能跑通，但 Run Record 信息不足、事件观察者错误会中断任务、参数校验缺
`object` 类型、Context 仍保留字符串服务键。补齐这些后，Agent Core 才适合继续进入搜索、
抓取和持久化阶段。

## 目标

1. 补齐 Provider 异常路径：
   - 网络失败 / 非法响应 / `request()` 抛错；
   - Agent 始终返回结构化 `failed`。
2. 明确 System Prompt 是 Session 历史真源，并补齐测试。
3. 补齐 JSON Schema 校验：
   - 类型、`required`、`object`、unknown 字段、string / number / boolean / enum。
4. 增强 Run Record：
   - 记录工具调用、工具结果、失败原因和事件序列。
5. 事件错误隔离：
   - 单个 handler 抛错不影响其他 handler；
   - 错误通过 `onHandlerError` 记录或聚合。
6. 移除字符串服务键，只保留 `ServiceToken<T>`。

## 非目标

- 不实现阶段 C 的多后端搜索融合；
- 不实现阶段 D 的 WebFetch / Crawler Tools；
- 不实现阶段 F 的磁盘持久化（本阶段只增强内存 Run Record）；
- 不实现阶段 G 的 LLM 重试、超时取消、任务队列；
- 不修改 TUI 的最小形态；
- 不引入新依赖。

## 约束

- Core 不依赖具体搜索服务、模型、UI 或存储实现；
- 新能力不绕过 Core 边界；
- 用户没有明确要求时不执行 `git commit` 或 `push`；
- 每个阶段完成前执行 `npm run check`，并记录结果。

## 方案选择

### 方案 A：只按阶段 B 清单最小补齐

- 优点：改动最少；
- 缺点：Run Record 和事件隔离只做表面覆盖，后续阶段还要返工。

### 方案 B：阶段 B 清单 + 聚焦增强（已选）

- Run Record 扩展为可回放的事件序列；
- EventDispatcher 增加 `onHandlerError`；
- ToolPropertySchema 增加递归 `object`；
- Context 移除字符串服务键；
- Agent Loop 增加非法响应运行时防御。

- 优点：完整覆盖 B 的验收，同时为阶段 F 持久化留下清晰数据结构；
- 缺点：改动面比方案 A 稍大，但仍严格限制在 Agent Core。

## 实施内容

### 1. Provider 异常路径

- `AgentLoop` 在 `provider.request()` 返回后做运行时响应校验：
  - 响应必须是 `final` 或 `tool-calls`；
  - `final.content` 必须是字符串；
  - `tool-calls.toolCalls` 必须是数组且每项有 `id/name/arguments`。
- 非法响应抛出结构化错误，由现有 `catch` 转为 `failed`。
- 测试覆盖：Provider 抛错、非法响应、网络失败（Provider 层）。

### 2. System Prompt 真源

- 保持当前行为：Agent Loop 写入 system 前检查 Session 是否已有 system message。
- 新增测试：已有 system message 时不重复写入；实际使用的 system prompt 与 Session 历史一致。

### 3. JSON Schema 校验

- `ToolPropertySchema` 增加递归 `object` 类型：
  - `properties`
  - `required`
  - `additionalProperties`
  - 嵌套校验。
- `ToolExecutor.validateProperty` 增加 `object` 分支。

### 4. Run Record 增强

- 新增：
  ```ts
  interface RecordedToolCall {
    readonly call: ToolCall
    readonly result: ToolResult
    readonly durationMs: number
  }
  interface RunEventRecord {
    readonly type: string
    readonly payload: unknown
  }
  ```
- `RunRecord` 增加：
  ```ts
  readonly answer?: string
  readonly toolCalls?: readonly RecordedToolCall[]
  readonly events?: readonly RunEventRecord[]
  ```
- Agent Loop 在运行过程中收集：
  - 每个工具调用的完整结果；
  - 每个 `AgentEvent` 的事件序列。
- `AgentRunResult` 继续暴露 `answer` 和 `toolCalls`，但 `toolCalls` 改为记录型。

### 5. 事件错误隔离

- `createEventDispatcher` 增加可选配置：
  ```ts
  interface EventDispatcherOptions {
    readonly onHandlerError?: (error: unknown, context: { type: string; event: unknown }) => void
  }
  ```
- `emit` 逐个执行 handler：
  - 单个 handler 抛错时捕获；
  - 调用 `onHandlerError`；
  - 继续执行剩余 handler；
  - 默认未配置时记录到 `console.error`，但不让 Agent 任务失败。

### 6. 移除字符串服务键

- `Context.set/get/require/has` 只接受 `ServiceToken<T>` / `ServiceToken<unknown>`。
- 内部 `keyOf` 只处理 token。
- 更新相关类型，不保留字符串重载。

## 验收

```sh
npm run format:check
npm run typecheck
npm test
npm run build
node apps/demo/dist/index.js
npm run check
```

预期：

- 所有新增失败路径测试通过；
- Run Record 包含工具结果和事件序列；
- handler 抛错不影响其他 handler；
- `npm run check` 通过；
- `node apps/demo/dist/index.js` 默认离线输出 `status: completed`。

## 阶段记录

完成后新增 `docs/progress/0009-phase-b-agent-core-reliability.md`，记录改动、测试数、验证结果和下一步。
