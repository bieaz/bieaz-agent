# 阶段 D1：WebFetch 安全加固 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 修复 WebFetch 的 DNS 重绑定、IP 范围、流式大小限制和完整 body 超时问题。

**Architecture:** 将安全解析与连接固定拆开：`resolveSafeAddress` 只解析和校验一次，`createPinnedLookup` 把该地址交给 undici dispatcher。`WebFetchClient` 在同一个 AbortController 生命周期内完成 fetch、重定向判断和 final body 流式读取。

**Tech Stack:** TypeScript ESM、Node.js 22+、Vitest、undici、node-html-parser。

**Spec:** `docs/superpowers/specs/2026-12-06-d1-webfetch-hardening-design.md`

## Global Constraints

- Node.js `>=22`，npm `>=10.9.0`。
- 不修改 Agent Loop、Runtime 或 Crawler Agent。
- 不自动 commit 或 push。
- 所有生产代码必须先有失败测试。
- 完成后执行 `npm run check`。

## Review Focus

- 解析结果包含任何非公网地址时必须拒绝，不能只检查第一个地址。
- DNS 结果必须在一次页面请求中固定，不能在 fetch 时重新解析。
- 响应没有 `Content-Length` 时仍必须限制实际读取字节数。
- body 读取阶段必须受同一个超时控制。
- 重定向响应和失败响应必须正确释放或取消 body。

---

### Task 1: 收紧 IP 分类与安全解析

**Files:**

- Modify: `packages/tools-webfetch/src/security.ts`
- Modify: `packages/tools-webfetch/test/security.test.ts`

**Interfaces:**

- Produces: `resolveSafeAddress(url: URL, resolveHostname): Promise<ResolvedAddress>`
- Produces: `resolveSafeAddresses(url: URL, resolveHostname): Promise<readonly ResolvedAddress[]>`
- Produces: `isBlockedIp(address: string): boolean`

- [x] **Step 1: 写失败测试**

覆盖以下地址必须被拦截：`100.64.0.1`、`224.0.0.1`、`240.0.0.1`、`192.0.2.1`、`ff02::1`、`2001:db8::1`。覆盖 `resolveSafeAddresses` 在任一地址被拦截时整体拒绝，并返回全部已校验地址。

Run: `npx vitest run packages/tools-webfetch/test/security.test.ts`
Expected: FAIL，当前实现未拦截新增地址且不存在 `resolveSafeAddresses`。

- [x] **Step 2: 实现最小安全判定**

使用 IPv4/IPv6 地址段判定，覆盖 CGNAT、组播、保留段、文档段、未指定地址及 IPv6 组播/文档段。`resolveSafeAddresses` 只调用一次 resolver，空结果或任一地址非公网均拒绝。

- [x] **Step 3: 验证通过**

Run: `npx vitest run packages/tools-webfetch/test/security.test.ts`
Expected: PASS。

### Task 2: 固定 DNS 连接到已校验地址

**Files:**

- Modify: `packages/tools-webfetch/package.json`
- Modify: `package-lock.json`
- Modify: `packages/tools-webfetch/src/types.ts`
- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/test/client.test.ts`

**Interfaces:**

- Consumes: `resolveSafeAddress` and `ResolvedAddress` from Task 1.
- Produces: `createPinnedLookup(address: ResolvedAddress): LookupFunction`
- Produces: `WebFetchRequestInit` with optional `dispatcher`.
- Produces: `WebFetchFunction(input: URL, init: WebFetchRequestInit): Promise<Response>`.

- [x] **Step 1: 写失败测试**

验证一次 `fetchPage` 只调用 resolver 一次；`fetchImpl` 收到 dispatcher；pinned lookup 在 `all: true` 和非 `all` 模式都只返回已校验地址。

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts`
Expected: FAIL，当前没有 dispatcher 或 pinned lookup。

- [x] **Step 2: 添加 undici 并实现 pinned dispatcher**

通过 `npm install undici@^7.30.5 -w @crawler-agent/tools-webfetch` 更新依赖。选择 v7 是为了保持项目既有的 Node.js `>=22` 约束；undici v8 要求 Node.js `>=22.19.0`。每次请求创建 `Agent`，`connect.lookup` 使用固定地址；请求结束后关闭 Agent。默认 fetch 使用 undici fetch，保留注入测试能力。

- [x] **Step 3: 验证通过**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts`
Expected: PASS，重定向测试仍通过且每次重定向只解析一次。

### Task 3: 流式大小限制与完整 body 超时

**Files:**

- Modify: `packages/tools-webfetch/src/client.ts`
- Modify: `packages/tools-webfetch/test/client.test.ts`

**Interfaces:**

- Consumes: `WebFetchFunction` from Task 2.
- Produces: `readBodyWithLimit(response: Response, maxBytes: number, signal: AbortSignal): Promise<Uint8Array>`.
- Produces: request lifecycle where one AbortController covers fetch and body read.

- [x] **Step 1: 写失败测试**

增加无 `Content-Length` 的流式超限测试，断言流被取消；增加响应头已返回但 body 迟迟不结束的超时测试，断言 aborted 并返回 `request timed out after <n>ms`。

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts`
Expected: FAIL，当前实现会先读完 body，且读 body 时定时器已清除。

- [x] **Step 2: 实现流式读取**

检查声明长度后，使用 `response.body.getReader()` 逐块累计；超过 `maxBytes` 调用 `reader.cancel()` 并抛错。最终响应使用同一个 AbortController 和 timer，直到 body 读取完成才清除。

- [x] **Step 3: 验证通过**

Run: `npx vitest run packages/tools-webfetch/test/client.test.ts`
Expected: PASS，所有原有重定向、Content-Type 和超时测试继续通过。

### Task 4: 文档与全量验收

**Files:**

- Modify: `docs/current-status.md`
- Create: `docs/progress/0012-phase-d1-webfetch-hardening.md`
- Modify: `README.md` if stale WebFetch claims conflict with D1

- [x] **Step 1: 更新阶段记录**

记录 D1 目标、修复项、测试结果和未提交状态；同步当前进度。

- [x] **Step 2: 全量验证**

Run: `npm run check`
Expected: 格式检查、类型检查、全部测试和构建均通过。

- [x] **Step 3: 最终检查**

Run: `git diff --check && git status --short`
Expected: 无空白错误；报告所有改动，不提交。
