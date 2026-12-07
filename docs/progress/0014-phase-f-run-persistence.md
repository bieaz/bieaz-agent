# 阶段 F：Session / Run 持久化

> 日期：2026-12-07
> 状态：已完成
> 交付形态：单一阶段，不拆分 F1 / F2

## 目标

把每次已完成的 Agent 运行保存为可审计的 JSONL Session 日志、JSONL 事件日志和 JSON 最终结果，
并提供经过完整性校验的加载、Session 恢复和审计回放能力。存储通过 Runtime Plugin 接入，不把
文件系统或具体存储实现写入 Core。

## 完成内容

- Core 的运行记录增加 `runId`、`sessionId`、`startedAt`、`completedAt`、连续 `seq` 和
  `at` 时间戳；Agent 事件 payload 增加 `runId`。
- 新增 `restoreSession(id, records)`，校验记录连续序号、克隆记录并恢复可继续追加的 Session。
- `MiniHarness` 使用 `crypto.randomUUID()` 生成独立的 run / session ID；未安装 run-store 时
  保持纯内存行为。
- 新增私有 workspace `@crawler-agent/run-store`，固定存储布局为：

```text
runs/<run-id>/session.jsonl
runs/<run-id>/events.jsonl
runs/<run-id>/result.json
```

- `createJsonlRunStore({ rootDir })` 的 `rootDir` 是运行记录根目录，实现 `beginRun()`、
  `commit()`、`loadRun()` 和 `replayRun()`。
- 写入使用临时文件后重命名；已存在的运行目录拒绝覆盖，写入失败会清理未完成的文件；`commit()` 还要求 writer Session 最后一条记录与待提交结果完全一致。
- 加载时校验 JSONL 形状、连续事件序号、run/session 身份、事件快照和最终答案一致性。
- `replayRun(runId, { onEvent })` 只按持久化顺序发送事件，不重新调用 Provider、ToolExecutor
  或具体工具。
- 通过 `runStoreToken` 和 `runStorePreset({ store })` 接入 Runtime Context；`tui-core` 仅在
  安装该插件时自动提交运行。
- TUI 默认把 `runs/` 作为运行记录根目录，每次完成运行输出 `run: <runId>`；`.gitignore`
  忽略运行目录。
- 加载时区分“运行目录不存在”和“运行目录存在但缺少文件”；后者返回 `invalid-record`。
- 加载时严格校验 Message、RunRecord、事件、Tool Call、最终结果和记录形状。
- 更新 README、架构说明、当前状态、开发指南和本阶段进度记录。

## 明确非目标

- 不实现运行中崩溃恢复、暂停后续跑、跨进程任务队列或多进程锁。
- 不实现 SQLite、数据库 schema、云端存储或远程 API。
- 不重新执行 Provider 或工具来“重建”运行；回放只消费已保存事件。
- 不把 run-store 发布到 npm；该 workspace 保持 `private: true`。
- 不改变 TUI 的工具集合或既有 WebSearch / WebFetch / Crawler 行为。

## 关键决策

- Ruling: 只持久化已完成的运行 — 阶段 F 的核心验收是保存、恢复和审计回放，运行中恢复需要
  与阶段 G 的取消、任务状态和资源控制一起设计 — 若提前实现运行中恢复，容易产生半完成目录和
  不一致的 Session。
- Ruling: 回放不重新调用工具 — 审计回放必须可重复且无外部副作用 — 若调用方需要重新执行任务，
  应显式发起新的 run，而不是把 replay 当作 retry。
- Ruling: 已存在的 run 目录一律拒绝覆盖 — 运行目录是审计记录，不应被后续写入静默篡改 —
  调用方必须使用新的 run ID。
- Ruling: 未安装 run-store 插件时 MiniHarness 不产生文件系统副作用 — 保持 Core/Harness
  可测试的最小边界 — 需要持久化的应用必须显式组合 `runStorePreset`。
- Ruling: run-store 留在 `packages/run-store` 并保持私有 — 当前接口仍是内部应用集成能力，
  尚未形成稳定公开发布契约 — 后续若公开 API，需要单独设计版本和兼容策略。

## 验证结果

| 命令                                                                                                   | 结果                                       |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `npx vitest run packages/core/test/session.test.ts packages/core/test/agent-loop.test.ts`              | 通过，13 个测试                            |
| `npx vitest run packages/run-store/test`                                                               | 通过，10 个测试                            |
| `npx vitest run packages/tui-core/test/harness.test.ts packages/tui-core/test/run-persistence.test.ts` | 通过，4 个测试                             |
| `npx vitest run apps/tui/test/harness.test.ts`                                                         | 通过，3 个测试                             |
| `npm test`                                                                                             | 通过，24 个测试文件、211 个测试            |
| `npm run check`                                                                                        | 通过：格式检查、类型检查、211 个测试和构建 |
| `node apps/demo/dist/index.js`                                                                         | 通过，离线路径输出 `status: completed`     |
| `npm run dev`（stdin 输入 `:quit`）                                                                    | 通过，列出五个工具并正常退出               |
| `git diff --check`                                                                                     | 通过，无空白错误                           |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux
- 当前工作区：阶段 F 改动尚未 commit、push 或创建 PR。

## 后续补充

阶段 E 的实施计划已同步翻译为中文：
`docs/superpowers/plans/2026-12-06-phase-e-crawler-agent.md`。该修改只涉及计划文档，不改变
阶段 E 的已实现行为。

## 下一步

按 `docs/development-guide.md` 进入阶段 G：LLM 与任务执行鲁棒性。阶段 F 不自动 commit、
push 或创建 PR；只有用户明确要求时才执行 Git 提交。
