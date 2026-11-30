# 阶段验收日志 0003：Session 与 Message 特化

> 日期：2026-11-27  
> 位置：`docs/progress/`  
> 状态：阶段 2 收官。  
> 本文件在对应 Git 提交后不再修改。后续扩展以编号递增日志为准。

## 1. 本阶段定位

本阶段只处理 `docs/stages/02-session-and-message.md` 的核心缺口，不引入持久化、事件源、
会话恢复、Agent 策略或 UI 能力。

进入本阶段前的既有事实：

- Session / Message、结构化 `toolCalls`、Tool Message 和内存 Session 已经存在；
- Agent Loop 能通过 `session.messages()` 取得上下文；
- Session 没有独立测试，行为只被 Agent Loop 间接覆盖；
- System Prompt 只作为 Provider 请求参数传入，没有写入 Session 历史；
- `messages()` / `records()` 之前依赖数组拷贝实现，但没有独立测试固化该行为；
  本阶段用测试防止后续实现回退为暴露内部数组。

## 2. 变更

### 2.1 新增 Session 级测试

新增 `packages/core/test/session.test.ts`：

- 验证 `system` / `user` / `assistant` / `tool` 消息按追加顺序保存和读取；
- 验证 Assistant 消息中的结构化 `toolCalls` 原样保留；
- 验证 Tool Message 通过 `toolCallId` 保存工具结果；
- 验证 run record 与消息共同保持记录顺序；
- 验证 `messages()` / `records()` 返回快照，后续追加不会影响旧返回值。

### 2.2 Agent Loop 写入 System Message

Agent Loop 现在会在没有系统消息时，把实际使用的 `systemPrompt` 写入 Session：

- 默认值仍为 `You are a helpful agent.`；
- 显式配置时保存配置值；
- Provider 请求中的 `systemPrompt` 与 Session 历史保持一致；
- 已含系统消息的 Session 不再额外插入第二条系统消息。

Agent Loop 测试同步断言完整历史：

```text
system -> user -> assistant(toolCalls) -> tool -> assistant(final)
```

并断言 run record 顺序。

### 2.3 Provider 不重复注入 System Prompt

`DeepSeekProvider` 现在检查 `request.messages`：

- 若已有 `system` 消息，直接使用 Session 历史；
- 若没有，再在请求体前缀中注入 `systemPrompt`。

新增测试验证 Session 历史中的系统消息不会被第二次注入，避免 Provider
与 Agent Loop 各自维护一份系统提示真源。

### 2.4 测试覆盖

- 测试文件总数：7；
- 测试用例总数：26；
- 其中 Session 独立用例：2，DeepSeek System Prompt 去重用例：1。

## 3. 边界

### 本阶段没有做

- 数据库、文件或其他持久化实现；
- 跨进程会话恢复；
- DSH 式完整事件源；
- 会话 fork / migrate / replay 协议；
- Agent Loop 策略变更；
- CLI/Web 展示处理；
- TUI 增强。

### 职责边界保持不变

- Session 只保存和读取任务历史；
- Agent Loop 只推进执行并写入上下文；
- Provider 只消费统一消息模型；
- Tool Message 只保存执行结果，不执行工具。

## 4. 验收

执行命令：

```sh
npm run format
npm run check
```

验收结果：

- format 通过；
- format:check 通过；
- typecheck 通过；
- test 通过；
- build 通过。

阶段 2 判断：完成收官。

## 5. 保留不足与后续边界

以下不足不阻塞阶段 2 收官，也不应在本阶段继续扩大范围：

1. Session 仍为内存实现；
2. 尚无持久化适配器和恢复协议；
3. run record 仍是最小结构，不是完整事件源；
4. 尚无会话 fork / migrate；
5. 时间戳依赖系统时钟，不适合作为强唯一标识。

其中持久化必须等消息模型和 run record 结构稳定后，再作为独立 Storage / Session
强化阶段处理。

## 6. 收官后文档同步

阶段 2 提交后复查发现两类文档滞后，并在对应文档中完成修正：

1. `docs/architecture.md` 阶段 2 已从“最小版完成”更新为“收官完成”，
   并注明 System Prompt 历史真源与本验收日志；
2. `CHANGELOG.md` 的 Development Direction 已更新：
   Session 历史真源不再是待办，后续优先项改为 Agent 失败路径和工具运行时参数校验。

同时，本日志此前存在两个 `## 6` 章节的编号错误。因该文件过早提交，本次按用户要求将
原计划新增的 `0004-documentation-sync.md` 整合回本文件，并修正章节编号。该修正是
提交后的一次显式日志修正，原因和范围记录于此。

## 7. 编辑器配置问题记录

本次开发中发现：直接打开 `node_modules/@crawler-agent/core/tsconfig.json` 时，
编辑器会报出两个问题：

1. `Cannot read file '.../node_modules/tsconfig.base.json'`；
2. 引用项目 `node_modules/@crawler-agent/runtime` 必须 `composite: true`。

原因：

- `packages/core/tsconfig.json` 与 `packages/runtime/tsconfig.json` 都通过
  `../../tsconfig.base.json` 继承根目录配置；
- npm workspace 里的 `node_modules/@crawler-agent/*` 是指向 `packages/*` 的符号链接；
- 从 `node_modules` 路径打开时，配置解析基路径落在 `node_modules/@crawler-agent/*`，
  两层 `../../` 变成 `node_modules/`，而不是仓库根目录；
- 因此被引用的 runtime 配置读不到继承的 `composite: true`。

当前处理：

- 已将根目录 `tsconfig.base.json` 拷贝到 `node_modules/tsconfig.base.json`；
- 该文件位于 `.gitignore` 覆盖的 `node_modules/` 中，不进入版本库；
- 仓库源码构建配置保持不变。

后续更清晰的做法：

- 编辑器应打开 `packages/core/tsconfig.json`，不要打开 `node_modules` 内的符号链接副本；
- 或在后续阶段引入编辑器推荐配置 / workspace tsconfig 路径说明。

## 8. 下一步建议

只选择一个小阶段：

1. 为 Provider `request throws` 补 Agent Loop 失败路径测试；
2. 增强最小 JSON Schema 工具参数校验；
3. 设计 Crawler Tools 最小接口边界，不实现网络请求；
4. 补 `docs/release-checklist.md`，收尾阶段 6。
