# 阶段验收日志 0007：整理与发布收尾

> 日期：2026-11-29  
> 位置：`docs/progress/`  
> 状态：待验收。  
> 本文件在对应 Git 提交后不再修改。后续扩展以编号递增日志为准。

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
- Demo：进程退出成功，状态输出 `completed`；当前网络不可用时返回 `Tool result: fetch failed`，这是工具错误边界，不阻塞离线自动化验收；
- 待远端验证：GitHub Actions 在 Ubuntu / macOS / Windows 的执行结果。

## 5. 保留不足

以下不足不阻塞 Mini Harness Core 里程碑交付：

1. CI 尚未在 GitHub 远端实际执行，需要推送后确认；
2. Windows 本地未复验，先依赖 GitHub Actions 的声明和后续远端结果；
3. 未发布 npm 包，当前里程碑以仓库交付为目标；
4. 未包含安全扫描和发布产物校验，留待真正 npm 发布阶段；
5. TUI 保持教师最低要求，后续冻结。

## 6. 下一步建议

只选择一个小阶段：

1. Crawler Tools 最小接口设计：只定义 Fetch / Parse / Extract 边界，不实现网络请求；
2. 统一 LLM 错误分类：为重试和取消打基础；
3. Session 持久化接口设计：只定义适配器边界，不选具体数据库。
