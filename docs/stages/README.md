# Mini Harness Core 阶段路线索引

> **沟通前提：** 不要迎合或吹捧任何人。必须给出客观、真实、可验证的建议；只要论据充分，可以直接反驳用户的判断。未经证据支持的赞美、附和和模糊乐观表述都违反本前提。
> 项目代号：Crawler Agent  
> 当前里程碑：Mini Harness Core  
> 路线来源：[mini-harness-core-development-guide.md](mini-harness-core-development-guide.md)
> 技术基线：Node.js + 原生 TypeScript + ESM

## 1. 项目方向

当前项目不是直接开发完整爬虫，也不是复刻 DeepSeek Harness（DSH）。当前唯一主线是：

1. 通过 DSH 源码和官方资料理解 Agent Harness 的核心机制。
2. 提取适合本课程的设计思想，但不照搬实现。
3. 独立实现一个规模可控、可测试、可扩展的 Mini Harness Core。
4. 跑通“任务输入 → 模型响应 → 工具调用 → 工具结果 → 最终回答”的最小闭环。
5. 在该闭环稳定后，再扩展真实 LLM、爬虫工具、爬虫 Agent 和 UI。

因此，阶段 0–6 的判断标准始终是“是否形成可靠的 Agent 执行内核”，而不是功能数量、爬虫能力或界面完成度。

## 2. 固定架构方向

```text
用户 / CLI / 后续 Web UI
          |
          v
     Application
          |
          v
     Mini Runtime
  Context / Plugin / Event
          |
          v
      Harness Core
Session / Tools / Agent / Agent Loop
          |
          v
 可替换的外部适配器
Mock LLM / 后续真实 LLM / 爬虫工具
```

需要长期保持的职责边界：

- Application 负责组装和调用，不复制 Core 内部逻辑。
- Runtime 提供服务和协作机制，不承担 Agent 决策。
- Session 保存上下文，不执行工具或请求模型。
- Tools 执行单一能力，不决定 Agent 的整体策略。
- LLM Adapter 适配模型协议，不实现工具。
- Agent Loop 推进执行，不处理 CLI/Web 展示。
- 爬虫和 UI 后续作为独立模块接入，不塞进 Core。

## 3. 阶段总览

| 阶段 | 文件                                                        | 核心产出                                 | 进入下一阶段的条件                             |
| ---- | ----------------------------------------------------------- | ---------------------------------------- | ---------------------------------------------- |
| 0    | [源码调研与环境准备](00-source-research-and-environment.md) | DSH 分析、工程环境、最小 TypeScript 链路 | 能说明上游模块关系，并区分上游设计与本项目简化 |
| 1    | [Mini Runtime](01-mini-runtime.md)                          | Context、Plugin、Event Dispatcher        | 示例插件可注册服务，事件可发布和订阅           |
| 2    | [Session 与 Message](02-session-and-message.md)             | 消息类型、内存会话、顺序历史             | 能按顺序保存并读取对话和工具调用记录           |
| 3    | [Tools](03-tools.md)                                        | Tool 类型、Registry、Executor            | 能安全调用已注册工具，并明确处理未知工具和异常 |
| 4    | [LLM Adapter](04-llm-adapter.md)                            | 统一 Provider 接口、Mock Provider        | Mock 能先返回 Tool Call，再返回 Final Answer   |
| 5    | [Agent 与 Agent Loop](05-agent-and-agent-loop.md)           | Agent 配置、循环、保护措施、事件         | 完整闭环通过，正常和关键失败路径均有测试       |
| 6    | [整理与发布](06-cleanup-and-release.md)                     | 文档、脚本、仓库整理、变更记录           | 新环境可按 README 安装、测试并运行 Demo        |

## 4. 阶段间依赖

```text
阶段 0  调研与基线
   |
   v
阶段 1  Runtime 协作机制
   |
   v
阶段 2  Session / Message 数据上下文
   |
   v
阶段 3  Tools 执行能力
   |
   v
阶段 4  LLM Adapter 模型能力
   |
   v
阶段 5  Agent Loop 集成闭环
   |
   v
阶段 6  工程整理与交付
```

各阶段应尽量保持可独立运行和测试。后续阶段可以消费前一阶段的公开接口，但不应侵入或复制其内部实现。

## 5. 正式阶段之外的后续方向

以下内容不属于 Mini Harness Core 的正式阶段 0–6，完成当前里程碑后再单独规划和拆分：

- `crawler-tools`：Fetch、Parse、Extract 等工具。
- `crawler-agent`：爬虫任务策略与流程。
- `storage`：结果持久化适配器。
- 真实 DeepSeek 或其他 LLM Provider。
- CLI 和 Web UI。
- 多 Agent、数据库、分布式任务队列等更复杂能力。

后续接入爬虫时还需要单独设计 URL 校验、请求大小限制、重定向限制、私有网络访问防护、凭据保护和日志脱敏。

## 6. 阅读与开发约定

- 阅读某一阶段时，以对应编号文件作为该阶段的开发摘要。
- 发生设计争议时，先对照本索引中的项目方向和阶段边界。
- 上游事实、本项目简化决策和待确认问题必须明确区分。
- 调整模块边界前，应先说明现有问题、替代方案和迁移影响。
- 不以未来可能出现的需求为由提前实现复杂抽象。
- 每完成一个模块，至少补充对应测试和文档记录。

## 7. 当前里程碑完成定义

阶段 6 完成时，项目应具备一个结构清晰、可测试、可扩展的 Mini Harness Core：它能够管理会话、调用注册工具、适配可替换模型、在步数限制内完成 Agent Loop，并通过事件提供可观察性。

它此时不要求具备完整爬虫能力、真实模型接入或 UI。爬虫 Agent 是后续独立扩展，而不是当前内核阶段的交付条件。
