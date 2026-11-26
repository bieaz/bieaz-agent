# 阶段 5：Agent 与 Agent Loop

> 所属路线：Crawler Agent / Mini Harness Core / 阶段 5  
> 阶段目标：集成 Runtime、Session、Tools 和 LLM Adapter，跑通完整最小闭环

## 1. 在项目中的位置

本阶段是 Mini Harness Core 的核心集成点。Agent 负责组织一次运行及配置，Agent Loop 负责持续请求模型、处理工具调用并写回结果，直到得到最终回答或满足终止条件。

完成本阶段，才意味着项目真正具备“接收任务并执行最小 Agent 流程”的能力。它仍不负责具体爬虫策略或界面交互。

## 2. 阶段目标

1. 实现 Agent 创建和配置。
2. 连接 Session、LLM Provider、Tool Registry 和 Tool Executor。
3. 实现模型请求、工具调用和后续轮次的 Agent Loop。
4. 增加最大步数和错误处理。
5. 发布稳定的执行事件。

## 3. 最小执行流程

```text
接收用户任务
   |
   v
创建或加载 Session，追加 User Message
   |
   v
调用 LLM Provider
   |
   +-- Tool Call --> 查找工具 --> 执行工具 --> 追加 Tool Result
   |                                      |
   |                                      v
   |                              未超过 maxSteps 时继续请求模型
   |
   +-- Final Answer --> 追加 Assistant Message --> 返回结果
```

## 4. 必须具备的保护措施

- 使用 `maxSteps` 限制最大循环轮数，防止无限循环。
- 工具不存在时返回明确错误。
- 工具执行失败时记录错误，并按既定策略返回模型或终止。
- 模型请求失败时结束运行，并保留可诊断信息。
- 每次工具调用记录名称、参数摘要、结果和耗时。
- 对工具参数执行运行时校验。
- 日志和事件中不记录 API Key、Cookie、Authorization Header 等敏感信息。

## 5. 事件方向

至少围绕以下稳定事件提供可观察性：

- `agent.started`
- `agent.step`
- `tool.called`
- `tool.completed`
- `tool.failed`
- `agent.completed`
- `agent.failed`

事件用于日志、调试和未来 UI 实时展示。事件消费者不能依赖 Core 的私有对象引用。

## 6. 建议输出

- Agent 配置与运行入口。
- Agent Loop 实现。
- 终止状态和错误类型。
- 运行事件发布。
- Demo 输出完整工具调用闭环。
- 正常流程、工具错误、模型错误和循环上限的自动化测试。

## 7. 验收标准

- 完整跑通“用户输入 → 模型响应 → 工具调用 → 工具结果 → 最终回答”。
- Mock 示例最终返回工具结果并标记为完成。
- 工具错误和模型错误都能得到明确状态。
- 达到最大步数时停止，不无限循环。
- 自动化测试覆盖正常流程、工具错误、模型错误和循环上限。
- Session 中的消息顺序与事件记录能够支持问题诊断。

## 8. 明确边界

本阶段不要求：

- 真实爬虫任务实现。
- 多 Agent 协作。
- 数据库持久化。
- 插件热加载。
- Web UI 或 CLI 产品化。
- 在 Agent Loop 中处理终端展示或 HTTP 接口。

Agent 是运行组织者，不直接实现 HTTP 请求或具体爬虫逻辑；具体行动应由后续独立工具提供。

## 9. 与后续阶段的衔接

阶段 6 将整理本阶段已稳定的能力，形成可安装、可测试、可复现的交付。只有闭环通过后，才进入工程整理；如果闭环仍有未解释的行为，不应通过文档或 Demo 输出掩盖。
