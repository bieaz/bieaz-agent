# 阶段验收日志 0007：整理与发布收尾

> 日期：2026-11-29；补充记录：2026-11-30

> 位置：`docs/progress/`

> 状态：阶段 6 完成；含后续 DeepSeek 工具调用协议修复。

## 1. 本阶段定位

本阶段只收尾 `docs/stages/06-cleanup-and-release.md` 的工程交付项，不新增 Core 功能、真实爬虫、持久化、重试或 TUI 能力。

进入本阶段前的既有事实：

- README、架构文档、CHANGELOG、统一检查命令和 Demo/TUI 已具备；
- 阶段 0–5 的最小实现和错误路径测试已收官；
- 尚缺发布检查清单、CI、跨平台检查和干净环境复现记录；
- Demo 依赖真实 DuckDuckGo 网络响应，无法满足发布阶段的可复现验收。

## 2. 变更

1. 新增 `docs/release-checklist.md`，覆盖源码状态、可复现验证、文档、发布边界和里程碑收尾。
2. 新增 GitHub Actions CI，在 Ubuntu、macOS 和 Windows 上执行 `npm ci`、`npm run check` 和 Demo。
3. Demo 脚本拆出 `runDemo(searchClient)` 和 `createDemoSearchClient(fetchImpl)`，生产入口保持真实 DuckDuckGo，测试和离线验收可注入固定客户端实现。
4. 新增 Demo 测试，使用真实 Agent Loop、Tool Registry、插件装配、MockProvider 和 DuckDuckGo 解析逻辑，仅注入 `fetch`。测试断言状态为 `completed`、步骤数为 2、搜索结果进入最终回答且请求次数为 1。
5. 移除各 workspace TypeScript `paths`，内部类型解析改走 npm workspace 符号链接和 package exports；类型入口指向源码，运行入口仍指向构建产物。
6. 各 workspace 的 `build` 改为 `tsc -b`，使 project references 按依赖级联构建，保证没有本机旧 `dist` 时也可从源码构建。
7. 修复干净环境复验发现的问题：`npm ci` 后先执行 `npm run build`，再执行 `npm run check`；CI 同步调整。
8. 更新 README、架构状态和 CHANGELOG，同步阶段 6 的真实进度。

## 3. 边界

本阶段没有做：

- 真实爬虫、Fetch / Parse / Extract 工具；
- Session 持久化；
- LLM 重试、取消或错误分类；
- TUI 增强；
- npm 发布或 Git push；
- 除 GitHub Actions 外的其它平台 CI。

## 4. 验收

本阶段验收命令：

```sh
npm ci
npm run build
npm run check
node apps/demo/dist/index.js
```

干净环境复验记录：

- 时间：2026-11-29；
- 环境：Node.js `v22.23.4`、npm `10.9.9`；
- 基线：不含 `.git`、`node_modules`、`dist`、`.tsbuildinfo` 和 `.env` 的临时源码副本；
- 命令：`npm ci`、`npm run build`、`npm run check`、`node apps/demo/dist/index.js`；
- 结果：依赖安装和审计通过，`npm run build` 通过，`npm run check` 中格式检查、类型检查、51 个测试和构建全部通过；
- Demo：进程退出成功，状态输出 `completed`；当前网络不可用时返回 `Tool result: fetch failed`，这是工具错误边界，不阻塞离线自动化验收。

远端 CI 复验记录：

- 时间：2026-11-30；
- 分支 / commit：`main` / `01c1381`；
- workflow：`CI`，run `46364618455`；
- 事件：`push`；
- 结论：`completed / success`；
- 平台结果：
  - `check (ubuntu-latest)`：`success`；
  - `check (macos-latest)`：`success`；
  - `check (windows-latest)`：`success`；
- 过程说明：首次 CI 在 `54cf8e7` 上触发，Windows 因 Git checkout 将文本文件转换为 CRLF，导致 Prettier 检查失败。后续在 `01c1381` 中新增 `.gitattributes` 和 `.prettierrc.json` 的 `endOfLine: "lf"` 配置，并补充防回归测试后，三个平台全部通过。

## 5. 保留不足

以下不足不阻塞 Mini Harness Core 里程碑交付：

1. 未发布 npm 包，当前里程碑以仓库交付为目标；
2. 未包含安全扫描和发布产物校验，留待真正 npm 发布阶段；
3. CI 依赖 GitHub Actions 托管环境，尚未在本地 Windows 复验；
4. TUI 保持教师最低要求，后续冻结；
5. 历史文档已冻结在 `docs/archive/`，归档内容仅用于审计，不作为当前开发指引。

## 6. 下一步建议

阶段 6 已完成。后续开发应按 `docs/current-roadmap.md` 推进，一次只选择一个小阶段。优先建议如下：

