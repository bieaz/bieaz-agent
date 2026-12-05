# 阶段 C：WebSearch 多后端融合 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在 `tools-websearch` 中实现可配置的多后端搜索客户端，支持结果融合、去重、独立超时和失败策略，并让 TUI 在可用时使用多后端。

**Architecture:** 新增 `MultiWebSearchClient` 实现现有 `WebSearchClient`。类型增加 `provider`、`score`、`rank` 和 `failures`。TUI 应用层负责组装 DuckDuckGo / Tavily 后端，不修改 Core 和 Agent Loop。

**Tech Stack:** TypeScript ESM、Vitest、Node.js 22+。

**Spec:** `docs/superpowers/specs/2026-12-05-phase-c-websearch-multi-backend-design.md`

## Global Constraints

- Node.js `>=22`，npm `>=10.9.0`。
- 不新增运行时依赖。
- 不修改 Agent Loop 和 Core 循环。
- 不改变 TUI 交互形态。
- 单后端路径和离线 Demo 必须继续可用。
- 用户没有明确要求时不执行 Git 提交或 push。

## Review Focus

- 同一 canonical URL 只应出现一次，即使多个后端都返回该 URL。
- `maxResults` 应始终作用于融合后的最终结果，而不是每个后端。
- 后端失败策略为 `partial` 且全部失败时，应抛出结构化错误，而不是静默返回空结果。
- backend 超时必须可复现，且不影响其他 backend。
- RRF 结果应按分数降序，重复 URL 合并分数。
- TUI 无 Tavily key 时仍只使用 DuckDuckGo，有 key 时使用多后端。

---

### Task 1: 扩展 WebSearch 类型

**Files:**

- Modify: `packages/tools-websearch/src/types.ts`
- Test: 现有测试继续通过

**Interfaces:**

- Produces:
  - `WebSearchResultItem.provider?`
  - `WebSearchResultItem.score?`
  - `WebSearchResultItem.rank?`
  - `WebSearchOutput.failures?`

**Steps:**

- [ ] 扩展类型字段。
- [ ] 运行 `npm test -- packages/tools-websearch/test/websearch.test.ts` 确认不回归。

### Task 2: 实现 MultiWebSearchClient

**Files:**

- Create: `packages/tools-websearch/src/multi.ts`
- Modify: `packages/tools-websearch/src/index.ts`

**Interfaces:**

- Produces:
  - `WebSearchBackend`
  - `WebSearchFusionStrategy`
  - `WebSearchFailurePolicy`
  - `MultiWebSearchClientOptions`
  - `MultiWebSearchClient`

**Steps:**

- [ ] 先写失败测试：多后端顺序融合和 URL 去重。
- [ ] 运行测试确认失败。
- [ ] 实现 order 融合、canonical URL 去重、失败策略和超时。
- [ ] 运行测试确认通过。
- [ ] 补 `interleave`、`weighted`、`rrf` 和四种失败策略测试。

### Task 3: 接入 TUI

**Files:**

- Modify: `apps/tui/src/index.ts`

**Steps:**

- [ ] 无 Tavily key 时保持单 DuckDuckGo。
- [ ] 有 Tavily key 时构造 DuckDuckGo + Tavily 多后端。
- [ ] 运行 TUI 构建类型检查。

### Task 4: 文档与阶段记录

**Files:**

- Modify: `docs/current-status.md`
- Modify: `CHANGELOG.md`
- Create: `docs/progress/0010-phase-c-websearch-multi-backend.md`

**Steps:**

- [ ] 同步 current-status 和 CHANGELOG。
- [ ] 创建阶段记录。

### Task 5: 最终验收

**Files:**

- 全部改动

**Steps:**

- [ ] 运行 `npm run check`。
- [ ] 运行 `node apps/demo/dist/index.js`。
- [ ] 运行 `npm run verify:clean`。
- [ ] 报告结果，不擅自提交。
