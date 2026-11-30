# 阶段验收日志 0006：Agent 与 Agent Loop 特化

> 日期：2026-11-29  
> 位置：`docs/progress/`  
> 状态：阶段 5 收官。  
> 本文件在对应 Git 提交后不再修改。后续扩展以编号递增日志为准。

## 1. 本阶段定位

本阶段只处理 `docs/stages/05-agent-and-agent-loop.md` 中尚未满足的模型错误路径测试，
不实现真实爬虫、多 Agent、持久化、重试、取消或 UI。

进入本阶段前的既有事实：

- Agent Loop 已支持完整最小闭环；
- 已覆盖正常流程、未知工具错误和 `maxSteps`；
- Provider 抛出异常会被 Agent Loop 捕获并转为 `failed` 状态；
- 但该模型错误路径缺少自动化测试，阶段 5 验收标准未完整固化。

## 2. 变更

新增 Provider `request throws` 测试：

- Agent Loop 不抛出进程级异常；
- 返回结构化结果：

```text
status: failed
steps: 1
answer: ""
toolCalls: []
error: "model request failed"
```

同时断言：

1. Session 历史保留：

```text
system -> user
```

2. Session 只追加一次 run record；
3. run record 保存 `failed` 状态和错误信息；
4. `agent.failed` 事件发布正确 payload。

该测试使用真实 Agent Loop、真实内存 Session 和真实事件 Dispatcher，只在 Provider 层
使用测试桩。

## 3. 边界

本阶段没有做：

- 模型重试策略；
- 统一 LLM 错误分类；
- AbortSignal / 请求取消；
- 多 Agent 或子 Agent；
- 真实爬虫任务；
- Session 持久化；
- 插件热加载；
- Web UI 或 CLI 产品化；
- TUI 增强。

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

阶段 5 判断：完成收官。

## 5. 保留不足

以下不足不阻塞阶段 5 收官，留待后续独立小阶段：

1. 模型错误没有结构化分类；
2. 无重试策略；
3. 无 AbortSignal / 请求取消；
4. 多工具调用当前串行执行，并发策略后续再明确；
5. 工具失败没有分类处理策略；
6. 无多 Agent、子 Agent 或任务委派；
7. Agent Loop 尚无输入 inbox、turn / step 完整模型；
8. Session 仍为内存实现，尚无持久化与恢复。

## 6. 下一步建议

只选择一个小阶段：

1. 补充 `docs/release-checklist.md`，收尾阶段 6；
2. 设计 Crawler Tools 最小接口边界，但不实现网络请求；
3. 评估统一 LLM 错误分类，为后续重试和取消打基础。
