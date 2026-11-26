# Changelog

本项目遵循阶段性开发约束。`Unreleased` 记录当前未发布变更；每个阶段只有完成验收后才写入
对应阶段记录。

## Unreleased

### Added

- Runtime：最小 `Context` / `Plugin` / `EventDispatcher`。
- Core：内存 Session、结构化 Message、Tool Registry / Executor、单 Agent Agent Loop。
- LLM：MockProvider 和 DeepSeekProvider。
- Tools：WebSearch preset，支持 DuckDuckGo 与 Tavily 客户端。
- Tools：独立 Echo preset，作为最小插件开发规范示例。
- App：最小 readline TUI，满足教师要求的 WebSearch 回复闭环。
- 文档：DSH 分析、架构说明、长期开发约束、阶段进度记录。

### Changed

- Workspace 脚本改为跨 package 构建和类型检查。
- Harness 使用真实 Runtime Context 安装插件。
- `MiniHarnessOptions` 使用通用 `plugins` 数组，不再直接耦合 WebSearch。
- 测试与文档同步更新。

### Known Limitations

- TUI 是教师要求的最低实现，不是后续 UI 方向的完成形态；当前冻结，不继续增强。
- WebSearch 是工具接入示例，不是完整爬虫能力。
- DuckDuckGo 在部分网络环境下不可达时，错误作为 Tool Result 返回。
- Session 仍为内存实现，尚无持久化适配器。
- 尚未实现完整爬虫工具集和爬虫 Agent 策略。

### Development Direction

- 教师要求仅作为最低实现基线。
- 后续优先扩展可插拔能力，而不是扩大 TUI 或内置业务逻辑。
- 新能力通过独立 workspace 和 Preset Plugin 接入。
- 阶段临近收官时再更新对应阶段说明文件，避免用文档提前承诺未完成能力。
