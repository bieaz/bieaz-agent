# 阶段 D1：WebFetch 安全加固设计

> 日期：2026-12-06
> 状态：已完成

## 背景

阶段 D 已实现页面级 WebFetch，但当前实现存在三个必须在上层 Crawler Agent 之前修复的安全边界问题：

1. DNS 校验与实际连接之间存在二次解析窗口，可能发生 DNS 重绑定；
2. IP 拒绝列表不完整，CGNAT、组播、保留段和 IPv6 文档地址等仍会放行；
3. 响应大小限制在 `arrayBuffer()` 完成后才检查，且超时只覆盖响应头，不能限制完整 body 读取。

## 目标

- 每次页面请求只解析一次 hostname，并让实际连接固定使用已校验地址；
- 仅允许明确属于公网单播的 IP 地址；
- 流式读取响应 body，超过 `maxBytes` 立即取消；
- 同一个超时 AbortController 覆盖请求和响应 body 读取；
- 保持现有 `WebFetchClient`、工具和 Preset API 兼容；
- 补充针对上述边界的自动化测试。

## 非目标

- 不实现 robots.txt、浏览器渲染、Cookie、代理配置或域名白名单；
- 不引入通用任务取消或 Crawler Agent 策略层；
- 不重构 Agent Loop、ToolExecutor 或 Runtime 生命周期。

## 方案

使用 `undici` 的 `Agent` 作为默认 fetch dispatcher，并为其 `connect.lookup` 注入固定 DNS 结果。URL 仍保留原始 hostname，以维持 Host 与 TLS SNI；连接地址固定为校验通过的 IP。

`WebFetchClient` 每次 HTTP 请求创建一个带 pinned lookup 的 dispatcher，完整读取或取消 body 后关闭 dispatcher。默认只允许公网单播地址，测试通过依赖注入的 resolver 和 fetch 实现验证行为。

## 验收标准

- 解析结果中任一地址非公网时拒绝请求；
- 实际请求只使用一次 DNS 解析结果，连接 lookup 返回固定地址；
- 无 `Content-Length` 的超大响应在超过限制时立即取消流；
- body 读取期间超时会 abort 并返回明确错误；
- `npm run check` 通过；
- 不自动 commit 或 push。
