# 阶段 D1：WebFetch 安全加固

> 日期：2026-12-06

## 目标

在进入阶段 E 的 Crawler Agent 策略层之前，修复 `WebFetchClient` 的四个页面请求安全边界：

- DNS 校验与实际连接之间的二次解析窗口；
- 非公网 IP 拦截范围不完整；
- 无 `Content-Length` 时响应大小限制失效；
- 超时只覆盖响应头，不覆盖完整 body 读取。

## 完成内容

- 使用 `node:net` 的 `BlockList` 收紧地址判定，拦截私网、环回、链路本地、CGNAT、组播、
  保留段、文档段、IPv6 组播以及 IPv4-mapped / IPv4-compatible 地址。
- DNS 结果只解析一次并整体校验；任一地址非公网时拒绝请求。
- 引入 `undici`，通过 `Agent` 的 `connect.lookup` 将实际连接固定到已校验地址，同时保留
  原始 hostname 用于 Host 和 TLS SNI。
- 使用 `ReadableStream` reader 流式累计 body；超出 `maxBytes` 立即取消流。
- 每个 HTTP 请求使用同一个 `AbortController` 覆盖 fetch、body 读取和取消路径；body
  读取超时返回明确错误。
- 补齐重定向缺少 `Location`、超时早于 body 读取、IPv6 URL literal 和地址变体等回归测试。

## 关键决策

- 使用 `undici@^7.30.5` 而不是 v8：v7 支持项目既有的 Node.js `>=22` 下限，避免无声提高
  到 Node.js `>=22.19.0`。
- 对所有解析结果整体校验，但当前连接只选择第一个已校验地址；多地址连接重试留待后续需求。
- 仍不实现 robots.txt、域名白名单、Cookie、代理、浏览器渲染或 Crawler Agent 策略层。

## 验收结果

| 命令                                                           | 结果                            |
| -------------------------------------------------------------- | ------------------------------- |
| `npx vitest run packages/tools-webfetch/test/security.test.ts` | 通过，51 个测试                 |
| `npx vitest run packages/tools-webfetch/test/client.test.ts`   | 通过，13 个测试                 |
| `npx tsc -p packages/tools-webfetch/tsconfig.json --noEmit`    | 通过                            |
| `npm test`                                                     | 通过，14 个测试文件、144 个测试 |
| `npm run check`                                                | 通过                            |

## 环境

- Node.js：v22.23.4
- npm：10.9.9
- 平台：Linux

## 工作区状态

截至本记录，D1 改动尚未提交。按项目约束，未在用户明确确认前执行 Git 提交或 push。

## 下一步

进入阶段 E：Crawler Agent 策略层。重点应放在任务级 URL 队列、深度 / 页面数限制、
去重、暂停 / 恢复和站点级速率控制，不再重复实现页面级 WebFetch。
