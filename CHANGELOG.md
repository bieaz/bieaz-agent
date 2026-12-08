# Changelog

本项目遵循阶段性开发约束。`Unreleased` 记录当前未发布变更；每个阶段只有完成验收后才写入
对应阶段记录。

## Unreleased

### Added

- 阶段 A：新增 MIT `LICENSE`。
- 阶段 A：`package.json` 增加 `packageManager` 固定 npm 版本，`engines` 增加 npm 下限。
- 阶段 A：新增 `npm run verify:clean` 一键验收脚本。
- 阶段 A：`apps/demo` 默认改为离线固定响应，`CRAWLER_DEMO_LIVE=1` 时使用真实 DuckDuckGo。
- 文档：`docs/development-guide.md` 增加工程脚本说明。
- 阶段 B：EventDispatcher 支持 `onHandlerError`，单个 handler 异常不影响其他 handler。
- 阶段 B：`Context` 移除字符串服务键，只保留 `ServiceToken<T>`。
- 阶段 B：`ToolPropertySchema` 增加递归 `object` 参数校验。
- 阶段 B：`RunRecord` 记录工具调用结果、失败原因和事件序列。
- 阶段 B：Agent Loop 增加 Provider 非法响应运行时校验。
- 阶段 B 优化：Run Record 的 `events` 在写入 Session 前生成快照，`agent.completed` / `agent.failed` 在 appendRun 前记录。
- 阶段 B 优化：统一 `DEFAULT_SYSTEM_PROMPT`，消除 Agent Loop 与 Harness 中的重复默认值。
- 阶段 C：新增 `MultiWebSearchClient`，支持 `order` / `interleave` / `weighted` / `rrf`。
- 阶段 C：支持 `ignore` / `degrade` / `partial` / `fail` 后端失败策略。
- 阶段 C：结果项携带 `provider`，支持 canonical URL 去重、独立超时和融合后 `maxResults`。
- 阶段 C：TUI 在配置 Tavily key 时使用 DuckDuckGo + Tavily 多后端。
- 阶段 D：新增 `@crawler-agent/tools-webfetch` 包。
- 阶段 D：实现 `fetch_page` / `parse_links` / `extract_content` 工具。
- 阶段 D：实现 URL 白名单、DNS IP 校验、SSRF 防护、重定向限制、超时、响应大小限制和 HTML 输入限制。
- 阶段 D：引入 `node-html-parser` 作为轻量 HTML 解析依赖。
- 阶段 E：新增 `@crawler-agent/crawler-agent` 任务级 BFS、范围策略、限速、重试和 `crawl_site`。
- 阶段 F：新增私有 `@crawler-agent/run-store`：JSONL Session / Event 日志、最终结果、校验加载和审计回放。
- 阶段 F：运行和会话使用 UUID，事件和 Session 记录增加连续序号与时间戳。
- 阶段 F：TUI 默认写入 `runs/` 并输出完成运行的 `runId`。
- 文档：新增 `docs/current-roadmap.md`，明确 G/H/I/J 阶段和未来需求落位。

- Runtime：类型化 `ServiceToken<T>` / `createServiceToken<T>()`。
- Runtime：插件 `dependencies` 声明、`installPlugins()` 确定性排序和循环依赖检测。
- Runtime：插件异步安装、`dispose` 生命周期、`Context.onDispose()`。
- Runtime：类型化 `EventDispatcher<TEvents>`。
- Core：`AgentEventMap` 事件契约和 `toolRegistryToken` 标准服务 token。
- Harness：`MiniHarness.dispose()`。
- 文档：`docs/progress/0002-mini-runtime-hardening.md`。
- 文档：`docs/progress/0003-session-and-message.md`。
- 文档：`docs/progress/0004-tools-runtime-validation.md`。
- 文档：`docs/progress/0005-llm-adapter.md`。
- 文档：`docs/progress/0006-agent-loop.md`。
- 发布：`docs/release-checklist.md`。
- 发布：GitHub Actions 三平台 CI。
- 文档：`docs/progress/0007-cleanup-and-release.md`。
- 文档：`docs/progress/0008-phase-a-release-baseline.md`。
- 文档：`docs/progress/0009-phase-b-agent-core-reliability.md`。
- 文档：`docs/progress/0010-phase-c-websearch-multi-backend.md`。
- 文档：`docs/progress/0011-phase-d-webfetch-crawler-tools.md`。
- Agent Loop：Provider `request throws` 失败路径测试。
- LLM：MockProvider 支持按轮次预设 response / error 的脚本数组。
- Tools：`ToolPropertySchema` 和最小运行时参数校验。
- `.gitignore` 增加中文说明注释。
- 文档：`docs/superpowers/specs/2026-12-02-phase-a-release-baseline-design.md`。
- 文档：`docs/superpowers/plans/2026-12-02-phase-a-release-baseline.md`。

