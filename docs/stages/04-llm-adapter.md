# 阶段 4：LLM Adapter

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 所属路线：Crawler Agent / Mini Harness Core / 阶段 4  
> 阶段目标：用统一接口隔离模型服务，并通过 Mock Provider 验证协议

## 1. 在项目中的位置

Agent Loop 需要向模型提交消息、工具定义和任务上下文，并识别“继续调用工具”或“给出最终回答”两类响应。LLM Adapter 把这些交互从具体模型服务中抽象出来。

当前阶段使用 Mock Provider，不依赖 API Key 或网络即可测试完整协议。真实 DeepSeek 或其他模型接入属于后续工作，不能成为最小闭环的前置条件。

## 2. 阶段目标

1. 定义统一 Provider 接口。
2. 定义统一请求和响应类型。
3. 表达 Tool Call 与 Final Answer 两类响应。
4. 实现可脚本化的 Mock Provider。
5. 为模型请求失败提供可诊断的错误边界。

## 3. 核心方向

- Provider 接收与具体厂商无关的消息和工具描述。
- Provider 返回结构化响应，供 Agent Loop 稳定识别。
- Tool Call 不得被迫转换成普通文本。
- 模型适配层只负责协议转换和请求，不执行工具。
- Mock 响应应能按轮次或预设脚本变化，从而验证多轮流程。
- 日志中不得记录 API Key、Cookie、Authorization Header 等敏感信息。

## 4. Mock 场景

验收场景采用两轮响应：

1. 第一轮返回对 `echo` 工具的调用请求。
2. 工具执行后，第二轮根据工具结果返回最终回答。

该场景用于验证消息、工具调用、Session 和循环的数据协议，不代表第一版模型已经具备自主规划能力。

## 5. 建议输出

- `packages/llm` 的统一类型和 Provider 接口。
- Mock Provider 实现。
- 预设 Tool Call 和 Final Answer 的测试。
- 模型错误响应的测试或测试桩。

## 6. 验收标准

- Mock Provider 能先返回 Tool Call，再返回 Final Answer。
- 响应类型可以被 Agent Loop 无歧义识别。
- 工具定义和消息可以通过统一接口传给 Provider。
- 模型请求失败时能返回可诊断错误，不泄露敏感信息。
- 不配置真实 API Key 也能运行验收场景。

## 7. 明确边界

本阶段不要求：

- 接入真实 LLM API。
- 做多模型路由或模型能力比较。
- 让 Provider 执行工具。
- 在 Provider 中实现 Agent 决策、循环控制或 UI 展示。
- 为所有潜在厂商提前设计复杂适配层。

## 8. 与后续阶段的衔接

阶段 5 的 Agent Loop 将通过统一 Provider 接口请求模型，并根据响应类型选择执行工具或结束任务。后续增加真实 Provider 时，应尽量只新增适配器，而不改变 Core 的循环结构。
