# 阶段 B：Agent Core 可靠性强化

> 日期：2026-12-03

## 目标

让 Agent Loop 在异常输入、模型失败、工具失败和事件失败时行为可预期，并增强 Run Record 与事件错误隔离。

## 完成内容

- Agent Loop 增加 Provider 非法响应运行时校验：
  - `final.content` 非字符串、`tool-calls.toolCalls` 非数组、未知响应类型均返回 `failed`。
- 新增 System Prompt 真源测试：Session 已有 system message 时不重复写入。
- `ToolPropertySchema` 增加递归 `object` 参数校验，支持嵌套 `properties`、`required` 和 `additionalProperties`。
- `RunRecord` 增加 `answer`、`toolCalls`、`events`，记录工具调用结果、耗时、失败原因和事件序列。
- `EventDispatcher` 增加 `onHandlerError`，单个 handler 异常不影响其他 handler；默认错误记录到 `console.error`。
- `Context` 移除字符串服务键，只保留 `ServiceToken<T>`。

### 小优化补丁

- Run Record 的 `events` 改为写入 Session 前生成快照，避免后续事件修改已保存的运行记录。
- 新增 `DEFAULT_SYSTEM_PROMPT`，Agent Loop 与 Mini Harness 共用同一默认 System Prompt。

## 验收结果

| 命令                           | 结果                                         |
| ------------------------------ | -------------------------------------------- |
| `npm run format:check`         | 通过                                         |
| `npm run typecheck`            | 通过                                         |
| `npm test`                     | 通过，10 个测试文件，62 个测试               |
| `npm run build`                | 通过                                         |
| `node apps/demo/dist/index.js` | 通过，离线输出固定结果且 `status: completed` |
| `npm run verify:clean`         | 通过                                         |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux
- 提交：`3829022bc1e86c3805f93e4b211c6c5a637b9857`

## 工作区状态

截至本记录，阶段 B 改动尚未提交。按项目约束，未在用户明确确认前执行 Git 提交或 push。

## 后续补强登记

| 优化项                                        | 建议阶段        | 说明                                              |
| --------------------------------------------- | --------------- | ------------------------------------------------- |
| Agent Loop 响应校验细化                       | 阶段 B 收尾补丁 | 逐个校验 tool call 的 `id`、`name`、`arguments`。 |
| Context 生命周期错误隔离                      | 阶段 B 收尾补丁 | `rollback` / `dispose` 错误不中断后续清理。       |
| ToolExecutor 默认 `additionalProperties` 策略 | 阶段 B 收尾补丁 | 统一 unknown 字段处理。                           |
| DeepSeek 非法 tool_calls 参数处理             | 阶段 B 收尾补丁 | 对坏参数返回结构化错误或跳过。                    |
| Mini Harness session id 唯一性                | 阶段 F          | 改用 `crypto.randomUUID()`。                      |
| Run / Session 标识与时间戳                    | 阶段 F / H      | 增加 `runId`、`startedAt`、`completedAt`。        |
| ToolExecutor 超时可控与取消                   | 阶段 G          | 暴露 timeout，接入 `AbortSignal`。                |
| Provider / Agent 取消透传                     | 阶段 G          | Agent Loop 与 Provider 透传 `AbortSignal`。       |
| Agent Loop 事件补全                           | 阶段 H          | 达到 `maxSteps` 时发出 `max-steps-reached` 事件。 |

## 下一步

进入 `docs/development-guide.md` 的阶段 C：WebSearch 多后端融合。