1. WebSearch 稳定化与多 backend 融合设计：先定义统一 provider 标识、canonical URL 去重、结果融合策略、backend 失败策略、独立超时 / 取消和 `maxResults` 语义，再考虑可选 `score` 字段；
2. Crawler Tools 最小接口设计：只定义 Fetch / Parse / Extract 边界和 URL 校验、响应大小、超时、重定向、私有网络防护等安全约束，不实现网络请求；
3. 统一 LLM 错误分类：为后续重试、取消和可观测性打基础；
4. Session 持久化接口设计：只定义适配器边界，不先选具体数据库。

## 7. 补充记录：DeepSeek 工具调用协议修复

> 日期：2026-11-30

### 问题

真实 DeepSeek + WebSearch 第一次调用工具成功，第二次回传工具结果时 DeepSeek 返回 `HTTP 422`，导致 Agent 状态为 `failed`，TUI 不返回结果。

根因：`DeepSeekProvider` 直接把内部消息结构发送给 DeepSeek，未转换为 API wire format。

### 修复

1. `packages/llm/src/deepseek-provider.ts`
   - assistant 消息的 `toolCalls` 转为 `tool_calls`；
   - `arguments` 对象转为 JSON 字符串；
   - tool 消息的 `toolCallId` 转为 `tool_call_id`；
   - system message 去重逻辑保留。
2. `packages/llm/test/providers.test.ts`
   - 新增 wire-format 回归测试。

### 验收

- `npm run check`：`format:check`、`typecheck`、53 个测试、`build` 全部通过；
- 加载 `.env` 后启动 `npm run dev`，输入“帮我搜索 Node.js 22 的主要新特性”，输出 `status: completed` 并返回 Tavily 搜索结果。

### 边界

未做：`.env` 自动加载、TUI 错误信息展示、DuckDuckGo 代理或网络兼容、页面抓取与解析。

## 8. 后续开发方向与说明文件维护清单

后续每次完成一个小阶段，都应同步更新说明文件。以下按 `docs/current-roadmap.md` 的优先级列出开发方向和需要补充的文档。

### 后续开发方向

1. Crawler Tools 层
   - URL 校验、Fetch、HTML 解析、字段提取、链接发现；
   - 响应大小、超时、重定向和私网访问限制。
2. Crawler Agent 层
   - 抓取任务描述、URL 队列、深度 / 结果数限制、去重、中断与恢复。
3. Persistence 层
   - Session 持久化、运行记录、结果存储和任务恢复。
4. LLM Robustness 层
   - 统一错误分类、重试、超时、取消、流式输出和成本统计。
5. Task Execution 层
   - 长任务、并发或串行策略、任务队列、状态、停止 / 恢复 / 重试。
6. UI / CLI 层
   - 更丰富的 CLI 或 Web UI；UI 只能通过应用边界访问 Core。
7. Safety / Compliance 层
   - `robots.txt`、域名策略、速率控制、私网防护、凭据脱敏和日志脱敏。

### 需要同步补充的说明文件

| 开发方向                     | 主要说明文件                                                                                           |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| 新增工具或 preset 包         | `README.md`、`docs/architecture.md`、`docs/progress/*.md`、`CHANGELOG.md`                              |
| 修改 Agent Loop 或 Core 边界 | `docs/architecture.md`、`README.md`、`CHANGELOG.md`                                                    |
| 新增 Provider 或搜索客户端   | `README.md`、`docs/architecture.md`、`.env.example`、`CHANGELOG.md`                                    |
| 新增环境变量                 | `.env.example`、`README.md` 配置表                                                                     |
| 新增 workspace 包            | `README.md` 项目结构、`docs/architecture.md` 依赖图                                                    |
| 阶段验收或发布               | 新增 `docs/progress/*.md`、更新 `docs/current-roadmap.md`、`docs/release-checklist.md`、`CHANGELOG.md` |
| 变更默认行为或启动命令       | `README.md`                                                                                            |
| 解除 TUI 冻结或增强 UI       | `docs/development-constraints.md`、`README.md`、`docs/architecture.md`                                 |

### 文档维护规则

- 每个阶段新增编号递增的 `docs/progress/NNNN-*.md`。
- 完成后更新 `docs/current-roadmap.md` 中对应状态。
- 用户可见的命令、结构、配置或行为变化，必须同步更新 `README.md`。
- 架构或依赖方向变化，必须同步更新 `docs/architecture.md`。
- 新环境变量必须先更新 `.env.example`，再更新 `README.md`。
- 不读取或修改 `docs/archive/**`；历史内容只用于审计。
- 每个阶段关闭前执行 `npm run check`。
