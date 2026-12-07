# Current Project Status

> 更新时间：2026-12-07

本文件是当前项目进度的权威说明。其他文档中的状态描述应与本文件一致。

## 当前定位

项目是一个可测试的 Agent Harness，已完成教师要求的最低实现基线。当前不是完整爬虫产品，
但已具备真实模型工具调用闭环、基础网页搜索、页面级 WebFetch、任务级受控爬虫能力，以及已完成
Agent 运行的 JSONL 保存、校验加载和审计回放能力。

## 已完成

| 能力                        | 状态   | 说明                                                     |
| --------------------------- | ------ | -------------------------------------------------------- |
| Runtime                     | 已完成 | Context、Plugin、EventDispatcher                         |
| Session / Message           | 已完成 | 内存 Session、结构化消息                                 |
| Tool Registry / Executor    | 已完成 | 注册、查找、执行、参数校验、超时                         |
| Agent Loop                  | 已完成 | 工具调用闭环、`maxSteps`、事件                           |
| MockProvider                | 已完成 | 可脚本化，用于测试和演示                                 |
| DeepSeekProvider            | 已完成 | 工具调用协议转换已修复                                   |
| WebSearch 单后端            | 已完成 | DuckDuckGo、Tavily 二选一                                |
| WebSearch 多后端融合        | 已完成 | provider 去重、融合、独立超时和失败策略                  |
| WebFetch 页面工具           | 已完成 | fetch_page / parse_links / extract_content 与安全边界    |
| Crawler Agent 策略层        | 已完成 | 任务范围、BFS、去重、限速、重试、结构化报告、crawl_site  |
| Session / Run 持久化        | 已完成 | JSONL Session / Event 日志、最终结果、校验恢复和审计回放 |
| TUI                         | 已完成 | 最小交互入口，已加载 WebSearch / WebFetch / Crawler      |
| Demo                        | 已完成 | 离线可复现搜索闭环                                       |
| CI                          | 已完成 | Ubuntu、macOS、Windows 通过                              |
| 阶段 A 工程收尾             | 已完成 | License、版本策略、真正离线 Demo、一键验收脚本           |
| 阶段 B Agent Core 可靠性    | 已完成 | Provider 异常路径、事件隔离、object 校验、Run Record     |
| 阶段 C WebSearch 多后端     | 已完成 | MultiWebSearchClient、融合与失败策略                     |
| 阶段 D WebFetch 工具        | 已完成 | tools-webfetch、fetch / parse / extract                  |
| 阶段 D1 WebFetch 安全加固   | 已完成 | DNS 固定、非公网 IP 拦截、流式限额、完整 body 超时       |
| 阶段 E Crawler Agent        | 已完成 | crawler-agent 包、crawl_site preset、端到端集成          |
| 阶段 F Session / Run 持久化 | 已完成 | run-store 私有 workspace、运行元数据、恢复、回放和校验   |

## 最近验证

- `npm test` 通过：24 个测试文件、211 个测试。
- `npm run check` 通过：格式检查、类型检查、211 个测试、构建。
- `printf ':quit\n' | npm run dev` 冒烟通过，TUI 启动日志列出
  `websearch, fetch_page, parse_links, extract_content, crawl_site`。
- `node apps/demo/dist/index.js` 默认离线路径通过，输出固定结果且 `status: completed`。
- `npm run verify:clean` 可用于阶段收尾和发布前的干净环境复现。
- 真实环境验证：加载 `.env` 后启动 `npm run dev`，输入搜索任务，返回 `status: completed` 和 Tavily 搜索结果。
- GitHub Actions 三个平台均通过。

## 未完成

- LLM 重试、取消、错误分类；
- 任务队列与资源限制；
- 可观测性；
- 端到端爬虫 Demo 与 UI 增强。

## 已知限制

- WebSearch 多后端融合已实现；DuckDuckGo 在部分网络环境下仍可能不可用。
- `apps/demo` 默认使用离线固定响应；只有设置 `CRAWLER_DEMO_LIVE=1` 才会访问真实 DuckDuckGo。
- DuckDuckGo 在某些网络环境下可能无法访问。
- TUI 保持最小交互形态；本轮只完成工具接入，不扩展 UI 功能。
- Crawler Agent 当前是单任务串行执行；已完成运行可以持久化和审计回放，但不提供运行中崩溃恢复、
  暂停后续跑、跨进程队列或多主机并发。
- Crawler Agent 尚未解析 `robots.txt`，也未提供浏览器渲染、Cookie、代理或登录态能力。
- Crawler Agent 的同 host 调度以页面请求为起点；单次 `fetchPage()` 内部的重定向 hop 不单独
  经过 Crawler 的 `RequestScheduler`，其数量受 `maxRedirects` 和任务 deadline 限制。
- TUI 已加载 `runStorePreset`、`webFetchPreset` 和 `crawlerPreset`；没有 `DEEPSEEK_API_KEY` 时
  MockProvider 仍固定调用 `websearch`。每次完成运行会输出 `run: <runId>`。
- 默认离线 Demo 仍只演示搜索，独立 Crawler Demo 尚未实现。
- `crawl_site` 的任务报告中会保留 URL；统一凭据脱敏留给可观测性阶段处理。
- `.env` 不会被 Node.js 自动读取，启动前需要 `source .env`。

## 下一步

阶段 A、B、C、D、D1、E 和 F 已完成。下一步按 `docs/development-guide.md` 进入阶段 G：
LLM 与任务执行鲁棒性。

## 相关文档

- `README.md`
- `docs/architecture.md`
- `docs/development-guide.md`
- `docs/release-checklist.md`
- `docs/archive/2026-12-01/`（历史记录）
