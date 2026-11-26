# 阶段 6：整理与发布

> 所属路线：Crawler Agent / Mini Harness Core / 阶段 6  
> 阶段目标：把已验证的 Mini Harness Core 整理为可复现、可交付的工程

## 1. 在项目中的位置

前五个阶段逐步建立了 Runtime、Session、Tools、LLM Adapter 和 Agent Loop。本阶段不再扩展核心功能，而是确保别人能够理解、安装、测试和运行当前成果。

这里的“发布”指完成当前 Mini Harness Core 里程碑的工程交付，不表示产品已经具备完整爬虫能力。项目方向仍是先交付稳定的 Agent 内核，再独立扩展爬虫 Agent 与 UI。

## 2. 阶段目标

1. 完善 README 和架构文档。
2. 统一测试、构建和类型检查脚本。
3. 整理 GitHub 仓库和 package 边界。
4. 建立版本与变更记录。
5. 验证新环境可以按文档复现结果。

## 3. 建议工作范围

- README 说明项目定位、当前里程碑、目录结构、安装步骤、运行命令和 Demo 预期输出。
- 架构文档说明模块职责、依赖方向、Agent Loop 和后续扩展边界。
- 提供统一命令完成类型检查、测试、构建和 Demo 运行。
- 清理不再需要的临时代码、调试输出和未使用依赖。
- 确认 `.env`、密钥、日志、缓存、构建产物和运行数据未提交。
- 整理 Git 提交历史，记录版本与主要变更。
- 从干净环境验证安装和运行流程。

## 4. 文档应回答的问题

- 当前项目是什么，当前里程碑完成到哪里？
- Mini Harness Core 与最终爬虫 Agent 的关系是什么？
- Runtime、Session、Tools、LLM Adapter 和 Agent Loop 如何协作？
- 如何运行 Demo，预期看到什么？
- 哪些能力已经完成，哪些属于后续扩展？
- 如何新增工具或替换 Provider，而不破坏 Core 边界？

## 5. 验收标准

- 新环境按 README 能安装依赖、执行测试并运行 Demo。
- 类型检查、测试和构建命令可以独立且稳定执行。
- Demo 能展示完整的工具调用闭环。
- 文档中的架构与代码实际职责一致。
- 没有提交密钥、Cookie、日志或本地运行数据。
- 仓库中不存在必须依赖作者本机路径或隐式环境变量的运行步骤。

## 6. 明确边界

本阶段不要求：

- 增加新的 Core 功能来“丰富发布内容”。
- 接入真实爬虫。
- 开发 UI。
- 接入数据库或分布式任务队列。
- 为了发布引入不必要的框架或依赖。
- 宣称 Mini Harness Core 已等同于完整 Crawler Agent。

## 7. 当前里程碑完成后的方向

阶段 6 通过后，Mini Harness Core 可作为后续开发基础。下一步应单独规划和设计：

- 真实 LLM Provider。
- `crawler-tools` 中的 Fetch、Parse、Extract 能力。
- `crawler-agent` 中的任务策略与流程。
- 结果持久化。
- CLI 或通过 Application/API 访问 Core 的 Web UI。

爬虫与 UI 必须通过公开接口和适配器接入，保持 Core 可替换、可测试，不因业务扩展而破坏既有模块边界。
