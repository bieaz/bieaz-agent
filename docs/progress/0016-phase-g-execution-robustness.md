# 阶段 G：LLM 与任务执行鲁棒性

> 日期：2026-12-07
> 状态：进行中
> 计划：
> [`docs/superpowers/plans/2026-12-07-phase-g-execution-robustness.md`](../superpowers/plans/2026-12-07-phase-g-execution-robustness.md)

本文件是阶段 G 共用的进度日志。G1 至 G5 均在本文件中记录：

- 开始前确认的决策；
- 实际完成内容；
- 未包含内容；
- 测试与验证结果；
- 遗留风险；
- 下一步。

## 进度总览

| 分步 | 名称                                               | 状态   |
| ---- | -------------------------------------------------- | ------ |
| G1   | Run 取消、超时与 `cancelled` 终态                  | 决策中 |
| G2   | 错误分类与 Provider 请求级重试                     | 未开始 |
| G3   | Task 状态模型与任务级重试                          | 未开始 |
| G4   | TaskScheduler、队列、stop/resume、检查点与资源限制 | 未开始 |
| G5   | 流式输出、token、cost 与运行指标                   | 未开始 |

## G1：决策记录

状态：待确认

待确认：

1. `cancelled` 是否携带固定的 `cancelReason`；
2. Provider 和 ToolExecutor 的取消/超时参数采用何种接口；
3. Run 级超时与 Provider 单次请求超时如何区分；
4. 正在执行的工具被取消时如何记录；
5. Harness 和 TUI 在 G1 暴露到什么程度。

## G2：决策记录

状态：未开始

## G3：决策记录

状态：未开始

## G4：决策记录

状态：未开始

## G5：决策记录

状态：未开始

## 验证记录

阶段 G 尚未开始生产代码修改。
