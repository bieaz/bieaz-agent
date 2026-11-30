# 阶段 1：Mini Runtime

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 所属路线：Crawler Agent / Mini Harness Core / 阶段 1  
> 阶段目标：建立 Context、Plugin 和事件协作机制

## 1. 在项目中的位置

Mini Harness Core 需要让 Session、Tools、LLM Adapter 和 Agent Loop 通过明确接口协作。Runtime 是最小装配层，负责提供服务注册、访问和事件通知，使 Application 能组合各模块。

本阶段是整个 Agent 闭环的基础设施，但不负责 Agent 如何思考。它仍然服务于“可测试、可扩展的 Mini Harness Core”这一当前方向，不扩展为完整插件框架。

## 2. 阶段目标

1. 实现 `Context` 的服务注册与获取。
2. 定义 `Plugin` 基础接口和安装入口。
3. 实现简单可靠的 `EventDispatcher` 发布/订阅。
4. 用示例插件验证 Runtime 能把模块能力装配起来。

## 3. 核心职责

### Context

- 保存运行时服务实例和共享依赖。
- 提供受控的注册和获取入口。
- 让后续模块依赖抽象服务，而不是彼此直接实例化。

### Plugin

- 描述一个可安装能力的入口。
- 在安装时向 Context 注册服务或完成必要装配。
- 保持第一版机制简单，便于测试和理解。

### EventDispatcher

- 支持订阅、取消订阅和发布事件。
- 为日志、调试和未来 UI 提供稳定的观察通道。
- 不保存完整会话历史，该职责属于 Session。

## 4. 建议输出

- `packages/runtime` 的公开类型和入口。
- Context、Plugin、Event Dispatcher 实现。
- 一个验证装配流程的示例插件。
- 服务获取和事件订阅的自动化测试。

## 5. 验收标准

- 能安装一个示例插件。
- 插件注册的服务能从 Context 获取。
- 事件订阅者能收到发布的事件。
- 后续模块可以通过公开接口获取所需服务。
- Core 不需要依赖具体的 CLI、UI 或爬虫实现。

## 6. 明确边界

第一版不要求：

- 插件热卸载。
- 动态依赖解析。
- 复杂生命周期钩子。
- 完整复刻 Cordis 或 DSH 插件系统。
- 由 Runtime 决定 Agent 下一步行动。
- 在 EventDispatcher 中保存会话记录。

## 7. 与后续阶段的衔接

阶段 2–5 将通过 Context 获取 Session、Provider、Tool Registry 等依赖，并通过事件暴露执行状态。Runtime 应保持小型、稳定，避免随着具体业务增加而演变成新的“大 Core”。