### Changed

- 新环境安装命令改为 `npm ci`；发布验证顺序为 `build -> check -> demo`。

- `Context.use()`、`Context.dispose()`、`createMiniHarness()` 和 `installPreset()` 改为异步。
- 插件安装失败会回滚该插件注册的服务和清理回调。
- Echo 与 WebSearch preset 改用类型化 `toolRegistryToken`。
- TUI 与 Demo 应用适配异步 Harness 创建。
- Agent Loop 会将实际使用的 System Prompt 写入 Session 历史，统一上下文真源。
- DeepSeekProvider 在 Session 历史已含 System Message 时不再重复注入 System Prompt。
- Session 测试覆盖消息顺序、结构化工具调用、Tool 结果、run record 和读取快照。
- ToolExecutor 在执行前校验 required、字段类型、字符串长度 / enum、数字范围和
  `additionalProperties: false`。
- MockProvider 保持兼容旧版 `{ toolCall, finalAnswer }`，并在无工具时拒绝返回默认 Tool Call。
- Runtime 测试从 14 个项目级测试扩展到 20 个，覆盖生命周期、回滚、依赖和事件契约。
- 阶段 B 后测试总数增至 62 个；阶段 C 后增至 73 个；阶段 D 后增至 104 个。
- 阶段 F 后测试总数增至 211 个；新增运行持久化、损坏记录、身份校验和回放测试。
- 阶段 F：Core 仍不依赖文件系统；持久化通过私有 workspace 和 Runtime Plugin 接入。
- 能力扩展规则从“新能力优先独立 workspace / Preset Plugin”改为按职责拆分：Agent 可见工具走
  `ToolDefinition` / Preset，外部适配器按依赖和生命周期拆 workspace，执行契约留在 Core，
  UI 与图片识别结果展示留在应用 / presentation 层。
- 文档明确 H 负责展示数据契约、I 负责 TUI 视觉与交互、J 负责图片识别和图片资产引用。

### Fixed

- `Context.dispose()` 现在真正执行插件清理，并按安装逆序释放。
- Agent 与 TUI 事件 payload 不再依赖调用处手动断言类型。

- Demo：新增 `runDemo()`，测试和离线验收可注入搜索客户端，并覆盖完整工具调用闭环。
- 构建：移除 workspace TypeScript `paths`，类型入口指向源码，运行入口指向构建产物。
- 构建：各 workspace 使用 `tsc -b` 级联构建 project references，干净 checkout 可直接构建。

### Known Limitations

- 字符串服务键已移除，`Context` 只接受 `ServiceToken<T>`。
- 插件不支持热卸载和动态发现，这是有意保持的最小边界。
- 阶段 G、H 的 TUI 保持最小可用；视觉、布局、工具调用卡片、公开推理摘要和来源链接展示留到
  阶段 I。
- 图片识别能力尚未实现；阶段 J 只完成 Provider 中立的 image content part、图片引用、视觉模型适配
  和识别结果展示，不包含图片生成、视频、音频或文档解析。
- WebSearch 是工具接入示例，不是完整爬虫能力。
- Session / Run 持久化只覆盖已完成运行；运行中崩溃恢复、暂停续跑和跨进程队列仍待后续阶段。
- 尚未实现完整爬虫工具集和 `robots.txt`、浏览器自动化等产品化能力。

### Development Direction

- 教师要求仅作为最低实现基线。
- 扩展按职责和生命周期决定 workspace、Plugin、Core 契约或 UI 边界；不把所有新能力强制做成
  workspace 或插件。
- 阶段 H、I、J 分别负责稳定展示数据、实现 TUI 交互和增加图片识别能力。
- 阶段 0–5 的原始验收缺口已收敛；阶段 6 的 CI、发布检查清单和离线 Demo 验证已补齐，远端 CI 已在 Ubuntu / macOS / Windows 全部通过。
- `0003` 日志因过早提交，原计划新增的 `0004` 文档同步记录已整合回该日志，并修正重复编号。
