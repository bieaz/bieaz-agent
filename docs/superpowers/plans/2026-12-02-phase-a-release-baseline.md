# 阶段 A：工程基线与可复现交付 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成阶段 A 的工程基线收尾，让仓库干净、可复现、可验证、文档一致，并让离线 demo 名副其实。

**Architecture:** 不改变 Core / Runtime / LLM / Tool 的边界。只改工程配置、demo 默认路径、开发文档和阶段记录。离线 demo 通过给 `DuckDuckGoClient` 注入固定 `fetchImpl` 实现，真实网络路径用环境变量显式保留。

**Tech Stack:** Node.js 22+、npm 10+、TypeScript ESM、Vitest。

**Spec:** `docs/superpowers/specs/2026-12-02-phase-a-release-baseline-design.md`

## Global Constraints

- Node.js `>=22`，npm `>=10.9.0`。
- `packageManager` 固定为 `npm@10.9.9`。
- License 使用标准 MIT。
- 不进入阶段 B/C/D，不引入新框架或大型依赖。
- 不修改 Core 内部循环和 TUI 最小形态。
- 用户没有明确要求时不执行 `git commit`。
- 文档保持工程说明风格，不加入求职导向措辞。

## Review Focus

- `node apps/demo/dist/index.js` 默认路径必须不访问外网：用固定响应，输出 `status: completed` 和固定 URL。
- `CRAWLER_DEMO_LIVE=1` 应显式切换到真实 `DuckDuckGoClient`，网络失败时仍应让进程按现有错误路径结束。
- `npm run verify:clean` 必须包含 `npm ci`、`build`、`check`、`demo`，且命令顺序与 release checklist 一致。
- `LICENSE` 必须是标准 MIT 文本，README 中不得再出现“尚未包含 LICENSE”的说明。
- `docs/development-guide.md` 必须说明 `verify:clean` 的作用、使用场景、使用方法，以及与 `npm run check` 的区别。

---

### Task 1: 版本策略与一键验收脚本

**Files:**

- Modify: `package.json`

**Interfaces:**

- Produces: `packageManager`、`engines.npm`、`scripts.verify:clean`。

**Steps:**

- [ ] 在 `package.json` 增加 `"packageManager": "npm@10.9.9"`。
- [ ] 在 `engines` 增加 `"npm": ">=10.9.0"`。
- [ ] 在 `scripts` 增加 `"verify:clean": "npm ci && npm run build && npm run check && node apps/demo/dist/index.js"`。
- [ ] 运行 `npm pkg get engines packageManager scripts.verify:clean` 检查输出。
- [ ] 运行 `npm run verify:clean`，确认完整链路通过（此步会重新安装依赖，需要网络/缓存）。

### Task 2: MIT License

**Files:**

- Create: `LICENSE`

**Steps:**

- [ ] 写入标准 MIT 文本，版权主体为 `2026 Crawler Agent contributors`。
- [ ] 用 `head -n 3 LICENSE` 确认标题和年份正确。

### Task 3: 真正离线 Demo

**Files:**

- Modify: `apps/demo/src/index.ts`
- Test: `apps/demo/test/demo.test.ts`

**Interfaces:**

- Produces:
  - `createReproducibleSearchResponse(): Response`
  - `createOfflineDemoSearchClient(): WebSearchClient`
  - 默认入口：无 `CRAWLER_DEMO_LIVE=1` 时使用离线客户端。

**Steps:**

- [ ] 先在测试中新增用例：`runDemo(createOfflineDemoSearchClient())` 返回 `completed`，答案包含固定 URL。
- [ ] 运行该测试，确认因缺少导出而失败。
- [ ] 在 `src/index.ts` 中实现 `createReproducibleSearchResponse` 和 `createOfflineDemoSearchClient`。
- [ ] 将默认入口改为 `process.env.CRAWLER_DEMO_LIVE === '1' ? new DuckDuckGoClient() : createOfflineDemoSearchClient()`。
- [ ] 运行 demo 测试和 `node apps/demo/dist/index.js`，确认默认离线且输出固定结果。
- [ ] 运行 `CRAWLER_DEMO_LIVE=1 node apps/demo/dist/index.js`，确认走真实网络路径（无网络时允许按原错误路径失败）。

### Task 4: 开发文档补充工程脚本说明

**Files:**

- Modify: `docs/development-guide.md`

**Steps:**

- [ ] 在阶段 A 章节后或常用命令章节新增“工程脚本说明”。
- [ ] 写清 `verify:clean` 的作用、使用场景、使用方法和与 `npm run check` 的区别。

### Task 5: 同步 README、当前状态与变更记录

**Files:**

- Modify: `README.md`
- Modify: `docs/current-status.md`
- Modify: `CHANGELOG.md`

**Steps:**

- [ ] README 更新 License 区块、demo 离线说明和 `verify:clean` 简要用法。
- [ ] `docs/current-status.md` 更新时间、标记阶段 A 完成、补充 License、packageManager、离线 demo。
- [ ] `CHANGELOG.md` 在 `Unreleased` 记录本次变更与已知限制。

### Task 6: 阶段进度记录

**Files:**

- Create: `docs/progress/0008-phase-a-release-baseline.md`

**Steps:**

- [ ] 写入验收结果、Node/npm 版本、工作区状态和下一步建议。
- [ ] 确认没有承诺提交；如需要提交，先交回用户确认。

### Task 7: 最终验收

**Files:**

- 全部改动

**Steps:**

- [ ] 运行 `npm run format:check`。
- [ ] 运行 `npm run typecheck`。
- [ ] 运行 `npm test`。
- [ ] 运行 `npm run build`。
- [ ] 运行 `node apps/demo/dist/index.js`。
- [ ] 汇总为 `npm run check` 和 `npm run verify:clean`，确认全部通过。
