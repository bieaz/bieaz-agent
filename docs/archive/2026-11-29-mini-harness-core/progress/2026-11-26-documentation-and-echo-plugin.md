# 阶段记录：文档收尾与最小 Echo 插件

日期：2026-11-26  
状态：已完成，未提交 Git

## 目标

1. 补阶段 6 的基础文档收尾。
2. 用一个最小的独立 Echo 插件，固定后续工具插件的标准开发方式。
3. 重新检查 Markdown 中偏离未来方向的表达：教师要求是最低基线，不是项目终点；TUI 冻结，不继续增强。

## 变更

1. 新增 `CHANGELOG.md`。
   - 记录 Unreleased 变更、已知限制和后续方向。
   - 明确教师要求仅是最低实现。
2. 更新 `README.md`。
   - 标注 TUI 是教师要求的最低实现，后续冻结。
   - 增加阶段状态和文档使用规则。
   - 更新目录，加入 `packages/tools-echo/`。
3. 新增 `packages/tools-echo/`。
   - `echoPreset()` 通过 `context.require<ToolRegistry>('toolRegistry')` 获取标准服务。
   - 注册最小 `echo` 工具。
   - 无外部副作用、无新运行时依赖。
4. 更新 `docs/architecture.md`。
   - 加入 Echo 插件的定位。
   - 说明它是最小插件开发规范示例。
   - 更新阶段对应关系。
5. 更新 `docs/development-constraints.md`。
   - 明确教师要求是最低基线。
   - 明确 TUI 冻结。
   - 明确 `docs/stages/*.md` 不提前改写为完成状态，真实进度以 `docs/progress/` 和 `CHANGELOG.md` 为准。

## 边界

- 没有增强 TUI。
- 没有实现爬虫工具。
- 没有修改 Agent Loop。
- 没有把 Echo 放进 Core；它保持独立插件包。
- 没有提交 Git。

## 验收

- `npm run check` 通过。
- Echo 插件测试覆盖：
  - 正常注册和执行；
  - 空输入的结构化错误。

## 下一步建议

下一阶段只选择一个小目标：

1. 设计 Crawler Tools 的最小接口边界，不实现网络请求；
2. 或先做阶段 6 的剩余文档整理，例如发布检查清单。
