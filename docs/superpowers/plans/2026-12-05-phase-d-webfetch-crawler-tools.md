# 阶段 D：WebFetch 与 Crawler Tools Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 新增 `packages/tools-webfetch`，实现 `fetch_page` / `parse_links` / `extract_content` 三个工具，补齐页面抓取、链接解析、正文提取和安全边界。

**Architecture:** 新包实现 `WebFetchClient` 和 `webFetchPreset`，通过 Preset Plugin 注册工具。安全边界集中在 `WebFetchClient` 中，通过 `fetchImpl` / `resolveHostname` 注入便于测试。HTML 解析使用 `node-html-parser`。

**Tech Stack:** TypeScript ESM、Vitest、Node.js 22+、`node-html-parser`。

**Spec:** `docs/superpowers/specs/2026-12-05-phase-d-webfetch-crawler-tools-design.md`

## Global Constraints

- Node.js `>=22`，npm `>=10.9.0`。
- 新包名 `@crawler-agent/tools-webfetch`，目录 `packages/tools-webfetch`。
- 不引入大型框架；仅新增 `node-html-parser`。
- 不修改 Agent Loop 和 Core 边界。
- 不擅自 Git 提交或 push。
- 完成后执行 `npm run check` 和 `npm run verify:clean`。

## Review Focus

- `fetch_page` 必须拒绝私网、环回和链路本地地址，测试通过注入 DNS 结果验证。
- 重定向必须手动处理，`redirects` 保留完整链，且超过上限返回结构化错误。
- 响应大小超限必须停止读取，避免内存膨胀。
- `parse_links` 必须去重、去 hash、解析相对链接。
- `extract_content` 默认提取正文文本，指定 selector 时提取目标节点文本。
- 大 HTML 输入必须被拒绝，避免解析器资源耗尽。
- 敏感响应头不得返回给模型。

---

### Task 1: 创建包与依赖

**Files:**

- Create: `packages/tools-webfetch/package.json`
- Create: `packages/tools-webfetch/tsconfig.json`
- Modify: `package-lock.json`（通过 npm install）

**Steps:**

- [ ] 创建 workspace 包并加入 `node-html-parser` 依赖。
- [ ] 运行 `npm install` 更新 lockfile。
- [ ] 创建 `src/index.ts` 占位，运行 build/typecheck 确认包可构建。

### Task 2: 实现核心类型与安全校验

**Files:**

- Create: `packages/tools-webfetch/src/types.ts`
- Create: `packages/tools-webfetch/src/security.ts`
- Test: `packages/tools-webfetch/test/security.test.ts`

**Steps:**

- [ ] 先写 SSRF IP 判定测试。
- [ ] 运行测试确认失败。
- [ ] 实现协议白名单和私网 IP 判定。
- [ ] 运行测试确认通过。

### Task 3: 实现 WebFetchClient

**Files:**

- Create: `packages/tools-webfetch/src/client.ts`
- Test: `packages/tools-webfetch/test/client.test.ts`

**Steps:**

- [ ] 先写 fetch 成功、超时、重定向、大小限制失败测试。
- [ ] 运行测试确认失败。
- [ ] 实现 fetch、重定向、DNS 校验、超时、大小限制、元数据提取。
- [ ] 运行测试确认通过。

### Task 4: 实现 HTML 工具与 Preset

**Files:**

- Create: `packages/tools-webfetch/src/parse.ts`
- Create: `packages/tools-webfetch/src/extract.ts`
- Create: `packages/tools-webfetch/src/tools.ts`
- Create: `packages/tools-webfetch/src/preset.ts`
- Modify: `packages/tools-webfetch/src/index.ts`
- Test: `packages/tools-webfetch/test/tools.test.ts`

**Steps:**

- [ ] 先写 parse_links / extract_content 成功和失败测试。
- [ ] 运行测试确认失败。
- [ ] 实现工具和 `webFetchPreset`。
- [ ] 运行测试确认通过。

### Task 5: 文档与阶段记录

**Files:**

- Modify: `docs/current-status.md`
- Modify: `README.md`
- Modify: `CHANGELOG.md`
- Create: `docs/progress/0011-phase-d-webfetch-crawler-tools.md`

**Steps:**

- [ ] 同步文档和阶段状态。

### Task 6: 最终验收

**Files:**

- 全部改动

**Steps:**

- [ ] 运行 `npm run check`。
- [ ] 运行 `node apps/demo/dist/index.js`。
- [ ] 运行 `npm run verify:clean`。
- [ ] 报告结果，不擅自提交。
